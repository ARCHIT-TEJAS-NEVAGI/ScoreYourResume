"""HTML rendering.

Builds the template context from a validated resume and delegates the actual
markup to the template manager. This layer owns all presentation decisions:

- which fields belong in the contact line;
- how date ranges are displayed (using only explicitly provided values);
- how multi-line descriptions are split into bullets/paragraphs;
- hiding sections that have no content.

Resume wording is never altered and no values are inferred.
"""
from datetime import date
import re
from typing import Any, Callable, Optional

from app.schemas.models import CoverLetterRequest, GenerateRequest, Resume
from app.services.template_manager import template_manager
from app.utils.validators import validate_resume_content, validate_template_name


def render_html(request: GenerateRequest) -> str:
    """Render a verified resume into a complete standalone HTML document."""
    validate_resume_content(request.resume)
    template_name = validate_template_name(request.template)
    context = build_context(request.resume)
    return template_manager.render(template_name, context, density=request.density)


def render_cover_letter_html(request: CoverLetterRequest) -> str:
    """Render a tailored cover letter into a standalone HTML document."""
    contact_parts = [
        part
        for part in (
            _clean(request.sender_email),
            _clean(request.sender_phone),
            _clean(request.sender_location),
        )
        if part
    ]
    paragraphs = [p.strip() for p in request.paragraphs if p and p.strip()]
    if not paragraphs:
        raise ValueError("Cover letter must include at least one non-empty paragraph.")
    context = {
        "sender_name": request.sender_name,
        "contact_line": " | ".join(contact_parts),
        "date_str": _clean(request.date_str) or date.today().strftime("%B %d, %Y"),
        "company_name": request.company_name,
        "job_title": request.job_title,
        "recipient_name": _clean(request.recipient_name) or "Hiring Manager",
        "paragraphs": paragraphs,
        "closing": _clean(request.closing) or "Sincerely,",
    }
    return template_manager.render_named_template("cover_letter.html", context)


# --------------------------------------------------------------------------
# Context building
# --------------------------------------------------------------------------

def build_context(resume: Resume) -> dict[str, Any]:
    """Produce the normalized template context (empty sections -> None)."""
    return {
        "contact": _build_contact(resume.contact),
        "summary": _paragraphs(resume.summary),
        "skills": _clean_list(resume.skills) or None,
        "experience": _render_entries(resume.experience, _experience_entry),
        "projects": _render_entries(resume.projects, _project_entry),
        "education": _render_entries(resume.education, _education_entry),
        "certifications": _render_detail_items(
            resume.certifications, _certification_item
        ),
        "languages": _render_languages(resume.languages) or None,
        "awards": _render_detail_items(resume.awards, _award_item),
        "volunteer": _render_entries(resume.volunteer, _volunteer_entry),
        "publications": _render_detail_items(
            resume.publications, _publication_item
        ),
        "additional_sections": _render_additional_sections(
            resume.additional_sections
        )
        or None,
    }


# --------------------------------------------------------------------------
# Low-level helpers
# --------------------------------------------------------------------------

def _clean(value: Any) -> Optional[str]:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def _clean_list(values) -> list[str]:
    return [item for item in (_clean(v) for v in (values or [])) if item]


def _split_lines(text: Optional[str]) -> list[str]:
    return [line for line in (text or "").splitlines() if line.strip()]


def _paragraphs(text: Optional[str]) -> Optional[list[str]]:
    cleaned = _clean(text)
    if not cleaned:
        return None
    return [
        paragraph.strip()
        for paragraph in re.split(r"\n\s*\n", cleaned)
        if paragraph.strip()
    ] or None


def _non_empty(value: Any) -> bool:
    if value is None:
        return False
    if isinstance(value, (list, tuple, dict)):
        return bool(value)
    return bool(str(value).strip())


def _has_value(mapping: dict) -> bool:
    return any(_non_empty(v) for v in mapping.values())


def _join_meta(*parts: Optional[str]) -> Optional[str]:
    joined = [part for part in (_clean(p) for p in parts) if part]
    return " — ".join(joined) if joined else None


def _dates(start, end, current: bool) -> Optional[str]:
    """Display a date range using only explicitly provided values.

    ``current=True`` is rendered as ``Present``; no end date is ever invented.
    """
    start_c = _clean(start)
    end_c = _clean(end)
    if not start_c and not end_c and not current:
        return None
    left = start_c or ""
    right = end_c or ("Present" if current else "")
    if left and right:
        return f"{left} – {right}"
    return left or right or None


