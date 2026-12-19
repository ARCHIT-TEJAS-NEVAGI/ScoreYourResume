"""Filesystem cleanup helpers — no uploaded file may outlive its request."""

from __future__ import annotations

import shutil
from pathlib import Path

from loguru import logger


def remove_file(path: Path) -> None:
    """Best-effort deletion of a single file."""
    try:
        path.unlink(missing_ok=True)
    except OSError:
        logger.warning("Could not delete temporary file {}", path)


def empty_directory(directory: Path) -> None:
    """Recursively delete the contents of ``directory`` (keeps the dir itself).

    Hidden placeholders (``.gitkeep``) are preserved so the directory remains
    version-controlled in the repository.
    """
    if not directory.is_dir():
        return
    for child in directory.iterdir():
        if child.name.startswith("."):
            continue
        if child.is_dir():
            shutil.rmtree(child, ignore_errors=True)
        else:
            remove_file(child)
