# Error Contract

**Contract Version:** `1.0.0`

Every error across **every** endpoint uses **one** standard format. There is no exception. Machine-readable codes enable programmatic handling; `message` is always safe to show to end users; `details` carries field-level diagnostics.

## 1. Standard Error Format

```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable message",
    "details": []
  }
}
```

| Field | Type | Description |
|---|---|---|
| `success` | boolean | Always `false`. |
| `error.code` | string | Machine-readable, uppercase snake-case code (taxonomy below). |
| `error.message` | string | Short, human-readable, localized-safe message. Never includes secrets or stack traces. |
| `error.details` | array | Optional field-level diagnostics. Empty array when absent. |

### `details[]` entry

```json
{
  "field": "jobTitle",
  "message": "Field is required.",
  "code": "REQUIRED",
  "value": null
}
```

| Field | Type | Description |
|---|---|---|
| `field` | string | Dot-path to the offending field, e.g. `resumeFile`, `jobDescriptionText`, `keywordMatch[0].keyword`. |
| `message` | string | Why the value was rejected. |
| `code` | string | Optional narrow code, e.g. `REQUIRED`, `INVALID_FORMAT`, `TOO_LARGE`. |
| `value` | any \| null | The rejected value (omitted for security when it could be sensitive). |

> The envelope validates against [`schemas/error.schema.json`](./schemas/error.schema.json).

## 2. Supported HTTP Status Codes

Exactly these HTTP codes are used:

| HTTP | Name | Meaning |
|---|---|---|
| `400` | Bad Request | Malformed request, missing required field, invalid query param. |
| `401` | Unauthorized | Missing, invalid, or expired credentials/token. |
| `403` | Forbidden | Authenticated but not allowed (plan/ownership restriction). |
| `404` | Not Found | Resource does not exist or is not owned by the caller. |
| `409` | Conflict | Resource busy or state conflict (e.g., still processing, duplicate in-flight). |
| `413` | Payload Too Large | Upload/file/text exceeds the size limit. |
| `415` | Unsupported Media Type | Wrong `Content-Type` (e.g., not `multipart/form-data`). |
| `422` | Unprocessable Entity | Well-formed but semantically invalid (bad enum, mutual exclusion, parse failure). |
| `429` | Too Many Requests | Rate or quota limit exceeded. Honor `Retry-After`. |
| `500` | Internal Server Error | Unexpected server/pipeline failure. |

> 3xx redirects and `4xx/5xx` outside this list are **not** part of the contract. A `500` response body must still use the standard envelope.

## 3. Error Code Taxonomy

### 3.1 Auth (`4xx`, from authentication.md)

| Code | HTTP | Meaning |
|---|---|---|
| `INVALID_REQUEST` | 400 | Malformed body / missing field. |
| `INVALID_GOOGLE_TOKEN` | 401 | Google ID token could not be verified. |
| `UNAUTHORIZED` | 401 | Missing/invalid/expired access token. |
| `USER_NOT_FOUND` | 404 | Token valid, user record missing. |
| `RATE_LIMITED` | 429 | Rate limit exceeded. |

### 3.2 Resume & Upload

| Code | HTTP | Meaning |
|---|---|---|
| `FILE_TOO_LARGE` | 413 | File exceeds limit (files ≤ 10 MB; TXT ≤ 1 MB; JD text > 50,000 chars). |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | Request is not `multipart/form-data`. |
| `UNSUPPORTED_FILE_TYPE` | 422 | File MIME not in the allowed set. |
| `MALICIOUS_FILE` | 422 | DOCX macro or suspicious content detected. |
| `EMPTY_FILE` | 422 | Zero-byte or whitespace-only file. |
| `PARSE_ERROR` | 422 | File unreadable/corrupt; parser produced no content. |
| `RESUME_NOT_FOUND` | 404 | Resume missing or not owned by caller. |
| `RESUME_BUSY` | 409 | Resume still `processing`; cannot act yet. |

### 3.3 Job Description

| Code | HTTP | Meaning |
|---|---|---|
| `MUTUALLY_EXCLUSIVE_FIELDS` | 422 | Both `file` and `text` supplied. |
| `TEXT_TOO_SHORT` | 400 | JD text below 20 chars. |
| `FILE_TOO_LARGE` | 413 | JD text/file exceeds limit. |
| `PARSE_ERROR` | 422 | JD could not be parsed. |
| `JD_NOT_FOUND` | 404 | JD missing or not owned. |

