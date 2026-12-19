"""End-to-end tests for the /parse/job-description endpoint.

These exercise the shared upload stack (multipart -> validation -> temp file ->
format parser) followed by the job-description post-processing: the verbatim
``text`` plus the rules-based structured ``data`` view. They are additive — no
resume test is touched.
"""

from __future__ import annotations

import io

import pytest

# A rich, realistic job description exercising every typed field.
RICH_JD = """Senior Software Engineer
Acme Corp
San Francisco, CA | Remote

About the Role
We are looking for a senior engineer to join our platform team.

Responsibilities
- Design and build REST APIs
- Mentor junior engineers
- Own the CI/CD pipeline

Requirements
- 5+ years of experience in backend development
- Strong Python and FastAPI skills
- Bachelor's degree in Computer Science or equivalent

Preferred Skills
- GraphQL, Docker, Kubernetes

Nice to Have
- Experience with Kafka

Technologies
Python, FastAPI, PostgreSQL, Docker

Benefits
- Health insurance
- 401k matching
- Remote-friendly

Salary: $140,000 - $180,000 per year

Equal Opportunity
Acme Corp is an equal opportunity employer.
"""

# An ATS-style structured posting where every field is explicitly labeled.
ATS_JD = """Job Title: Data Scientist
Company: DataWorks Inc.
Location: Austin, TX
Employment Type: Full-time
Experience Required: 3+ years
Education Required: Master's degree in Statistics
Salary: $120,000 - $150,000

Job Description
DataWorks Inc. is hiring a Data Scientist to build ML models at scale.

Required Skills
Python, SQL, TensorFlow

Responsibilities
- Build and evaluate ML models
- Partner with product teams
"""

# The exact field list of the JobDescriptionData contract.
DATA_KEYS = {
    "jobTitle",
    "company",
    "employmentType",
    "location",
    "experienceRequired",
    "educationRequired",
    "requiredSkills",
    "preferredSkills",
    "requiredTechnologies",
    "responsibilities",
    "qualifications",
    "niceToHave",
    "keywords",
    "salary",
    "benefits",
    "additionalSections",
    "raw_text",
    "page_count",
    "extracted",
}


def _upload(client, file_name: str, content: bytes, mime: str):
    return client.post(
        "/parse/job-description", files={"file": (file_name, content, mime)}
    )


def _make_jd_pdf() -> bytes:
    """A text-layer PDF with a job-description snippet (full text layer)."""
    from reportlab.pdfgen import canvas

    stream = io.BytesIO()
    pdf = canvas.Canvas(stream)
    y = 760
    for line in (
        "Backend Engineer",
        "Globex",
        "Remote",
        "Responsibilities",
        "- Design REST APIs",
        "- Operate Kubernetes",
        "Technologies",
        "Python, FastAPI",
    ):
        pdf.drawString(50, y, line)
        y -= 24
    pdf.save()
    return stream.getvalue()


def _make_jd_scanned_pdf() -> bytes:
    """An image-only (scanned) PDF with a job-description snippet."""
    from PIL import Image, ImageDraw
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen import canvas

    image = Image.new("RGB", (380, 120), "white")
    ImageDraw.Draw(image).text((10, 50), "Scanned Job Description Hello 123", fill="black")

    stream = io.BytesIO()
    pdf = canvas.Canvas(stream)
    pdf.setPageSize((400, 150))
    pdf.drawImage(ImageReader(image), 10, 15, width=380, height=120)
    pdf.save()
    return stream.getvalue()


def _ocr_available() -> bool:
    """True when the OCR engine can actually be imported on this runner."""
    try:
        import rapidocr  # noqa: F401

        return True
    except Exception:
        return False


# --- Exact response contract ---------------------------------------------------


def test_jd_returns_exact_contract(client) -> None:
    """A txt upload returns the five top-level keys and the exact data fields."""
    response = _upload(client, "job.txt", RICH_JD.encode(), "text/plain")

    assert response.status_code == 200
    body = response.json()

    assert set(body.keys()) == {"success", "fileName", "fileType", "text", "data"}
    assert body["success"] is True
    assert body["fileName"] == "job.txt"
    assert body["fileType"] == "txt"
    assert body["text"] == RICH_JD  # complete raw text, verbatim

    data = body["data"]
    assert set(data.keys()) == DATA_KEYS
    assert data["raw_text"] == RICH_JD  # nothing dropped from either form
    assert data["extracted"] is True
    assert data["page_count"] is None


