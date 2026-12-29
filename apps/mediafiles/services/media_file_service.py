import logging
import os
import re
import uuid
from datetime import datetime
from datetime import timedelta

from django.conf import settings
from django.core import signing
from django.db import transaction
from django.db.models import QuerySet
from django.utils import timezone

from apps.accounts.dal.user_dal import UserDAL
from apps.accounts.models import CustomUser
from apps.albums.dal.album_dal import AlbumDAL
from apps.albums.models import Album
from apps.events.dal.event_dal import EventDAL
from apps.events.exceptions import EventNotFoundError
from apps.events.models import Event
from apps.events.services.permission_service import EventPermissionService
from apps.mediafiles.dal.media_file_dal import MediaFileDAL
from apps.mediafiles.exceptions import AlbumNotFoundForMediaError
from apps.mediafiles.exceptions import FileOwnershipError
from apps.mediafiles.exceptions import MediaFileAlreadyConfirmedError
from apps.mediafiles.exceptions import MediaFilePermissionError
from apps.mediafiles.exceptions import SlideshowCursorError
from apps.mediafiles.exceptions import UnsupportedFileTypeError
from apps.mediafiles.exceptions import UploadKeyMismatchError
from apps.mediafiles.models import MediaFile
from apps.mediafiles.services.media_file_s3_service import MediaFileS3Service
from apps.mediafiles.tasks import cleanup_media_file_s3_task
from apps.mediafiles.tasks import generate_thumbnail_task
from apps.mediafiles.utils.thumbnail import derive_thumbnail_key
from apps.mediafiles.utils.thumbnail import IMAGE_MIME_TYPES
from apps.mediafiles.utils.thumbnail import is_image_mime_type
from apps.shared.exceptions import ResourceNotFoundError

logger = logging.getLogger(__name__)

DEFAULT_PAGE_LIMIT = 50
SLIDESHOW_DEFAULT_LIMIT = 30
SLIDESHOW_CURSOR_SALT = 'mediafiles.slideshow'

_EXTENSION_RE = re.compile(r'(\.[a-z0-9]{1,10})?')
# Relative to '{event prefix}/albums/'.
_UPLOAD_KEY_RE = re.compile(
    r'(?P<album_uuid>[0-9a-f-]{36})/originals/(?P<user_uuid>[0-9a-f-]{36})/(?P<file_uuid>[0-9a-f-]{36})(\.[a-z0-9]{1,10})?'
)

ALLOWED_MIME_TYPES = [
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/gif',
    'image/webp',
    'video/mp4',
    'video/mov',
    'video/avi',
    'video/quicktime',
    'application/pdf',
    'audio/mpeg',
    'application/octet-stream',
]


