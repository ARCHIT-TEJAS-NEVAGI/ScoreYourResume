# Cloudflare Workers AI — ATS Resume Execution Layer

A Cloudflare Workers service that **executes the existing prompt library** for the AI ATS Resume Builder. It exposes three JSON endpoints that n8n calls to run:

1. **ATS Keyword Analyzer** — extracts structured ATS information from a job description.
2. **ATS Resume Optimizer** — rewrites a resume for ATS compatibility **without inventing any facts**.
3. **Resume Verification** — checks the optimized resume for hallucinations, lost information, unsupported keywords, and ATS compliance.

The Worker performs **AI inference only**. It does **not** parse files, render resumes, store data, touch MongoDB, or orchestrate the pipeline — those belong to the other components (parser, renderer, n8n, MongoDB, object storage).

---

## 1. What this Worker does

- Loads the **authoritative prompt files** from `../prompts` (repo-wide library) at build time and bundles them into the Worker.
- Composes a **system prompt** from `system.md` + `rules.md` + `json_rules.md` plus an execution-layer enforcement note (source-of-truth / no-hallucination policy).
- Appends the **actual input JSON** to each operation prompt, using the variable naming convention from `shared/prompt_variables.md`.
- Calls the configured Workers AI model via the native `env.AI` binding with a **low temperature** for deterministic JSON output.
- **Robustly extracts JSON** from the model response (markdown fences, surrounding prose) but **never repairs malformed JSON** — a 502 is returned instead.
- Enforces authentication, request validation, and payload size limits before any AI call.

## 2. Architecture

```
n8n ── POST /ai/keywords ──▶ Workers AI (env.AI)
n8n ── POST /ai/optimize ──▶ Workers AI (env.AI)   ──▶ ATS Analyzer → Optimizer → Verifier
n8n ── POST /ai/verify   ──▶ Workers AI (env.AI)

Requests: { ...text + parser data... } ──▶ composed prompt ──▶ model ──▶ JSON extracted → returned
```

- Every AI call goes through `env.AI.run(model, { messages, temperature, max_tokens })`.
- One shared model for all three endpoints (see `AI_MODEL`).
- Responses are plain JSON — no streaming, no WebSockets, no browser execution.

## 3. Endpoints

| Method | Path        | Auth              | Purpose                                |
|--------|-------------|-------------------|----------------------------------------|
| GET    | `/health`   | public            | Liveness check                         |
| POST   | `/ai/keywords` | `X-API-Key`    | ATS keyword analyzer                   |
| POST   | `/ai/optimize` | `X-API-Key`    | ATS resume optimizer                   |
| POST   | `/ai/verify`   | `X-API-Key`    | Resume verification                    |

### `GET /health`

```json
{ "status": "ok", "service": "cloudflare-ai", "version": "1.0.0" }
```

## 4. Folder structure

```
cloudflare_ai/
├── src/
│   ├── index.ts                 # Worker router + protected-endpoint flow
│   ├── config.ts                # model / temperature / size limits / CORS
│   ├── errors.ts                # standard error envelope + HTTP helpers
│   ├── types.ts                 # Env, request, and AI-binding types
│   ├── ai/
│   │   ├── client.ts            # env.AI.run wrapper (deterministic settings)
│   │   ├── keywordAnalyzer.ts   # POST /ai/keywords
│   │   ├── optimizer.ts         # POST /ai/optimize
│   │   ├── verifier.ts          # POST /ai/verify
│   │   └── index.ts
│   ├── prompts/
│   │   ├── loader.ts            # prompt composition + integrity checks
│   │   └── generated.ts         # AUTO-GENERATED from ../prompts (do not edit)
│   ├── validation/
│   │   └── schemas.ts           # request validation + output-shape assertions
│   └── utils/
│       ├── auth.ts              # X-API-Key check (constant-time)
│       ├── cors.ts              # configurable CORS (disabled by default)
│       ├── json.ts              # robust JSON extraction from model output
│       └── request.ts           # size-limited JSON body reader
├── scripts/
│   └── sync-prompts.mjs         # bundles authoritative prompts → generated.ts
├── tests/                       # vitest suite (74 tests)
├── wrangler.toml                # Worker + [[ai]] binding + [vars]
├── .dev.vars.example            # local secrets template
├── .gitignore
├── package.json
├── tsconfig.json
└── vitest.config.ts
```

## 5. Prompt loading (source of truth)

The prompt text is **never duplicated by hand**. `scripts/sync-prompts.mjs` copies the exact bytes of these authoritative files from the repo-wide library into `src/prompts/generated.ts`:

| Bundled constant | Authoritative source |
|---|---|
| `SYSTEM` | `../prompts/system/system.md` |
| `RULES` | `../prompts/system/rules.md` |
| `JSON_RULES` | `../prompts/system/json_rules.md` |
| `PROMPT_VARIABLES` | `../prompts/shared/prompt_variables.md` |
| `KEYWORD_ANALYZER` | `../prompts/ats/ats_keyword_analyzer.md` |
| `OPTIMIZER` | `../prompts/ats/ats_optimizer.md` |
| `VERIFIER` | `../prompts/verification/verifier.md` |