# --- Structured extraction ------------------------------------------------------


def test_jd_extracts_rich_structured_fields(client) -> None:
    """A rich JD populates the typed fields from sections and fallbacks."""
    response = _upload(client, "job.txt", RICH_JD.encode(), "text/plain")

    assert response.status_code == 200
    data = response.json()["data"]

    assert data["jobTitle"] == "Senior Software Engineer"
    assert data["company"] == "Acme Corp"
    assert data["location"] == "Remote"
    assert data["experienceRequired"] == "5+ years"
    assert data["educationRequired"] == "Bachelor's degree"
    assert data["salary"] == "$140,000 - $180,000 per year"

    assert "Design and build REST APIs" in data["responsibilities"]
    assert "Mentor junior engineers" in data["responsibilities"]
    assert "5+ years of experience in backend development" in data["qualifications"]
    assert "GraphQL" in data["preferredSkills"]
    assert "Python" in data["requiredTechnologies"]
    assert "FastAPI" in data["requiredTechnologies"]
    assert "Experience with Kafka" in data["niceToHave"]
    assert "Health insurance" in data["benefits"]

    assert "Engineer" in data["keywords"]
    assert "Python" in data["keywords"]


def test_jd_extracts_labeled_fields(client) -> None:
    """An ATS-style posting with ``Label: value`` lines populates every field."""
    response = _upload(client, "ats.txt", ATS_JD.encode(), "text/plain")

    assert response.status_code == 200
    data = response.json()["data"]

    assert data["jobTitle"] == "Data Scientist"
    assert data["company"] == "DataWorks Inc"  # trailing sentence period normalised away
    assert data["location"] == "Austin, TX"
    assert data["employmentType"] == "Full-time"
    assert data["experienceRequired"] == "3+ years"
    assert data["educationRequired"] == "Master's degree in Statistics"
    assert data["salary"] == "$120,000 - $150,000"
    assert data["requiredSkills"] == ["Python", "SQL", "TensorFlow"]
    assert "Build and evaluate ML models" in data["responsibilities"]


def test_jd_unknown_sections_preserved_verbatim(client) -> None:
    """Prose/untyped sections survive exactly in ``additionalSections``."""
    response = _upload(client, "job.txt", RICH_JD.encode(), "text/plain")

    assert response.status_code == 200
    data = response.json()["data"]

    assert data["additionalSections"]["about the role"] == (
        "We are looking for a senior engineer to join our platform team."
    )
    assert data["additionalSections"]["equal opportunity"] == (
        "Acme Corp is an equal opportunity employer."
    )


def test_jd_sparse_text_returns_empty_structured_fields(client) -> None:
    """A minimal/unknown doc yields no guessed fields but keeps its text."""
    sparse = "Scanned Job Description Hello 123"
    response = _upload(client, "sparse.txt", sparse.encode(), "text/plain")

    assert response.status_code == 200
    data = response.json()["data"]

    assert data["jobTitle"] is None
    assert data["company"] is None
    assert data["location"] is None
    assert data["requiredSkills"] == []
    assert data["additionalSections"] == {}
    assert data["raw_text"] == sparse
    assert data["extracted"] is True


# --- Shared format parsers ------------------------------------------------------


def test_jd_from_text_layer_pdf(client) -> None:
    """A text-layer PDF job description is parsed end-to-end."""
    response = _upload(client, "job.pdf", _make_jd_pdf(), "application/pdf")

    assert response.status_code == 200
    body = response.json()
    assert body["fileType"] == "pdf"
    assert "Design REST APIs" in body["text"]

    data = body["data"]
    assert data["jobTitle"] == "Backend Engineer"
    assert data["requiredTechnologies"] == ["Python", "FastAPI"]
    assert data["raw_text"] == body["text"]


