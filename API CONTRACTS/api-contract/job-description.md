# Job Description API

**Contract Version:** `1.0.0`

Job descriptions (JDs) are supplied to the generator either as a pasted text or an uploaded file. The **JD Parser API** extracts a structured profile (title, responsibilities, requirements, skills, keywords) that drives the AI optimization and ATS keyword matching.

## Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `POST` | `/api/job-description/upload` | Bearer | Upload a JD file or text and parse it. |
| `POST` | `/parse/job-description` | `X-API-Key` | **Internal** — JD Parser contract. |

> The canonical Job Description document schema is [`schemas/job-description.schema.json`](./schemas/job-description.schema.json).

---

## 1. `POST /api/job-description/upload`

Provide a job description as **either** a file or pasted text, and receive the parsed JD.

### Request

| Property | Value |
|---|---|
| Method | `POST` |
| URL | `/api/job-description/upload` |
| Auth | Bearer token |
| Content-Type | `multipart/form-data` |

#### Headers

| Header | Required | Value |
|---|---|---|
| `Authorization` | Yes | `Bearer <accessToken>` |
| `Content-Type` | Yes | `multipart/form-data; boundary=…` |
| `Accept` | Yes | `application/json` |
| `Idempotency-Key` | Recommended | Deduplicates retries (24 h). |
| `X-Request-Id` | Recommended | Correlation ID. |

#### Body (multipart fields)

| Field | Type | Required | Rules |
|---|---|---|---|
| `file` | file | Mutually exclusive | PDF/DOCX/TXT, ≤ 5 MB. |
| `text` | string | Mutually exclusive | Raw JD text, 20–50,000 chars. |
| `source` | enum | No | `url` (unused) \| `manual`. Default `manual`. |

**Exactly one of `file` or `text` must be supplied.** If both are present → `422 MUTUALLY_EXCLUSIVE_FIELDS`.

#### Example Request (file)

```bash
curl -X POST "https://api.atsresumegen.com/api/job-description/upload" \
  -H "Authorization: Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9..." \
  -F "file=@/path/to/jd_backend_engineer.pdf;type=application/pdf"
```

#### Example Request (text)

```bash
curl -X POST "https://api.atsresumegen.com/api/job-description/upload" \
  -H "Authorization: Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9..." \
  -F "text=Senior Backend Engineer (Remote) at Acme. 5+ years in Node.js, PostgreSQL..."
```

### Response — `201 Created`

```json
{
  "success": true,
  "jobDescription": {
    "id": "jd_c9d8e7f6a5b4c3d2e1f0",
    "userId": "user_abc123def4567890a",
    "source": "file",
    "fileName": "jd_backend_engineer.pdf",
    "fileType": "application/pdf",
    "rawText": "Senior Backend Engineer (Remote)…",
    "parsed": {
      "title": "Senior Backend Engineer",
      "company": "Acme",
      "location": "Remote",
      "employmentType": "full-time",
      "experienceLevel": "senior",
      "salaryRange": null,
      "summary": "Build and scale the payments platform…",
      "responsibilities": ["Design and own APIs", "Improve reliability"],
      "requirements": ["5+ years in Node.js", "PostgreSQL experience"],
      "skills": [
        { "name": "Node.js", "importance": "critical" },
        { "name": "PostgreSQL", "importance": "critical" },
        { "name": "AWS", "importance": "preferred" }
      ],
      "keywords": ["node.js", "postgresql", "rest api", "distributed systems", "aws"],
      "mustHave": ["Node.js", "PostgreSQL"],
      "niceToHave": ["AWS", "Kubernetes"],
      "educationRequired": null,
      "hardRequirements": 2
    },
    "language": "en",
    "createdAt": "2026-08-08T09:05:00.000Z"
  }
}
```

### Status Codes

| Code | When | `error.code` | Example message |
|---|---|---|---|
| `201` | JD accepted and parsed. | — | — |
| `400` | Neither `file` nor `text` supplied. | `INVALID_REQUEST` | `Provide a "file" or "text" field.` |
| `401` | Missing/invalid token. | `UNAUTHORIZED` | `Authentication required.` |
| `413` | File exceeds 5 MB / text exceeds 50,000 chars. | `FILE_TOO_LARGE` | `Text exceeds the 50,000 character limit.` |
| `415` | Non-multipart request. | `UNSUPPORTED_MEDIA_TYPE` | `Only multipart/form-data is accepted.` |
| `422` | Both fields present, unsupported file type, or unparseable text. | `MUTUALLY_EXCLUSIVE_FIELDS` / `UNSUPPORTED_FILE_TYPE` / `PARSE_ERROR` | `Fields "file" and "text" are mutually exclusive.` |
| `429` | Rate limit exceeded. | `RATE_LIMITED` | `Too many requests. Retry after 30 seconds.` |
| `500` | Internal failure. | `INTERNAL_ERROR` | `An unexpected error occurred.` |

