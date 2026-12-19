"""OCR text extraction for images using RapidOCR.

The engine (and its lazy singleton) live in :mod:`app.parsers.ocr` so both the
image and PDF parsers share one code path — see there for load-cost notes.
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image

from app.core.exceptions import ParseFailedError
from app.parsers.base import BaseParser
from app.parsers.ocr import ocr_text_from_image

#: Retry a 2x upscale when a first OCR pass returns nothing — catches
#: low-resolution / small-font inputs that the engine's default pass misses.
_UPSCALE_RETRY_FACTOR = 2


class ImageParser(BaseParser):
    """Run OCR on a PNG/JPG/JPEG and return the recognised text line by line."""

    def extract(self, file_path: Path) -> str:
        try:
            with Image.open(file_path) as image:
                oriented = image.copy()
        except Exception as exc:  # corrupt/truncated/unsupported image
            raise ParseFailedError(f"Could not read image: {exc}") from exc

        try:
            text = ocr_text_from_image(oriented)
        except Exception as exc:  # engine raises on unreadable/empty images
            raise ParseFailedError(f"OCR failed for image: {exc}") from exc

        if not text.strip():
            # Nothing recognised on the first pass — one bigger pass often
            # recovers text the default downscale step dropped.
            width, height = oriented.size
            upscaled = oriented.resize(
                (width * _UPSCALE_RETRY_FACTOR, height * _UPSCALE_RETRY_FACTOR),
                Image.LANCZOS,
            )
            try:
                text = ocr_text_from_image(upscaled)
            except Exception as exc:
                raise ParseFailedError(f"OCR failed for image: {exc}") from exc

        return text
