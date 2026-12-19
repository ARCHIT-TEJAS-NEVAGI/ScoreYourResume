"""Legacy ``.doc`` text extraction using mammoth (with a native fallback).

Mammoth targets modern ``.docx`` but also recovers text from many Word 97-2003
``.doc`` files by inspecting the actual container format. When mammoth returns
nothing, a best-effort native extraction (``antiword``) is attempted before
failing with a clear :class:`ParseFailedError`.
"""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import mammoth

from app.core.exceptions import ParseFailedError
from app.parsers.base import BaseParser


class DOCParser(BaseParser):
    """Extract text from a legacy Word document."""

    def extract(self, file_path: Path) -> str:
        text = _mammoth_text(file_path) or _antiword_text(file_path)

        if not text.strip():
            raise ParseFailedError(
                "Could not read this .doc file. It may be corrupted or use an "
                "unsupported Word format"
            )
        return text


def _mammoth_text(file_path: Path) -> str:
    """Plain text via mammoth (raw text first — no markdown markup)."""
    try:
        with file_path.open("rb") as handle:
            result = mammoth.extract_raw_text(handle)
            text = result.value or ""
        if text.strip():
            return text
    except Exception:
        pass

    try:
        with file_path.open("rb") as handle:
            result = mammoth.convert_to_markdown(handle)
            return result.value or ""
    except Exception:
        return ""


def _antiword_text(file_path: Path) -> str:
    """Best-effort native .doc extraction via the antiword CLI (if present)."""
    executable = shutil.which("antiword")
    if not executable:
        return ""
    try:
        result = subprocess.run(
            [executable, str(file_path)],
            capture_output=True,
            timeout=30,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return ""
    if result.returncode != 0:
        return ""
    return result.stdout.decode("utf-8", errors="replace")
