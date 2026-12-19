"""Plain-text extraction with automatic encoding detection.

Supports UTF-8 (with or without BOM), UTF-16/32 (via BOM), and falls back to
``charset_normalizer`` and finally latin-1 so no text is ever dropped.
"""

from __future__ import annotations

import codecs
from pathlib import Path

import charset_normalizer

from app.parsers.base import BaseParser


class TXTParser(BaseParser):
    """Read a ``.txt`` file, detecting its encoding automatically."""

    def extract(self, file_path: Path) -> str:
        return _decode(file_path.read_bytes())


def _decode(raw: bytes) -> str:
    # BOM detection (UTF-32 before UTF-16: its BOM starts with the UTF-16 LE
    # BOM plus two NUL bytes).
    if raw.startswith(codecs.BOM_UTF32_LE) or raw.startswith(codecs.BOM_UTF32_BE):
        return raw.decode("utf-32")
    if raw.startswith(codecs.BOM_UTF16_LE) or raw.startswith(codecs.BOM_UTF16_BE):
        return raw.decode("utf-16")
    if raw.startswith(codecs.BOM_UTF8):
        return raw.decode("utf-8-sig")

    # BOM-less UTF-16 heuristic: text with a high NUL ratio is 16-bit encoded.
    # This must run before the UTF-8 attempt: NUL is a valid UTF-8 byte, so a
    # UTF-16 file would otherwise "decode" into a string full of \x00 chars and
    # never reach this branch.
    if len(raw) >= 2 and raw.count(b"\x00") / len(raw) > 0.15:
        # Byte order inferred from the first character's byte pair.
        endian = "be" if raw[0] == 0 else "le"
        try:
            return raw.decode(f"utf-16-{endian}")
        except UnicodeDecodeError:
            pass

    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        pass

    # Best-effort statistical detection (utf-16 without BOM, windows-1252, ...).
    best = charset_normalizer.from_bytes(raw).best()
    if best is not None:
        return str(best)

    # Latin-1 never fails; it maps every byte 1:1, losing nothing.
    return raw.decode("latin-1")
