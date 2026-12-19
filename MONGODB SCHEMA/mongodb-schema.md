# MongoDB Schema — AI ATS Resume Generator

**Production-ready schema design for MongoDB Atlas.**

| | |
|---|---|
| Target | MongoDB Atlas (7.0+ recommended, M10+ for production workloads) |
| Storage engine | WiredTiger |
| Naming | `camelCase` fields · `snake_case` collections · plural collection names |
| Primary keys | `ObjectId` for every `_id`; cross-collection references stored as `objectId` fields named `<entity>Id` |
| Timestamps | BSON `Date` (UTC milliseconds) |
| Validation | `$jsonSchema` on every collection, `validationLevel: "strict"`, `validationAction: "error"` |
| Files & binaries | **Never stored in MongoDB.** Original files and generated PDFs live in object storage (Cloudflare R2 / S3); MongoDB stores metadata + URL |
| Relation policy | References via `ObjectId`. Embed only small, always-loaded, owned data (e.g. `settings`, token breakdown). Do **not** embed large documents |

---

## 1. Data Flow (who writes what)

1. User uploads a **resume** → resume parser API → one `resumes` document (parser response stored verbatim).
2. User uploads or pastes a **job description** → JD parser API → one `job_descriptions` document.
3. **ATS Optimizer** runs against (resume, JD) → one `generated_resumes` document (`optimizedResumeJson` stored verbatim, `atsScore`, `keywordMatch`).
4. Renderer produces **HTML** → stored in `generated_resumes.html`; **PDF** → object storage → `pdfUrl`.
5. **Verification AI** checks the output → `verificationReport` (stored verbatim).
6. Every generation attempt writes one `generation_history` row (`status`, tokens, model, timing) for audit, billing, and observability.

**Write pattern:** the collections are written once by the pipeline and then updated by later stages (`verificationReport`, `html`, `pdfUrl`, status transitions). Use `$setOnInsert` for `createdAt`-style fields, `$set` for everything else, and `updateOne({ _id }, { $set: ... })` — never overwrite a whole document with a blind `replaceOne` or you risk clobbering a concurrent pipeline step.

---

## 2. Collection: `users`

Stores authentication identity, profile, and per-user preferences.

### Fields

| Field | BSON type | Required | Default | Notes |
|---|---|---|---|---|
| `_id` | objectId | ✅ | auto | |
| `googleId` | string | — | — | Optional Google OAuth `sub` claim. Sparse-unique index |
| `authProvider` | enum(`local`,`google`) | — | `"local"` | Authentication provider |
| `passwordHash` | string | — | — | Salted password hash for local auth |
| `email` | string | ✅ | — | Stored **lowercased**; unique index |
| `name` | string | ✅ | — | 1–200 chars |
| `profilePicture` | string | — | `""` | Google profile picture URL |
| `createdAt` | date | ✅ | server time | |
| `updatedAt` | date | ✅ | server time | Touch on every mutation |
| `lastLogin` | date | ✅ | = `createdAt` | Refresh on each auth |
| `settings` | object | — | `{}` | User prefs (embedded, small) |

`settings` sub-fields (all optional):

| Field | BSON type | Default |
|---|---|---|
| `defaultTemplate` | string | `"classic"` |
| `theme` | enum(`light`,`dark`) | `"light"` |
| `defaultAtsTarget` | number (0–100) | `85` |
| `emailNotifications` | bool | `true` |

### JSON Schema Validation

```json
{
  "$jsonSchema": {
    "bsonType": "object",
    "title": "Users",
    "required": ["email", "name", "createdAt", "updatedAt", "lastLogin"],
    "properties": {
      "_id": { "bsonType": "objectId" },
      "googleId": { "bsonType": "string", "minLength": 1, "maxLength": 128 },
      "authProvider": { "enum": ["local", "google"] },
      "passwordHash": { "bsonType": "string", "maxLength": 512 },
      "email": { "bsonType": "string", "pattern": "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", "maxLength": 320 },
      "name": { "bsonType": "string", "minLength": 1, "maxLength": 200 },
      "profilePicture": { "bsonType": "string", "maxLength": 2048 },
      "createdAt": { "bsonType": "date" },
      "updatedAt": { "bsonType": "date" },
      "lastLogin": { "bsonType": "date" },
      "settings": {
        "bsonType": "object",
        "additionalProperties": true,
        "properties": {
          "defaultTemplate": { "bsonType": "string", "maxLength": 50 },
          "theme": { "enum": ["light", "dark"] },
          "defaultAtsTarget": { "bsonType": "number", "minimum": 0, "maximum": 100 },
          "emailNotifications": { "bsonType": "bool" }
        }
      }
    },
    "additionalProperties": true
  }
}
```

