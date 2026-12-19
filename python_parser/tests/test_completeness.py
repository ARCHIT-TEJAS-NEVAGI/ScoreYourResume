"""Completeness tests: scanned-PDF OCR fallback and structured-field output.

These guard the "nothing left out" guarantee: image-only PDFs still yield text
via the OCR fallback, text-layer PDFs never pay an OCR cost, and every response
carries both the complete raw text and a structured view of it.
"""

from __future__ import annotations

import pytest

from app.config import Settings
from app.parsers import pdf_parser
from tests.conftest import make_pdf, make_resume_pdf, make_scanned_pdf, upload


def _ocr_available() -> bool:
    """True when the OCR engine can actually be imported on this runner."""
    try:
        import rapidocr  # noqa: F401

        return True
    except Exception:
        return False


# --- Scanned / image-only PDFs -------------------------------------------------


@pytest.mark.skipif(not _ocr_available(), reason="OCR engine unavailable")
def test_pdf_scanned_ocr_fallback(client) -> None:
    """An image-only (scanned) PDF must still yield text via OCR."""
    response = upload(client, "scanned.pdf", make_scanned_pdf(), "application/pdf")

    assert response.status_code == 200
    body = response.json()
    assert body["success"] is True
    assert body["text"].strip() != ""
    assert "hello" in body["text"].lower()


def test_pdf_scanned_empty_when_ocr_disabled(monkeypatch, client) -> None:
    """With OCR disabled, a scanned PDF yields no text and no OCR is attempted."""
    monkeypatch.setattr(
        pdf_parser, "get_settings", lambda: Settings(ocr_enabled=False, pdf_ocr_fallback=True)
    )
    response = upload(client, "scanned.pdf", make_scanned_pdf(), "application/pdf")

    assert response.status_code == 200
    assert response.json()["text"] == ""


def test_pdf_text_only_does_not_ocr(monkeypatch, client) -> None:
    """A normal text-layer PDF never triggers the OCR fallback."""
    import app.parsers.pdf_parser as pdf_parser_module

    def _boom(*_args, **_kwargs):
        raise AssertionError("OCR must not run for a text-layer PDF")

    monkeypatch.setattr(pdf_parser_module, "ocr_text_from_image", _boom)
    response = upload(client, "resume.pdf", make_pdf(), "application/pdf")

    assert response.status_code == 200
    assert "Resume PDF Sample" in response.json()["text"]


# --- Structured output ----------------------------------------------------------


def test_structured_fields_from_txt(client) -> None:
    """A plain-text resume returns a structured view alongside the full text."""
    resume = (
        "John Doe\n"
        "Senior Software Engineer\n"
        "Mumbai, India\n"
        "john.doe@example.com\n"
        "+91 98765 43210\n"
        "\n"
        "SUMMARY\n"
        "Backend engineer with 5 years of experience in Python and FastAPI.\n"
        "\n"
        "TECHNICAL SKILLS\n"
        "Python, FastAPI, PostgreSQL, Docker, Kubernetes, AWS\n"
        "\n"
        "WORK EXPERIENCE\n"
        "Senior Software Engineer | Acme Corp | 2020 - 2024\n"
        "Built REST APIs and led a team of four.\n"
        "\n"
        "EDUCATION\n"
        "B.Tech Computer Science, University of Mumbai, 2016 - 2020\n"
    )
    response = upload(client, "resume.txt", resume.encode(), "text/plain")

    assert response.status_code == 200
    body = response.json()
    assert body["text"] == resume  # raw text still complete and verbatim

    data = body["data"]
    assert data["extracted"] is True
    assert data["raw_text"] == resume  # nothing dropped from either form
    assert data["contact"]["email"] == "john.doe@example.com"
    assert data["contact"]["phone"] == "+91 98765 43210"
    assert data["contact"]["location"] == "Mumbai, India"
    assert "Python" in data["skills"]
    assert "FastAPI" in data["skills"]
    assert data["education"][0]["degree"].startswith("B.Tech")
    assert data["education"][0]["institution"] == "University of Mumbai"
    assert data["experience"][0]["title"] == "Senior Software Engineer"
    assert data["experience"][0]["company"] == "Acme Corp"
    assert data["experience"][0]["dates"] == "2020 - 2024"


def test_structured_fields_from_pdf(client) -> None:
    """A text-layer PDF produces the same structured view."""
    response = upload(client, "resume.pdf", make_resume_pdf(), "application/pdf")

    assert response.status_code == 200
    body = response.json()
    data = body["data"]
    assert data["contact"]["name"] == "Alice Smith"
    assert data["contact"]["email"] == "alice@example.com"
    assert data["contact"]["location"] == "New York, NY"
    assert "PyTorch" in data["skills"]
    assert data["experience"][0]["title"] == "Senior Data Scientist"
    assert data["experience"][0]["company"] == "Example Corp"
    assert data["raw_text"] == body["text"]
