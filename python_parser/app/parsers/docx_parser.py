"""DOCX text extraction using python-docx."""

from __future__ import annotations

import re
from collections.abc import Iterator
from pathlib import Path

from docx import Document
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph

from app.parsers.base import BaseParser

_W_HYPERLINK = qn("w:hyperlink")
_R_ID = qn("r:id")
_W_T = qn("w:t")
_W_INSTR = qn("w:instrText")
_HYPERLINK_INSTR_RE = re.compile(r'HYPERLINK\s+"([^"]+)"', re.IGNORECASE)


def _is_safe_http_url(url: str) -> bool:
    return bool(re.match(r"^https?://\S+$", (url or "").strip(), re.IGNORECASE))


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


def _extract_links_from_paragraph(
    paragraph: Paragraph,
    part: object,
    prev_text: str,
    seen: set[tuple[str, str]],
    out: list[dict],
) -> None:
    """Extract external ``http(s)`` hyperlinks from a single DOCX paragraph."""
    rels = getattr(part, "rels", {}) or {}
    p_text = re.sub(r"\s+", " ", (paragraph.text or "")).strip()
    context = f"{prev_text} | {p_text}"[:260].strip(" |") if prev_text else p_text[:260]

    # Standard <w:hyperlink r:id="..."> elements
    for hl in paragraph._element.iter(_W_HYPERLINK):
        r_id = hl.get(_R_ID)
        if not r_id or r_id not in rels:
            continue
        rel = rels[r_id]
        if not getattr(rel, "is_external", False):
            continue
        url = str(getattr(rel, "target_ref", "") or "").strip()
        if not _is_safe_http_url(url):
            continue
        label = "".join((t.text or "") for t in hl.iter(_W_T)).strip() or url
        label = re.sub(r"\s+", " ", label)[:120]
        key = (url, label.lower())
        if key in seen:
            continue
        seen.add(key)
        out.append({"label": label, "url": url, "page": 1, "context": context or None})

    # Fallback: legacy Word HYPERLINK field instructions (instrText)
    for instr in paragraph._element.iter(_W_INSTR):
        match = _HYPERLINK_INSTR_RE.search(instr.text or "")
        if not match:
            continue
        url = match.group(1).strip()
        if not _is_safe_http_url(url):
            continue
        label = p_text[:120] if p_text and len(p_text) <= 80 else url
        key = (url, label.lower())
        if key in seen:
            continue
        seen.add(key)
        out.append({"label": label, "url": url, "page": 1, "context": context or None})


class DOCXParser(BaseParser):
    """Extract text from paragraphs *and* tables, in document order."""

    def extract_links(self, file_path: Path) -> list[dict]:
        """Extract external ``http(s)`` hyperlinks from headers, body, tables, and footers."""
        try:
            document = Document(str(file_path))
        except Exception:
            return []

        results: list[dict] = []
        seen: set[tuple[str, str]] = set()

        def _walk_container(container: object, part: object) -> None:
            prev_text = ""
            for p in getattr(container, "paragraphs", []) or []:
                _extract_links_from_paragraph(p, part, prev_text, seen, results)
                t = re.sub(r"\s+", " ", (p.text or "")).strip()
                if t:
                    prev_text = t
            for table in getattr(container, "tables", []) or []:
                for row in table.rows:
                    for cell in row.cells:
                        _walk_container(cell, part)

        # Headers & footers (common location for LinkedIn/GitHub/Portfolio)
        for section in document.sections:
            for hf in (
                section.header,
                section.first_page_header,
                section.footer,
                section.first_page_footer,
            ):
                if hf is not None:
                    _walk_container(hf, hf.part)

        # Body blocks in true reading order
        prev_text = ""
        for block in _iter_block_items(document):
            if isinstance(block, Paragraph):
                _extract_links_from_paragraph(block, document.part, prev_text, seen, results)
                t = re.sub(r"\s+", " ", (block.text or "")).strip()
                if t:
                    prev_text = t
            else:
                for row in block.rows:
                    for cell in row.cells:
                        _walk_container(cell, document.part)

        return results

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
