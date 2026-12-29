import { Search } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { EventListItem, EventListScope, listEvents } from '@/js/api';
import EventCard from '@/js/components/EventCard';
import FeaturedEventCard from '@/js/components/FeaturedEventCard';
import { primaryButton, sectionTitle } from '@/js/components/neutralStyles';
import { PageLayout } from '@/js/components/ui';
import { useAuth } from '@/js/context/AuthContext';
import { extractBackendErrorMessage } from '@/js/utils';
import { groupEvents } from '@/js/utils/events';

type FilterTab = 'all' | 'owned' | 'joined' | 'discover';

const PAGE_SIZE = 100;

const TABS: { key: FilterTab; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'owned', label: 'My Events' },
  { key: 'joined', label: 'Joined' },
  { key: 'discover', label: 'Discover' },
];

const EMPTY_MESSAGES: Record<FilterTab, { title: string; message: string }> = {
  all: { title: 'No events yet', message: 'Create an event to start sharing photos and videos.' },
  owned: { title: 'No events created', message: 'Events you create will appear here.' },
  joined: { title: 'No joined events', message: 'Events you join by invitation will appear here.' },
  discover: { title: 'No public events', message: 'There are no public events right now.' },
};

const loadAllEvents = async (scope: EventListScope): Promise<EventListItem[]> => {
  const first = await listEvents({ scope, page: 1, page_size: PAGE_SIZE });
  const totalPages = first.data.pagination?.total_pages ?? 1;
  const rest = await Promise.all(
    Array.from({ length: Math.max(totalPages - 1, 0) }, (_, index) =>
      listEvents({ scope, page: index + 2, page_size: PAGE_SIZE }),
    ),
  );
  const events = [first, ...rest].flatMap((response) => response.data.events ?? []);
  return [...new Map(events.map((event) => [event.event_uuid, event])).values()];
};

const matchesQuery = (event: EventListItem, query: string): boolean =>
  event.event_name.toLowerCase().includes(query) || Boolean(event.location?.toLowerCase().includes(query));

const LoadingCards = () => (
  <div role="status">
    <span className="sr-only">Loading events...</span>
    <div aria-hidden className="animate-pulse-soft">
      <div className="grid overflow-hidden rounded-2xl bg-surface-1 lg:grid-cols-3">
        <div className="aspect-3/2 bg-surface-3 lg:col-span-2" />
        <div className="h-48 lg:h-auto" />
      </div>
      <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((item) => (
          <div key={item} className="overflow-hidden rounded-2xl bg-surface-1">
            <div className="aspect-3/2 bg-surface-3" />
            <div className="h-44" />
          </div>
        ))}
      </div>
    </div>
  </div>
);

const Message = ({ title, message, children }: { title: string; message: string; children?: React.ReactNode }) => (
  <div className="py-24 text-center">
    <h2 className="text-xl font-semibold text-ink">{title}</h2>
    <p className="mt-2 text-ink-muted">{message}</p>
    {children}
  </div>
);

