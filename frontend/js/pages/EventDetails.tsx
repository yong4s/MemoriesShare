import { MoreHorizontal } from 'lucide-react';
import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useNavigationType, useParams } from 'react-router';

import {
  AlbumListItem,
  deleteEvent,
  EventDetailResponse,
  EventListItem,
  getEventDetails,
  getMyRsvp,
  listEventAlbums,
  listMediaFiles,
  MediaFileItem,
  RsvpResponse,
  updateMyRsvp,
} from '@/js/api';
import CreateAlbumModal from '@/js/components/CreateAlbumModal';
import DropdownMenu from '@/js/components/DropdownMenu';
import EditEventModal from '@/js/components/EditEventModal';
import EventAlbums from '@/js/components/EventAlbums';
import EventHeader from '@/js/components/EventHeader';
import EventMedia from '@/js/components/EventMedia';
import ExportZipStatus from '@/js/components/ExportZipStatus';
import GuestLinksCard from '@/js/components/GuestLinksCard';
import InviteGuestModal from '@/js/components/InviteGuestModal';
import { menuItem, primaryButton, secondaryButton, sectionTitle } from '@/js/components/neutralStyles';
import ParticipantList from '@/js/components/ParticipantList';
import { Alert, ConfirmDialog, PageLayout } from '@/js/components/ui';
import { useAuth } from '@/js/context/AuthContext';
import { useEventCover } from '@/js/hooks/useEventCover';
import { resolveEventRole } from '@/js/hooks/useEventRole';
import { useMediaExport } from '@/js/hooks/useMediaExport';
import { extractBackendErrorMessage } from '@/js/utils';

type EventDetailsResponseShape = EventDetailResponse | { data?: EventDetailResponse; event?: EventDetailResponse };

const unwrapEvent = (payload: EventDetailsResponseShape): EventDetailResponse | null =>
  'event_uuid' in payload ? payload : (payload.event ?? payload.data ?? null);

const RSVP_OPTIONS = [
  { value: 'accepted', label: 'Accept' },
  { value: 'maybe', label: 'Maybe' },
  { value: 'declined', label: 'Decline' },
];