### 3.4 Generation

| Code | HTTP | Meaning |
|---|---|---|
| `SOURCE_NOT_PROVIDED` | 422 | No resume source or no JD source supplied. |
| `INVALID_TEMPLATE` | 422 | `template` not in the catalog. |
| `PARSING_FAILED` | 422 | Resume/JD parse stage failed in the pipeline. |
| `AI_GENERATION_FAILED` | 422 | Workers AI failed or output failed schema validation. |
| `VERIFICATION_FAILED` | 422 | Optimized resume failed verification (schema/hard fabrication). |
| `INPUT_TOO_LARGE` | 413 | Input exceeds AI context budget. |
| `RESUME_BUSY` | 409 | Supplied resume still `processing`. |
| `GENERATION_IN_PROGRESS` | 409 | A generation is already running for this user/resume. |
| `GENERATED_RESUME_NOT_FOUND` | 404 | Generated resume missing or not owned. |
| `GENERATION_NOT_FOUND` | 404 | Generation record missing or not owned. |
| `GENERATION_QUOTA_EXCEEDED` | 429 | Daily/weekly generation quota exhausted. |
| `RATE_LIMITED` | 429 | General rate limit. |

### 3.5 Generic

| Code | HTTP | Meaning |
|---|---|---|
| `INVALID_REQUEST` | 400 | Generic malformed request. |
| `UNAUTHORIZED` | 401 | Missing/invalid credentials. |
| `FORBIDDEN` | 403 | Authenticated but not permitted. |
| `NOT_FOUND` | 404 | Generic missing resource. |
| `RATE_LIMITED` | 429 | Rate limit exceeded. |
| `INTERNAL_ERROR` | 500 | Unexpected internal failure. |

## 4. Internal Transport Errors (Parser & Renderer)

The public API layer (frontend ⇄ n8n) uses the standard envelope above (§1–§3). The **internal services** — Resume Parser, JD Parser, and Resume Renderer — return FastAPI-style `{"detail": ...}` bodies keyed on the HTTP status code, **not** the public envelope.

### 4.1 Body shape

```json
{ "detail": "Human-readable error message." }
```

`detail` may be a string (single error) or, on Pydantic `422` validation failures, an array of field-level errors:

```json
{
  "detail": [
    {
      "type": "missing",
      "loc": ["body", "resume", "contact", "name"],
      "msg": "Field required",
      "input": null
    }
  ]
}
```

### 4.2 Transport status codes

| HTTP | Parser / Renderer meaning |
|---|---|
| `400` | Missing `file` part; renderer: unsupported template or invalid resume content. |
| `401` | Missing or invalid `X-API-Key` (parsers only). |
| `413` | File too large. |
| `415` | Unsupported media type (non-`multipart/form-data`). |
| `422` | Unreadable/corrupt file, unsupported file type, or schema validation failure. |
| `429` | Rate limit (parser capacity). |
| `500` | Internal failure. |

### 4.3 n8n branching

n8n branches **on the HTTP status code**, not on the body envelope. A transport error from a service is mapped to the corresponding public error code: parser `401` → `UNAUTHORIZED`, parser `422` → `PARSE_ERROR`, renderer `422` → `INVALID_TEMPLATE`, renderer `500` → `INTERNAL_ERROR`. The public envelope is produced by the backend/n8n layer only; raw `{"detail": ...}` bodies are never passed to the frontend.

---

## 5. Per-Status Examples

### `400` — Bad Request

```json
{
  "success": false,
  "error": {
    "code": "INVALID_REQUEST",
    "message": "Query parameter \"limit\" must be between 1 and 100.",
    "details": [
      { "field": "limit", "message": "Must be between 1 and 100.", "code": "OUT_OF_RANGE", "value": 500 }
    ]
  }
}
```

### `401` — Unauthorized

```json
{
  "success": false,
  "error": {
    "code": "UNAUTHORIZED",
    "message": "Authentication required.",
    "details": []
  }
}
```

### `403` — Forbidden

