# Resume & Job-Description Parser API — Audit & Final Report

**Scope:** Production-readiness audit of the text-extraction microservice
**Goal:** Deployed behind **n8n** (frontend: Lovable → n8n → parser → Cloudflare Workers AI → MongoDB) on a **native Python runtime (no Docker)**.

The service exposes two independent parsers that share the same upload/validation/OCR/format stack:

1. **`POST /parse`** — resumes → verbatim `text` + rules-based `data` (contact, summary, skills, education, experience, projects, certifications, languages, publications, awards, volunteering, interests, references).
2. **`POST /parse/job-description`** — job descriptions → verbatim `text` + rules-based `data` (jobTitle, company, employmentType, location, experienceRequired, educationRequired, requiredSkills, preferredSkills, requiredTechnologies, responsibilities, qualifications, niceToHave, keywords, salary, benefits, additionalSections).

**Commitment honoured:** text **only** — no AI, no ATS, no generation, no summarization, no database. `text` is returned exactly as extracted; `data` is a conservative rules-based view where an uncertain field is left empty and every untyped section is preserved verbatim (resumes: `data.additional_sections`; JDs: `data.additionalSections`). `data.raw_text` always equals `text`, so nothing is dropped in either form.

---

## 1. Architecture & structure

- Clean layering: `routes → service → parsers`, all business logic in the service layer.
- Domain-exception hierarchy (`app/core/exceptions.py`) mapping 1:1 to HTTP codes.
- FastAPI app factory with lifespan startup/shutdown (wipes both storage dirs), CORS middleware, exception handlers.
- FastAPI dependency injection for `X-API-Key` auth and per-IP rate limiting.
- Pydantic v2 + pydantic-settings (`RESUME_*` env prefix, `.env` support, `NoDecode` + before-validator for the extension list).
- Loguru logging (stderr + rotating files, `enqueue=True`, idempotent setup guard).

### Supported formats (all 8)
| Format | Implementation |
|---|---|
| PDF | pdfplumber (text layer) + PyMuPDF render → RapidOCR for scanned/image-only pages; password-protected PDFs rejected (`422`) |
| DOCX | python-docx body-XML iteration → paragraphs **and** tables in true reading order |
| DOC | mammoth `.value` → native `antiword` subprocess fallback → `422` if unreadable |
| TXT | BOM-aware UTF-32/16/8, BOM-less UTF-16 heuristic, strict UTF-8, charset_normalizer, latin-1 last resort |
| PNG/JPG/JPEG/JFIF | RapidOCR 3.x, lazy singleton engine, EXIF orientation correction, 2× upscale retry |

### API & validation
- `GET /health` → `{"status":"healthy"}`; both `POST /parse` and `POST /parse/job-description` (multipart `file`).
- Status codes: `400`, `401` (`WWW-Authenticate: ApiKey`), `413`, `415`, `422`, `429`, `500`.
- Streaming multipart upload with mid-stream size cap, unique uuid temp filenames, `Content-Length` pre-check.

### Security
- **Magic-byte MIME validation** — client MIME ignored; actual bytes cross-checked against extension.
- **Executables & scripts rejected** — MZ/PE, ELF, shebang (`#!`) headers never reach a parser.
- **Zip-bomb defense** — sum of uncompressed ZIP members capped (`RESUME_MAX_UNCOMPRESSED_MB`).
- **Path traversal neutralized** — filenames sanitized to basename.
- **Optional API-key auth** (`RESUME_API_KEY`) + **per-IP token-bucket rate limiter** (default 60/60 s).
- **CORS** — `*` by default, comma-separated allowlist to pin the frontend origin.
- **Temp files never persist** — deleted in `finally`, dirs wiped at startup; verified by tests.
- **No extracted-content logging** — logs record filename/type/size/duration only.

