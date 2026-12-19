"""HTTP response models for the job-description parser.

The top-level contract mirrors the resume parser (``success`` / ``fileName`` /
``fileType`` / ``text``) so shared consumers keep working, and adds an
additive ``data`` view of job-description fields. This schema is independent
from the resume schema by design — the two parsers never share models.
"""

from __future__ import annotations

from pydantic import BaseModel, Field


class JobDescriptionData(BaseModel):
    """Structured representation of a parsed job description.

    Extraction is rules-based and deliberately conservative: an uncertain field
    is left ``None`` / empty rather than guessed. Every section that has no
    typed field is preserved verbatim in ``additionalSections``, and the full
    extraction is always available in ``raw_text`` — so no content is dropped.
    """

    jobTitle: str | None = None
    company: str | None = None
    employmentType: str | None = None
    location: str | None = None
    experienceRequired: str | None = None
    educationRequired: str | None = None
    requiredSkills: list[str] = Field(default_factory=list)
    preferredSkills: list[str] = Field(default_factory=list)
    requiredTechnologies: list[str] = Field(default_factory=list)
    responsibilities: list[str] = Field(default_factory=list)
    qualifications: list[str] = Field(default_factory=list)
    niceToHave: list[str] = Field(default_factory=list)
    keywords: list[str] = Field(default_factory=list)
    salary: str | None = None
    benefits: list[str] = Field(default_factory=list)
    additionalSections: dict[str, str] = Field(default_factory=dict)
    raw_text: str = Field(default="")
    page_count: int | None = None
    extracted: bool = Field(default=False)


class JobDescriptionParseResponse(BaseModel):
    """Complete extracted text plus a structured view of a job description.

    ``text`` is returned exactly as extracted — never summarized, cleaned,
    reworded or pruned. ``data`` is a best-effort structured view of the same
    content (see :class:`JobDescriptionData`); the ``text`` field remains the
    guaranteed-complete payload.
    """

    success: bool = Field(
        default=True,
        description="Always true for a completed extraction.",
        examples=[True],
    )
    fileName: str = Field(
        description="Original name of the uploaded file.",
        examples=["job-description.pdf"],
    )
    fileType: str = Field(
        description="Lowercase file extension without the leading dot.",
        examples=["pdf"],
    )
    text: str = Field(
        description="Complete extracted text, exactly as found in the file.",
        examples=["Senior Software Engineer\nAcme Corp\n..."],
    )
    data: JobDescriptionData = Field(
        default_factory=JobDescriptionData,
        description="Structured job-description fields extracted from the text (best-effort).",
    )
