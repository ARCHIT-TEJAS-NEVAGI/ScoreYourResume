"""PDF text extraction using pdfplumber, with a PyMuPDF + OCR fallback.

The primary path reads the embedded text layer page by page with
``pdfplumber``. Pages that yield little or no text — typical of scanned or
image-only PDFs — are rendered to an image with PyMuPDF and run through the
shared OCR engine, so no page's content is silently dropped.
"""

from __future__ import annotations

import re
from pathlib import Path

from PIL import Image

from app.config import get_settings
from app.core.exceptions import ParseFailedError, PasswordProtectedError
from app.parsers.base import BaseParser
from app.parsers.ocr import ocr_text_from_image

#: Encrypted PDFs carry an ``/Encrypt`` reference in their trailer dictionary.
_ENCRYPT_MARKER = re.compile(rb"/\s*[Ee]ncrypt\b")
#: Substrings in exception type names / messages that indicate encryption.
_ENCRYPTION_HINTS = ("encrypt", "password", "pwd")

#: Pages whose extracted text is shorter than this are treated as
#: image-only/scanned and rendered for OCR.
_PDF_OCR_MIN_CHARS = 10
#: Render zoom for the OCR fallback (~216 DPI) — high enough for small fonts.
_OCR_RENDER_ZOOM = 3.0
#: Private-use Wingdings/Symbol bullet glyphs emitted by Word/Canva PDF exports.
_PUA_BULLET_RE = re.compile(r"[\uf0b7\uf0a7\uf0d8\uf076\uf0fc\uf02d\uf0e0]")
#: Generic anchor labels that need surrounding line text for matching.
_GENERIC_LINK_LABEL_RE = re.compile(
    r"^(?:project\s+link|live\s+demo|demo|github|repo|repository|source(?:\s+code)?|"
    r"presentation(?:\s+link)?|certification\s+link|verify(?:\s+credential)?|"
    r"certificate|credential|link|view|open|here|click\s+here|website|portfolio|slides)$",
    re.IGNORECASE,
)


def _normalize_pdf_bullets(text: str) -> str:
    """Replace private-use Wingdings bullet glyphs with newline-separated ``• ``."""
    return _PUA_BULLET_RE.sub("\n• ", text)


def _clean_link_label(text: str) -> str:
    """Strip PUA icon glyphs, replacement chars, and extra whitespace from link labels."""
    cleaned = re.sub(r"[\ue000-\uf8ff\ufffd]", " ", text or "")
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" |·•–—-")
    return cleaned


def _is_safe_http_url(url: str) -> bool:
    return bool(re.match(r"^https?://\S+$", (url or "").strip(), re.IGNORECASE))


