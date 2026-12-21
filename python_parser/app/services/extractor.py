"""Heuristic extraction of structured fields from resume raw text.

This module converts the plain text produced by a format parser into the
structured :class:`~app.schemas.responses.ResumeData` model. Extraction is
rules-based and deliberately conservative: an uncertain field is left ``None``
rather than guessed. It is not a replacement for a trained NER model, but
covers the common layouts of ATS-friendly resumes (contact block, summary,
skills, education, experience).
"""

from __future__ import annotations

import re

from app.schemas.responses import (
    ContactInfo,
    EducationEntry,
    ExperienceEntry,
    ExtractedLink,
    ResumeData,
)

_URL_RE = re.compile(r"https?://[^\s<>()\[\]\"',;]+", re.IGNORECASE)
_BARE_PROFILE_URL_RE = re.compile(
    r"\b((?:www\.)?(?:linkedin\.com/in/[^\s|,;]+|github\.com/[A-Za-z0-9_.\-]+(?:/[A-Za-z0-9_.\-]+)?))",
    re.IGNORECASE,
)
_PORTFOLIO_HOST_RE = re.compile(
    r"(?:vercel\.app|netlify\.app|github\.io|codebasics\.io/portfolio|behance\.net|"
    r"dribbble\.com|kaggle\.com|linktr\.ee|notion\.site|medium\.com|dev\.to|"
    r"portfolio|personal)",
    re.IGNORECASE,
)
_CERT_HOST_RE = re.compile(
    r"(?:credly\.com|coursera\.org/verify|coursera\.org/account/accomplishments|"
    r"udemy\.com/certificate|codebasics\.io/certificate|nptel\.ac\.in|"
    r"certificates?\.|badgr\.com|accredible\.com)",
    re.IGNORECASE,
)
_PROJECT_LINK_LABEL_RE = re.compile(
    r"^(?:project\s+link|live\s+demo|demo|github|repo|repository|source(?:\s+code)?|"
    r"presentation(?:\s+link)?|slides|deployed|app\s+link|website|web\s+app)$",
    re.IGNORECASE,
)
_LINK_TOKEN_STOPWORDS = frozenset({
    "the", "and", "for", "with", "using", "from", "into", "over", "project", "link",
    "live", "demo", "presentation", "github", "certification", "verify", "credential",
    "certificate", "website", "portfolio", "analysis", "system", "app", "application",
    "web", "data", "tool", "tools", "built", "developed", "created",
})


def _clean_short_link_label(label: str | None, url: str) -> str:
    """Return a short, human-readable anchor label (Option A) for an extracted URL."""
    raw = re.sub(r"[\ue000-\uf8ff\ufffd]", " ", (label or "")).strip()
    raw = re.sub(r"\s+", " ", raw).strip(" |·•–—-")
    low_url = url.lower()
    low_lbl = raw.lower()
    if "linkedin.com" in low_url:
        return "LinkedIn"
    if _CERT_HOST_RE.search(low_url) or "verify credential" in low_lbl or "certification link" in low_lbl:
        return "Verify Credential" if "verify" in low_lbl else "Certificate"
    if "github.com" in low_url:
        if raw and len(raw) <= 24 and not raw.lower().startswith("http") and "github.com" not in low_lbl:
            return raw
        return "GitHub"
    if "presentation" in low_lbl or "powerbi.com/view" in low_url or "docs.google.com/presentation" in low_url:
        return "Presentation Link"
    if "live demo" in low_lbl or "demo" in low_lbl:
        return "Live Demo"
    if "project link" in low_lbl:
        return "Project Link"
    if "portfolio" in low_lbl or "portfolio" in low_url:
        return "Portfolio"
    if raw and not raw.lower().startswith("http") and len(raw) <= 28 and "/" not in raw:
        return raw
    return "Website"


def _is_github_profile_url(url: str) -> bool:
    m = re.match(r"^https?://(?:www\.)?github\.com/([^/?#]+)/?(?:[?#].*)?$", url.strip(), re.I)
    return bool(m and m.group(1).lower() not in {"topics", "features", "explore", "orgs", "settings"})


def _is_github_repo_url(url: str) -> bool:
    m = re.match(r"^https?://(?:www\.)?github\.com/([^/?#]+)/([^/?#]+)", url.strip(), re.I)
    return bool(m and m.group(2).lower() not in {"", "followers", "following", "repositories", "stars"})


def _link_tokens(text: str | None) -> set[str]:
    if not text:
        return set()
    return {
        tok
        for tok in re.findall(r"[a-z0-9]+", text.lower())
        if len(tok) >= 3 and tok not in _LINK_TOKEN_STOPWORDS
    }

_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")

_PHONE_RE = re.compile(
    r"(?<![\d.])"
    r"(?:\+?\d{1,3}[\s.-]?)?"
    r"(?:\(\d{2,5}\)[\s.-]?)?"
    r"\d{2,5}(?:[\s.-]?\d{2,5}){1,3}"
    r"(?:\s*(?:ext|x|#)\s*\d{1,5})?"
    r"(?![\d.])",
    re.IGNORECASE,
)

_LOCATION_RE = re.compile(r"\b([A-Z][a-zA-Z]+(?: [A-Z][a-zA-Z]+)*)\s*,\s*([A-Z]{2}|[A-Z][a-zA-Z]+)\b")

_TECH_LOCATION_STOPWORDS = frozenset({
    "sql", "python", "java", "javascript", "typescript", "html", "css", "react", "node",
    "mongodb", "mysql", "postgresql", "postgres", "redis", "docker", "kubernetes", "aws",
    "azure", "gcp", "flask", "django", "fastapi", "git", "github", "pandas", "numpy",
    "tableau", "power", "excel", "tensorflow", "pytorch", "sklearn", "opencv", "c++",
    "api", "apis", "rest", "graphql", "linux", "firebase", "supabase", "bootstrap",
    "tailwind", "express", "spring", "selenium", "postman", "streamlit", "dbt", "etl",
})

_PROGRAMMING_LANG_REJECTION = frozenset({
    "java", "javascript", "typescript", "python", "c", "c++", "c#", "go", "golang", "rust",
    "sql", "html", "html5", "css", "css3", "react", "react.js", "reactjs", "node.js",
    "nodejs", "express", "express.js", "mongodb", "mysql", "postgresql", "aws", "azure",
    "gcp", "git", "github", "postman", "docker", "kubernetes", "bootstrap", "tailwind",
    "flask", "django", "fastapi", "frontend", "backend", "databases", "tools", "cloud",
    "foundations", "vs", "code", "bash", "shell", "php", "ruby", "swift", "kotlin",
})

_NON_DEGREE_PHRASES_RE = re.compile(
    r"master\s+of\s+ceremonies|training\s+associate|sales\s+associate|research\s+associate|associate\s+engineer|associate\s+software",
    re.IGNORECASE,
)

_ACTION_VERB_LINE_STARTERS = frozenset({
    "engineered", "developed", "built", "designed", "implemented", "created",
    "analyzed", "analysed", "optimized", "optimised", "integrated", "managed",
    "delivered", "conducted", "worked", "assisted", "supported", "led",
    "collaborated", "visualized", "visualised", "identified", "executed",
    "drive", "drove", "performed", "coordinated", "contributed", "served",
    "achieved", "automated", "architected", "deployed", "launched", "reduced",
    "increased", "improved", "streamlined", "simplified", "mentored", "selected",
    "working", "processed", "structured", "maintained", "participate", "continue",
})

_YEAR_RE = re.compile(r"(?:19|20)\d{2}")
_MONTH_RE = re.compile(
    r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|"
    r"jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)",
    re.IGNORECASE,
)
_DATE_RANGE_RE = re.compile(
    rf"\b{_MONTH_RE.pattern}?\s*(?:19|20)\d{{2}}\s*(?:-|–|—|to|/)\s*"
    rf"{_MONTH_RE.pattern}?\s*(?:(?:19|20)\d{{2}}|present|current|now)\b",
    re.IGNORECASE,
)