### Validation Rules

1. Exactly one of `file` / `text` required — both or neither is `422`/`400`.
2. `text` length: 20–50,000 chars (`413` if over, `400` if under 20).
3. File types: `pdf`/`docx`/`doc`/`txt`/`png`/`jpg`/`jpeg`/`jfif` ≤ 10 MB.
4. `parsed` fields may be `null` when the JD is sparse; `rawText` is always present.

---

## 2. Internal — `POST /parse/job-description` (JD Parser API)

Consumed **only** by the n8n Master Workflow. Never exposed publicly.

### Request

| Property | Value |
|---|---|
| Method | `POST` |
| URL | `/parse/job-description` |
| Auth | `X-API-Key` |
| Content-Type | `multipart/form-data` |

#### Headers

| Header | Required | Value |
|---|---|---|
| `X-API-Key` | Yes | Shared internal credential (`RESUME_API_KEY`). |
| `Content-Type` | Yes | `multipart/form-data` |
| `X-Request-Id` | Recommended | Correlation ID propagated from the public request. |

#### Body (multipart fields)

| Field | Type | Required | Rules |
|---|---|---|---|
| `file` | file | Yes | `pdf`/`docx`/`doc`/`txt`/`png`/`jpg`/`jpeg`/`jfif`, ≤ 10 MB. |

The field must be named exactly `file`.

The JD Parser accepts **file upload only** — it has no JSON/text endpoint.

When the user pastes JD text, n8n must materialize it into a temporary file and upload it as `multipart/form-data` field `file`.

### Response — `200 OK`

```json
{
  "success": true,
  "fileName": "jd_backend_engineer.pdf",
  "fileType": "pdf",
  "text": "Senior Backend Engineer (Remote) at Acme...",
  "data": {
    "jobTitle": "Senior Backend Engineer",
    "company": "Acme",
    "employmentType": "full-time",
    "location": "Remote",
    "experienceRequired": null,
    "educationRequired": null,
    "requiredSkills": ["Node.js", "PostgreSQL"],
    "preferredSkills": ["AWS", "Kubernetes"],
    "requiredTechnologies": ["Node.js", "PostgreSQL"],
    "responsibilities": ["Design and own APIs"],
    "qualifications": [],
    "niceToHave": [],
    "keywords": ["node.js", "postgresql", "rest api", "aws"],
    "salary": null,
    "benefits": [],
    "additionalSections": {},
    "raw_text": "Senior Backend Engineer (Remote) at Acme...",
    "page_count": null,
    "extracted": false
  }
}
```

- `text` is the complete raw JD text, returned verbatim.
- `data.raw_text` must equal `text`.
- `data` is best-effort structured extraction. An empty or null field does **not** prove the information is absent — always cross-check against `text`.
- `fileType` is the lowercase file extension (e.g. `pdf`), not a MIME type.

### Status Codes

| Code | When | Body |
|---|---|---|
| `200` | Parse succeeded. | — |
| `400` | Missing `file`. | `{"detail": ...}` |
| `401` | Missing/invalid `X-API-Key`. | `{"detail": ...}` |
| `413` | File too large. | `{"detail": ...}` |
| `415` | Unsupported media type. | `{"detail": ...}` |
| `422` | Unreadable/corrupt/unparseable file. | `{"detail": ...}` |
| `429` | Rate limit (parser capacity). | `{"detail": ...}` |
| `500` | Parser failure. | `{"detail": ...}` |

> **Transport errors:** the JD Parser returns FastAPI `{"detail": "..."}` bodies — not the public error envelope. n8n branches on the HTTP status code (see [`errors.md`](./errors.md) §4).
>
> **Pipeline contract:** n8n calls this with a JD file (from `jobDescriptionFile`, or a temporary file materialized from `jobDescriptionText`). The parsed `text` + `data` feed the ATS Keyword Analyzer in [`generation.md`](./generation.md).

---

## Related

- JD document schema: [`schemas/job-description.schema.json`](./schemas/job-description.schema.json)
- Generation pipeline: [`generation.md`](./generation.md)
- Errors: [`errors.md`](./errors.md)
