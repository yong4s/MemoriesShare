import React from 'react';
import { Link, useViewTransitionState } from 'react-router';

import type { EventListItem } from '@/js/api';

import EventCover from '@/js/components/EventCover';
import { primaryButton, quietButton } from '@/js/components/neutralStyles';
import { useEventCover } from '@/js/hooks/useEventCover';
import { formatDate, formatTime } from '@/js/utils';
import { formatParticipants } from '@/js/utils/events';

interface FeaturedEventCardProps {
  event: EventListItem;
  isOwner: boolean;
  label: string;
}

const FeaturedEventCard = ({ event, isOwner, label }: FeaturedEventCardProps) => {
  const { cover, onCoverError } = useEventCover(event.event_uuid, { ready: true, skip: false, original: true });

  const eventPath = `/events/${event.event_uuid}`;
  const isTransitioning = useViewTransitionState(eventPath);
  const isSolid = cover === null;

  return (
    <section
      aria-label={label}
      className="grid grid-cols-1 overflow-hidden rounded-2xl bg-surface-1 text-base text-ink-muted shadow-soft-sm lg:grid-cols-3"
    >
      <EventCover
        className="aspect-3/2 lg:col-span-2"
        cover={cover}
        eventUuid={event.event_uuid}
        isTransitionTarget={isTransitioning}
        onError={onCoverError}
      >
        <div className="p-6 lg:p-8">
          <p className="mb-2">{formatDate(event.date)}</p>
          <h2
            className="line-clamp-3 text-xl leading-tight font-semibold wrap-anywhere sm:text-4xl"
            title={event.event_name}
          >
            {event.event_name}
          </h2>
        </div>
      </EventCover>

      <div className="flex min-w-0 flex-col p-6 lg:p-8">
        <p className="font-medium text-ink">{label}</p>
        <div className="mt-4 space-y-1">
          {!isSolid && (
            <>
              <h2
                className="mb-2 line-clamp-3 text-xl leading-7 font-semibold wrap-anywhere text-ink"
                title={event.event_name}
              >
                {event.event_name}
              </h2>
              <p>{formatDate(event.date)}</p>
            </>
          )}
          <p>{formatTime(event.time)}</p>
          {event.location && <p className="line-clamp-2 wrap-anywhere">{event.location}</p>}
        </div>
        <div className="mt-4 space-y-1">
          <p>{formatParticipants(event)}</p>
          <p className="truncate">{isOwner ? 'Owner' : `by ${event.owner_name}`}</p>
        </div>

        <div className="mt-8 flex flex-col gap-2 sm:flex-row lg:mt-auto lg:flex-col">
          <Link
            className={primaryButton}
            state={{ event, isOwner }}
            to={eventPath}
            viewTransition
          >
            Open event
          </Link>
          <Link
            className={quietButton}
            to={`${eventPath}/albums`}
          >
            Photos and videos
          </Link>
        </div>
      </div>
    </section>
  );
};

export default FeaturedEventCard;
