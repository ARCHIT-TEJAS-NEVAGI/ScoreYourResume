# Generation API

**Contract Version:** `1.0.0`

The core endpoint. Given a resume source and a job description, the n8n Master Workflow orchestrates the full pipeline — parsing, AI optimization (Cloudflare Workers AI), verification, ATS scoring, HTML/PDF rendering — and returns a ready-to-download optimized resume.

## Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `POST` | `/api/resume/generate` | Bearer | Generate an optimized resume. |
| `GET` | `/api/resume/download/{generatedResumeId}` | Bearer | Download the generated PDF/HTML. |
| `DELETE` | `/api/generated-resume/{generatedResumeId}` | Bearer | Delete a generated resume. |
| — | Workers AI invocation (ATS Optimizer prompt) | Workers AI bearer | **Internal** — Cloudflare Workers AI. Prompt: [`prompts/ats/ats_optimizer.md`](../../prompts/ats/ats_optimizer.md). |
| — | Workers AI invocation (Resume Verification prompt) | Workers AI bearer | **Internal** — Cloudflare Workers AI. Prompt: [`prompts/verification/verifier.md`](../../prompts/verification/verifier.md). |

---

## 1. `POST /api/resume/generate`

### Request

| Property | Value |
|---|---|
| Method | `POST` |
| URL | `/api/resume/generate` |
| Auth | Bearer token |
| Content-Type | `multipart/form-data` |

#### Headers

| Header | Required | Value |
|---|---|---|
| `Authorization` | Yes | `Bearer <accessToken>` |
| `Content-Type` | Yes | `multipart/form-data; boundary=…` |
| `Accept` | Yes | `application/json` |
| `Idempotency-Key` | Recommended | Deduplicates retries (24 h). |
| `X-Request-Id` | Recommended | Correlation ID (propagates through the pipeline). |

#### Body (multipart fields)

| Field | Type | Required | Rules |
|---|---|---|---|
| `resumeId` | string | *See source rules* | A `res_…` resume already uploaded by the user. |
| `resumeFile` | file | *See source rules* | A new resume file (PDF/DOCX/TXT ≤ 10 MB). |
| `jobDescriptionFile` | file | *See source rules* | JD file (PDF/DOCX/TXT ≤ 5 MB). |
| `jobDescriptionText` | string | *See source rules* | JD text, 20–50,000 chars. |
| `companyName` | string | **Yes** | Target company. Max 200 chars. |
| `jobTitle` | string | **Yes** | Target role. Max 200 chars. |
| `template` | string | **Yes** | Template key from the catalog (§6). |

##### Source resolution rules

1. **Resume source — `resumeId` XOR `resumeFile`:**
   - **If `resumeId` exists → `resumeFile` is ignored.** The stored parsed resume is used (no re-parse).
   - If `resumeId` is missing, `resumeFile` is required and is parsed on the fly.
   - If neither is present → `422 SOURCE_NOT_PROVIDED`.
2. **JD source — `jobDescriptionText` XOR `jobDescriptionFile`:**
   - **If `jobDescriptionText` exists → `jobDescriptionFile` is ignored.**
   - If `jobDescriptionText` is missing, `jobDescriptionFile` is required.
   - If neither is present → `422 SOURCE_NOT_PROVIDED`.

#### Example Request

```bash
curl -X POST "https://api.atsresumegen.com/api/resume/generate" \
  -H "Authorization: Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9..." \
  -H "Accept: application/json" \
  -H "Idempotency-Key: 7d4f6a90-1234-4abc-9def-000111222333" \
  -F "resumeId=res_a1b2c3d4e5f678901234" \
  -F "jobDescriptionText=Senior Backend Engineer (Remote). 5+ years in Node.js, PostgreSQL..." \
  -F "companyName=Acme" \
  -F "jobTitle=Senior Backend Engineer" \
  -F "template=modern"
```

### Response — `200 OK`

```json
{
  "success": true,
  "resumeId": "res_a1b2c3d4e5f678901234",
  "generatedResumeId": "gr_f0e1d2c3b4a59687765a",
  "downloadUrl": "https://api.atsresumegen.com/api/resume/download/gr_f0e1d2c3b4a59687765a",
  "atsScore": 87,
  "summary": "Optimized resume emphasizes Node.js, PostgreSQL, and distributed systems keywords to match the Senior Backend Engineer role.",
  "keywordMatch": [
    { "keyword": "node.js", "found": true, "required": true, "importance": "critical", "score": 1.0 },
    { "keyword": "postgresql", "found": true, "required": true, "importance": "critical", "score": 1.0 },
    { "keyword": "kubernetes", "found": false, "required": false, "importance": "preferred", "score": 0.0 }
  ],
  "processingTime": "24.8s",
  "generatedAt": "2026-08-08T09:30:00.000Z"
}
```