# Inline ``Label:`` lines inside a parent section (e.g. an
# ``ADDITIONAL INFORMATION`` block). They mark the boundaries of one sub-list
# so ``Languages:`` / ``Certifications:`` / ``Awards/Activities:`` each yield
# their own items instead of running together.
_SUBLABEL_RE = re.compile(
    r"^\s*(?:languages?|certifications?|certificates?|licenses?|licences?|"
    r"awards?|achievements?|honou?rs?|distinctions?|scholarships?|fellowships?|"
    r"publications?|papers?|patents?|memberships?|organizations?|"
    r"volunteer(?:ing)?|community service|social service|interests?|hobbies?|"
    r"strengths?|additional skills?|activities?|co-curricular|extracurricular|"
    r"courses?|training|declaration)"
    r"[^:]*:",
    re.IGNORECASE,
)

_SECTION_HEADER_WORDS = (
    "summary",
    "professional summary",
    "profile",
    "professional profile",
    "objective",
    "career objective",
    "education",
    "academic background",
    "work experience",
    "professional experience",
    "employment history",
    "professional background",
    "experience",
    "technical skills",
    "technical stack",
    "tech stack",
    "key skills",
    "core expertise",
    "expertise",
    "skills",
    "core competencies",
    "key implementations",
    "key projects",
    "selected projects",
    "academic projects",
    "personal projects",
    "projects",
    "project",
    "projects & research",
    "project experience",
    "internships",
    "internship",
    "research experience",
    "research",
    "certifications",
    "certificates",
    "credentials",
    "licenses",
    "licences",
    "awards & certifications",
    "certifications & awards",
    "achievements",
    "awards",
    "leadership & activities",
    "leadership & achievements",
    "relevant coursework",
    "coursework",
    "honours",
    "honors",
    "distinctions",
    "scholarships",
    "fellowships",
    "publications",
    "papers",
    "patents",
    "conferences",
    "talks",
    "presentations",
    "speaking",
    "thesis",
    "dissertation",
    "languages",
    "interests",
    "hobbies",
    "references",
    "volunteering",
    "volunteer",
    "volunteer experience",
    "volunteer work",
    "community service",
    "community engagement",
    "social service",
    "social responsibility",
    "activities",
    "extra-curricular",
    "extracurricular activities",
    "co-curricular",
    "memberships",
    "membership",
    "professional memberships",
    "organizations",
    "professional affiliations",
    "affiliations",
    "courses",
    "coursework",
    "training",
    "trainings",
    "strengths",
    "personal qualities",
    "additional information",
    "declaration",
    "acknowledgements",
    "acknowledgement",
    "open source",
)

_HEADER_RE = re.compile(
    r"^\s*(?:[•‣◦⁃·*#\-]\s*)?"
    r"(?:" + "|".join(re.escape(word) for word in _SECTION_HEADER_WORDS) + r")\s*:?\s*$",
    re.IGNORECASE,
)

# Section keys that are fully extracted into typed fields. Every other section
# produced by ``_split_sections`` is preserved verbatim in ``additional_sections``
# so no resume content is dropped.
_TYPED_SECTION_KEYS = frozenset(
    {
        "summary",
        "professional summary",
        "profile",
        "professional profile",
        "objective",
        "career objective",
        "education",
        "academic background",
        "work experience",
        "professional experience",
        "employment history",
        "professional background",
        "experience",
        "technical skills",
        "technical stack",
        "tech stack",
        "key skills",
        "skills",
        "core competencies",
        "core expertise",
        "expertise",
        "projects",
        "project",
        "key implementations",
        "key projects",
        "selected projects",
        "academic projects",
        "personal projects",
        "projects & research",
        "project experience",
        "internships",
        "internship",
        "research experience",
        "research",
        "certifications",
        "certificates",
        "credentials",
        "licenses",
        "licences",
        "awards & certifications",
        "certifications & awards",
        "achievements",
        "awards",
        "honours",
        "honors",
        "distinctions",
        "scholarships",
        "publications",
        "papers",
        "languages",
        "interests",
        "hobbies",
        "references",
        "volunteering",
        "volunteer",
        "volunteer experience",
        "volunteer work",
        "community service",
        "community engagement",
        "social service",
        "social responsibility",
    }
)

_DEGREE_RE = re.compile(
    r"\b(?:"
    r"bachelor(?:'?s)?|b\.?s\.?c|b\.?s\.?|b\.?a\.?|b\.?eng|b\.?tech|b\.?com|b\.?e\.?|"
    r"master(?:'?s)?|m\.?s\.?c|m\.?s\.?|m\.?a\.?|m\.?ba|m\.?b\.?a|m\.?eng|m\.?tech|"
    r"m\.?phil|executive mba|ph\.?d|doctorate|doctor of|associate(?:'?s)?|"
    r"high school|post[ -]?graduate|pre[ -]?university|p\.?u\.?c|"
    r"diploma|degree"
    r")\b",
    re.IGNORECASE,
)

_INSTITUTION_RE = re.compile(
    r"\b(?:university|college|institute|academy|school|polytechnic|technikum)\b",
    re.IGNORECASE,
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
    "lead",
    "specialist",
    "administrator",
    "head",
    "owner",
    "founder",
    "co-founder",
    "coordinator",
    "associate",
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
)

_TITLE_RE = re.compile(
    r"\b(?:" + "|".join(re.escape(noun) for noun in _ROLE_NOUNS) + r")\b", re.IGNORECASE
)

_BULLET_CHARS = frozenset("•◦‣·⁃*-–")

_NAME_STOPWORDS = frozenset(
    {"resume", "curriculum vitae", "cv", "résumé", "career summary", "curriculum"}
)

# Canonical skill name -> compiled case-insensitive pattern. Word boundaries
# are emulated with lookarounds so skills containing non-word characters
# (C#, C++, .NET, CI/CD) still match correctly.
_SKILL_VOCABULARY: tuple[str, ...] = (
    # Programming languages.
    "Python",
    "Java",
    "JavaScript",
    "TypeScript",
    "C",
    "C++",
    "C#",
    "Golang",
    "Rust",
    "Swift",
    "Kotlin",
    "Ruby",
    "PHP",
    "SQL",
    "HTML",
    "CSS",
    "Scala",
    "Perl",
    "MATLAB",
    "Bash",
    "PowerShell",
    "Dart",
    "Groovy",
    "Objective-C",
    "Haskell",
    "Elixir",
    "Clojure",
    "VBA",
    # Frameworks and libraries.
    "React",
    "Angular",
    "Vue",
    "Next.js",
    "Nuxt",
    "Svelte",
    "Django",
    "Flask",
    "FastAPI",
    "Spring",
    "Spring Boot",
    "Express",
    "Node.js",
    "Laravel",
    "Ruby on Rails",
    "Rails",
    "ASP.NET",
    ".NET",
    "jQuery",
    "Bootstrap",
    "Tailwind CSS",
    "Redux",
    "GraphQL",
    "REST",
    # Databases.
    "PostgreSQL",
    "Postgres",
    "MySQL",
    "MariaDB",
    "MongoDB",
    "Redis",
    "SQLite",
    "Oracle",
    "Cassandra",
    "DynamoDB",
    "Elasticsearch",
    "Kafka",
    "RabbitMQ",
    "Neo4j",
    "ClickHouse",
    "Snowflake",
    "BigQuery",
    "Redshift",
    "Microsoft SQL Server",
    # Cloud and DevOps.
    "AWS",
    "Azure",
    "Google Cloud",
    "GCP",
    "Docker",
    "Kubernetes",
    "Terraform",
    "Ansible",
    "Jenkins",
    "GitHub Actions",
    "GitLab CI",
    "CI/CD",
    "Linux",
    "Nginx",
    "Prometheus",
    "Grafana",
    "OpenShift",
    "Serverless",
    "AWS Lambda",
    "Amazon S3",
    "EC2",
    # Data, ML and AI.
    "Pandas",
    "NumPy",
    "Scikit-learn",
    "TensorFlow",
    "PyTorch",
    "Keras",
    "Machine Learning",
    "Deep Learning",
    "NLP",
    "Natural Language Processing",
    "LLM",
    "LangChain",
    "Spark",
    "Apache Spark",
    "Hadoop",
    "Airflow",
    "dbt",
    "Tableau",
    "Power BI",
    "Excel",
    "Statistics",
    "A/B Testing",
    "Jupyter",
    "RAG",
    "MLOps",
    "Data Analysis",
    "Data Engineering",
    "Data Visualization",
    "Computer Vision",
    "Generative AI",
    "Prompt Engineering",
    # Tools.
    "Git",
    "GitHub",
    "GitLab",
    "Bitbucket",
    "Jira",
    "Confluence",
    "VS Code",
    "IntelliJ",
    "Eclipse",
    "Postman",
    "Figma",
    "Slack",
    "Docker Compose",
    "PyCharm",
    "Selenium",
    "Cypress",
    "Jest",
    "pytest",
    "Playwright",
    "Webpack",
    "Vite",
    "npm",
    "Yarn",
    "Maven",
    "Gradle",
    "SVN",
    "Trello",
    "Notion",
    # Soft skills.
    "Leadership",
    "Communication",
    "Teamwork",
    "Collaboration",
    "Problem Solving",
    "Project Management",
    "Agile",
    "Scrum",
    "Kanban",
    "Product Management",
    "Stakeholder Management",
    "Mentoring",
    "Time Management",
    "Critical Thinking",
    "Adaptability",
    "Customer Service",
)