const MyEvents = () => {
  const { user } = useAuth();
  // Anonymous guests only ever see events they joined, so there is nothing to filter.
  const isGuest = Boolean(user?.is_anonymous_guest);
  const [eventsByTab, setEventsByTab] = useState<Record<FilterTab, EventListItem[]> | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const tabRefs = useRef<Partial<Record<FilterTab, HTMLButtonElement | null>>>({});

  const loadEvents = useCallback(async (): Promise<void> => {
    setErrorMessage(null);
    try {
      const [all, owned, discover] = await Promise.all([
        loadAllEvents('all'),
        loadAllEvents('owned'),
        loadAllEvents('public'),
      ]);
      const owners = new Set(owned.map((event) => event.event_uuid));
      setEventsByTab({ all, owned, joined: all.filter((event) => !owners.has(event.event_uuid)), discover });
    } catch (error) {
      setErrorMessage(extractBackendErrorMessage(error, 'Check your connection and try again.'));
    }
  }, []);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  const ownedUuids = useMemo(() => new Set(eventsByTab?.owned.map((event) => event.event_uuid)), [eventsByTab]);
  const memberUuids = useMemo(() => new Set(eventsByTab?.all.map((event) => event.event_uuid)), [eventsByTab]);

  const query = searchQuery.trim().toLowerCase();

  const { featured, featuredLabel, sections, isEmpty } = useMemo(() => {
    const visible = (eventsByTab?.[activeTab] ?? []).filter((event) => matchesQuery(event, query));
    const { upcoming, past } = groupEvents(visible);
    const top = query || activeTab === 'discover' ? undefined : (upcoming[0] ?? past[0]);

    return {
      featured: top,
      featuredLabel: upcoming.length > 0 ? 'Next event' : 'Latest event',
      sections: [
        { title: 'Upcoming', events: upcoming.filter((event) => event !== top) },
        { title: 'Past', events: past.filter((event) => event !== top) },
      ].filter((section) => section.events.length > 0),
      isEmpty: visible.length === 0,
    };
  }, [eventsByTab, activeTab, query]);

  let emptyMessage = EMPTY_MESSAGES[activeTab].message;
  if (query) emptyMessage = 'Try another name or place.';
  else if (isGuest) emptyMessage = 'Scan an event QR code to join one.';

  const handleTabKeyDown = (event: React.KeyboardEvent): void => {
    const current = TABS.findIndex((tab) => tab.key === activeTab);
    const targets: Record<string, number> = {
      ArrowRight: (current + 1) % TABS.length,
      ArrowLeft: (current - 1 + TABS.length) % TABS.length,
      Home: 0,
      End: TABS.length - 1,
    };
    const target = targets[event.key];
    if (target === undefined) return;

    event.preventDefault();
    setActiveTab(TABS[target].key);
    tabRefs.current[TABS[target].key]?.focus();
  };

  return (
    <PageLayout className="events-page ui-neutral pt-2 text-base" maxWidth="xl">
      <h1 className="text-4xl leading-tight font-semibold text-ink">My Events</h1>
      {isGuest && <p className="mt-2 text-ink-muted">Events you joined as a guest</p>}

      {errorMessage && (
        <div role="alert">
          <Message message={errorMessage} title="Events did not load">
            <button
              className={`${primaryButton} mt-6`}
              type="button"
              onClick={loadEvents}
            >
              Try again
            </button>
          </Message>
        </div>
      )}

      {!errorMessage && !eventsByTab && (
        <div className="mt-8">
          <LoadingCards />
        </div>
      )}

      {!errorMessage && eventsByTab && (
        <>
          {!isGuest && (
            <div className="mt-6 mb-8 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div aria-label="Filter events" className="-mx-4 flex gap-4 overflow-x-auto sm:gap-6 px-4 md:mx-0 md:px-0" role="tablist">
                {TABS.map((tab) => {
                  const isActive = tab.key === activeTab;
                  return (
                    <button
                      key={tab.key}
                      ref={(node) => {
                        tabRefs.current[tab.key] = node;
                      }}
                      aria-controls="events-panel"
                      aria-selected={isActive}
                      className={[
                        'focus-ring -outline-offset-2 h-12 shrink-0 border-b-2 font-medium whitespace-nowrap transition-colors',
                        isActive ? 'border-brand-600 text-ink' : 'border-transparent text-ink-muted hover:text-ink',
                      ].join(' ')}
                      id={`events-tab-${tab.key}`}
                      role="tab"
                      tabIndex={isActive ? 0 : -1}
                      type="button"
                      onClick={() => setActiveTab(tab.key)}
                      onKeyDown={handleTabKeyDown}
                    >
                      {tab.label} <span className="font-normal">{eventsByTab[tab.key].length}</span>
                    </button>
                  );
                })}
              </div>

              <div className="relative md:w-72">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 left-4 h-5 w-5 -translate-y-1/2 text-ink-muted"
                />
                <input
                  aria-label="Search events"
                  className="focus-ring h-12 w-full rounded-xl bg-surface-1 pr-4 pl-12 text-ink shadow-soft-sm placeholder:text-ink-muted"
                  placeholder="Search events"
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                />
              </div>
            </div>
          )}

          <div
            aria-labelledby={isGuest ? undefined : `events-tab-${activeTab}`}
            className={isGuest ? 'mt-8' : ''}
            id="events-panel"
            role={isGuest ? undefined : 'tabpanel'}
          >
            {isEmpty && (
              <Message
                message={emptyMessage}
                title={query ? 'No events found' : EMPTY_MESSAGES[activeTab].title}
              />
            )}

            {featured && (
              <FeaturedEventCard
                key={featured.event_uuid}
                event={featured}
                isOwner={ownedUuids.has(featured.event_uuid)}
                label={featuredLabel}
              />
            )}

            {sections.map((section) => (
              <section key={section.title} aria-label={section.title} className="mt-12 first:mt-0">
                <h2 className={`mb-6 ${sectionTitle}`}>{section.title}</h2>
                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                  {section.events.map((event) => (
                    <EventCard
                      key={event.event_uuid}
                      event={event}
                      isMember={memberUuids.has(event.event_uuid)}
                      isOwner={ownedUuids.has(event.event_uuid)}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        </>
      )}
    </PageLayout>
  );
};

export default MyEvents;
