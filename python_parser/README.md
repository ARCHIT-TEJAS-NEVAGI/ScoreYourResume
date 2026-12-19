# Resume Parser API

A production-ready **text-extraction microservice** for resumes.

It receives an uploaded resume and returns the **complete extracted text, verbatim**, plus a best-effort **structured view** of the same content (contact, skills, education, experience, projects, …). Nothing is left out: the verbatim `text` field is the guaranteed-complete payload, and the full text is also preserved inside `data.raw_text`.

No AI. No ATS scoring. No resume generation. No summarization. No database. The structured view is rules-based and conservative — an uncertain field is left empty rather than guessed, and every section without a typed field is preserved verbatim in `data.additional_sections`.

```
POST /parse   ->   {"success": true, "fileName": "...", "fileType": "...", "text": "...", "data": {...}}
POST /parse/job-description   ->   {"success": true, "fileName": "...", "fileType": "...", "text": "...", "data": {...}}
```

The resume parser (`POST /parse`) and the job-description parser
(`POST /parse/job-description`) are **two independent parsers** in the same
service. They share the upload/validation/OCR/format-extraction machinery but
never share schemas, extractors or response models. The job-description parser
is described in its own section below.

---

## Tech stack

| Layer        | Technology                                              |
| ------------ | ------------------------------------------------------- |
| Language     | Python 3.12                                             |
| Framework    | FastAPI + Uvicorn                                       |
| PDF          | pdfplumber + PyMuPDF (OCR fallback for scanned pages)    |
| DOCX         | python-docx                                             |
| DOC          | mammoth                                                 |
| TXT          | UTF-8                                                   |
| Images       | RapidOCR (onnxruntime) + Pillow                         |
| Validation   | Pydantic v2, python-multipart                           |
| Logging      | Loguru                                                  |
| Deployment   | Render (native Python, no Docker), GitHub Actions       |

---

## Supported files

| Extension | Parser     |
| --------- | ---------- |
| `.pdf`    | pdfplumber + PyMuPDF; scanned / image-only pages OCR'd (password-protected rejected) |
| `.docx`   | python-docx (paragraphs + tables in true reading order) |
| `.doc`    | mammoth, falling back to native `antiword` |
| `.txt`    | Auto-detected: UTF-8/16/32 (BOM or BOM-less heuristics) + fallback |
| `.png`    | RapidOCR   |
| `.jpg`    | RapidOCR   |
| `.jpeg`   | RapidOCR   |
| `.jfif`   | RapidOCR   |

Maximum upload size: **10 MB** (configurable).

---

## API

### `GET /health`

Liveness probe used by Render and load balancers.

```bash
curl http://localhost:8000/health
```

```json
{ "status": "healthy" }
```

### `POST /parse`

Accepts `multipart/form-data` with a single `file` field.

```bash
curl -X POST http://localhost:8000/parse \
  -F "file=@/path/to/resume.pdf"
```

Response (`200 OK`):

```json
{
  "success": true,
  "fileName": "resume.pdf",
  "fileType": "pdf",
  "text": "Complete extracted text",
  "data": {
    "contact": {"name": "John Doe", "email": "john@example.com", "phone": null, "location": null},
    "summary": null,
    "skills": ["Python", "FastAPI"],
    "education": [],
    "experience": [],
    "projects": [],
    "certifications": [],
    "languages": [],
    "publications": [],
    "awards": [],
    "volunteering": [],
    "interests": [],
    "references": [],
    "additional_sections": {},
    "raw_text": "Complete extracted text",
    "page_count": null,
    "extracted": true
  }
}
```

The contract is exact: `fileName` is the original upload name, `fileType` is the
lowercase extension without the dot, and `text` is **exactly** what was
extracted — never summarized, cleaned, reworded or pruned. `data` is an
**additive, best-effort** structured view of the same text (rules-based, no AI);
the complete raw text is always preserved in both `text` and `data.raw_text`,
and every section without a typed field lives verbatim in
`data.additional_sections` — so nothing is dropped in either form.

> The parser only reads the `file` field and returns the fields above. It does
> not expect — and will not be affected by — any frontend-specific fields, so
> it drops cleanly into an **n8n → HTTP Request node** or any plain `fetch`.

### `POST /parse/job-description`

