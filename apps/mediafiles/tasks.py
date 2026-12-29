import logging
import uuid
from collections.abc import Iterator
from datetime import timedelta

from botocore.exceptions import BotoCoreError
from botocore.exceptions import ClientError
from celery.exceptions import SoftTimeLimitExceeded
from django.conf import settings
from django.core.cache import cache
from django.db import transaction
from django.utils import timezone

from apps.events.services.permission_service import EventPermissionService
from apps.mediafiles.dal.media_export_dal import MediaExportDAL
from apps.mediafiles.dal.media_file_dal import MediaFileDAL
from apps.mediafiles.models import MediaExport
from apps.mediafiles.models.media_file import MediaFile
from apps.mediafiles.utils.thumbnail import derive_thumbnail_key
from apps.mediafiles.utils.thumbnail import generate_thumbnail_bytes
from apps.mediafiles.utils.thumbnail import is_image_mime_type
from apps.mediafiles.utils.zip_export import abort_multipart_upload
from apps.mediafiles.utils.zip_export import ArchiveEntry
from apps.mediafiles.utils.zip_export import ArchiveError
from apps.mediafiles.utils.zip_export import ArchiveNamer
from apps.mediafiles.utils.zip_export import build_zip_to_s3
from apps.mediafiles.utils.zip_export import delete_s3_keys
from apps.mediafiles.utils.zip_export import get_export_config
from apps.mediafiles.utils.zip_export import get_export_s3_client
from apps.mediafiles.utils.zip_export import split_ext
from apps.mediafiles.utils.zip_export import UploadTarget
from apps.shared.storage.optimized_s3_service import get_optimized_s3_service
from settings.celery import app

logger = logging.getLogger(__name__)

S3_DELETE_BATCH_LIMIT = 1000

EXPORT_SOFT_TIME_LIMIT = int(getattr(settings, 'MEDIA_EXPORT_SOFT_TIME_LIMIT_SECONDS', 3600))
EXPORT_SLOT_KEY = 'mediafiles:export:slot'
EXPORT_SLOT_RETRY_SECONDS = 60
EXPORT_SLOT_MAX_RETRIES = 120
EXPORT_DB_BATCH_SIZE = 500
EXPORT_SWEEP_BATCH_SIZE = 500


@app.task(
    bind=True,
    autoretry_for=(Exception,),
    retry_kwargs={'max_retries': 3, 'countdown': 60},
    retry_backoff=True,
    retry_jitter=True,
)
def generate_thumbnail_task(self, media_file_uuid: str):
    """Generate a JPEG thumbnail for an uploaded image and store it in S3.

    This task is idempotent — if the thumbnail already exists, it returns early.
    Dispatched after upload confirmation for image MIME types.
    """
    try:
        media_file = MediaFile.objects.get(file_uuid=media_file_uuid)
    except MediaFile.DoesNotExist:
        logger.warning('MediaFile %s not found, skipping thumbnail generation', media_file_uuid)
        return

    if not is_image_mime_type(media_file.file_type):
        logger.debug('MediaFile %s is not an image (%s), skipping', media_file_uuid, media_file.file_type)
        return

    thumbnail_key = derive_thumbnail_key(media_file.S3_object_key)
    s3_service = get_optimized_s3_service()

    # Idempotent: skip if thumbnail already exists
    if s3_service.object_exists(thumbnail_key):
        logger.debug('Thumbnail already exists for %s, skipping', media_file_uuid)
        return

    original_bytes = s3_service.download_object(media_file.S3_object_key)
    logger.info('Generating thumbnail for %s (%d bytes original)', media_file_uuid, len(original_bytes))

    thumbnail_bytes = generate_thumbnail_bytes(original_bytes)
    s3_service.upload_object(thumbnail_key, thumbnail_bytes, content_type='image/jpeg')

    logger.info(
        'Thumbnail generated for %s: %s (%d bytes)',
        media_file_uuid,
        thumbnail_key,
        len(thumbnail_bytes),
    )


