# AI ATS Resume Generator — API Contract

**Contract Version:** `1.0.0`  
**Status:** Stable / Production-Ready  
**Last Updated:** 2026-08-08  
**Owner:** Backend Platform Team

> This document is the **single source of truth** for every API consumed by the AI ATS Resume Generator product. It is a specification only — it contains **no implementation code and no business logic**.

---

## 1. Purpose

This contract defines the complete, versioned interface between every component of the system:

| Consumer | What it does with this contract |
|---|---|
| **Lovable Frontend** | Implements all user-facing screens against the public REST API. |
| **n8n Master Workflow** | Receives frontend requests, orchestrates the internal pipeline, and responds. |
| **Resume Parser API** | Parses uploaded resumes into structured data. |
| **JD Parser API** | Parses job descriptions into structured data. |
| **Cloudflare Workers AI** | Generates the optimized resume JSON from parsed resume + JD. |
| **Resume Verification** | Validates generated output, computes ATS score and keyword match. |
| **HTML / PDF Generator** | Renders the optimized resume into HTML and PDF. |
| **MongoDB** | Persists users, resumes, job descriptions, and generations. |

---

## 2. How to Use This Contract

1. **Read this README** for architecture, conventions, and data model.
2. Use the **Endpoint Index** (§6) to find the document that describes the endpoint you need.
3. Each endpoint document includes: request, headers, body, response, status codes, validation rules, example request, and example response.
4. Reusable data models live as JSON Schemas in [`schemas/`](./schemas/). The markdown docs reference them via `$ref` where applicable.

### Document Index

| File | Contents |
|---|---|
| [`authentication.md`](./authentication.md) | Google OAuth login, current user, logout. |
| [`resume.md`](./resume.md) | Upload, fetch, and delete source resumes + internal Resume Parser contract. |
| [`job-description.md`](./job-description.md) | Upload job descriptions + internal JD Parser contract. |
| [`generation.md`](./generation.md) | Generate optimized resume, download, delete generated resume, ATS scoring, pipeline. |
| [`history.md`](./history.md) | Resume history and generation history (list/detail). |
| [`errors.md`](./errors.md) | The single standard error format and the full error taxonomy. |
| `schemas/*.json` | Machine-readable JSON Schemas (Draft 07) for all core data models. |

---

## 3. System Architecture

```mermaid
flowchart TB
    FE["Lovable Frontend"] -->|"HTTPS / REST"| N8N["n8n Master Workflow"]
    N8N --> RP["Resume Parser API<br/>POST /parse"]
    N8N --> JP["JD Parser API<br/>POST /parse/job-description"]
    N8N --> CF["Cloudflare Workers AI<br/>Keyword Analyzer → Optimizer → Verifier"]
    N8N --> RND["Resume Renderer<br/>POST /generate/html + /generate/pdf"]
    N8N <--> DB[("MongoDB")]
    N8N -->|"Response"| FE

    subgraph Public Surface
        FE
    end

    subgraph Internal Pipeline ["Internal Pipeline (n8n ⇄ services, X-API-Key)"]
        RP
        JP
        CF
        RND
    end
```

**Key separation:**

- **Public API** (`/api/...`) — consumed only by the frontend. Handled by the n8n Master Workflow (webhooks).
- **Internal Pipeline** (`/parse`, `/parse/job-description`, `/generate/html`, `/generate/pdf`) — consumed only by the n8n Master Workflow. The parsers are authenticated with `X-API-Key`; the Resume Renderer is unauthenticated on the trusted network. Never exposed publicly. Cloudflare Workers AI invocations are prompt calls, not HTTP services.
- **MongoDB** — written only by the n8n Master Workflow, read by n8n and the backend.

---

## 4. Data Flow (Request Lifecycle)

