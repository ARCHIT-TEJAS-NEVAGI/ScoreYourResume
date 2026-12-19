"""PDF text extraction using pdfplumber, with a PyMuPDF + OCR fallback.

The primary path reads the embedded text layer page by page with
``pdfplumber``. Pages that yield little or no text — typical of scanned or
image-only PDFs — are rendered to an image with PyMuPDF and run through the
shared OCR engine, so no page's content is silently dropped.
"""

from __future__ import annotations

import re
from pathlib import Path

from PIL import Image

from app.config import get_settings
from app.core.exceptions import ParseFailedError, PasswordProtectedError
from app.parsers.base import BaseParser
from app.parsers.ocr import ocr_text_from_image

#: Encrypted PDFs carry an ``/Encrypt`` reference in their trailer dictionary.
_ENCRYPT_MARKER = re.compile(rb"/\s*[Ee]ncrypt\b")
#: Substrings in exception type names / messages that indicate encryption.
_ENCRYPTION_HINTS = ("encrypt", "password", "pwd")

#: Pages whose extracted text is shorter than this are treated as
#: image-only/scanned and rendered for OCR.
_PDF_OCR_MIN_CHARS = 10
#: Render zoom for the OCR fallback (~216 DPI) — high enough for small fonts.
_OCR_RENDER_ZOOM = 3.0
#: Private-use Wingdings/Symbol bullet glyphs emitted by Word/Canva PDF exports.
_PUA_BULLET_RE = re.compile(r"[\uf0b7\uf0a7\uf0d8\uf076\uf0fc\uf02d\uf0e0]")


def _normalize_pdf_bullets(text: str) -> str:
    """Replace private-use Wingdings bullet glyphs with newline-separated ``• ``."""
    return _PUA_BULLET_RE.sub("\n• ", text)


class PDFParser(BaseParser):
    """Extract text from every page of a PDF, in reading (page) order."""

    def extract(self, file_path: Path) -> str:
        # Fast reject: an /Encrypt entry means the PDF is encrypted.
        if _ENCRYPT_MARKER.search(file_path.read_bytes()):
            raise PasswordProtectedError()

        pdfplumber_pages = _pdfplumber_pages(file_path)
        pdf = _open_pymupdf(file_path)

        page_count = (
            len(pdf)
            if pdf is not None
            else (len(pdfplumber_pages) if pdfplumber_pages is not None else 0)
        )
        # A PDF with no readable pages (corrupt header, empty stream) must fail
        # rather than silently return empty text.
        if page_count == 0:
            raise ParseFailedError("Failed to extract text from PDF")

        settings = get_settings()
        pages: list[str] = []
        for index in range(page_count):
            base = ""
            if pdfplumber_pages is not None and index < len(pdfplumber_pages):
                base = pdfplumber_pages[index] or ""
            if not base.strip() and pdf is not None:
                base = pdf[index].get_text() or ""

            text = base
            if (
                len(base.strip()) < _PDF_OCR_MIN_CHARS
                and settings.ocr_enabled
                and settings.pdf_ocr_fallback
                and pdf is not None
            ):
                text = _ocr_page(pdf, index) or base

            if text.strip():
                pages.append(_normalize_pdf_bullets(text).strip())

        return "\n\n".join(pages)


def _pdfplumber_pages(file_path: Path) -> list[str] | None:
    """Return per-page text via pdfplumber, or ``None`` if it fails."""
    import pdfplumber

    try:
        with pdfplumber.open(str(file_path)) as pdf:
            return [page.extract_text() or "" for page in pdf.pages]
    except Exception as exc:
        # pdfplumber wraps pdfminer errors in PdfminerException with the
        # real error on __context__/__cause__; a password failure there
        # must surface as a specific "password-protected" response.
        if _is_encryption_error(exc):
            raise PasswordProtectedError() from exc
        return None


def _open_pymupdf(file_path: Path) -> object | None:
    """Open the PDF with PyMuPDF, returning ``None`` if unavailable/failed.

    PyMuPDF renders pages for the OCR fallback and provides a tolerant text
    layer when pdfplumber cannot open the file.
    """
    try:
        import pymupdf

        return pymupdf.open(str(file_path))
    except Exception:
        return None


def _ocr_page(pdf: object, index: int) -> str:
    """Render page ``index`` at high DPI and OCR the resulting image.

    Returns empty text on OCR failure so a bad page never fails the whole file.
    """
    try:
        import pymupdf

        page = pdf[index]
        pix = page.get_pixmap(
            matrix=pymupdf.Matrix(_OCR_RENDER_ZOOM, _OCR_RENDER_ZOOM),
            colorspace=pymupdf.csRGB,
        )
        image = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
        return ocr_text_from_image(image).strip()
    except Exception:
        return ""


def _is_encryption_error(exc: Exception) -> bool:
    """Walk an exception chain looking for encryption/password indicators."""
    seen: set[int] = set()
    current: BaseException | None = exc
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        name = type(current).__name__.lower()
        message = str(current).lower()
        if any(hint in name or hint in message for hint in _ENCRYPTION_HINTS):
            return True
        current = current.__cause__ or current.__context__
    return False
