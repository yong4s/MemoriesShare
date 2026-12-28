import { Image as ImageIcon, Maximize, Minimize, Pause, Play, X } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';

import { getSlideshowFeed, SlideshowItem } from '@/js/api';
import { Button, LoadingSpinner } from '@/js/components/ui';
import { extractApiError } from '@/js/utils';

const SLIDE_MS = 7000;
const EMPTY_RECHECK_MS = 1000;
const POLL_MS = 10_000;
const POLL_MAX_MS = 60_000;
const POLL_PAGE_SIZE = 50;
const MAX_CATCH_UP_PAGES = 5;
// Newest photos kept in rotation; also the size of one full reload.
const POOL_SIZE = 200;
const POOL_MAX = 400;
// Image URLs are presigned for an hour: reload them well before, and never show one close to expiry.
const URL_REFRESH_MS = 40 * 60 * 1000;
const URL_STALE_MS = 55 * 60 * 1000;
const BROKEN_REFRESH_MIN_AGE_MS = 60 * 1000;
const IDLE_HIDE_MS = 3000;

interface Layer {
  key: number;
  item: SlideshowItem;
  isLeaving: boolean;
}

type IsCancelled = () => boolean;

const preloadImage = (url: string): Promise<boolean> =>
  new Promise((resolve) => {
    const image = new Image();
    image.addEventListener('load', () => resolve(true));
    image.addEventListener('error', () => resolve(false));
    image.src = url;
  });

const controlButtonClass =
  'rounded-full bg-black/50 p-3 text-white/90 transition-colors hover:bg-black/70 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70';

