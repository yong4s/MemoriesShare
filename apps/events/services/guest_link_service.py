from __future__ import annotations

import hashlib
import logging
import secrets
from datetime import datetime
from datetime import timedelta
from typing import Any
from typing import ClassVar
from typing import TYPE_CHECKING
from urllib.parse import urlparse

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.events.exceptions import AnonymousGuestRestrictedError
from apps.events.exceptions import GuestLinkExpiredError
from apps.events.exceptions import GuestLinkFullError
from apps.events.exceptions import GuestLinkNotFoundError
from apps.events.exceptions import GuestLinkRevokedError
from apps.events.models.event_guest_link import EventGuestLink
from apps.events.models.event_participant import EventParticipant
from apps.shared.exceptions import ValidationError
from apps.shared.utils.ngrok import get_ngrok_public_url

if TYPE_CHECKING:
    from apps.accounts.models.custom_user import CustomUser
    from apps.accounts.services.auth_service import AuthService
    from apps.accounts.services.user_service import UserService
    from apps.events.cache.event_cache_invalidator import EventCacheInvalidator
    from apps.events.dal.event_dal import EventDAL
    from apps.events.dal.event_guest_link_dal import EventGuestLinkDAL
    from apps.events.dal.event_participant_dal import EventParticipantDAL
    from apps.events.models.event import Event
    from apps.events.services.permission_service import EventPermissionService

logger = logging.getLogger(__name__)


def guest_link_token_digest(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode('utf-8')).hexdigest()


class GuestLinkService:
    """Persistent guest (QR) links: owner management plus anonymous preview/join."""

    TOKEN_BYTES = 32
    CACHE_SCOPES: ClassVar[list[str]] = ['detail', 'participants', 'statistics']

    def __init__(  # noqa: PLR0913
        self,
        dal: EventGuestLinkDAL,
        event_dal: EventDAL,
        participant_dal: EventParticipantDAL,
        user_service: UserService,
        auth_service: AuthService,
        permission_service: EventPermissionService,
        cache_invalidator: EventCacheInvalidator,
    ) -> None:
        self.dal = dal
        self.event_dal = event_dal
        self.participant_dal = participant_dal
        self.user_service = user_service
        self.auth_service = auth_service
        self.permission_service = permission_service
        self.cache_invalidator = cache_invalidator

    @transaction.atomic
    def create_link(
        self,
        event_uuid: str,
        requested_by: CustomUser,
        label: str = '',
        expires_at: datetime | None = None,
        max_guests: int = EventGuestLink.DEFAULT_MAX_GUESTS,
    ) -> tuple[EventGuestLink, str, str]:
        """Returns (link, raw_token, join_url). The raw token is never stored."""
        if requested_by.is_anonymous_guest:
            action = 'guest link creation'
            raise AnonymousGuestRestrictedError(action)
        event = self._get_manageable_event(event_uuid, requested_by.id)

        raw_token = secrets.token_urlsafe(self.TOKEN_BYTES)
        link = self.dal.create_link(
            event=event,
            created_by=requested_by,
            token_hash=guest_link_token_digest(raw_token),
            label=label,
            expires_at=expires_at or timezone.now() + timedelta(days=EventGuestLink.DEFAULT_TTL_DAYS),
            max_guests=max_guests,
        )
        logger.info('Guest link %s created for event %s by user %s', link.link_uuid, event.event_uuid, requested_by.id)
        return link, raw_token, self._build_join_url(raw_token)

    def list_links(self, event_uuid: str, requested_by_user_id: int) -> list[EventGuestLink]:
        event = self._get_manageable_event(event_uuid, requested_by_user_id)
        return self.dal.list_for_event(event)

    @transaction.atomic
    def revoke_link(self, event_uuid: str, link_uuid: str, requested_by_user_id: int) -> EventGuestLink:
        """Idempotent. Stops new previews/joins; existing guests are unaffected."""
        event = self._get_manageable_event(event_uuid, requested_by_user_id)
        link = self.dal.get_for_event(event, link_uuid)
        if link is None:
            raise GuestLinkNotFoundError
        link = self.dal.revoke(link)
        logger.info('Guest link %s revoked by user %s', link.link_uuid, requested_by_user_id)
        return link

    def get_preview(self, raw_token: str) -> Event:
        link = self.dal.get_by_token_hash(guest_link_token_digest(raw_token))
        return self._ensure_usable(link).event

    @transaction.atomic
    def join(self, raw_token: str, display_name: str) -> dict[str, Any]:
        """Create an anonymous guest, add them as GUEST and return a JWT pair."""
        link = self._ensure_usable(self.dal.get_by_token_hash_for_update(guest_link_token_digest(raw_token)))
        event = link.event

        user = self.user_service.create_anonymous_guest(
            guest_name=display_name,
            invite_token_used=str(link.link_uuid),
        )
        participant = self.participant_dal.create_participant({
            'event': event,
            'user': user,
            'role': EventParticipant.Role.GUEST,
            'rsvp_status': EventParticipant.RsvpStatus.ACCEPTED,
            'guest_name': display_name,
            'invite_token_used': str(link.link_uuid),
            'join_method': 'qr_code',
            'responded_at': timezone.now(),
        })
        self.dal.increment_guests_joined(link)
        tokens = self.auth_service.issue_tokens_for_user(user)
        self.cache_invalidator.invalidate(event.event_uuid, [user.id], self.CACHE_SCOPES)

        logger.info('Anonymous guest %s joined event %s via guest link %s', user.id, event.event_uuid, link.link_uuid)
        return {
            **tokens,
            'user': user,
            'event': event,
            'participant_id': participant.id,
        }

    def _get_manageable_event(self, event_uuid: str, user_id: int) -> Event:
        event = self.event_dal.get_event_by_uuid_with_participants(event_uuid)
        self.permission_service.validate_modify_access(event, user_id)
        return event

    @staticmethod
    def _ensure_usable(link: EventGuestLink | None) -> EventGuestLink:
        if link is None:
            raise GuestLinkNotFoundError
        if link.is_revoked:
            raise GuestLinkRevokedError
        if link.is_expired:
            raise GuestLinkExpiredError
        if link.is_full:
            raise GuestLinkFullError
        return link

    @staticmethod
    def _build_join_url(raw_token: str) -> str:
        """Token goes in the URL fragment so it never reaches server logs or Referer headers."""
        base = ''
        if getattr(settings, 'ENVIRONMENT', '') == 'development':
            base = get_ngrok_public_url() or ''
        base = base or str(getattr(settings, 'FRONTEND_URL', '')).strip()
        parsed = urlparse(base)
        if parsed.scheme not in {'http', 'https'} or not parsed.netloc:
            msg = 'FRONTEND_URL must be a valid absolute URL with http/https scheme'
            raise ValidationError(msg, error_code='guest_link_frontend_url_invalid')

        path = str(getattr(settings, 'GUEST_LINK_JOIN_PATH', '/guest')).strip() or '/guest'
        if not path.startswith('/'):
            path = f'/{path}'
        return f'{base.rstrip('/')}{path}#token={raw_token}'
