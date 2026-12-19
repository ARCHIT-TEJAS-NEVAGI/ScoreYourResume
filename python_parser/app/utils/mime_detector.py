"""Content (magic-byte) detection and MIME/extension cross-validation.

Validation is done against the file's actual bytes, not the client-declared
MIME type — a filename is just metadata and can be forged. This is what lets
the service reject executables and scripts renamed to ``.pdf``/``.png``.

Renamed binary files (a PDF renamed ``.txt``, an image renamed ``.pdf``, ...)
are caught by the MIME/extension cross-check: a PDF's ``%PDF`` magic never
matches a ``.txt`` declaration, and so on.
"""

from __future__ import annotations

from pathlib import Path

from app.core.exceptions import InvalidFileContentError

_HEAD_SIZE = 1024

# Magic-byte signatures -> detected MIME type.
_PDF_MAGIC = b"%PDF"
_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
_JPEG_MAGIC = b"\xff\xd8\xff"
_ZIP_MAGIC = b"PK\x03\x04"
_OLE_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
_MZ_MAGIC = b"MZ"
_ELF_MAGIC = b"\x7fELF"
_SHEBANG_MAGIC = b"#!"

# Extensions -> the MIME type(s) their content must match.
_ALLOWED_CONTENT = {
    ".pdf": ("application/pdf",),
    ".docx": ("application/zip",),
    ".doc": ("application/zip", "application/x-ole-storage"),
    ".txt": ("text/plain",),
    ".png": ("image/png",),
    ".jpg": ("image/jpeg",),
    ".jpeg": ("image/jpeg",),
    ".jfif": ("image/jpeg",),  # JPEG variant — same magic bytes
}

# MIME types that are always rejected, regardless of the claimed extension.
_EXECUTABLE_MIMES = {
    "application/x-msdownload",  # MZ / PE
    "application/x-executable",  # ELF
    "text/x-script",  # shebang / script
}


def detect_mime(path: Path) -> str:
    """Sniff a file's MIME type from its leading bytes.

    PDFs tolerate junk before the ``%PDF`` marker (common in the wild), so the
    signature is searched across the first 1 KiB; other formats must match at
    byte zero.
    """
    head = path.read_bytes()[:_HEAD_SIZE]
    if not head:
        return "text/plain"

    if _PDF_MAGIC in head:
        return "application/pdf"
    if head.startswith(_PNG_MAGIC):
        return "image/png"
    if head.startswith(_JPEG_MAGIC):
        return "image/jpeg"
    if head.startswith(_ZIP_MAGIC):
        return "application/zip"
    if head.startswith(_OLE_MAGIC):
        return "application/x-ole-storage"
    if head.startswith(_MZ_MAGIC):
        return "application/x-msdownload"
    if head.startswith(_ELF_MAGIC):
        return "application/x-executable"
    if head.startswith(_SHEBANG_MAGIC):
        return "text/x-script"
    return "text/plain"


def validate_mime(extension: str, mime: str) -> None:
    """Cross-check an extension against detected content.

    Raises:
        InvalidFileContentError: If the content is executable/script, or if the
            detected type is not acceptable for the claimed extension.
    """
    if mime in _EXECUTABLE_MIMES:
        raise InvalidFileContentError("Executable or script files are not allowed")

    accepted = _ALLOWED_CONTENT[extension]
    if mime not in accepted:
        raise InvalidFileContentError(
            f"File content ({mime}) does not match its declared type ({extension})"
        )
