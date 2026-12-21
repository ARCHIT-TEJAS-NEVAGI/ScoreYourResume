"""Service layer: coordinate validation, dispatch, extraction and cleanup.

Routes never call parsers directly. They delegate to :class:`ParseService`,
which owns the full pipeline: extension + MIME + zip-bomb validation, parser
selection and response construction. This keeps the HTTP layer thin and the
extraction logic testable in isolation.
"""

from __future__ import annotations

import time
from pathlib import Path

from loguru import logger

from app.config import IMAGE_EXTENSIONS, get_settings
from app.core.exceptions import ParseAPIError, ParseFailedError, UnsupportedFileError
from app.parsers import get_parser
from app.schemas.responses import ParseResponse
from app.services.extractor import ResumeExtractor
from app.utils.filename import sanitize_filename
from app.utils.mime_detector import detect_mime, validate_mime
from app.utils.validators import check_zip_bomb, validate_extension


class ParseService:
    """Turn an uploaded file into its complete raw text."""

    def parse(self, file_path: Path, file_name: str) -> ParseResponse:
        """Validate, extract and return the raw text of an uploaded file.

        Args:
            file_path: The streamed temp file on disk.
            file_name: Original upload name (extension drives validation).

        Returns:
            ParseResponse: The complete extracted text, verbatim.

        Raises:
            UnsupportedFileError: Bad extension.
            InvalidFileContentError: Content does not match the declared type.
            FileTooLargeError: Decompressed content exceeds the zip-bomb cap.
            EmptyFileError: Empty upload (raised earlier by the upload step).
            ParseFailedError: Text could not be extracted.
        """
        extension = validate_extension(file_name)
        display_name = sanitize_filename(file_name)
        self._ensure_ocr_available(extension)

        # Validate the actual bytes, never the client-declared metadata.
        mime = detect_mime(file_path)
        validate_mime(extension, mime)
        check_zip_bomb(file_path, mime)

        size_bytes = file_path.stat().st_size
        started = time.perf_counter()
        logger.info(
            "Parsing '{}' ({}, {}) — {} bytes", display_name, extension, mime, size_bytes
        )

        try:
            parser = get_parser(extension)
            text = parser.extract(file_path)
            raw_links = parser.extract_links(file_path) if hasattr(parser, "extract_links") else []
        except ParseAPIError:
            raise
        except Exception as exc:  # never let a raw error escape the service
            logger.exception("Extraction failed for '{}'", display_name)
            raise ParseFailedError(f"Failed to extract text from file: {exc}") from exc

        elapsed_ms = (time.perf_counter() - started) * 1000
        logger.info(
            "Parsed '{}' in {:.1f} ms ({} characters, {} links)",
            display_name,
            elapsed_ms,
            len(text),
            len(raw_links),
        )

        # Structured view of the same text; the full extraction is always kept
        # in both `text` and `data.raw_text`, so nothing is dropped either way.
        data = _extractor.extract(text, links=raw_links)
        data.extracted = bool(text.strip())

        return ParseResponse(
            success=True,
            fileName=display_name,
            fileType=extension.lstrip("."),
            text=text,
            data=data,
        )

    @staticmethod
    def _ensure_ocr_available(extension: str) -> None:
        """Reject image uploads when OCR is disabled on this instance."""
        if extension in IMAGE_EXTENSIONS and not get_settings().ocr_enabled:
            raise UnsupportedFileError(
                "OCR is disabled on this server; image files are not accepted"
            )


# Reused across requests; the extractor is stateless between calls.
_extractor = ResumeExtractor()