| Field | Type | Description |
|---|---|---|
| `success` | boolean | Always `true`. |
| `resumeId` | string | Source resume ID used (`res_…`), or `""` when none. |
| `generatedResumeId` | string | `gr_…` ID of the generated resume (use for download/delete). |
| `downloadUrl` | string | Absolute URL of `GET /api/resume/download/{generatedResumeId}`. |
| `atsScore` | integer | 0–100 ATS compatibility score (§5). |
| `summary` | string | Natural-language summary of the optimization. |
| `keywordMatch` | array | Per-keyword match analysis (§4). |
| `processingTime` | string | Human-readable duration, e.g. `"24.8s"`. |
| `generatedAt` | string | ISO 8601 UTC timestamp. |

> Response validates against [`schemas/generation-response.schema.json`](./schemas/generation-response.schema.json).

#### Inline Schema (response)

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "GenerateResponse",
  "type": "object",
  "required": [
    "success", "resumeId", "generatedResumeId", "downloadUrl",
    "atsScore", "summary", "keywordMatch", "processingTime", "generatedAt"
  ],
  "additionalProperties": false,
  "properties": {
    "success": { "const": true },
    "resumeId": { "type": "string" },
    "generatedResumeId": { "type": "string", "pattern": "^gr_[a-z0-9]{16,}$" },
    "downloadUrl": { "type": "string", "format": "uri" },
    "atsScore": { "type": "integer", "minimum": 0, "maximum": 100 },
    "summary": { "type": "string" },
    "keywordMatch": {
      "type": "array",
      "items": { "$ref": "#/definitions/keywordMatch" }
    },
    "processingTime": { "type": "string", "examples": ["24.8s"] },
    "generatedAt": { "type": "string", "format": "date-time" }
  },
  "definitions": {
    "keywordMatch": {
      "type": "object",
      "required": ["keyword", "found", "required", "importance", "score"],
      "properties": {
        "keyword": { "type": "string" },
        "found": { "type": "boolean" },
        "required": { "type": "boolean" },
        "importance": { "enum": ["critical", "preferred", "nice-to-have"] },
        "score": { "type": "number", "minimum": 0, "maximum": 1 }
      }
    }
  }
}
```

### Status Codes

| Code | When | `error.code` | Example message |
|---|---|---|---|
| `200` | Generation succeeded. | — | — |
| `400` | Malformed multipart or missing required field (`companyName`/`jobTitle`/`template`). | `INVALID_REQUEST` | `Field "jobTitle" is required.` |
| `401` | Missing/invalid token. | `UNAUTHORIZED` | `Authentication required.` |
| `404` | Supplied `resumeId` not found / not owned by caller. | `RESUME_NOT_FOUND` | `Resume not found.` |
| `409` | Resume still `processing`, or an identical generation is already running for this user. | `RESUME_BUSY` / `GENERATION_IN_PROGRESS` | `A generation is already in progress.` |
| `413` | File/text size exceeded. | `FILE_TOO_LARGE` | `resumeFile exceeds the 10 MB limit.` |
| `415` | Non-multipart request. | `UNSUPPORTED_MEDIA_TYPE` | `Only multipart/form-data is accepted.` |
| `422` | Bad source combination, unsupported file type, invalid template, or a pipeline stage failed (parsing/AI/verification). | `SOURCE_NOT_PROVIDED` / `UNSUPPORTED_FILE_TYPE` / `INVALID_TEMPLATE` / `PARSING_FAILED` / `AI_GENERATION_FAILED` / `VERIFICATION_FAILED` | `Provide either resumeId or resumeFile.` |
| `429` | Rate or generation-quota limit. | `RATE_LIMITED` / `GENERATION_QUOTA_EXCEEDED` | `Daily generation quota exceeded.` |
| `500` | Internal failure. | `INTERNAL_ERROR` | `An unexpected error occurred.` |

### Validation Rules

1. `resumeId` XOR `resumeFile` — exactly one effective source. `resumeId` wins if both present.
2. `jobDescriptionText` XOR `jobDescriptionFile` — exactly one effective source. Text wins if both present.
3. `companyName`, `jobTitle` required; ≤ 200 chars each.
4. `template` required and must be in the catalog (§6); unknown → `422 INVALID_TEMPLATE`.
5. Resume files ≤ 10 MB; JD files ≤ 5 MB; JD text ≤ 50,000 chars.
6. `Idempotency-Key` reuse within 24 h returns the stored response (does not re-run the pipeline).
7. **Sync execution:** the n8n workflow waits for the whole pipeline and returns once complete. Server timeout for sync mode is 60 s. If the pipeline exceeds that, the request returns `202 Accepted` (async mode, §7) and the client must poll `GET /api/generation/{generationId}`.

---

## 2. `GET /api/resume/download/{generatedResumeId}`

Download the generated resume. Returns the PDF by default; HTML via the `format` query parameter.

### Request

| Property | Value |
|---|---|
| Method | `GET` |
| URL | `/api/resume/download/{generatedResumeId}` |
| Auth | Bearer token |

#### Path Parameters

| Param | Type | Required | Rules |
|---|---|---|---|
| `generatedResumeId` | string | Yes | `gr_…` ID. |

#### Query Parameters

| Param | Type | Required | Default | Rules |
|---|---|---|---|---|
| `format` | enum | No | `pdf` | `pdf` \| `html` |

#### Headers

| Header | Required | Value |
|---|---|---|
| `Authorization` | Yes | `Bearer <accessToken>` |
| `Accept` | No | `application/pdf` / `text/html` |

#### Example Request

```bash
curl -X GET "https://api.atsresumegen.com/api/resume/download/gr_f0e1d2c3b4a59687765a?format=pdf" \
  -H "Authorization: Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9..." \
  -o optimized_resume.pdf
