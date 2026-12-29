import { RefObject, useCallback, useEffect, useState } from 'react';

import { getMediaFileDownloadUrl, listMediaFiles, MediaFileItem } from '@/js/api';

export interface EventCoverPhoto {
  fileUuid: string;
  thumbnailUrl: string;
  originalUrl?: string;
  fetchedAt: number;
}

/** `undefined` while unknown, `null` when the event has no usable photo. */
export type EventCoverState = EventCoverPhoto | null | undefined;

// Presigned URLs live for an hour; reuse them for less so an image never expires on screen.
const URL_MAX_AGE_MS = 45 * 60 * 1000;

const cache = new Map<string, EventCoverPhoto | null>();

const loadCover = async (
  eventUuid: string,
  withOriginal: boolean,
  loadedFiles?: MediaFileItem[],
): Promise<EventCoverPhoto | null> => {
  const files = loadedFiles ?? (await listMediaFiles({ event_uuid: eventUuid })).data.files;
  const latest = files.find((file) => file.file_type.startsWith('image/') && file.thumbnail_url);
  if (!latest?.thumbnail_url) return null;

  const cached = cache.get(eventUuid);
  const isReusable = cached?.fileUuid === latest.file_uuid && Date.now() - cached.fetchedAt < URL_MAX_AGE_MS;
  const photo: EventCoverPhoto = isReusable
    ? cached
    : { fileUuid: latest.file_uuid, thumbnailUrl: latest.thumbnail_url, fetchedAt: Date.now() };

  if (!withOriginal || photo.originalUrl) return photo;

  try {
    const response = await getMediaFileDownloadUrl(photo.fileUuid);
    return { ...photo, originalUrl: response.data.download_url };
  } catch {
    return photo;
  }
};

interface UseEventCoverOptions {
  /** Fetch only once this is true, e.g. when the card is near the viewport. */
  ready: boolean;
  /** Set when the user is not a participant: the API would also return private-album photos. */
  skip: boolean;
  original?: boolean;
  /** Pass the event files when they are already loaded to avoid a second request. */
  files?: MediaFileItem[];
}

export const useEventCover = (
  eventUuid: string,
  { ready, skip, original = false, files }: UseEventCoverOptions,
): { cover: EventCoverState; onCoverError: () => void } => {
  const [cover, setCover] = useState<EventCoverState>(() => cache.get(eventUuid));

  useEffect(() => {
    if (skip) {
      cache.set(eventUuid, null);
      return undefined;
    }
    if (!ready) return undefined;

    let isCurrent = true;
    const load = async (): Promise<void> => {
      let next: EventCoverPhoto | null;
      try {
        next = await loadCover(eventUuid, original, files);
        cache.set(eventUuid, next);
      } catch {
        next = cache.get(eventUuid) ?? null;
      }
      if (isCurrent) setCover(next);
    };

    load();
    return () => {
      isCurrent = false;
    };
  }, [eventUuid, ready, skip, original, files]);

  const onCoverError = useCallback(() => {
    cache.set(eventUuid, null);
    setCover(null);
  }, [eventUuid]);

  return { cover: skip ? null : cover, onCoverError };
};

export const useNearViewport = (ref: RefObject<Element | null>): boolean => {
  const [isNear, setIsNear] = useState(() => typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    if (isNear || !ref.current) return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setIsNear(true);
      },
      { rootMargin: '300px' },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [isNear, ref]);

  return isNear;
};