A **second, independent parser** for job descriptions. It accepts the same
`multipart/form-data` uploads (`file` field; PDF, DOCX, DOC, TXT, PNG, JPG,
JPEG, JFIF — max 10 MB) and reuses the same validation, OCR and format parsers as the
resume endpoint, but post-processes the extracted text into job-description
fields instead of resume fields. Rule-based only — no AI. The complete
extracted text is returned verbatim in `text`, and `data.raw_text` is always
identical to `text`, so nothing is dropped either way.

```bash
curl -X POST http://localhost:8000/parse/job-description \
  -F "file=@/path/to/job-description.pdf"
```

Response (`200 OK`):

```json
{
  "success": true,
  "fileName": "job-description.pdf",
  "fileType": "pdf",
  "text": "Complete extracted text",
  "data": {
    "jobTitle": "Senior Software Engineer",
    "company": "Acme Corp",
    "employmentType": "Full-time",
    "location": "Remote",
    "experienceRequired": "5+ years",
    "educationRequired": "Bachelor's degree",
    "requiredSkills": ["Python", "FastAPI"],
    "preferredSkills": [],
    "requiredTechnologies": ["Docker", "Kubernetes"],
    "responsibilities": ["Design and build REST APIs"],
    "qualifications": [],
    "niceToHave": [],
    "keywords": ["Senior", "Engineer", "Python", "FastAPI"],
    "salary": "$140,000 - $180,000 per year",
    "benefits": ["Health insurance", "401k matching"],
    "additionalSections": {"equal opportunity": "Acme Corp is an equal opportunity employer."},
    "raw_text": "Complete extracted text",
    "page_count": null,
    "extracted": true
  }
}
```

The structured `data` view is **best-effort and conservative**: an uncertain
field is left `null` / empty rather than guessed. `jobTitle`, `company`,
`location`, `employmentType`, `experienceRequired`, `educationRequired` and
`salary` are read from explicit `Label: value` lines (e.g. `Job Title: ...`) or
from conservative text patterns. List fields (`requiredSkills`,
`preferredSkills`, `requiredTechnologies`, `responsibilities`, `qualifications`,
`niceToHave`, `keywords`, `benefits`) are collected from their matching
sections. **Every section that has no typed field** (About, Equal Opportunity,
How to Apply, genuinely unknown headers) is preserved verbatim in
`data.additionalSections`, so no job-description content is ever dropped.
`text` and `data.raw_text` are always the complete, unmodified extraction.

Authentication, rate limiting, error semantics and security are identical to the
resume endpoint (same dependencies, same config).

### Authentication

Optional shared-secret auth via the `X-API-Key` header. When
`RESUME_API_KEY` is set, every `/parse` request **must** send it:

```bash
curl -X POST http://localhost:8000/parse \
  -H "X-API-Key: your-key" \
  -F "file=@/path/to/resume.pdf"
```

- Missing or wrong key → `401` with `WWW-Authenticate: ApiKey`.
- With an empty `RESUME_API_KEY` (default, local dev) auth is disabled.
- The scheme is declared in the OpenAPI schema, so Swagger UI shows an
  `Authorize` button that sets the header for you.

### Rate limiting

A per-IP token bucket (default 60 requests / 60 s) protects the parser. When
exceeded the API returns `429 Too Many Requests` before the upload is even
accepted. Disable with `RESUME_RATE_LIMIT_ENABLED=false`, or tune
`RESUME_RATE_LIMIT_MAX_REQUESTS` / `RESUME_RATE_LIMIT_WINDOW_SECONDS`.

### Error responses

| Status | When                                                                  | Body                    |
| ------ | --------------------------------------------------------------------- | ----------------------- |
| `400`  | Empty upload, or file content does not match its extension            | `{"detail": "..."}`     |
| `401`  | Missing / wrong `X-API-Key` (when auth is enabled)                    | `{"detail": "..."}`     |
| `413`  | File exceeds the size limit, or decompressed size exceeds the cap     | `{"detail": "..."}`     |
| `415`  | Unsupported / missing file extension                                  | `{"detail": "..."}`     |
| `422`  | Missing `file` field, password-protected PDF, or text not extractable | `{"detail": "..."}`     |
| `429`  | Rate limit exceeded                                                   | `{"detail": "..."}`     |
| `500`  | Unexpected internal error                                             | `{"detail": "..."}`     |

### Interactive docs

- Swagger UI: `http://localhost:8000/docs`
- ReDoc: `http://localhost:8000/redoc`
- OpenAPI schema: `http://localhost:8000/openapi.json`

