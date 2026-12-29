from functools import cached_property

from django.conf import settings
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from apps.mediafiles.serializers import MediaExportCreateSerializer
from apps.mediafiles.serializers import MediaExportSerializer
from apps.mediafiles.services.media_export_service import get_media_export_service
from apps.mediafiles.views.base import BaseMediaFileAPIView


class MediaExportCreateThrottle(UserRateThrottle):
    scope = 'media_export_create'
    rate = getattr(settings, 'MEDIA_EXPORT_CREATE_RATE', '10/hour')


@extend_schema(tags=['MediaFiles'])
class MediaExportCreateAPIView(BaseMediaFileAPIView):
    """POST: request a ZIP archive of an event or album"""

    permission_classes = (IsAuthenticated,)
    throttle_classes = (MediaExportCreateThrottle,)

    @cached_property
    def service(self):
        return get_media_export_service()

    @extend_schema(
        operation_id='mediafiles_exports_create',
        request=MediaExportCreateSerializer,
        responses={200: MediaExportSerializer, 202: MediaExportSerializer},
    )
    def post(self, request):
        serializer = MediaExportCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        album_uuid = serializer.validated_data.get('album_uuid')

        result, created = self.service.request_export(
            user_id=request.user.id,
            event_uuid=str(serializer.validated_data['event_uuid']),
            album_uuid=str(album_uuid) if album_uuid else None,
        )
        return Response(result, status=status.HTTP_202_ACCEPTED if created else status.HTTP_200_OK)


@extend_schema(tags=['MediaFiles'])
class MediaExportDetailAPIView(BaseMediaFileAPIView):
    """GET: status of one of the caller's exports"""

    permission_classes = (IsAuthenticated,)

    @cached_property
    def service(self):
        return get_media_export_service()

    @extend_schema(operation_id='mediafiles_exports_retrieve', responses=MediaExportSerializer)
    def get(self, request, export_uuid):
        result = self.service.get_export(request.user.id, str(export_uuid))
        return Response(result, status=status.HTTP_200_OK)
