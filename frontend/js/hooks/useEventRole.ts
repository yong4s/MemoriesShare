import { useEffect, useState } from 'react';

import { getEventDetails, getMyRsvp } from '@/js/api';
import { useAuth } from '@/js/context/AuthContext';

export interface EventRole {
  isOwner: boolean;
  isModerator: boolean;
  /** Owner or moderator. */
  canManage: boolean;
}

export const resolveEventRole = (
  userId: number | undefined,
  ownerId: number | undefined,
  participantRole: string | undefined,
): EventRole => {
  const role = participantRole?.toLowerCase() ?? '';
  const isOwner = role === 'owner' || (userId !== undefined && ownerId === userId);
  const isModerator = !isOwner && role === 'moderator';
  return { isOwner, isModerator, canManage: isOwner || isModerator };
};

/** Current user's role in an event, for pages that do not load the event themselves. */
export const useEventRole = (eventUuid: string | undefined): EventRole => {
  const { user } = useAuth();
  const [ownerId, setOwnerId] = useState<number>();
  const [participantRole, setParticipantRole] = useState<string>();

  useEffect(() => {
    if (!eventUuid) return undefined;
    let isCancelled = false;
    setOwnerId(undefined);
    setParticipantRole(undefined);

    const loadRole = async () => {
      const [eventResult, rsvpResult] = await Promise.allSettled([getEventDetails(eventUuid), getMyRsvp(eventUuid)]);
      if (isCancelled) return;
      if (eventResult.status === 'fulfilled') setOwnerId(eventResult.value.data.owner_id);
      if (rsvpResult.status === 'fulfilled') setParticipantRole(rsvpResult.value.data.role);
    };

    loadRole();
    return () => {
      isCancelled = true;
    };
  }, [eventUuid]);

  return resolveEventRole(user?.id, ownerId, participantRole);
};
