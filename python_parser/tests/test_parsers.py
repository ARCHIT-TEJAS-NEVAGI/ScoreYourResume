"""Parser behavior tests: encoding detection, reading order, fallbacks, OCR.

These exercise parser internals and end-to-end uploads across every supported
format, plus the antiword fallback path for legacy .doc files.
"""

from __future__ import annotations

import codecs
import io

import pytest
from docx import Document

from app.core.exceptions import ParseFailedError
from app.parsers.doc_parser import DOCParser
from tests.conftest import make_jpeg, make_png, upload


@pytest.mark.parametrize(
    "payload, expected",
    [
        ("Plain ASCII resume".encode("ascii"), "Plain ASCII resume"),
        ("Hello UTF-8 résumé".encode(), "Hello UTF-8 résumé"),
        (codecs.BOM_UTF8 + b"With BOM", "With BOM"),
        ("UTF-16 content 内容".encode("utf-16"), "UTF-16 content 内容"),
        ("UTF-16 LE no BOM".encode("utf-16-le"), "UTF-16 LE no BOM"),
    ],
)
def test_txt_encoding_detection(client, payload: bytes, expected: str) -> None:
    response = upload(client, "resume.txt", payload, "text/plain")
    assert response.status_code == 200
    assert response.json()["text"] == expected


def test_docx_preserves_reading_order(client) -> None:
    """Paragraphs and tables must interleave in true document order."""
    stream = io.BytesIO()
    doc = Document()
    doc.add_paragraph("First paragraph")
    table = doc.add_table(rows=1, cols=2)
    table.rows[0].cells[0].text = "Left"
    table.rows[0].cells[1].text = "Right"
    doc.add_paragraph("Last paragraph")
    doc.save(stream)

    response = upload(
        client,
        "ordered.docx",
        stream.getvalue(),
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )
    assert response.status_code == 200
    text = response.json()["text"]
    assert (
        text.index("First paragraph")
        < text.index("Left\tRight")
        < text.index("Last paragraph")
    )


def test_doc_parser_falls_back_to_antiword(monkeypatch, tmp_path) -> None:
    """When mammoth yields nothing, the native antiword path takes over."""
    fake_doc = tmp_path / "legacy.doc"
    fake_doc.write_bytes(b"\xd0\xcf\x11\xe0 fake doc bytes")

    monkeypatch.setattr("app.parsers.doc_parser._mammoth_text", lambda _path: "")
    monkeypatch.setattr(
        "app.parsers.doc_parser._antiword_text", lambda _path: "Antiword text\n"
    )

    assert DOCParser().extract(fake_doc) == "Antiword text\n"


def test_doc_parser_raises_when_all_extractors_fail(monkeypatch, tmp_path) -> None:
    """A completely unreadable .doc surfaces as ParseFailedError."""
    fake_doc = tmp_path / "broken.doc"
    fake_doc.write_bytes(b"not a word file at all")

    monkeypatch.setattr("app.parsers.doc_parser._mammoth_text", lambda _path: "")
    monkeypatch.setattr("app.parsers.doc_parser._antiword_text", lambda _path: "")

    with pytest.raises(ParseFailedError):
        DOCParser().extract(fake_doc)


@pytest.mark.parametrize(
    "name, content, mime",
    [
        ("resume.png", make_png(), "image/png"),
        ("resume.jpg", make_jpeg(), "image/jpeg"),
        ("resume.jpeg", make_jpeg(), "image/jpeg"),
    ],
)
def test_image_ocr_all_formats(client, name: str, content: bytes, mime: str) -> None:
    response = upload(client, name, content, mime)

    # OCR engines are heavy and not guaranteed present on every runner.
    if response.status_code == 422 and "OCR" in response.json().get("detail", ""):
        pytest.skip("OCR engine unavailable in this environment")

    assert response.status_code == 200
    body = response.json()
    assert body["success"] is True
    assert body["fileType"] == name.split(".")[-1]
    assert body["text"].strip() != ""
