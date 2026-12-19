from tests.helpers import full_resume_payload, minimal_resume_payload


# --------------------------------------------------------------------------
# System
# --------------------------------------------------------------------------

def test_health(client):
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "resume-renderer"


def test_root(client):
    response = client.get("/")
    assert response.status_code == 200
    assert response.json()["docs"] == "/docs"


def test_swagger_available(client):
    assert client.get("/docs").status_code == 200
    assert client.get("/openapi.json").status_code == 200


# --------------------------------------------------------------------------
# POST /generate/html
# --------------------------------------------------------------------------

def test_generate_html_returns_full_document(client):
    response = client.post("/generate/html", json=full_resume_payload())
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")

    html = response.text
    assert html.strip().lower().startswith("<!doctype html>")
    assert "Alex Doe" in html
    assert "Professional Summary" in html
    assert "Skills" in html
    assert "Experience" in html
    assert "Staff Engineer" in html
    assert "Acme Corp" in html
    assert "Education" in html
    assert "Languages" in html
    assert "Speaking" in html
    # Empty sections are automatically hidden.
    assert "Certifications" not in html
    assert "Volunteer" not in html


def test_generate_html_minimal_resume(client):
    response = client.post("/generate/html", json=minimal_resume_payload())
    assert response.status_code == 200
    html = response.text
    assert "Jane Q. Engineer" in html
    for section in (
        "Professional Summary",
        "Skills",
        "Experience",
        "Education",
        "Certifications",
        "Languages",
        "Awards",
        "Publications",
        "Volunteer",
    ):
        assert section not in html


def test_generate_html_unsupported_template(client):
    response = client.post(
        "/generate/html", json=full_resume_payload(template="fancy")
    )
    assert response.status_code == 400
    assert "Unsupported template" in response.json()["detail"]


def test_generate_html_invalid_resume(client):
    response = client.post(
        "/generate/html", json={"template": "classic", "resume": {"contact": {}}}
    )
    assert response.status_code == 422


def test_generate_html_escapes_content(client):
    payload = minimal_resume_payload()
    payload["resume"]["summary"] = "<script>alert(1)</script>"
    response = client.post("/generate/html", json=payload)
    assert response.status_code == 200
    assert "<script>alert" not in response.text


# --------------------------------------------------------------------------
# POST /generate/pdf
# --------------------------------------------------------------------------

async def _fake_render_pdf(html):
    assert html.strip().lower().startswith("<!doctype html>")
    return b"%PDF-1.4 fake-pdf-payload"


def test_generate_pdf_returns_pdf(client, monkeypatch):
    from app.routes import generate_pdf as route_module

    monkeypatch.setattr(route_module.pdf_renderer, "render_pdf", _fake_render_pdf)
    response = client.post("/generate/pdf", json=full_resume_payload())
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"
    assert response.content.startswith(b"%PDF-1.4")
    assert "attachment" in response.headers.get("content-disposition", "")


def test_generate_pdf_unsupported_template(client, monkeypatch):
    from app.routes import generate_pdf as route_module

    async def _should_not_run(html):
        raise AssertionError("PDF renderer must not be called for bad templates")

    monkeypatch.setattr(route_module.pdf_renderer, "render_pdf", _should_not_run)
    response = client.post(
        "/generate/pdf", json=full_resume_payload(template="nope")
    )
    assert response.status_code == 400


def test_generate_pdf_invalid_resume(client, monkeypatch):
    from app.routes import generate_pdf as route_module

    monkeypatch.setattr(route_module.pdf_renderer, "render_pdf", _fake_render_pdf)
    response = client.post(
        "/generate/pdf", json={"template": "classic", "resume": {}}
    )
    assert response.status_code == 422


def test_generate_pdf_render_failure_returns_500(client, monkeypatch):
    from app.routes import generate_pdf as route_module

    async def _failing(html):
        raise route_module.PDFRenderError("Chromium crashed")

    monkeypatch.setattr(route_module.pdf_renderer, "render_pdf", _failing)
    response = client.post("/generate/pdf", json=full_resume_payload())
    assert response.status_code == 500
    assert "Chromium crashed" in response.json()["detail"]


def test_renderer_enforces_api_key_when_configured(client, monkeypatch):
    from app.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "renderer_api_key", "secret-render-key")

    unauthorized = client.post("/generate/html", json=minimal_resume_payload())
    assert unauthorized.status_code == 401

    wrong = client.post(
        "/generate/html",
        json=minimal_resume_payload(),
        headers={"X-API-Key": "wrong"},
    )
    assert wrong.status_code == 401

    authorized = client.post(
        "/generate/html",
        json=minimal_resume_payload(),
        headers={"X-API-Key": "secret-render-key"},
    )
    assert authorized.status_code == 200
    assert client.get("/health").status_code == 200


def test_renderer_enforces_max_payload_bytes(client, monkeypatch):
    from app.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "max_payload_bytes", 120)

    response = client.post("/generate/html", json=full_resume_payload())
    assert response.status_code == 413
    assert "maximum allowed size" in response.json()["detail"]


def test_minimal_and_technical_templates_and_density(client):
    for tpl in ("minimal", "technical"):
        payload = full_resume_payload(template=tpl)
        payload["density"] = "compact"
        res = client.post("/generate/html", json=payload)
        assert res.status_code == 200
        assert "--text-size: 9.4pt;" in res.text
        assert "Alex Doe" in res.text


def test_cover_letter_html_and_pdf_endpoints(client, monkeypatch):
    from app.routes import generate_pdf as route_module

    monkeypatch.setattr(route_module.pdf_renderer, "render_pdf", _fake_render_pdf)
    payload = {
        "sender_name": "Alex Doe",
        "sender_email": "alex@example.com",
        "company_name": "Acme Corp",
        "job_title": "Staff Engineer",
        "paragraphs": [
            "I am excited to apply for the Staff Engineer role at Acme Corp.",
            "Over the past 8 years I have built scalable distributed systems.",
        ],
    }
    html_res = client.post("/generate/cover-letter/html", json=payload)
    assert html_res.status_code == 200
    assert "Acme Corp" in html_res.text

    pdf_res = client.post("/generate/cover-letter/pdf", json=payload)
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert int(pdf_res.headers["x-pdf-page-count"]) >= 1
