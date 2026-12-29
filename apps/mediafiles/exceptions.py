"""
Domain-specific business exceptions for MediaFiles app.

Following Clean Architecture principles:
- These are BUSINESS exceptions, not HTTP exceptions
- They represent domain logic failures
- HTTP mapping happens in the global exception handler
- Inherits from core business exception hierarchy
"""

from apps.shared.exceptions import BusinessRuleViolation
from apps.shared.exceptions import PermissionError
from apps.shared.exceptions import ResourceNotFoundError
from apps.shared.exceptions import ValidationError


class MediaFileNotFoundError(ResourceNotFoundError):
    """Raised when requested media file does not exist."""

    def __init__(self, file_identifier: str | None = None, **kwargs):
        message = 'Media file not found'
        if file_identifier:
            message = f"Media file '{file_identifier}' not found"
        super().__init__(message, error_code='media_file_not_found', **kwargs)


class MediaFilePermissionError(PermissionError):
    """Raised when user lacks permission to access/modify media file."""

    def __init__(self, action: str | None = None, file_id: str | None = None, **kwargs):
        if action and file_id:
            message = f"Permission denied for '{action}' on media file '{file_id}'"
        else:
            message = 'Permission denied for this media file operation'
        super().__init__(message, error_code='media_file_permission_denied', **kwargs)


class MediaFileValidationError(ValidationError):
    """Raised when media file data fails business validation."""

    def __init__(self, message: str = 'Media file validation failed', **kwargs):
        super().__init__(message, error_code='media_file_validation_error', **kwargs)


class MediaFileStorageError(BusinessRuleViolation):
    """Raised when S3 storage operation fails."""

    def __init__(self, operation: str, details: str | None = None, **kwargs):
        message = f'Storage operation failed: {operation}'
        if details:
            message = f'{message}. {details}'
        super().__init__(message, error_code=f'media_storage_{operation}_failed', **kwargs)


class AlbumNotFoundForMediaError(ResourceNotFoundError):
    """Raised when album for media upload does not exist."""

    def __init__(self, album_identifier: str | None = None, **kwargs):
        message = 'Album not found for this upload'
        if album_identifier:
            message = f"Album '{album_identifier}' not found for this event"
        super().__init__(message, error_code='album_not_found_for_media', **kwargs)


class UnsupportedFileTypeError(MediaFileValidationError):
    """Raised when file type is not in the allowed list."""

    def __init__(self, file_type: str, **kwargs):
        message = f'Unsupported file type: {file_type}'
        super().__init__(message, **kwargs)


class FileOwnershipError(MediaFilePermissionError):
    """Raised when non-owner tries to modify/delete a file."""

    def __init__(self, action: str = 'modify', **kwargs):
        super().__init__(action=action, **kwargs)


class UploadedObjectNotFoundError(ValidationError):
    """Raised when a confirmed upload has no object in S3."""

    def __init__(self, **kwargs):
        super().__init__('Uploaded object not found in storage', error_code='media_file_upload_missing', **kwargs)


class UploadKeyMismatchError(ValidationError):
    """Raised when confirmation fields contradict the issued S3 key."""

    def __init__(self, field: str, **kwargs):
        super().__init__(
            f"'{field}' does not match the issued upload key",
            error_code='media_file_upload_key_mismatch',
            **kwargs,
        )


class MediaFileAlreadyConfirmedError(BusinessRuleViolation):
    """Raised when an S3 key has already been confirmed."""

    def __init__(self, **kwargs):
        super().__init__('This upload has already been confirmed', error_code='media_file_already_confirmed', **kwargs)


class SlideshowCursorError(ValidationError):
    """Raised when a slideshow cursor is malformed, tampered with, or from another event."""

    def __init__(self, **kwargs):
        super().__init__('Invalid slideshow cursor', error_code='slideshow_invalid_cursor', **kwargs)


class MediaExportNotFoundError(ResourceNotFoundError):
    """Raised when an export does not exist or belongs to another user."""

    def __init__(self, **kwargs):
        super().__init__('Media export not found', error_code='media_export_not_found', **kwargs)


class MediaExportPermissionError(PermissionError):
    """Raised when the user may not export (or download an export of) this event."""

    def __init__(self, **kwargs):
        super().__init__('Permission denied for media export', error_code='media_export_permission_denied', **kwargs)


class MediaExportEmptyError(BusinessRuleViolation):
    """Raised when there is nothing to put in the archive."""

    def __init__(self, **kwargs):
        super().__init__('There are no files to export', error_code='media_export_empty', **kwargs)


class MediaExportTooLargeError(BusinessRuleViolation):
    """Raised when the archive would exceed the configured file count or size."""

    def __init__(self, max_files: int, max_bytes: int, **kwargs):
        super().__init__(
            f'Export exceeds the limit of {max_files} files or {max_bytes} bytes',
            error_code='media_export_too_large',
            context={'max_files': max_files, 'max_bytes': max_bytes},
            **kwargs,
        )


class MediaExportLimitError(BusinessRuleViolation):
    """Raised when the user already has the maximum number of exports in progress."""

    def __init__(self, limit: int, **kwargs):
        super().__init__(
            f'At most {limit} exports may be in progress at once',
            error_code='media_export_limit_reached',
            context={'limit': limit},
            **kwargs,
        )