def _compile_skill_pattern(skill: str) -> re.Pattern[str]:
    """Compile a skill name into a word-bounded, case-insensitive pattern.

    Args:
        skill: Skill name from the vocabulary.

    Returns:
        re.Pattern[str]: Compiled search pattern.
    """
    body = r"[\s\-]+".join(re.escape(word) for word in skill.split())
    return re.compile(r"(?<![\w])" + body + r"(?![\w])", re.IGNORECASE)


_SKILL_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = tuple(
    (skill, _compile_skill_pattern(skill)) for skill in _SKILL_VOCABULARY
)


_INLINE_BULLET_SPLIT_RE = re.compile(r"(?<=[^\n])\s*([\uf0b7\uf0a7\uf0d8\uf076•◦‣⁃])\s+")
_PUA_BULLET_GLYPHS_RE = re.compile(r"[\uf0b7\uf0a7\uf0d8\uf076\uf0fc\uf02d]")


class ResumeExtractor:
    """Extract structured resume data from raw text."""

    def extract(self, raw_text: str, links: list[dict] | None = None) -> ResumeData:
        """Parse raw text into a structured :class:`ResumeData` model.

        Args:
            raw_text: Normalised text extracted from a resume document.
            links: Optional embedded hyperlinks extracted from PDF/DOCX annotations.

        Returns:
            ResumeData: Structured resume with ``extracted=True``.
        """
        # Split inline Wingdings / Unicode bullets onto separate lines for extraction
        # while keeping ``raw_text`` verbatim in the returned payload.
        normalized = _PUA_BULLET_GLYPHS_RE.sub("\n• ", raw_text)
        normalized = _INLINE_BULLET_SPLIT_RE.sub(r"\n\1 ", normalized)
        lines = [line.strip() for line in normalized.splitlines()]
        text = "\n".join(lines)
        non_empty = [line for line in lines if line]

        extracted_links = self._normalize_extracted_links(links or [], non_empty)
        contact = self._extract_contact(non_empty[:10])
        self._apply_links_to_contact(contact, extracted_links)
        summary = self._extract_summary(lines)
        skills = self._extract_skills(text, lines)
        education = self._extract_education(lines)
        experience = self._extract_experience(lines)

        sections = self._split_sections(lines)
        projects = self._extract_projects(lines)
        self._apply_links_to_projects(projects, extracted_links)
        certifications = self._extract_certifications(lines)
        languages = self._extract_languages(lines)
        publications = self._extract_publications(lines)
        awards = self._extract_awards(lines)
        volunteering = self._extract_volunteering(lines)
        interests = self._extract_interests(lines)
        references = self._extract_references(lines)
        additional_sections = self._build_additional_sections(sections)

        return ResumeData(
            contact=contact,
            summary=summary,
            skills=skills,
            education=education,
            experience=experience,
            projects=projects,
            certifications=certifications,
            languages=languages,
            publications=publications,
            awards=awards,
            volunteering=volunteering,
            interests=interests,
            references=references,
            additional_sections=additional_sections,
            links=extracted_links,
            raw_text=raw_text,
            extracted=True,
        )

    @staticmethod
    def _normalize_extracted_links(raw_links: list[dict], non_empty_lines: list[str]) -> list[ExtractedLink]:
        """Validate embedded links and also pick up plain-text URLs from header lines."""
        out: list[ExtractedLink] = []
        seen: set[tuple[str, str]] = set()

        def _add(label: str | None, url: str, page: int = 1, context: str | None = None) -> None:
            clean_url = (url or "").strip().rstrip(".,;)")
            if not re.match(r"^https?://\S+$", clean_url, re.IGNORECASE):
                return
            short_label = _clean_short_link_label(label, clean_url)
            # Deduplicate regional/www variants (e.g. in.linkedin.com vs www.linkedin.com)
            norm_url = re.sub(
                r"^https?://(?:www\.|[a-z]{2}\.)?linkedin\.com/",
                "https://linkedin.com/",
                clean_url.lower(),
            ).rstrip("/")
            key = (norm_url, short_label.lower())
            if key in seen:
                return
            seen.add(key)
            out.append(
                ExtractedLink(
                    label=short_label,
                    url=clean_url,
                    page=max(1, int(page or 1)),
                    context=(context or "").strip()[:260] or None,
                )
            )

        for item in raw_links:
            if not isinstance(item, dict):
                continue
            _add(
                str(item.get("label") or ""),
                str(item.get("url") or ""),
                int(item.get("page") or 1),
                str(item.get("context") or "") or None,
            )

        # Pick up plain-text URLs visible in the document (e.g. "linkedin.com/in/foo")
        header_sample = "\n".join(non_empty_lines[:10])
        for m in _URL_RE.finditer(header_sample):
            _add(None, m.group(0), 1, header_sample[:200])
        for m in _BARE_PROFILE_URL_RE.finditer(header_sample):
            bare = m.group(1).strip().rstrip(".,;)")
            full = bare if bare.lower().startswith("http") else f"https://{bare}"
            _add(None, full, 1, header_sample[:200])

        return out

    @staticmethod
    def _apply_links_to_contact(contact: ContactInfo, links: list[ExtractedLink]) -> None:
        """Assign LinkedIn, GitHub profile, Portfolio/Website, and extra header links."""
        used_urls: set[str] = set()
        for lk in links:
            low = lk.url.lower()
            lbl = lk.label.lower()
            if not contact.linkedin and "linkedin.com" in low:
                contact.linkedin = lk.url
                used_urls.add(lk.url)
            elif not contact.github and _is_github_profile_url(lk.url):
                contact.github = lk.url
                used_urls.add(lk.url)
            elif (
                not contact.website
                and not _CERT_HOST_RE.search(low)
                and not _is_github_repo_url(lk.url)
                and lbl not in {"live demo", "demo", "project link", "presentation link", "slides", "repo", "repository"}
                and (lbl in {"portfolio", "website", "personal site"} or _PORTFOLIO_HOST_RE.search(low))
            ):
                contact.website = lk.url
                used_urls.add(lk.url)

        # Keep any extra non-project, non-cert header/profile links on contact.links
        for lk in links:
            if lk.url in used_urls:
                continue
            low = lk.url.lower()
            if _CERT_HOST_RE.search(low) or _is_github_repo_url(lk.url):
                continue
            if _PROJECT_LINK_LABEL_RE.match(lk.label) and lk.label.lower() not in {"portfolio", "website"}:
                continue
            if lk.page == 1 and lk.label.lower() in {"portfolio", "website", "kaggle", "medium", "behance", "dribbble", "scholar", "blog"}:
                contact.links.append(lk)
                used_urls.add(lk.url)

    @staticmethod
    def _apply_links_to_projects(projects: list[ExperienceEntry], links: list[ExtractedLink]) -> None:
        """Attach embedded project/demo/repo/presentation links to matching projects."""
        if not projects or not links:
            return

        project_links = [
            lk
            for lk in links
            if not _CERT_HOST_RE.search(lk.url.lower())
            and "linkedin.com" not in lk.url.lower()
            and not _is_github_profile_url(lk.url)
            and (
                _is_github_repo_url(lk.url)
                or _PROJECT_LINK_LABEL_RE.match(lk.label)
                or bool(re.search(r"vercel\.app|netlify\.app|onrender\.com|powerbi\.com/view", lk.url, re.I))
            )
            and lk.label.lower() not in {"portfolio"}
        ]
        if not project_links:
            return

        proj_tokens = [
            (_link_tokens(f"{p.title or ''} {p.description or ''}"), p)
            for p in projects
        ]

        for lk in project_links:
            # Match by URL slug + context overlap against project title/description
            lk_tok = _link_tokens(f"{lk.context or ''} {lk.url}")
            best_score = 0
            best_proj: ExperienceEntry | None = None
            for p_tok, proj in proj_tokens:
                if not p_tok:
                    continue
                overlap = len(lk_tok & p_tok)
                # Boost exact title substring inside context
                title_low = (proj.title or "").lower().strip()
                if title_low and len(title_low) >= 6 and title_low in (lk.context or "").lower():
                    overlap += 5
                if overlap > best_score:
                    best_score = overlap
                    best_proj = proj
            if best_proj is not None and best_score >= 1:
                if not any(existing.url == lk.url for existing in best_proj.links):
                    best_proj.links.append(lk)
                if not best_proj.url:
                    best_proj.url = lk.url

    # ------------------------------------------------------------------ #
    # Contact block (name, email, phone, location)
    # ------------------------------------------------------------------ #

    def _extract_contact(self, lines: list[str]) -> ContactInfo:
        """Extract contact fields from the top of the document.

        Args:
            lines: The first non-empty lines of the resume.

        Returns:
            ContactInfo: Contact fields, each possibly ``None``.
        """
        contact = ContactInfo()
        joined = "\n".join(lines)

        email_match = _EMAIL_RE.search(joined)
        if email_match is not None:
            contact.email = email_match.group(0)

        phone = self._find_phone(joined)
        if phone is not None:
            contact.phone = phone

        # Only inspect header lines BEFORE the first section header for location
        # so skill lists like "Matplotlib, Seaborn" or "Notebook, Google" never match.
        header_lines: list[str] = []
        for ln in lines:
            if _is_section_header(ln):
                break
            header_lines.append(ln)
        header_text = "\n".join(header_lines) if header_lines else joined

        for match in _LOCATION_RE.finditer(header_text):
            p1, p2 = match.group(1).strip(), match.group(2).strip()
            combined_low = f"{p1} {p2}".lower()
            if any(tok in _TECH_LOCATION_STOPWORDS for tok in re.split(r"[\s/&]+", combined_low)):
                continue
            contact.location = f"{p1}, {p2}"
            break

        contact.name = self._find_name(lines)
        return contact

    def _find_phone(self, text: str) -> str | None:
        """Return the first phone-like candidate, or ``None``.

        Args:
            text: Text to search.

        Returns:
            str | None: The matched phone number if one is plausible.
        """
        for match in _PHONE_RE.finditer(text):
            candidate = match.group(0).strip()
            if self._is_plausible_phone(candidate):
                return candidate
        return None

    @staticmethod
    def _is_plausible_phone(candidate: str) -> bool:
        """Reject numeric noise (years, zip codes) as phone numbers.

        Args:
            candidate: Raw regex match.

        Returns:
            bool: True if the candidate looks like a phone number.
        """
        digits = re.sub(r"\D", "", candidate)
        if not 7 <= len(digits) <= 15:
            return False
        # A number with no formatting at all (no +, (), -, .) is only accepted
        # in common bare lengths: 10-digit Indian mobile, 11 with leading 0,
        # 12-13 with a country code prefix.
        if not re.search(r"[()+\-.]", candidate) and len(digits) not in (10, 11, 12, 13):
            return False
        # Reject year / date ranges such as "2022-2026" or "2022 - 2026".
        if re.fullmatch(r"(?:19|20)\d{2}\s*[\-–—/.]\s*(?:19|20)\d{2}", candidate):
            return False
        return True

    def _find_name(self, lines: list[str]) -> str | None:
        """Heuristically detect the candidate's name in the header block.

        Args:
            lines: The first non-empty lines of the resume.

        Returns:
            str | None: The detected name, or ``None``.
        """
        for line in lines[:8]:
            if self._is_name_candidate(line):
                return self._strip_markers(line)
        return None

    @staticmethod
    def _is_name_candidate(line: str) -> bool:
        """Score whether a line is a person's name.

        Args:
            line: A candidate header line.

        Returns:
            bool: True if the line plausibly holds a name.
        """
        stripped = line.strip()
        if not stripped or _is_section_header(stripped):
            return False
        if _EMAIL_RE.search(stripped) or _PHONE_RE.search(stripped):
            return False
        if _LOCATION_RE.search(stripped):
            return False
        if stripped.lower() in _NAME_STOPWORDS:
            return False
        if len(stripped) > 60:
            return False
        words = stripped.split()
        if not 1 <= len(words) <= 5:
            return False
        if any(re.search(r"\d", word) for word in words):
            return False
        for word in words:
            if not re.fullmatch(r"[A-Za-z]+(?:['.\-][A-Za-z]+)*\.?", word):
                return False
        capitalized = sum(1 for word in words if word[:1].isupper())
        return capitalized >= len(words) - 1

    # ------------------------------------------------------------------ #
    # Summary
    # ------------------------------------------------------------------ #

    def _extract_summary(self, lines: list[str]) -> str | None:
        """Extract the summary from an explicit header or a header-less layout.

        When no ``SUMMARY``/``PROFILE``/``OBJECTIVE`` header exists, falls back
        to the prose paragraph between the contact block and the first section
        header — a common layout in template-based resumes.

        Args:
            lines: All lines of the resume.

        Returns:
            str | None: The summary body, truncated to 500 characters.
        """
        # Collect every summary-family section so a later ``OBJECTIVE`` or
        # ``PROFILE`` block is not dropped when an explicit ``SUMMARY`` exists.
        parts: list[str] = []
        for header in (
            "summary",
            "professional summary",
            "profile",
            "professional profile",
            "objective",
            "career objective",
        ):
            section = _slice_section(lines, (header,))
            if section:
                parts.append(" ".join(section))
        if parts:
            body = re.sub(r"\s+", " ", " ".join(parts)).strip(" .-:")
            return body[:500] or None

        # Header-less fallback: prose sitting between the contact block
        # (name, title, email/phone/location) and the first section header.
        first_header = next(
            (index for index, line in enumerate(lines) if _is_section_header(line)),
            None,
        )
        if first_header is None:
            return None

        start = 0
        saw_contact = False
        lead_budget = 3  # name + title + possible subtitle
        while start < first_header:
            line = lines[start].strip()
            if not line:
                start += 1
                continue
            if _is_contact_info_line(line):
                saw_contact = True
                start += 1
                continue
            if not saw_contact and lead_budget > 0 and _looks_like_lead_line(line):
                lead_budget -= 1
                start += 1
                continue
            break

        body_lines = [line for line in lines[start:first_header] if line.strip()]
        if not body_lines:
            return None
        body = re.sub(r"\s+", " ", " ".join(body_lines)).strip(" .-:")
        return body[:500] or None

    # ------------------------------------------------------------------ #
    # Skills
    # ------------------------------------------------------------------ #

    def _extract_skills(self, text: str, lines: list[str]) -> list[str]:
        """Collect skills by matching the vocabulary against the text.

        Args:
            text: The whole resume text.
            lines: All lines of the resume.

        Returns:
            list[str]: Deduplicated skill names in vocabulary order.
        """
        found: list[str] = []
        for label, pattern in _SKILL_PATTERNS:
            if pattern.search(text):
                found.append(label)

        section = _slice_section(
            lines,
            (
                "skills",
                "technical skills",
                "technical stack",
                "tech stack",
                "key skills",
                "core competencies",
                "core expertise",
                "expertise",
            ),
        )
        if section:
            section_text = " ".join(section)
            for label, pattern in _SKILL_PATTERNS:
                if pattern.search(section_text) and label not in found:
                    found.append(label)
        return found

    # ------------------------------------------------------------------ #
    # Education
    # ------------------------------------------------------------------ #

    def _extract_education(self, lines: list[str]) -> list[EducationEntry]:
        """Extract education records from lines containing degree keywords.

        Args:
            lines: All lines of the resume.

        Returns:
            list[EducationEntry]: Up to five deduplicated records.
        """
        entries: list[EducationEntry] = []
        seen: set[tuple[str, str]] = set()

        for index, line in enumerate(lines):
            if _NON_DEGREE_PHRASES_RE.search(line):
                continue
            degree_match = _DEGREE_RE.search(line)
            if degree_match is None:
                continue

            degree = self._clean_degree(line, degree_match)
            # An institution on the same line only counts when it appears after
            # the degree phrase ("B.Sc. ..., University of X"), not inside it
            # ("Pre-University Course").
            if _INSTITUTION_RE.search(line[degree_match.end() :]):
                institution = self._institution_from_remainder(line, degree_match.end())
            else:
                institution = self._find_institution(lines, index)

            field_of_study = self._field_from_remainder(line, degree, institution)
            if field_of_study and degree and field_of_study.lower() in degree.lower():
                field_of_study = None

            dates = self._find_dates_near(lines, index)

            entry = EducationEntry(
                institution=institution,
                degree=degree,
                field_of_study=field_of_study,
                dates=dates,
            )
            key = (entry.institution or "", entry.degree or "")
            if key in seen:
                continue
            seen.add(key)
            entries.append(entry)
            if len(entries) >= 5:
                break

        return entries

    def _find_institution(self, lines: list[str], index: int) -> str | None:
        """Look for an institution name near a degree line.

        Args:
            lines: All lines of the resume.
            index: Index of the degree line.

        Returns:
            str | None: The institution line if found, else ``None``.
        """
        for offset in (-1, 1, -2, 2):
            candidate_index = index + offset
            if not 0 <= candidate_index < len(lines):
                continue
            candidate = lines[candidate_index]
            if _INSTITUTION_RE.search(candidate):
                return self._strip_markers(candidate)
        return None

    @staticmethod
    def _clean_degree(line: str, degree_match: re.Match[str]) -> str:
        """Produce a concise degree label from the degree keyword onwards.

        Args:
            line: The education line.
            degree_match: The degree-keyword match.

        Returns:
            str: A clean degree label such as ``"B.Sc. Computer Science"``.
        """
        head = line[: degree_match.end()].strip()
        # Re-attach the trailing period of an abbreviation such as "B.Sc."
        # that the keyword pattern cannot consume before its word boundary.
        if head and head[-1] != "." and line[degree_match.end() :].startswith("."):
            head += "."
        tail = line[degree_match.end() :].lstrip(" .,:–—|/")
        cut = re.split(r"[,;|]", tail)[0].strip()
        combined = f"{head} {cut}".strip()
        if len(combined) > 90:
            combined = head
        cleaned = ResumeExtractor._strip_markers(combined)
        return cleaned or head

    def _institution_from_remainder(self, line: str, start: int) -> str:
        """Extract the institution when it shares the degree line.

        Args:
            line: The education line.
            start: Index right after the degree keyword match.

        Returns:
            str: The institution portion of the line.
        """
        remainder = line[start:].lstrip(" .,:–—|/")
        institution_match = _INSTITUTION_RE.search(remainder)
        if institution_match is not None:
            after = remainder[institution_match.start() :]
            part = re.split(r",|(?:(?:19|20)\d{2})", after)[0]
            return self._strip_markers(part)
        if len(remainder) < 3:
            return self._strip_markers(line)
        return self._strip_markers(remainder)

    @staticmethod
    def _field_from_remainder(line: str, degree: str, institution: str | None) -> str | None:
        """Extract a field of study from the text after the degree phrase.

        Args:
            line: The education line.
            degree: The full cleaned degree phrase, removed from the line.
            institution: Detected institution, removed if it appears again.

        Returns:
            str | None: The field of study if it looks meaningful.
        """
        remainder = line.replace(degree, "", 1)
        if institution:
            remainder = remainder.replace(institution, "")
        remainder = _DATE_RANGE_RE.sub(" ", remainder)
        remainder = _YEAR_RE.sub(" ", remainder)
        remainder = remainder.lstrip(" .,:–—|/()")
        institution_cut = _INSTITUTION_RE.search(remainder)
        if institution_cut is not None:
            remainder = remainder[: institution_cut.start()]

        words = [
            word.strip(" .,;:()") for word in remainder.split() if re.search(r"[A-Za-z&]", word)
        ]
        if words and words[0].lower() in {"of", "in", "the", "and", "at"}:
            words = words[1:]
        if not words:
            return None
        return " ".join(words)[:120]

    def _find_dates_near(self, lines: list[str], index: int) -> str | None:
        """Return a date or date range from the degree line or its neighbours.

        Args:
            lines: All lines of the resume.
            index: Index of the degree line.

        Returns:
            str | None: The matched date text, else ``None``.
        """
        for offset in (0, -1, -2, 1, 2):
            candidate_index = index + offset
            if not 0 <= candidate_index < len(lines):
                continue
            dates = self._find_dates(lines[candidate_index])
            if dates is not None:
                return dates
        return None

    @staticmethod
    def _find_dates(line: str) -> str | None:
        """Return the first date range or year found in a line.

        Args:
            line: Text to search.

        Returns:
            str | None: The matched date text, else ``None``.
        """
        range_match = _DATE_RANGE_RE.search(line)
        if range_match is not None:
            return range_match.group(0)
        year_match = _YEAR_RE.search(line)
        if year_match is not None:
            return year_match.group(0)
        return None

    # ------------------------------------------------------------------ #
    # Experience
    # ------------------------------------------------------------------ #

    def _extract_experience(self, lines: list[str]) -> list[ExperienceEntry]:
        """Extract work-experience records from title-like lines.

        Args:
            lines: All lines of the resume.

        Returns:
            list[ExperienceEntry]: Up to six deduplicated records.
        """
        # Prefer true work-experience / internship sections FIRST so a page-1
        # PROJECTS block never shadows a page-2 INTERNSHIP section.
        section = _slice_section(
            lines,
            (
                "work experience",
                "professional experience",
                "employment history",
                "professional background",
                "experience",
                "internships",
                "internship",
            ),
        )
        if section is None:
            section = _slice_section(
                lines,
                (
                    "projects",
                    "projects & research",
                    "project experience",
                    "research experience",
                    "research",
                ),
            )
        if section is not None:
            return self._entries_from_lines(section, restrict=False)
        return self._entries_from_lines([line for line in lines if line], restrict=True)

    def _extract_projects(self, lines: list[str]) -> list[ExperienceEntry]:
        """Extract project records from a dedicated projects section.

        Projects live under headers like ``PROJECTS & RESEARCH`` (which also
        hold internships, hence the shared entry builder). The same entries
        remain in ``experience``; this field gives consumers a dedicated view.

        Args:
            lines: All lines of the resume.

        Returns:
            list[ExperienceEntry]: Up to six deduplicated project records.
        """
        section = _slice_section(
            lines,
            (
                "projects",
                "project",
                "key projects",
                "selected projects",
                "academic projects",
                "personal projects",
                "key implementations",
                "projects & research",
                "project experience",
                "research experience",
                "research",
            ),
        )
        if section is None:
            return []
        # Numbered project blocks (e.g. "1. Smart Vision Assistance System")
        numbered_re = re.compile(r"^\d{1,2}\.\s+\S+")
        if sum(1 for ln in section if numbered_re.match(ln.strip())) >= 2:
            numbered_entries: list[ExperienceEntry] = []
            cur_title: str | None = None
            cur_body: list[str] = []
            cur_dates: str | None = None
            for raw_line in section:
                s = raw_line.strip()
                if not s or _is_section_header(s):
                    continue
                if numbered_re.match(s):
                    if cur_title:
                        numbered_entries.append(
                            ExperienceEntry(
                                company=None,
                                title=cur_title,
                                dates=cur_dates,
                                description="\n".join(cur_body)[:1200] or None,
                            )
                        )
                    cur_title = re.sub(r"^\d{1,2}\.\s+", "", s).strip()
                    cur_body = []
                    cur_dates = self._find_dates(cur_title)
                elif cur_title:
                    if cur_dates is None:
                        cur_dates = self._find_dates(s)
                    cur_body.append(self._strip_markers(s))
            if cur_title:
                numbered_entries.append(
                    ExperienceEntry(
                        company=None,
                        title=cur_title,
                        dates=cur_dates,
                        description="\n".join(cur_body)[:1200] or None,
                    )
                )
            if numbered_entries:
                return numbered_entries[:8]
        entries = self._entries_from_lines(section, restrict=False)
        if entries:
            return entries
        # Fallback for bullet-headed projects ("Lost and Found Website\n• Designed...")
        # or concise bullet-list sections (e.g. KEY IMPLEMENTATIONS).
        bullet_entries: list[ExperienceEntry] = []
        seen_names: set[str] = set()
        current_title: str | None = None
        current_bullets: list[str] = []
        def _flush():
            if current_title and current_title.lower() not in seen_names:
                seen_names.add(current_title.lower())
                bullet_entries.append(
                    ExperienceEntry(
                        company=None,
                        title=current_title,
                        dates=None,
                        description="\n".join(current_bullets)[:1200] or None,
                    )
                )

        for raw_line in section:
            s = raw_line.strip()
            if not s or _is_section_header(s):
                continue
            is_bullet = s[0] in {"•", "◦", "*", "·", "–", "-", "‣"} or bool(re.match(r"^(?:About|Result|Tools)\s*:", s, re.I))
            cleaned = self._strip_markers(s)
            if not cleaned:
                continue
            if is_bullet and current_title:
                current_bullets.append(cleaned)
            elif not is_bullet and len(cleaned) <= 120:
                _flush()
                current_title = cleaned
                current_bullets = []
            elif len(cleaned) <= 160:
                current_title = cleaned
                _flush()
                current_title = None
                current_bullets = []
        _flush()
        return bullet_entries[:8]

    def _entries_from_lines(self, candidates: list[str], restrict: bool) -> list[ExperienceEntry]:
        """Build experience/project records from title-like candidate lines.

        Args:
            candidates: Lines to scan for job/project titles and their bodies.
            restrict: When True (no section was found) titles need extra
                signals such as a year or separator.

        Returns:
            list[ExperienceEntry]: Up to six deduplicated records.
        """
        entries: list[ExperienceEntry] = []
        seen: set[tuple[str, str]] = set()
        index = 0
        count = len(candidates)

        while index < count:
            line = candidates[index]
            if not self._is_title_line(line, restrict):
                index += 1
                continue

            # Handle "Company  Location" on the line directly ABOVE "Role (Full-Time)  Dates"
            next_line = candidates[index + 1] if index + 1 < count else ""
            swapped_company: str | None = None
            if (
                next_line
                and not _TITLE_RE.search(re.sub(r"\([^)]*\)", "", line))
                and self._find_dates(line) is None
                and _TITLE_RE.search(re.sub(r"\([^)]*\)", "", next_line))
                and self._find_dates(next_line) is not None
            ):
                swapped_company = self._clean_company(line)
                line = next_line
                index += 1

            title, inline_company, inline_dates = self._parse_title_line(line)
            if swapped_company and not inline_company:
                inline_company = swapped_company
            body: list[str] = []
            index += 1
            while index < count:
                body_line = candidates[index]
                if _is_section_header(body_line):
                    break
                # A "Company | Location | Date" line directly under a bare title belongs
                # to the current entry's metadata rather than starting a new entry.
                stripped_parens = re.sub(r"\([^)]*\)", "", body_line)
                is_company_date_meta = (
                    len(body) == 0
                    and inline_dates is None
                    and "|" in stripped_parens
                    and self._find_dates(body_line) is not None
                    and not _TITLE_RE.search(stripped_parens)
                )
                if not is_company_date_meta and self._is_title_line(body_line, restrict):
                    break
                body.append(body_line)
                index += 1

            entry = self._build_experience_entry(title, inline_company, inline_dates, body)
            if entry is None:
                continue
            key = (entry.title or "", entry.company or "")
            if key in seen:
                continue
            seen.add(key)
            entries.append(entry)
            if len(entries) >= 6:
                break

        return entries

    # ------------------------------------------------------------------ #
    # Additional sections (certifications, languages, publications, ...)
    # ------------------------------------------------------------------ #

    def _extract_certifications(self, lines: list[str]) -> list[str]:
        """Collect certification/credential items.

        Handles both a real ``CERTIFICATIONS`` section, combined headers like
        ``Awards & Certifications``, and inline ``Certifications:`` labels.
        """
        raw_items = self._collect_inline_items(
            lines,
            re.compile(
                r"^\s*(?:awards?\s*&\s*)?(?:certifications?|certificates?|licenses?|licences?|credentials?)\b",
                re.IGNORECASE,
            ),
            split_commas=False,
        )
        cleaned_items: list[str] = []
        for item in raw_items:
            if re.match(r"^(?:issued\s+on:|credential\b|verify\s+credential|certification\s+link)", item, re.IGNORECASE):
                continue
            item = re.sub(r"\s+(?:verify\s+credential|certification\s+link)\s*$", "", item, flags=re.IGNORECASE).strip()
            if item:
                cleaned_items.append(item)
        return cleaned_items

    def _extract_languages(self, lines: list[str]) -> list[str]:
        """Collect human spoken languages, excluding programming-language skill lists."""
        raw_items = self._collect_inline_items(
            lines,
            re.compile(r"^\s*languages?\b", re.IGNORECASE),
            split_commas=True,
        )
        out: list[str] = []
        for item in raw_items:
            low = item.lower().strip()
            if any(tok in _PROGRAMMING_LANG_REJECTION for tok in re.split(r"[\s:/&]+", low)):
                continue
            if ":" in item:
                continue
            out.append(item)
        return out

    def _extract_publications(self, lines: list[str]) -> list[str]:
        """Collect publications/papers, each item kept whole.

        Args:
            lines: All lines of the resume.

        Returns:
            list[str]: Deduplicated publication entries.
        """
        return self._collect_inline_items(
            lines,
            re.compile(r"^\s*(?:publications?|papers?|articles?)\b", re.IGNORECASE),
            split_commas=False,
        )

    def _extract_awards(self, lines: list[str]) -> list[str]:
        """Collect awards/achievements/honours items.

        Args:
            lines: All lines of the resume.

        Returns:
            list[str]: Deduplicated award entries.
        """
        return self._collect_inline_items(
            lines,
            re.compile(
                r"^\s*(?:awards?|achievements?|honou?rs?|distinctions?|scholarships?)\b",
                re.IGNORECASE,
            ),
            split_commas=False,
        )

    def _extract_volunteering(self, lines: list[str]) -> list[str]:
        """Collect volunteering / community-service items.

        Args:
            lines: All lines of the resume.

        Returns:
            list[str]: Deduplicated volunteer entries.
        """
        return self._collect_inline_items(
            lines,
            re.compile(
                r"^\s*(?:volunteer(?:ing)?|community service|community engagement|"
                r"social service|social responsibility)\b",
                re.IGNORECASE,
            ),
            split_commas=False,
        )

    def _extract_interests(self, lines: list[str]) -> list[str]:
        """Collect interests/hobbies, allowing comma-separated lists.

        Args:
            lines: All lines of the resume.

        Returns:
            list[str]: Deduplicated interests.
        """
        return self._collect_inline_items(
            lines,
            re.compile(r"^\s*(?:interests?|hobbies?)\b", re.IGNORECASE),
            split_commas=True,
        )

    def _extract_references(self, lines: list[str]) -> list[str]:
        """Collect reference entries (names or "Available upon request").

        Args:
            lines: All lines of the resume.

        Returns:
            list[str]: Deduplicated reference entries.
        """
        return self._collect_inline_items(
            lines,
            re.compile(r"^\s*references?\b", re.IGNORECASE),
            split_commas=False,
        )

    def _collect_inline_items(
        self, lines: list[str], label_re: re.Pattern[str], split_commas: bool
    ) -> list[str]:
        """Collect items under a headed section or an inline ``Label:`` line.

        ``active`` switches on when a line matches ``label_re`` — either as a
        section header or as a ``_SUBLABEL_RE`` label (whose colon value is
        captured) — and switches off at the next sibling label or section
        header. This single path covers both layouts: a real ``CERTIFICATIONS``
        section, and the ``ADDITIONAL INFORMATION`` block with inline labels.

        Args:
            lines: All lines of the resume.
            label_re: Compiled pattern matching the wanted section/label.
            split_commas: Split multi-item lines on commas.

        Returns:
            list[str]: Cleaned, deduplicated items.
        """
        items: list[str] = []
        active = False
        prev_blank = True
        for line in lines:
            stripped = line.strip()
            if not stripped:
                prev_blank = True
                continue
            # Generic headers only stop a list when blank-separated, so an
            # all-caps item ("AWS SOLUTIONS ARCHITECT") stays in the list.
            is_boundary = _is_section_header(stripped) or (
                prev_blank and _is_generic_section_header(stripped)
            )
            if is_boundary:
                active = bool(label_re.match(stripped))
            elif _SUBLABEL_RE.match(stripped):
                if label_re.match(stripped):
                    active = True
                    value = stripped.split(":", 1)[1].strip()
                    if value:
                        items.append(value)
                else:
                    active = False
            elif active:
                items.append(stripped)
            prev_blank = False
        return self._finalize_items(items, split_commas)

    @staticmethod
    def _finalize_items(items: list[str], split_commas: bool) -> list[str]:
        """Clean, optionally comma-split, and deduplicate list items.

        Args:
            items: Raw collected lines.
            split_commas: Split multi-item lines on commas.

        Returns:
            list[str]: Cleaned items in first-seen order.
        """
        cleaned: list[str] = []
        for item in items:
            value = ResumeExtractor._strip_markers(item)
            if not value:
                continue
            if split_commas:
                for part in value.split(","):
                    part = part.strip()
                    if part:
                        cleaned.append(part)
            else:
                cleaned.append(value)
        seen: set[str] = set()
        result: list[str] = []
        for value in cleaned:
            key = value.lower()
            if key in seen:
                continue
            seen.add(key)
            result.append(value)
        return result

    # ------------------------------------------------------------------ #
    # Section splitter and catch-all
    # ------------------------------------------------------------------ #

    def _split_sections(self, lines: list[str]) -> list[tuple[str, list[str]]]:
        """Split the document into ``(header, body)`` sections.

        Known vocabulary headers are boundaries anywhere. Unrecognised
        all-caps/title-case headers are boundaries only after the leading
        name/title/contact block, so ``ARCHIT TEJAS NEVAGI`` is never mistaken
        for a section.

        Args:
            lines: All lines of the resume.

        Returns:
            list[tuple[str, list[str]]]: Ordered ``(key, body)`` pairs.
        """
        sections: list[tuple[str, list[str]]] = []
        current_key: str | None = None
        current_body: list[str] = []
        preamble = True
        prev_blank = True  # top of document counts as blank-separated

        for line in lines:
            stripped = line.strip()
            if not stripped:
                prev_blank = True
                continue
            known = _is_section_header(stripped)
            if preamble:
                if known:
                    preamble = False
                elif _is_contact_info_line(stripped) or _looks_like_lead_line(stripped):
                    prev_blank = False
                    continue
                else:
                    preamble = False
                    if current_key is None:
                        prev_blank = False
                        continue
            if _SUBLABEL_RE.match(stripped):
                # Inline "Label:" line (Languages:, Certifications:, ...) inside
                # a parent section — keep it in the body rather than opening a
                # new section; the typed extractors still read it.
                if current_key is not None:
                    current_body.append(stripped)
                prev_blank = False
                continue
            # Unknown headers only split when blank-separated; an all-caps item
            # like "ACM SIGOPS" in a list is not preceded by a blank line.
            if known or (prev_blank and _is_generic_section_header(stripped)):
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

    def _build_additional_sections(self, sections: list[tuple[str, list[str]]]) -> dict[str, str]:
        """Keep every section that has no typed field, verbatim.

        Sections without a dedicated extractor (e.g. ``ACKNOWLEDGEMENTS``,
        ``MEMBERSHIPS``, ``PATENTS``) are preserved here so no resume content
        is ever dropped.

        Args:
            sections: Section pairs from :meth:`_split_sections`.

        Returns:
            dict[str, str]: ``{header: body}`` for untyped sections.
        """
        result: dict[str, str] = {}
        for key, body in sections:
            if key in _TYPED_SECTION_KEYS or not body:
                continue
            result[key] = "\n".join(body)
        return result

    def _is_title_line(self, line: str, restrict: bool) -> bool:
        """Decide whether a line starts a job entry.

        Args:
            line: Candidate line.
            restrict: When True (no experience section found) require extra
                signals such as a year or separator.

        Returns:
            bool: True if the line looks like a job title.
        """
        stripped = line.strip()
        if not stripped or _is_section_header(stripped):
            return False
        if stripped and stripped[0] in {"•", "◦", "*", "·", "–", "-", "‣", "["}:
            return False
        # Skip plain un-prefixed prose/bullet sentences starting with action verbs
        if "|" not in stripped and "–" not in stripped and "—" not in stripped:
            first_word = stripped.split()[0].rstrip(",.:;").lower()
            if first_word in _ACTION_VERB_LINE_STARTERS:
                return False
        # Allow longer project/role headers when separated by "|" and containing a year
        has_pipe_date = "|" in stripped and bool(_YEAR_RE.search(stripped))
        max_len = 135 if has_pipe_date else 85
        max_words = 22 if has_pipe_date else 13
        if len(stripped) > max_len or len(stripped.split()) > max_words:
            return False
        # A bare date line (e.g. "(2023–Present)") is not a title.
        date = ResumeExtractor._find_dates(stripped)
        if date is not None and stripped.strip("() \t") == date:
            return False
        if restrict:
            return bool(_TITLE_RE.search(stripped)) and (
                _YEAR_RE.search(stripped) or "|" in stripped or " at " in stripped.lower()
            )
        # Non-restrict (a known section was found): a line is a title when it
        # has a role noun OR uses a title separator — the latter covers
        # project/internship entries like "Type — Project Name".
        return bool(_TITLE_RE.search(stripped)) or any(
            separator in stripped for separator in ("|", "–", "—")
        )

    @staticmethod
    def _parse_title_line(line: str) -> tuple[str, str | None, str | None]:
        """Split a job-title line into title, company and dates.

        Handles the layouts ``Title | Company | Dates``, ``Title | Dates``,
        ``Title at Company``, and project-style entries such as
        ``Company — Role Intern`` or ``Type — Project Name``. When a role noun
        appears in a later part (rather than the first), that later part is the
        title and everything before it is the company. When no part contains a
        role noun (a pure project line), the line is kept whole as the title.

        Args:
            line: Raw job-title line.

        Returns:
            tuple[str, str | None, str | None]: ``(title, company, dates)``.
        """
        stripped = ResumeExtractor._strip_markers(line)
        if any(separator in stripped for separator in ("|", "–", "—")):
            parts = [part.strip() for part in re.split(r"[|–—]", stripped)]
        elif re.search(r"\s+at\s+", stripped, re.IGNORECASE):
            parts = [
                part.strip()
                for part in re.split(r"\s+at\s+", stripped, maxsplit=1, flags=re.IGNORECASE)
            ]
        else:
            parts = [stripped]

        role_indexes = [index for index, part in enumerate(parts) if _TITLE_RE.search(part)]
        if not role_indexes:
            # Project-style line: no role noun anywhere, keep it whole.
            title = stripped
            company: str | None = None
            dates = ResumeExtractor._find_dates(stripped)
            if dates is not None:
                bare_title = title.rstrip(" )")
                if bare_title.endswith(dates):
                    title = bare_title[: -len(dates)].rstrip(" (")
            return title, company, dates

        # Prefer the FIRST role-bearing part as the title. For "Company — Role"
        # style entries the role part is later, so everything before it becomes
        # the company.
        role_index = role_indexes[0]
        title = parts[role_index]
        remaining = parts[:role_index] + parts[role_index + 1 :]

        company: str | None = None
        dates: str | None = None
        for part in remaining:
            found_dates = ResumeExtractor._find_dates(part)
            if found_dates is not None and dates is None:
                dates = found_dates
            elif company is None:
                company = ResumeExtractor._clean_company(part)

        # A right-aligned date can share the title line (PDF layouts): pull it
        # off the end of the title so it becomes the entry's dates field.
        title_dates = ResumeExtractor._find_dates(title)
        if title_dates is not None and dates is None:
            bare_title = title.rstrip(" )")
            if bare_title.endswith(title_dates):
                dates = title_dates
                title = bare_title[: -len(title_dates)].rstrip(" (")
        return title, company, dates

    def _build_experience_entry(
        self,
        title: str,
        company: str | None,
        dates: str | None,
        body: list[str],
    ) -> ExperienceEntry | None:
        """Assemble an experience entry, filling gaps from the body lines.

        Args:
            title: Cleaned job title.
            company: Company parsed inline, if any.
            dates: Dates parsed inline, if any.
            body: Lines following the title line.

        Returns:
            ExperienceEntry | None: The built entry.
        """
        if not title:
            return None

        # When a body line looks like "Media Computer Education, Belagavi | June 2023 – Present",
        # pull the company part before the separator instead of dropping the line blindly.
        if company is None:
            for line in body:
                if "|" in line and self._find_dates(line):
                    left = line.split("|", 1)[0].strip()
                    if left and len(left) <= 80:
                        company = ResumeExtractor._clean_company(left)
                        break
        if company is None:
            company = self._find_company_in_body(body)
        if dates is None:
            dates = self._find_leading_dates_in_body(body)
            if dates is None:
                dates = self._find_dates_in_body(body)

        remaining: list[str] = []
        for line in body:
            stripped_line = line.strip()
            if company and company in stripped_line and (
                stripped_line == company or (dates and dates in stripped_line)
            ):
                continue
            if dates and dates in stripped_line and len(stripped_line.split()) <= 10:
                continue
            if company and stripped_line.startswith(company) and dates and dates in stripped_line:
                continue
            remaining.append(line)

        description_parts: list[str] = []
        for line in remaining:
            cleaned = self._strip_markers(line)
            if not cleaned or cleaned in description_parts:
                continue
            # Skip stray date-only lines that leaked into the body.
            date = self._find_dates(cleaned)
            if date is not None and cleaned.strip("() \t") == date:
                continue
            # Skip stray company/location-only header lines
            if company and cleaned.rstrip(" ,|") == company:
                continue
            description_parts.append(cleaned)

        return ExperienceEntry(
            company=company,
            title=title,
            dates=dates,
            description="\n".join(description_parts)[:2000] or None,
        )

    @staticmethod
    def _find_company_in_body(body: list[str]) -> str | None:
        """Return the first company-like line in a body, if any.

        Args:
            body: Lines following a job title.

        Returns:
            str | None: The company line if found, else ``None``.
        """
        for line in body:
            if ResumeExtractor._looks_like_company(line):
                return ResumeExtractor._clean_company(line)
        return None

    @staticmethod
    def _find_dates_in_body(body: list[str]) -> str | None:
        """Return the first date found in a body, if any.

        Args:
            body: Lines following a job title.

        Returns:
            str | None: The matched date text, else ``None``.
        """
        for line in body:
            found = ResumeExtractor._find_dates(line)
            if found is not None:
                return found
        return None

    @staticmethod
    def _find_leading_dates_in_body(body: list[str]) -> str | None:
        """Return the last of a leading run of date-only body lines.

        Text-exported resumes group right-aligned dates into a clump after the
        preceding titles. For such layouts the final date before the first
        description line belongs to the current entry.

        Args:
            body: Lines following a job title.

        Returns:
            str | None: The last leading date, else ``None``.
        """
        if not body:
            return None
        leading: list[str] = []
        for line in body:
            stripped = line.strip()
            date = ResumeExtractor._find_dates(stripped)
            if date is None:
                break
            # Accept only lines that are just the date (plus surrounding parens).
            if stripped.strip("() \t") == date:
                leading.append(date)
            else:
                break
        return leading[-1] if leading else None

    @staticmethod
    def _looks_like_company(line: str) -> bool:
        """Filter out dates, bullets, contacts and long lines as companies.

        Args:
            line: Candidate company line.

        Returns:
            bool: True if the line plausibly names an employer.
        """
        stripped = line.strip()
        if not stripped or len(stripped) > 70:
            return False
        if stripped[0] in "-–—•◦":
            return False
        if stripped.endswith("."):
            return False
        if len(stripped.split()) > 6:
            return False
        if _DATE_RANGE_RE.search(stripped) or _YEAR_RE.search(stripped):
            return False
        if _EMAIL_RE.search(stripped) or _PHONE_RE.search(stripped):
            return False
        return True

    @staticmethod
    def _clean_company(line: str) -> str:
        """Strip bullets and separators from a company line.

        Args:
            line: Raw company line.

        Returns:
            str: Cleaned company name.
        """
        cleaned = ResumeExtractor._strip_markers(line)
        for separator in ("|", "–", "—"):
            if separator in cleaned:
                cleaned = cleaned.split(separator)[0].strip()
        return cleaned

    # ------------------------------------------------------------------ #
    # Shared helpers
    # ------------------------------------------------------------------ #

    @staticmethod
    def _strip_markers(text: str) -> str:
        """Remove leading bullets/numbers and trailing punctuation.

        Args:
            text: Raw line.

        Returns:
            str: Cleaned line.
        """
        stripped = text.strip()
        while stripped and stripped[0] in _BULLET_CHARS:
            stripped = stripped[1:].lstrip()
        return stripped.strip().rstrip(" \t.,;:")


