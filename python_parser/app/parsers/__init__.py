"""Parser adapters and the extension -> parser registry.

The registry maps file extensions to parser classes. Validation guarantees that
only known extensions reach :func:`get_parser`.
"""

from __future__ import annotations

from app.core.exceptions import UnsupportedFileError
from app.parsers.base import BaseParser
from app.parsers.doc_parser import DOCParser
from app.parsers.docx_parser import DOCXParser
from app.parsers.image_parser import ImageParser
from app.parsers.pdf_parser import PDFParser
from app.parsers.txt_parser import TXTParser

__all__ = [
    "BaseParser",
    "PDFParser",
    "DOCXParser",
    "DOCParser",
    "TXTParser",
    "ImageParser",
    "get_parser",
]

_REGISTRY: dict[str, type[BaseParser]] = {
    ".pdf": PDFParser,
    ".docx": DOCXParser,
    ".doc": DOCParser,
    ".txt": TXTParser,
    ".png": ImageParser,
    ".jpg": ImageParser,
    ".jpeg": ImageParser,
    ".jfif": ImageParser,  # JPEG variant — identical content, different extension
}


def get_parser(extension: str) -> BaseParser:
    """Return a parser instance for ``extension`` (dot-prefixed, lowercase)."""
    try:
        parser_class = _REGISTRY[extension]
    except KeyError as exc:
        raise UnsupportedFileError(f"Unsupported file type '{extension}'") from exc
    return parser_class()
