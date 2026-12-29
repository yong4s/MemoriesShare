"""Streaming ZIP export: S3 objects -> zipfile -> S3 multipart upload, without temp files.

Peak memory is about two multipart parts plus one read chunk plus the zip central
directory (a few hundred bytes per entry); nothing is written to local disk.
"""

import logging
import re
import zipfile
from collections.abc import Callable
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from datetime import UTC
from pathlib import PurePosixPath
from typing import Any
from typing import cast
from typing import IO

from botocore.exceptions import BotoCoreError
from botocore.exceptions import ClientError
from django.conf import settings

from apps.shared.storage.optimized_s3_service import S3ConfigurationManager

logger = logging.getLogger(__name__)

MIB = 1024 * 1024
MIN_PART_SIZE = 8 * MIB
MAX_PARTS = 10_000
STREAM_CHUNK_SIZE = MIB
S3_DELETE_BATCH_LIMIT = 1000

_MISSING_OBJECT_CODES = frozenset({'404', 'NoSuchKey', 'NotFound'})
_UNSAFE_CHARS = re.compile(r'[\x00-\x1f\x7f/\\:*?"<>|]')
_MAX_COMPONENT_LENGTH = 150
_MIN_ZIP_TIME = (1980, 1, 1, 0, 0, 0)


@dataclass(frozen=True)
class ExportConfig:
    ttl_seconds: int
    download_url_ttl_seconds: int
    max_bytes: int
    max_files: int
    max_active_per_user: int
    stale_after_seconds: int


def get_export_config() -> ExportConfig:
    """Export limits; each can be overridden by a Django setting of the same upper-case name."""
    return ExportConfig(
        ttl_seconds=int(getattr(settings, 'MEDIA_EXPORT_TTL_SECONDS', 24 * 3600)),
        download_url_ttl_seconds=int(getattr(settings, 'MEDIA_EXPORT_DOWNLOAD_URL_TTL_SECONDS', 300)),
        max_bytes=int(getattr(settings, 'MEDIA_EXPORT_MAX_BYTES', 10 * 1024 * MIB)),
        max_files=int(getattr(settings, 'MEDIA_EXPORT_MAX_FILES', 10_000)),
        max_active_per_user=int(getattr(settings, 'MEDIA_EXPORT_MAX_ACTIVE_PER_USER', 3)),
        stale_after_seconds=int(getattr(settings, 'MEDIA_EXPORT_STALE_AFTER_SECONDS', 3 * 3600)),
    )


class ArchiveError(Exception):
    """Expected build outcome that ends the export in a failed state without a traceback."""

    error_code = 'build_failed'


class ArchiveTooLargeError(ArchiveError):
    error_code = 'too_large'


class ArchiveEmptyError(ArchiveError):
    error_code = 'empty'


class ArchiveCancelledError(ArchiveError):
    error_code = 'cancelled'


@dataclass(frozen=True)
class ArchiveEntry:
    source_key: str
    arcname: str
    size_hint: int
    modified: datetime


@dataclass(frozen=True)
class UploadTarget:
    """An open S3 multipart upload."""

    client: Any
    bucket: str
    key: str
    upload_id: str


@dataclass(frozen=True)
class ArchiveResult:
    archive_size: int
    file_count: int
    skipped_count: int


_export_s3_client: Any = None


def get_export_s3_client() -> Any:
    """Raw boto3 client (multipart calls are not exposed by OptimizedS3Service); one per process."""
    global _export_s3_client  # noqa: PLW0603 — lazy per-process singleton, like get_optimized_s3_service
    if _export_s3_client is None:
        _export_s3_client = S3ConfigurationManager.create_s3_client()
    return _export_s3_client


