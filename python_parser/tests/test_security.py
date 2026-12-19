"""Security, validation and error-path tests for /parse.

Each test drives the full stack (multipart upload -> stream -> validate ->
parse) and asserts the HTTP status code and error shape promised in the README.
"""

from __future__ import annotations

import io
import zipfile

from pypdf import PdfWriter

from app.api.dependencies import rate_limiter, require_api_key
from app.core.exceptions import RateLimitExceededError, UnauthorizedError
from tests.conftest import make_txt, upload

# --- Validation / rejection --------------------------------------------------


def test_reject_empty_upload(client) -> None:
    response = upload(client, "empty.txt", b"", "text/plain")
    assert response.status_code == 400
    assert "empty" in response.json()["detail"].lower()


def test_reject_mime_mismatch_text_renamed_pdf(client) -> None:
    # Plain text bytes but a .pdf name -> content does not match extension.
    response = upload(client, "fake.pdf", b"just some words", "application/pdf")
    assert response.status_code == 400
    assert "does not match" in response.json()["detail"]


def test_reject_binary_renamed_txt(client) -> None:
    # A real PDF renamed to .txt must not be accepted as a text file.
    from tests.conftest import make_pdf

    response = upload(client, "stealth.txt", make_pdf(), "text/plain")
    assert response.status_code == 400


def test_reject_disguised_executable(client) -> None:
    # MZ (Windows executable) header renamed to .txt -> rejected outright.
    response = upload(client, "evil.txt", b"MZ\x90\x00\x03\x00\x00\x00", "text/plain")
    assert response.status_code == 400
    assert "Executable" in response.json()["detail"]


def test_reject_disguised_script(client) -> None:
    # Shebang script renamed to .txt -> rejected outright.
    response = upload(
        client, "script.txt", b"#!/bin/bash\nrm -rf /\n", "text/plain"
    )
    assert response.status_code == 400


def test_reject_corrupted_pdf_with_garbage_bytes(client) -> None:
    # Bytes that are not a PDF at all (no %PDF header) -> 400 on MIME.
    response = upload(client, "broken.pdf", b"this is not a pdf at all", "application/pdf")
    assert response.status_code == 400


def test_reject_corrupted_pdf_with_valid_header(client) -> None:
    # A PDF that starts validly but whose body is corrupt -> 422 from the parser.
    payload = b"%PDF-1.4\n% garbage \n1 0 obj\n<<>>\nendobj\n%%%%%%%\n"
    response = upload(client, "broken.pdf", payload, "application/pdf")
    assert response.status_code == 422
    assert "Failed to extract" in response.json()["detail"]


def test_reject_password_protected_pdf(client) -> None:
    writer = PdfWriter()
    writer.add_blank_page(width=300, height=300)
    writer.encrypt("hunter2")

    stream = io.BytesIO()
    writer.write(stream)

    response = upload(client, "locked.pdf", stream.getvalue(), "application/pdf")
    assert response.status_code == 422
    assert "password" in response.json()["detail"].lower()


def test_reject_oversized_11mb(client) -> None:
    payload = b"x" * (11 * 1024 * 1024)
    response = upload(client, "big.pdf", payload, "application/pdf")
    assert response.status_code == 413


def test_reject_zip_bomb_docx(client, monkeypatch) -> None:
    # A real Settings instance with a zero-byte uncompressed cap keeps every
    # other constraint realistic while forcing any decompressed member to trip
    # the zip-bomb guard. (max_uncompressed_mb=0 overrides the env value.)
    from app.config import Settings

    monkeypatch.setattr(
        "app.utils.validators.get_settings",
        lambda: Settings(max_uncompressed_mb=0),
    )

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("word/document.xml", "<w:document/>")
    docx_bytes = buffer.getvalue()

    response = upload(
        client,
        "bomb.docx",
        docx_bytes,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )
    assert response.status_code == 413
    assert "decompresses" in response.json()["detail"]


# --- Auth + rate limiting ----------------------------------------------------


def test_api_key_required_and_rejected(client, monkeypatch) -> None:
    class AuthSettings:
        api_key = "s3cret"
        rate_limit_enabled = False  # keep the limiter out of this test's path

    monkeypatch.setattr("app.api.dependencies.get_settings", lambda: AuthSettings())

    # Missing key -> 401
    response = upload(client, "a.txt", make_txt(), "text/plain")
    assert response.status_code == 401

    # Wrong key -> 401
    response = upload(
        client, "a.txt", make_txt(), "text/plain", headers={"X-API-Key": "wrong"}
    )
    assert response.status_code == 401

    # Correct key -> 200
    response = upload(
        client, "a.txt", make_txt(), "text/plain", headers={"X-API-Key": "s3cret"}
    )
    assert response.status_code == 200


def test_rate_limit_returns_429(client) -> None:
    def _always_throttled() -> None:
        raise RateLimitExceededError()

    client.app.dependency_overrides[rate_limiter] = _always_throttled
    try:
        response = upload(client, "a.txt", make_txt(), "text/plain")
        assert response.status_code == 429
    finally:
        client.app.dependency_overrides.clear()


def test_rate_limiter_token_bucket(monkeypatch) -> None:
    class TightSettings:
        rate_limit_enabled = True
        rate_limit_max_requests = 2
        rate_limit_window_seconds = 60

    monkeypatch.setattr(
        "app.utils.ratelimit.get_settings", lambda: TightSettings()
    )
    from app.utils.ratelimit import RateLimiter

    limiter = RateLimiter()
    assert limiter.allow("203.0.113.7") is True
    assert limiter.allow("203.0.113.7") is True
    assert limiter.allow("203.0.113.7") is False


def test_unauthorized_error_carries_www_authenticate(client) -> None:
    def _deny() -> str:
        raise UnauthorizedError()

    client.app.dependency_overrides[require_api_key] = _deny
    try:
        response = upload(client, "a.txt", make_txt(), "text/plain")
        assert response.status_code == 401
        assert response.headers.get("www-authenticate") == "ApiKey"
    finally:
        client.app.dependency_overrides.clear()


def test_path_traversal_filename_is_sanitized(client) -> None:
    # The response fileName must be the sanitized basename, never a path.
    response = upload(
        client, "../../../etc/passwd.txt", make_txt(), "text/plain"
    )
    assert response.status_code == 200
    assert response.json()["fileName"] == "passwd.txt"
    assert "/" not in response.json()["fileName"]