### Indexes

```js
db.users.createIndex({ email: 1 },    { unique: true, name: "uq_users_email" });
db.users.createIndex({ googleId: 1 }, { unique: true, sparse: true, name: "uq_users_googleId" });
db.users.createIndex({ lastLogin: 1 },{ name: "ix_users_lastLogin" });
```

### Query patterns served

- OAuth login / profile lookup: `findOne({ googleId })`, `findOne({ email })` → unique indexes.
- Admin "recently active" view: `find().sort({ lastLogin: -1 })`.

---

## 3. Collection: `resumes`

One document per uploaded original resume, including the **exact** parser API response.

### Fields

| Field | BSON type | Required | Default | Notes |
|---|---|---|---|---|
| `_id` | objectId | ✅ | auto | |
| `userId` | objectId | ✅ | — | Ref → `users._id` |
| `originalFile` | object | ✅ | — | Object-storage reference, see below |
| `originalFileName` | string | ✅ | — | Sanitized filename, ≤255 chars |
| `fileType` | string | ✅ | — | enum: `pdf`,`docx`,`doc`,`txt`,`png`,`jpg`,`jpeg`,`jfif`,`other` — lowercase extension returned by the parser |
| `fileSize` | number | ✅ | — | Bytes |
| `parserResponse` | object | ✅ | — | Wraps the **exact** parser response |
| `uploadedAt` | date | ✅ | server time | |
| `updatedAt` | date | ✅ | server time | |

`originalFile` sub-fields:

| Field | BSON type | Required | Notes |
|---|---|---|---|
| `storageProvider` | enum(`cloudflare-r2`,`s3`,`gcs`,`gridfs`) | ✅ | |
| `storageKey` | string | ✅ | Key in the bucket |
| `url` | string | — | Pre-signed / CDN URL |
| `checksumSha256` | string (64) | — | Integrity check on download |

`parserResponse` sub-fields — **`raw` is the exact JSON returned by the parser API, stored verbatim, never transformed**:

| Field | BSON type | Required | Notes |
|---|---|---|---|
| `provider` | string | — | Parser service name |
| `model` | string | — | Parser model/version |
| `raw` | object \| array | ✅ | **Exact API response** |
| `parsedAt` | date | — | |
| `processingTimeMs` | number | — | |

### JSON Schema Validation

```json
{
  "$jsonSchema": {
    "bsonType": "object",
    "title": "Resumes",
    "required": ["userId", "originalFile", "originalFileName", "fileType", "fileSize", "parserResponse", "uploadedAt"],
    "properties": {
      "_id": { "bsonType": "objectId" },
      "userId": { "bsonType": "objectId", "description": "Ref -> users._id" },
      "originalFile": {
        "bsonType": "object",
        "additionalProperties": true,
        "required": ["storageProvider", "storageKey"],
        "properties": {
          "storageProvider": { "enum": ["cloudflare-r2", "s3", "gcs", "gridfs"] },
          "storageKey": { "bsonType": "string" },
          "url": { "bsonType": "string" },
          "checksumSha256": { "bsonType": "string", "minLength": 64, "maxLength": 64 }
        }
      },
      "originalFileName": { "bsonType": "string", "maxLength": 255 },
      "fileType": { "enum": ["pdf", "docx", "doc", "txt", "png", "jpg", "jpeg", "jfif", "other"] },
      "fileSize": { "bsonType": "number", "minimum": 0 },
      "parserResponse": {
        "bsonType": "object",
        "additionalProperties": true,
        "required": ["raw"],
        "properties": {
          "provider": { "bsonType": "string", "maxLength": 100 },
          "model": { "bsonType": "string", "maxLength": 100 },
          "raw": { "bsonType": ["object", "array"], "description": "EXACT parser API response, stored verbatim." },
          "parsedAt": { "bsonType": "date" },
          "processingTimeMs": { "bsonType": "number", "minimum": 0 }
        }
      },
      "uploadedAt": { "bsonType": "date" },
      "updatedAt": { "bsonType": "date" }
    },
    "additionalProperties": true
  }
}
```

### Indexes

```js
db.resumes.createIndex({ userId: 1, uploadedAt: -1 }, { name: "ix_resumes_userId_uploadedAt" });
db.resumes.createIndex({ uploadedAt: 1 },            { name: "ix_resumes_uploadedAt" });
db.resumes.createIndex({ userId: 1, fileType: 1 },   { name: "ix_resumes_userId_fileType" });
```

### Query patterns served

- "My resumes, newest first": `find({ userId }).sort({ uploadedAt: -1 })` → compound index.
- "Resume for a generation": `findOne({ _id: resumeId })` by primary key.

---

