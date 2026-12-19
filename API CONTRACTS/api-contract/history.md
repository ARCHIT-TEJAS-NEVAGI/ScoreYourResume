# History API

**Contract Version:** `1.0.0`

Listing and detail endpoints for the user's past source resumes and generation runs. All list endpoints use the standard pagination envelope (README §7.7).

## Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/api/resume/history` | Bearer | List the user's uploaded resumes. |
| `GET` | `/api/generation/history` | Bearer | List the user's generation runs. |
| `GET` | `/api/generation/{generationId}` | Bearer | Fetch a single generation (used to poll async runs). |

---

## 1. `GET /api/resume/history`

List the authenticated user's source resumes, newest first.

### Request

| Property | Value |
|---|---|
| Method | `GET` |
| URL | `/api/resume/history` |
| Auth | Bearer token |

#### Query Parameters

| Param | Type | Required | Default | Rules |
|---|---|---|---|---|
| `page` | integer | No | `1` | `1 ≤ page` |
| `limit` | integer | No | `10` | `1 ≤ limit ≤ 100` |
| `sort` | enum | No | `createdAt_desc` | `createdAt_desc` \| `createdAt_asc` |
| `status` | enum | No | all | `processing` \| `completed` \| `failed` |
| `search` | string | No | — | Substring match on `fileName` (case-insensitive). |

#### Headers

| Header | Required | Value |
|---|---|---|
| `Authorization` | Yes | `Bearer <accessToken>` |
| `Accept` | Yes | `application/json` |

#### Example Request

```bash
curl -X GET "https://api.atsresumegen.com/api/resume/history?page=1&limit=10&status=completed" \
  -H "Authorization: Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9..."
```

### Response — `200 OK`

```json
{
  "success": true,
  "data": [
    {
      "id": "res_a1b2c3d4e5f678901234",
      "userId": "user_abc123def4567890a",
      "fileName": "Archit_Resume_2026.pdf",
      "fileType": "application/pdf",
      "fileSize": 245678,
      "status": "completed",
      "parsedData": { "personal": { "name": "Archit Nevagi" } },
      "language": "en",
      "createdAt": "2026-08-08T09:00:00.000Z",
      "updatedAt": "2026-08-08T09:00:01.842Z"
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 10,
    "total": 1,
    "totalPages": 1,
    "hasNextPage": false,
    "hasPreviousPage": false
  }
}
```

> For list views, `parsedData` is returned **without `rawText`** (bandwidth); use `GET /api/resume/{resumeId}` for the full document.

### Status Codes

| Code | When | `error.code` | Example message |
|---|---|---|---|
| `200` | List returned (may be empty). | — | — |
| `400` | Invalid `page`/`limit`/`sort`/`status`. | `INVALID_REQUEST` | `Query parameter "limit" must be between 1 and 100.` |
| `401` | Missing/invalid token. | `UNAUTHORIZED` | `Authentication required.` |
| `500` | Internal failure. | `INTERNAL_ERROR` | `An unexpected error occurred.` |

### Validation Rules

1. `page ≥ 1`, `1 ≤ limit ≤ 100`, `sort`/`status` must be valid enums (`422`/`400` otherwise).
2. Results are scoped to the authenticated user only.

---

## 2. `GET /api/generation/history`

List the user's generation runs, newest first.

### Request

| Property | Value |
|---|---|
| Method | `GET` |
| URL | `/api/generation/history` |
| Auth | Bearer token |

#### Query Parameters

| Param | Type | Required | Default | Rules |
|---|---|---|---|---|
| `page` | integer | No | `1` | `1 ≤ page` |
| `limit` | integer | No | `10` | `1 ≤ limit ≤ 100` |
| `sort` | enum | No | `createdAt_desc` | `createdAt_desc` \| `createdAt_asc` |
| `status` | enum | No | all | `processing` \| `completed` \| `failed` |

#### Headers

| Header | Required | Value |
|---|---|---|
| `Authorization` | Yes | `Bearer <accessToken>` |
| `Accept` | Yes | `application/json` |

#### Example Request

```bash
curl -X GET "https://api.atsresumegen.com/api/generation/history?page=1&limit=10" \
  -H "Authorization: Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9..."
```

### Response — `200 OK`

