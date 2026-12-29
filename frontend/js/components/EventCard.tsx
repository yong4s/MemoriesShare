import React, { useRef } from 'react';
import { Link, useViewTransitionState } from 'react-router';

import type { EventListItem } from '@/js/api';

import EventCover from '@/js/components/EventCover';
import { useEventCover, useNearViewport } from '@/js/hooks/useEventCover';
import { formatDate, formatTime } from '@/js/utils';
import { formatParticipants } from '@/js/utils/events';

interface EventCardProps {
  event: EventListItem;
  isOwner: boolean;
  isMember: boolean;
}

const EventCard = ({ event, isOwner, isMember }: EventCardProps) => {
  const cardRef = useRef<HTMLElement>(null);
  const isNear = useNearViewport(cardRef);
  const { cover, onCoverError } = useEventCover(event.event_uuid, { ready: isNear, skip: !isMember });

  const eventPath = `/events/${event.event_uuid}`;
  const isTransitioning = useViewTransitionState(eventPath);
  const isSolid = cover === null;

  const title = (
    <h3 className={`text-xl leading-7 font-semibold wrap-anywhere ${isSolid ? 'line-clamp-3' : 'line-clamp-2'}`}>
      <Link
        className="focus-ring-overlay after:absolute after:inset-0 after:rounded-2xl"
        title={event.event_name}
        state={{ event, isOwner }}
        to={eventPath}
        viewTransition
      >
        {event.event_name}
      </Link>
    </h3>
  );

  return (
    <article
      ref={cardRef}
      className="group relative flex min-w-0 flex-col rounded-2xl bg-surface-1 text-base text-ink-muted shadow-soft-sm transition-shadow duration-200 hover:shadow-soft-md"
    >
      <EventCover
        className="aspect-3/2 shrink-0 rounded-t-2xl"
        cover={cover}
        eventUuid={event.event_uuid}
        imageClassName="transition-transform duration-300 group-hover:scale-[1.02]"
        isTransitionTarget={isTransitioning}
        onError={onCoverError}
      >
        <div className="p-4">
          <p className="mb-2">{formatDate(event.date)}</p>
          {title}
        </div>
      </EventCover>

      <div className="flex flex-1 flex-col p-4">
        {!isSolid && <div className="mb-2 text-ink">{title}</div>}
        <p>{isSolid ? formatTime(event.time) : `${formatDate(event.date)}, ${formatTime(event.time)}`}</p>
        {event.location && <p className="truncate">{event.location}</p>}
        <div className="mt-auto pt-4">
          <p>{formatParticipants(event)}</p>
          <p className="truncate">{isOwner ? 'Owner' : `by ${event.owner_name}`}</p>
        </div>
      </div>
    </article>
  );
};

export default EventCard;