@pytest.mark.skipif(not _ocr_available(), reason="OCR engine unavailable")
def test_jd_from_scanned_pdf_ocr_fallback(client) -> None:
    """An image-only PDF still yields text for a job description via OCR."""
    response = _upload(client, "job-scan.pdf", _make_jd_scanned_pdf(), "application/pdf")

    assert response.status_code == 200
    body = response.json()
    assert body["success"] is True
    assert "scanned" in body["text"].lower()
    assert body["data"]["raw_text"] == body["text"]


@pytest.mark.skipif(not _ocr_available(), reason="OCR engine unavailable")
def test_jd_from_jfif_image(client, monkeypatch) -> None:
    """A .jfif job description (JPEG variant) is OCR'd end-to-end.

    ``.jfif`` is accepted through the shared validation just like .jpg/.jpeg;
    the settings force makes the test deterministic even on shells that export
    a stale ``RESUME_ALLOWED_EXTENSIONS`` without ``.jfif``.
    """
    from tests.conftest import force_settings_for_jfif, make_jpeg

    force_settings_for_jfif(monkeypatch)
    response = _upload(client, "job.jfif", make_jpeg(), "image/jpeg")

    assert response.status_code == 200
    body = response.json()
    assert body["success"] is True
    assert body["fileType"] == "jfif"
    assert body["data"]["raw_text"] == body["text"]


def test_jd_from_docx(client) -> None:
    """A .docx job description is parsed with the shared DOCX parser."""
    from docx import Document

    stream = io.BytesIO()
    document = Document()
    document.add_paragraph("DevOps Engineer")
    document.add_paragraph("Responsibilities")
    document.add_paragraph("- Automate CI/CD pipelines")
    document.save(stream)

    response = _upload(
        client,
        "job.docx",
        stream.getvalue(),
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )

    assert response.status_code == 200
    body = response.json()
    assert body["fileType"] == "docx"
    assert "Automate CI/CD pipelines" in body["text"]
    assert body["data"]["jobTitle"] == "DevOps Engineer"


# --- Shared validation / error paths --------------------------------------------


def test_jd_reject_unsupported_extension(client) -> None:
    """The shared validation rejects unknown extensions on this endpoint too."""
    response = _upload(client, "job.exe", b"MZ\x90\x00", "application/octet-stream")

    assert response.status_code == 415


def test_jd_reject_empty_upload(client) -> None:
    """An empty upload is rejected with 400 by the shared upload step."""
    response = _upload(client, "job.txt", b"", "text/plain")

    assert response.status_code == 400


def test_jd_reject_missing_file_field(client) -> None:
    """Omitting the file field returns 422."""
    response = client.post("/parse/job-description")

    assert response.status_code == 422


def test_jd_reject_missing_extension(client) -> None:
    """A filename with no extension is rejected by the shared validator."""
    response = _upload(client, "job", b"DevOps Engineer", "text/plain")

    assert response.status_code == 415


def test_jd_temp_files_are_deleted(client) -> None:
    """The JD request must not leave a temp file behind.

    Asserts the set of visible temp files is unchanged (``after <= before``)
    rather than asserting the dir is empty, so a pre-existing leftover from the
    shared scanned-PDF OCR path never makes this test flaky on Windows.
    """
    from app.config import get_settings

    temp_dir = get_settings().temp_dir

    def _visible() -> set[str]:
        if not temp_dir.is_dir():
            return set()
        return {
            p.name
            for p in temp_dir.iterdir()
            if p.is_file() and not p.name.startswith(".")
        }

    before = _visible()
    response = _upload(client, "job.txt", RICH_JD.encode(), "text/plain")

    assert response.status_code == 200
    assert _visible() <= before


# --- The resume endpoint is untouched -------------------------------------------


def test_resume_parse_endpoint_unchanged(client) -> None:
    """The original /parse endpoint still returns the resume contract."""
    response = client.post("/parse", files={"file": ("resume.txt", b"John Doe", "text/plain")})

    assert response.status_code == 200
    body = response.json()
    assert set(body.keys()) == {"success", "fileName", "fileType", "text", "data"}
    assert body["data"]["contact"]["name"] == "John Doe"
