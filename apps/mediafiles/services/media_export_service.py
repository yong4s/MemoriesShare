import logging
import uuid
from datetime import timedelta
from typing import Any

from django.db import transaction
from django.utils import timezone

from apps.albums.dal.album_dal import AlbumDAL
from apps.albums.models import Album
from apps.events.dal.event_dal import EventDAL
from apps.events.exceptions import EventNotFoundError
from apps.events.models import Event
from apps.events.services.permission_service import EventPermissionService
from apps.mediafiles.dal.media_export_dal import MediaExportDAL
from apps.mediafiles.dal.media_file_dal import MediaFileDAL
from apps.mediafiles.exceptions import AlbumNotFoundForMediaError
from apps.mediafiles.exceptions import MediaExportEmptyError
from apps.mediafiles.exceptions import MediaExportLimitError
from apps.mediafiles.exceptions import MediaExportNotFoundError
from apps.mediafiles.exceptions import MediaExportPermissionError
from apps.mediafiles.exceptions import MediaExportTooLargeError
from apps.mediafiles.models import MediaExport
from apps.mediafiles.services.media_file_s3_service import MediaFileS3Service
from apps.mediafiles.tasks import build_media_export_task
from apps.mediafiles.utils.zip_export import get_export_config
from apps.mediafiles.utils.zip_export import safe_component
from apps.shared.exceptions import ResourceNotFoundError
from apps.shared.storage.optimized_s3_service import get_optimized_s3_service

logger = logging.getLogger(__name__)


class MediaExportService:
    """Request side of ZIP exports: create (deduplicated) and report status. Building runs in Celery."""

    def __init__(
        self,
        dal: MediaExportDAL,
        media_file_dal: MediaFileDAL,
        s3_service: MediaFileS3Service,
        permission_service: EventPermissionService,
        event_dal: EventDAL,
        album_dal: AlbumDAL,
    ):
        self.dal = dal
        self.media_file_dal = media_file_dal
        self.s3_service = s3_service
        self.permission_service = permission_service
        self.event_dal = event_dal
        self.album_dal = album_dal
        self.config = get_export_config()

    @transaction.atomic
    def request_export(self, user_id: int, event_uuid: str, album_uuid: str | None = None) -> tuple[dict, bool]:
        """Return (export payload, created). An in-progress export for the same scope is returned as is."""
        event = self._get_event(event_uuid)
        if not self.permission_service.is_user_participant(event, user_id):
            raise MediaExportPermissionError
        album = self._get_album_for_event(album_uuid, event) if album_uuid else None

        existing = self.dal.get_active(user_id, event, album)
        if existing is not None:
            if not self._is_stale(existing):
                return self._serialize(existing, event, album), False
            # Worker died mid-build; the sweep aborts any multipart upload it left open.
            self.dal.mark_failed(existing.pk, 'stale', upload_aborted=not existing.s3_upload_id)

        if self.dal.count_active_for_user(user_id) >= self.config.max_active_per_user:
            raise MediaExportLimitError(self.config.max_active_per_user)

        file_count, total_bytes = self.media_file_dal.get_export_stats(event, album)
        if file_count == 0:
            raise MediaExportEmptyError
        if file_count > self.config.max_files or total_bytes > self.config.max_bytes:
            raise MediaExportTooLargeError(self.config.max_files, self.config.max_bytes)

        export_uuid = uuid.uuid4()
        export, created = self.dal.create_unless_active({
            'export_uuid': export_uuid,
            'event': event,
            'album': album,
            'requested_by_id': user_id,
            's3_object_key': self._archive_key(event, album, export_uuid),
        })
        if created:
            export_uuid_str = str(export.export_uuid)
            transaction.on_commit(lambda: build_media_export_task.delay(export_uuid_str))
            logger.info('Media export %s requested by user %s for event %s', export_uuid_str, user_id, event_uuid)
        return self._serialize(export, event, album), created

    def get_export(self, user_id: int, export_uuid: str) -> dict:
        """Status of the caller's own export, with a short-lived download URL when ready."""
        try:
            export = self.dal.get_by_uuid_with_relations(export_uuid)
        except ResourceNotFoundError as exc:
            raise MediaExportNotFoundError from exc
        if export.requested_by_id != user_id:
            raise MediaExportNotFoundError
        if not self.permission_service.is_user_participant(export.event, user_id):
            raise MediaExportPermissionError
        return self._serialize(export, export.event, export.album, with_download_url=True)

    def _serialize(
        self, export: MediaExport, event: Event, album: Album | None, *, with_download_url: bool = False
    ) -> dict[str, Any]:
        status = export.status
        if status == MediaExport.Status.READY and export.expires_at and export.expires_at <= timezone.now():
            status = MediaExport.Status.EXPIRED  # sweep has not run yet; never hand out the URL
        payload: dict[str, Any] = {
            'export_uuid': str(export.export_uuid),
            'status': status,
            'event_uuid': str(event.event_uuid),
            'album_uuid': str(album.album_uuid) if album else None,
            'file_count': export.file_count if status == MediaExport.Status.READY else None,
            'skipped_count': export.skipped_count if status == MediaExport.Status.READY else None,
            'archive_size': export.archive_size if status == MediaExport.Status.READY else None,
            'error_code': export.error_code or None,
            'created_at': export.created_at.isoformat(),
            'completed_at': export.completed_at.isoformat() if export.completed_at else None,
            'expires_at': export.expires_at.isoformat() if export.expires_at else None,
            'download_url': None,
            'download_url_expires_in': None,
        }
        if with_download_url and status == MediaExport.Status.READY:
            payload['download_url'] = self.s3_service.generate_download_url(
                export.s3_object_key,
                filename=self._download_filename(event, album),
                expires_in=self.config.download_url_ttl_seconds,
            )
            payload['download_url_expires_in'] = self.config.download_url_ttl_seconds
        return payload

    def _is_stale(self, export: MediaExport) -> bool:
        return export.updated_at < timezone.now() - timedelta(seconds=self.config.stale_after_seconds)

    @staticmethod
    def _archive_key(event: Event, album: Album | None, export_uuid: uuid.UUID) -> str:
        """Under the event prefix (album exports under the album's), so their deletion removes it."""
        prefix = event.s3_prefix or f'events/{event.event_uuid}'
        if album is not None:
            prefix = f'{prefix}/albums/{album.album_uuid}'
        return f'{prefix}/exports/{export_uuid}.zip'

    @staticmethod
    def _download_filename(event: Event, album: Album | None) -> str:
        name = event.event_name if album is None else f'{event.event_name} - {album.name}'
        return f'{safe_component(name, 'media')}.zip'

    def _get_event(self, event_uuid: str) -> Event:
        try:
            return self.event_dal.get_event_by_uuid_with_participants(event_uuid)
        except ResourceNotFoundError as exc:
            raise EventNotFoundError(str(event_uuid)) from exc

    def _get_album_for_event(self, album_uuid: str, event: Event) -> Album:
        album = self.album_dal.find_by_uuid_for_event(album_uuid, event)
        if album is None:
            raise AlbumNotFoundForMediaError(str(album_uuid))
        return album


def get_media_export_service() -> MediaExportService:
    return MediaExportService(
        dal=MediaExportDAL(),
        media_file_dal=MediaFileDAL(),
        s3_service=MediaFileS3Service(s3_service=get_optimized_s3_service()),
        permission_service=EventPermissionService(),
        event_dal=EventDAL(),
        album_dal=AlbumDAL(),
    )
