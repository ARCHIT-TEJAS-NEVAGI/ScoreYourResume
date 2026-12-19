"""Loguru logging configuration.

:func:`setup_logging` is idempotent and safe to call from the app factory,
tests and ``uvicorn --reload`` worker restarts.
"""

from __future__ import annotations

import sys

from loguru import logger

from app.config import get_settings

_CONFIGURE_GUARD = False

_FORMAT = (
    "<green>{time:YYYY-MM-DD HH:mm:ss.SSS}</green> | "
    "<level>{level: <8}</level> | "
    "<cyan>{name}</cyan>:<cyan>{line}</cyan> - <level>{message}</level>"
)


def setup_logging() -> None:
    """Configure stderr and (optionally) rotating-file log sinks once."""
    global _CONFIGURE_GUARD
    if _CONFIGURE_GUARD:
        return

    settings = get_settings()

    # Remove the default stderr handler loguru installs on import.
    logger.remove()

    logger.add(
        sys.stderr,
        level=settings.log_level.upper(),
        format=_FORMAT,
        colorize=not settings.log_to_file,
        enqueue=True,
    )

    if settings.log_to_file:
        settings.log_dir.mkdir(parents=True, exist_ok=True)
        logger.add(
            settings.log_dir / "app_{time:YYYY-MM-DD}.log",
            level="DEBUG",
            format=_FORMAT,
            rotation="10 MB",
            retention="7 days",
            compression="gz",
            enqueue=True,
            backtrace=True,
            diagnose=False,
        )

    _CONFIGURE_GUARD = True
