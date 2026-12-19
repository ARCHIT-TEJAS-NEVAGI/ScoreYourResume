"""Job-description text-extraction endpoint.

The route stays thin, exactly like the resume route: it enforces the declared
size up-front, streams the upload to a transient temp file, delegates all
validation + extraction to the job-description service, and guarantees the temp
file is deleted afterwards. No parsing logic lives here.
"""

from __future__ import annotations

import asyncio
from pathlib import Path

from fastapi import APIRouter, Depends, File, Request, UploadFile

from app.api.dependencies import rate_limiter, require_api_key
from app.config import get_settings
from app.schemas.job_description import JobDescriptionParseResponse
from app.services.job_description_service import JobDescriptionService
from app.utils.cleanup import remove_file
from app.utils.uploads import save_upload_streaming
from app.utils.validators import validate_extension, validate_size

router = APIRouter(tags=["parse"])

_service = JobDescriptionService()


@router.post(
    "/parse/job-description",
    response_model=JobDescriptionParseResponse,
    summary="Extract text from a job description",
    description=(
        "Upload a PDF, DOCX, DOC, TXT, PNG, JPG or JPEG file (max 10 MB). "
        "The complete extracted text is returned verbatim, plus a best-effort "
        "structured view of the job-description fields (rules-based, no AI)."
    ),
    response_description="Complete extracted text and structured job-description fields",
)
async def parse_job_description(
    request: Request,
    file: UploadFile = File(..., description="Job-description file to extract text from"),  # noqa: B008  # FastAPI idiom
    _api_key: str | None = Depends(require_api_key),
    _rate_limited: None = Depends(rate_limiter),
) -> JobDescriptionParseResponse:
    """Validate the upload, extract its text and return it exactly as found."""
    _reject_declared_oversize(request)

    file_name = file.filename or "upload"
    validate_extension(file_name)  # fail fast before streaming a bad type

    temp_path: Path | None = None
    try:
        temp_path = await asyncio.to_thread(
            save_upload_streaming,
            file,
            get_settings().temp_dir,
            Path(file_name).suffix.lower(),
        )
        # Parsing (esp. OCR) is CPU-bound; run it off the event loop so the
        # server keeps answering health checks under concurrent load.
        return await asyncio.to_thread(_service.parse, temp_path, file_name)
    finally:
        # Guaranteed cleanup: the temp file never survives the request.
        if temp_path is not None:
            await asyncio.to_thread(remove_file, temp_path)


def _reject_declared_oversize(request: Request) -> None:
    """Short-circuit a 413 before reading the body when possible.

    Multipart uploads carry a ``Content-Length`` header; if it already exceeds
    the limit there is no point buffering the file. The definitive check still
    runs on the real byte count during the stream.
    """
    content_length = request.headers.get("content-length")
    if content_length and content_length.isdigit():
        validate_size(int(content_length))
