from rest_framework import serializers


class MediaFileUploadRequestSerializer(serializers.Serializer):
    """POST /mediafiles/ — request presigned upload URL"""

    event_uuid = serializers.UUIDField()
    album_uuid = serializers.UUIDField()
    file_name = serializers.CharField(max_length=500)
    content_type = serializers.CharField(max_length=255)


class MediaFileUploadResponseSerializer(serializers.Serializer):
    """Response for presigned POST upload request"""

    url = serializers.URLField()
    fields = serializers.DictField(child=serializers.CharField())
    s3_key = serializers.CharField()
    file_uuid = serializers.CharField()
    event_uuid = serializers.CharField()
    album_uuid = serializers.CharField()
    expires_in = serializers.IntegerField()


class MediaFileListQuerySerializer(serializers.Serializer):
    """GET /mediafiles/ — query params validation"""

    event_uuid = serializers.UUIDField(required=False)
    album_uuid = serializers.UUIDField(required=False)
    # Opt-in pagination: absent both, the full list is returned.
    limit = serializers.IntegerField(required=False, min_value=1, max_value=200)
    offset = serializers.IntegerField(required=False, min_value=0)
    # Slideshow feed: only with feed=slideshow; changes the response shape.
    feed = serializers.ChoiceField(choices=['slideshow'], required=False)
    after = serializers.CharField(required=False, max_length=512)
    order = serializers.ChoiceField(choices=['asc', 'desc'], required=False)

    def validate(self, attrs):  # noqa: PLR6301 — DRF hook
        if attrs.get('feed') is None:
            if 'after' in attrs or 'order' in attrs:
                msg = '"after" and "order" require feed=slideshow.'
                raise serializers.ValidationError(msg)
            return attrs
        if 'offset' in attrs:
            msg = '"offset" is not supported with feed=slideshow; use "after".'
            raise serializers.ValidationError(msg)
        if not attrs.get('event_uuid') and not attrs.get('album_uuid'):
            msg = 'feed=slideshow requires event_uuid or album_uuid.'
            raise serializers.ValidationError(msg)
        return attrs


class MediaExportCreateSerializer(serializers.Serializer):
    """POST /mediafiles/exports/"""

    event_uuid = serializers.UUIDField()
    album_uuid = serializers.UUIDField(required=False)


class MediaExportSerializer(serializers.Serializer):
    """Export status; download_url is set only when status == ready"""

    export_uuid = serializers.UUIDField()
    status = serializers.ChoiceField(choices=['pending', 'processing', 'ready', 'failed', 'expired'])
    event_uuid = serializers.UUIDField()
    album_uuid = serializers.UUIDField(allow_null=True)
    file_count = serializers.IntegerField(allow_null=True)
    skipped_count = serializers.IntegerField(allow_null=True)
    archive_size = serializers.IntegerField(allow_null=True)
    error_code = serializers.CharField(allow_null=True)
    created_at = serializers.DateTimeField()
    completed_at = serializers.DateTimeField(allow_null=True)
    expires_at = serializers.DateTimeField(allow_null=True)
    download_url = serializers.URLField(allow_null=True)
    download_url_expires_in = serializers.IntegerField(allow_null=True)


class MediaFileUpdateSerializer(serializers.Serializer):
    """PUT /mediafiles/{uuid}/ — update file metadata"""

    file_name = serializers.CharField(max_length=500, required=False)


class LegacyUploadedConfirmSerializer(serializers.Serializer):
    """POST /mediafiles/files/uploaded/ — confirm upload"""

    event_uuid = serializers.UUIDField()
    s3_key = serializers.CharField(max_length=500)
    file_type = serializers.CharField(max_length=255)
    file_uuid = serializers.CharField(required=False)
    album_uuid = serializers.UUIDField(required=False)
    file_name = serializers.CharField(max_length=500, required=False)
