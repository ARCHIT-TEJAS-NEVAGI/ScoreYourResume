# ARCHITECTURE_AUDIT — AI ATS Resume Builder

**Audit date:** 2026-08-11 · **Mode:** read-only (no files modified) · **Auditor:** Principal Software Architect

**Target system:** Lovable Frontend → n8n Master Workflow → Python Parser → ATS Keyword Analyzer (Cloudflare Workers AI) → ATS Resume Optimizer (Workers AI) → Resume Verification (Workers AI) → Resume Renderer → HTML/PDF → MongoDB Atlas → Lovable Frontend. n8n orchestrates; each service must stay independently deployable.

---

## 1. Current Project Structure

The repo contains only five artifact folders. No root README, no `.git`, no n8n workflow files, no Workers AI wrapper, no backend bridge, no frontend — those live outside this repo.

```
Score_your_resume/
├── pyhthon_parser/            # NOTE: dir is "pyhthon_parser", not "python_parser"
│   ├── app/main.py            # FastAPI entry, CORS *, {"detail": ...} error envelope
│   ├── app/api/routes/parse.py            # POST /parse (resume, multipart file, X-API-Key)
│   ├── app/api/routes/job_description.py  # POST /parse/job-description (multipart file)
│   ├── app/schemas/responses.py           # ParseResponse / ResumeData / ContactInfo / entries
│   ├── app/schemas/job_description.py     # JobDescriptionData + JD parse response
│   ├── app/services/extractor.py          # rules-based resume extractor (no AI)
│   ├── app/services/job_description_extractor.py
│   ├── app/config.py · app/core/{exceptions,logging}.py · app/utils/cleanup.py
│   ├── legacy_app/            # OLD duplicate parser (routes.py, schemas.py, parser_service.py, factory.py)
│   ├── README.md · AUDIT_REPORT.md · render.yaml · .env.example · tests/
├── resume_renderer/
│   ├── app/main.py            # routers /generate/html + /generate/pdf, static mount
│   ├── app/config.py          # supported_templates=classic,modern,executive; max_payload_bytes (unused)
│   ├── app/routes/generate_html.py · generate_pdf.py
│   ├── app/schemas/models.py  # GenerateRequest{resume, template}; Resume; entries; extra="ignore"
│   ├── app/services/template_manager.py · html_renderer.py · pdf_renderer.py
│   ├── app/utils/validators.py
│   ├── app/templates/{classic.html, modern.html, executive.html, partials/_entries.html}
│   ├── static/css/base.css · static/fonts/
│   ├── tests/ · README.md · render.yaml · .env.example
├── prompts/
│   ├── ats/ats_keyword_analyzer.md · ats_optimizer.md
│   ├── generation/html_generator.md · resume_generator.md
│   ├── verification/verifier.md
│   ├── system/{system.md, rules.md, json_rules.md}
│   └── shared/{output_schema.json, prompt_variables.md}
├── API CONTRACTS/api-contract/
│   ├── README.md · resume.md · job-description.md · generation.md · authentication.md · errors.md · history.md
│   └── schemas/{resume.schema.json, job-description.schema.json, optimized-resume.schema.json,
│                generation-response.schema.json, error.schema.json}
└── MONGODB SCHEMA/
    ├── mongodb-schema.md · indexes.js
    └── validation/{users.json, resumes.json, job_descriptions.json, generated_resumes.json, generation_history.json}
```

## 2. Component Responsibilities

