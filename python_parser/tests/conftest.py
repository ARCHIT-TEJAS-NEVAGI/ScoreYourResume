"""Shared fixtures and sample-file builders for the test suite."""

from __future__ import annotations

import io
import sys
from pathlib import Path

import pytest

# Make the `app` package importable regardless of how pytest was launched.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from docx import Document  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402
from reportlab.pdfgen import canvas  # noqa: E402

from app.main import app  # noqa: E402


@pytest.fixture
def client() -> TestClient:
    """A FastAPI test client against the real application."""
    with TestClient(app) as test_client:
        yield test_client


def make_txt() -> bytes:
    """A plain-text resume, UTF-8 encoded."""
    return b"Archi Nevagi\nSenior Software Engineer\nMumbai, India\n"


def make_docx() -> bytes:
    """A .docx built with python-docx containing a paragraph and a table."""
    stream = io.BytesIO()
    document = Document()
    document.add_paragraph("Archi Nevagi")
    document.add_paragraph("Backend Engineer")
    table = document.add_table(rows=1, cols=2)
    table.rows[0].cells[0].text = "Skills"
    table.rows[0].cells[1].text = "Python, FastAPI"
    document.save(stream)
    return stream.getvalue()


def make_pdf() -> bytes:
    """A one-line PDF generated with reportlab."""
    stream = io.BytesIO()
    pdf = canvas.Canvas(stream)
    pdf.drawString(100, 750, "Resume PDF Sample")
    pdf.save()
    return stream.getvalue()


def make_resume_pdf() -> bytes:
    """A multi-section text PDF (full text layer) for structured-extraction tests."""
    stream = io.BytesIO()
    pdf = canvas.Canvas(stream)
    y = 760
    for line in (
        "Alice Smith",
        "Senior Data Scientist",
        "alice@example.com",
        "New York, NY",
        "SUMMARY",
        "Data scientist skilled in Python, PyTorch and SQL.",
        "SKILLS",
        "Python, PyTorch, SQL, AWS, Kubernetes",
        "EXPERIENCE",
        "Senior Data Scientist | Example Corp | 2021 - 2024",
        "Built ML models in production.",
    ):
        pdf.drawString(50, y, line)
        y -= 24
    pdf.save()
    return stream.getvalue()


def make_scanned_pdf() -> bytes:
    """An image-only PDF (a scanned page) with no embedded text layer.

    The page is a raster image drawn with reportlab, so pdfplumber finds no
    text and the OCR fallback must recover it.
    """
    from reportlab.lib.utils import ImageReader

    image = Image.new("RGB", (380, 120), "white")
    ImageDraw.Draw(image).text((10, 50), "Scanned Resume Hello 123", fill="black")

    stream = io.BytesIO()
    pdf = canvas.Canvas(stream)
    pdf.setPageSize((400, 150))
    pdf.drawImage(ImageReader(image), 10, 15, width=380, height=120)
    pdf.save()
    return stream.getvalue()


def make_png() -> bytes:
    """A small white PNG with the text 'Hello 123' drawn on it."""
    stream = io.BytesIO()
    image = Image.new("RGB", (320, 80), "white")
    ImageDraw.Draw(image).text((10, 25), "Hello 123", fill="black")
    image.save(stream, format="PNG")
    return stream.getvalue()


def make_jpeg() -> bytes:
    """A small white JPEG with the text 'Hello 456' drawn on it."""
    stream = io.BytesIO()
    image = Image.new("RGB", (320, 80), "white")
    ImageDraw.Draw(image).text((10, 25), "Hello 456", fill="black")
    image.save(stream, format="JPEG")
    return stream.getvalue()


def upload(client, file_name: str, content: bytes, mime: str, headers=None):
    """POST a file to /parse as multipart form data (optional extra headers)."""
    return client.post(
        "/parse", files={"file": (file_name, content, mime)}, headers=headers
    )


def force_settings_for_jfif(monkeypatch) -> None:
    """Force the allowed-extension list to the code default (which includes
    ``.jfif``), independent of any ``RESUME_ALLOWED_EXTENSIONS`` a shell exports.

    The validation and OCR-gate modules each call ``get_settings()`` separately;
    patching them here makes the .jfif acceptance test deterministic on every
    runner (local shells that exported a stale extension list, CI, etc.).
    """
    from app.config import DEFAULT_ALLOWED_EXTENSIONS, Settings

    settings = Settings(allowed_extensions=DEFAULT_ALLOWED_EXTENSIONS)
    monkeypatch.setattr("app.utils.validators.get_settings", lambda: settings)
    monkeypatch.setattr("app.services.parse_service.get_settings", lambda: settings)
    monkeypatch.setattr(
        "app.services.job_description_service.get_settings", lambda: settings
    )
