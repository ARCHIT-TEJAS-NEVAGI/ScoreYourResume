"""POST /generate/html — render a resume to a standalone HTML document."""
import hmac

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import HTMLResponse
from loguru import logger

from app.config import get_settings
from app.schemas.models import CoverLetterRequest, GenerateRequest
from app.services.html_renderer import render_cover_letter_html, render_html

router = APIRouter(tags=["generation"])


def require_renderer_api_key(
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
) -> None:
    """Enforce X-API-Key when RENDERER_API_KEY is configured."""
    expected = get_settings().renderer_api_key
    if not expected:
        return
    if not x_api_key or not hmac.compare_digest(x_api_key, expected):
        raise HTTPException(status_code=401, detail="Invalid or missing API key.")


@router.post(
    "/generate/html",
    summary="Render a resume to a standalone HTML document",
    description=(
        "Accepts a verified resume JSON document and a template name and "
        "returns a complete, self-contained HTML document (DOCTYPE, head, "
        "inline styles, semantic body). Empty sections are hidden. "
        "The resume content is never modified."
    ),
    response_class=HTMLResponse,
    responses={
        200: {"description": "Full standalone HTML document"},
        400: {"description": "Unsupported template or invalid resume content"},
        401: {"description": "Missing or invalid X-API-Key"},
        413: {"description": "Payload exceeds maximum allowed size"},
        422: {"description": "Request body failed schema validation"},
    },
)
def generate_html(
    payload: GenerateRequest,
    _: None = Depends(require_renderer_api_key),
) -> HTMLResponse:
    try:
        html = render_html(payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception:
        logger.exception("Unexpected error while rendering resume to HTML")
        raise HTTPException(
            status_code=500,
            detail="Internal server error while rendering HTML.",
        )
    return HTMLResponse(content=html, media_type="text/html; charset=utf-8")


@router.post(
    "/generate/cover-letter/html",
    summary="Render a cover letter to a standalone HTML document",
    response_class=HTMLResponse,
)
def generate_cover_letter_html(
    payload: CoverLetterRequest,
    _: None = Depends(require_renderer_api_key),
) -> HTMLResponse:
    try:
        html = render_cover_letter_html(payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception:
        logger.exception("Unexpected error while rendering cover letter to HTML")
        raise HTTPException(
            status_code=500,
            detail="Internal server error while rendering cover letter HTML.",
        )
    return HTMLResponse(content=html, media_type="text/html; charset=utf-8")