def _is_section_header(line: str) -> bool:
    """Return True when a line is a recognised section header.

    Args:
        line: Line to test.

    Returns:
        bool: True for headers like ``"SUMMARY"`` or ``"Work Experience:"``.
    """
    return bool(_HEADER_RE.match(line.strip().rstrip(".")))


def _is_generic_section_header(line: str) -> bool:
    """Return True for unrecognised all-caps/title-case section headers.

    Catches one-off sections such as ``ACKNOWLEDGEMENTS``, ``MEMBERSHIPS`` or
    ``PATENTS`` that are not in the known vocabulary. The checks are
    deliberately conservative: lines that look like job titles, names, dates,
    bullets, contact details or prose are rejected so they are never mistaken
    for section boundaries.

    Args:
        line: Line to test.

    Returns:
        bool: True if the line plausibly heads an unknown section.
    """
    stripped = line.strip().rstrip(":").rstrip()
    if not stripped:
        return False
    if stripped[0] in _BULLET_CHARS:
        return False
    # Job-title / project separators and colon labels ("NPTEL: ...") are not
    # headers; a trailing colon was already removed above.
    if any(separator in stripped for separator in ("|", "–", "—", ":")):
        return False
    if stripped.endswith((".", "!", "?")):
        return False
    if _EMAIL_RE.search(stripped) or _PHONE_RE.search(stripped):
        return False
    if _LOCATION_RE.search(stripped):
        return False
    if _TITLE_RE.search(stripped):
        return False
    if _YEAR_RE.search(stripped) or _DATE_RANGE_RE.search(stripped):
        return False
    if any(char.isdigit() for char in stripped):
        return False
    words = stripped.split()
    letter_words = [word for word in words if any(char.isalpha() for char in word)]
    if not 1 <= len(letter_words) <= 10:
        return False
    if any(len(word) > 14 for word in letter_words):
        return False
    # Only all-caps lines are treated as unknown headers. Title-case lines are
    # too often item names ("ACM Member", "Golden Gate Club") rather than
    # headings; common title-case headings are covered by the known vocabulary.
    return all(word.isupper() for word in letter_words)