## 4. Collection: `job_descriptions`

One document per uploaded/pasted job description, including the **exact** JD parser response.

### Fields

| Field | BSON type | Required | Default | Notes |
|---|---|---|---|---|
| `_id` | objectId | ✅ | auto | |
| `userId` | objectId | ✅ | — | Ref → `users._id` |
| `originalFile` | object | — | — | Only when JD uploaded as a file |
| `originalFileName` | string | — | — | |
| `jobDescriptionText` | string | ✅ | — | Full raw text (pasted or extracted) |
| `parserResponse` | object | ✅ | — | Wraps the **exact** parser response |
| `uploadedAt` | date | ✅ | server time | |
| `updatedAt` | date | ✅ | server time | |

`parserResponse` and `originalFile` sub-fields mirror `resumes`.

### JSON Schema Validation

```json
{
  "$jsonSchema": {
    "bsonType": "object",
    "title": "JobDescriptions",
    "required": ["userId", "jobDescriptionText", "parserResponse", "uploadedAt"],
    "properties": {
      "_id": { "bsonType": "objectId" },
      "userId": { "bsonType": "objectId", "description": "Ref -> users._id" },
      "originalFile": {
        "bsonType": "object",
        "additionalProperties": true,
        "required": ["storageProvider", "storageKey"],
        "properties": {
          "storageProvider": { "enum": ["cloudflare-r2", "s3", "gcs", "gridfs"] },
          "storageKey": { "bsonType": "string" },
          "url": { "bsonType": "string" },
          "checksumSha256": { "bsonType": "string", "minLength": 64, "maxLength": 64 }
        }
      },
      "originalFileName": { "bsonType": "string", "maxLength": 255 },
      "jobDescriptionText": { "bsonType": "string", "minLength": 1 },
      "parserResponse": {
        "bsonType": "object",
        "additionalProperties": true,
        "required": ["raw"],
        "properties": {
          "provider": { "bsonType": "string", "maxLength": 100 },
          "model": { "bsonType": "string", "maxLength": 100 },
          "raw": { "bsonType": ["object", "array"], "description": "EXACT parser API response, stored verbatim." },
          "parsedAt": { "bsonType": "date" },
          "processingTimeMs": { "bsonType": "number", "minimum": 0 }
        }
      },
      "uploadedAt": { "bsonType": "date" },
      "updatedAt": { "bsonType": "date" }
    },
    "additionalProperties": true
  }
}
```

### Indexes

```js
db.job_descriptions.createIndex({ userId: 1, uploadedAt: -1 }, { name: "ix_jobdescriptions_userId_uploadedAt" });
db.job_descriptions.createIndex({ uploadedAt: 1 },            { name: "ix_jobdescriptions_uploadedAt" });
```

### Query patterns served

- "My JDs, newest first": `find({ userId }).sort({ uploadedAt: -1 })`.
- "JD for a generation": `findOne({ _id: jobDescriptionId })`.

---

## 5. Collection: `generated_resumes`

One document per generated (optimized) resume. The centerpiece: `optimizedResumeJson` is the **exact** output of the ATS Optimizer; `verificationReport` is the **exact** output of the Verification AI.

### Fields

| Field | BSON type | Required | Default | Notes |
|---|---|---|---|---|
| `_id` | objectId | ✅ | auto | |
| `userId` | objectId | ✅ | — | Ref → `users._id` |
| `resumeId` | objectId | ✅ | — | Ref → `resumes._id` |
| `jobDescriptionId` | objectId | ✅ | — | Ref → `job_descriptions._id` |
| `companyName` | string | ✅ | — | From JD parser output |
| `jobTitle` | string | ✅ | — | From JD parser output |
| `template` | string | ✅ | `"classic"` | enum: `classic`,`modern`,`executive`,`minimal`,`technical` — must match the Resume Renderer |
| `atsScore` | number (0–100) | ✅ | — | ATS compatibility score |
| `keywordMatch` | object | — | — | Keyword coverage detail |
| `optimizedResumeJson` | object | ✅ | — | **Exact** ATS Optimizer JSON, verbatim |
| `html` | string | — | — | Rendered HTML (50–200 KB typical) |
| `pdfUrl` | string | — | — | PDF in object storage |
| `verificationReport` | object | — | — | Wraps **exact** Verification AI JSON |
| `generatedAt` | date | ✅ | server time | |

`keywordMatch` sub-fields:

| Field | BSON type | Notes |
|---|---|---|
| `score` | number (0–100) | |
| `matchedKeywords` | array<string> | Keywords present in the optimized resume |
| `missingKeywords` | array<string> | JD keywords still absent |

`verificationReport` sub-fields — **`raw` is the exact Verification AI response, stored verbatim**:

