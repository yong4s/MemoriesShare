import logging
from functools import cached_property

from django.conf import settings
from drf_spectacular.utils import extend_schema
from drf_spectacular.utils import OpenApiResponse
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.events.dal.event_dal import EventDAL
from apps.events.dal.event_guest_link_dal import EventGuestLinkDAL
from apps.events.dal.event_participant_dal import EventParticipantDAL
from apps.events.serializers import GuestLinkCreatedSerializer
from apps.events.serializers import GuestLinkCreateSerializer
from apps.events.serializers import GuestLinkJoinResponseSerializer
from apps.events.serializers import GuestLinkJoinSerializer
from apps.events.serializers import GuestLinkListResponseSerializer
from apps.events.serializers import GuestLinkPreviewSerializer
from apps.events.serializers import GuestLinkSerializer
from apps.events.serializers import GuestLinkTokenSerializer
from apps.events.services.guest_link_service import guest_link_token_digest
from apps.events.services.guest_link_service import GuestLinkService
from apps.events.views.base import BaseEventAPIView
from apps.shared.container import get_container
from apps.shared.utils.general import get_client_ip
from apps.shared.utils.rate_limiter import RateLimiter

logger = logging.getLogger(__name__)

RATE_WINDOW_SECONDS = 600
# Sized so a whole venue behind one NAT/Wi-Fi IP can join within minutes; the per-link guest cap is the hard bound.
RATE_LIMIT_DEFAULTS = {
    'GUEST_LINK_PREVIEW_IP_LIMIT': 600,
    'GUEST_LINK_PREVIEW_LINK_LIMIT': 3000,
    'GUEST_LINK_JOIN_IP_LIMIT': 300,
    'GUEST_LINK_JOIN_LINK_LIMIT': 600,
}


def build_guest_link_service() -> GuestLinkService:
    container = get_container()
    return GuestLinkService(
        dal=EventGuestLinkDAL(),
        event_dal=EventDAL(),
        participant_dal=EventParticipantDAL(),
        user_service=container.user_service(),
        auth_service=container.auth_service(),
        permission_service=container.permission_service(),
        cache_invalidator=container.cache_invalidator(),
    )


def _limit(name: str) -> int:
    return int(getattr(settings, name, RATE_LIMIT_DEFAULTS[name]))


class _GuestLinkServiceMixin:
    @cached_property
    def guest_link_service(self) -> GuestLinkService:
        return build_guest_link_service()


@extend_schema(tags=['Event Guest Links'])
class EventGuestLinkListAPIView(_GuestLinkServiceMixin, BaseEventAPIView):
    """Owner/moderator: list or create persistent guest (QR) links."""

    permission_classes = [IsAuthenticated]

    @extend_schema(responses={200: GuestLinkListResponseSerializer})
    def get(self, request, event_uuid):
        links = self.guest_link_service.list_links(event_uuid=str(event_uuid), requested_by_user_id=request.user.id)
        return Response(
            {'guest_links': GuestLinkSerializer(links, many=True).data, 'count': len(links)},
            status=status.HTTP_200_OK,
        )

    @extend_schema(request=GuestLinkCreateSerializer, responses={201: GuestLinkCreatedSerializer})
    def post(self, request, event_uuid):
        serializer = GuestLinkCreateSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        link, raw_token, join_url = self.guest_link_service.create_link(
            event_uuid=str(event_uuid),
            requested_by=request.user,
            label=serializer.validated_data['label'],
            expires_at=serializer.validated_data.get('expires_at'),
            max_guests=serializer.validated_data['max_guests'],
        )
        data = {**GuestLinkSerializer(link).data, 'token': raw_token, 'join_url': join_url}
        response = Response(data, status=status.HTTP_201_CREATED)
        response['Cache-Control'] = 'no-store'
        return response


