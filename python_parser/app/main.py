"""FastAPI application entry point.

Run with::

    uvicorn app.main:app --host 0.0.0.0 --port 8000

Interactive Swagger docs are served at ``/docs``, ReDoc at ``/redoc`` and the
OpenAPI schema at ``/openapi.json``.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from loguru import logger

from app.api.routes import api_router
from app.config import get_settings
from app.core.exceptions import ParseAPIError
from app.core.logging import setup_logging
from app.utils.cleanup import empty_directory

setup_logging()
settings = get_settings()


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    """Create storage dirs and wipe any leftovers from a previous run.

    Uploaded and temporary files are transient by design; the service never
    keeps them between requests, so anything found here at startup is stale.
    """
    settings.temp_dir.mkdir(parents=True, exist_ok=True)
    settings.upload_dir.mkdir(parents=True, exist_ok=True)
    empty_directory(settings.temp_dir)
    empty_directory(settings.upload_dir)
    logger.info("{} v{} started", settings.app_name, settings.app_version)
    yield
    logger.info("{} shutting down", settings.app_name)


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description=(
        "A lightweight text-extraction microservice for resumes. Supports PDF, "
        "DOCX, DOC, TXT, PNG, JPG and JPEG. Returns the complete extracted "
        "text verbatim — no AI, no ATS, no structuring."
    ),
    lifespan=lifespan,
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
)

# --- CORS -------------------------------------------------------------------
# "*" origins require allow_credentials=False (no cookies are used anyway).
# Pin RESUME_CORS_ORIGINS to the frontend origin in production.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# --- Routers ----------------------------------------------------------------
app.include_router(api_router, prefix=settings.api_prefix)


@app.get("/", include_in_schema=False)
async def root() -> dict[str, object]:
    """Minimal service overview (excluded from the OpenAPI schema)."""
    return {
        "service": settings.app_name,
        "version": settings.app_version,
        "endpoints": {
            "GET /health": "Liveness probe",
            "POST /parse": "Upload a file and get its extracted text",
        },
        "docs": "/docs",
    }


# --- Exception handlers ------------------------------------------------------
@app.exception_handler(ParseAPIError)
async def parse_api_error_handler(_: Request, exc: ParseAPIError) -> JSONResponse:
    """Translate the whole domain-error family to its HTTP status codes."""
    logger.warning("{}: {}", exc.__class__.__name__, exc.detail)
    headers = {"WWW-Authenticate": "ApiKey"} if exc.status_code == 401 else None
    return JSONResponse(
        status_code=exc.status_code, content={"detail": exc.detail}, headers=headers
    )


@app.exception_handler(RequestValidationError)
async def validation_error_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    """Log malformed requests and return the standard 422 detail list."""
    logger.warning("Request validation failed: {}", exc.errors())
    return JSONResponse(status_code=422, content={"detail": exc.errors()})


@app.exception_handler(Exception)
async def unhandled_error_handler(_: Request, exc: Exception) -> JSONResponse:
    """Never leak internals; always log the full traceback."""
    logger.exception("Unhandled exception: {}", exc)
    return JSONResponse(status_code=500, content={"detail": "Internal server error"})


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host="0.0.0.0", port=8000)
