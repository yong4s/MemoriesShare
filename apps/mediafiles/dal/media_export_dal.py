from datetime import datetime
from typing import Any

from django.db import IntegrityError
from django.db import transaction
from django.utils import timezone

from apps.mediafiles.models import MediaExport
from apps.shared.decorators.database import handle_db_errors

_ACTIVE = MediaExport.ACTIVE_STATUSES


class MediaExportDAL:
    """Data Access Layer for MediaExport. State changes are conditional updates, safe under races."""

    @handle_db_errors(operation_type='read', model_name='MediaExport')
    def get_active(self, user_id: int, event, album=None) -> MediaExport | None:
        return MediaExport.objects.filter(requested_by_id=user_id, event=event, album=album, status__in=_ACTIVE).first()

    @handle_db_errors(operation_type='read', model_name='MediaExport')
    def count_active_for_user(self, user_id: int) -> int:
        return MediaExport.objects.filter(requested_by_id=user_id, status__in=_ACTIVE).count()

    @handle_db_errors(operation_type='create', model_name='MediaExport')
    def create_unless_active(self, data: dict[str, Any]) -> tuple[MediaExport, bool]:
        """Create an export; if a concurrent request won the partial unique constraint, return that one."""
        try:
            with transaction.atomic():
                return MediaExport.objects.create(**data), True
        except IntegrityError:
            existing = self.get_active(data['requested_by_id'], data['event'], data.get('album'))
            if existing is None:
                raise
            return existing, False

    @handle_db_errors(operation_type='read', model_name='MediaExport')
    def get_by_uuid_with_relations(self, export_uuid: str) -> MediaExport:
        return (
            MediaExport.objects.select_related('event', 'album')
            .prefetch_related('event__participants_through')
            .get(export_uuid=export_uuid)
        )

    @handle_db_errors(operation_type='read', model_name='MediaExport')
    def find_by_uuid_with_relations(self, export_uuid: str) -> MediaExport | None:
        return (
            MediaExport.objects.select_related('event', 'album')
            .prefetch_related('event__participants_through')
            .filter(export_uuid=export_uuid)
            .first()
        )

    @handle_db_errors(operation_type='update', model_name='MediaExport')
    def claim(self, export_uuid: str) -> bool:
        """pending -> processing; False if another worker claimed it or it was cancelled/deleted"""
        now = timezone.now()
        return bool(
            MediaExport.objects.filter(export_uuid=export_uuid, status=MediaExport.Status.PENDING).update(
                status=MediaExport.Status.PROCESSING, started_at=now, updated_at=now
            )
        )

    @handle_db_errors(operation_type='update', model_name='MediaExport')
    def set_upload_id(self, pk: int, upload_id: str) -> bool:
        return bool(
            MediaExport.objects.filter(pk=pk, status=MediaExport.Status.PROCESSING).update(
                s3_upload_id=upload_id, updated_at=timezone.now()
            )
        )

    @handle_db_errors(operation_type='read', model_name='MediaExport')
    def is_processing(self, pk: int) -> bool:
        return MediaExport.objects.filter(pk=pk, status=MediaExport.Status.PROCESSING).exists()

    @handle_db_errors(operation_type='update', model_name='MediaExport')
    def mark_ready(
        self, pk: int, *, archive_size: int, file_count: int, skipped_count: int, expires_at: datetime
    ) -> bool:
        now = timezone.now()
        return bool(
            MediaExport.objects.filter(pk=pk, status=MediaExport.Status.PROCESSING).update(
                status=MediaExport.Status.READY,
                s3_upload_id='',
                archive_size=archive_size,
                file_count=file_count,
                skipped_count=skipped_count,
                completed_at=now,
                expires_at=expires_at,
                updated_at=now,
            )
        )

    @handle_db_errors(operation_type='update', model_name='MediaExport')
    def mark_failed(self, pk: int, error_code: str, *, upload_aborted: bool = True) -> bool:
        """active -> failed. Keeps s3_upload_id when the abort did not succeed, for the sweep to retry."""
        now = timezone.now()
        fields: dict[str, Any] = {
            'status': MediaExport.Status.FAILED,
            'error_code': error_code,
            'completed_at': now,
            'updated_at': now,
        }
        if upload_aborted:
            fields['s3_upload_id'] = ''
        return bool(MediaExport.objects.filter(pk=pk, status__in=_ACTIVE).update(**fields))

    @handle_db_errors(operation_type='update', model_name='MediaExport')
    def fail_pending(self, export_uuid: str, error_code: str) -> bool:
        now = timezone.now()
        return bool(
            MediaExport.objects.filter(export_uuid=export_uuid, status=MediaExport.Status.PENDING).update(
                status=MediaExport.Status.FAILED, error_code=error_code, completed_at=now, updated_at=now
            )
        )

    @handle_db_errors(operation_type='update', model_name='MediaExport')
    def clear_upload_id(self, pk: int) -> int:
        return MediaExport.objects.filter(pk=pk).exclude(status__in=_ACTIVE).update(s3_upload_id='')

    @handle_db_errors(operation_type='read', model_name='MediaExport')
    def get_ready_due_for_expiry(self, now: datetime, limit: int) -> list[tuple[int, str]]:
        return list(
            MediaExport.objects.filter(status=MediaExport.Status.READY, expires_at__lte=now)
            .order_by('expires_at')
            .values_list('pk', 's3_object_key')[:limit]
        )

    @handle_db_errors(operation_type='update', model_name='MediaExport')
    def mark_expired(self, pks: list[int]) -> int:
        return MediaExport.objects.filter(pk__in=pks, status=MediaExport.Status.READY).update(
            status=MediaExport.Status.EXPIRED, updated_at=timezone.now()
        )

    @handle_db_errors(operation_type='read', model_name='MediaExport')
    def get_stale_active(self, updated_before: datetime, limit: int) -> list[MediaExport]:
        return list(
            MediaExport.objects.filter(status__in=_ACTIVE, updated_at__lt=updated_before).order_by('updated_at')[:limit]
        )

    @handle_db_errors(operation_type='read', model_name='MediaExport')
    def get_finished_with_open_upload(self, limit: int) -> list[tuple[int, str, str]]:
        """Failed/expired exports whose multipart upload abort has not succeeded yet"""
        return list(
            MediaExport.objects.exclude(status__in=_ACTIVE)
            .exclude(s3_upload_id='')
            .values_list('pk', 's3_object_key', 's3_upload_id')[:limit]
        )
