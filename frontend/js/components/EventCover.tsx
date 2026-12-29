import React, { useEffect, useState } from 'react';

import type { EventCoverState } from '@/js/hooks/useEventCover';

// Every color keeps white text above 4.5:1 in both themes.
const SOLID_COLORS = ['#2f5d73', '#7a4b3a', '#4a4e78', '#3f5b57', '#6b4560', '#5a5e3c'];

const solidColor = (eventUuid: string): string => {
  const hash = [...eventUuid].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 9973, 7);
  return SOLID_COLORS[hash % SOLID_COLORS.length];
};

interface EventCoverProps {
  eventUuid: string;
  cover: EventCoverState;
  onError: () => void;
  className?: string;
  imageClassName?: string;
  isTransitionTarget?: boolean;
  /** Shown on the solid cover when there is no photo. */
  children?: React.ReactNode;
}

const EventCover = ({
  eventUuid,
  cover,
  onError,
  className = '',
  imageClassName = '',
  isTransitionTarget = false,
  children,
}: EventCoverProps) => {
  const originalUrl = cover?.originalUrl;
  const [loadedOriginal, setLoadedOriginal] = useState<string | null>(null);

  useEffect(() => {
    if (!originalUrl) return undefined;
    const image = new Image();
    image.onload = () => setLoadedOriginal(originalUrl);
    image.src = originalUrl;
    return () => {
      image.onload = null;
    };
  }, [originalUrl]);

  const style: React.CSSProperties = {
    backgroundColor: cover === null ? solidColor(eventUuid) : undefined,
    viewTransitionName: isTransitionTarget ? 'event-cover' : undefined,
  };

  return (
    <div className={`overflow-hidden bg-surface-3 ${className}`} style={style}>
      {cover && (
        <img
          alt=""
          className={`h-full w-full object-cover ${imageClassName}`}
          src={originalUrl && loadedOriginal === originalUrl ? originalUrl : cover.thumbnailUrl}
          onError={onError}
        />
      )}
      {cover === null && children && (
        <div className="flex h-full flex-col justify-end text-white">{children}</div>
      )}
    </div>
  );
};

export default EventCover;
