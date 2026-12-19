"""Parser interface implemented by every file-format adapter."""

from __future__ import annotations

from abc import ABC, abstractmethod
from pathlib import Path


class BaseParser(ABC):
    """Extracts raw text from a single uploaded file.

    Implementations must return the text *exactly as found* — no trimming,
    normalization, reordering or summarization.
    """

    @abstractmethod
    def extract(self, file_path: Path) -> str:
        """Return every piece of text found in ``file_path``, verbatim."""