class PDFParser(BaseParser):
    """Extract text from every page of a PDF, in reading (page) order."""

    def extract_links(self, file_path: Path) -> list[dict]:
        """Extract embedded ``http(s)`` hyperlinks from PDF ``/Link`` annotations."""
        if _ENCRYPT_MARKER.search(file_path.read_bytes()):
            return []
        pdf = _open_pymupdf(file_path)
        if pdf is None:
            return []

        results: list[dict] = []
        seen: set[tuple[str, str, int]] = set()
        try:
            for page_index in range(len(pdf)):
                page = pdf[page_index]
                words = page.get_text("words") or []
                # Group words into visual rows for clean context lookup
                rows = _group_words_into_rows(words)
                for link in page.get_links() or []:
                    uri = str(link.get("uri") or "").strip()
                    if not _is_safe_http_url(uri):
                        continue
                    rect = link.get("from")
                    label = ""
                    context = ""
                    if rect is not None:
                        rx0, ry0, rx1, ry1 = (
                            float(rect.x0),
                            float(rect.y0),
                            float(rect.x1),
                            float(rect.y1),
                        )
                        hit_words = []
                        for w in words:
                            wx0, wy0, wx1, wy1 = float(w[0]), float(w[1]), float(w[2]), float(w[3])
                            cx = (wx0 + wx1) / 2.0
                            cy = (wy0 + wy1) / 2.0
                            # Match words whose center sits inside the link rect (prevents
                            # bleeding into neighboring lines above/below).
                            if (rx0 - 2.0) <= cx <= (rx1 + 2.0) and (ry0 - 1.5) <= cy <= (ry1 + 1.5):
                                hit_words.append(w)
                        hit_words.sort(key=lambda w: (round(float(w[1]), 1), float(w[0])))
                        label = _clean_link_label(" ".join(str(w[4]) for w in hit_words))

                        # Find the visual row(s) overlapping the link's vertical center
                        link_cy = (ry0 + ry1) / 2.0
                        best_row_idx = None
                        best_dist = 1e9
                        for r_idx, row in enumerate(rows):
                            row_cy = sum((float(pw[1]) + float(pw[3])) / 2.0 for pw in row) / len(row)
                            dist = abs(link_cy - row_cy)
                            if dist < best_dist:
                                best_dist = dist
                                best_row_idx = r_idx
                        if best_row_idx is not None:
                            row_text = _clean_link_label(
                                " ".join(str(w[4]) for w in sorted(rows[best_row_idx], key=lambda w: float(w[0])))
                            )
                            # For generic labels (e.g. "Certification Link", "Project Link", "Live Demo")
                            # also include the immediately preceding non-empty row as context so
                            # downstream matching can attach the URL to the exact project/cert.
                            ctx_parts = [row_text] if row_text else []
                            if _GENERIC_LINK_LABEL_RE.match(label) or len(row_text) <= len(label) + 25:
                                if best_row_idx > 0:
                                    prev_text = _clean_link_label(
                                        " ".join(
                                            str(w[4]) for w in sorted(rows[best_row_idx - 1], key=lambda w: float(w[0]))
                                        )
                                    )
                                    if prev_text:
                                        ctx_parts.insert(0, prev_text)
                            context = " | ".join(ctx_parts)[:260]

                    if not label:
                        label = uri
                    dedupe_key = (uri, label.lower(), page_index + 1)
                    if dedupe_key in seen:
                        continue
                    seen.add(dedupe_key)
                    results.append(
                        {
                            "label": label[:120],
                            "url": uri,
                            "page": page_index + 1,
                            "context": context or None,
                        }
                    )
        except Exception:
            return results
        finally:
            try:
                pdf.close()
            except Exception:
                pass
        return results

    def extract(self, file_path: Path) -> str:
        # Fast reject: an /Encrypt entry means the PDF is encrypted.
        if _ENCRYPT_MARKER.search(file_path.read_bytes()):
            raise PasswordProtectedError()

        pdfplumber_pages = _pdfplumber_pages(file_path)
        pdf = _open_pymupdf(file_path)

        page_count = (
            len(pdf)
            if pdf is not None
            else (len(pdfplumber_pages) if pdfplumber_pages is not None else 0)
        )
        # A PDF with no readable pages (corrupt header, empty stream) must fail
        # rather than silently return empty text.
        if page_count == 0:
            raise ParseFailedError("Failed to extract text from PDF")

        settings = get_settings()
        pages: list[str] = []
        for index in range(page_count):
            base = ""
            if pdf is not None:
                # Try universal column-aware layout extraction first when a page
                # has a genuine center/sidebar vertical partition (e.g. 2-column resumes).
                col_text = _extract_multicolumn_page(pdf, index)
                if col_text is not None:
                    base = col_text

            if not base.strip() and pdfplumber_pages is not None and index < len(pdfplumber_pages):
                base = pdfplumber_pages[index] or ""
            if not base.strip() and pdf is not None:
                base = pdf[index].get_text() or ""

            text = base
            if (
                len(base.strip()) < _PDF_OCR_MIN_CHARS
                and settings.ocr_enabled
                and settings.pdf_ocr_fallback
                and pdf is not None
            ):
                text = _ocr_page(pdf, index) or base

            if text.strip():
                pages.append(_normalize_pdf_bullets(text).strip())

        return "\n\n".join(pages)