| Field | BSON type | Notes |
|---|---|---|
| `status` | enum(`passed`,`failed`,`review`) | |
| `raw` | object \| array | **Exact Verification AI JSON** |

### JSON Schema Validation

```json
{
  "$jsonSchema": {
    "bsonType": "object",
    "title": "GeneratedResumes",
    "required": ["userId", "resumeId", "jobDescriptionId", "companyName", "jobTitle", "template", "atsScore", "optimizedResumeJson", "generatedAt"],
    "properties": {
      "_id": { "bsonType": "objectId" },
      "userId": { "bsonType": "objectId", "description": "Ref -> users._id" },
      "resumeId": { "bsonType": "objectId", "description": "Ref -> resumes._id" },
      "jobDescriptionId": { "bsonType": "objectId", "description": "Ref -> job_descriptions._id" },
      "companyName": { "bsonType": "string", "maxLength": 200 },
      "jobTitle": { "bsonType": "string", "maxLength": 200 },
      "template": { "enum": ["classic", "modern", "executive", "minimal", "technical"] },
      "atsScore": { "bsonType": "number", "minimum": 0, "maximum": 100 },
      "keywordMatch": {
        "bsonType": "object",
        "additionalProperties": true,
        "properties": {
          "score": { "bsonType": "number", "minimum": 0, "maximum": 100 },
          "matchedKeywords": { "bsonType": "array", "items": { "bsonType": "string" } },
          "missingKeywords": { "bsonType": "array", "items": { "bsonType": "string" } }
        }
      },
      "optimizedResumeJson": { "bsonType": "object", "description": "EXACT ATS Optimizer JSON, stored verbatim." },
      "html": { "bsonType": "string" },
      "pdfUrl": { "bsonType": "string" },
      "verificationReport": {
        "bsonType": "object",
        "additionalProperties": true,
        "properties": {
          "status": { "enum": ["passed", "failed", "review"] },
          "raw": { "bsonType": ["object", "array"], "description": "EXACT Verification AI JSON, stored verbatim." }
        }
      },
      "generatedAt": { "bsonType": "date" }
    },
    "additionalProperties": true
  }
}
```

### Indexes

```js
db.generated_resumes.createIndex({ userId: 1, generatedAt: -1 },       { name: "ix_generatedresumes_userId_generatedAt" });
db.generated_resumes.createIndex({ resumeId: 1 },                      { name: "ix_generatedresumes_resumeId" });
db.generated_resumes.createIndex({ jobDescriptionId: 1 },              { name: "ix_generatedresumes_jobDescriptionId" });
db.generated_resumes.createIndex({ companyName: 1 },                   { name: "ix_generatedresumes_companyName" });
db.generated_resumes.createIndex({ resumeId: 1, jobDescriptionId: 1 }, { name: "ix_generatedresumes_resumeId_jobDescriptionId" });
```

### Query patterns served

- "My generated resumes, newest first": `find({ userId }).sort({ generatedAt: -1 })`.
- "Everything built from one resume": `find({ resumeId })`.
- "Everything targeting one JD": `find({ jobDescriptionId })`.
- "Browse by company" (spec-required): `find({ companyName })`.
- Dedup guard before re-running the optimizer: `findOne({ resumeId, jobDescriptionId })`.

---

## 6. Collection: `generation_history`

Append-only audit/telemetry log: one row per generation attempt (including failed ones). Also the billing source of truth.

### Fields

| Field | BSON type | Required | Default | Notes |
|---|---|---|---|---|
| `_id` | objectId | ✅ | auto | |
| `userId` | objectId | ✅ | — | Ref → `users._id` |
| `resumeId` | objectId | — | — | Ref → `resumes._id` |
| `jobDescriptionId` | objectId | — | — | Ref → `job_descriptions._id` |
| `generatedResumeId` | objectId | — | — | Ref → `generated_resumes._id`; absent until success |
| `processingTime` | number | — | — | End-to-end ms |
| `tokensUsed` | object | — | — | Token + cost breakdown |
| `cloudflareModel` | string | — | — | Workers AI model id |
| `status` | string | ✅ | `"queued"` | enum below |
| `error` | object | — | — | Populated on `failed`/`partial` |
| `requestId` | string | — | — | Trace id for observability |
| `createdAt` | date | ✅ | server time | Carries TTL for retention |

`status` enum: `queued` → `processing` → `completed` | `failed` | `partial`.

`tokensUsed` sub-fields:

| Field | BSON type | Notes |
|---|---|---|
| `input` | number | Prompt tokens |
| `output` | number | Completion tokens |
| `total` | number | input + output |
| `estimatedCostUsd` | number | For billing dashboards |