def _entry_body(entry) -> tuple[list[str], Optional[list[str]]]:
    """Normalize description/bullets into ``(bullets, paragraphs)``.

    Explicit bullets win; a bare description is split into bullet lines.
    """
    bullets = _clean_list(getattr(entry, "bullets", None))
    description = _clean(getattr(entry, "description", None))
    paragraphs = None
    if not bullets and description:
        bullets = _split_lines(description)
    elif bullets and description:
        paragraphs = _split_lines(description) or None
    return bullets, paragraphs


# --------------------------------------------------------------------------
# Section normalizers
# --------------------------------------------------------------------------

_CERT_URL_RE = re.compile(
    r"(?:credly\.com|coursera\.org/(?:verify|account/accomplishments)|"
    r"udemy\.com/certificate|codebasics\.io/certificate|nptel\.ac\.in|"
    r"badgr\.com|accredible\.com)",
    re.IGNORECASE,
)


def _safe_http_url(value: Any) -> Optional[str]:
    text = _clean(value)
    if not text:
        return None
    if not re.match(r"^[a-z][a-z0-9+.-]*:", text, re.IGNORECASE):
        if re.match(r"^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:/|$)", text, re.IGNORECASE):
            text = f"https://{text}"
    if re.match(r"^https?://\S+$", text, re.IGNORECASE):
        return text
    return None


def _short_link_label(url: str, fallback: Optional[str] = None, default_label: str = "Website") -> str:
    raw = _clean(fallback) or ""
    low_url = url.lower()
    low_lbl = raw.lower()
    if "linkedin.com" in low_url:
        return "LinkedIn"
    if _CERT_URL_RE.search(low_url) or "verify credential" in low_lbl or "certification link" in low_lbl:
        return "Verify Credential" if "verify" in low_lbl else "Certificate"
    if "github.com" in low_url:
        if raw and len(raw) <= 24 and not low_lbl.startswith("http") and "github.com" not in low_lbl:
            return raw
        return "GitHub"
    if "presentation" in low_lbl or "powerbi.com/view" in low_url:
        return "Presentation Link"
    if "live demo" in low_lbl or "demo" in low_lbl:
        return "Live Demo"
    if "project link" in low_lbl:
        return "Project Link"
    if "portfolio" in low_lbl or "portfolio" in low_url:
        return "Portfolio"
    if raw and not low_lbl.startswith("http") and len(raw) <= 28 and "/" not in raw:
        return raw
    return default_label


def _build_contact(contact) -> dict:
    # Keep ``lines`` in the exact original contract order for backward compat.
    lines: list[str] = []
    for value in (
        contact.email,
        contact.phone,
        contact.location,
        contact.website,
        contact.linkedin,
        contact.github,
    ):
        cleaned = _clean(value)
        if cleaned:
            lines.append(cleaned)
    for link in contact.links or []:
        url = _clean(link.url)
        if url:
            lines.append(_clean(link.label) or url)

    # Build clickable short-label entries (Option A) for HTML/PDF rendering.
    items: list[dict[str, Optional[str]]] = []
    seen_urls: set[str] = set()

    email = _clean(contact.email)
    if email:
        items.append({"text": email, "url": f"mailto:{email}" if "@" in email else None})

    for plain in (contact.phone, contact.location):
        cleaned = _clean(plain)
        if cleaned:
            items.append({"text": cleaned, "url": None})

    for label, raw_url in (
        ("LinkedIn", contact.linkedin),
        ("GitHub", contact.github),
        ("Portfolio", contact.website),
    ):
        cleaned = _clean(raw_url)
        safe = _safe_http_url(cleaned)
        if safe and safe not in seen_urls:
            seen_urls.add(safe)
            display = _short_link_label(safe, label, label)
            items.append({"text": display, "url": safe})
        elif cleaned and not safe:
            items.append({"text": cleaned, "url": None})

    for link in contact.links or []:
        safe = _safe_http_url(link.url)
        if not safe or safe in seen_urls:
            continue
        seen_urls.add(safe)
        display = _short_link_label(safe, link.label, "Link")
        items.append({"text": display, "url": safe})

    return {
        "name": _clean(contact.name) or "",
        "title": _clean(contact.title),
        "lines": lines,
        "contact_entries": items,
    }


def _render_entries(raw_items, mapper: Callable) -> Optional[list[dict]]:
    entries = [entry for raw in (raw_items or []) if (entry := mapper(raw))]
    return entries or None


def _entry_shape(title, meta, dates, tech, bullets, paragraphs, links=None) -> Optional[dict]:
    entry = {
        "title": title,
        "meta": meta,
        "dates": dates,
        "tech": tech,
        "bullets": bullets,
        "paragraphs": paragraphs,
    }
    if links:
        entry["links"] = links
    return entry if _has_value(entry) else None


