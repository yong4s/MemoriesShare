from collections.abc import Iterable
from datetime import datetime
from typing import Any

from django.db.models import Count
from django.db.models import Q
from django.db.models import QuerySet
from django.db.models import Sum

from apps.mediafiles.models import MediaFile
from apps.shared.decorators.database import handle_db_errors


class MediaFileDAL:
    """Data Access Layer for MediaFile model operations"""

    @handle_db_errors(operation_type='read', model_name='MediaFile')
    def get_by_uuid_with_relations(self, file_uuid: str) -> MediaFile:
        """Get media file with related album, event (with participants), and user"""
        return (
            MediaFile.objects.select_related(
                'album_id',
                'album_id__event',
                'user_id',
            )
            .prefetch_related('album_id__event__participants_through')
            .get(file_uuid=file_uuid)
        )

    def get_files_for_event(self, event, album=None, *, public_albums_only: bool = False) -> QuerySet[MediaFile]:
        """Get media files for an event, optionally scoped to one album or to public albums"""
        queryset = MediaFile.objects.filter(album_id__event=event)
        if album is not None:
            queryset = queryset.filter(album_id=album)
        if public_albums_only:
            queryset = queryset.filter(album_id__is_public=True)
        return queryset.select_related('album_id').order_by('-created_at', '-mediafilePK')

    def get_files_for_user(self, user_id: int) -> QuerySet[MediaFile]:
        """Get all media files owned by a user"""
        return (
            MediaFile.objects.filter(user_id=user_id).select_related('album_id').order_by('-created_at', '-mediafilePK')
        )

    @handle_db_errors(operation_type='read', model_name='MediaFile')
    def paginate(self, queryset: QuerySet[MediaFile], limit: int, offset: int) -> tuple[list[MediaFile], int]:
        """Return one page of ``queryset`` and the total count"""
        return list(queryset[offset : offset + limit]), queryset.count()

    @handle_db_errors(operation_type='read', model_name='MediaFile')
    def get_slideshow_page(
        self,
        queryset: QuerySet[MediaFile],
        *,
        image_types: Iterable[str],
        after: tuple[datetime, int] | None,
        descending: bool,
        settled_before: datetime,
        limit: int,
    ) -> list[MediaFile]:
        """Images of ``queryset`` strictly after the ``(created_at, pk)`` keyset cursor"""
        queryset = queryset.filter(file_type__in=list(image_types), created_at__lte=settled_before)
        if after is not None:
            created_at, pk = after
            queryset = queryset.filter(Q(created_at__gt=created_at) | Q(created_at=created_at, mediafilePK__gt=pk))
        ordering = ('-created_at', '-mediafilePK') if descending else ('created_at', 'mediafilePK')
        return list(queryset.order_by(*ordering)[:limit])

    @handle_db_errors(operation_type='read', model_name='MediaFile')
    def get_export_stats(self, event, album=None) -> tuple[int, int]:
        """(file count, summed file_size) of an event or one album"""
        queryset = MediaFile.objects.filter(album_id__event=event)
        if album is not None:
            queryset = queryset.filter(album_id=album)
        stats = queryset.aggregate(count=Count('mediafilePK'), total=Sum('file_size'))
        return stats['count'] or 0, stats['total'] or 0

    @handle_db_errors(operation_type='read', model_name='MediaFile')
    def get_export_batch(self, event_id: int, album_id: int | None, after_pk: int, limit: int) -> list[dict[str, Any]]:
        """Next ``limit`` files by pk for archive building (keyset, no long-lived cursor)"""
        queryset = MediaFile.objects.filter(album_id__event_id=event_id, mediafilePK__gt=after_pk)
        if album_id is not None:
            queryset = queryset.filter(album_id=album_id)
        return list(
            queryset.order_by('mediafilePK').values(
                'mediafilePK',
                'file_uuid',
                'file_name',
                'file_size',
                'S3_object_key',
                'created_at',
                'album_id',
                'album_id__name',
            )[:limit]
        )

    @handle_db_errors(operation_type='read', model_name='MediaFile')
    def exists_by_s3_key(self, s3_key: str) -> bool:
        return MediaFile.objects.filter(S3_object_key=s3_key).exists()

    @handle_db_errors(operation_type='read', model_name='MediaFile')
    def get_object_keys_for_event(self, event) -> list[tuple[str, str]]:
        """(S3_object_key, file_type) of every file in the event"""
        return list(MediaFile.objects.filter(album_id__event=event).values_list('S3_object_key', 'file_type'))

    @handle_db_errors(operation_type='read', model_name='MediaFile')
    def get_object_keys_for_album(self, album) -> list[tuple[str, str]]:
        """(S3_object_key, file_type) of every file in the album"""
        return list(MediaFile.objects.filter(album_id=album).values_list('S3_object_key', 'file_type'))

    @handle_db_errors(operation_type='create', model_name='MediaFile')
    def create(self, media_file_data: dict[str, Any]) -> MediaFile:
        """Create a new media file record"""
        return MediaFile.objects.create(**media_file_data)

    @handle_db_errors(operation_type='update', model_name='MediaFile')
    def update(self, media_file: MediaFile, data: dict[str, Any]) -> MediaFile:
        """Update media file fields"""
        for field, value in data.items():
            setattr(media_file, field, value)
        media_file.save()
        return media_file

    @handle_db_errors(operation_type='delete', model_name='MediaFile')
    def delete(self, media_file: MediaFile) -> bool:
        """Delete a media file record"""
        media_file.delete()
        return True