const Slideshow = () => {
  const { eventUuid } = useParams<{ eventUuid: string }>();
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement>(null);

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [layers, setLayers] = useState<Layer[]>([]);
  const [isPaused, setIsPaused] = useState(false);
  const [isVisible, setIsVisible] = useState(() => document.visibilityState !== 'hidden');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [areControlsVisible, setAreControlsVisible] = useState(true);

  // Rotation state lives in refs: timers read and change it without re-rendering.
  const poolRef = useRef<SlideshowItem[]>([]); // oldest first
  const freshRef = useRef<SlideshowItem[]>([]); // new arrivals not shown yet; they jump the queue
  const positionRef = useRef(-1); // pool index of the last photo shown in rotation
  const currentRef = useRef<SlideshowItem | null>(null);
  const cursorRef = useRef<string | null>(null);
  const fetchedAtRef = useRef(0);
  const isLoadedRef = useRef(false);
  const isRefreshRequestedRef = useRef(false);
  const layerKeyRef = useRef(0);

  useEffect(() => {
    poolRef.current = [];
    freshRef.current = [];
    positionRef.current = -1;
    currentRef.current = null;
    cursorRef.current = null;
    fetchedAtRef.current = 0;
    isLoadedRef.current = false;
    isRefreshRequestedRef.current = false;
    setLayers([]);
    setStatus('loading');
  }, [eventUuid]);

  const pickNext = useCallback((): SlideshowItem | null => {
    if (freshRef.current.length > 0) return freshRef.current[0];
    const pool = poolRef.current;
    return pool.length > 0 ? pool[(positionRef.current + 1) % pool.length] : null;
  }, []);

  // Newest POOL_SIZE photos with fresh URLs. Replaces the pool, so deleted photos drop out.
  const reloadPool = useCallback(
    async (isCancelled: IsCancelled) => {
      const { data } = await getSlideshowFeed({ event_uuid: eventUuid, order: 'desc', limit: POOL_SIZE });
      if (isCancelled()) return;

      const items = [...data.items].reverse();
      const byUuid = new Map(items.map((item) => [item.file_uuid, item]));
      const known = new Set(poolRef.current.map((item) => item.file_uuid));
      const lastShownUuid = poolRef.current[positionRef.current]?.file_uuid;

      const stillFresh = freshRef.current.flatMap((item) => byUuid.get(item.file_uuid) ?? []);
      const arrived = isLoadedRef.current ? items.filter((item) => !known.has(item.file_uuid)) : [];
      freshRef.current = [...stillFresh, ...arrived];

      const lastShownIndex = items.findIndex((item) => item.file_uuid === lastShownUuid);
      positionRef.current = lastShownIndex === -1 ? Math.min(positionRef.current, items.length - 1) : lastShownIndex;
      poolRef.current = items;
      cursorRef.current = data.next_cursor;
      fetchedAtRef.current = Date.now();
      isLoadedRef.current = true;
      isRefreshRequestedRef.current = false;
    },
    [eventUuid],
  );

  const pollNew = useCallback(
    async (isCancelled: IsCancelled) => {
      let hasMore = true;
      for (let page = 0; hasMore && page < MAX_CATCH_UP_PAGES; page += 1) {
        const { data } = await getSlideshowFeed({
          event_uuid: eventUuid,
          after: cursorRef.current ?? undefined,
          order: 'asc',
          limit: POLL_PAGE_SIZE,
        });
        if (isCancelled()) return;

        const known = new Set(poolRef.current.map((item) => item.file_uuid));
        const arrived = data.items.filter((item) => !known.has(item.file_uuid));
        poolRef.current = [...poolRef.current, ...arrived];
        freshRef.current = [...freshRef.current, ...arrived];
        cursorRef.current = data.next_cursor ?? cursorRef.current;
        hasMore = data.has_more;
      }

      const overflow = poolRef.current.length - POOL_MAX;
      if (overflow > 0) {
        poolRef.current = poolRef.current.slice(overflow);
        positionRef.current = Math.max(positionRef.current - overflow, -1);
      }
      if (freshRef.current.length > 0) preloadImage(freshRef.current[0].image_url);
    },
    [eventUuid],
  );

  // Polling: stops while the tab is hidden and runs once straight away when it is shown again.
  useEffect(() => {
    if (!eventUuid || !isVisible) return undefined;
    let cancelled = false;
    let timer: number | undefined;
    let failures = 0;
    const isCancelled = () => cancelled;

    const tick = async () => {
      try {
        const needsReload =
          !isLoadedRef.current || isRefreshRequestedRef.current || Date.now() - fetchedAtRef.current > URL_REFRESH_MS;
        await (needsReload ? reloadPool(isCancelled) : pollNew(isCancelled));
        if (cancelled) return;
        failures = 0;
        setStatus('ready');
      } catch (error) {
        if (cancelled) return;
        const { code, status: httpStatus } = extractApiError(error);
        if (code === 'slideshow_invalid_cursor') {
          cursorRef.current = null;
          isRefreshRequestedRef.current = true;
        } else if (httpStatus === 403 || httpStatus === 404) {
          setErrorMessage(
            httpStatus === 403 ? 'You do not have access to the photos of this event.' : 'This event could not be found.',
          );
          setCanRetry(false);
          setStatus('error');
          return;
        } else if (!isLoadedRef.current) {
          setErrorMessage('Could not load the photos. Check your connection and try again.');
          setCanRetry(true);
          setStatus('error');
          return;
        }
        // After the first load a failed poll is silent: the show goes on and polling backs off.
        failures += 1;
      }
      timer = window.setTimeout(tick, Math.min(POLL_MS * 2 ** failures, POLL_MAX_MS));
    };

    tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [eventUuid, isVisible, attempt, reloadPool, pollNew]);

  // Shows the next photo once it has loaded. Returns the delay until the following step.
  const advance = useCallback(
    async (isCancelled: IsCancelled): Promise<number> => {
      const next = pickNext();
      if (!next) return EMPTY_RECHECK_MS;
      if (Date.now() - fetchedAtRef.current > URL_STALE_MS) {
        // URLs may have expired (e.g. the tab was hidden for long); wait for the reload.
        isRefreshRequestedRef.current = true;
        return EMPTY_RECHECK_MS;
      }
      if (next.file_uuid === currentRef.current?.file_uuid && freshRef.current.length === 0) return SLIDE_MS;

      const isLoaded = await preloadImage(next.image_url);
      if (isCancelled()) return SLIDE_MS;

      const isFresh = freshRef.current[0]?.file_uuid === next.file_uuid;
      if (isFresh) freshRef.current = freshRef.current.slice(1);

      if (!isLoaded) {
        // Deleted photo or an expired URL: drop it and let a reload bring it back if it still exists.
        const brokenIndex = poolRef.current.findIndex((item) => item.file_uuid === next.file_uuid);
        if (brokenIndex !== -1) {
          poolRef.current = poolRef.current.filter((item) => item.file_uuid !== next.file_uuid);
          if (brokenIndex <= positionRef.current) positionRef.current -= 1;
        }
        if (Date.now() - fetchedAtRef.current > BROKEN_REFRESH_MIN_AGE_MS) isRefreshRequestedRef.current = true;
        return EMPTY_RECHECK_MS;
      }

      if (!isFresh) positionRef.current = poolRef.current.findIndex((item) => item.file_uuid === next.file_uuid);
      currentRef.current = next;
      layerKeyRef.current += 1;
      const key = layerKeyRef.current;
      setLayers((previous) => [
        ...previous.filter((layer) => !layer.isLeaving).map((layer) => ({ ...layer, isLeaving: true })),
        { key, item: next, isLeaving: false },
      ]);

      const upcoming = pickNext();
      if (upcoming && upcoming.file_uuid !== next.file_uuid) preloadImage(upcoming.image_url);
      return SLIDE_MS;
    },
    [pickNext],
  );

  useEffect(() => {
    if (status !== 'ready' || isPaused || !isVisible) return undefined;
    let cancelled = false;
    let timer: number | undefined;

    const step = async () => {
      const delay = await advance(() => cancelled);
      if (!cancelled) timer = window.setTimeout(step, delay);
    };

    timer = window.setTimeout(step, currentRef.current ? SLIDE_MS : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [status, isPaused, isVisible, advance]);

  useEffect(() => {
    const onVisibilityChange = () => setIsVisible(document.visibilityState !== 'hidden');
    const onFullscreenChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('visibilitychange', onVisibilityChange);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    };
  }, []);

  // Keep the screen awake while the slideshow is on, where the browser supports it.
  useEffect(() => {
    if (!isVisible || !('wakeLock' in navigator)) return undefined;
    let cancelled = false;
    let sentinel: WakeLockSentinel | undefined;
    navigator.wakeLock
      .request('screen')
      .then((lock) => {
        if (cancelled) return lock.release();
        sentinel = lock;
        return undefined;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      sentinel?.release().catch(() => undefined);
    };
  }, [isVisible]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else containerRef.current?.requestFullscreen().catch(() => undefined);
  }, []);

  const exitPath = `/events/${eventUuid}`;

  // Controls show on any input and hide again after a few idle seconds.
  useEffect(() => {
    let timer: number | undefined;
    const wake = () => {
      setAreControlsVisible(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setAreControlsVisible(false), IDLE_HIDE_MS);
    };
    const onKeyDown = (keyEvent: KeyboardEvent) => {
      wake();
      if (keyEvent.target instanceof HTMLElement && keyEvent.target.closest('button, a')) return;
      if (keyEvent.key === ' ') {
        keyEvent.preventDefault();
        setIsPaused((paused) => !paused);
      } else if (keyEvent.key === 'f' || keyEvent.key === 'F') {
        toggleFullscreen();
      } else if (keyEvent.key === 'Escape' && !document.fullscreenElement) {
        navigate(exitPath);
      }
    };

    wake();
    window.addEventListener('pointermove', wake);
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [navigate, exitPath, toggleFullscreen]);

  const showControls = areControlsVisible || isPaused || status !== 'ready';

  return (
    <div
      ref={containerRef}
      className={`fixed inset-0 z-50 overflow-hidden bg-black text-white ${showControls ? '' : 'cursor-none'}`}
    >
      {layers.map((layer) => (
        <img
          key={layer.key}
          alt=""
          className={`absolute inset-0 h-full w-full object-contain ${layer.isLeaving ? 'animate-slideshow-out' : 'animate-slideshow-in'}`}
          src={layer.item.image_url}
        />
      ))}

      {status === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center">
          <LoadingSpinner message="Loading photos..." />
        </div>
      )}

      {status === 'ready' && layers.length === 0 && (
        <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
          <ImageIcon className="mb-4 h-12 w-12 text-white/40" />
          <p className="text-xl font-medium text-white/90">Waiting for the first photos</p>
          <p className="mt-1 text-sm text-white/60">They will appear here as soon as guests upload them.</p>
        </div>
      )}

      {status === 'error' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center">
          <p className="text-lg text-white/90" role="alert">
            {errorMessage}
          </p>
          <div className="flex gap-3">
            {canRetry && (
              <Button
                onClick={() => {
                  setStatus('loading');
                  setAttempt((current) => current + 1);
                }}
              >
                Try again
              </Button>
            )}
            <Link className="rounded-xl border border-white/30 px-4 py-2 text-sm font-medium text-white hover:bg-white/10" to={exitPath}>
              Back to event
            </Link>
          </div>
        </div>
      )}

      <div
        className={`absolute right-4 top-4 flex items-center gap-2 transition-opacity duration-300 focus-within:opacity-100 ${
          showControls ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        {status === 'ready' && (
          <button
            aria-label={isPaused ? 'Resume slideshow' : 'Pause slideshow'}
            className={controlButtonClass}
            title={isPaused ? 'Resume (Space)' : 'Pause (Space)'}
            type="button"
            onClick={() => setIsPaused((paused) => !paused)}
          >
            {isPaused ? <Play className="h-5 w-5" /> : <Pause className="h-5 w-5" />}
          </button>
        )}
        {document.fullscreenEnabled && (
          <button
            aria-label={isFullscreen ? 'Exit full screen' : 'Enter full screen'}
            className={controlButtonClass}
            title={isFullscreen ? 'Exit full screen (F)' : 'Full screen (F)'}
            type="button"
            onClick={toggleFullscreen}
          >
            {isFullscreen ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
          </button>
        )}
        <Link aria-label="Exit slideshow" className={controlButtonClass} title="Exit (Esc)" to={exitPath}>
          <X className="h-5 w-5" />
        </Link>
      </div>
    </div>
  );
};

export default Slideshow;