def part_size_for(max_bytes: int) -> int:
    """Smallest whole-MiB part size (>= 8 MiB) that fits ``max_bytes`` in S3's 10,000-part limit."""
    needed = -(-max_bytes // (MAX_PARTS - 100))
    return max(MIN_PART_SIZE, -(-needed // MIB) * MIB)


def split_ext(name: str) -> tuple[str, str]:
    ext = PurePosixPath(name).suffix
    return (name[: -len(ext)], ext) if ext else (name, '')


def safe_component(name: str, fallback: str) -> str:
    """One path component with no separators, control or Windows-reserved characters."""
    cleaned = _UNSAFE_CHARS.sub('_', name or '').strip().strip('.').strip()
    if not cleaned:
        cleaned = fallback
    if len(cleaned) > _MAX_COMPONENT_LENGTH:
        stem, ext = split_ext(cleaned)
        ext = ext[:16]
        cleaned = stem[: _MAX_COMPONENT_LENGTH - len(ext)] + ext
    return cleaned


class ArchiveNamer:
    """Assigns unique (case-insensitive) archive paths; collisions become 'name (2).ext'."""

    def __init__(self) -> None:
        self._taken: set[str] = set()
        self._next_suffix: dict[str, int] = {}
        self._folders: dict[int, str] = {}

    def folder(self, album_id: int, album_name: str) -> str:
        if album_id not in self._folders:
            name = safe_component(album_name, f'album-{len(self._folders) + 1}')
            self._folders[album_id] = self._unique('', name)
        return self._folders[album_id]

    def file(self, folder: str, file_name: str, fallback: str) -> str:
        return self._unique(folder, safe_component(file_name, fallback))

    def _unique(self, folder: str, name: str) -> str:
        path = f'{folder}/{name}' if folder else name
        key = path.casefold()
        if key not in self._taken:
            self._taken.add(key)
            return path
        stem, ext = split_ext(name)
        n = self._next_suffix.get(key, 2)
        while True:
            candidate = f'{folder}/{stem} ({n}){ext}' if folder else f'{stem} ({n}){ext}'
            n += 1
            if candidate.casefold() not in self._taken:
                self._next_suffix[key] = n
                self._taken.add(candidate.casefold())
                return candidate


class S3MultipartWriter:
    """Write-only, non-seekable file object that streams into an open S3 multipart upload.

    No ``seek``: zipfile then writes data descriptors instead of rewriting headers.
    """

    def __init__(self, target: UploadTarget, part_size: int) -> None:
        self._target = target
        self._part_size = part_size
        self._buffer = bytearray()
        self._parts: list[dict[str, Any]] = []
        self._position = 0
        self._discarded = False

    def write(self, data: bytes) -> int:
        size = len(data)
        if self._discarded:
            return size
        self._buffer += data
        self._position += size
        while len(self._buffer) >= self._part_size:
            self._upload_part(self._part_size)
        return size

    def tell(self) -> int:
        return self._position

    def flush(self) -> None:
        """No-op: S3 parts other than the last must be >= 5 MiB, so only complete() sends the tail."""

    def discard(self) -> None:
        """Drop buffered and future writes (zipfile.__del__ may still write after a failure)."""
        self._discarded = True
        self._buffer = bytearray()

    def complete(self) -> int:
        if self._buffer or not self._parts:
            self._upload_part(len(self._buffer))
        self._target.client.complete_multipart_upload(
            Bucket=self._target.bucket,
            Key=self._target.key,
            UploadId=self._target.upload_id,
            MultipartUpload={'Parts': self._parts},
        )
        return self._position

    def _upload_part(self, size: int) -> None:
        part_number = len(self._parts) + 1
        if part_number > MAX_PARTS:
            raise ArchiveTooLargeError
        body = bytes(self._buffer[:size])
        del self._buffer[:size]
        response = self._target.client.upload_part(
            Bucket=self._target.bucket,
            Key=self._target.key,
            UploadId=self._target.upload_id,
            PartNumber=part_number,
            Body=body,
        )
        self._parts.append({'ETag': response['ETag'], 'PartNumber': part_number})


def _zip_time(moment: datetime) -> tuple[int, int, int, int, int, int]:
    if moment.tzinfo is not None:
        moment = moment.astimezone(UTC)
    return max(
        (moment.year, moment.month, moment.day, moment.hour, moment.minute, moment.second),
        _MIN_ZIP_TIME,
    )


def _copy_entry(zf: zipfile.ZipFile, body: Any, entry: ArchiveEntry, writer: S3MultipartWriter, max_bytes: int):
    info = zipfile.ZipInfo(entry.arcname, date_time=_zip_time(entry.modified))
    info.compress_type = zipfile.ZIP_STORED
    info.file_size = entry.size_hint
    # Unknown size (legacy rows with file_size=0): force Zip64 descriptors so any size is valid.
    with zf.open(info, mode='w', force_zip64=entry.size_hint <= 0) as dest:
        for chunk in body.iter_chunks(STREAM_CHUNK_SIZE):
            dest.write(chunk)
            if writer.tell() > max_bytes:
                raise ArchiveTooLargeError


def _write_entries(
    zf: zipfile.ZipFile,
    writer: S3MultipartWriter,
    target: UploadTarget,
    entries: Iterable[ArchiveEntry],
    limits: tuple[int, int],
) -> tuple[int, int]:
    """Returns (written, skipped). Source objects that no longer exist are skipped."""
    max_bytes, max_files = limits
    written = skipped = 0
    for entry in entries:
        if written >= max_files:
            raise ArchiveTooLargeError
        try:
            body = target.client.get_object(Bucket=target.bucket, Key=entry.source_key)['Body']
        except ClientError as exc:
            if exc.response.get('Error', {}).get('Code') not in _MISSING_OBJECT_CODES:
                raise
            logger.warning('Export %s: source object missing, skipped: %s', target.key, entry.source_key)
            skipped += 1
            continue
        try:
            _copy_entry(zf, body, entry, writer, max_bytes)
        finally:
            body.close()
        written += 1
    if written == 0:
        raise ArchiveEmptyError
    return written, skipped


def build_zip_to_s3(
    target: UploadTarget,
    entries: Iterable[ArchiveEntry],
    *,
    max_bytes: int,
    max_files: int,
    still_wanted: Callable[[], bool],
) -> ArchiveResult:
    """Stream ``entries`` into a STORED zip in ``target``; the caller aborts the upload on any error."""
    writer = S3MultipartWriter(target, part_size_for(max_bytes))
    zf = zipfile.ZipFile(cast(IO[bytes], writer), mode='w', compression=zipfile.ZIP_STORED, allowZip64=True)
    try:
        written, skipped = _write_entries(zf, writer, target, entries, (max_bytes, max_files))
        zf.close()
    except BaseException:
        writer.discard()
        raise
    if not still_wanted():
        raise ArchiveCancelledError
    return ArchiveResult(archive_size=writer.complete(), file_count=written, skipped_count=skipped)


def abort_multipart_upload(target: UploadTarget) -> bool:
    """Abort an open multipart upload. Returns False (after logging) if S3 did not confirm it."""
    try:
        target.client.abort_multipart_upload(Bucket=target.bucket, Key=target.key, UploadId=target.upload_id)
    except ClientError as exc:
        if exc.response.get('Error', {}).get('Code') == 'NoSuchUpload':
            return True
        logger.exception('Failed to abort multipart upload %s for %s', target.upload_id, target.key)
        return False
    except BotoCoreError:
        logger.exception('Failed to abort multipart upload %s for %s', target.upload_id, target.key)
        return False
    return True


def delete_s3_keys(client: Any, bucket: str, keys: list[str]) -> set[str]:
    """Delete exact keys in DeleteObjects batches; returns the keys S3 reported as not deleted."""
    failed: set[str] = set()
    for start in range(0, len(keys), S3_DELETE_BATCH_LIMIT):
        batch = keys[start : start + S3_DELETE_BATCH_LIMIT]
        response = client.delete_objects(
            Bucket=bucket,
            Delete={'Objects': [{'Key': k} for k in batch], 'Quiet': True},
        )
        failed.update(error['Key'] for error in response.get('Errors') or [])
    return failed
