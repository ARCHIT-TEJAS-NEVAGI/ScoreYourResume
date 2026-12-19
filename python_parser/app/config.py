"""Application configuration.

Every value can be overridden through environment variables prefixed with
``RESUME_`` (e.g. ``RESUME_MAX_SIZE_MB``) or a local ``.env`` file. See
``.env.example`` for the full list.

Settings are loaded once and cached; call :func:`get_settings` everywhere
instead of importing a module-level instance.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Annotated

from pydantic import field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

# Single source of truth for what this service can parse.
DEFAULT_ALLOWED_EXTENSIONS: tuple[str, ...] = (
    ".pdf",
    ".docx",
    ".doc",
    ".txt",
    ".png",
    ".jpg",
    ".jpeg",
    ".jfif",  # JPEG file interchange format — same content, different extension
)

IMAGE_EXTENSIONS: frozenset[str] = frozenset({".png", ".jpg", ".jpeg", ".jfif"})


class Settings(BaseSettings):
    """Runtime configuration for the service."""

    model_config = SettingsConfigDict(
        env_prefix="RESUME_",
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # Application metadata
    app_name: str = "Resume Parser API"
    app_version: str = "1.0.0"
    api_prefix: str = ""
    debug: bool = False

    # Logging
    log_level: str = "INFO"
    log_to_file: bool = True
    log_dir: Path = Path("logs")

    # Upload constraints
    max_size_mb: int = 10
    # NoDecode stops pydantic-settings from JSON-decoding the tuple; the
    # "mode=before" validator below turns the raw CSV string into a tuple.
    allowed_extensions: Annotated[tuple[str, ...], NoDecode] = tuple(
        sorted(DEFAULT_ALLOWED_EXTENSIONS)
    )

    # CORS — "*" allows every origin; otherwise a comma-separated allowlist.
    # Production deployments MUST pin this to the frontend origin(s).
    cors_origins: str = "*"

    # OCR
    ocr_enabled: bool = True
    # When True, PDF pages that yield little/no text (scanned, image-only pages)
    # are rendered and run through OCR so their content is not lost.
    pdf_ocr_fallback: bool = True

    # Storage (transient) — both directories are wiped on startup and cleaned
    # after every request. No uploaded file ever persists.
    upload_dir: Path = Path("storage/uploads")
    temp_dir: Path = Path("storage/temp")

    # Security
    # If non-empty, every /parse call must send `X-API-Key: <key>`.
    api_key: str = ""
    rate_limit_enabled: bool = True
    rate_limit_max_requests: int = 60
    rate_limit_window_seconds: int = 60
    # Upper bound on uncompressed size for zip-based formats (.docx/.doc),
    # used to reject zip bombs even inside a small upload.
    max_uncompressed_mb: int = 100

    @field_validator("allowed_extensions", mode="before")
    @classmethod
    def _normalize_extensions(cls, value: object) -> tuple[str, ...]:
        """Accept both ``pdf,docx`` and ``.pdf,.docx`` from the environment."""
        if isinstance(value, str):
            parts = [part.strip().lower() for part in value.split(",") if part.strip()]
        else:
            parts = [str(part).strip().lower() for part in value]
        return tuple(part if part.startswith(".") else f".{part}" for part in parts)

    @property
    def max_size_bytes(self) -> int:
        """Maximum allowed upload size in bytes."""
        return self.max_size_mb * 1024 * 1024

    @property
    def max_uncompressed_bytes(self) -> int:
        """Maximum allowed uncompressed size for zip-based formats."""
        return self.max_uncompressed_mb * 1024 * 1024

    @property
    def allowed_extensions_set(self) -> frozenset[str]:
        """The allowed file extensions as a set for O(1) lookups."""
        return frozenset(self.allowed_extensions)

    @property
    def cors_origin_list(self) -> list[str]:
        """CORS origins as a list suitable for CORSMiddleware."""
        if self.cors_origins.strip() == "*":
            return ["*"]
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return the process-wide settings singleton."""
    return Settings()
