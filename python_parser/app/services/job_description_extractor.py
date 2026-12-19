"""Heuristic extraction of structured fields from job-description raw text.

This module converts the plain text produced by a format parser into the
structured :class:`~app.schemas.job_description.JobDescriptionData` model.
Extraction is rules-based and deliberately conservative: an uncertain field is
left ``None`` / empty rather than guessed, and every section that has no typed
field is preserved verbatim in ``additionalSections`` so no content is dropped.

It is fully independent from the resume extractor — job-description logic and
resume logic never share schemas, regexes or helpers.
"""

from __future__ import annotations

import re

from app.schemas.job_description import JobDescriptionData

# --------------------------------------------------------------------------- #
# Labeled fields (structured ATS-style postings)
# --------------------------------------------------------------------------- #

_LABELED_FIELDS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "jobTitle",
        re.compile(r"^\s*(?:job\s*title|position\s*title|position|role|title)\s*:\s*(.+)$", re.I),
    ),
    (
        "company",
        re.compile(r"^\s*(?:company|organization|organisation|employer)\s*:\s*(.+)$", re.I),
    ),
    (
        "location",
        re.compile(r"^\s*(?:work\s*location|location)\s*:\s*(.+)$", re.I),
    ),
    (
        "employmentType",
        re.compile(r"^\s*(?:employment\s*type|job\s*type|type)\s*:\s*(.+)$", re.I),
    ),
    (
        "experienceRequired",
        re.compile(r"^\s*experience\s*(?:required)?\s*:\s*(.+)$", re.I),
    ),
    (
        "educationRequired",
        re.compile(r"^\s*education\s*(?:required)?\s*:\s*(.+)$", re.I),
    ),
    (
        "salary",
        re.compile(r"^\s*(?:salary|compensation|pay)\s*:\s*(.+)$", re.I),
    ),
)

# --------------------------------------------------------------------------- #
# Headerless fallback patterns
# --------------------------------------------------------------------------- #

_EMPLOYMENT_TYPE_RE = re.compile(
    r"\b(?:full[- ]?time|part[- ]?time|contract(?:ual)?|internship|"
    r"temporary|freelance|permanent|seasonal)\b",
    re.IGNORECASE,
)

_EXPERIENCE_YEARS_RE = re.compile(
    r"\b\d{1,2}\+?\s*(?:to|[-–—])\s*\d{1,2}\+?\s*(?:\+)?\s*years?\b"
    r"|\b\d{1,2}\+?\s*(?:\+)?\s*years?\b",
    re.IGNORECASE,
)

_EDUCATION_RE = re.compile(
    r"\b(?:bachelor(?:'?s)?(?: degree)?|b\.?s\.?c|b\.?s\.?|b\.?a\.?|b\.?tech|"
    r"master(?:'?s)?(?: degree)?|m\.?s\.?c|m\.?s\.?|m\.?a\.?|m\.?ba|m\.?b\.?a|"
    r"m\.?tech|ph\.?d|doctorate|doctor of|associate(?:'?s)?(?: degree)?|"
    r"high school|post[ -]?graduate|diploma)\b",
    re.IGNORECASE,
)

_SALARY_RE = re.compile(
    r"\$\s?\d{1,3}(?:,\d{3})+(?:\.\d+)?\s*(?:-|–|—|to)\s*"
    r"\$\s?\d{1,3}(?:,\d{3})+(?:\.\d+)?"
    r"(?:\s*(?:per|/)\s*(?:year|yr|annum|month|hour|hr|week))?",
    re.IGNORECASE,
)

_WORK_MODE_RE = re.compile(r"\b(?:remote|hybrid|on[- ]?site|in[- ]?office|in[- ]office)\b", re.IGNORECASE)

_CITY_STATE_RE = re.compile(
    r"\b([A-Z][a-zA-Z]+(?: [A-Z][a-zA-Z]+)*),\s*([A-Z]{2}|[A-Z][a-zA-Z]+)\b"
)