```mermaid
sequenceDiagram
    participant FE as Lovable Frontend
    participant N8N as n8n Master Workflow
    participant RP as Resume Parser API
    participant JP as JD Parser API
    participant CF as Cloudflare Workers AI
    participant R as Resume Renderer
    participant DB as MongoDB

    FE->>N8N: POST /api/resume/generate (multipart)
    N8N->>N8N: Resolve resume source<br/>(resumeId → MongoDB, else resumeFile → parser)
    N8N->>RP: POST /parse (file, X-API-Key)
    RP-->>N8N: {success, fileName, fileType, text, data}
    N8N->>JP: POST /parse/job-description (file, X-API-Key)
    JP-->>N8N: {success, ..., data}
    N8N->>CF: Workers AI — ATS Keyword Analyzer
    CF-->>N8N: ATS keywords
    N8N->>CF: Workers AI — ATS Optimizer
    CF-->>N8N: Optimized resume (JSON)
    N8N->>CF: Workers AI — Resume Verification
    CF-->>N8N: Verification report (passed, overallScore, ...)
    N8N->>R: POST /generate/html + /generate/pdf ({template, resume})
    R-->>N8N: HTML + PDF
    N8N->>DB: Persist generation record
    N8N-->>FE: Standard generation response
```

---

## 5. Component Responsibilities

| Component | Responsibility |
|---|---|
| **Lovable Frontend** | Authentication, uploads, generation form, history views, download. Never calls internal pipeline endpoints. |
| **n8n Master Workflow** | Single orchestration entry point. Validates requests, resolves sources, invokes pipeline services in order, applies templates, persists results, returns the canonical response. |
| **Resume Parser API** | Extracts full text + best-effort structured `data` from resume files (PDF/DOCX/DOC/TXT/PNG/JPG/JPEG/JFIF). `text` is authoritative. |
| **JD Parser API** | Extracts full text + best-effort structured `data` from JD files (PDF/DOCX/DOC/TXT). `text` is authoritative. |
| **Cloudflare Workers AI** | Runs the three AI prompts — ATS Keyword Analyzer, ATS Resume Optimizer, Resume Verification — using the prompt files in `prompts/`. |
| **Resume Verification** | Verifies the optimizer output against the original resume; produces the authoritative `passed / overallScore / truthfulnessScore / …` report. |
| **Resume Renderer** | Renders the optimizer's `resume` object + template → standalone HTML (Jinja2) and A4 PDF (Playwright Chromium). Never alters content. |
| **MongoDB** | Collections: `users`, `resumes`, `job_descriptions`, `generated_resumes`, `generation_history`. |

---

## 6. Endpoint Index

### Public API (Frontend ⇄ n8n)

| Method | Path | Auth | Document |
|---|---|---|---|
| `POST` | `/api/auth/google` | Google ID token | [`authentication.md`](./authentication.md) |
| `GET` | `/api/auth/me` | Bearer token | [`authentication.md`](./authentication.md) |
| `POST` | `/api/auth/logout` | Bearer token | [`authentication.md`](./authentication.md) |
| `POST` | `/api/resume/upload` | Bearer token | [`resume.md`](./resume.md) |
| `GET` | `/api/resume/{resumeId}` | Bearer token | [`resume.md`](./resume.md) |
| `DELETE` | `/api/resume/{resumeId}` | Bearer token | [`resume.md`](./resume.md) |
| `POST` | `/api/job-description/upload` | Bearer token | [`job-description.md`](./job-description.md) |
| `POST` | `/api/resume/generate` | Bearer token | [`generation.md`](./generation.md) |
| `GET` | `/api/resume/download/{generatedResumeId}` | Bearer token | [`generation.md`](./generation.md) |
| `DELETE` | `/api/generated-resume/{generatedResumeId}` | Bearer token | [`generation.md`](./generation.md) |
| `GET` | `/api/resume/history` | Bearer token | [`history.md`](./history.md) |
| `GET` | `/api/generation/history` | Bearer token | [`history.md`](./history.md) |
| `GET` | `/api/generation/{generationId}` | Bearer token | [`history.md`](./history.md) |

### Internal Pipeline API (n8n ⇄ Services)

| Method | Path | Auth | Document |
|---|---|---|---|
| `POST` | `/parse` | `X-API-Key` | [`resume.md`](./resume.md) |
| `POST` | `/parse/job-description` | `X-API-Key` | [`job-description.md`](./job-description.md) |
| `POST` | `/generate/html` | trusted network | [`generation.md`](./generation.md) |
| `POST` | `/generate/pdf` | trusted network | [`generation.md`](./generation.md) |

> Cloudflare Workers AI invocations (ATS Keyword Analyzer, ATS Resume Optimizer, Resume Verification) are **prompt calls**, not HTTP service endpoints. See [`generation.md`](./generation.md) §7–§8 and the prompts in [`prompts/`](../../prompts/).

---

## 7. Conventions

### 7.1 Base URL

