import uuid

from django.conf import settings
from django.db import models
from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from apps.events.models.event import Event
from apps.shared.base.models import BaseModel


class EventGuestLink(BaseModel):
    """Persistent, revocable QR/guest link. Only a SHA-256 of the raw token is stored."""

    DEFAULT_TTL_DAYS = 30
    MAX_TTL_DAYS = 365
    DEFAULT_MAX_GUESTS = 300
    MAX_GUESTS_LIMIT = 5000
    LABEL_MAX_LENGTH = 100

    link_uuid = models.UUIDField(_('Link UUID'), unique=True, default=uuid.uuid4, editable=False)
    event = models.ForeignKey(
        Event,
        on_delete=models.CASCADE,
        related_name='guest_links',
        verbose_name=_('Event'),
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='+',
        verbose_name=_('Created By'),
    )
    label = models.CharField(_('Label'), max_length=LABEL_MAX_LENGTH, blank=True)
    token_hash = models.CharField(_('Token Hash'), max_length=64, unique=True, editable=False)
    expires_at = models.DateTimeField(_('Expires At'))
    max_guests = models.PositiveIntegerField(_('Maximum Guests'))
    guests_joined = models.PositiveIntegerField(_('Guests Joined'), default=0)
    revoked_at = models.DateTimeField(_('Revoked At'), null=True, blank=True)

    class Meta:
        verbose_name = _('Event Guest Link')
        verbose_name_plural = _('Event Guest Links')
        ordering = ['-created_at']
        constraints = [
            models.CheckConstraint(
                check=models.Q(guests_joined__lte=models.F('max_guests')),
                name='guest_link_joined_within_cap',
            ),
        ]

    def __str__(self):
        return f'Guest link {self.link_uuid} for event {self.event_id}'

    @property
    def is_revoked(self) -> bool:
        return self.revoked_at is not None

    @property
    def is_expired(self) -> bool:
        return timezone.now() >= self.expires_at

    @property
    def is_full(self) -> bool:
        return self.guests_joined >= self.max_guests

    @property
    def is_active(self) -> bool:
        return not (self.is_revoked or self.is_expired or self.is_full)

    @property
    def status(self) -> str:
        if self.is_revoked:
            return 'revoked'
        if self.is_expired:
            return 'expired'
        if self.is_full:
            return 'full'
        return 'active'