_EMAIL_RE = re.compile(r"\b[\w.+-]+@[\w-]+\.[\w.-]+\b")

# Any line of the form ``Label: value`` for the scalar JD fields. Such lines are
# captured by the labeled-field pass and must never be swallowed by an adjacent
# section body.
_LABELED_LINE_RE = re.compile(
    r"^\s*(?:job\s*title|position\s*title|position|role|title|company|"
    r"organization|organisation|employer|work\s*location|location|"
    r"employment\s*type|job\s*type|type|experience\s*(?:required)?|"
    r"education\s*(?:required)?|salary|compensation|pay)\s*:",
    re.IGNORECASE,
)

_PHONE_RE = re.compile(
    r"(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)?\d{3}[\s.-]?\d{4}\b"
)

_SENIORITY_WORDS = (
    "senior",
    "junior",
    "staff",
    "principal",
    "lead",
    "head",
    "chief",
    "entry[- ]level",
    "mid[- ]level",
    "mid",
    "associate",
)

_ROLE_NOUNS = (
    "engineer",
    "developer",
    "programmer",
    "designer",
    "analyst",
    "consultant",
    "manager",
    "architect",
    "scientist",
    "researcher",
    "intern",
    "director",
    "specialist",
    "administrator",
    "owner",
    "founder",
    "coordinator",
    "representative",
    "assistant",
    "executive",
    "strategist",
    "planner",
    "writer",
    "editor",
    "nurse",
    "teacher",
    "professor",
    "accountant",
    "attorney",
    "lawyer",
    "physician",
    "officer",
    "supervisor",
    "instructor",
    "advisor",
    "trainer",
    "trainee",
    "freelancer",
    "engineerings",
    "data scientist",
    "product manager",
    "sales",
    "marketing",
    "recruiter",
    "talent",
    "operations",
    "finance",
    "support",
    "quality assurance",
    "qa",
)

_TITLE_RE = re.compile(
    r"\b(?:" + "|".join(re.escape(noun) for noun in _ROLE_NOUNS) + r")\b",
    re.IGNORECASE,
)

_SENIORITY_RE = re.compile(
    r"\b(?:" + "|".join(re.escape(word) for word in _SENIORITY_WORDS) + r")\b",
    re.IGNORECASE,
)

# --------------------------------------------------------------------------- #
# Section vocabulary
# --------------------------------------------------------------------------- #

_SECTION_HEADER_WORDS = (
    "about",
    "about us",
    "about the role",
    "about this role",
    "the role",
    "role overview",
    "role summary",
    "job description",
    "job summary",
    "position summary",
    "overview",
    "company overview",
    "company",
    "who we are",
    "our mission",
    "responsibilities",
    "key responsibilities",
    "what you'll do",
    "what you will do",
    "duties",
    "duties and responsibilities",
    "requirements",
    "qualifications",
    "skills & qualifications",
    "skills and qualifications",
    "what we're looking for",
    "what we are looking for",
    "required skills",
    "skills required",
    "preferred skills",
    "nice to have",
    "nice-to-have",
    "bonus points",
    "what would make you stand out",
    "technologies",
    "tech stack",
    "our tech stack",
    "tools",
    "benefits",
    "perks",
    "what we offer",
    "compensation",
    "compensation & benefits",
    "salary",
    "location",
    "employment type",
    "education",
    "experience",
    "equal opportunity",
    "eeo",
    "about the team",
    "the team",
    "how to apply",
)

_HEADER_RE = re.compile(
    r"^\s*(?:[•‣◦⁃·*#\-]\s*)?"
    r"(?:" + "|".join(re.escape(word) for word in _SECTION_HEADER_WORDS) + r")\s*:?\s*$",
    re.IGNORECASE,
)