def _is_contact_info_line(line: str) -> bool:
    """Return True when a line carries contact details (email/phone/location).

    Args:
        line: Line to test.

    Returns:
        bool: True if the line contains an email, phone, or ``City, State``.
    """
    stripped = line.strip()
    return bool(
        _EMAIL_RE.search(stripped) or _PHONE_RE.search(stripped) or _LOCATION_RE.search(stripped)
    )


def _looks_like_lead_line(line: str) -> bool:
    """Return True for name/title-style lines in the contact block.

    A lead line is short, has no sentence-ending punctuation, and is written
    in all-caps or title-case — matching ``ARCHIT TEJAS NEVAGI`` or
    ``GENERATIVE AI & ML INTERN`` but not a sentence of prose.

    Args:
        line: Line to test.

    Returns:
        bool: True if the line reads like a name or job title.
    """
    stripped = line.strip()
    words = stripped.split()
    letter_words = [word for word in words if any(char.isalpha() for char in word)]
    if not 1 <= len(letter_words) <= 10:
        return False
    if stripped.endswith((".", "!", "?")):
        return False
    if any(len(word) > 12 for word in letter_words):
        return False
    all_caps = all(word.isupper() for word in letter_words)
    title_case = all(word[:1].isupper() for word in letter_words)
    return all_caps or title_case


def _slice_section(lines: list[str], headers: tuple[str, ...]) -> list[str] | None:
    """Return the body of a section, or ``None`` if the section is absent.

    A section body is everything between its header and the next section
    header, with blank lines removed.

    Args:
        lines: All lines of the resume.
        headers: Accepted header names for this section.

    Returns:
        list[str] | None: Non-empty body lines, or ``None``.
    """
    header_re = re.compile(
        r"^\s*(?:[•‣◦⁃·*#\-]\s*)?"
        r"(?:" + "|".join(re.escape(header) for header in headers) + r")\s*:?\s*$",
        re.IGNORECASE,
    )
    start = next(
        (index for index, line in enumerate(lines) if header_re.match(line.strip())),
        None,
    )
    if start is None:
        return None

    body: list[str] = []
    for line in lines[start + 1 :]:
        if _is_section_header(line):
            break
        if line.strip():
            body.append(line.strip())
    return body
