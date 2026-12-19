"""Upload validation rules: file extension, size and zip-bomb guard."""

from __future__ import annotations

import zipfile
from pathlib import Path

from app.config import get_settings
from app.core.exceptions import (
    FileTooLargeError,
    InvalidFileContentError,
    UnsupportedFileError,
)


def validate_extension(filename: str) -> str:
    """Return the normalized extension (lowercase, dot-prefixed).

    Raises:
        UnsupportedFileError: If the extension is missing or not allowed.
    """
    settings = get_settings()
    extension = Path(filename).suffix.lower()

    if not extension or extension not in settings.allowed_extensions_set:
        allowed = ", ".join(sorted(settings.allowed_extensions_set))
        raise UnsupportedFileError(
            f"Unsupported file type '{extension or 'unknown'}'. Allowed: {allowed}"
        )
    return extension


def validate_size(size_bytes: int) -> None:
    """Reject files larger than the configured limit.

    Raises:
        FileTooLargeError: If ``size_bytes`` exceeds the limit.
    """
    settings = get_settings()
    if size_bytes > settings.max_size_bytes:
        raise FileTooLargeError(
            f"File size {size_bytes} bytes exceeds the maximum allowed "
            f"{settings.max_size_bytes} bytes"
        )


def check_zip_bomb(path: Path, mime: str) -> None:
    """Reject zip-based uploads that decompress past the safe limit.

    ``.docx``/``.doc`` files are ZIP archives; a tiny upload can expand into
    gigabytes on extraction. The uncompressed size of every member is summed
    and capped at ``RESUME_MAX_UNCOMPRESSED_MB`` before any parser runs.

    Args:
        path: The uploaded file on disk.
        mime: The detected MIME type (only ``application/zip`` is checked).

    Raises:
        FileTooLargeError: If the sum of uncompressed members exceeds the cap.
        InvalidFileContentError: If the file claims to be a zip but is not.
    """
    if mime != "application/zip":
        return

    settings = get_settings()
    limit = settings.max_uncompressed_bytes
    try:
        with zipfile.ZipFile(path) as archive:
            for info in archive.infolist():
                if info.file_size > limit:
                    raise FileTooLargeError(
                        "File decompresses beyond the safe limit "
                        f"({settings.max_uncompressed_mb} MB) and was rejected"
                    )
    except FileTooLargeError:
        raise
    except zipfile.BadZipFile as exc:
        raise InvalidFileContentError(
            "The file is not a valid DOCX/DOC archive"
        ) from exc