CORS is enabled for all origins by default (`RESUME_CORS_ORIGINS=*`); set a
comma-separated allowlist (your frontend origin) to restrict it.

### Security

- **Content, not metadata, is validated.** The client-declared MIME type is
  ignored; the actual bytes are sniffed (magic bytes) and cross-checked against
  the claimed extension. A PDF renamed `.txt`, an executable renamed `.pdf`,
  etc. are rejected with `400`.
- **Executables & scripts are rejected outright** — MZ/PE, ELF and shebang
  (`#!`) headers never reach a parser.
- **Zip bombs are defused.** `.docx`/`.doc` are ZIP archives; the sum of
  uncompressed member sizes is capped (`RESUME_MAX_UNCOMPRESSED_MB`, default
  `100`) before any parsing, so a tiny upload cannot expand into gigabytes.
- **Path traversal is neutralized.** Upload filenames are sanitized to a plain
  basename; `../../../etc/passwd` is treated as `passwd.txt`.
- **Temp files never persist.** Uploads stream to a unique file in
  `storage/temp/`, are deleted in a `finally` block (even on error), and both
  storage directories are wiped on startup.

---

## Project structure

```
app/
├── main.py                  # FastAPI app, CORS, exception handlers, docs
├── config.py                # pydantic-settings configuration (RESUME_*)
├── api/
│   ├── dependencies.py      # API-key auth + rate limiter (FastAPI DI)
│   └── routes/              # HTTP layer: health.py, parse.py
├── core/                    # exceptions.py (domain errors → HTTP), logging.py
├── schemas/responses.py     # ParseResponse, HealthResponse (exact contract)
├── services/parse_service.py# orchestration: validate -> parser -> response
├── parsers/                 # one adapter per format + extension registry
└── utils/                   # validators, mime_detector, filename, uploads,
                             # ratelimit, cleanup (guaranteed temp deletion)
tests/                       # pytest suite (samples generated at runtime)
```

**Request flow:** `X-API-Key` + rate-limit checks run first (dependency
injection) → declared `Content-Length` and extension validated → upload
streams to a unique temp file (size cap enforced mid-stream) → magic bytes are
sniffed and cross-checked against the extension → zip-bomb guard → matching
parser extracts text → temp file is **always deleted** (even on error) →
response returned.

---

## Local development

```bash
python -m venv .venv
source .venv/Scripts/activate        # Windows (Git Bash)
# source .venv/bin/activate          # Linux/macOS

pip install -r requirements-dev.txt

uvicorn app.main:app --reload        # dev server on http://localhost:8000
```

Run the test suite:

```bash
pytest -v
```

Tests generate real `.txt`, `.docx`, `.pdf` and `.png` samples at runtime and
exercise the full stack (multipart upload → validation → parsing → response),
including the OCR path and the guarantee that no temporary files are left
behind.

---

## Run locally (no Docker)

This project has **no Docker integration** — it runs as a plain Python
process, so it works identically on your laptop, on Render, or any Python 3.12
host:

```bash
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1
```

Uvicorn runs **one worker** on purpose — each worker holds a full copy of the
OCR models in memory, so multiple workers multiply RAM without adding useful
throughput.

---

## Deploy to Render

A native-Python `render.yaml` Blueprint is included (no container runtime —
Render runs the repo directly).

1. Push this repository to GitHub.
2. In Render: **New → Blueprint**, then select the repository.
3. Render runs `pip install -r requirements.txt`, starts
   `uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1`, and uses
   `/health` as the health check.

Or use the dashboard directly with these settings:

| Setting            | Value                                                   |
| ------------------ | ------------------------------------------------------- |
| Runtime            | Python 3.12                                             |
| Build command      | `pip install -r requirements.txt`                       |
| Start command      | `uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1` |
| Health check path  | `/health`                                               |
| Instance           | `free` / `starter`                                      |

> **Memory note:** RapidOCR loads its ONNX models (~a few hundred MB) into
> memory on the first image request. On Render's smallest plans this is fine
> for a single worker, but the first image request will be slower while models
> load.

---

## Configuration

All settings are optional and read from environment variables prefixed with
`RESUME_` (or a local `.env` file). See `.env.example` for the full template.

