import { useCallback, useEffect, useRef, useState } from 'react';

import { getMediaExport, MediaExport, requestMediaExport } from '@/js/api';
import { extractApiError, formatWait } from '@/js/utils';

export type MediaExportPhase = 'idle' | 'working' | 'ready' | 'error';

export interface MediaExportState {
  phase: MediaExportPhase;
  /** Human-readable status or error for the current phase. */
  message: string | null;
  mediaExport: MediaExport | null;
  /** Request the archive, or download it again once it is ready. */
  start: () => void;
  dismiss: () => void;
}

const POLL_INTERVAL_MS = 3000;
const POLL_MAX_INTERVAL_MS = 10_000;
const POLL_BACKOFF = 1.3;
const MAX_POLL_FAILURES = 4;
const GIVE_UP_AFTER_MS = 30 * 60 * 1000;

const REQUEST_ERRORS: Record<string, string> = {
  media_export_permission_denied: 'Only participants of this event can download its files.',
  media_export_empty: 'There are no files to download yet.',
  media_export_too_large: 'This is too much to pack into a single ZIP. Try downloading one album at a time.',
  media_export_limit_reached: 'You already have downloads being prepared. Wait for them to finish, then try again.',
  media_export_not_found: 'This download is no longer available. Please request it again.',
};

const FAILURE_REASONS: Record<string, string> = {
  empty: 'There were no files left to pack.',
  too_large: 'This is too much to pack into a single ZIP. Try downloading one album at a time.',
  permission_revoked: 'You no longer have access to this event.',
  timeout: 'Packing the files took too long. Please try again.',
};

const describeRequestError = (error: unknown): string => {
  const { code, status, retryAfterSeconds } = extractApiError(error);
  if (code && REQUEST_ERRORS[code]) return REQUEST_ERRORS[code];
  if (status === 429) return `Too many download requests. Try again in ${formatWait(retryAfterSeconds)}.`;
  if (status === 403) return REQUEST_ERRORS.media_export_permission_denied;
  if (status === 404) return 'The event or album could not be found.';
  return 'Could not prepare the download. Please try again.';
};

const startBrowserDownload = (url: string): void => {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
};

/** ZIP export of an event (or one album): request, poll until built, then download. */
export const useMediaExport = (eventUuid: string | undefined, albumUuid?: string): MediaExportState => {
  const [phase, setPhase] = useState<MediaExportPhase>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [mediaExport, setMediaExport] = useState<MediaExport | null>(null);

  const timerRef = useRef<number>();
  // Bumped on unmount, scope change and dismiss, so a late response from an old run is ignored.
  const runRef = useRef(0);

  const stop = useCallback(() => {
    runRef.current += 1;
    window.clearTimeout(timerRef.current);
  }, []);

  const fail = useCallback((text: string) => {
    setPhase('error');
    setMessage(text);
  }, []);

  // Returns true when the export reached a final state.
  const settle = useCallback(
    (current: MediaExport): boolean => {
      setMediaExport(current);
      if (current.status === 'ready' && current.download_url) {
        startBrowserDownload(current.download_url);
        const skipped = current.skipped_count
          ? ` ${current.skipped_count} file${current.skipped_count === 1 ? '' : 's'} could not be included.`
          : '';
        setPhase('ready');
        setMessage(`Your ZIP is ready and the download has started.${skipped}`);
        return true;
      }
      if (current.status === 'failed') {
        fail(FAILURE_REASONS[current.error_code ?? ''] ?? 'The ZIP could not be created. Please try again.');
        return true;
      }
      if (current.status === 'expired') {
        fail('This ZIP has expired. Request the download again to build a new one.');
        return true;
      }
      setMessage(current.status === 'processing' ? 'Packing files into a ZIP...' : 'Waiting to start packing...');
      return false;
    },
    [fail],
  );

  const poll = useCallback(
    (exportUuid: string, run: number, startedAt: number, interval: number, failures: number) => {
      timerRef.current = window.setTimeout(async () => {
        if (run !== runRef.current) return;
        if (Date.now() - startedAt > GIVE_UP_AFTER_MS) {
          fail('The ZIP is taking longer than expected. Please try again later.');
          return;
        }
        const next = Math.min(interval * POLL_BACKOFF, POLL_MAX_INTERVAL_MS);
        try {
          const { data } = await getMediaExport(exportUuid);
          if (run !== runRef.current) return;
          if (!settle(data)) poll(exportUuid, run, startedAt, next, 0);
        } catch (error) {
          if (run !== runRef.current) return;
          const { status } = extractApiError(error);
          const isTransient = status === undefined || status === 429 || status >= 500;
          if (isTransient && failures + 1 < MAX_POLL_FAILURES) {
            poll(exportUuid, run, startedAt, POLL_MAX_INTERVAL_MS, failures + 1);
          } else {
            fail(isTransient ? 'Lost contact with the server while preparing the ZIP. Please try again.' : describeRequestError(error));
          }
        }
      }, interval);
    },
    [fail, settle],
  );

  const start = useCallback(async () => {
    if (!eventUuid || phase === 'working') return;
    stop();
    const run = runRef.current;
    setPhase('working');
    setMessage('Preparing your ZIP...');

    try {
      // Ready already: a fresh status carries a new short-lived download link.
      const { data } =
        phase === 'ready' && mediaExport
          ? await getMediaExport(mediaExport.export_uuid)
          : await requestMediaExport({ event_uuid: eventUuid, album_uuid: albumUuid });
      if (run !== runRef.current) return;
      if (!settle(data)) poll(data.export_uuid, run, Date.now(), POLL_INTERVAL_MS, 0);
    } catch (error) {
      if (run === runRef.current) fail(describeRequestError(error));
    }
  }, [eventUuid, albumUuid, phase, mediaExport, stop, settle, poll, fail]);

  const dismiss = useCallback(() => {
    stop();
    setPhase('idle');
    setMessage(null);
    setMediaExport(null);
  }, [stop]);

  // Stops polling on unmount and when the page moves to another event or album.
  useEffect(() => dismiss, [dismiss, eventUuid, albumUuid]);

  return { phase, message, mediaExport, start, dismiss };
};