@extend_schema(tags=['Event Guest Links'])
class EventGuestLinkDetailAPIView(_GuestLinkServiceMixin, BaseEventAPIView):
    """Owner/moderator: revoke a guest link (idempotent)."""

    permission_classes = [IsAuthenticated]

    @extend_schema(responses={204: OpenApiResponse(description='Revoked')})
    def delete(self, request, event_uuid, link_uuid):
        self.guest_link_service.revoke_link(
            event_uuid=str(event_uuid),
            link_uuid=str(link_uuid),
            requested_by_user_id=request.user.id,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class _PublicGuestLinkAPIView(_GuestLinkServiceMixin, APIView):
    """Unauthenticated; any Authorization header is ignored."""

    authentication_classes = ()
    permission_classes = [AllowAny]

    @staticmethod
    def _check(scope: str, identifier: str, limit: int) -> Response | None:
        allowed, info = RateLimiter().check_custom_rate_limit(scope, identifier, limit, RATE_WINDOW_SECONDS)
        if allowed:
            return None
        if info.get('error') == 'service_unavailable':
            return Response(
                {
                    'error': 'service_unavailable',
                    'error_code': 'rate_limit_unavailable',
                    'message': 'Service temporarily unavailable. Try again shortly.',
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        retry_after = int(info.get('retry_after_seconds', 0))
        response = Response(
            {
                'error': 'rate_limit_exceeded',
                'error_code': 'rate_limit_exceeded',
                'message': f'Too many requests. Try again in {retry_after} seconds.',
                'retry_after_seconds': retry_after,
            },
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )
        response['Retry-After'] = str(retry_after)
        return response

    def _rate_limit_ip(self, request, scope: str, setting_name: str) -> Response | None:
        ip = get_client_ip(request)
        if not ip:
            return None
        return self._check(scope, ip, _limit(setting_name))

    def _rate_limit_link(self, raw_token: str, scope: str, setting_name: str) -> Response | None:
        return self._check(scope, guest_link_token_digest(raw_token), _limit(setting_name))


@extend_schema(tags=['Event Guest Links'])
class GuestLinkPreviewAPIView(_PublicGuestLinkAPIView):
    """Public minimal event preview for a valid guest link. Token is sent in the body to keep it out of URLs."""

    @extend_schema(
        request=GuestLinkTokenSerializer,
        responses={200: GuestLinkPreviewSerializer},
        auth=[],
    )
    def post(self, request):
        limited = self._rate_limit_ip(request, 'guest_link_preview_ip', 'GUEST_LINK_PREVIEW_IP_LIMIT')
        if limited is not None:
            return limited

        serializer = GuestLinkTokenSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        token = serializer.validated_data['token']

        limited = self._rate_limit_link(token, 'guest_link_preview_link', 'GUEST_LINK_PREVIEW_LINK_LIMIT')
        if limited is not None:
            return limited

        event = self.guest_link_service.get_preview(token)
        return Response(GuestLinkPreviewSerializer(event).data, status=status.HTTP_200_OK)


@extend_schema(tags=['Event Guest Links'])
class GuestLinkJoinAPIView(_PublicGuestLinkAPIView):
    """Public join: creates an email-less guest account, adds it as GUEST and returns a JWT pair."""

    @extend_schema(
        request=GuestLinkJoinSerializer,
        responses={201: GuestLinkJoinResponseSerializer},
        auth=[],
    )
    def post(self, request):
        limited = self._rate_limit_ip(request, 'guest_link_join_ip', 'GUEST_LINK_JOIN_IP_LIMIT')
        if limited is not None:
            return limited

        serializer = GuestLinkJoinSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        token = serializer.validated_data['token']

        limited = self._rate_limit_link(token, 'guest_link_join_link', 'GUEST_LINK_JOIN_LINK_LIMIT')
        if limited is not None:
            return limited

        result = self.guest_link_service.join(token, serializer.validated_data['display_name'])
        user = result['user']
        event = result['event']
        payload = {
            'access': result['access'],
            'refresh': result['refresh'],
            'user': {
                'id': user.id,
                'display_name': user.display_name,
                'is_guest': user.is_guest,
                'is_registered': user.is_registered,
                'is_anonymous_guest': user.is_anonymous_guest,
            },
            'event': {'event_uuid': event.event_uuid, 'event_name': event.event_name},
            'participant_id': result['participant_id'],
        }
        response = Response(GuestLinkJoinResponseSerializer(payload).data, status=status.HTTP_201_CREATED)
        response['Cache-Control'] = 'no-store'
        return response