| Variable                       | Default                          | Description                                    |
| ------------------------------ | -------------------------------- | ---------------------------------------------- |
| `RESUME_MAX_SIZE_MB`           | `10`                             | Maximum upload size in MB                      |
| `RESUME_ALLOWED_EXTENSIONS`    | `.pdf,.docx,.doc,.txt,.png,.jpg,.jpeg,.jfif` | Accepted file extensions        |
| `RESUME_MAX_UNCOMPRESSED_MB`   | `100`                            | Zip-bomb cap (sum of decompressed members)     |
| `RESUME_API_KEY`               | *(empty)*                        | Required `X-API-Key` when non-empty            |
| `RESUME_RATE_LIMIT_ENABLED`    | `true`                           | Enable per-IP token-bucket limiting            |
| `RESUME_RATE_LIMIT_MAX_REQUESTS` | `60`                           | Max requests per window per IP                 |
| `RESUME_RATE_LIMIT_WINDOW_SECONDS` | `60`                        | Rate-limit window in seconds                   |
| `RESUME_CORS_ORIGINS`          | `*`                              | Comma-separated CORS allowlist                 |
| `RESUME_OCR_ENABLED`           | `true`                           | Accept image uploads (`false` disables)        |
| `RESUME_PDF_OCR_FALLBACK`      | `true`                           | OCR scanned / image-only PDF pages             |
| `RESUME_UPLOAD_DIR` / `RESUME_TEMP_DIR` | `storage/uploads` / `storage/temp` | Transient storage (wiped on startup) |
| `RESUME_LOG_LEVEL`             | `INFO`                           | Loguru level (DEBUG/INFO/WARNING/ERROR)        |
| `RESUME_LOG_TO_FILE`           | `true`                           | Write rotating log files to `logs/`            |
| `RESUME_LOG_DIR`               | `logs`                           | Log directory                                  |
| `RESUME_DEBUG`                 | `false`                          | FastAPI debug mode                             |

---

## n8n integration

Call it from an **HTTP Request** node (n8n ≥ 1.0):

1. **Method:** `POST`
2. **URL:** `https://<your-service>/parse`
3. **Send as:** `Form-Data / Multipart Form`
4. **Parameter name:** `file`
   - `Parameter Type: File`, **Input Data Field Name:** `binary.data` (the
     binary of your uploaded resume node)
   - or `Parameter Type: String`, **Input Data Field Name:** `data.path` (the
     file path of your binary item)
5. **Headers (if auth is enabled):** `X-API-Key: <your-key>`
6. **Options:** *Bypass SSL Validation* off unless your service is behind a
   self-signed cert.

The response body is JSON you can read with a **Code / Function** node:

```js
const text = $json.text;             // full extracted resume text
const type = $json.fileType;         // 'pdf' | 'docx' | 'doc' | 'txt' | 'png' | ...
const contact = $json.data.contact;  // optional structured view (best-effort)
```

The node needs only the `file` field — no other parameters are read, so any
extra fields n8n or your frontend adds are ignored.

---

## Notes & caveats

- **`.doc` support is best-effort.** `mammoth` targets modern `.docx` but
  recovers text from many Word 97-2003 `.doc` files by inspecting the actual
  file content; a native `antiword` fallback catches the rest. Files it cannot
  read return a `422` with a clear message rather than silently-empty text.
- **Password-protected PDFs are rejected** (`422`) — no text is extracted from
  them.
- **Scanned PDFs are OCR'd.** Pages whose embedded text layer is missing or tiny
  (typical of scanned / photographed resumes) are rendered and read with the
  same RapidOCR engine, so their content is no longer lost. Text-layer PDFs are
  unaffected and never pay an OCR cost. Disable with
  `RESUME_PDF_OCR_FALLBACK=false`.
- **First image request is slow.** RapidOCR loads its models once per process
  (a few seconds), then reuses them for every subsequent request.
- **Images OCR'd with RapidOCR** return recognised text line by line, in the
  order the engine reports it — nothing is reordered.
- **Logs:** Loguru writes to stderr and (optionally) rotating files under
  `logs/`. On Render, file logging is disabled (`RESUME_LOG_TO_FILE=false`) so
  logs go to stdout. **Extracted resume contents are never logged** — logs
  record the filename, type, size, and timing only.
- **Temporary files:** uploaded content is streamed to `storage/temp/` and
  deleted in a `finally` block — guaranteed cleanup on both success and error,
  and both storage directories are emptied at startup.

---

## GitHub Actions

`.github/workflows/ci.yml` runs on push/PR:

- **test** — Python 3.12, installs `requirements-dev.txt`, runs `pytest`.
- **lint** — `ruff check app tests`.

---

## License

MIT