```

### Response — `200 OK`

Binary file download.

| Header | Value |
|---|---|
| `Content-Type` | `application/pdf` or `text/html` |
| `Content-Disposition` | `attachment; filename="optimized-resume.pdf"` |
| `Content-Length` | Bytes |

### Status Codes

| Code | When | `error.code` | Example message |
|---|---|---|---|
| `200` | File streamed. | — | — |
| `401` | Missing/invalid token. | `UNAUTHORIZED` | `Authentication required.` |
| `404` | Generated resume not found / not owned by caller. | `GENERATED_RESUME_NOT_FOUND` | `Generated resume not found.` |
| `409` | Artifact still generating. | `GENERATION_IN_PROGRESS` | `Resume is still generating. Retry shortly.` |
| `500` | Storage failure. | `INTERNAL_ERROR` | `An unexpected error occurred.` |

### Validation Rules

1. Only the owner may download (`404` otherwise).
2. `format=html` returns the raw HTML; `format=pdf` (default) returns the PDF.
3. If the artifact is not yet stored → `409`.

---

## 3. `DELETE /api/generated-resume/{generatedResumeId}`

Delete a generated resume and its stored artifacts.

### Request

| Property | Value |
|---|---|
| Method | `DELETE` |
| URL | `/api/generated-resume/{generatedResumeId}` |
| Auth | Bearer token |

#### Headers

| Header | Required | Value |
|---|---|---|
| `Authorization` | Yes | `Bearer <accessToken>` |
| `Accept` | Yes | `application/json` |

#### Example Request

```bash
curl -X DELETE "https://api.atsresumegen.com/api/generated-resume/gr_f0e1d2c3b4a59687765a" \
  -H "Authorization: Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9..."
