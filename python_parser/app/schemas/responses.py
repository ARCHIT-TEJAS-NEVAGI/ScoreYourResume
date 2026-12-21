"""HTTP response models.

The parse response intentionally mirrors the spec byte-for-byte:

.. code-block:: json

    {"success": true, "fileName": "", "fileType": "", "text": ""}

Field names are camelCase on purpose — that is the contract.
"""

from __future__ import annotations

from pydantic import BaseModel, Field


class HealthResponse(BaseModel):
    """Liveness probe payload."""

    status: str = Field(default="healthy", examples=["healthy"])


class ExtractedLink(BaseModel):
    """A clickable hyperlink extracted from a PDF/DOCX document."""

    label: str
    url: str
    page: int = 1
    context: str | None = None


class ContactInfo(BaseModel):
    """Contact details extracted from a resume."""

    name: str | None = None
    email: str | None = None
    phone: str | None = None
    location: str | None = None
    linkedin: str | None = None
    github: str | None = None
    website: str | None = None
    links: list[ExtractedLink] = Field(default_factory=list)


class EducationEntry(BaseModel):
    """A single education record."""

    institution: str | None = None
    degree: str | None = None
    field_of_study: str | None = None
    dates: str | None = None


class ExperienceEntry(BaseModel):
    """A single work-experience / project record."""

    company: str | None = None
    title: str | None = None
    dates: str | None = None
    description: str | None = None
    url: str | None = None
    links: list[ExtractedLink] = Field(default_factory=list)


class ResumeData(BaseModel):
    """Structured representation of a parsed resume.

    Only the common fields are typed. Every section that has no typed field is
    preserved verbatim in ``additional_sections``, and the full extraction is
    always available in ``raw_text`` — so no resume content is ever dropped.
    """

    contact: ContactInfo = Field(default_factory=ContactInfo)
    summary: str | None = None
    skills: list[str] = Field(default_factory=list)
    education: list[EducationEntry] = Field(default_factory=list)
    experience: list[ExperienceEntry] = Field(default_factory=list)
    projects: list[ExperienceEntry] = Field(default_factory=list)
    certifications: list[str] = Field(default_factory=list)
    languages: list[str] = Field(default_factory=list)
    publications: list[str] = Field(default_factory=list)
    awards: list[str] = Field(default_factory=list)
    volunteering: list[str] = Field(default_factory=list)
    interests: list[str] = Field(default_factory=list)
    references: list[str] = Field(default_factory=list)
    additional_sections: dict[str, str] = Field(default_factory=dict)
    links: list[ExtractedLink] = Field(default_factory=list)
    raw_text: str = Field(default="")
    page_count: int | None = None
    extracted: bool = Field(default=False)


class ParseResponse(BaseModel):
    """Complete extracted text plus a structured view of a single file.

    ``text`` is returned exactly as extracted — the service never summarizes,
    cleans, rewords or removes information. ``data`` is a best-effort
    structured view of the same content (see :class:`ResumeData`); it is
    additive, so the ``text`` field remains the guaranteed-complete payload.
    """

    success: bool = Field(
        default=True,
        description="Always true for a completed extraction.",
        examples=[True],
    )
    fileName: str = Field(
        description="Original name of the uploaded file.",
        examples=["resume.pdf"],
    )
    fileType: str = Field(
        description="Lowercase file extension without the leading dot.",
        examples=["pdf"],
    )
    text: str = Field(
        description="Complete extracted text, exactly as found in the file.",
        examples=["John Doe\nSenior Software Engineer\nMumbai, India"],
    )
    data: ResumeData = Field(
        default_factory=ResumeData,
        description="Structured fields extracted from the text (best-effort).",
    )