@app.task(
    bind=True,
    autoretry_for=(Exception,),
    retry_kwargs={'max_retries': 5, 'countdown': 30},
    retry_backoff=True,
    retry_jitter=True,
)
def cleanup_media_file_s3_task(self, object_key: str, thumbnail_key: str | None = None) -> None:
    """Delete a media file's S3 objects after its DB row was deleted.

    Dispatched via ``transaction.on_commit`` so it only runs once the delete has
    committed — a rolled-back delete never destroys the object. Idempotent:
    deleting an already-absent key is a no-op.
    """
    s3_service = get_optimized_s3_service()
    s3_service.delete_object(object_key)
    if thumbnail_key:
        s3_service.delete_object(thumbnail_key)
    logger.info('Cleaned up S3 objects for deleted media file (key=%s)', object_key)


@app.task(
    autoretry_for=(Exception,),
    retry_kwargs={'max_retries': 5, 'countdown': 30},
    retry_backoff=True,
    retry_jitter=True,
)
def cleanup_s3_keys_task(keys: list[str]) -> None:
    """Delete exact S3 keys (at most S3_DELETE_BATCH_LIMIT). Idempotent."""
    if not keys:
        return
    s3_service = get_optimized_s3_service()
    response = s3_service.s3_client.delete_objects(
        Bucket=s3_service.bucket_name,
        Delete={'Objects': [{'Key': key} for key in keys], 'Quiet': True},
    )
    errors = response.get('Errors') or []
    if errors:
        msg = f'Failed to delete {len(errors)} of {len(keys)} S3 objects: {errors[:5]}'
        raise RuntimeError(msg)
    logger.info('Cleaned up %d S3 objects by key', len(keys))


def schedule_s3_keys_cleanup(keys: list[str]) -> None:
    """Register post-commit deletion of ``keys``, batched per DeleteObjects limit."""
    for start in range(0, len(keys), S3_DELETE_BATCH_LIMIT):
        batch = keys[start : start + S3_DELETE_BATCH_LIMIT]
        transaction.on_commit(lambda batch=batch: cleanup_s3_keys_task.delay(batch))


def _acquire_export_slot() -> str | None:
    """One export builds at a time per deployment, leaving other worker slots for thumbnails."""
    token = uuid.uuid4().hex
    return token if cache.add(EXPORT_SLOT_KEY, token, timeout=EXPORT_SOFT_TIME_LIMIT + 300) else None


def _release_export_slot(token: str) -> None:
    if cache.get(EXPORT_SLOT_KEY) == token:
        cache.delete(EXPORT_SLOT_KEY)


@app.task(bind=True, soft_time_limit=EXPORT_SOFT_TIME_LIMIT, time_limit=EXPORT_SOFT_TIME_LIMIT + 120)
def build_media_export_task(self, export_uuid: str) -> None:
    """Build a MediaExport archive. Not auto-retried: a failed build ends in status=failed."""
    token = _acquire_export_slot()
    if token is None:
        if self.request.retries >= EXPORT_SLOT_MAX_RETRIES:
            MediaExportDAL().fail_pending(export_uuid, 'queue_timeout')
            return
        raise self.retry(countdown=EXPORT_SLOT_RETRY_SECONDS, max_retries=EXPORT_SLOT_MAX_RETRIES)
    try:
        _build_media_export(export_uuid)
    finally:
        _release_export_slot(token)