### Ops / infra (no Docker)
- Native Python 3.12 deployment: `pip install -r requirements.txt` + `uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1`. No Dockerfile, no container runtime anywhere in the repo.
- `render.yaml` Blueprint (native `runtime: python`) with documented env vars (`RESUME_API_KEY` marked `sync: false`).
- GitHub Actions CI: pytest (Python 3.12) + `ruff check app tests`.

### Testing
- **60 tests, all passing, 0 skipped** in this environment. Generated real `.txt/.docx/.pdf/.png/.jpg/.jpeg` fixtures at runtime; no external sample files.
- Coverage: happy path per format + both endpoints, exact JSON contract, encoding matrix, reading order, OCR all formats, scanned-PDF OCR fallback, no-OCR-on-text-pages, OCR-disabled behavior, structured-field extraction (txt/pdf/docx/jfif), `.jfif` acceptance, unsupported/missing extension, oversized, corrupted PDF, password-protected PDF, empty upload, renamed binaries, disguised executable/script, zip bomb, API-key 401/200, rate-limit 429 + token-bucket unit, `WWW-Authenticate`, path-traversal sanitization, temp-file cleanup, health/Swagger.
- **Live smoke test** against a running uvicorn (n8n-equivalent `curl`): `/health`, both `/parse` endpoints, all error paths, auth on/off, OpenAPI `securitySchemes`, zero leftover temp files.

### Docs
- README updated: both endpoints, authentication, rate limiting, full error table, security section, n8n integration walkthrough, complete config table, native (no-Docker) run + Render deploy, logging/caveat notes.
- `.env.example` and `render.yaml` aligned with `config.py` (every `RESUME_*` field).

---

## 2. Known caveats

| Severity | Item | Mitigation |
|---|---|---|
| Low | Legacy `.doc` is best-effort; native `antiword` fallback is unit-tested (mocked) but not exercised against a real `.doc` on the target host. | `mammoth` recovers most `.doc` text from the raw file; `antiword` must be installed on the host for the fallback to work. |
| Low | Rate limiter is per-process memory — resets per replica if scaled beyond one instance. | Render free/starter runs one worker (intended). Multi-replica scale would want a shared store. |
| Low | OCR models load lazily → first image request is slow. | Acceptable for a resume parser; single worker keeps RAM bounded. |
| Low | `RESUME_CORS_ORIGINS` defaults to `*`. | Must be pinned to the Lovable origin in production (README + render.yaml comment). |
| Low | In-memory rate limit + empty API key are safe defaults for dev only. | render.yaml ships `RESUME_API_KEY` with `sync:false` — set a strong value before public exposure. |
| Low | No load/soak testing performed. | 60 req/min default throttle; parser is I/O + CPU-bound per file, no external calls. |
| Info | A shell that exported an old `RESUME_ALLOWED_EXTENSIONS` (without `.jfif`) overrides the new default. | Re-source / restart the shell after pulling the updated `.env`; fresh terminals are unaffected. |

---

## 3. Deployment status

- **Not yet deployed.** Everything is in place and verified locally (60 tests + live smoke); the remaining gate is pushing to GitHub and one Render Blueprint deploy (native Python, no Docker).
- Deployment path: push to GitHub → Render **New → Blueprint** → set `RESUME_API_KEY` → pin `RESUME_CORS_ORIGINS` → service boots, `/health` passes, n8n HTTP Request node posts to `https://<service>/parse` (or `/parse/job-description`) with field `file`.
- Compatibility verified: n8n needs only the `file` multipart field — Lovable/n8n safe by design.

---

## 4. Production readiness score

**9 / 10**

Strong across every audited dimension: exact contract on two endpoints, all formats, correct HTTP semantics, layered security, guaranteed cleanup, no content logging, DI/Pydantic/Swagger hygiene, native-Python Render + CI, and a 60-test suite that is fully green. The single point deducted is that the service has not yet been exercised on Render itself (build → boot → live health-check) — everything short of that (code, config, tests, live HTTP behaviour) is verified locally. Score moves to 10/10 once one real deploy health-check succeeds.