All paths below are relative to the environment base URL. The `/api` prefix is part of every public path.

```
https://api.atsresumegen.com/api/...
```

| Environment | Base URL |
|---|---|
| Local | `http://localhost:8080` |
| Development | `https://dev-api.atsresumegen.com` |
| Staging | `https://staging-api.atsresumegen.com` |
| Production | `https://api.atsresumegen.com` |

### 7.2 Versioning

- Public API is **versioned**. Requests must send `X-API-Version: 1` (current). Omission defaults to latest stable.
- Breaking changes bump the major version; the contract doc itself carries a semantic version (`1.0.0`).
- Internal pipeline endpoints are unversioned. Contract changes to them are applied in coordination between the n8n Master Workflow and the service owners.

### 7.3 Authentication

- **Google OAuth (public):** frontend obtains a Google ID token via Google Identity Services, exchanges it at `POST /api/auth/google` for a session.
- **Access token:** short-lived JWT (15 min), sent as `Authorization: Bearer <token>` on every authenticated request.
- **Refresh token:** long-lived, stored in an `httpOnly` + `Secure` + `SameSite=Lax` cookie (`refresh_token`). Renewal is internal; the frontend never reads it.
- **Internal service calls:** the parsers require `X-API-Key: <key>` (`RESUME_API_KEY`) — never a user JWT. The Resume Renderer accepts requests on the trusted network without authentication.
- Any missing/invalid credentials → `401`. See [`authentication.md`](./authentication.md) and [`errors.md`](./errors.md).

### 7.4 Common Request Headers

| Header | Required | Description |
|---|---|---|
| `Content-Type` | Yes | `application/json`, `multipart/form-data`, or `application/pdf` (download). |
| `Accept` | Yes | `application/json` for all JSON endpoints. |
| `Authorization` | Auth endpoints | `Bearer <accessToken>`. |
| `X-Request-Id` | Recommended | Client-generated correlation ID (UUID). Echoed in the response and propagated through the n8n pipeline. |
| `Idempotency-Key` | Recommended (mutations) | Client-generated key; the server deduplicates retries of the same request. |
| `X-API-Version` | Optional | API major version (`1`). |

### 7.5 Common Response Headers

| Header | Description |
|---|---|
| `X-Request-Id` | Echo of the incoming correlation ID (or server-generated). |
| `X-RateLimit-Limit` | Max requests per window. |
| `X-RateLimit-Remaining` | Requests left in the current window. |
| `X-RateLimit-Reset` | Unix seconds until the window resets. |
| `Retry-After` | Present on `429`; seconds to wait before retrying. |
| `Content-Type` | `application/json` unless downloading a file. |

### 7.6 Naming & Data Types

- **IDs** are prefixed, URL-safe, 16+ lowercase alphanumerics:
  `user_…`, `res_…` (source resume), `jd_…` (job description), `gr_…` (generated resume), `gen_…` (generation record).
- **Timestamps** are ISO 8601 UTC strings: `2026-08-08T12:34:56.789Z`.
- **Numbers** `atsScore` are integers; scores are never decimals at the API boundary.
- **Enums** are lowercase snake/kebab-case; unknown enum values are rejected with `422`.

### 7.7 Pagination

List endpoints use query parameters and return a standard pagination envelope:

```
?page=1&limit=10&sort=createdAt_desc&status=completed
```

| Param | Type | Default | Rules |
|---|---|---|---|
| `page` | integer | `1` | `1 ≤ page` |
| `limit` | integer | `10` | `1 ≤ limit ≤ 100` |
| `sort` | enum | `createdAt_desc` | `createdAt_desc` \| `createdAt_asc` |
| `status` | enum | all | Optional filter, per-resource enum |

Response:

```json
{
  "success": true,
  "data": [],
  "pagination": {
    "page": 1,
    "limit": 10,
    "total": 42,
    "totalPages": 5,
    "hasNextPage": true,
    "hasPreviousPage": false
  }
}
```

### 7.8 Rate Limits

| Tier | Limit |
|---|---|
| Free | 10 req/min, 100 req/day, 5 generations/day |
| Pro | 60 req/min, 1,000 req/day, unlimited generations |

Exceeding a limit → `429`. Clients must honor `Retry-After`.

### 7.9 Idempotency