def _pdfplumber_pages(file_path: Path) -> list[str] | None:
    """Return per-page text via pdfplumber, or ``None`` if it fails."""
    import pdfplumber

    try:
        with pdfplumber.open(str(file_path)) as pdf:
            return [page.extract_text() or "" for page in pdf.pages]
    except Exception as exc:
        # pdfplumber wraps pdfminer errors in PdfminerException with the
        # real error on __context__/__cause__; a password failure there
        # must surface as a specific "password-protected" response.
        if _is_encryption_error(exc):
            raise PasswordProtectedError() from exc
        return None


def _group_words_into_rows(words: list[tuple]) -> list[list[tuple]]:
    """Group PyMuPDF word tuples into visual horizontal rows."""
    words_sorted = sorted(words, key=lambda w: (round(float(w[1]), 1), float(w[0])))
    rows: list[list[tuple]] = []
    for w in words_sorted:
        if not str(w[4]).strip():
            continue
        wy = (float(w[1]) + float(w[3])) / 2.0
        if rows:
            prev_y = sum((float(pw[1]) + float(pw[3])) / 2.0 for pw in rows[-1]) / len(rows[-1])
            if abs(wy - prev_y) <= 4.5:
                rows[-1].append(w)
                continue
        rows.append([w])
    return rows


def _extract_multicolumn_page(pdf: object, index: int) -> str | None:
    """Detect and extract genuine 2-column / center-partitioned PDF pages.

    Works universally for:
    - Full-page 2-column resumes (sidebar + main or 50/50 split)
    - Mixed layouts (full-width header, 2-column middle band, full-width lower band)

    Returns ``None`` when the page is single-column so callers keep the default
    ``pdfplumber`` extraction unchanged.
    """
    try:
        page = pdf[index]
        page_w = float(page.rect.width or 0)
        if page_w <= 0:
            return None
        words = page.get_text("words") or []  # (x0, y0, x1, y1, text, block, line, word)
    except Exception:
        return None

    if len(words) < 12:
        return None

    rows = _group_words_into_rows(words)

    if len(rows) < 4:
        return None

    def _find_gutter_in_rows(row_slice: list[list[tuple]]) -> float | None:
        """Find a clear vertical whitespace gutter across a group of rows."""
        if len(row_slice) < 3:
            return None
        best_x: float | None = None
        best_score = -1.0
        lo = int(page_w * 0.24)
        hi = int(page_w * 0.72)
        step = max(4, int(page_w * 0.01))

        for x in range(lo, hi, step):
            straddling = 0
            left_rows = 0
            right_rows = 0
            min_gap = page_w
            for row in row_slice:
                has_left = False
                has_right = False
                max_l = -1.0
                min_r = page_w + 1.0
                for w in row:
                    wx0, wx1 = float(w[0]), float(w[2])
                    if wx0 < x < wx1:
                        straddling += 1
                    elif wx1 <= x:
                        has_left = True
                        if wx1 > max_l:
                            max_l = wx1
                    elif wx0 >= x:
                        has_right = True
                        if wx0 < min_r:
                            min_r = wx0
                if has_left:
                    left_rows += 1
                if has_right:
                    right_rows += 1
                if has_left and has_right:
                    min_gap = min(min_gap, min_r - max_l)

            if straddling == 0 and left_rows >= 3 and right_rows >= 3 and min_gap >= 12.0:
                score = min_gap + (min(left_rows, right_rows) * 2.0)
                if score > best_score:
                    best_score = score
                    best_x = float(x)
        return best_x

    def _row_has_wide_gap(row: list[tuple], split_x: float) -> bool:
        """True if row respects the vertical column gutter at ``split_x``."""
        has_left = False
        has_right = False
        max_l = -1.0
        min_r = page_w + 1.0
        for w in row:
            wx0, wx1 = float(w[0]), float(w[2])
            if wx0 < split_x < wx1:
                return False
            if wx1 <= split_x:
                has_left = True
                max_l = max(max_l, wx1)
            else:
                has_right = True
                min_r = min(min_r, wx0)
        if has_left and has_right:
            return (min_r - max_l) >= 12.0
        return True

    def _format_row(row: list[tuple]) -> str:
        return " ".join(str(w[4]).strip() for w in sorted(row, key=lambda w: w[0]) if str(w[4]).strip())

    # First check whether the whole page (minus short top/bottom spanning rows) splits cleanly
    gutter = _find_gutter_in_rows(rows)
    if gutter is not None:
        left_lines = []
        right_lines = []
        for row in rows:
            lw = [w for w in row if float(w[2]) <= gutter]
            rw = [w for w in row if float(w[0]) >= gutter]
            if lw:
                left_lines.append(_format_row(lw))
            if rw:
                right_lines.append(_format_row(rw))
        return "\n".join(left_lines) + "\n\n" + "\n".join(right_lines)

    # Otherwise scan for mixed vertical bands (e.g. full-width header + 2-column middle + full-width footer)
    # Identify rows that naturally contain a wide horizontal gap (>= 18pt) between two word clusters
    def _row_gap_midpoint(row: list[tuple]) -> float | None:
        if len(row) < 2:
            return None
        ordered = sorted(row, key=lambda w: float(w[0]))
        best_gap = 0.0
        mid = None
        for i in range(len(ordered) - 1):
            gap = float(ordered[i + 1][0]) - float(ordered[i][2])
            cand_mid = (float(ordered[i][2]) + float(ordered[i + 1][0])) / 2.0
            if page_w * 0.24 <= cand_mid <= page_w * 0.72 and gap > best_gap:
                best_gap = gap
                mid = cand_mid
        return mid if best_gap >= 18.0 else None

    segments: list[tuple[bool, list[list[tuple]]]] = []
    cur_two: bool | None = None
    cur_rows: list[list[tuple]] = []
    for row in rows:
        is_two = _row_gap_midpoint(row) is not None
        if cur_two is None or is_two == cur_two:
            cur_two = is_two
            cur_rows.append(row)
        else:
            segments.append((cur_two, cur_rows))
            cur_two = is_two
            cur_rows = [row]
    if cur_rows and cur_two is not None:
        segments.append((cur_two, cur_rows))

    found_multicolumn = False
    out_parts: list[str] = []
    for is_two, seg_rows in segments:
        seg_gutter = _find_gutter_in_rows(seg_rows) if is_two and len(seg_rows) >= 3 else None
        if seg_gutter is not None and all(_row_has_wide_gap(r, seg_gutter) for r in seg_rows):
            found_multicolumn = True
            left_lines = []
            right_lines = []
            for row in seg_rows:
                lw = [w for w in row if float(w[2]) <= seg_gutter]
                rw = [w for w in row if float(w[0]) >= seg_gutter]
                if lw:
                    left_lines.append(_format_row(lw))
                if rw:
                    right_lines.append(_format_row(rw))
            out_parts.append("\n".join(left_lines) + "\n\n" + "\n".join(right_lines))
        else:
            out_parts.append("\n".join(_format_row(r) for r in seg_rows))

    if not found_multicolumn:
        return None
    return "\n\n".join(part for part in out_parts if part.strip())