def _experience_entry(raw) -> Optional[dict]:
    bullets, paragraphs = _entry_body(raw)
    return _entry_shape(
        title=_clean(raw.title),
        meta=_join_meta(raw.company, raw.location),
        dates=_dates(raw.start, raw.end, raw.current),
        tech=None,
        bullets=bullets,
        paragraphs=paragraphs,
    )


def _project_entry(raw) -> Optional[dict]:
    bullets, paragraphs = _entry_body(raw)
    tech = ", ".join(_clean_list(raw.technologies)) or None
    links: list[dict[str, str]] = []
    seen_urls: set[str] = set()
    for lk in getattr(raw, "links", None) or []:
        safe = _safe_http_url(getattr(lk, "url", None))
        if not safe or safe in seen_urls:
            continue
        seen_urls.add(safe)
        links.append(
            {
                "label": _short_link_label(safe, getattr(lk, "label", None), "Project Link"),
                "url": safe,
            }
        )
    safe_primary = _safe_http_url(raw.url)
    if safe_primary and safe_primary not in seen_urls:
        links.insert(
            0,
            {
                "label": _short_link_label(safe_primary, None, "Project Link"),
                "url": safe_primary,
            },
        )
    return _entry_shape(
        title=_clean(raw.name),
        meta=_clean(raw.role),
        dates=_dates(raw.start, raw.end, raw.current),
        tech=tech,
        bullets=bullets,
        paragraphs=paragraphs,
        links=links or None,
    )


def _education_entry(raw) -> Optional[dict]:
    bullets, paragraphs = _entry_body(raw)
    return _entry_shape(
        title=_clean(raw.institution),
        meta=_join_meta(raw.degree, raw.field, raw.gpa, raw.location),
        dates=_dates(raw.start, raw.end, raw.current),
        tech=None,
        bullets=bullets,
        paragraphs=paragraphs,
    )


def _volunteer_entry(raw) -> Optional[dict]:
    bullets, paragraphs = _entry_body(raw)
    return _entry_shape(
        title=_clean(raw.title),
        meta=_join_meta(raw.organization, raw.location),
        dates=_dates(raw.start, raw.end, raw.current),
        tech=None,
        bullets=bullets,
        paragraphs=paragraphs,
    )


def _render_detail_items(raw_items, mapper: Callable) -> Optional[list[dict]]:
    items = [item for raw in (raw_items or []) if (item := mapper(raw))]
    return items or None


def _detail_shape(title, meta, dates, url, description, url_label=None) -> Optional[dict]:
    safe_url = _safe_http_url(url)
    item = {
        "title": title,
        "meta": meta,
        "dates": dates,
        "url": safe_url,
        "url_label": url_label if safe_url else None,
        "description": description,
    }
    return item if _has_value(item) else None


def _certification_item(raw) -> Optional[dict]:
    safe_url = _safe_http_url(raw.url)
    return _detail_shape(
        title=_clean(raw.name),
        meta=_clean(raw.issuer),
        dates=_clean(raw.date),
        url=safe_url,
        url_label=_short_link_label(safe_url, None, "Certificate") if safe_url else None,
        description=None,
    )


def _award_item(raw) -> Optional[dict]:
    return _detail_shape(
        title=_clean(raw.title),
        meta=_clean(raw.issuer),
        dates=_clean(raw.date),
        url=None,
        description=_clean(raw.description),
    )


def _publication_item(raw) -> Optional[dict]:
    authors = ", ".join(_clean_list(raw.authors)) or None
    meta = "; ".join(part for part in (authors, _clean(raw.venue)) if part) or None
    safe_url = _safe_http_url(raw.url)
    return _detail_shape(
        title=_clean(raw.title),
        meta=meta,
        dates=_clean(raw.date),
        url=safe_url,
        url_label="View Paper" if safe_url else None,
        description=_clean(raw.description),
    )


def _render_languages(raw_items) -> Optional[list[dict]]:
    languages = []
    for raw in raw_items or []:
        name = _clean(raw.name)
        if name:
            languages.append(
                {"name": name, "proficiency": _clean(raw.proficiency)}
            )
    return languages or None


def _render_additional_sections(raw_sections) -> Optional[list[dict]]:
    sections = []
    for raw in raw_sections or []:
        items = _clean_list(raw.items)
        if not items and raw.description:
            items = _split_lines(raw.description)
        if not items:
            continue
        # Key is "bullets" (not "items") so Jinja attribute lookup does not
        # collide with dict.items.
        sections.append({"title": raw.title, "bullets": items})
    return sections or None
