import type { EventListItem } from '@/js/api';

const sortKey = (event: EventListItem): string => `${event.date}T${event.time ?? ''}`;

const toLocalIsoDate = (date: Date): string => {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
};

export interface GroupedEvents {
  upcoming: EventListItem[];
  past: EventListItem[];
}

/** Upcoming: soonest first, today included. Past: most recent first. */
export const groupEvents = (events: EventListItem[], now: Date = new Date()): GroupedEvents => {
  const today = toLocalIsoDate(now);
  const sorted = [...events].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));

  return {
    upcoming: sorted.filter((event) => event.date >= today),
    past: sorted.filter((event) => event.date < today).reverse(),
  };
};

export const formatParticipants = ({ total_participants: total, attending_count: going }: Pick<EventListItem, 'total_participants' | 'attending_count'>): string =>
  `${total} ${total === 1 ? 'participant' : 'participants'}, ${going} going`;