```

### Response — `200 OK`

```json
{
  "success": true,
  "message": "Generated resume deleted successfully."
}
```

### Status Codes

| Code | When | `error.code` | Example message |
|---|---|---|---|
| `200` | Deleted. | — | — |
| `401` | Missing/invalid token. | `UNAUTHORIZED` | `Authentication required.` |
| `404` | Not found / not owned by caller. | `GENERATED_RESUME_NOT_FOUND` | `Generated resume not found.` |
| `409` | Artifact still generating. | `GENERATION_IN_PROGRESS` | `Resume is still generating. Try again later.` |
| `500` | Internal failure. | `INTERNAL_ERROR` | `An unexpected error occurred.` |

### Validation Rules

1. Only the owner may delete (`404` otherwise).
2. Deleting removes the MongoDB document plus HTML and PDF artifacts in storage.

---

## 4. Keyword Match

Each `keywordMatch` entry:

| Field | Type | Description |
|---|---|---|
| `keyword` | string | A keyword from the JD (normalized, lowercase). |
| `found` | boolean | Whether the optimized resume contains it. |
| `required` | boolean | Whether the JD listed it as a must-have. |
| `importance` | enum | `critical` \| `preferred` \| `nice-to-have`. |
| `score` | number | 0.0–1.0 match confidence for this keyword. |

`keywordMatch` is capped at the top **50** keywords by JD importance.

---

## 5. ATS Score Rubric (0–100)

```
atsScore = round(
    0.40 * KeywordScore
  + 0.20 * FormattingScore
  + 0.20 * CompletenessScore
  + 0.10 * LengthScore
  + 0.10 * ActionVerbsScore
)
```

| Component | Weight | Basis |
|---|---|---|
| **KeywordScore** | 40% | Coverage of JD keywords (critical weighted 3×, preferred 2×, nice-to-have 1×) vs. resume occurrences. |
| **FormattingScore** | 20% | ATS-safe: no tables/columns/graphics, standard section headers, parseable single column, no images-as-text. |
| **CompletenessScore** | 20% | Presence of personal info, summary, skills, experience, education, and target-role tailoring. |
| **LengthScore** | 10% | 1–2 pages (ideal 1 page for ≤ 10 yrs experience). |
| **ActionVerbsScore** | 10% | Fraction of achievement bullets starting with strong action verbs. |

Bands: `90–100` Excellent · `75–89` Strong · `60–74` Fair · `<60` Needs work.

---

## 6. Template Catalog

There are exactly three supported templates. The Resume Renderer rejects any other value.

| Template key | Style | Best for |
|---|---|---|
| `classic` | Traditional, centered header, rules under sections, serif | General purpose |
| `modern` | Contemporary, accent bar, left-aligned header, sans-serif | General purpose |
| `executive` | Refined, small-caps name, generous spacing, serif | Senior/executive roles |

Unknown key → `422 INVALID_TEMPLATE`. New templates are additive (minor contract bump) and must be added to the renderer first.

---

## 7. Internal — ATS Optimizer (Cloudflare Workers AI)

Invoked **only** by the n8n Master Workflow.

There is **no standalone `/ai/optimize` HTTP service**. n8n calls Cloudflare Workers AI with the prompt [`prompts/ats/ats_optimizer.md`](../../prompts/ats/ats_optimizer.md) and parses the JSON-only response.

### Request (prompt variables)

| Variable | Source | Notes |
|---|---|---|
| `resume.text` | Parser response `text` | Complete raw resume text. |
| `resume.data` | Parser response `data` | Best-effort structured resume. |
| `jobDescription.text` | JD Parser response `text` | Complete raw JD text. |
| `jobDescription.data` | JD Parser response `data` | Best-effort structured JD. |
| `atsKeywords` | ATS Keyword Analyzer output | See [`prompts/ats/ats_keyword_analyzer.md`](../../prompts/ats/ats_keyword_analyzer.md). |

Model: `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (default). Low temperature (deterministic).

### Response — optimizer JSON

```json
{
  "resume": {
    "contact": { "name": "Archit Nevagi", "email": "archit@example.com", "title": null, "phone": null, "location": null, "website": null, "linkedin": null, "github": null, "links": [] },
    "summary": "Backend engineer with 6 years…",
    "skills": ["Node.js", "PostgreSQL", "AWS", "TypeScript"],
    "experience": [],
    "projects": [],
    "education": [],
    "certifications": [],
    "languages": [],
    "awards": [],
    "volunteer": [],
    "publications": [],
    "additional_sections": []
  },
  "atsAnalysis": {
    "overallScore": 87,
    "matchedKeywords": ["node.js", "postgresql"],
    "missingKeywords": ["kubernetes"],
    "strengths": [],
    "improvements": []
  }
}
```

`resume` is renderer-compatible. The Renderer receives it directly:

```
POST /generate/pdf
{
  "template": "classic",
  "resume": <optimizer.resume>
}
```

`resume` validates against [`schemas/optimized-resume.schema.json`](./schemas/optimized-resume.schema.json).

### Status Codes

These are Cloudflare Workers AI / prompt failures, mapped to HTTP by n8n:

| HTTP | When |
|---|---|
| `200` | Success. |
| `413` | Input exceeds model context budget. |
| `422` | Model output failed schema validation (retry once, then fail). |
| `429` | Workers AI rate/quota limit. |
| `500` | Provider failure. |