`POST /api/resume/generate` and `POST /api/resume/upload` support the `Idempotency-Key` header. The server stores the completed response keyed by (userId, Idempotency-Key) for **24 hours**; identical retries return the stored response instead of re-running the pipeline. Errors are **not** cached.

### 7.10 Success / Failure Envelope

- **Success:** every successful response carries `"success": true` plus the endpoint-specific payload.
- **Failure:** every failure carries the single standard error envelope:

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

See [`errors.md`](./errors.md) for the full taxonomy.

---

## 8. Data Model (MongoDB)

| Collection | Purpose | Key fields |
|---|---|---|
| `users` | Registered users | `_id`, `googleId`, `email`, `name`, `profilePicture`, `settings` |
| `resumes` | Uploaded source resumes + exact parser output | `_id`, `userId`, `originalFile`, `fileName`, `fileType`, `fileSize`, `parserResponse.raw`, `status`, `createdAt` |
| `job_descriptions` | Uploaded JDs + exact JD parser output | `_id`, `userId`, `jobDescriptionText`, `parserResponse.raw`, `createdAt` |
| `generated_resumes` | Generated resumes + artifacts | `_id`, `userId`, `resumeId`, `jobDescriptionId`, `companyName`, `jobTitle`, `template`, `atsScore`, `keywordMatch`, `optimizedResumeJson`, `html`, `pdfUrl`, `verificationReport`, `generatedAt` |
| `generation_history` | Generation run audit | `_id`, `userId`, `status`, `tokensUsed`, `cloudflareModel`, `error`, `requestId`, `createdAt` |

> The authoritative MongoDB document model (validators, indexes, ER + data flow) lives in [`MONGODB SCHEMA/mongodb-schema.md`](../../MONGODB%20SCHEMA/mongodb-schema.md).

Canonical JSON Schemas:

| Schema file | Validates |
|---|---|
| [`schemas/resume.schema.json`](./schemas/resume.schema.json) | Source resume document (`resumes` collection + parser output). |
| [`schemas/job-description.schema.json`](./schemas/job-description.schema.json) | Job description document (`job_descriptions` collection + parser output). |
| [`schemas/optimized-resume.schema.json`](./schemas/optimized-resume.schema.json) | AI-generated optimized resume `{resume, atsAnalysis}` (stored in `generated_resumes.optimizedResumeJson`). |
| [`schemas/generation-response.schema.json`](./schemas/generation-response.schema.json) | `POST /api/resume/generate` response body. |
| [`schemas/error.schema.json`](./schemas/error.schema.json) | The standard error envelope. |

---

## 9. Environment Configuration (non-secrets)

| Setting | Dev | Staging | Prod |
|---|---|---|---|
| MongoDB connection | per env | per env | per env |
| Workers AI model | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | same | same (frozen on deploy) |
| Sync pipeline timeout | 60 s | 60 s | 60 s |
| Max resume upload | 10 MB | 10 MB | 10 MB |
| Max JD upload | 5 MB | 5 MB | 5 MB |

> Secrets (Google client ID, JWT secret, `X-API-Key` for the parsers, MongoDB credentials) are managed in the platform secret store and are **out of scope** for this contract.

---

## 10. Versioning & Changelog

| Version | Date | Notes |
|---|---|---|
| `1.0.0` | 2026-08-08 | Initial production contract. |

Change policy: additive changes bump patch/minor; breaking changes (renamed fields, removed endpoints, changed status codes) bump major and require a migration window. All consumers (Lovable, n8n, parser services) must pin the contract version they implement.

---

## 11. Consumers & Compliance Checklist

Before shipping, every consumer must verify:

- [ ] Uses the exact paths, methods, headers, and content types in this contract.
- [ ] Validates responses against the JSON Schemas in `schemas/`.
- [ ] Implements the standard error envelope from [`errors.md`](./errors.md).
- [ ] Sends `X-Request-Id` on every request and surfaces it in logs.
- [ ] Handles `429` with `Retry-After` and respects rate limits.
- [ ] Never calls internal pipeline endpoints with user tokens.

---

## 12. Related Documents

- [`authentication.md`](./authentication.md) — Auth flow
- [`resume.md`](./resume.md) — Resume APIs + parser contract
- [`job-description.md`](./job-description.md) — JD APIs + parser contract
- [`generation.md`](./generation.md) — Generation, download, delete, pipeline
- [`history.md`](./history.md) — History & listing
- [`errors.md`](./errors.md) — Error contract
