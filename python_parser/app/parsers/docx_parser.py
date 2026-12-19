"""DOCX text extraction using python-docx."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

from docx import Document
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph

from app.parsers.base import BaseParser


def _iter_block_items(document: Document) -> Iterator[Paragraph | Table]:
    """Yield paragraphs and tables in true document order.

    ``document.paragraphs`` then ``document.tables`` loses the original
    interleaving (a resume often alternates paragraphs and tables). Iterating
    the body XML directly preserves the exact reading order.
    """
    parent = document.element.body
    for child in parent.iterchildren():
        if child.tag == qn("w:p"):
            yield Paragraph(child, document)
        elif child.tag == qn("w:tbl"):
            yield Table(child, document)


class DOCXParser(BaseParser):
    """Extract text from paragraphs *and* tables, in document order."""

    def extract(self, file_path: Path) -> str:
        document = Document(str(file_path))
        parts: list[str] = []

        for block in _iter_block_items(document):
            if isinstance(block, Paragraph):
                if block.text:
                    parts.append(block.text)
            else:
                for row in block.rows:
                    cells = [cell.text.strip() for cell in row.cells]
                    parts.append("\t".join(cells))

        return "\n".join(parts)