> **Guardrails:** the prompt embeds the parsed resume and JD only (no fabricated experience). The verification step (§8) enforces that **no new employers, roles, dates, or credentials** are invented.

---

## 8. Internal — Resume Verification (Cloudflare Workers AI)

Invoked **only** by the n8n Master Workflow.

There is **no standalone `/verify` HTTP service**. n8n calls Cloudflare Workers AI with the prompt [`prompts/verification/verifier.md`](../../prompts/verification/verifier.md) and parses the JSON-only response.

### Request (prompt variables)

| Variable | Source |
|---|---|
| `originalResume.text` | Parser response `text` — the ONLY source of truth. |
| `originalResume.data` | Parser response `data` |
| `optimizedResume` | ATS Optimizer output (`resume` object) |
| `jobDescription` | JD Parser response (`text` + `data`) |
| `atsKeywords` | ATS Keyword Analyzer output |

### Response — verification report (authoritative)

```json
{
  "passed": true,
  "overallScore": 87,
  "truthfulnessScore": 95,
  "atsComplianceScore": 88,
  "informationRetentionScore": 92,
  "hallucinations": [],
  "removedInformation": [],
  "unsupportedKeywords": [],
  "keywordStuffing": [],
  "warnings": [],
  "recommendations": []
}
```

This is the ONLY verification output structure. It is stored verbatim in MongoDB (`generated_resumes.verificationReport.raw`).

| Field | Type | Description |
|---|---|---|
| `passed` | boolean | Whether verification passed. |
| `overallScore` | integer 0–100 | Authoritative ATS score; stored as `generated_resumes.atsScore`. |
| `truthfulnessScore` | integer 0–100 | Fabrication check score. |
| `atsComplianceScore` | integer 0–100 | ATS-friendliness check score. |
| `informationRetentionScore` | integer 0–100 | How much original content was preserved. |
| `hallucinations` | array | Invented claims found in the optimized resume. |
| `removedInformation` | array | Original content that was dropped. |
| `unsupportedKeywords` | array | Keywords added without support in the original resume. |
| `keywordStuffing` | array | Instances of unnatural keyword repetition. |
| `warnings` | array | Non-blocking issues. |
| `recommendations` | array | Suggested fixes. |

### Status Codes

These are Cloudflare Workers AI / prompt failures, mapped to HTTP by n8n:

| HTTP | When |
|---|---|
| `200` | Verification complete (`passed` may be `false`). |
| `422` | `optimizedResume` failed schema validation. |
| `429` | Workers AI rate/quota limit. |
| `500` | Provider failure. |

> **Behavior:** the verification report is the **single authoritative** verification structure — there is no competing shape. `passed: false` aborts the generation pipeline (n8n terminates before rendering — see [`prompts/generation/resume_generator.md`](../../prompts/generation/resume_generator.md)). n8n writes `generated_resumes.verificationReport.status` = `passed` / `failed` from `passed`.

---

## 9. Execution Timeline (n8n)

| Step | Stage | Time budget |
|---|---|---|
| 1 | Resolve resume source (fetch or parse) | ≤ 5 s |
| 2 | Parse job description | ≤ 3 s |
| 3 | Cloudflare Workers AI — ATS Optimizer | ≤ 15 s |
| 4 | Cloudflare Workers AI — Resume Verification | ≤ 2 s |
| 5 | Resume Renderer — HTML | ≤ 3 s |
| 6 | Resume Renderer — PDF | ≤ 5 s |
| 7 | Persist to MongoDB + build response | ≤ 2 s |
| **Total** | **Sync budget** | **≤ 60 s** |

## 10. Async Mode (Optional Extension)

For very large inputs or pipeline degradation, the endpoint MAY return `202 Accepted`:

```json
{
  "success": true,
  "generationId": "gen_1234567890abcdef0123",
  "status": "processing",
  "pollUrl": "https://api.atsresumegen.com/api/generation/gen_1234567890abcdef0123"
}
```

Clients poll `GET /api/generation/{generationId}` (see [`history.md`](./history.md)) until `status` is `completed` or `failed`, then call the `downloadUrl` in the detail response. The sync response shape (§1) remains the canonical contract; async is only a fallback transport.

---

## Related

- Response schema: [`schemas/generation-response.schema.json`](./schemas/generation-response.schema.json)
- Optimized resume schema: [`schemas/optimized-resume.schema.json`](./schemas/optimized-resume.schema.json)
- History/detail polling: [`history.md`](./history.md)
- Errors: [`errors.md`](./errors.md)