### JSON Schema Validation

```json
{
  "$jsonSchema": {
    "bsonType": "object",
    "title": "GenerationHistory",
    "required": ["userId", "status", "createdAt"],
    "properties": {
      "_id": { "bsonType": "objectId" },
      "userId": { "bsonType": "objectId", "description": "Ref -> users._id" },
      "resumeId": { "bsonType": "objectId", "description": "Ref -> resumes._id" },
      "jobDescriptionId": { "bsonType": "objectId", "description": "Ref -> job_descriptions._id" },
      "generatedResumeId": { "bsonType": "objectId", "description": "Ref -> generated_resumes._id. Absent while queued/processing." },
      "processingTime": { "bsonType": "number", "minimum": 0 },
      "tokensUsed": {
        "bsonType": "object",
        "additionalProperties": true,
        "properties": {
          "input": { "bsonType": "number", "minimum": 0 },
          "output": { "bsonType": "number", "minimum": 0 },
          "total": { "bsonType": "number", "minimum": 0 },
          "estimatedCostUsd": { "bsonType": "number", "minimum": 0 }
        }
      },
      "cloudflareModel": { "bsonType": "string", "maxLength": 200 },
      "status": { "enum": ["queued", "processing", "completed", "failed", "partial"] },
      "error": { "bsonType": "object", "additionalProperties": true },
      "requestId": { "bsonType": "string" },
      "createdAt": { "bsonType": "date" }
    },
    "additionalProperties": true
  }
}
```

### Indexes

```js
db.generation_history.createIndex({ userId: 1, createdAt: -1 },  { name: "ix_generationhistory_userId_createdAt" });
db.generation_history.createIndex({ status: 1, createdAt: -1 },   { name: "ix_generationhistory_status_createdAt" });
db.generation_history.createIndex({ createdAt: 1 },               { name: "ttl_generationhistory_createdAt", expireAfterSeconds: 7776000 });
db.generation_history.createIndex({ generatedResumeId: 1 },       { name: "ix_generationhistory_generatedResumeId", sparse: true });
```

> **TTL note:** `ttl_generationhistory_createdAt` (90 days = 7,776,000 s) expires old rows automatically. The TTL monitor runs ~every 60 s, so deletions lag slightly. TTL requires a **single-field** index on the date field — it cannot be part of a compound index. Sparse on `generatedResumeId` because that field is absent while a job is queued/processing.

### Query patterns served

- "My generation history, newest first": `find({ userId }).sort({ createdAt: -1 })`.
- Ops: stuck/failed backlog `find({ status: "processing" }).sort({ createdAt: 1 })`.
- Cost reporting: `aggregate` over `tokensUsed.estimatedCostUsd` grouped by day/`cloudflareModel`.

---

## 7. Relationships

| From | To | Cardinality | Via |
|---|---|---|---|
| `users` | `resumes` | 1 → N | `resumes.userId` |
| `users` | `job_descriptions` | 1 → N | `job_descriptions.userId` |
| `users` | `generated_resumes` | 1 → N | `generated_resumes.userId` |
| `users` | `generation_history` | 1 → N | `generation_history.userId` |
| `resumes` | `generated_resumes` | 1 → N | `generated_resumes.resumeId` |
| `job_descriptions` | `generated_resumes` | 1 → N | `generated_resumes.jobDescriptionId` |
| `generated_resumes` | `generation_history` | 1 → 1 | `generation_history.generatedResumeId` |

