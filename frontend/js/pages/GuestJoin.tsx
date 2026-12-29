import { Calendar, Camera, Clock, RefreshCw, XCircle } from 'lucide-react';
import React, { FormEvent, useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import {
  EventListItem,
  GuestLinkPreviewResponse,
  joinByGuestLink,
  listEventAlbums,
  listEvents,
  previewGuestLink,
} from '@/js/api';
import { Alert, Button, Card, LoadingSpinner } from '@/js/components/ui';
import { useAuth } from '@/js/context/AuthContext';
import {
  extractApiError,
  extractBackendErrorMessage,
  formatDate,
  formatTime,
  formatWait,
  getGuestJoin,
  rememberGuestJoin,
  setAuthTokens,
} from '@/js/utils';

const NAME_MAX_LENGTH = 50;

interface JoinProblem {
  title: string;
  message: string;
  /** Worth trying again with the same link. */
  canRetry: boolean;
}

const LINK_PROBLEMS: Record<string, JoinProblem> = {
  guest_link_not_found: {
    title: 'Link not recognised',
    message: 'This link is not valid. Scan the QR code again, or ask the host for a new one.',
    canRetry: false,
  },
  guest_link_revoked: {
    title: 'Link turned off',
    message: 'The host has turned this link off. Ask them for a new QR code.',
    canRetry: false,
  },
  guest_link_expired: {
    title: 'Link expired',
    message: 'This link is no longer active. Ask the host for a new QR code.',
    canRetry: false,
  },
  guest_link_full: {
    title: 'Guest list is full',
    message: 'This link has reached its guest limit. Ask the host for a new QR code.',
    canRetry: false,
  },
};

const MISSING_TOKEN: JoinProblem = {
  title: 'Link incomplete',
  message: 'This page needs the full link from the QR code. Please scan the code again.',
  canRetry: false,
};

const describeProblem = (error: unknown): JoinProblem => {
  const { code, status, retryAfterSeconds } = extractApiError(error);
  if (code && LINK_PROBLEMS[code]) return LINK_PROBLEMS[code];
  if (status === 429) {
    return {
      title: 'One moment',
      message: `Lots of people are joining right now. Please try again in ${formatWait(retryAfterSeconds)}.`,
      canRetry: true,
    };
  }
  if (status === 503) {
    return {
      title: 'Temporarily unavailable',
      message: 'We cannot check your link right now. Please try again in a minute.',
      canRetry: true,
    };
  }
  return {
    title: 'Something went wrong',
    message: 'We could not reach the server. Check your connection and try again.',
    canRetry: true,
  };
};

const readTokenFromHash = (hash: string): string =>
  new URLSearchParams(hash.replace(/^#/, '')).get('token')?.trim() ?? '';

const findJoinedEvent = (events: EventListItem[], preview: GuestLinkPreviewResponse): EventListItem | undefined => {
  const matches = events.filter(
    (event) =>
      event.event_name === preview.event_name && event.date === preview.date && (event.time ?? null) === (preview.time ?? null),
  );
  return matches.length === 1 ? matches[0] : undefined;
};

const GuestJoin = () => {
  const navigate = useNavigate();
  const { hash } = useLocation();
  const { user, isLoading: isAuthLoading, refetch } = useAuth();
  const token = readTokenFromHash(hash);

  const [preview, setPreview] = useState<GuestLinkPreviewResponse | null>(null);
  const [problem, setProblem] = useState<JoinProblem | null>(null);
  const [isChecking, setIsChecking] = useState(true);
  const [attempt, setAttempt] = useState(0);

  const [name, setName] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  // One album: straight to its upload zone. Several: the album list. None: the event page.
  const goToUploads = useCallback(
    async (eventUuid: string) => {
      let target = `/events/${eventUuid}`;
      try {
        const { data: albums } = await listEventAlbums(eventUuid);
        if (albums.length === 1) target = `/events/${eventUuid}/albums/${albums[0].album_uuid}`;
        else if (albums.length > 1) target = `/events/${eventUuid}/albums`;
      } catch {
        // Fall back to the event page.
      }
      navigate(target, { replace: true });
    },
    [navigate],
  );

  const userId = user?.id;
  const isRegisteredUser = Boolean(user && !user.is_anonymous_guest);

  useEffect(() => {
    // isJoining: the join handler navigates itself once the auth state has updated.
    if (isAuthLoading || isJoining) return undefined;
    let isCancelled = false;

    const check = async () => {
      if (!token) {
        setProblem(MISSING_TOKEN);
        setIsChecking(false);
        return;
      }

      const remembered = getGuestJoin(token);
      if (remembered && remembered.user_id === userId) {
        await goToUploads(remembered.event_uuid);
        return;
      }
      if (remembered) setName((current) => current || remembered.display_name);

      setIsChecking(true);
      setProblem(null);
      try {
        const { data } = await previewGuestLink(token);
        if (isCancelled) return;

        if (userId !== undefined) {
          // The preview carries no event id, so an existing membership is matched by name and date.
          const events = await listEvents({ search: data.event_name, scope: 'all', page_size: 100 }).catch(() => null);
          if (isCancelled) return;
          const joined = events ? findJoinedEvent(events.data.events ?? [], data) : undefined;
          if (joined) {
            if (isRegisteredUser) navigate(`/events/${joined.event_uuid}`, { replace: true });
            else await goToUploads(joined.event_uuid);
            return;
          }
        }

        setPreview(data);
      } catch (error) {
        if (isCancelled) return;
        // A malformed token fails validation (400); to the guest that is the same as an unknown link.
        setProblem(extractApiError(error).status === 400 ? LINK_PROBLEMS.guest_link_not_found : describeProblem(error));
      } finally {
        if (!isCancelled) setIsChecking(false);
      }
    };

    check();
    return () => {
      isCancelled = true;
    };
    // isJoining is left out on purpose: it only gates the run and must not retrigger it.
  }, [token, isAuthLoading, userId, isRegisteredUser, attempt, goToUploads, navigate]);

  const onSubmit = async (formEvent: FormEvent<HTMLFormElement>) => {
    formEvent.preventDefault();
    const displayName = name.trim();
    if (!displayName || isJoining) return;

    setIsJoining(true);
    setJoinError(null);
    try {
      const { data } = await joinByGuestLink(token, displayName);
      setAuthTokens(data.access, data.refresh);
      rememberGuestJoin(token, {
        event_uuid: data.event.event_uuid,
        user_id: data.user.id,
        display_name: data.user.display_name,
      });
      await refetch();
      await goToUploads(data.event.event_uuid);
    } catch (error) {
      const { code, status } = extractApiError(error);
      if (code && LINK_PROBLEMS[code]) {
        setProblem(LINK_PROBLEMS[code]);
      } else if (status === 400) {
        setJoinError(extractBackendErrorMessage(error, `Please enter a name of up to ${NAME_MAX_LENGTH} characters.`));
      } else {
        setJoinError(describeProblem(error).message);
      }
      setIsJoining(false);
    }
  };

  const signedInName = user?.display_name || user?.email;

  return (
    <main className="mx-auto flex min-h-[100dvh] w-full max-w-sm flex-col justify-center px-5 py-8">
      {(isAuthLoading || isChecking) && !problem && <LoadingSpinner message="Opening your invitation..." />}

      {problem && (
        <Card padding="lg" className="animate-fade-in text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-crimson-100">
            <XCircle className="h-8 w-8 text-crimson-500" />
          </div>
          <h1 className="mb-2 text-xl font-semibold text-ink">{problem.title}</h1>
          <p className="text-base text-ink-muted">{problem.message}</p>
          {problem.canRetry && (
            <Button
              className="mt-5 w-full"
              size="lg"
              variant="secondary"
              icon={<RefreshCw className="h-4 w-4" />}
              onClick={() => setAttempt((current) => current + 1)}
            >
              Try again
            </Button>
          )}
        </Card>
      )}

      {!isAuthLoading && !isChecking && !problem && preview && (
        <div className="animate-fade-in">
          <div className="mb-6 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-600 shadow-lg shadow-brand-200">
              <Camera className="h-7 w-7 text-white" />
            </div>
            <p className="text-sm text-ink-muted">You are invited to share photos at</p>
            <h1 className="mt-1 break-words text-2xl font-bold tracking-tight text-ink">{preview.event_name}</h1>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-sm text-ink-muted">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-brand-500" />
                {formatDate(preview.date)}
              </span>
              {!preview.all_day && preview.time && (
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-4 w-4 text-brand-500" />
                  {formatTime(preview.time)}
                </span>
              )}
            </div>
          </div>

          {signedInName && (
            <div className="mb-4">
              <Alert variant="info">
                You are signed in as {signedInName}. Joining here replaces that session on this device with a new guest
                session.
              </Alert>
            </div>
          )}
          {joinError && (
            <div className="mb-4">
              <Alert variant="error">{joinError}</Alert>
            </div>
          )}

          <Card padding="lg">
            <form className="space-y-4" onSubmit={onSubmit}>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-ink" htmlFor="guest-name">
                  Your name
                </label>
                {/* text-base: iOS zooms the page when a focused input is under 16px. */}
                <input
                  autoCapitalize="words"
                  autoComplete="name"
                  autoFocus
                  className="w-full rounded-xl border border-border-subtle bg-surface-1 px-4 py-3 text-base text-ink transition-all duration-150 placeholder:text-ink-faint focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-400/30"
                  enterKeyHint="go"
                  id="guest-name"
                  maxLength={NAME_MAX_LENGTH}
                  placeholder="So the host knows who shared"
                  required
                  type="text"
                  value={name}
                  onChange={(changeEvent) => setName(changeEvent.target.value)}
                />
              </div>
              <Button className="w-full py-3.5" disabled={!name.trim()} isLoading={isJoining} size="lg" type="submit">
                Start sharing photos
              </Button>
            </form>
          </Card>
          <p className="mt-4 text-center text-xs text-ink-faint">No account or app needed.</p>
        </div>
      )}
    </main>
  );
};

export default GuestJoin;