def _build_media_export(export_uuid: str) -> None:
    dal = MediaExportDAL()
    if not dal.claim(export_uuid):
        logger.info('Media export %s is no longer pending, skipping', export_uuid)
        return
    export = dal.find_by_uuid_with_relations(export_uuid)
    if export is None:
        return
    if not EventPermissionService().is_user_participant(export.event, export.requested_by_id):
        dal.mark_failed(export.pk, 'permission_revoked')
        return

    config = get_export_config()
    client = get_export_s3_client()
    bucket = get_optimized_s3_service().bucket_name
    key = export.s3_object_key

    try:
        upload_id = client.create_multipart_upload(Bucket=bucket, Key=key, ContentType='application/zip')['UploadId']
    except (ClientError, BotoCoreError):
        logger.exception('Media export %s: could not start multipart upload', export_uuid)
        dal.mark_failed(export.pk, 'storage_error')
        raise

    target = UploadTarget(client=client, bucket=bucket, key=key, upload_id=upload_id)
    if not dal.set_upload_id(export.pk, upload_id):
        # Cancelled between claim and upload start (event/album deleted or failed as stale).
        abort_multipart_upload(target)
        return

    try:
        result = build_zip_to_s3(
            target,
            _archive_entries(export),
            max_bytes=config.max_bytes,
            max_files=config.max_files,
            still_wanted=lambda: dal.is_processing(export.pk),
        )
    except ArchiveError as exc:
        aborted = abort_multipart_upload(target)
        dal.mark_failed(export.pk, exc.error_code, upload_aborted=aborted)
        logger.info('Media export %s ended without archive: %s', export_uuid, exc.error_code)
        return
    except Exception as exc:
        logger.exception('Media export %s failed', export_uuid)
        aborted = abort_multipart_upload(target)
        error_code = 'timeout' if isinstance(exc, SoftTimeLimitExceeded) else 'build_failed'
        dal.mark_failed(export.pk, error_code, upload_aborted=aborted)
        raise

    expires_at = timezone.now() + timedelta(seconds=config.ttl_seconds)
    marked = dal.mark_ready(
        export.pk,
        archive_size=result.archive_size,
        file_count=result.file_count,
        skipped_count=result.skipped_count,
        expires_at=expires_at,
    )
    if not marked:
        # Event/album deleted (or export failed as stale) while the upload completed.
        client.delete_object(Bucket=bucket, Key=key)
        logger.info('Media export %s cancelled after upload; archive deleted', export_uuid)
        return
    logger.info(
        'Media export %s ready: %d files, %d skipped, %d bytes',
        export_uuid,
        result.file_count,
        result.skipped_count,
        result.archive_size,
    )


def _archive_entries(export: MediaExport) -> Iterator[ArchiveEntry]:
    """Files in scope by pk; event exports get one folder per album."""
    media_dal = MediaFileDAL()
    namer = ArchiveNamer()
    album_id = export.album_id
    after_pk = 0
    while True:
        rows = media_dal.get_export_batch(export.event_id, album_id, after_pk, EXPORT_DB_BATCH_SIZE)
        if not rows:
            return
        for row in rows:
            folder = '' if album_id else namer.folder(row['album_id'], row['album_id__name'])
            fallback = f'{row['file_uuid']}{split_ext(row['S3_object_key'])[1]}'
            yield ArchiveEntry(
                source_key=row['S3_object_key'],
                arcname=namer.file(folder, row['file_name'], fallback),
                size_hint=row['file_size'],
                modified=row['created_at'],
            )
        after_pk = rows[-1]['mediafilePK']


@app.task(
    autoretry_for=(ClientError, BotoCoreError),
    retry_kwargs={'max_retries': 3, 'countdown': 60},
    retry_backoff=True,
)
def expire_media_exports_task() -> dict[str, int]:
    """Periodic (django_celery_beat, registered by migration 0006) export cleanup."""
    return expire_media_exports()


def expire_media_exports() -> dict[str, int]:
    """Delete expired archives, fail stale builds, and abort multipart uploads left open. Idempotent."""
    dal = MediaExportDAL()
    config = get_export_config()
    client = get_export_s3_client()
    bucket = get_optimized_s3_service().bucket_name
    now = timezone.now()

    due = dal.get_ready_due_for_expiry(now, EXPORT_SWEEP_BATCH_SIZE)
    expired = 0
    if due:
        failed_keys = delete_s3_keys(client, bucket, [key for _, key in due])
        if failed_keys:
            logger.error('Could not delete %d expired export archives: %s', len(failed_keys), sorted(failed_keys)[:5])
        expired = dal.mark_expired([pk for pk, key in due if key not in failed_keys])

    stale_failed = 0
    for export in dal.get_stale_active(now - timedelta(seconds=config.stale_after_seconds), EXPORT_SWEEP_BATCH_SIZE):
        aborted = True
        if export.s3_upload_id:
            aborted = abort_multipart_upload(UploadTarget(client, bucket, export.s3_object_key, export.s3_upload_id))
        stale_failed += dal.mark_failed(export.pk, 'stale', upload_aborted=aborted)

    uploads_aborted = 0
    for pk, key, upload_id in dal.get_finished_with_open_upload(EXPORT_SWEEP_BATCH_SIZE):
        if abort_multipart_upload(UploadTarget(client, bucket, key, upload_id)):
            uploads_aborted += dal.clear_upload_id(pk)

    result = {'expired': expired, 'stale_failed': stale_failed, 'uploads_aborted': uploads_aborted}
    logger.info('Media export sweep: %s', result)
    return result