class MediaFileService:
    """Service for media file business logic operations."""

    def __init__(
        self,
        dal: MediaFileDAL,
        s3_service: MediaFileS3Service,
        permission_service: EventPermissionService,
        event_dal: EventDAL,
        album_dal: AlbumDAL,
        user_dal: UserDAL,
    ):
        self.dal = dal
        self.s3_service = s3_service
        self.permission_service = permission_service
        self.event_dal = event_dal
        self.album_dal = album_dal
        self.user_dal = user_dal

    def generate_upload_url(
        self, user_id: int, event_uuid: str, album_uuid: str, file_name: str, content_type: str
    ) -> dict:
        """Generate presigned upload URL for a new file."""
        event = self._get_event_for_upload(event_uuid, user_id)
        album = self._get_album_for_event(album_uuid, event)
        user = self._get_user(user_id)

        self._validate_file_type(content_type)

        file_uuid = uuid.uuid4()
        file_ext = os.path.splitext(file_name)[1].lower() if file_name else ''
        if not _EXTENSION_RE.fullmatch(file_ext):
            file_ext = ''

        s3_key = (
            f'{self._event_prefix(event)}/albums/{album.album_uuid}/originals/{user.user_uuid}/{file_uuid}{file_ext}'
        )

        presigned_post = self.s3_service.generate_upload_url(s3_key, content_type)

        logger.info('Generated upload URL for event %s, album %s, user %s', event_uuid, album_uuid, user_id)
        return {
            'url': presigned_post['url'],
            'fields': presigned_post['fields'],
            's3_key': s3_key,
            'file_uuid': str(file_uuid),
            'event_uuid': str(event.event_uuid),
            'album_uuid': str(album.album_uuid),
            'expires_in': 3600,
        }

    def list_files(
        self,
        user_id: int,
        event_uuid: str | None = None,
        album_uuid: str | None = None,
        limit: int | None = None,
        offset: int | None = None,
    ) -> dict:
        """List files of an event/album the user may view, or the user's own files.

        Pagination applies only when ``limit`` or ``offset`` is given; the
        response then also carries ``count``, ``limit`` and ``offset``.
        """
        if event_uuid:
            event = self._get_event(event_uuid)
            album = self._get_album_for_event(album_uuid, event) if album_uuid else None
            queryset = self._viewable_files(event, album, user_id)
        elif album_uuid:
            album = self._get_album(album_uuid)
            queryset = self._viewable_files(album.event, album, user_id)
        else:
            queryset = self.dal.get_files_for_user(user_id)

        if limit is None and offset is None:
            return {'files': [self._serialize_file(f) for f in queryset]}

        limit = limit or DEFAULT_PAGE_LIMIT
        offset = offset or 0
        files, count = self.dal.paginate(queryset, limit, offset)
        return {
            'files': [self._serialize_file(f) for f in files],
            'count': count,
            'limit': limit,
            'offset': offset,
        }

    def slideshow_feed(
        self,
        user_id: int,
        *,
        event_uuid: str | None = None,
        album_uuid: str | None = None,
        after: str | None = None,
        descending: bool = False,
        limit: int | None = None,
    ) -> dict:
        """Images added after ``after`` (opaque cursor), with the same view rules as ``list_files``.

        Descending returns the newest ``limit`` items; older unseen items beyond that are skipped.
        """
        if event_uuid:
            event = self._get_event(event_uuid)
            album = self._get_album_for_event(album_uuid, event) if album_uuid else None
        else:
            album = self._get_album(str(album_uuid))
            event = album.event
        queryset = self._viewable_files(event, album, user_id)

        limit = limit or SLIDESHOW_DEFAULT_LIMIT
        salt = f'{SLIDESHOW_CURSOR_SALT}:{event.event_uuid}'
        rows = self.dal.get_slideshow_page(
            queryset,
            image_types=IMAGE_MIME_TYPES,
            after=_decode_slideshow_cursor(after, salt) if after else None,
            descending=descending,
            settled_before=timezone.now() - timedelta(seconds=_slideshow_settle_seconds()),
            limit=limit + 1,
        )
        has_more = len(rows) > limit
        rows = rows[:limit]

        next_cursor = after
        if rows:
            newest = rows[0] if descending else rows[-1]
            next_cursor = signing.dumps([newest.created_at.isoformat(), newest.mediafilePK], salt=salt, compress=True)

        return {
            'items': [self._serialize_slide(f) for f in rows],
            'next_cursor': next_cursor,
            'has_more': has_more,
        }

    def _serialize_slide(self, media_file: MediaFile) -> dict:
        return {
            'file_uuid': str(media_file.file_uuid),
            'album_uuid': str(media_file.album_id.album_uuid),
            'file_type': media_file.file_type,
            'created_at': media_file.created_at.isoformat(),
            'image_url': self.s3_service.generate_thumbnail_url(media_file.S3_object_key),
            'thumbnail_url': self.s3_service.generate_thumbnail_url(derive_thumbnail_key(media_file.S3_object_key)),
        }

    def generate_download_url(self, file_uuid: str, user_id: int) -> dict:
        """Generate presigned download URL for a file."""
        media_file = self.dal.get_by_uuid_with_relations(file_uuid)
        self._validate_file_access(media_file, user_id)

        download_url = self.s3_service.generate_download_url(
            s3_key=media_file.S3_object_key,
            filename=media_file.file_name or None,
        )

        logger.info('Generated download URL for file %s, user %s', file_uuid, user_id)
        return {
            'download_url': download_url,
            'file_name': media_file.file_name,
            'expires_in': 3600,
        }

    def get_file_metadata(self, file_uuid: str, user_id: int) -> dict:
        """Get metadata for a file from DB record."""
        media_file = self.dal.get_by_uuid_with_relations(file_uuid)
        self._validate_file_access(media_file, user_id)
        return self._serialize_file(media_file)

    def update_file_metadata(self, file_uuid: str, user_id: int, metadata: dict) -> dict:
        """Update file metadata (file_name only)."""
        media_file = self.dal.get_by_uuid_with_relations(file_uuid)

        if media_file.user_id_id != user_id:
            raise FileOwnershipError(action='update')

        update_data = {}
        if 'file_name' in metadata:
            update_data['file_name'] = metadata['file_name']

        if update_data:
            media_file = self.dal.update(media_file, update_data)

        logger.info('Updated metadata for file %s, user %s', file_uuid, user_id)
        return self._serialize_file(media_file)

    @transaction.atomic
    def delete_file(self, file_uuid: str, user_id: int) -> None:
        """Delete a file from the DB and, only after commit, from S3.

        The DB row is deleted inside the transaction; the irreversible S3
        delete(s) fire via ``transaction.on_commit`` so a rolled-back delete
        never destroys the underlying object (rule #6).
        """
        media_file = self.dal.get_by_uuid_with_relations(file_uuid)

        if not self.permission_service.can_delete_media(media_file.album_id.event, media_file.user_id_id, user_id):
            raise FileOwnershipError(action='delete')

        object_key = media_file.S3_object_key
        thumbnail_key = derive_thumbnail_key(object_key) if is_image_mime_type(media_file.file_type) else None

        self.dal.delete(media_file)

        transaction.on_commit(lambda: cleanup_media_file_s3_task.delay(object_key, thumbnail_key))
        logger.info('Deleted file %s by user %s', file_uuid, user_id)

    @transaction.atomic
    def process_uploaded_file_by_uuid(
        self,
        event_uuid: str,
        user_id: int,
        s3_key: str,
        file_type: str,
        file_uuid: str | None = None,
        album_uuid: str | None = None,
        file_name: str | None = None,
    ) -> dict:
        """Confirm an upload: the key must be one issued to this user for this event, and exist in S3."""
        event = self._get_event_for_upload(event_uuid, user_id)
        user = self._get_user(user_id)

        match = self._match_upload_key(s3_key, event)
        if match is None or match['user_uuid'] != user.user_uuid:
            raise MediaFilePermissionError(action='confirm_upload')

        album = self._get_album_for_event(str(match['album_uuid']), event)
        if album_uuid and _as_uuid(album_uuid) != album.album_uuid:
            raise UploadKeyMismatchError(field='album_uuid')
        if file_uuid and _as_uuid(file_uuid) != match['file_uuid']:
            raise UploadKeyMismatchError(field='file_uuid')

        if self.dal.exists_by_s3_key(s3_key):
            raise MediaFileAlreadyConfirmedError()

        file_size = int(self.s3_service.head_uploaded_object(s3_key)['content_length'])

        if not file_name:
            file_name = os.path.basename(s3_key)

        media_file = self.dal.create({
            'file_uuid': match['file_uuid'],
            'file_name': file_name,
            'album_id': album,
            'user_id_id': user_id,
            'file_type': file_type,
            'file_size': file_size,
            'S3_bucket_name': self.s3_service.bucket_name,
            'S3_object_key': s3_key,
        })

        logger.info(
            'Created MediaFile %s for album %s, user %s (size=%s bytes)',
            media_file.file_uuid,
            album.album_uuid,
            user_id,
            file_size,
        )

        if is_image_mime_type(file_type):
            media_file_uuid = str(media_file.file_uuid)
            transaction.on_commit(lambda: generate_thumbnail_task.delay(media_file_uuid))

        return {
            'file_uuid': str(media_file.file_uuid),
            'file_name': media_file.file_name,
            's3_key': media_file.S3_object_key,
            'album_uuid': str(album.album_uuid),
            'status': 'processed',
        }

    def _serialize_file(self, media_file) -> dict:
        """Serialize a MediaFile instance to dict."""
        album = media_file.album_id
        thumbnail_url = None
        if is_image_mime_type(media_file.file_type):
            try:
                thumbnail_key = derive_thumbnail_key(media_file.S3_object_key)
                thumbnail_url = self.s3_service.generate_thumbnail_url(thumbnail_key)
            except Exception:
                logger.debug('Could not generate thumbnail URL for %s', media_file.file_uuid)

        return {
            'file_uuid': str(media_file.file_uuid),
            'file_name': media_file.file_name,
            'file_type': media_file.file_type,
            'file_size': media_file.file_size,
            's3_key': media_file.S3_object_key,
            'album_uuid': str(album.album_uuid) if album else None,
            'created_at': media_file.created_at.isoformat() if media_file.created_at else None,
            'thumbnail_url': thumbnail_url,
            'uploaded_by_id': media_file.user_id_id,
        }

    def _get_event(self, event_uuid: str) -> Event:
        """Get event by UUID with participants prefetched."""
        try:
            return self.event_dal.get_event_by_uuid_with_participants(event_uuid)
        except ResourceNotFoundError as exc:
            raise EventNotFoundError(str(event_uuid)) from exc

    def _get_event_for_upload(self, event_uuid: str, user_id: int) -> Event:
        """Get event and require upload rights (participant of any role)."""
        event = self._get_event(event_uuid)
        if not self.permission_service.can_upload_media(event, user_id):
            raise MediaFilePermissionError(action='upload')
        return event

    def _get_album(self, album_uuid: str) -> Album:
        """Get album by UUID with its event and participants."""
        try:
            return self.album_dal.get_by_uuid_with_relations(album_uuid)
        except ResourceNotFoundError as exc:
            raise AlbumNotFoundForMediaError(str(album_uuid)) from exc

    def _viewable_files(self, event: Event, album: Album | None, user_id: int) -> QuerySet[MediaFile]:
        """Files of ``event`` (or one album) restricted to what the user may view."""
        if album is not None:
            if not self.permission_service.can_view_media(event, album, user_id):
                raise MediaFilePermissionError(action='access_album')
            return self.dal.get_files_for_event(event, album=album)
        if self.permission_service.is_user_participant(event, user_id):
            return self.dal.get_files_for_event(event)
        if event.is_public:
            return self.dal.get_files_for_event(event, public_albums_only=True)
        raise MediaFilePermissionError(action='access_event')

    def _get_album_for_event(self, album_uuid: str, event: Event) -> Album:
        """Get album by UUID and verify it belongs to the event."""
        album = self.album_dal.find_by_uuid_for_event(album_uuid, event)
        if album is None:
            raise AlbumNotFoundForMediaError(str(album_uuid))
        return album

    def _get_user(self, user_id: int) -> CustomUser:
        """Get user by ID."""
        user = self.user_dal.get_by_id(user_id)
        if user is None:
            raise ResourceNotFoundError('User not found', error_code='user_not_found')
        return user

    def _validate_file_access(self, media_file, user_id: int) -> None:
        """Uploader, or anyone allowed to view the file's album."""
        if media_file.user_id_id == user_id:
            return

        album = media_file.album_id
        if self.permission_service.can_view_media(album.event, album, user_id):
            return

        raise MediaFilePermissionError(action='access_file')

    @staticmethod
    def _event_prefix(event: Event) -> str:
        return event.s3_prefix or f'events/{event.event_uuid}'

    def _match_upload_key(self, s3_key: str, event: Event) -> dict[str, uuid.UUID] | None:
        """Parse a key in the layout generate_upload_url issues for ``event``; None if it doesn't match."""
        prefix = f'{self._event_prefix(event)}/albums/'
        if not s3_key.startswith(prefix):
            return None
        m = _UPLOAD_KEY_RE.fullmatch(s3_key[len(prefix) :])
        if m is None:
            return None
        parts = {name: _as_uuid(m.group(name)) for name in ('album_uuid', 'user_uuid', 'file_uuid')}
        if any(value is None for value in parts.values()):
            return None
        return parts  # type: ignore[return-value]

    def _validate_file_type(self, file_type: str) -> None:
        """Validate file MIME type."""
        if file_type not in ALLOWED_MIME_TYPES:
            raise UnsupportedFileTypeError(file_type)


def _slideshow_settle_seconds() -> int:
    """Rows newer than this are held back one poll, so a slower-committing earlier row is not skipped."""
    return int(getattr(settings, 'MEDIA_SLIDESHOW_SETTLE_SECONDS', 2))


def _decode_slideshow_cursor(cursor: str, salt: str) -> tuple[datetime, int]:
    try:
        created_at_iso, pk = signing.loads(cursor, salt=salt)
        created_at = datetime.fromisoformat(created_at_iso)
    except (signing.BadSignature, ValueError, TypeError) as exc:
        raise SlideshowCursorError from exc
    if not isinstance(pk, int) or created_at.tzinfo is None:
        raise SlideshowCursorError
    return created_at, pk


def _as_uuid(value: object) -> uuid.UUID | None:
    try:
        return value if isinstance(value, uuid.UUID) else uuid.UUID(str(value))
    except ValueError:
        return None