```json
{
  "success": true,
  "data": [
    {
      "id": "gen_1234567890abcdef0123",
      "userId": "user_abc123def4567890a",
      "resumeId": "res_a1b2c3d4e5f678901234",
      "generatedResumeId": "gr_f0e1d2c3b4a59687765a",
      "jobTitle": "Senior Backend Engineer",
      "companyName": "Acme",
      "template": "modern",
      "status": "completed",
      "atsScore": 87,
      "downloadUrl": "https://api.atsresumegen.com/api/resume/download/gr_f0e1d2c3b4a59687765a",
      "processingTime": "24.8s",
      "createdAt": "2026-08-08T09:30:00.000Z",
      "completedAt": "2026-08-08T09:30:25.000Z"
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 10,
    "total": 1,
    "totalPages": 1,
    "hasNextPage": false,
    "hasPreviousPage": false
  }
}
```

### Status Codes

| Code | When | `error.code` | Example message |
|---|---|---|---|
| `200` | List returned (may be empty). | — | — |
| `400` | Invalid query params. | `INVALID_REQUEST` | `Query parameter "page" must be a positive integer.` |
| `401` | Missing/invalid token. | `UNAUTHORIZED` | `Authentication required.` |
| `500` | Internal failure. | `INTERNAL_ERROR` | `An unexpected error occurred.` |

### Validation Rules

1. Same pagination rules as §1.
2. Scoped to the authenticated user.

---

## 3. `GET /api/generation/{generationId}`

Fetch a single generation record. Also used to poll async generation runs.

### Request

| Property | Value |
|---|---|
| Method | `GET` |
| URL | `/api/generation/{generationId}` |
| Auth | Bearer token |

#### Path Parameters

| Param | Type | Required | Rules |
|---|---|---|---|
| `generationId` | string | Yes | A `gen_…` ID belonging to the caller. |

#### Headers

| Header | Required | Value |
|---|---|---|
| `Authorization` | Yes | `Bearer <accessToken>` |
| `Accept` | Yes | `application/json` |

#### Example Request

```bash
curl -X GET "https://api.atsresumegen.com/api/generation/gen_1234567890abcdef0123" \
  -H "Authorization: Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9..."
```

### Response — `200 OK`

```json
{
  "success": true,
  "generation": {
    "id": "gen_1234567890abcdef0123",
    "userId": "user_abc123def4567890a",
    "resumeId": "res_a1b2c3d4e5f678901234",
    "generatedResumeId": "gr_f0e1d2c3b4a59687765a",
    "jobTitle": "Senior Backend Engineer",
    "companyName": "Acme",
    "template": "classic",
    "status": "completed",
    "atsScore": 87,
    "summary": "Optimized resume emphasizes Node.js, PostgreSQL…",
    "keywordMatch": [
      { "keyword": "node.js", "found": true, "required": true, "importance": "critical", "score": 1.0 }
    ],
    "optimizedResume": {
      "resume": {
        "contact": { "name": "Archit Nevagi", "email": "archit@example.com" },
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
        "matchedKeywords": ["node.js", "postgresql", "aws"],
        "missingKeywords": ["kubernetes"],
        "strengths": [],
        "improvements": []
      }
    },
    "downloadUrl": "https://api.atsresumegen.com/api/resume/download/gr_f0e1d2c3b4a59687765a",
    "processingTime": "24.8s",
    "error": null,
    "createdAt": "2026-08-08T09:30:00.000Z",
    "completedAt": "2026-08-08T09:30:25.000Z"
  }
}
```

| Field | Type | Description |
|---|---|---|
| `status` | enum | `processing` \| `completed` \| `failed`. |
| `optimizedResume` | object \| null | Full generated resume once `completed`. |
| `keywordMatch` | array | Per-keyword analysis (generation.md §4). |
| `error` | object \| null | Standard error envelope if `status: failed`. |
| `completedAt` | string \| null | ISO 8601 UTC when the run finished. |

### Status Codes

| Code | When | `error.code` | Example message |
|---|---|---|---|
| `200` | Generation found. | — | — |
| `401` | Missing/invalid token. | `UNAUTHORIZED` | `Authentication required.` |
| `404` | Generation not found / not owned by caller. | `GENERATION_NOT_FOUND` | `Generation not found.` |
| `500` | Internal failure. | `INTERNAL_ERROR` | `An unexpected error occurred.` |

### Validation Rules

1. `generationId` must match `^gen_[a-z0-9]{16,}$` (else `404`).
2. Scoped to the authenticated user (`404` on foreign ID).
3. When used for polling: poll with `?`-less backoff, e.g. every 3 s until `status ∈ {completed, failed}` or a client timeout (max 120 s) is reached.

---

## Related

- Resume documents: [`resume.md`](./resume.md)
- Generation pipeline & async mode: [`generation.md`](./generation.md)
- Pagination conventions: README §7.7
- Errors: [`errors.md`](./errors.md)
