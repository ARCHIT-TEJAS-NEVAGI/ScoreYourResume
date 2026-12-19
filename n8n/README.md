# n8n Master Workflow

This folder contains the importable n8n orchestration workflow for the AI ATS Resume Builder:

- [`ats-resume-master-workflow.json`](./ats-resume-master-workflow.json)

## How it fits in the architecture

1. The **Frontend** sends requests to the **Backend API** (`POST /api/resume/generate`).
2. The **Backend API** handles authentication, GridFS storage, and calling `python_parser` (`POST /parse` and `POST /parse/job-description`) to extract verbatim text and structured `data`.
3. When `ORCHESTRATOR_MODE=n8n` is set in `backend/.env`, the backend triggers the n8n webhook (`N8N_WEBHOOK_URL`) with:
   - `requestId`
   - `template` (`classic` | `modern` | `executive`)
   - `companyName`, `jobTitle`
   - `resume: { text, data }`
   - `jobDescription: { text, data }`
4. The n8n workflow runs the AI & rendering pipeline:
   - `POST /ai/keywords` (`cloudflare_ai`)
   - `POST /ai/optimize` (`cloudflare_ai`)
   - `POST /ai/verify` (`cloudflare_ai`)
   - **Verification Gate (`passed === true`)**: aborts before rendering if verification fails
   - `POST /generate/html` and `POST /generate/pdf` (`resume_renderer`)
5. n8n returns `{ atsKeywords, optimized, verificationReport, html, pdfBase64 }`, and the backend persists the generated resume, GridFS PDF, and audit row to MongoDB.

## Setup in n8n

1. Open n8n and import `n8n/ats-resume-master-workflow.json`.
2. Set these environment variables in your n8n runtime (or replace `$env.*` references in the HTTP Request nodes):
   - `CLOUDFLARE_AI_URL` — e.g. `https://ats-resume-ai.<your-subdomain>.workers.dev` (or `http://host.docker.internal:8787` locally)
   - `CLOUDFLARE_AI_API_KEY` — the `AI_API_KEY` secret configured on `cloudflare_ai`
   - `RENDERER_URL` — e.g. `https://resume-renderer.onrender.com` (or `http://host.docker.internal:8001` locally)
   - `RENDERER_API_KEY` — optional `RENDERER_API_KEY` (leave empty if unset)
   - `N8N_WEBHOOK_SECRET` — optional shared secret matching `backend/.env`
3. **Activate** the workflow in n8n and copy the **Production Webhook URL** into `backend/.env`:
   ```env
   ORCHESTRATOR_MODE=n8n
   N8N_WEBHOOK_URL=http://localhost:5678/webhook/ats-resume-generate
   ```
