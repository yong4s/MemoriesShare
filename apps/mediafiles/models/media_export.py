import uuid
from typing import ClassVar

from django.conf import settings
from django.db import models

from apps.albums.models import Album
from apps.shared.base.models import BaseModel


class MediaExport(BaseModel):
    """A ZIP archive of an event's (or one album's) media, built asynchronously."""

    class Status(models.TextChoices):
        PENDING = 'pending', 'Pending'
        PROCESSING = 'processing', 'Processing'
        READY = 'ready', 'Ready'
        FAILED = 'failed', 'Failed'
        EXPIRED = 'expired', 'Expired'

    ACTIVE_STATUSES = (Status.PENDING, Status.PROCESSING)

    export_uuid = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    event = models.ForeignKey('events.Event', on_delete=models.CASCADE, related_name='media_exports')
    album = models.ForeignKey(Album, on_delete=models.CASCADE, null=True, blank=True, related_name='media_exports')
    requested_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='media_exports')
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.PENDING)
    s3_object_key = models.CharField(max_length=500)
    # Set while a multipart upload is open, so a crashed build can be aborted.
    s3_upload_id = models.CharField(max_length=1024, blank=True, default='')
    file_count = models.PositiveIntegerField(default=0)
    skipped_count = models.PositiveIntegerField(default=0)
    archive_size = models.BigIntegerField(default=0)
    error_code = models.CharField(max_length=64, blank=True, default='')
    started_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    expires_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints: ClassVar[list[models.UniqueConstraint]] = [
            models.UniqueConstraint(
                fields=['requested_by', 'event'],
                condition=models.Q(album__isnull=True, status__in=['pending', 'processing']),
                name='mediaexport_one_active_per_event',
            ),
            models.UniqueConstraint(
                fields=['requested_by', 'album'],
                condition=models.Q(album__isnull=False, status__in=['pending', 'processing']),
                name='mediaexport_one_active_per_album',
            ),
        ]
        indexes: ClassVar[list[models.Index]] = [
            models.Index(fields=['status', 'expires_at'], name='mediaexport_status_expires_idx'),
            models.Index(fields=['status', 'updated_at'], name='mediaexport_status_updated_idx'),
        ]

    def __str__(self) -> str:
        return f'MediaExport {self.export_uuid} ({self.status})'