```json
{
  "success": false,
  "error": {
    "code": "FORBIDDEN",
    "message": "Your plan does not include this feature. Upgrade to Pro.",
    "details": [
      { "field": "plan", "message": "Required plan: pro. Current plan: free.", "code": "PLAN_RESTRICTION", "value": "free" }
    ]
  }
}
```

### `404` — Not Found

```json
{
  "success": false,
  "error": {
    "code": "RESUME_NOT_FOUND",
    "message": "Resume not found.",
    "details": []
  }
}
```

### `409` — Conflict

```json
{
  "success": false,
  "error": {
    "code": "GENERATION_IN_PROGRESS",
    "message": "A generation is already in progress. Poll GET /api/generation/{generationId}.",
    "details": [
      { "field": "generationId", "message": "gen_1234567890abcdef0123", "code": "IN_PROGRESS", "value": null }
    ]
  }
}
```

### `413` — Payload Too Large

```json
{
  "success": false,
  "error": {
    "code": "FILE_TOO_LARGE",
    "message": "resumeFile exceeds the 10 MB limit.",
    "details": [
      { "field": "resumeFile", "message": "Maximum size is 10485760 bytes.", "code": "TOO_LARGE", "value": 15728640 }
    ]
  }
}
```

### `415` — Unsupported Media Type

```json
{
  "success": false,
  "error": {
    "code": "UNSUPPORTED_MEDIA_TYPE",
    "message": "Only multipart/form-data is accepted.",
    "details": []
  }
}
```

### `422` — Unprocessable Entity

```json
{
  "success": false,
  "error": {
    "code": "INVALID_TEMPLATE",
    "message": "Template \"gothic\" is not supported.",
    "details": [
      {
        "field": "template",
        "message": "Must be one of: classic, modern, executive.",
        "code": "INVALID_ENUM",
        "value": "gothic"
      }
    ]
  }
}
```

### `429` — Too Many Requests

```json
{
  "success": false,
  "error": {
    "code": "RATE_LIMITED",
    "message": "Too many requests. Retry after 30 seconds.",
    "details": []
  }
}
```

Headers on every `429`: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `Retry-After`.

### `500` — Internal Server Error

```json
{
  "success": false,
  "error": {
    "code": "INTERNAL_ERROR",
    "message": "An unexpected error occurred. Please try again.",
    "details": []
  }
}
```

> `500` responses never include internal detail, stack traces, or storage keys. Correlate server-side via `X-Request-Id`.

## 6. Validation Rules (all errors)

1. Every error response is `application/json` and matches the standard envelope exactly.
2. `success` is always `false` on error; never `true` alongside an `error` object.
3. `error.code` is always a non-empty uppercase snake-case code from the taxonomy (§3).
4. `error.message` is human-readable, non-empty, and free of secrets, keys, and stack traces.
5. `error.details` is always an array (empty when none) — never `null` and never omitted.
6. Field paths in `details[].field` use dot notation (`jobDescriptionText`, `keywordMatch[0].keyword`).
7. `404` responses never reveal whether a resource exists but is owned by someone else (no enumeration).
8. Errors are never cached by the `Idempotency-Key` mechanism (README §7.9) — retries re-run.
9. All internal pipeline errors are mapped to a public code; raw provider errors never leak.

## 7. Client Guidance

| HTTP | Client action |
|---|---|
| `400` / `422` | Fix request per `details[]`; do not retry blindly. |
| `401` | Refresh access token, retry once; else re-authenticate via Google. |
| `403` | Surface plan restriction / upgrade prompt. |
| `404` | Surface "not found"; refresh list. |
| `409` | Wait for in-progress state; poll `GET /api/generation/{generationId}`. |
| `413` | Downscale file/text before retrying. |
| `415` | Fix `Content-Type` to `multipart/form-data`. |
| `429` | Backoff for `Retry-After` (or exponential backoff with jitter). |
| `500` | Retry with exponential backoff (2 s → 4 s → 8 s, capped 5 attempts); then surface error. |

## 8. Related

- Envelope schema: [`schemas/error.schema.json`](./schemas/error.schema.json)
- Endpoint-specific status tables: `authentication.md`, `resume.md`, `job-description.md`, `generation.md`, `history.md`
- Conventions: README §7
