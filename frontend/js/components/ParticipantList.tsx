import { UserMinus } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import { EventDetailResponse, EventParticipantListItem, listEventParticipants, removeEventParticipant } from '@/js/api';
import { quietButton, sectionTitle } from '@/js/components/neutralStyles';
import { ConfirmDialog } from '@/js/components/ui';
import { extractBackendErrorMessage } from '@/js/utils';

const INITIAL_COUNT = 12;

const ANSWERS: Record<string, string> = {
  accepted: 'Going',
  confirmed_plus_one: 'Going, +1',
  maybe: 'Maybe',
  tentative: 'Maybe',
  declined: 'Not going',
  declined_with_regret: 'Not going',
  pending: 'No answer yet',
};

const formatAnswer = (status: string): string => {
  const key = status.toLowerCase();
  return ANSWERS[key] ?? key.replaceAll('_', ' ');
};

const ROLES: Record<string, string> = { owner: 'Owner', moderator: 'Moderator' };

const getName = (participant: EventParticipantListItem): string =>
  participant.user_name || participant.guest_name || 'Unknown';

const summarize = (event: EventDetailResponse): string =>
  [
    `${event.attending_count} going${event.maybe_count > 0 ? `, including ${event.maybe_count} maybe` : ''}`,
    event.not_attending_count > 0 && `${event.not_attending_count} not going`,
    event.pending_count > 0 && `${event.pending_count} without an answer`,
  ]
    .filter(Boolean)
    .join(', ');

interface ParticipantListProps {
  event: EventDetailResponse;
  /** The API lists people only to participants. */
  canViewList: boolean;
  canModify: boolean;
  isOwner: boolean;
  onRemoved: () => void;
}

const ParticipantList = ({ event, canViewList, canModify, isOwner, onRemoved }: ParticipantListProps) => {
  const [participants, setParticipants] = useState<EventParticipantListItem[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const [participantToRemove, setParticipantToRemove] = useState<EventParticipantListItem | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);

  const eventUuid = event.event_uuid;

  // Mirrors the backend: the owner is never removable, moderators only by the owner.
  const canRemove = (role: string): boolean =>
    canModify && role.toLowerCase() !== 'owner' && (isOwner || role.toLowerCase() !== 'moderator');

  const handleRemove = async (): Promise<void> => {
    if (!participantToRemove) return;
    setIsRemoving(true);
    setErrorMessage(null);
    try {
      await removeEventParticipant(eventUuid, participantToRemove.id);
      setParticipants((previous) => previous.filter(({ id }) => id !== participantToRemove.id));
      onRemoved();
    } catch (error) {
      setErrorMessage(extractBackendErrorMessage(error, 'The participant was not removed. Try again.'));
    } finally {
      setIsRemoving(false);
      setParticipantToRemove(null);
    }
  };

  useEffect(() => {
    if (!canViewList) return;

    const loadParticipants = async () => {
      try {
        const response = await listEventParticipants(eventUuid);
        const data = response.data;
        setParticipants(data.participants ?? (data as unknown as EventParticipantListItem[]) ?? []);
      } catch (error) {
        setErrorMessage(extractBackendErrorMessage(error, 'Participants did not load.'));
      }
    };

    loadParticipants();
  }, [eventUuid, canViewList]);

  const visible = showAll ? participants : participants.slice(0, INITIAL_COUNT);

  return (
    <section aria-labelledby="event-participants-title" className="mt-12">
      <h2 className={sectionTitle} id="event-participants-title">
        Participants <span className="font-normal text-ink-muted">{event.total_participants}</span>
      </h2>
      <p className="mt-2 text-ink-muted">{summarize(event)}</p>

      {errorMessage && (
        <p className="mt-4 text-ink" role="alert">
          {errorMessage}
        </p>
      )}

      {visible.length > 0 && (
        <ul className="mt-6 grid grid-cols-1 gap-x-12 gap-y-4 md:grid-cols-2">
          {visible.map((participant) => {
            const name = getName(participant);
            const role = ROLES[participant.role.toLowerCase()];

            return (
              <li key={participant.id} className="flex items-center gap-4">
                <span
                  aria-hidden
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface-3 font-semibold text-ink"
                >
                  {name[0].toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ink" title={name}>
                    {name}
                  </span>
                  {role && <span className="block text-ink-muted">{role}</span>}
                </span>
                <span className="shrink-0 text-ink-muted">{formatAnswer(participant.rsvp_status)}</span>
                {canRemove(participant.role) && (
                  <button
                    aria-label={`Remove ${name}`}
                    className="focus-ring -ml-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink"
                    title="Remove from event"
                    type="button"
                    onClick={() => setParticipantToRemove(participant)}
                  >
                    <UserMinus aria-hidden className="h-5 w-5" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {participants.length > visible.length && (
        <div className="mt-6 text-center">
          <button className={quietButton} type="button" onClick={() => setShowAll(true)}>
            Show all {participants.length}
          </button>
        </div>
      )}

      {participantToRemove &&
        createPortal(
          <ConfirmDialog
            confirmLabel="Remove"
            isLoading={isRemoving}
            message={`Remove ${getName(participantToRemove)} from the event? They lose access to it; photos they already uploaded stay.`}
            title="Remove Participant"
            variant="danger"
            onCancel={() => setParticipantToRemove(null)}
            onConfirm={handleRemove}
          />,
          document.body,
        )}
    </section>
  );
};

export default ParticipantList;