def _open_pymupdf(file_path: Path) -> object | None:
    """Open the PDF with PyMuPDF, returning ``None`` if unavailable/failed.

    PyMuPDF renders pages for the OCR fallback and provides a tolerant text
    layer when pdfplumber cannot open the file.
    """
    try:
        import pymupdf

        return pymupdf.open(str(file_path))
    except Exception:
        return None


def _ocr_page(pdf: object, index: int) -> str:
    """Render page ``index`` at high DPI and OCR the resulting image.

    Returns empty text on OCR failure so a bad page never fails the whole file.
    """
    try:
        import pymupdf

        page = pdf[index]
        pix = page.get_pixmap(
            matrix=pymupdf.Matrix(_OCR_RENDER_ZOOM, _OCR_RENDER_ZOOM),
            colorspace=pymupdf.csRGB,
        )
        image = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
        return ocr_text_from_image(image).strip()
    except Exception:
        return ""


def _is_encryption_error(exc: Exception) -> bool:
    """Walk an exception chain looking for encryption/password indicators."""
    seen: set[int] = set()
    current: BaseException | None = exc
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        name = type(current).__name__.lower()
        message = str(current).lower()
        if any(hint in name or hint in message for hint in _ENCRYPTION_HINTS):
            return True
        current = current.__cause__ or current.__context__
    return False