const EventDetails = () => {
  const { eventUuid = '' } = useParams<{ eventUuid: string }>();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const location = useLocation();
  const { user } = useAuth();

  const [eventDetails, setEventDetails] = useState<EventDetailResponse | null>(null);
  const [myRsvp, setMyRsvp] = useState<RsvpResponse | null>(null);
  const [albums, setAlbums] = useState<AlbumListItem[]>([]);
  const [files, setFiles] = useState<MediaFileItem[] | null>(null);
  const [hasFilesError, setHasFilesError] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [showCreateAlbumModal, setShowCreateAlbumModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isUpdatingRsvp, setIsUpdatingRsvp] = useState(false);
  const [participantRefreshKey, setParticipantRefreshKey] = useState(0);
  const mediaExport = useMediaExport(eventUuid);

  const loadEventDetails = useCallback(async (): Promise<void> => {
    setErrorMessage(null);
    setIsLoading(true);

    const [eventResponse, rsvpResponse, albumsResponse] = await Promise.allSettled([
      getEventDetails(eventUuid),
      getMyRsvp(eventUuid),
      listEventAlbums(eventUuid),
    ]);

    if (eventResponse.status === 'fulfilled') {
      setEventDetails(unwrapEvent(eventResponse.value.data as EventDetailsResponseShape));
    } else {
      setErrorMessage(extractBackendErrorMessage(eventResponse.reason, 'Check your connection and try again.'));
    }
    if (rsvpResponse.status === 'fulfilled') setMyRsvp(rsvpResponse.value.data);
    if (albumsResponse.status === 'fulfilled') setAlbums(albumsResponse.value.data);
    setIsLoading(false);
  }, [eventUuid]);

  useEffect(() => {
    loadEventDetails();
  }, [loadEventDetails]);

  const { isOwner, canManage: canModify } = resolveEventRole(user?.id, eventDetails?.owner_id, myRsvp?.role);
  const isMember = isOwner || Boolean(myRsvp);
  const isStranger = Boolean(user && eventDetails) && !isLoading && !isMember;

  const loadFiles = useCallback(async (): Promise<void> => {
    setHasFilesError(false);
    try {
      const response = await listMediaFiles({ event_uuid: eventUuid });
      setFiles(response.data.files);
    } catch {
      setHasFilesError(true);
    }
  }, [eventUuid]);

  useEffect(() => {
    if (isMember) loadFiles();
  }, [isMember, loadFiles]);

  const { cover, onCoverError } = useEventCover(eventUuid, {
    ready: files !== null,
    skip: isStranger,
    original: true,
    files: files ?? undefined,
  });

  // The cover expands to the top of the page, so a list scrolled down must not carry its offset here.
  useLayoutEffect(() => {
    if (navigationType === 'PUSH') window.scrollTo(0, 0);
  }, [eventUuid, navigationType]);

  const preview = (location.state as { event?: EventListItem } | null)?.event;
  const summary = eventDetails ?? (isLoading && preview?.event_uuid === eventUuid ? preview : null);

  const handleDelete = async (): Promise<void> => {
    setIsDeleting(true);
    try {
      await deleteEvent(eventUuid);
      navigate('/events');
    } catch (error) {
      setErrorMessage(extractBackendErrorMessage(error, 'The event was not deleted. Try again.'));
      setShowDeleteDialog(false);
    } finally {
      setIsDeleting(false);
    }
  };

  const refreshCounts = async (): Promise<void> => {
    try {
      const response = await getEventDetails(eventUuid);
      setEventDetails(unwrapEvent(response.data as EventDetailsResponseShape));
    } catch {
      // The change itself is saved; the counts catch up on the next visit.
    }
  };

  const refreshParticipants = async (): Promise<void> => {
    setParticipantRefreshKey((key) => key + 1);
    await refreshCounts();
  };

  const slideshowLink = (
    <Link className={secondaryButton} to={`/events/${eventUuid}/slideshow`}>
      Slideshow
    </Link>
  );

  const handleRsvpUpdate = async (status: string, label: string): Promise<void> => {
    setIsUpdatingRsvp(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const response = await updateMyRsvp(eventUuid, { rsvp_status: status });
      setMyRsvp(response.data);
      setStatusMessage(`Your answer is saved: ${label}.`);
      await refreshParticipants();
    } catch (error) {
      setErrorMessage(extractBackendErrorMessage(error, 'Your answer was not saved. Try again.'));
    } finally {
      setIsUpdatingRsvp(false);
    }
  };

  return (
    <>
      <PageLayout className="events-page ui-neutral pt-2 text-base" maxWidth="xl">
        <p className="sr-only" role="status">
          {isLoading ? 'Loading event...' : statusMessage}
        </p>

        {!isLoading && !eventDetails && (
          <div className="py-24 text-center" role="alert">
            <h1 className="text-xl font-semibold text-ink">Event did not load</h1>
            <p className="mt-2 text-ink-muted">{errorMessage ?? 'The event was not found.'}</p>
            <button className={`${primaryButton} mt-6`} type="button" onClick={loadEventDetails}>
              Try again
            </button>
          </div>
        )}

        {eventDetails && errorMessage && (
          <div className="mb-6">
            <Alert variant="error" onDismiss={() => setErrorMessage(null)}>
              {errorMessage}
            </Alert>
          </div>
        )}

        {isLoading && !summary && (
          <div aria-hidden className="animate-pulse-soft grid overflow-hidden rounded-2xl bg-surface-1 lg:grid-cols-3">
            <div className="aspect-3/2 bg-surface-3 lg:col-span-2" />
            <div className="h-64 lg:h-auto" />
          </div>
        )}

        {summary && (
          <EventHeader
            cover={cover === undefined && hasFilesError ? null : cover}
            event={summary}
            isOwner={isOwner || (!eventDetails && Boolean(location.state?.isOwner))}
            showOwnerEmail={canModify}
            onCoverError={onCoverError}
          >
            {!isLoading && isMember && (
              <div className="space-y-6">
                {!isOwner && myRsvp && (
                  <div aria-label="Will you come?" role="group">
                    <p className="mb-2 font-medium text-ink">Will you come?</p>
                    <div className="grid grid-cols-3 gap-2">
                      {RSVP_OPTIONS.map(({ value, label }) => {
                        const isSelected = myRsvp.rsvp_status.toLowerCase() === value;
                        return (
                          <button
                            key={value}
                            aria-pressed={isSelected}
                            className={`focus-ring h-12 rounded-xl font-medium transition-colors disabled:opacity-60 ${
                              isSelected ? 'bg-brand-600 text-white' : 'bg-surface-2 text-ink hover:bg-surface-3'
                            }`}
                            disabled={isUpdatingRsvp}
                            type="button"
                            onClick={() => !isSelected && handleRsvpUpdate(value, label)}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {canModify && (
                  <div className="flex gap-2">
                    <button className={`${primaryButton} flex-1`} type="button" onClick={() => setShowInviteModal(true)}>
                      Invite
                    </button>
                    <DropdownMenu
                      buttonClassName="flex h-12 w-12 items-center justify-center rounded-xl bg-surface-2 text-ink transition-colors hover:bg-surface-3"
                      buttonContent={<MoreHorizontal aria-hidden className="h-5 w-5" />}
                      label="Event actions"
                    >
                      {(close) => (
                        <>
                          <button
                            className={menuItem}
                            type="button"
                            onClick={() => {
                              close();
                              setShowEditModal(true);
                            }}
                          >
                            Edit event
                          </button>
                          {isOwner && (
                            <button
                              className={`${menuItem} text-crimson-700! dark:text-crimson-300!`}
                              type="button"
                              onClick={() => {
                                close();
                                setShowDeleteDialog(true);
                              }}
                            >
                              Delete event
                            </button>
                          )}
                        </>
                      )}
                    </DropdownMenu>
                  </div>
                )}
              </div>
            )}
          </EventHeader>
        )}

        {!isLoading && eventDetails && (
          <>
            {isMember && (
              <EventMedia
                actions={
                  <>
                    {slideshowLink}
                    {files && files.length > 0 && (
                      <button
                        className={secondaryButton}
                        disabled={mediaExport.phase === 'working'}
                        type="button"
                        onClick={mediaExport.start}
                      >
                        {mediaExport.phase === 'working' ? 'Preparing ZIP...' : 'Download ZIP'}
                      </button>
                    )}
                  </>
                }
                files={files}
                hasError={hasFilesError}
                status={<ExportZipStatus mediaExport={mediaExport} />}
                onRetry={loadFiles}
              />
            )}
            {isStranger && (
              <div className="mt-12 flex flex-wrap items-center justify-between gap-4">
                <p className="text-ink-muted">
                  {albums.length > 0
                    ? 'You can see the public albums of this event.'
                    : 'Only participants can see photos and videos of this event.'}
                </p>
                {albums.length > 0 && slideshowLink}
              </div>
            )}

            {(isMember || albums.length > 0) && (
              <EventAlbums
                albums={albums}
                canCreate={isOwner}
                eventUuid={eventUuid}
                files={isStranger || hasFilesError ? undefined : files}
                onCreate={() => setShowCreateAlbumModal(true)}
              />
            )}

            {eventDetails.description && (
              <section aria-labelledby="event-about-title" className="mt-12">
                <h2 className={sectionTitle} id="event-about-title">
                  About
                </h2>
                <p className="mt-4 max-w-prose leading-relaxed whitespace-pre-wrap text-ink wrap-anywhere">
                  {eventDetails.description}
                </p>
              </section>
            )}

            <ParticipantList
              key={participantRefreshKey}
              canModify={canModify}
              canViewList={isMember}
              event={eventDetails}
              isOwner={isOwner}
              onRemoved={refreshCounts}
            />

            {canModify && <GuestLinksCard eventName={eventDetails.event_name} eventUuid={eventUuid} />}
          </>
        )}
      </PageLayout>

      {eventDetails && canModify && (
        <InviteGuestModal
          eventUuid={eventUuid}
          isOpen={showInviteModal}
          onClose={() => setShowInviteModal(false)}
          onInvited={refreshParticipants}
        />
      )}
      {eventDetails && showEditModal && (
        <EditEventModal
          event={eventDetails}
          onClose={() => setShowEditModal(false)}
          onUpdated={(updated) => {
            // The update response has no participant counts.
            setEventDetails({ ...eventDetails, ...updated });
            setStatusMessage('Event updated.');
          }}
        />
      )}
      {showCreateAlbumModal && (
        <CreateAlbumModal
          eventUuid={eventUuid}
          onClose={() => setShowCreateAlbumModal(false)}
          onCreated={(album) => {
            setAlbums((previous) => [...previous, { ...album, mediafiles_count: 0 }]);
            setStatusMessage('Album created.');
          }}
        />
      )}
      {eventDetails && showDeleteDialog && (
        <ConfirmDialog
          confirmLabel="Delete"
          isLoading={isDeleting}
          message={`Are you sure you want to delete "${eventDetails.event_name}"? This action cannot be undone.`}
          title="Delete Event"
          variant="danger"
          onCancel={() => setShowDeleteDialog(false)}
          onConfirm={handleDelete}
        />
      )}
    </>
  );
};

export default EventDetails;
