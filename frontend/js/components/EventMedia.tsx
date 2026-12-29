import { Play } from 'lucide-react';
import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { MediaFileItem } from '@/js/api';

import { quietButton, sectionTitle } from '@/js/components/neutralStyles';
import PhotoLightbox from '@/js/components/PhotoLightbox';

const INITIAL_COUNT = 12;

const isVisual = (file: MediaFileItem): boolean => /^(image|video)\//.test(file.file_type);

interface MediaTileProps {
  file: MediaFileItem;
  onOpen: (trigger: HTMLButtonElement) => void;
}

const MediaTile = ({ file, onOpen }: MediaTileProps) => {
  const [isBroken, setIsBroken] = useState(false);
  const isVideo = file.file_type.startsWith('video/');
  const hasThumbnail = Boolean(file.thumbnail_url) && !isBroken;

  return (
    <button
      aria-label={`Open ${isVideo ? 'video' : 'photo'} ${file.file_name}`}
      className="focus-ring group aspect-3/2 overflow-hidden rounded-2xl bg-surface-3 text-ink-muted"
      type="button"
      onClick={(event) => onOpen(event.currentTarget)}
    >
      {hasThumbnail ? (
        <img
          alt=""
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          loading="lazy"
          src={file.thumbnail_url!}
          onError={() => setIsBroken(true)}
        />
      ) : (
        <span className="flex h-full flex-col items-center justify-center gap-2 p-4">
          {isVideo && <Play aria-hidden className="h-8 w-8 text-ink" />}
          <span className="max-w-full truncate">{file.file_name}</span>
        </span>
      )}
    </button>
  );
};

interface EventMediaProps {
  /** `null` while loading. */
  files: MediaFileItem[] | null;
  hasError: boolean;
  onRetry: () => void;
  /** Buttons beside the heading. */
  actions: React.ReactNode;
  /** Progress of an action, shown under the heading. */
  status: React.ReactNode;
}

const EventMedia = ({ files, hasError, onRetry, actions, status }: EventMediaProps) => {
  const [showAll, setShowAll] = useState(false);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const media = (files ?? []).filter(isVisual);
  const visible = showAll ? media : media.slice(0, INITIAL_COUNT);

  const handleClose = () => {
    setOpenIndex(null);
    triggerRef.current?.focus();
  };

  return (
    <section aria-labelledby="event-media-title" className="mt-12">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h2 className={sectionTitle} id="event-media-title">
          Photos and videos {media.length > 0 && <span className="font-normal text-ink-muted">{media.length}</span>}
        </h2>
        <div className="flex flex-wrap gap-2">{actions}</div>
      </div>
      {status}

      {hasError && (
        <div role="alert">
          <p className="text-ink-muted">Photos and videos did not load.</p>
          <button className={`${quietButton} mt-2 -ml-6`} type="button" onClick={onRetry}>
            Try again
          </button>
        </div>
      )}

      {!hasError && files && media.length === 0 && (
        <p className="text-ink-muted">Nothing here yet. Open an album to add photos and videos.</p>
      )}

      {!hasError && (
        <div className="grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-3">
          {!files &&
            [0, 1, 2].map((item) => (
              <div key={item} aria-hidden className="animate-pulse-soft aspect-3/2 rounded-2xl bg-surface-3" />
            ))}
          {visible.map((file, index) => (
            <MediaTile
              key={file.file_uuid}
              file={file}
              onOpen={(trigger) => {
                triggerRef.current = trigger;
                setOpenIndex(index);
              }}
            />
          ))}
        </div>
      )}

      {media.length > visible.length && (
        <div className="mt-6 text-center">
          <button className={quietButton} type="button" onClick={() => setShowAll(true)}>
            Show all {media.length}
          </button>
        </div>
      )}

      {openIndex !== null &&
        createPortal(
          <PhotoLightbox focusOnOpen currentIndex={openIndex} files={media} onClose={handleClose} onNavigate={setOpenIndex} />,
          document.body,
        )}
    </section>
  );
};

export default EventMedia;
