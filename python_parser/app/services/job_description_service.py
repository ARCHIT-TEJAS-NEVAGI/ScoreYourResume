"""Service layer for the job-description parser.

Mirrors the resume :class:`ParseService` pipeline but stays fully independent
from it — the two parsers never share a service, schema or extractor. All the
upload validation (extension, MIME/magic bytes, zip bomb) and the format
parsers themselves are the shared components; only the final post-processing
differs, producing a :class:`JobDescriptionParseResponse` instead of a resume
response.
"""

from __future__ import annotations

import time
from pathlib import Path

from loguru import logger

from app.config import IMAGE_EXTENSIONS, get_settings
from app.core.exceptions import ParseAPIError, ParseFailedError, UnsupportedFileError
from app.parsers import get_parser
from app.schemas.job_description import JobDescriptionParseResponse
from app.services.job_description_extractor import JobDescriptionExtractor
from app.utils.filename import sanitize_filename
from app.utils.mime_detector import detect_mime, validate_mime
from app.utils.validators import check_zip_bomb, validate_extension


class JobDescriptionService:
    """Turn an uploaded job-description file into its complete raw text."""

    def parse(self, file_path: Path, file_name: str) -> JobDescriptionParseResponse:
        """Validate, extract and return the raw text of an uploaded file.

        The validation sequence is identical to the resume parser so the two
        endpoints share the same guarantees (content, not metadata, is trusted;
        executables rejected; zip bombs defused). Only the final structured
        post-processing differs.

        Args:
            file_path: The streamed temp file on disk.
            file_name: Original upload name (extension drives validation).

        Returns:
            JobDescriptionParseResponse: Complete extracted text plus a
            best-effort structured view of the job description.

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
            "Parsing job description '{}' ({}, {}) — {} bytes",
            display_name,
            extension,
            mime,
            size_bytes,
        )

        try:
            parser = get_parser(extension)
            text = parser.extract(file_path)
        except ParseAPIError:
            raise
        except Exception as exc:  # never let a raw error escape the service
            logger.exception("Job-description extraction failed for '{}'", display_name)
            raise ParseFailedError(f"Failed to extract text from file: {exc}") from exc

        elapsed_ms = (time.perf_counter() - started) * 1000
        logger.info(
            "Parsed job description '{}' in {:.1f} ms ({} characters)",
            display_name,
            elapsed_ms,
            len(text),
        )

        # Structured view of the same text; the full extraction is always kept
        # in both `text` and `data.raw_text`, so nothing is dropped either way.
        data = _extractor.extract(text)
        data.extracted = bool(text.strip())

        return JobDescriptionParseResponse(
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
_extractor = JobDescriptionExtractor()