- All references are **unidirectional** `ObjectId` fields. No `$lookup`-in-writing, no duplicate embedding of large payloads.
- If a user is deleted: cascade-delete owned docs (app-level) — a `users` document has no embedded children.
- `resumes` and `job_descriptions` are independent (a resume can be optimized against many JDs; the JD doesn't live inside the resume).

---

## 8. ER Diagram (Mermaid)

```mermaid
erDiagram
    USERS ||--o{ RESUMES : "uploads"
    USERS ||--o{ JOB_DESCRIPTIONS : "uploads"
    USERS ||--o{ GENERATED_RESUMES : "generates"
    USERS ||--o{ GENERATION_HISTORY : "audits"
    RESUMES ||--o{ GENERATED_RESUMES : "optimized to"
    JOB_DESCRIPTIONS ||--o{ GENERATED_RESUMES : "targeted by"
    GENERATED_RESUMES |o--o{ GENERATION_HISTORY : "logged by"

    USERS {
        objectId _id PK
        string googleId UK
        string email UK
        string name
        string profilePicture
        date createdAt
        date updatedAt
        date lastLogin
        object settings
    }
    RESUMES {
        objectId _id PK
        objectId userId FK
        object originalFile
        string originalFileName
        string fileType
        number fileSize
        object parserResponse
        date uploadedAt
        date updatedAt
    }
    JOB_DESCRIPTIONS {
        objectId _id PK
        objectId userId FK
        object originalFile
        string originalFileName
        string jobDescriptionText
        object parserResponse
        date uploadedAt
        date updatedAt
    }
    GENERATED_RESUMES {
        objectId _id PK
        objectId userId FK
        objectId resumeId FK
        objectId jobDescriptionId FK
        string companyName
        string jobTitle
        string template
        number atsScore
        object keywordMatch
        object optimizedResumeJson
        string html
        string pdfUrl
        object verificationReport
        date generatedAt
    }
    GENERATION_HISTORY {
        objectId _id PK
        objectId userId FK
        objectId resumeId FK
        objectId jobDescriptionId FK
        objectId generatedResumeId FK
        number processingTime
        object tokensUsed
        string cloudflareModel
        string status
        object error
        string requestId
        date createdAt
    }
```

---

## 9. Relationship / Flow Diagram (Mermaid)

```mermaid
flowchart LR
    subgraph INPUTS
        R["resumes (original + parserResponse)"]
        JD["job_descriptions (text + parserResponse)"]
    end
    subgraph PIPELINE
        OPT["ATS Optimizer"]
        RND["HTML renderer + PDF (R2/S3)"]
        VER["Verification AI"]
    end
    subgraph OUTPUT
        GR["generated_resumes"]
        H["generation_history (audit / billing)"]
    end
    U["users"] --> R
    U --> JD
    R --> OPT
    JD --> OPT
    OPT --> GR
    GR --> RND
    GR --> VER
    VER --> GR
    U --> H
    GR --> H
```

---

## 10. Deploying Validation

Create a collection **with** validation:

```js
use("ats_resume_generator");

db.createCollection("users", {
  validator: { "$jsonSchema": { /* users validator */ } },
  validationLevel: "strict",   // apply to all inserts + updates
  validationAction: "error"    // reject invalid writes
});
```

Add or change validation on an **existing** collection (recommended for staged rollout):

```js
use("ats_resume_generator");

db.runCommand({
  collMod: "users",
  validator: { "$jsonSchema": { /* users validator */ } },
  validationLevel: "strict",
  validationAction: "error"
});
```

Reusable validator files are in `validation/*.json`:

```js
use("ats_resume_generator");
db.runCommand({
  collMod: "generated_resumes",
  validator: JSON.parse(cat("validation/generated_resumes.json")),
  validationLevel: "strict",
  validationAction: "error"
});
```

**Rollout safety:** start with `validationLevel: "moderate"` (validate only new inserts, ignore pre-existing docs), confirm no rejected writes in logs, then move to `strict`.

---

## 11. Example Documents

### users

```json
{
  "_id": { "$oid": "64f1c9d2e4b0a1b2c3d4e5f0" },
  "googleId": "11223344556677889900",
  "email": "priya.sharma@example.com",
  "name": "Priya Sharma",
  "profilePicture": "https://lh3.googleusercontent.com/a/abc123",
  "createdAt": { "$date": "2026-01-15T09:30:00Z" },
  "updatedAt": { "$date": "2026-08-08T07:12:00Z" },
  "lastLogin": { "$date": "2026-08-08T07:12:00Z" },
  "settings": {
    "defaultTemplate": "classic",
    "theme": "dark",
    "defaultAtsTarget": 90,
    "emailNotifications": true
  }
}
```

### resumes

```json
{
  "_id": { "$oid": "66f1c9d2e4b0a1b2c3d4e5f1" },
  "userId": { "$oid": "64f1c9d2e4b0a1b2c3d4e5f0" },
  "originalFile": {
    "storageProvider": "cloudflare-r2",
    "storageKey": "uploads/66f1c9d2e4b0a1b2c3d4e5f1/original_resume.pdf",
    "url": "https://resumes.example.com/uploads/66f1c9d2e4b0a1b2c3d4e5f1/original_resume.pdf",
    "checksumSha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"
  },
  "originalFileName": "Priya_Sharma_Resume_2026.pdf",
  "fileType": "pdf",
  "fileSize": 245678,
  "parserResponse": {
    "provider": "resume-parser-api",
    "model": "resume-parser-v2",
    "raw": {
      "contactInfo": {
        "name": "Priya Sharma",
        "email": "priya.sharma@example.com",
        "phone": "+1-555-0100",
        "location": "Austin, TX",
        "linkedin": "linkedin.com/in/priyasharma"
      },
      "summary": "Full-stack engineer with 6 years of experience building scalable web applications.",
      "experience": [
        {
          "company": "Acme Corp",
          "title": "Senior Software Engineer",
          "startDate": "2022-04",
          "endDate": "Present",
          "bullets": [
            "Led migration of 12 microservices to Kubernetes, cutting deploy time by 70%.",
            "Improved API latency from 240ms to 90ms by adding Redis caching."
          ]
        },
        {
          "company": "Beta Inc",
          "title": "Software Engineer",
          "startDate": "2020-01",
          "endDate": "2022-03",
          "bullets": [
            "Built a React dashboard used by 400 internal users.",
            "Wrote Node.js APIs serving 2M requests/day."
          ]
        }
      ],
      "education": [
        { "institution": "UT Austin", "degree": "B.S. Computer Science", "year": 2019 }
      ],
      "skills": ["Node.js", "React", "MongoDB", "Docker", "AWS", "Redis"]
    },
    "parsedAt": { "$date": "2026-08-05T10:00:00Z" },
    "processingTimeMs": 1240
  },
  "uploadedAt": { "$date": "2026-08-05T10:00:00Z" },
  "updatedAt": { "$date": "2026-08-05T10:00:00Z" }
}
```

### job_descriptions

```json
{
  "_id": { "$oid": "66f1c9d2e4b0a1b2c3d4e5f2" },
  "userId": { "$oid": "64f1c9d2e4b0a1b2c3d4e5f0" },
  "originalFileName": "Senior_Full_Stack_Engineer_JD.txt",
  "jobDescriptionText": "Acme Corp is hiring a Senior Full Stack Engineer. You will own features across React, Node.js, and MongoDB... Must-haves: 5+ years experience, Kubernetes, CI/CD, AWS.",
  "parserResponse": {
    "provider": "jd-parser-api",
    "model": "jd-parser-v1",
    "raw": {
      "companyName": "Acme Corp",
      "jobTitle": "Senior Full Stack Engineer",
      "requiredSkills": ["React", "Node.js", "MongoDB", "Kubernetes", "CI/CD", "AWS", "Docker"],
      "preferredSkills": ["GraphQL", "Terraform"],
      "yearsExperience": 5,
      "location": "Remote (US)",
      "salaryRange": "$150k - $190k"
    },
    "parsedAt": { "$date": "2026-08-05T11:15:00Z" },
    "processingTimeMs": 890
  },
  "uploadedAt": { "$date": "2026-08-05T11:15:00Z" },
  "updatedAt": { "$date": "2026-08-05T11:15:00Z" }
}
```

### generated_resumes

```json
{
  "_id": { "$oid": "66f1c9d2e4b0a1b2c3d4e5f3" },
  "userId": { "$oid": "64f1c9d2e4b0a1b2c3d4e5f0" },
  "resumeId": { "$oid": "66f1c9d2e4b0a1b2c3d4e5f1" },
  "jobDescriptionId": { "$oid": "66f1c9d2e4b0a1b2c3d4e5f2" },
  "companyName": "Acme Corp",
  "jobTitle": "Senior Full Stack Engineer",
  "template": "executive",
  "atsScore": 92,
  "keywordMatch": {
    "score": 88,
    "matchedKeywords": ["React", "Node.js", "MongoDB", "Kubernetes", "CI/CD", "AWS", "Docker"],
    "missingKeywords": ["GraphQL", "Terraform"]
  },
  "optimizedResumeJson": {
    "contactInfo": {
      "name": "Priya Sharma",
      "email": "priya.sharma@example.com",
      "phone": "+1-555-0100",
      "location": "Austin, TX (Remote)",
      "linkedin": "linkedin.com/in/priyasharma"
    },
    "summary": "Senior Full Stack Engineer with 6 years of experience shipping high-traffic React and Node.js applications at scale. Expert in MongoDB, Kubernetes, and CI/CD on AWS.",
    "experience": [
      {
        "company": "Acme Corp",
        "title": "Senior Software Engineer",
        "startDate": "2022-04",
        "endDate": "Present",
        "bullets": [
          "Led migration of 12 microservices to Kubernetes with CI/CD pipelines, cutting deploy time by 70%.",
          "Improved API latency from 240ms to 90ms by adding Redis caching and MongoDB index optimization."
        ]
      },
      {
        "company": "Beta Inc",
        "title": "Software Engineer",
        "startDate": "2020-01",
        "endDate": "2022-03",
        "bullets": [
          "Built a React dashboard used by 400 internal users, served by Node.js APIs handling 2M requests/day."
        ]
      }
    ],
    "education": [
      { "institution": "UT Austin", "degree": "B.S. Computer Science", "year": 2019 }
    ],
    "skills": ["React", "Node.js", "MongoDB", "Kubernetes", "CI/CD", "AWS", "Docker", "Redis"],
    "keywordsUsed": ["microservices", "Kubernetes", "CI/CD", "Redis", "caching", "scalability"]
  },
  "html": "<!DOCTYPE html><html><head><title>Priya Sharma</title></head><body><div class=\"resume\">...</div></body></html>",
  "pdfUrl": "https://resumes.example.com/generated/66f1c9d2e4b0a1b2c3d4e5f3/priya-sharma-acme-fullstack.pdf",
  "verificationReport": {
    "status": "passed",
    "raw": {
      "verified": true,
      "checks": {
        "contactInfoPresent": true,
        "noFabricatedInfo": true,
        "accuracyScore": 95,
        "issueCount": 0,
        "issues": []
      }
    }
  },
  "generatedAt": { "$date": "2026-08-05T12:30:00Z" }
}
```

### generation_history

```json
{
  "_id": { "$oid": "66f1c9d2e4b0a1b2c3d4e5f4" },
  "userId": { "$oid": "64f1c9d2e4b0a1b2c3d4e5f0" },
  "resumeId": { "$oid": "66f1c9d2e4b0a1b2c3d4e5f1" },
  "jobDescriptionId": { "$oid": "66f1c9d2e4b0a1b2c3d4e5f2" },
  "generatedResumeId": { "$oid": "66f1c9d2e4b0a1b2c3d4e5f3" },
  "processingTime": 18400,
  "tokensUsed": {
    "input": 5200,
    "output": 4100,
    "total": 9300,
    "estimatedCostUsd": 0.042
  },
  "cloudflareModel": "@cf/meta/llama-3.1-8b-instruct",
  "status": "completed",
  "requestId": "req_01j2xyzabc",
  "createdAt": { "$date": "2026-08-05T12:30:00Z" }
}
```

---

## 12. Production Best Practices

1. **Binaries never in MongoDB.** Original files and PDFs → Cloudflare R2 / S3. MongoDB stores a storage reference + checksum + URL. Keeps documents small and backups lean.
2. **Store vendor JSON verbatim.** `parserResponse.raw`, `optimizedResumeJson`, and `verificationReport.raw` are exact API outputs — do not normalize or reshape them. Extract projections for query fields (e.g. `atsScore`, `companyName`) and store those alongside.
3. **Scores as numbers 0–100, with `minimum`/`maximum` enforced** by the validator.
4. **TTL for logs.** `generation_history` is append-only telemetry; the TTL index on `createdAt` (90 days) keeps it bounded. If you need long-term analytics, archive to object storage instead of raising the TTL.
5. **Per-user compound indexes first.** Almost every hot query is scoped to one user (`userId` prefix), so `{ userId: 1, ...sortKey }` serves both filter and sort. This also maps to the shard key if you scale out.
6. **Normalize emails at the write boundary** (lowercase + trim) and use a unique index. Avoid relying on collation-based uniqueness for hot login paths.
7. **Sharding readiness.** If `generated_resumes` or `generation_history` outgrow a single shard, shard on `{ userId: 1 }` (hashed or the compound `{ userId: 1, generatedAt: -1 }` prefix). All queries already carry `userId`, so they stay targeted.
8. **Document size budget.** A worst-case `generated_resumes` doc ≈ optimizedResumeJson (30–80 KB) + html (50–200 KB) + verificationReport (few KB) — far below the 16 MB limit. If `html` ever grows past ~1 MB, move it to GridFS/R2 and keep only a URL.
9. **Write discipline.** Use `$set` / `$setOnInsert` partial updates, not full-document replace, so concurrent pipeline stages don't clobber each other. `updatedAt` is set by the application, not the DB.
10. **Atlas operations.** Enable Point-in-Time Recovery; monitor index build impact (build one at a time in rolling window); use `validationLevel: "moderate"` during rollout.
11. **Observability.** `generation_history.requestId` correlates DB writes with Cloudflare Worker logs. Index `status` for stuck-job sweeps.
12. **Enforce uniqueness for dedup.** The `{ resumeId: 1, jobDescriptionId: 1 }` index on `generated_resumes` backs the "regenerate?" check; make it a unique index if the product forbids duplicates per (resume, JD).

---

## 13. Files in this package

| File | Contents |
|---|---|
| `mongodb-schema.md` | This document |
| `validation/users.json` | `$jsonSchema` for `users` |
| `validation/resumes.json` | `$jsonSchema` for `resumes` |
| `validation/job_descriptions.json` | `$jsonSchema` for `job_descriptions` |
| `validation/generated_resumes.json` | `$jsonSchema` for `generated_resumes` |
| `validation/generation_history.json` | `$jsonSchema` for `generation_history` |
| `indexes.js` | mongosh script that creates every index (idempotent) |