# Headers whose items land in a typed list field.
_RESPONSIBILITIES_HEADERS = (
    "responsibilities",
    "key responsibilities",
    "what you'll do",
    "what you will do",
    "duties",
    "duties and responsibilities",
)
_QUALIFICATIONS_HEADERS = (
    "qualifications",
    "requirements",
    "skills & qualifications",
    "skills and qualifications",
    "what we're looking for",
    "what we are looking for",
)
_NICE_TO_HAVE_HEADERS = (
    "nice to have",
    "nice-to-have",
    "bonus points",
    "what would make you stand out",
)
_REQUIRED_SKILLS_HEADERS = ("required skills", "skills required")
_PREFERRED_SKILLS_HEADERS = ("preferred skills",)
_TECHNOLOGIES_HEADERS = ("technologies", "tech stack", "our tech stack", "tools")
_BENEFITS_HEADERS = ("benefits", "perks", "what we offer")

# Section headers that feed scalar fields from their (short) bodies.
_SCALAR_SECTION_FIELDS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("location", ("location",)),
    ("employmentType", ("employment type",)),
    ("experienceRequired", ("experience",)),
    ("educationRequired", ("education",)),
    ("salary", ("salary", "compensation")),
)

# Canonical technology name -> compiled pattern (word-bounded, hyphen/space tolerant).
_TECH_VOCABULARY: tuple[str, ...] = (
    "Python",
    "Java",
    "JavaScript",
    "TypeScript",
    "C",
    "C++",
    "C#",
    "Go",
    "Rust",
    "Swift",
    "Kotlin",
    "Ruby",
    "PHP",
    "SQL",
    "HTML",
    "CSS",
    "React",
    "Angular",
    "Vue",
    "Node.js",
    "Django",
    "Flask",
    "FastAPI",
    "Spring",
    "Express",
    "GraphQL",
    "REST",
    "PostgreSQL",
    "MySQL",
    "MongoDB",
    "Redis",
    "Cassandra",
    "DynamoDB",
    "Elasticsearch",
    "Kafka",
    "Docker",
    "Kubernetes",
    "Terraform",
    "Ansible",
    "Jenkins",
    "AWS",
    "Azure",
    "GCP",
    "Linux",
    "Nginx",
    "Git",
    "GitHub",
    "GitLab",
    "Jenkins",
    "Pandas",
    "NumPy",
    "TensorFlow",
    "PyTorch",
    "Scikit-learn",
    "Spark",
    "Hadoop",
    "Airflow",
    "Tableau",
    "Power BI",
    "Excel",
    "Selenium",
    "Cypress",
    "Jest",
    "pytest",
    "Playwright",
    "Kubernetes",
    "Docker Compose",
    "Serverless",
    "Microservices",
    "REST API",
    "RESTful",
    "CI/CD",
    "MLOps",
    "NLP",
    "LLM",
)


def _compile_tech_pattern(name: str) -> re.Pattern[str]:
    """Compile a technology name into a word-bounded, case-insensitive pattern.

    Args:
        name: Technology name from the vocabulary.

    Returns:
        re.Pattern[str]: Compiled search pattern.
    """
    body = r"[\s\-]+".join(re.escape(word) for word in name.split())
    return re.compile(r"(?<![\w])" + body + r"(?![\w])", re.IGNORECASE)


_TECH_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = tuple(
    (name, _compile_tech_pattern(name)) for name in _TECH_VOCABULARY
)

# Words that disqualify a line from being a job title.
_TITLE_BLOCKERS = (
    "salary",
    "compensation",
    "benefits",
    "experience",
    "education",
    "location",
    "responsibilities",
    "qualifications",
    "requirements",
    "summary",
    "about",
    "how to apply",
    "apply",
    "full[- ]?time",
    "part[- ]?time",
)