The sync runs automatically on `build`, `test`, `dev`, and `deploy`. A test (`tests/prompts-sync.test.ts`) fails if `generated.ts` drifts from `../prompts`, and the loader refuses to boot if a bundled prompt is missing its expected marker (so a README can never be sent to the model as a prompt).

## 6. Local installation

Requirements: Node.js ≥ 20, npm.

```bash
cd cloudflare_ai
npm install
```

> If your npm is configured with `omit=dev`, use `npm install --include=dev`.

## 7. Required secrets

| Secret | Purpose | Set with |
|---|---|---|
| `AI_API_KEY` | Key n8n sends as `X-API-Key` on every AI call. **Required.** | `npx wrangler secret put AI_API_KEY` |

Generate a strong key, e.g. `openssl rand -hex 32`.

## 8. Required variables

All variables have safe defaults in `wrangler.toml`; override any of them per environment (secrets take precedence over `[vars]` with the same name):

| Variable | Default | Meaning |
|---|---|---|
| `AI_MODEL` | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | Workers AI model for all three endpoints |
| `AI_TEMPERATURE` | `0.1` | Low temperature → deterministic JSON |
| `AI_MAX_TOKENS` | `4096` | Max generated tokens per call |
| `MAX_REQUEST_BYTES` | `1048576` | Max accepted request body (bytes) |
| `CORS_ORIGINS` | `""` | Comma-separated browser origins; empty = CORS disabled |

## 9. Local development

```bash
cp .dev.vars.example .dev.vars   # then fill in AI_API_KEY
npm run dev                       # wrangler dev (regenerates prompts first)
```

`npm run test` / `npm run test:watch` run the vitest suite with a mocked `env.AI` — no Cloudflare account or real AI calls are needed.

> `wrangler dev` proxies the `AI` binding to the real Workers AI API, so it requires Cloudflare credentials (`wrangler login` or `CLOUDFLARE_API_TOKEN`) before AI calls will succeed. `/health` and request validation can be exercised without credentials.

## 10. Cloudflare login & deployment

```bash
# one-time login (or export CLOUDFLARE_API_TOKEN)
npx wrangler login

# set the secret
npx wrangler secret put AI_API_KEY

# deploy (regenerates prompts, then uploads)
npm run deploy
```

To deploy a Worker with a different name/route, edit `name` in `wrangler.toml` or pass `--name`.

### Getting the Worker URL

```bash
npx wrangler deploy            # prints the workers.dev URL, e.g.
#   https://ats-resume-ai.<your-subdomain>.workers.dev
```

You can also view it in the Cloudflare dashboard → Workers & Pages → your Worker → Settings → Domains & Routes. The endpoint base is `https://ats-resume-ai.<your-subdomain>.workers.dev`.

## 11. n8n configuration

Add an **HTTP Request** node per operation. All three share these headers:

```
X-API-Key: {{ AI_API_KEY }}      # the same secret set in §7
Content-Type: application/json
```

### 11.1 POST /ai/keywords

- **Method:** POST
- **URL:** `https://<worker-url>/ai/keywords`
- **Body (JSON):**

```json
{
  "jobDescription": {
    "text": "{{ $json.jdText }}",
    "data": {{ $json.jdData }}
  }
}
```

`jdText` is the **complete** JD text; `jdData` is the JD parser's structured output. The analyzer always reads the full `text` and uses `data` only as a scaffold.

**Response (200):**

```json
{
  "jobTitle": "Senior Full Stack Engineer",
  "company": "Acme Corp",
  "employmentType": "Full-time",
  "location": "Remote",
  "requiredSkills": ["Python", "React", "MongoDB"],
  "preferredSkills": [],
  "requiredTechnologies": ["Docker"],
  "requiredCertifications": [],
  "requiredEducation": [],
  "requiredExperience": "5+ years",
  "responsibilities": ["Build and ship web applications"],
  "softSkills": [],
  "actionVerbs": [],
  "atsKeywords": ["Python", "React", "MongoDB", "Docker"],
  "industryKeywords": [],
  "keywordCategories": {
    "programmingLanguages": ["Python"],
    "frameworks": [],
    "libraries": [],
    "cloud": [],
    "databases": ["MongoDB"],
    "devops": ["Docker"],
    "frontend": ["React"],
    "backend": [],
    "testing": [],
    "security": [],
    "networking": [],
    "mobile": [],
    "ai_ml": [],
    "data": [],
    "tools": [],
    "other": []
  }
}
```

### 11.2 POST /ai/optimize

- **Method:** POST
- **URL:** `https://<worker-url>/ai/optimize`
- **Body (JSON):**

```json
{
  "resume": {
    "text": "{{ $json.resumeText }}",
    "data": {{ $json.resumeData }}
  },
  "jobDescription": {
    "text": "{{ $json.jdText }}",
    "data": {{ $json.jdData }}
  },
  "atsKeywords": {{ $json.atsKeywords }}
}
```

