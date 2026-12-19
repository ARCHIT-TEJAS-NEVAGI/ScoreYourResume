# Resume API

**Contract Version:** `1.0.0`

Source resumes (the user's original CV) are uploaded, parsed, stored, listed, fetched, and deleted. Parsing is performed by the **Resume Parser API**, invoked by the n8n Master Workflow.

## Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `POST` | `/api/resume/upload` | Bearer | Upload and parse a resume file. |
| `GET` | `/api/resume/{resumeId}` | Bearer | Fetch a single resume (with parsed data). |
| `DELETE` | `/api/resume/{resumeId}` | Bearer | Delete a resume. |
| `GET` | `/api/resume/history` | Bearer | List the user's resumes. *(See [`history.md`](./history.md).)* |
| `POST` | `/parse` | `X-API-Key` | **Internal** — Resume Parser contract. |

### Accepted File Types

The Resume Parser accepts these formats (extension after magic-byte validation):

| Type | Extensions | Max size |
|---|---|---|
| PDF | `pdf` | 10 MB |
| Word | `docx`, `doc` | 10 MB |
| Text | `txt` | 10 MB |
| Image (OCR) | `png`, `jpg`, `jpeg`, `jfif` | 10 MB |

> The canonical Resume document schema is [`schemas/resume.schema.json`](./schemas/resume.schema.json).

---

## 1. `POST /api/resume/upload`

Upload a resume file, trigger parsing, and return the resume document.

### Request

| Property | Value |
|---|---|
| Method | `POST` |
| URL | `/api/resume/upload` |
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
| `file` | file | Yes | The resume file. `pdf`/`docx`/`doc`/`txt`/`png`/`jpg`/`jpeg`/`jfif`. ≤ 10 MB. |
| `fileName` | string | No | Override display name. Max 255 chars. Defaults to the uploaded file name. |

> Only `multipart/form-data` is accepted (`415` otherwise). The field must be named exactly `file`.

#### Example Request

```bash
curl -X POST "https://api.atsresumegen.com/api/resume/upload" \
  -H "Authorization: Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9..." \
  -H "Accept: application/json" \
  -F "file=@/path/to/archit_resume.pdf;type=application/pdf" \
  -F "fileName=Archit_Resume_2026.pdf"
```

### Response — `201 Created`

```json
{
  "success": true,
  "resume": {
    "id": "res_a1b2c3d4e5f678901234",
    "userId": "user_abc123def4567890a",
    "fileName": "Archit_Resume_2026.pdf",
    "fileType": "application/pdf",
    "fileSize": 245678,
    "storageKey": "uploads/user_abc123def4567890a/res_a1b2c3d4e5f678901234.pdf",
    "fileUrl": "https://storage.atsresumegen.com/uploads/user_abc123def4567890a/res_a1b2c3d4e5f678901234.pdf",
    "status": "processing",
    "parsedData": null,
    "rawText": null,
    "language": "en",
    "createdAt": "2026-08-08T09:00:00.000Z",
    "updatedAt": "2026-08-08T09:00:00.000Z"
  }
}
```

> `status` is `processing` immediately after upload. Poll `GET /api/resume/{resumeId}` (or `GET /api/resume/history`) until `status` becomes `completed` or `failed`.

| Field | Type | Description |
|---|---|---|
| `success` | boolean | Always `true`. |
| `resume.id` | string | `res_…` resume ID. |
| `resume.status` | enum | `processing` \| `completed` \| `failed`. |
| `resume.parsedData` | object \| null | Populated once parsing completes. |
| `resume.rawText` | string \| null | Extracted plain text, available after parsing. |

### Status Codes

| Code | When | `error.code` | Example message |
|---|---|---|---|
| `201` | Upload accepted, parsing started. | — | — |
| `400` | Missing `file` part, or field not named `file`. | `INVALID_REQUEST` | `Field "file" is required.` |
| `401` | Missing/invalid token. | `UNAUTHORIZED` | `Authentication required.` |
| `413` | File exceeds size limit. | `FILE_TOO_LARGE` | `File exceeds the 10 MB limit.` |
| `415` | Unsupported content type or non-multipart request. | `UNSUPPORTED_MEDIA_TYPE` | `Only multipart/form-data is accepted.` |
| `422` | File type not in the allowed set, or empty file. | `UNSUPPORTED_FILE_TYPE` | `File type "image/png" is not supported.` |
| `429` | Rate limit exceeded. | `RATE_LIMITED` | `Too many requests. Retry after 30 seconds.` |
| `500` | Pipeline or storage failure. | `INTERNAL_ERROR` | `An unexpected error occurred.` |

### Validation Rules

1. `file` part is required and must be named `file`.
2. MIME must be one of: `application/pdf`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document`, `text/plain`.
3. Size limits: PDF/DOCX ≤ 10 MB; TXT ≤ 1 MB (`413` on exceed).
4. File must be non-empty.
5. File content is scanned for embedded macros on DOCX (`422` `MALICIOUS_FILE` if found) — see [`errors.md`](./errors.md).
6. Response is async by nature: parsing continues after `201`.

---

## 2. `GET /api/resume/{resumeId}`

Fetch one resume including its parsed data.

### Request

| Property | Value |
|---|---|
| Method | `GET` |
| URL | `/api/resume/{resumeId}` |
| Auth | Bearer token |

#### Path Parameters

| Param | Type | Required | Rules |
|---|---|---|---|
| `resumeId` | string | Yes | A `res_…` resume ID belonging to the caller. |

#### Headers

| Header | Required | Value |
|---|---|---|
| `Authorization` | Yes | `Bearer <accessToken>` |
| `Accept` | Yes | `application/json` |

#### Example Request

```bash
curl -X GET "https://api.atsresumegen.com/api/resume/res_a1b2c3d4e5f678901234" \
  -H "Authorization: Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9..."
```

### Response — `200 OK`

```json
{
  "success": true,
  "resume": {
    "id": "res_a1b2c3d4e5f678901234",
    "userId": "user_abc123def4567890a",
    "fileName": "Archit_Resume_2026.pdf",
    "fileType": "application/pdf",
    "fileSize": 245678,
    "storageKey": "uploads/user_abc123def4567890a/res_a1b2c3d4e5f678901234.pdf",
    "fileUrl": "https://storage.atsresumegen.com/uploads/user_abc123def4567890a/res_a1b2c3d4e5f678901234.pdf",
    "status": "completed",
    "parsedData": {
      "contact": {
        "name": "Archit Nevagi",
        "email": "archit@example.com",
        "phone": "+1-555-0100",
        "location": "San Francisco, CA"
      },
      "summary": "Software engineer with 6 years of experience in full-stack development…",
      "skills": ["JavaScript", "TypeScript", "React", "Node.js", "MongoDB", "AWS"],
      "experience": [
        {
          "company": "Acme Corp",
          "title": "Senior Software Engineer",
          "dates": "2021-03 – Present",
          "description": "Led the payments platform…"
        }
      ],
      "education": [
        {
          "institution": "MIT",
          "degree": "B.Sc.",
          "field_of_study": "Computer Science",
          "dates": "2014-08 – 2018-05"
        }
      ],
      "projects": [
        {
          "name": "AI Resume Optimizer",
          "description": "ATS-focused resume generator.",
          "technologies": ["React", "FastAPI"]
        }
      ],
      "certifications": ["AWS Solutions Architect"],
      "languages": ["English", "Hindi"],
      "publications": [],
      "awards": [],
      "volunteering": [],
      "interests": [],
      "references": [],
      "additional_sections": {},
      "raw_text": "ARCHIT NEVAGI\nSan Francisco, CA\n…",
      "page_count": null,
      "extracted": false
    },
    "rawText": "ARCHIT NEVAGI\nSan Francisco, CA\n…",
    "language": "en",
    "processingTimeMs": 1842,
    "createdAt": "2026-08-08T09:00:00.000Z",
    "updatedAt": "2026-08-08T09:00:01.842Z"
  }
}
```

### Status Codes

| Code | When | `error.code` | Example message |
|---|---|---|---|
| `200` | Resume found and returned. | — | — |
| `401` | Missing/invalid token. | `UNAUTHORIZED` | `Authentication required.` |
| `404` | Resume does not exist or belongs to another user. | `RESUME_NOT_FOUND` | `Resume not found.` |
| `500` | Internal failure. | `INTERNAL_ERROR` | `An unexpected error occurred.` |

### Validation Rules

1. `resumeId` must match `^res_[a-z0-9]{16,}$` (else `404` — never leak existence).
2. The resume must belong to the authenticated user; otherwise `404 RESUME_NOT_FOUND`.
3. `parsedData` may be `null` while `status` is `processing`.

---

## 3. `DELETE /api/resume/{resumeId}`

Delete a source resume and its stored file.

### Request

| Property | Value |
|---|---|
| Method | `DELETE` |
| URL | `/api/resume/{resumeId}` |
| Auth | Bearer token |

#### Headers

| Header | Required | Value |
|---|---|---|
| `Authorization` | Yes | `Bearer <accessToken>` |
| `Accept` | Yes | `application/json` |

#### Example Request

```bash
curl -X DELETE "https://api.atsresumegen.com/api/resume/res_a1b2c3d4e5f678901234" \
  -H "Authorization: Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9..."
```

### Response — `200 OK`

```json
{
  "success": true,
  "message": "Resume deleted successfully."
}
```

### Status Codes

| Code | When | `error.code` | Example message |
|---|---|---|---|
| `200` | Resume deleted. | — | — |
| `401` | Missing/invalid token. | `UNAUTHORIZED` | `Authentication required.` |
| `404` | Resume not found / owned by another user. | `RESUME_NOT_FOUND` | `Resume not found.` |
| `409` | Resume is still `processing` and cannot be deleted. | `RESUME_BUSY` | `Resume is still processing. Try again later.` |
| `500` | Internal failure. | `INTERNAL_ERROR` | `An unexpected error occurred.` |

### Validation Rules

1. Only the owner may delete (`404` otherwise).
2. A resume with `status: processing` returns `409` — deleting while the parser is mid-flight risks orphaned storage.
3. Deletion removes the MongoDB document **and** the underlying object in storage.

---

## 4. Internal — `POST /parse` (Resume Parser API)

Consumed **only** by the n8n Master Workflow. Never exposed publicly.

### Request

| Property | Value |
|---|---|
| Method | `POST` |
| URL | `/parse` |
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

### Response — `200 OK`

```json
{
  "success": true,
  "fileName": "archit_resume.pdf",
  "fileType": "pdf",
  "text": "ARCHIT NEVAGI\nSan Francisco, CA\n...",
  "data": {
    "contact": { "name": "Archit Nevagi", "email": "archit@example.com", "phone": null, "location": "San Francisco, CA" },
    "summary": "Software engineer with 6 years...",
    "skills": ["JavaScript", "TypeScript", "React"],
    "education": [{"institution": "...", "degree": "...", "field_of_study": "...", "dates": "..."}],
    "experience": [{"company": "...", "title": "...", "dates": "...", "description": "..."}],
    "projects": [],
    "certifications": ["AWS SAA"],
    "languages": ["English"],
    "publications": [],
    "awards": [],
    "volunteering": [],
    "interests": [],
    "references": [],
    "additional_sections": {},
    "raw_text": "ARCHIT NEVAGI\nSan Francisco, CA\n...",
    "page_count": null,
    "extracted": false
  }
}
```

- `text` is the complete raw extracted text, returned verbatim.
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

> **Transport errors:** the parser returns FastAPI `{"detail": "..."}` bodies — not the public error envelope. n8n branches on the HTTP status code (see [`errors.md`](./errors.md) §4).
>
> **Pipeline contract:** n8n calls this after resolving `resumeFile` (when `resumeId` was not supplied). On success the parsed `text` + `data` are used downstream in [`generation.md`](./generation.md) (ATS Keyword Analyzer → ATS Optimizer). On failure, the public generation request fails with `422 PARSING_FAILED`.

---

## Related

- Resume document schema: [`schemas/resume.schema.json`](./schemas/resume.schema.json)
- History/listing: [`history.md`](./history.md)
- Errors: [`errors.md`](./errors.md)