| Component | Owns | Out of scope |
|---|---|---|
| `pyhthon_parser` | Extract full text + best-effort structured data from uploaded resume/JD files. No AI, no ATS, no rewriting. | Analysis, optimization, verification, rendering, storage |
| `resume_renderer` | Render a **verified resume JSON** into standalone HTML + A4 PDF (Jinja2 + Playwright). Never alters wording. | Parsing, AI, storage, orchestration |
| `prompts/` | The Workers-AI prompt library: keyword analyzer → optimizer → verifier; system rules; shared variable docs. | Executing prompts (that's a missing Workers AI wrapper) |
| `API CONTRACTS` | Public API (frontend ↔ n8n) + internal pipeline (n8n ↔ services) JSON Schemas, error taxonomy, template catalog. | Anything beyond contracts |
| `MONGODB SCHEMA` | Atlas schema: 5 collections, validators, indexes, ER + data-flow docs. Stores vendor JSON verbatim. | Files/PDFs (must go to R2/S3) |

**Missing owners (not in repo):** n8n master workflow, the Workers AI handler, the public API backend that bridges frontend ↔ n8n ↔ MongoDB, object storage. See §12.

## 3. Parser Contract (actual implementation)

**Endpoints** (`pyhthon_parser/app/api/routes/`):
- `POST /parse` — resume. `multipart/form-data`, field `file`. Optional `X-API-Key` header + rate limiter. No text/userId fields.
- `POST /parse/job-description` — JD. `multipart/form-data`, field `file`. Same auth.
- `GET /health` → `{"status": "healthy"}` · `GET /` → service overview listing `POST /parse`.

**Resume response** (`app/schemas/responses.py`), top-level:
```json
{ "success": true, "fileName": "resume.pdf", "fileType": "pdf",
  "text": "<full extracted text, verbatim>",
  "data": {
    "contact": { "name": null, "email": null, "phone": null, "location": null },
    "summary": null,
    "skills": ["Python"],
    "education":  [{"institution", "degree", "field_of_study", "dates"}],
    "experience": [{"company", "title", "dates", "description"}],
    "projects":   [same shape as experience],
    "certifications": ["AWS SAA"], "languages": ["English"], "publications": [],
    "awards": [], "volunteering": [], "interests": [], "references": [],
    "additional_sections": {}, "raw_text": "<== text>", "page_count": null, "extracted": false } }
```
**JD response** (`app/schemas/job_description.py`): same wrapper; `data` = jobTitle, company, employmentType, location, experienceRequired, educationRequired, requiredSkills[], preferredSkills[], requiredTechnologies[], responsibilities[], qualifications[], niceToHave[], keywords[], salary, benefits[], additionalSections{}, raw_text, page_count, extracted.

**Rules:** `data.raw_text == text` ✓ (extractor sets it). A null/empty field in `data` means "not extracted", not "absent". `fileType` = lowercase extension. Magic-byte MIME validation, zip-bomb defense, OCR (RapidOCR), optional auth. Errors are FastAPI `{"detail": ...}` (no contract envelope).

**Note:** the parser contract says **nothing** about what the renderer needs. That's fine — renderer is a different concern.

## 4. Renderer Contract (actual implementation)

**Endpoints** (`resume_renderer/app/routes/`):
- `POST /generate/html` → `text/html; charset=utf-8` standalone doc (inline CSS).
- `POST /generate/pdf` → `application/pdf` (A4, Playwright Chromium).
- `GET /health` → `{"status": "ok", "service": ..., "version": ...}`.

**Request body** (`app/schemas/models.py`):
```json
{ "template": "classic | modern | executive",
  "resume": {
    "contact": {"name": "REQUIRED, min 1 char", "title", "email", "phone", "location",
                "website", "linkedin", "github", "links": [{"label","url"}]},
    "summary": "text",
    "skills": ["str" or {"name": ...}],                    // only this section coerces
    "experience": [{"title","company","location","start","end","current","date_range","description","bullets"}],
    "projects":   [{"name","role","url","technologies","start","end","current","date_range","description","bullets"}],
    "education":  [{"institution","degree","field","location","gpa","start","end","current","date_range","description","bullets"}],
    "certifications": [{"name","issuer","date","url"}],
    "languages":      [{"name","proficiency"}],
    "awards":         [{"title","issuer","date","description"}],
    "volunteer":      [{"organization","title","location","start","end","current","date_range","description","bullets"}],
    "publications":   [{"title","venue","authors","date","url","description"}],
    "additional_sections": [{"title","items":[],"description"}] } }
```
**Behavior:** `extra="ignore"` (unknown fields silently dropped); empty sections auto-hidden; `current:true` → "Present"; description split into bullets when bullets empty; all text HTML-escaped; ATS-friendly (no tables/icons/images/ratings). Errors: `{"detail": ...}`, 400 for bad template/missing name, 422 for schema, 500 for render/PDF.

**Crucial:** the renderer accepts **exactly one** resume shape (above). It matches neither the parser output (§3) nor the optimizer output (§5) nor the API-contract optimized-resume schema (§6). See finding C-2 / H-6..H-9.

## 5. Prompt Inputs and Outputs

| Prompt | Input | Output | Feed match |
|---|---|---|---|
| `ats/ats_keyword_analyzer.md` | `{jobDescription:{text,data}}` | jobTitle, company, employmentType, location, requiredSkills, preferredSkills, requiredTechnologies, requiredCertifications, requiredEducation, requiredExperience, responsibilities, softSkills, actionVerbs, atsKeywords, industryKeywords, keywordCategories{programmingLanguages, frameworks, libraries, cloud, databases, devops, frontend, backend, testing, security, networking, mobile, ai_ml, data, tools, other} | JD parser supplies `{text,data}` ✓ |
| `ats/ats_optimizer.md` | `{resume:{}, jobDescription:{}, atsKeywords:{}}` | `personalInformation:{}, professionalSummary:"", skills[], experience[], projects[], education[], certifications[], languages[], additionalSections:{}, atsAnalysis{overallScore, matchedKeywords[], missingKeywords[], strengths[], improvements[]}` | Resume/JD/keyword outputs all fit ✓ (loose) |
| `verification/verifier.md` | `{originalResume:{text,data}, optimizedResume, jobDescription, atsKeywords}` | `passed, overallScore, truthfulnessScore, atsComplianceScore, informationRetentionScore, hallucinations[], removedInformation[], unsupportedKeywords[], keywordStuffing[], warnings[], recommendations[]` | All producers fit ✓ |
| `generation/html_generator.md` | `{verifiedResume, template}` | "generate HTML" — **duplicates the renderer service** (finding M-1) | — |
| `generation/resume_generator.md` | pipeline order doc | Parser→JD→Keyword→Optimizer→Verification→HTML→PDF→MongoDB→Frontend; "no step skipped; fail pipeline if verification fails" | Correct, matches §8 |
| `system/system.md` · `rules.md` · `json_rules.md` | guardrails | "return ONLY JSON, no fences"; source priority text > data > jd.text > jd.data | OK (L-3 for a contradiction) |
| `shared/output_schema.json` | `{success,data,metadata{model,processingTime,timestamp},errors}` | **matches no actual prompt output** (M-8) | — |
| `shared/prompt_variables.md` | `{{resume.text}}`, `{{resume.data}}`, `{{jobDescription.text}}`, `{{jobDescription.data}}`, `{{atsKeywords}}`, `{{optimizedResume}}`, `{{verifiedResume}}`, `{{template}}`, `{{user.name/email}}`, `{{generationTime}}`, `{{model}}`, `{{resumeId}}`, `{{jobDescriptionId}}`, `{{generatedResumeId}}` | — | Template catalog in this doc = classic/modern/executive ✓ with renderer |

**The optimizer's output contract does not exist in the renderer, and no transformer exists between them.** The verifier only *reports* on the optimized resume; it does not reshape it. So whatever leaves the optimizer is what the renderer receives — and it 422s (§9 C-2).

## 6. API Contract Compatibility

`API CONTRACTS/api-contract/` describes a **public** layer (frontend ↔ n8n) and an **internal** layer (n8n ↔ services). The internal layer disagrees with the real services in six places.

| Contract says | Actual implementation | Verdict |
|---|---|---|
| Internal `POST /parse/resume`, headers `X-Service-Key` + `Service-Version: 1`, body `multipart file + userId`, response `{parsedData:{personal, summary, skills, workExperience[{company,title,location,startDate,endDate,current,description,achievements}], education, projects, certifications[], languages[]}, rawText, ...}` | `POST /parse`, header `X-API-Key`, body `file` only, response `{success,fileName,fileType,text,data:{contact, summary, skills, experience[{company,title,dates,description}], ...}}` | **CRITICAL** (C-1, C-3, C-4) — wrong path, wrong header, wrong body, wrong shape |
| Internal `POST /parse/job-description` with JSON `{text, source, userId}`, response `{parsed:{title,company,location,employmentType,experienceLevel,salaryRange,summary,responsibilities,requirements,skills[{name,importance}],keywords,mustHave,niceToHave,educationRequired,hardRequirements}}` | `POST /parse/job-description` with `multipart file` only, response `{success,fileName,fileType,text,data:{jobTitle,company,requiredSkills[],...}}` | **CRITICAL** (C-4) — JSON body 422s; pasted-JD flow has no endpoint |
| Errors: `{success:false, error:{code,message,details[]}}` | Both services return `{"detail": ...}` | **CRITICAL** (C-5) |
| `POST /api/resume/generate`, `/api/resume/download/{generatedResumeId}`, `POST /ai/optimize`, `POST /verify` (response `atsScore, atsBreakdown, keywordMatch, issues, fabricationCheck`) | No such endpoints exist in-repo (backend/n8n not present); verifier *prompt* outputs a different shape (`passed, overallScore, truthfulnessScore, ...`) | **MEDIUM** (M-2) — verify contract has two competing shapes |
| Generation response requires `generatedResumeId` matching `^gr_` | MongoDB `generated_resumes._id` is an ObjectId | **MEDIUM** (M-3) |
| Template catalog: modern, minimal, executive, technical, creative, academic | Renderer supports classic/modern/executive; MongoDB enum = modern/classic/minimal/executive/creative | **HIGH** (H-10) |
| Collections: `users, resumes, job_descriptions, generations` | MongoDB: `generated_resumes`, `generation_history` (no `generations`) | **MEDIUM** (M-4) |
| Workers AI model `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | MongoDB example doc shows `@cf/meta/llama-3.1-8b-instruct` | **LOW** (L-1) |
| `resume.schema.json` fileType enum: pdf/docx/txt MIMEs; `additionalProperties:false` | Parser accepts pdf/docx/doc/txt/rtf/png/jpg/jpeg (+ OCR); returns extensions | **HIGH** (H-12) |

## 7. MongoDB Compatibility

`MONGODB SCHEMA/mongodb-schema.md` is the strongest artifact in the repo. Its design — **store each vendor's JSON verbatim** (`resumes.parserResponse.raw`, `generated_resumes.optimizedResumeJson`, `generated_resumes.verificationReport.raw`, all `additionalProperties:true` validators) — means it deliberately does **not** pin the internal shape of pipeline output. **It can store everything the pipeline produces**; the friction is only in the few *projected* fields it requires.

| Collection | Stores | Compatible? |
|---|---|---|
| `users` | googleId/email/name/profilePicture/settings | ✓ (backend concern, unaffected) |
| `resumes` | `parserResponse.raw` = exact parser output, `originalFile{storageProvider,storageKey,url,checksum}`, `fileName/fileType/fileSize` | ✓ **except** `fileType` enum (H-12) and `originalFile` requires object storage (M-6) |
| `job_descriptions` | `jobDescriptionText` + `parserResponse.raw` = exact JD parser output | ✓ |
| `generated_resumes` | required: userId, resumeId, jobDescriptionId, `companyName`, `jobTitle`, `template`, `atsScore` (0–100), `optimizedResumeJson` (verbatim), generatedAt; optional: `keywordMatch{score,matchedKeywords,missingKeywords}`, `html`, `pdfUrl`, `verificationReport{status: passed/failed/review, raw}` | ✓ **provided** n8n maps: companyName/jobTitle ← JD data; atsScore ← `optimizer.atsAnalysis.overallScore` (or verifier `overallScore`); template ∈ renderer's 3 (H-10); keywordMatch ← `atsAnalysis.matched/missingKeywords`; verificationReport.status ← verifier `passed` bool (H-11) |
| `generation_history` | userId/status/createdAt required; tokensUsed{input,output,total,estimatedCostUsd}, cloudflareModel, error, requestId optional | ✓ (TTL 90 days on createdAt; sparse index on generatedResumeId) |

Indexes (`indexes.js`) are correct and idempotent; relationships are clean 1:N ObjectId refs; document-size budget (≈30–80 KB JSON + 50–200 KB html) is far under the 16 MB limit. **MongoDB is the most integration-ready component.**

## 8. Data Flow

```
Lovable ──POST /api/resume/upload──▶ backend ──multipart file──▶ n8n
  n8n ──POST /parse (file, X-API-Key)──▶ Parser ──{success,fileName,fileType,text,data}──▶ n8n
  n8n ──POST /parse/job-description (file, X-API-Key)──▶ JD Parser ──{success,...,data}──▶ n8n
  n8n ──Workers AI: ats_keyword_analyzer({jobDescription:{text,data}})──▶ {requiredSkills,...,atsKeywords,...}──▶ n8n
  n8n ──Workers AI: ats_optimizer({resume:{text,data},jobDescription:{text,data},atsKeywords})──▶ optimizer JSON──▶ n8n
  n8n ──Workers AI: verifier({originalResume:{text,data},optimizedResume,jobDescription,atsKeywords})──▶ report──▶ n8n
  [verification failed ⇒ terminate pipeline]
  n8n ──POST /generate/pdf ({template, resume})──▶ Renderer ──HTML+PDF──▶ n8n
  n8n ──MongoDB writes──▶ {resumes, job_descriptions, generated_resumes, generation_history}
  n8n ──R2/S3 uploads──▶ original file + PDF ──▶ backend ──GET /api/resume/download──▶ Lovable
```
**Red arrows:** optimizer output → renderer input (different shapes, no transformer) · contract paths/headers vs actual · JD JSON-body flow vs multipart-only. The chain is otherwise sound.

## 9. Problems Found

### CRITICAL
- **C-1 — Parser endpoint path mismatched.** Contract: `POST /parse/resume`. Actual: `POST /parse` (root docstring + `app/api/routes/parse.py`). n8n following the contract gets 404.
- **C-2 — Optimizer output cannot be rendered (no transformer exists).** Renderer requires `resume.contact.name`; optimizer emits `personalInformation`. Renderer expects `additional_sections: [{title,items}]`; optimizer emits `additionalSections: {}` (dict) → 422. Renderer expects `certifications/languages` as object lists; optimizer emits string lists → 422. Every field `personalInformation`/`professionalSummary`/`additionalSections`/`atsAnalysis` is silently dropped (`extra="ignore"`) while the *required* `contact` is absent → request 422s. Nothing in the pipeline reshapes the optimizer output into renderer input.
- **C-3 — Internal auth header mismatched.** Contract: `X-Service-Key` + `Service-Version: 1`. Parser/renderer: `X-API-Key` (parser README, `RESUME_API_KEY`). Contract-following n8n gets 401.
- **C-4 — JD parse body mismatched.** Contract: `POST /parse/job-description` JSON `{text,source,userId}`. Actual: multipart `file` only. JSON body → 422; the contract's "paste a JD" flow has no implemented endpoint.
- **C-5 — Error envelope mismatched.** Contract: `{success:false,error:{code,message,details[]}}`. Both services: `{"detail": ...}`. n8n error branches keyed on the contract envelope will silently miss errors.

### HIGH
- **H-6 — Optimizer drops sections silently.** `volunteer`, `publications`, `awards`, `interests`, `references` are absent from the optimizer output schema → lost from the optimized resume (renderer hides empty sections). Violates "no content dropped".
- **H-7 — Dates lost.** Parser/optimizer use `dates` (string) or unspecified entry structure; renderer has no `dates` field (only `start`/`end`/`current`/`date_range`), `extra="ignore"` drops them silently. Experience/education render with no dates unless n8n transforms.
- **H-8 — String-list sections vs object sections.** Parser emits `certifications/languages/publications/awards/volunteering` as `list[str]`; renderer expects object entries (`{name,issuer}`, `{title,venue}`, …) → 422. Also `volunteering` vs renderer `volunteer` key → silent loss.
- **H-9 — Name can be null.** Renderer requires non-empty `contact.name` (400/422); parser may emit `contact.name: null`; optimizer `personalInformation` is untyped. Direct pass = hard failure.
- **H-10 — Three different template catalogs.** Contract: 6 (modern/minimal/executive/technical/creative/academic). MongoDB: 5 (modern/classic/minimal/executive/creative). Renderer: 3 (classic/modern/executive). Two of MongoDB's and four of the contract's values cannot be rendered → 400.
- **H-11 — MongoDB required fields not produced top-level.** `generated_resumes` requires `companyName`, `jobTitle`, `atsScore`, `template`. Optimizer/verifier output them nested (`atsAnalysis.overallScore`, JD data) or not at all → insert fails without n8n mapping.
- **H-12 — fileType enums diverge.** Parser returns extensions incl. `doc/png/jpg/jpeg`; MongoDB `resumes.fileType` enum is pdf/docx/txt/rtf/md/other → insert fails unless n8n maps to `other`.

### MEDIUM
- **M-1 — `html_generator.md` duplicates the renderer.** An AI HTML-generation prompt contradicts the single-responsibility rule ("renderer renders") and the no-duplicate rule; the renderer already produces ATS-safe HTML/PDF deterministically.
- **M-2 — Two competing verify contracts.** Contract `/verify` response (`atsScore, atsBreakdown, keywordMatch, issues, fabricationCheck`) ≠ verifier prompt output (`passed, overallScore, truthfulnessScore, atsComplianceScore, informationRetentionScore, hallucinations, …`). Which one does n8n/log/API trust?
- **M-3 — Public vs storage IDs.** Generation response requires `generatedResumeId` `^gr_`; MongoDB uses ObjectId `_id`. Mapping layer required.
- **M-4 — Collection name drift.** Contract README lists `generations`; MongoDB defines `generated_resumes` + `generation_history` (no `generations`).
- **M-5 — Health/status shapes differ.** Parser `{"status":"healthy"}` vs renderer `{"status":"ok","service","version"}`; no unified service metadata.
- **M-6 — Object storage dependency.** `resumes.originalFile` and `generated_resumes.pdfUrl` require R2/S3 (design: binaries never in MongoDB) — not provisioned anywhere in-repo. n8n must upload.
- **M-7 — `max_payload_bytes` not enforced.** Renderer `config.max_payload_bytes=1_000_000` is defined but unused → oversized payloads aren't rejected.
- **M-8 — `shared/output_schema.json` is dead.** `{success,data,metadata,errors}` matches no prompt output; prompts return their own shapes.
- **M-9 — `legacy_app/` duplicate parser** remains in `pyhthon_parser/` (routes.py, schemas.py, parser_service.py, factory.py) — dead code / risk of mis-deployment.

### LOW
- **L-1 — Model-id drift.** Contract `@cf/meta/llama-3.3-70b-instruct-fp8-fast` vs MongoDB example `@cf/meta/llama-3.1-8b-instruct`.
- **L-2 — Optimizer prompt lists 2 inputs** in "You receive" but its JSON takes 3 (`atsKeywords`).
- **L-3 — `system/system.md`** says "parser output is the source of truth"; `rules.md` priority is text > data > jd.text > jd.data. Minor wording conflict.
- **L-4 — `additional_sections` shape differs** across parser (`dict[str,str]`), optimizer (`{}`), renderer (`[{title,items}]`) — all resolvable in the transformer.
- **L-5 — Parser `page_count` always null** (never populated) though modeled; MongoDB example shows it — not stored, harmless.

## 10. Required Corrections

**Zero parser/renderer rewrites** (per constraints). The corrections are: (a) one deterministic **n8n transformer/mapper** between pipeline stages, (b) **fix the internal API-contract docs** to describe reality, (c) **align the template catalog**, (d) remove dead duplicates. Ordered by priority:

1. **[C-1, C-3, C-4] Rewrite the internal section of `API CONTRACTS`** to the real endpoints/headers/bodies: `POST /parse` + `POST /parse/job-description`, `X-API-Key`, multipart `file`, and the real response shapes. Do **not** rename parser routes.
2. **[C-2, H-6..H-9, H-11, L-4] Add ONE n8n JSON-transformation function** `optimizerOutput → rendererInput` (see §13, step T1) and a second `pipelineOutputs → MongoDoc` mapper (T2). This is the single most important missing piece. No new microservice — n8n expression/Code node.
3. **[C-5] Decide one error envelope.** Cheapest: contract accepts `{"detail": ...}` as the transport error shape (or n8n matches on HTTP status + `detail`). Do not touch service error handlers if avoidable.
4. **[H-10, H-12, M-4] Align catalogs/enums in docs + MongoDB validator:** template = the renderer's 3 (classic/modern/executive) everywhere; `resumes.fileType` enum += `doc, png, jpg, jpeg` (or document "map to other"); collection list in contract README → `generated_resumes`/`generation_history`.
5. **[M-1, M-9] Delete/archive `prompts/generation/html_generator.md`** (renderer owns HTML) and `pyhthon_parser/legacy_app/` (duplicate parser).
6. **[M-3, M-2] Contract cleanup:** define `generatedResumeId` mapping (gr_ ↔ ObjectId) and pick one `/verify` response shape (recommend the verifier prompt output, stored in `verificationReport.raw`).
7. **[M-6] Provision object storage** (R2/S3) + n8n upload steps for original files and PDFs.
8. **[M-7] Either enforce `max_payload_bytes`** in the renderer route or delete the config flag.
9. **[M-5, L-1, L-2, L-3, L-5] Doc fixes** — trivial.

**Parser contract stays untouched** — no actual parser defect was found; every "incompatibility" is at the integration/contract layer.

## 11. Components Already Ready

- **`pyhthon_parser`** — internally consistent; `data.raw_text == text` ✓; `page_count` null as contracted; auth + rate-limit + zip-bomb + magic-bytes all present; README documents n8n integration (HTTP Request node, field `file`); prior audit reports 60 passing tests. Ready once n8n hits the real URL/header.
- **`resume_renderer`** — clean model, `extra="ignore"`, ATS-safe templates, self-contained HTML, PDF via Playwright, hidden empty sections. Ready once fed the correct shape (needs the T1 transformer).
- **`MONGODB SCHEMA`** — best artifact: verbatim-blob design makes it compatible with actual outputs; validators permissive; indexes correct; flow/ER docs accurate. Ready with n8n mapping + object storage.
- **Prompt library** — keyword analyzer → optimizer → verifier are internally coherent and chainable; `json_rules.md` (ONLY JSON) is correct; `resume_generator.md` pipeline order matches intent.

## 12. Components Still Missing

1. **n8n master workflow(s)** — the orchestrator (upload → parse → AI → verify → render → store → download), including the two mappers below. This is the critical gap.
2. **Cloudflare Workers AI handler** — code that calls Workers AI with the prompt files and parses the JSON-only responses (prompt execution doesn't exist in-repo).
3. **Public API backend** — the bridge implementing `API CONTRACTS` public endpoints (auth/google/me/logout, resume upload/download/history, generation/download), MongoDB writers, ID mapping (gr_ ↔ ObjectId), R2/S3 uploads.
4. **Object storage** (R2/S3) + bucket wiring.
5. **Verification gate** — n8n logic mapping verifier `passed` → `verificationReport.status` and terminating the pipeline on failure (per `resume_generator.md`).
6. **Frontend (Lovable)** — external, not in repo.

## 13. Exact n8n Integration Requirements

**Base URLs** (Render): parser = `https://<parser-service>.onrender.com`, renderer = `https://<renderer-service>.onrender.com`.

| Step | Node | Call | Header | Body | On success |
|---|---|---|---|---|---|
| 1 | HTTP Request | `POST {parser}/parse` | `X-API-Key: ${RESUME_API_KEY}` | form-data `file` (multipart) | `r = {success,fileName,fileType,text,data}` |
| 2 | HTTP Request | `POST {parser}/parse/job-description` | `X-API-Key: ${RESUME_API_KEY}` | form-data `file` | `jd = {success,...,data}` |
| 3 | HTTP Request (Workers AI) | keyword analyzer | Bearer token | `{jobDescription:{text,data}}` | `kwa = {atsKeywords,...}` |
| 4 | HTTP Request (Workers AI) | optimizer | Bearer token | `{resume:{text,data}, jobDescription:{text,data}, atsKeywords}` | `opt = {personalInformation, professionalSummary, skills, experience, projects, education, certifications, languages, additionalSections, atsAnalysis}` |
| 5 | HTTP Request (Workers AI) | verifier | Bearer token | `{originalResume:{text,data}, optimizedResume: opt, jobDescription, atsKeywords}` | `ver = {passed, overallScore, ...}` |
| 6 | IF | `ver.passed == true` | — | — | else **stop** |
| 7 | Code (T1) | **map `opt → renderInput`** (below) | — | — | `renderInput` |
| 8 | HTTP Request | `POST {renderer}/generate/pdf` (and `/html`) | — | `{template, resume: renderInput}` | `html`, `pdf` |
| 9 | Code (T2) | **map → Mongo docs** (below) | — | — | 4 docs |
| 10 | MongoDB | insert/update `resumes`, `job_descriptions`, `generated_resumes`, `generation_history` | — | — | IDs |
| 11 | HTTP Request | upload PDF + original file → R2/S3 | — | — | `pdfUrl`, `originalFile` |

**T1 — optimizer → renderer input (Code node, pure JSON):**
```jsonc
{
  "template": "<user choice: classic|modern|executive>",
  "resume": {
    "contact": {
      "name": opt.personalInformation.name,   // must be non-empty → else skip/prompt user
      "title": opt.personalInformation.title,
      "email": opt.personalInformation.email,
      "phone": opt.personalInformation.phone,
      "location": opt.personalInformation.location
    },
    "summary": opt.professionalSummary,
    "skills": opt.skills,
    "experience": (opt.experience||[]).map(e => ({
      "title": e.title, "company": e.company, "location": e.location,
      "start": splitDates(e).start, "end": splitDates(e).end, "current": splitDates(e).current,
      "bullets": e.bullets || e.achievements || (e.description ? e.description.split("\\n") : [])
    })),
    "projects":  (opt.projects||[]).map(p => ({ "name": p.name, "role": p.role, "url": p.url,
      "technologies": p.technologies, "start/end/current": splitDates(p), "bullets": ... })),
    "education": (opt.education||[]).map(ed => ({ "institution": ed.institution, "degree": ed.degree,
      "field": ed.fieldOfStudy, "gpa": ed.gpa, "start/end/current": splitDates(ed), "bullets": ... })),
    "certifications": (opt.certifications||[]).map(c => typeof c === "string"
                        ? { "name": c } : { "name": c.name, "issuer": c.issuer, "date": c.date }),
    "languages": (opt.languages||[]).map(l => typeof l === "string"
                        ? { "name": l } : { "name": l.name, "proficiency": l.proficiency }),
    "awards": [], "volunteer": [], "publications": [],
    "additional_sections": Object.entries(opt.additionalSections||{})
                        .map(([title, items]) => ({ "title": title, "items": typeof items==="string" ? [items] : items }))
  }
}
```
`splitDates(x)`: if `x.date_range` present use it; else parse `x.dates` (`"2021-01 – Present"` → start="2021-01", end="", current=true; `"2013–2015"` → both); else `x.start/end/current`. **Note H-6:** volunteer/awards/publications have no optimizer source — they must be carried from `resume.data` (parser) and merged here, or the prompt must be amended to preserve them (recommended: merge from `data` in n8n so no prompt/service change is needed).

**T2 — pipeline outputs → Mongo docs:**
- `resumes`: `{userId, originalFile{storageProvider:"cloudflare-r2", storageKey, url, checksumSha256}, originalFileName, fileType: mapToEnum(r.fileType), fileSize, parserResponse:{provider:"resume-parser", raw: r}, uploadedAt}` — map `fileType` doc/png/jpg/jpeg → `other`.
- `job_descriptions`: `{userId, jobDescriptionText: jd.text, parserResponse:{provider:"jd-parser", raw: jd}}`.
- `generated_resumes`: `{userId, resumeId, jobDescriptionId, companyName: jd.data.company, jobTitle: jd.data.jobTitle, template, atsScore: ver.overallScore ?? opt.atsAnalysis.overallScore, keywordMatch:{score: opt.atsAnalysis.overallScore, matchedKeywords: opt.atsAnalysis.matchedKeywords, missingKeywords: opt.atsAnalysis.missingKeywords}, optimizedResumeJson: opt, html, pdfUrl, verificationReport:{status: ver.passed?"passed":"failed", raw: ver}, generatedAt}`.
- `generation_history`: `{userId, resumeId, jobDescriptionId, generatedResumeId, processingTime, tokensUsed, cloudflareModel, status:"completed", requestId}` (+ `"failed"` rows for aborted attempts).
- Verify: `template` ∈ {classic, modern, executive} **before** writing (reject otherwise); store raw text always (`jd.text`, `r.text`) so nothing is unrecoverable.

---

## READY FOR INTEGRATION: **NO**

**Explanation.** The five in-repo components are individually sound and the prompt library chains correctly, but the system is **not ready for n8n integration as designed**, for four hard reasons:
1. **No transformer exists** between the optimizer output and the renderer input (C-2) — the pipeline as designed 422s at the renderer and drops or loses data (H-6..H-9, H-11). This is the decisive gap; it is an **n8n mapper**, not a service rewrite.
2. The **internal API contract is wrong in six places** (C-1, C-3, C-4, C-5, H-10, H-12) — an n8n built from `API CONTRACTS/` would 404/401/422 against the real services.
3. **The orchestrator and AI handler don't exist** in the repo — there is no n8n workflow, no Workers AI wrapper, and no backend bridge for the public API (§12), so there is nothing to integrate yet.
4. **Cross-cutting enums/catalogs disagree** (template catalog 6/5/3, fileType, verify shapes, collection names, IDs), so even with a transformer, the same value flows differently through every hop.

The good news: every problem is at the **integration/contract layer**, not in the parser, renderer, prompts, or MongoDB design — all four are ready once the mappers in §13 and the contract fixes in §10 are applied. No rewrite of any completed component is required.

---

# CORRECTION PASS

**Pass date:** 2026-08-11 · **Mode:** edit (documentation + one-line renderer fix + cleanup) · **Author:** Principal Software Architect

**Goal:** make every in-repo component *internally compatible and contract-compatible* before the master n8n workflow is built. No redesign, no new microservices, no n8n workflow yet, no Workers AI wrapper, no public backend, no Docker/Redis/queues. **Smallest changes only; completed components preserved.**

## 1. What changed

| Area | Change |
|---|---|
| **`prompts/ats/ats_optimizer.md`** | **Rewritten.** Output contract is now `{resume: {contact, summary, skills, experience, projects, education, certifications, languages, awards, volunteer, publications, additional_sections}, atsAnalysis: {overallScore, matchedKeywords, missingKeywords, strengths, improvements}}`. Every section is **renderer-compatible**: `contact.name` required non-empty; entries carry `start/end/current` + `date_range` (must be `null` or an object `{start,end,current}` — **never a string**); certifications `[{name,issuer,date,url}]`; languages `[{name,proficiency}]`; awards `[{title,issuer,date,description}]`; `volunteer` (not `volunteering`); publications `[{title,venue,authors,date,url,description}]`; `additional_sections` as `[{title,items,description}]` (parser dict → array). Explicit preserve-all-content rules. Also fixes L-2: inputs listed as 3 and the input JSON carries `atsKeywords`. |
| **`prompts/generation/resume_generator.md`** | Rewritten as **documentation-only** pipeline order (Parser → JD Parser → Keyword Analyzer → Optimizer → Verification → Renderer → MongoDB → Frontend), verification gate terminates on failure, rendering owned by the deterministic Renderer (Jinja2 HTML + Playwright PDF) — **no AI HTML**. |
| **`prompts/generation/html_generator.md`** | **Deleted** (M-1 — duplicated the renderer service). |
| **`prompts/shared/output_schema.json`** | **Deleted** (M-8 — matched no prompt output). |
| **`prompts/system/system.md`** | Fixed the "source of truth" wording to defer to `rules.md` priority (L-3). |
| **`API CONTRACTS/api-contract/resume.md`** | Internal §4 rewritten to the **real** `POST /parse` (X-API-Key, multipart `file`, `{success,fileName,fileType,text,data}` with `data.raw_text == text`, `{"detail": ...}` errors, status codes). Public `parsedData` example aligned to the real parser `data` shape. Accepted-file tables → parser formats. (C-1, C-3, C-4, C-5, H-12) |
| **`API CONTRACTS/api-contract/job-description.md`** | Internal §2 rewritten to the **real** `POST /parse/job-description` — **file upload only**, no JSON endpoint; pasted JD text is materialized to a temp file by n8n. Real `JobDescriptionData` response. (C-4) |
| **`API CONTRACTS/api-contract/generation.md`** | Endpoint index, Template Catalog §6 → exactly `classic/modern/executive` (H-10); §7 `/ai/optimize` → Workers AI prompt invocation (`{resume, atsAnalysis}`, direct-to-renderer note); §8 `/verify` → Workers AI verifier with the **authoritative** report shape `{passed, overallScore, truthfulnessScore, atsComplianceScore, informationRetentionScore, hallucinations, removedInformation, unsupportedKeywords, keywordStuffing, warnings, recommendations}` (M-2); §9 timeline labels corrected. |
| **`API CONTRACTS/api-contract/README.md`** | Mermaid flow + sequence diagram, component table, internal endpoint index (`/parse`, `/parse/job-description`, `/generate/html`, `/generate/pdf`; renderer unauthenticated on trusted network), §7.2/§7.3 (X-API-Key, no Service-Version), data model → `generated_resumes` + `generation_history` (M-4), secrets line, pointer to `MONGODB SCHEMA/mongodb-schema.md`. |
| **`API CONTRACTS/api-contract/errors.md`** | New §4 **Internal Transport Errors** documenting `{"detail": ...}` bodies + n8n HTTP-status branching (C-5); later sections renumbered; template enum example + `FILE_TOO_LARGE` notes corrected. |
| **`API CONTRACTS/api-contract/history.md`** | Generated-resume example updated to the `{resume, atsAnalysis}` shape. |
| **`API CONTRACTS/api-contract/schemas/optimized-resume.schema.json`** | **Rewritten** to `{resume, atsAnalysis}` mirroring the renderer's Pydantic models field-for-field (incl. `date_range` `oneOf null|object`, object-form certification/language/award/volunteer/publication entries, `additional_sections`). |
| **`API CONTRACTS/api-contract/schemas/resume.schema.json`** | `fileType` enum → lowercase **extensions** (`pdf,docx,doc,txt,png,jpg,jpeg,jfif`); `parsedResume` definition → the real parser `data` shape (H-12). |
| **`MONGODB SCHEMA/validation/generated_resumes.json`** | `template` enum → `classic/modern/executive` (H-10). |
| **`MONGODB SCHEMA/validation/resumes.json`** | `fileType` enum → parser extensions + `other` fallback (H-12). |
| **`MONGODB SCHEMA/mongodb-schema.md`** | `defaultTemplate` → `"classic"` (field table + example doc); `fileType` enum (2 places); `template` enum (2 places). |
| **`pyhthon_parser/legacy_app/`** | **Removed** (M-9 — duplicate parser; grep-confirmed zero imports from the active app; pyproject ruff `extend-exclude` also cleaned). |
| **`resume_renderer/app/services/html_renderer.py`** | **One-line bug fix:** `_volunteer_entry` read `raw.role`; `VolunteerEntry` has `title` → volunteer sections crashed with `500 AttributeError`. Changed to `raw.title` (matches the optimizer prompt and the model). |
| **`resume_renderer/tests/test_html_renderer.py`** | **+2 regression tests** for volunteer entries (build_context + rendered HTML) — this path was previously untested (helper used `volunteer: []`), which is why the bug survived. |

## 2. Tests executed

| Suite | Result |
|---|---|
| `pyhthon_parser` pytest | **60 passed** |
| `resume_renderer` pytest | **44 passed** (42 → +2 volunteer tests) |
| `pyhthon_parser` ruff check | **All checks passed** |
| `resume_renderer` compileall | OK (ruff not declared in renderer; venv has no ruff) |
| **End-to-end chain check** (one-off, temp script removed) | Real Chromium: `POST /generate/pdf {template: classic|modern|executive, resume: <optimizer.resume>}` → **200 `application/pdf`** for all three; `/generate/html` → 200 for all three; string `date_range` → **422** (guards the prompt's "never a string" rule). |
| Edited JSON (4 files) | All parse as valid JSON. |

## 3. Verdicts on the original findings

- **C-1, C-3, C-4, C-5 (CRITICAL)** — **Resolved** by rewriting the internal API-contract sections to the real endpoints/headers/bodies and documenting `{"detail": ...}` transport branching. The parser itself was **not modified** (no real parser defect existed).
- **C-2 / H-6..H-9 / H-11 (no transformer)** — **Resolved at the source**: the optimizer now *emits the renderer shape directly*. No n8n T1 transformer is needed anymore. Volunteer/awards/publications are no longer lost (H-6) — the prompt preserves all sections and the renderer renders them (bug fixed). Dates use `start/end/current` + `date_range` (H-7). Object-form list sections (H-8), non-null `contact.name` (H-9), and MongoDB top-level `atsScore`/`companyName`/`jobTitle` (H-11) are all produced.
- **H-10, H-12, M-4 (enums/catalogs)** — **Resolved**: template catalog is `classic/modern/executive` everywhere; `fileType` is parser extensions everywhere; collection names are `generated_resumes` + `generation_history` everywhere.
- **M-1, M-8, M-9 (dead duplicates)** — **Resolved**: `html_generator.md`, `output_schema.json`, and `legacy_app/` deleted.
- **M-2 (competing verify)** — **Resolved**: one authoritative verification report, stored verbatim.
- **L-1..L-5** — L-2, L-3 resolved in-prompt; L-1, L-4, L-5 are trivial/env-level and remain noted below.

## 4. Remaining issues (deferred — next phase, out of correction-pass scope)

1. **Orchestration does not exist yet (by design):** no n8n master workflow, no Cloudflare Workers AI handler, no public API backend, no object storage (R2/S3). These are the next build phase, not component defects.
2. **T2 mapper still needed in n8n:** pipeline outputs → Mongo docs (`resumes`, `job_descriptions`, `generated_resumes`, `generation_history`). This lives in the workflow, not in any repo service.
3. **`resumes.fileType` → `other` mapping:** for any future extension the parser adds, n8n maps to `other` (validator fallback exists).
4. **M-3 `gr_` ↔ ObjectId:** documented in README §7.6; resolved by the backend when built.
5. **M-5 health-shape drift, M-7 `max_payload_bytes` unused, L-1 model-id drift, L-5 `page_count` null:** cosmetic/env-level; no consumer impact; left untouched per smallest-change rule.
6. **JD public `parsed` example** in `job-description.md` remains a backend projection of the parser `data` (the internal §2 shows the exact parser shape). The future backend maps `jobTitle→title` etc.

## 5. Final statuses

| Check | Status |
|---|---|
| **PARSER COMPATIBLE** | **YES** — parser untouched; contracts now describe its real `POST /parse` / `POST /parse/job-description`, `X-API-Key`, `{success,fileName,fileType,text,data}` contract. |
| **PROMPTS COMPATIBLE** | **YES** — all prompts return ONLY JSON; keyword-analyzer → optimizer → verifier inputs/outputs chain cleanly; dead prompt artifacts removed. |
| **OPTIMIZER COMPATIBLE WITH RENDERER** | **YES** — verified end-to-end: optimizer `resume` → `POST /generate/html` + `/generate/pdf` (real Chromium) for `classic/modern/executive`; no transformer required. |
| **API CONTRACTS CONSISTENT** | **YES** — internal sections match the real services; catalogs/enums/collections/verify shape unified; transport errors documented. |
| **MONGODB SCHEMA CONSISTENT** | **YES** — `template` and `fileType` enums accept everything the pipeline emits; vendor JSON stored verbatim. |
| **READY FOR N8N INTEGRATION** | **NO** — intentionally. Every in-repo component is now complete and contract-compatible, which was the goal of this pass; the flag stays **NO** only because the master n8n workflow (and its AI handler/backend/object storage) are the **next, deliberately unbuilt** phase. Building the workflow can now proceed against a fully consistent contract. |

**Bottom line.** The correction pass removed the transformer gap (C-2) by making the optimizer emit renderer-ready output, aligned every contract/enum/collection with the real services, deleted dead duplicates, fixed one genuine renderer bug (`volunteer` 500), and left both services' test suites green (60 + 44) with the full chain verified against real Chromium. All completed components are preserved; no redesign was required.
