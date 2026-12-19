"""End-to-end tests for the /parse endpoint.

These exercise the full stack: multipart upload -> validation -> temp file ->
parser -> JSON response.
"""

from __future__ import annotations

import pytest

from tests.conftest import make_docx, make_pdf, make_png, make_txt


def _upload(client, file_name: str, content: bytes, mime: str):
    return client.post("/parse", files={"file": (file_name, content, mime)})


# --- Success paths ------------------------------------------------------------


def test_parse_txt_returns_verbatim_text(client) -> None:
    original = make_txt()
    response = _upload(client, "resume.txt", original, "text/plain")

    assert response.status_code == 200
    body = response.json()
    # The four original contract fields...
    assert body["success"] is True
    assert body["fileName"] == "resume.txt"
    assert body["fileType"] == "txt"
    assert body["text"] == original.decode("utf-8")
    # ...plus the additive structured view (raw text is preserved inside it).
    data = body["data"]
    assert data["contact"]["name"] == "Archi Nevagi"
    assert data["contact"]["location"] == "Mumbai, India"
    assert data["raw_text"] == original.decode("utf-8")
    assert data["extracted"] is True


def test_parse_docx_includes_paragraph_and_table_text(client) -> None:
    response = _upload(
        client,
        "resume.docx",
        make_docx(),
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )

    assert response.status_code == 200
    body = response.json()
    assert body["success"] is True
    assert body["fileType"] == "docx"
    assert "Archi Nevagi" in body["text"]
    assert "Python, FastAPI" in body["text"]  # table cell text is captured


def test_parse_pdf_extracts_page_text(client) -> None:
    response = _upload(client, "resume.pdf", make_pdf(), "application/pdf")

    assert response.status_code == 200
    body = response.json()
    assert body["success"] is True
    assert body["fileType"] == "pdf"
    assert "Resume PDF Sample" in body["text"]


def test_parse_doc_extension_via_mammoth(client) -> None:
    # A real .docx renamed to .doc: mammoth sniffs content, not the extension.
    response = _upload(client, "resume.doc", make_docx(), "application/msword")

    assert response.status_code == 200
    body = response.json()
    assert body["success"] is True
    assert body["fileType"] == "doc"
    assert "Archi Nevagi" in body["text"]


def test_parse_png_runs_ocr(client) -> None:
    response = _upload(client, "resume.png", make_png(), "image/png")

    # OCR engines are heavy and not guaranteed present on every runner; if the
    # model stack is unavailable the service reports 422, and we skip rather
    # than fail the suite on platforms without it.
    if response.status_code == 422 and "OCR" in response.json().get("detail", ""):
        pytest.skip("OCR engine unavailable in this environment")

    assert response.status_code == 200
    body = response.json()
    assert body["success"] is True
    assert body["fileType"] == "png"


# --- JPEG variant (.jfif) ------------------------------------------------------


def test_parse_jfif_runs_ocr(client, monkeypatch) -> None:
    """A .jfif upload (JPEG variant) is accepted and OCR'd, like .jpg/.jpeg."""
    from tests.conftest import force_settings_for_jfif, make_jpeg

    force_settings_for_jfif(monkeypatch)
    response = _upload(client, "resume.jfif", make_jpeg(), "image/jpeg")

    # Same graceful skip as the PNG OCR test when the model stack is absent.
    if response.status_code == 422 and "OCR" in response.json().get("detail", ""):
        pytest.skip("OCR engine unavailable in this environment")

    assert response.status_code == 200
    body = response.json()
    assert body["success"] is True
    assert body["fileType"] == "jfif"
    assert body["data"]["raw_text"] == body["text"]


# --- Validation / error paths -------------------------------------------------


def test_reject_unsupported_extension(client) -> None:
    response = _upload(client, "resume.exe", b"MZ\x90\x00", "application/octet-stream")

    assert response.status_code == 415
    assert "Unsupported" in response.json()["detail"]


def test_reject_missing_extension(client) -> None:
    response = _upload(client, "resume", b"no extension", "text/plain")

    assert response.status_code == 415


def test_reject_oversized_file(client, monkeypatch) -> None:
    class TinySettings:
        max_size_bytes = 16
        allowed_extensions_set = frozenset({".txt"})
        allowed_extensions = (".txt",)

    monkeypatch.setattr("app.utils.validators.get_settings", lambda: TinySettings())

    response = _upload(
        client,
        "resume.txt",
        b"this payload is well beyond sixteen bytes long",
        "text/plain",
    )

    assert response.status_code == 413


def test_reject_missing_file_field(client) -> None:
    response = client.post("/parse")

    assert response.status_code == 422


def test_temp_files_are_deleted(client) -> None:
    """Uploads must never leave files behind in the storage temp directory."""
    from app.config import get_settings

    temp_dir = get_settings().temp_dir
    _clean_directory_contents(temp_dir)

    response = _upload(client, "resume.txt", make_txt(), "text/plain")

    assert response.status_code == 200
    assert _visible_files(temp_dir) == []


def test_no_stale_files_in_storage_dirs_after_batch(client) -> None:
    """A batch of uploads across formats leaves storage dirs empty."""
    from app.config import get_settings

    temp_dir = get_settings().temp_dir
    upload_dir = get_settings().upload_dir
    _clean_directory_contents(temp_dir)
    _clean_directory_contents(upload_dir)

    for name, content, mime in (
        ("a.txt", make_txt(), "text/plain"),
        ("b.docx", make_docx(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        ("c.pdf", make_pdf(), "application/pdf"),
    ):
        assert _upload(client, name, content, mime).status_code == 200

    assert _visible_files(temp_dir) == []
    assert _visible_files(upload_dir) == []


def _visible_files(directory) -> list[str]:
    """Visible (non-hidden) files directly inside ``directory``."""
    if not directory.is_dir():
        return []
    return [p.name for p in directory.iterdir() if p.is_file() and not p.name.startswith(".")]


def _clean_directory_contents(directory) -> None:
    """Remove any leftover visible files from a previous run."""
    if not directory.is_dir():
        return
    for path in directory.iterdir():
        if path.is_file() and not path.name.startswith("."):
            path.unlink(missing_ok=True)