`atsKeywords` is the **complete** output of `/ai/keywords`. The optimizer receives all three inputs. `resume.text` is authoritative; empty values in `resume.data` are **not** treated as proof the information is absent.

**Response (200)** — conforms to the renderer's `Resume` model and the repo schema `API CONTRACTS/api-contract/schemas/optimized-resume.schema.json`:

```json
{
  "resume": {
    "contact": { "name": "Jane Doe", "title": null, "email": "jane@example.com", "phone": null, "location": null, "website": null, "linkedin": null, "github": null, "links": [] },
    "summary": null,
    "skills": ["Python", "React", "MongoDB"],
    "experience": [
      { "title": "Senior Engineer", "company": "Acme Corp", "location": "", "start": "2020", "end": "2023", "current": false, "date_range": null, "description": "", "bullets": [] }
    ],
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
    "overallScore": 85,
    "matchedKeywords": ["Python", "React"],
    "missingKeywords": ["Docker"],
    "strengths": ["Strong backend experience"],
    "improvements": []
  }
}
```

### 11.3 POST /ai/verify

- **Method:** POST
- **URL:** `https://<worker-url>/ai/verify`
- **Body (JSON):**

```json
{
  "originalResume": {
    "text": "{{ $json.resumeText }}",
    "data": {{ $json.resumeData }}
  },
  "optimizedResume": {{ $json.optimizedResume }},
  "jobDescription": {
    "text": "{{ $json.jdText }}",
    "data": {{ $json.jdData }}
  },
  "atsKeywords": {{ $json.atsKeywords }}
}
```

`optimizedResume` is the **exact** output of `/ai/optimize` (its `.resume` object, or the whole object — the verifier reads the document either way).

**Response (200):**

```json
{
  "passed": true,
  "overallScore": 90,
  "truthfulnessScore": 95,
  "atsComplianceScore": 88,
  "informationRetentionScore": 92,
  "hallucinations": [],
  "removedInformation": [],
  "unsupportedKeywords": [],
  "keywordStuffing": [],
  "warnings": [],
  "recommendations": ["Consider adding Docker to skills."]
}
```

n8n should branch on `passed`: `false` → stop the pipeline; `true` → continue to the renderer.

> Set the HTTP Request node **timeout** generously (e.g. 120 s) — large JSON generation on a 70B model can take tens of seconds.

## 12. Error handling

Every error uses the standard envelope:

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

`details` is always an array; each entry is `{ field, message, code, value }`. Responses never include secrets, prompt text, or stack traces.

| HTTP | `error.code` | When |
|---|---|---|
| 400 | `INVALID_REQUEST` | Malformed JSON, empty body |
| 401 | `UNAUTHORIZED` | Missing or invalid `X-API-Key` |
| 404 | `NOT_FOUND` | Unknown route/method |
| 413 | `INPUT_TOO_LARGE` | Body exceeds `MAX_REQUEST_BYTES` |
| 422 | `INVALID_REQUEST` | Missing/invalid required fields (details identify each field) |
| 500 | `AI_GENERATION_FAILED` | Workers AI call failed |
| 500 | `INTERNAL_ERROR` | Unexpected failure, or `AI_API_KEY` not configured |
| 502 | `INVALID_AI_RESPONSE` | Model output could not be parsed as valid JSON, or misses a required field |

## 13. Changing the model

Three ways, no code change:

1. **Per-deployment** (recommended): `npx wrangler secret put AI_MODEL` — overrides the default; secrets beat `[vars]`.
2. **Edit `wrangler.toml`** → `[vars] AI_MODEL = "..."` and redeploy.
3. **Local only:** set `AI_MODEL` in `.dev.vars`.

Any Workers AI text-generation model id works, e.g. `@cf/meta/llama-3.3-70b-instruct-fp8-fast`. Raise `AI_MAX_TOKENS` if a model's JSON output gets truncated.

## 14. Security considerations

- **`AI_API_KEY` is a Worker secret** — never commit it; `openssl rand -hex 32` recommended.
- All three AI endpoints require the key; **`/health` is intentionally public**.
- Key comparison is **constant-time** to resist timing attacks.
- **No wildcard CORS** unless you literally configure `CORS_ORIGINS="*"`. The Worker is built for n8n, which sends `X-API-Key` and needs no CORS.
- **Input is capped** (`MAX_REQUEST_BYTES`) before parsing.
- **No prompt text is echoed in errors**, and model failures return generic messages.
- The optimizer/verifier prompts enforce the **no-hallucination policy**: the original resume text/data are the only sources of truth; the worker appends an enforcement note to the system prompt.
- The Worker does **not** touch MongoDB, R2, or the frontend.

## 15. Testing

```bash
npm test        # syncs prompts + runs vitest
npm run typecheck
npm run build   # sync + typecheck
```

The suite covers: `/health`, missing/invalid API key, misconfigured `AI_API_KEY`, invalid request bodies, per-endpoint request validation, JSON extraction (clean, fenced, prose-wrapped, malformed), CORS on/off/allowlist/preflight, prompt-sync integrity, and end-to-end calls with a **mocked `env.AI`** — no real AI calls and no Cloudflare credentials required.