class JobDescriptionExtractor:
    """Extract structured job-description data from raw text."""

    def extract(self, raw_text: str) -> JobDescriptionData:
        """Parse raw text into a structured :class:`JobDescriptionData` model.

        Args:
            raw_text: Normalised text extracted from a job-description file.

        Returns:
            JobDescriptionData: Structured job description, ``extracted=True``.
        """
        lines = [line.strip() for line in raw_text.splitlines()]
        text = "\n".join(lines)
        non_empty = [line for line in lines if line]

        labeled = self._extract_labeled_fields(non_empty)

        sections = self._split_sections(lines)
        body_by_key = {key: body for key, body in sections}
        typed = self._extract_typed_sections(sections)

        job_title = labeled.get("jobTitle") or self._find_job_title(lines, labeled)
        company = labeled.get("company") or self._find_company(lines, labeled)
        location = labeled.get("location") or self._find_location(text, body_by_key)
        employment_type = labeled.get("employmentType") or self._find_employment_type(
            text, body_by_key
        )
        experience_required = labeled.get("experienceRequired") or self._find_experience(
            text, body_by_key
        )
        education_required = labeled.get("educationRequired") or self._find_education(
            text, body_by_key
        )
        salary = labeled.get("salary") or self._find_salary(text, body_by_key)

        required_skills = typed["requiredSkills"]
        required_technologies = typed["requiredTechnologies"] or self._find_technologies(text)
        keywords = self._build_keywords(
            job_title, required_skills, required_technologies, text
        )

        return JobDescriptionData(
            jobTitle=job_title,
            company=company,
            employmentType=employment_type,
            location=location,
            experienceRequired=experience_required,
            educationRequired=education_required,
            requiredSkills=required_skills,
            preferredSkills=typed["preferredSkills"],
            requiredTechnologies=required_technologies,
            responsibilities=typed["responsibilities"],
            qualifications=typed["qualifications"],
            niceToHave=typed["niceToHave"],
            keywords=keywords,
            salary=salary,
            benefits=typed["benefits"],
            additionalSections=self._build_additional_sections(sections, typed),
            raw_text=raw_text,
            extracted=True,
        )

    # ------------------------------------------------------------------ #
    # Labeled fields
    # ------------------------------------------------------------------ #

    def _extract_labeled_fields(self, lines: list[str]) -> dict[str, str]:
        """Capture ``Label: value`` pairs for the scalar JD fields.

        Args:
            lines: All non-empty lines of the document.

        Returns:
            dict[str, str]: Field name -> cleaned value.
        """
        result: dict[str, str] = {}
        for field, pattern in _LABELED_FIELDS:
            for line in lines:
                match = pattern.match(line)
                if match is None:
                    continue
                value = self._strip_markers(match.group(1))
                if value:
                    result[field] = value[:200]
                    break
        return result

    # ------------------------------------------------------------------ #
    # Headerless fallbacks
    # ------------------------------------------------------------------ #

    def _find_job_title(self, lines: list[str], labeled: dict[str, str]) -> str | None:
        """Detect the job title from the leading lines when not labeled.

        Skips company/location/contact lines and section headers, then returns
        the first line that reads like a job title (has a role noun or a
        seniority marker and looks capitalized and short).

        Args:
            lines: All lines of the document.
            labeled: Labeled fields already captured.

        Returns:
            str | None: The detected title, else ``None``.
        """
        skip = set()
        for field, value in labeled.items():
            if field in {"jobTitle", "company", "location"} and value:
                skip.add(value.lower())

        for line in lines[:12]:
            stripped = line.strip()
            if not stripped:
                continue
            if _is_section_header(stripped):
                continue
            if _is_contact_info_line(stripped):
                continue
            if stripped.lower() in skip:
                continue
            if not self._looks_like_title(stripped):
                continue
            return self._strip_markers(stripped)[:120]
        return None

    def _find_company(self, lines: list[str], labeled: dict[str, str]) -> str | None:
        """Detect the company from an ``About``/``About Us`` section or the lead lines.

        Args:
            lines: All lines of the document.
            labeled: Labeled fields already captured.

        Returns:
            str | None: The detected company, else ``None``.
        """
        skip = set()
        for field, value in labeled.items():
            if field in {"jobTitle", "location"} and value:
                skip.add(value.lower())

        for index, line in enumerate(lines):
            stripped = line.strip()
            lowered = stripped.lower()
            if lowered == "about us" or lowered == "who we are" or lowered == "about the company":
                for candidate in lines[index + 1 : index + 4]:
                    if not candidate:
                        continue
                    cleaned = self._strip_markers(candidate)
                    if self._looks_like_company(cleaned):
                        return cleaned[:120]
            if lowered in {"about", "about the role", "about this role", "the role"}:
                # "About <Company>" lead-in on the same line.
                pass

        # Fallback: a title-case lead line that is not the job title.
        for line in lines[:10]:
            stripped = self._strip_markers(line)
            if not stripped or stripped.lower() in skip:
                continue
            if _is_section_header(stripped):
                continue
            if self._looks_like_company(stripped):
                return stripped[:120]
        return None

    def _find_location(self, text: str, body_by_key: dict[str, list[str]]) -> str | None:
        """Detect location from a ``Location`` section or patterns in the text.

        Args:
            text: The whole document text.
            body_by_key: Typed-section bodies by header key.

        Returns:
            str | None: The detected location, else ``None``.
        """
        body = body_by_key.get("location")
        if body:
            candidate = self._first_clean_line(body)
            if candidate:
                return candidate[:120]

        match = _WORK_MODE_RE.search(text)
        if match is not None:
            return match.group(0)
        match = _CITY_STATE_RE.search(text)
        if match is not None:
            return f"{match.group(1)}, {match.group(2)}"
        return None

    def _find_employment_type(self, text: str, body_by_key: dict[str, list[str]]) -> str | None:
        """Detect employment type from a section or a keyword in the text.

        Args:
            text: The whole document text.
            body_by_key: Typed-section bodies by header key.

        Returns:
            str | None: The detected employment type, else ``None``.
        """
        body = body_by_key.get("employmentType")
        if body:
            candidate = self._first_clean_line(body)
            if candidate:
                return candidate[:80]

        match = _EMPLOYMENT_TYPE_RE.search(text)
        if match is not None:
            # Normalise "Full-time" -> "Full Time", "Onsite" untouched.
            value = match.group(0)
            return re.sub(r"[-]", " ", value, flags=re.IGNORECASE).lower().title()
        return None

    def _find_experience(self, text: str, body_by_key: dict[str, list[str]]) -> str | None:
        """Detect required experience from a section or a ``N years`` pattern.

        Args:
            text: The whole document text.
            body_by_key: Typed-section bodies by header key.

        Returns:
            str | None: The detected experience requirement, else ``None``.
        """
        body = body_by_key.get("experience")
        if body:
            candidate = self._first_clean_line(body)
            if candidate:
                return candidate[:120]

        match = _EXPERIENCE_YEARS_RE.search(text)
        if match is not None:
            return match.group(0).strip()
        return None

    def _find_education(self, text: str, body_by_key: dict[str, list[str]]) -> str | None:
        """Detect required education from a section or degree keywords.

        Args:
            text: The whole document text.
            body_by_key: Typed-section bodies by header key.

        Returns:
            str | None: The detected education requirement, else ``None``.
        """
        body = body_by_key.get("education")
        if body:
            candidate = self._first_clean_line(body)
            if candidate:
                return candidate[:120]

        match = _EDUCATION_RE.search(text)
        if match is not None:
            return match.group(0).strip()
        return None

    def _find_salary(self, text: str, body_by_key: dict[str, list[str]]) -> str | None:
        """Detect salary from a section or a ``$X - $Y`` pattern.

        Args:
            text: The whole document text.
            body_by_key: Typed-section bodies by header key.

        Returns:
            str | None: The detected salary, else ``None``.
        """
        body = body_by_key.get("salary")
        if body:
            candidate = self._first_clean_line(body)
            if candidate:
                return candidate[:120]

        match = _SALARY_RE.search(text)
        if match is not None:
            return match.group(0).strip()
        return None

    def _find_technologies(self, text: str) -> list[str]:
        """Collect technologies from the vocabulary found in the whole text.

        Args:
            text: The whole document text.

        Returns:
            list[str]: Deduplicated technology names in vocabulary order.
        """
        found: list[str] = []
        for name, pattern in _TECH_PATTERNS:
            if pattern.search(text):
                found.append(name)
        return found

    @staticmethod
    def _build_keywords(
        job_title: str | None,
        required_skills: list[str],
        required_technologies: list[str],
        text: str,
    ) -> list[str]:
        """Build a deduplicated keyword list from the title, skills and tech.

        Args:
            job_title: Detected job title.
            required_skills: Required skills already extracted.
            required_technologies: Required technologies already extracted.
            text: The whole document text.

        Returns:
            list[str]: Keywords in first-seen order.
        """
        keywords: list[str] = []
        seen: set[str] = set()

        def add(keyword: str) -> None:
            cleaned = keyword.strip()
            if not cleaned:
                return
            key = cleaned.lower()
            if key in seen:
                return
            seen.add(key)
            keywords.append(cleaned)

        if job_title:
            for word in job_title.split():
                if re.fullmatch(r"[A-Za-z][A-Za-z+.#/-]*", word):
                    add(word)
        for skill in required_skills:
            add(skill)
        for tech in required_technologies:
            add(tech)
        for match in _TITLE_RE.finditer(text):
            add(match.group(0))
        return keywords

    # ------------------------------------------------------------------ #
    # Typed list sections
    # ------------------------------------------------------------------ #

    def _extract_typed_sections(
        self, sections: list[tuple[str, list[str]]]
    ) -> dict[str, list[str]]:
        """Collect bullet/line items from the typed JD sections.

        Args:
            sections: Section pairs from :meth:`_split_sections`.

        Returns:
            dict[str, list[str]]: Field name -> cleaned, deduplicated items.
        """
        result: dict[str, list[str]] = {
            "responsibilities": [],
            "qualifications": [],
            "niceToHave": [],
            "requiredSkills": [],
            "preferredSkills": [],
            "requiredTechnologies": [],
            "benefits": [],
        }
        for key, body in sections:
            if key in _RESPONSIBILITIES_HEADERS:
                result["responsibilities"].extend(self._clean_items(body))
            elif key in _QUALIFICATIONS_HEADERS:
                result["qualifications"].extend(self._clean_items(body))
            elif key in _NICE_TO_HAVE_HEADERS:
                result["niceToHave"].extend(self._clean_items(body))
            elif key in _REQUIRED_SKILLS_HEADERS:
                result["requiredSkills"].extend(self._clean_items(body))
            elif key in _PREFERRED_SKILLS_HEADERS:
                result["preferredSkills"].extend(self._clean_items(body))
            elif key in _TECHNOLOGIES_HEADERS:
                result["requiredTechnologies"].extend(self._clean_items(body))
            elif key in _BENEFITS_HEADERS:
                result["benefits"].extend(self._clean_items(body))
            elif key in {header for _, headers in _SCALAR_SECTION_FIELDS for header in headers}:
                pass  # handled by the scalar finders above
        return {field: self._dedupe(items) for field, items in result.items()}

    def _clean_items(self, body: list[str]) -> list[str]:
        """Clean a section body into individual items.

        A body line may itself hold a comma-separated list (``Python, FastAPI,
        Docker``); such lines are split on commas. Returns the raw items
        (further deduped by the caller).

        Args:
            body: Raw section body lines.

        Returns:
            list[str]: Cleaned, non-empty items.
        """
        items: list[str] = []
        for line in body:
            cleaned = self._strip_markers(line)
            if not cleaned:
                continue
            # A short comma-separated line is a single list, not one long item.
            if cleaned.count(",") >= 1 and len(cleaned) <= 120:
                items.extend(part.strip() for part in cleaned.split(",") if part.strip())
            else:
                items.append(cleaned)
        return items

    @staticmethod
    def _dedupe(items: list[str]) -> list[str]:
        """Deduplicate while preserving first-seen order."""
        seen: set[str] = set()
        result: list[str] = []
        for item in items:
            key = item.lower()
            if key in seen:
                continue
            seen.add(key)
            result.append(item)
        return result

    # ------------------------------------------------------------------ #
    # Section splitter and catch-all
    # ------------------------------------------------------------------ #

    def _split_sections(self, lines: list[str]) -> list[tuple[str, list[str]]]:
        """Split the document into ``(header, body)`` pairs by JD headers.

        Unknown all-caps/title-case headers are boundaries only when
        blank-separated, so an all-caps item inside a list is not mistaken for
        a heading.

        Args:
            lines: All lines of the document.

        Returns:
            list[tuple[str, list[str]]]: Ordered ``(key, body)`` pairs.
        """
        sections: list[tuple[str, list[str]]] = []
        current_key: str | None = None
        current_body: list[str] = []
        prev_blank = True

        for line in lines:
            stripped = line.strip()
            if not stripped:
                prev_blank = True
                continue
            if _LABELED_LINE_RE.match(stripped):
                # A scalar labeled field (``Salary: $X``, ``Location: ...``):
                # it closes any open typed section instead of joining it and is
                # captured separately by the labeled-field pass.
                if current_key is not None:
                    sections.append((current_key, current_body))
                current_key = None
                current_body = []
                prev_blank = False
                continue
            known = _is_section_header(stripped)
            if known or (prev_blank and _is_generic_header(stripped)):
                if current_key is not None:
                    sections.append((current_key, current_body))
                current_key = stripped.lower().rstrip(":.")
                current_body = []
            elif current_key is not None:
                current_body.append(stripped)
            prev_blank = False

        if current_key is not None:
            sections.append((current_key, current_body))
        return sections

    def _build_additional_sections(
        self,
        sections: list[tuple[str, list[str]]],
        typed: dict[str, list[str]],
    ) -> dict[str, str]:
        """Keep every section with no typed field, verbatim.

        Prose sections (``About``, ``Job Description``, ``Equal Opportunity``,
        ``How to Apply``) and genuinely unknown headers all land here, so no
        job-description content is ever dropped.

        Args:
            sections: Section pairs from :meth:`_split_sections`.
            typed: Fields already populated by :meth:`_extract_typed_sections`.

        Returns:
            dict[str, str]: ``{header: body}`` for untyped sections.
        """
        typed_keys = set()
        for group in (
            _RESPONSIBILITIES_HEADERS,
            _QUALIFICATIONS_HEADERS,
            _NICE_TO_HAVE_HEADERS,
            _REQUIRED_SKILLS_HEADERS,
            _PREFERRED_SKILLS_HEADERS,
            _TECHNOLOGIES_HEADERS,
            _BENEFITS_HEADERS,
        ):
            typed_keys.update(group)
        scalar_keys = {header for _, headers in _SCALAR_SECTION_FIELDS for header in headers}

        result: dict[str, str] = {}
        for key, body in sections:
            if key in typed_keys or key in scalar_keys or not body:
                continue
            result[key] = "\n".join(body)
        return result

    # ------------------------------------------------------------------ #
    # Line classifiers
    # ------------------------------------------------------------------ #

    def _looks_like_title(self, line: str) -> bool:
        """Decide whether a line reads like a job title.

        Args:
            line: Candidate line.

        Returns:
            bool: True if the line plausibly holds a job title.
        """
        stripped = line.strip()
        if not stripped or len(stripped) > 60:
            return False
        if _TITLE_RE.search(stripped) or _SENIORITY_RE.search(stripped):
            words = stripped.split()
            if not 1 <= len(words) <= 8:
                return False
            if stripped.isupper() and len(stripped) > 24:
                return True
            capitalized = sum(1 for word in words if word[:1].isupper())
            return capitalized >= len(words) - 1
        return False

    @staticmethod
    def _looks_like_company(line: str) -> bool:
        """Decide whether a line plausibly names a company.

        Args:
            line: Candidate line.

        Returns:
            bool: True if the line looks like an employer name.
        """
        stripped = line.strip()
        if not stripped or len(stripped) > 60:
            return False
        if _is_section_header(stripped):
            return False
        if _is_contact_info_line(stripped):
            return False
        if stripped.endswith((".", "!", "?")):
            return False
        if any(word.lower() in _TITLE_BLOCKERS for word in stripped.split()):
            return False
        if _TITLE_RE.search(stripped) or _SENIORITY_RE.search(stripped):
            return False
        words = stripped.split()
        if not 1 <= len(words) <= 6:
            return False
        if any(char.isdigit() for char in stripped):
            return False
        if _CITY_STATE_RE.search(stripped):
            return False
        if _EMPLOYMENT_TYPE_RE.search(stripped):
            return False
        capitalized = sum(1 for word in words if word[:1].isupper())
        return capitalized >= len(words) - 1

    @staticmethod
    def _first_clean_line(body: list[str]) -> str | None:
        """Return the first cleaned, meaningful line of a section body.

        Args:
            body: Section body lines.

        Returns:
            str | None: The first useful line, else ``None``.
        """
        for line in body:
            cleaned = line.strip()
            if cleaned:
                return cleaned[:120]
        return None

    @staticmethod
    def _strip_markers(text: str) -> str:
        """Remove leading bullets/numbers and trailing punctuation.

        Args:
            text: Raw line.

        Returns:
            str: Cleaned line.
        """
        stripped = text.strip()
        while stripped and stripped[0] in "•◦‣·⁃*#-–—":
            stripped = stripped[1:].lstrip()
        return stripped.strip().rstrip(" \t.,;:")


