import React from 'react';

import type { EventDetailResponse, EventListItem } from '@/js/api';
import type { EventCoverState } from '@/js/hooks/useEventCover';

import EventCover from '@/js/components/EventCover';
import { formatDate, formatTime } from '@/js/utils';
import { formatParticipants } from '@/js/utils/events';

/** The list item is enough to draw the header while the full event loads. */
export type EventSummary = EventListItem &
  Partial<Pick<EventDetailResponse, 'address' | 'all_day' | 'owner_email'>>;

interface EventHeaderProps {
  event: EventSummary;
  cover: EventCoverState;
  onCoverError: () => void;
  isOwner: boolean;
  showOwnerEmail: boolean;
  children?: React.ReactNode;
}

const LONG_NAME = 32;

const EventHeader = ({ event, cover, onCoverError, isOwner, showOwnerEmail, children }: EventHeaderProps) => {
  const isSolid = cover === null;
  const time = event.all_day ? 'All day' : formatTime(event.time);

  const title = (
    <h1
      className={`leading-tight font-semibold wrap-anywhere ${event.event_name.length > LONG_NAME ? 'text-2xl' : 'text-4xl'}`}
    >
      {event.event_name}
    </h1>
  );

  return (
    <section
      aria-label="Event summary"
      className="grid grid-cols-1 rounded-2xl bg-surface-1 text-ink-muted shadow-soft-sm lg:grid-cols-3"
    >
      <EventCover
        isTransitionTarget
        className="aspect-3/2 w-full rounded-t-2xl lg:col-span-2 lg:h-full lg:rounded-l-2xl lg:rounded-tr-none"
        cover={cover}
        eventUuid={event.event_uuid}
        onError={onCoverError}
      >
        <div className="p-6 lg:p-8">
          <p className="mb-2">{formatDate(event.date)}</p>
          {title}
        </div>
      </EventCover>

      <div className="flex min-w-0 flex-col p-6 lg:p-8">
        {!isSolid && <div className="mb-4 text-ink">{title}</div>}
        <div className="space-y-1">
          <p>{isSolid ? time : `${formatDate(event.date)}, ${time}`}</p>
          {event.location && <p className="wrap-anywhere text-ink">{event.location}</p>}
          {event.address && <p className="wrap-anywhere">{event.address}</p>}
        </div>
        <div className="mt-4 space-y-1">
          <p>{formatParticipants(event)}</p>
          <p className="wrap-anywhere">{isOwner ? 'Owner' : `by ${event.owner_name}`}</p>
          {showOwnerEmail && !isOwner && event.owner_email && <p className="wrap-anywhere">{event.owner_email}</p>}
        </div>
        {children && <div className="mt-8 lg:mt-auto lg:pt-8">{children}</div>}
      </div>
    </section>
  );
};

export default EventHeader;
