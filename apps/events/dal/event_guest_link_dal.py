from __future__ import annotations

from typing import TYPE_CHECKING

from django.db.models import F
from django.utils import timezone

from apps.events.models.event_guest_link import EventGuestLink
from apps.shared.decorators.database import handle_create_errors
from apps.shared.decorators.database import handle_read_errors
from apps.shared.decorators.database import handle_update_errors

if TYPE_CHECKING:
    from datetime import datetime

    from apps.accounts.models.custom_user import CustomUser
    from apps.events.models.event import Event


class EventGuestLinkDAL:
    """Data access for EventGuestLink. Lookups return None when absent."""

    @handle_create_errors(model_name='EventGuestLink')
    def create_link(
        self,
        event: Event,
        created_by: CustomUser,
        token_hash: str,
        label: str,
        expires_at: datetime,
        max_guests: int,
    ) -> EventGuestLink:
        return EventGuestLink.objects.create(
            event=event,
            created_by=created_by,
            token_hash=token_hash,
            label=label,
            expires_at=expires_at,
            max_guests=max_guests,
        )

    @handle_read_errors(model_name='EventGuestLink')
    def list_for_event(self, event: Event) -> list[EventGuestLink]:
        return list(EventGuestLink.objects.filter(event=event).order_by('-created_at'))

    @handle_read_errors(model_name='EventGuestLink')
    def get_for_event(self, event: Event, link_uuid: str) -> EventGuestLink | None:
        return EventGuestLink.objects.filter(event=event, link_uuid=link_uuid).first()

    @handle_read_errors(model_name='EventGuestLink')
    def get_by_token_hash(self, digest: str) -> EventGuestLink | None:
        return EventGuestLink.objects.select_related('event').filter(token_hash=digest).first()

    @handle_read_errors(model_name='EventGuestLink')
    def get_by_token_hash_for_update(self, digest: str) -> EventGuestLink | None:
        """Row lock serialises concurrent joins against the guest cap. Caller must be atomic."""
        return (
            EventGuestLink.objects.select_for_update(of=('self',))
            .select_related('event')
            .filter(token_hash=digest)
            .first()
        )

    @handle_update_errors(model_name='EventGuestLink')
    def increment_guests_joined(self, link: EventGuestLink) -> EventGuestLink:
        EventGuestLink.objects.filter(pk=link.pk).update(
            guests_joined=F('guests_joined') + 1,
            updated_at=timezone.now(),
        )
        link.refresh_from_db(fields=['guests_joined', 'updated_at'])
        return link

    @handle_update_errors(model_name='EventGuestLink')
    def revoke(self, link: EventGuestLink) -> EventGuestLink:
        if link.revoked_at is None:
            link.revoked_at = timezone.now()
            link.save(update_fields=['revoked_at', 'updated_at'])
        return link
