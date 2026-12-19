"""Streaming multipart upload handling.

The request body is streamed to a uniquely-named file in a controlled temp
directory in fixed-size chunks. The size ceiling is enforced *during* the
stream, so an oversized payload is aborted before it is fully buffered. The
client-supplied filename is never used as a path — only as display metadata.
"""

from __future__ import annotations

import uuid
from pathlib import Path

from fastapi import UploadFile

from app.config import get_settings
from app.core.exceptions import EmptyFileError, FileTooLargeError

_CHUNK_SIZE = 1024 * 1024


def save_upload_streaming(
    file: UploadFile, destination_dir: Path, extension: str
) -> Path:
    """Stream ``file`` into ``destination_dir`` and return its path.

    Raises:
        FileTooLargeError: If the stream exceeds the configured size limit.
        EmptyFileError: If the upload contains zero bytes.

    The returned path is a transient temp file; the caller is responsible for
    deleting it (see :func:`app.utils.cleanup.remove_file`).
    """
    settings = get_settings()
    destination_dir.mkdir(parents=True, exist_ok=True)
    destination = destination_dir / f"{uuid.uuid4().hex}{extension}"

    written = 0
    try:
        with destination.open("wb") as handle:
            while chunk := file.file.read(_CHUNK_SIZE):
                written += len(chunk)
                if written > settings.max_size_bytes:
                    raise FileTooLargeError(
                        f"File exceeds the maximum allowed size of "
                        f"{settings.max_size_mb} MB"
                    )
                handle.write(chunk)
    except Exception:
        destination.unlink(missing_ok=True)
        raise
    finally:
        file.file.close()

    if written == 0:
        destination.unlink(missing_ok=True)
        raise EmptyFileError("The uploaded file is empty")

    return destination