def _is_section_header(line: str) -> bool:
    """Return True when a line is a recognised job-description section header.

    Args:
        line: Line to test.

    Returns:
        bool: True for headers like ``"Responsibilities"`` or ``"KEY SKILLS:"``.
    """
    return bool(_HEADER_RE.match(line.strip().rstrip(".")))


def _is_generic_header(line: str) -> bool:
    """Return True for unrecognised all-caps section headers.

    Catches one-off JD headers not in the vocabulary (e.g. ``PERKS``,
    ``TEAM``) while rejecting job titles, prose and company names.

    Args:
        line: Line to test.

    Returns:
        bool: True if the line plausibly heads an unknown JD section.
    """
    stripped = line.strip().rstrip(":").rstrip()
    if not stripped:
        return False
    if stripped[0] in "•◦‣·⁃*#":
        return False
    if any(separator in stripped for separator in ("|", "–", "—", ":")):
        return False
    if stripped.endswith((".", "!", "?")):
        return False
    if _is_contact_info_line(stripped):
        return False
    if _TITLE_RE.search(stripped) or _SENIORITY_RE.search(stripped):
        return False
    if _CITY_STATE_RE.search(stripped):
        return False
    if _EMPLOYMENT_TYPE_RE.search(stripped):
        return False
    if _EXPERIENCE_YEARS_RE.search(stripped):
        return False
    if any(char.isdigit() for char in stripped):
        return False
    words = stripped.split()
    letter_words = [word for word in words if any(char.isalpha() for char in word)]
    if not 1 <= len(letter_words) <= 10:
        return False
    if any(len(word) > 14 for word in letter_words):
        return False
    return all(word.isupper() for word in letter_words)


def _is_contact_info_line(line: str) -> bool:
    """Return True when a line carries contact/location details.

    Args:
        line: Line to test.

    Returns:
        bool: True if the line contains an email, phone or ``City, State``.
    """
    stripped = line.strip()
    return bool(
        _EMAIL_RE.search(stripped)
        or _PHONE_RE.search(stripped)
        or _CITY_STATE_RE.search(stripped)
    )
