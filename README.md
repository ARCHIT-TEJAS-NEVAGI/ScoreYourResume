# Score Your Resume — ATS Resume Studio

> **Engineering Major Project** — Designed & engineered by **Archit Nevagi**.

An end-to-end ATS resume optimization and typesetting platform built from independent microservices, Cloudflare Workers AI prompts, MongoDB Atlas (with GridFS storage), company-aware tailoring, optional n8n orchestration, and a React editorial studio UI.

## Architecture

```text
Frontend (React/Vite :5173)
   │
   ▼
Backend API Gateway (Node/Express :8080) ──▶ MongoDB Atlas + GridFS
   │
   ├──▶ python_parser (FastAPI :8000)       — PDF/DOCX/DOC/TXT/Image OCR extraction
   │
   ├──▶ [ORCHESTRATOR_MODE=n8n]  n8n Master Workflow (:5678)
   │       │
   │       ├──▶ cloudflare_ai (Worker :8787) — /ai/keywords → /ai/optimize → /ai/verify
   │       └──▶ resume_renderer (FastAPI :8001) — /generate/html & /generate/pdf (A4)
   │
   └──▶ [ORCHESTRATOR_MODE=direct] calls cloudflare_ai + resume_renderer directly
```

## Components

| Folder | Role | Stack |
|---|---|---|
| `frontend/` | Studio UI, ATS & Verification inspector, PDF/HTML preview & download, History | React 18, Vite, TypeScript, Tailwind CSS |
| `backend/` | Public `/api/*` REST gateway, JWT + email/password auth, GridFS binary storage, n8n/direct bridge | Node.js, Express, TypeScript, MongoDB |
| `n8n/` | Importable `ats-resume-master-workflow.json` + setup guide | n8n |
| `python_parser/` | Verbatim text + structured extraction (`POST /parse`, `POST /parse/job-description`) | Python, FastAPI, pypdf, python-docx, RapidOCR |
| `cloudflare_ai/` | Cloudflare Worker executing `prompts/` (`POST /ai/keywords`, `/ai/optimize`, `/ai/verify`) | TypeScript, Wrangler, Cloudflare Workers AI |
| `resume_renderer/` | Deterministic HTML + A4 PDF rendering (`classic`, `modern`, `executive`) | Python, FastAPI, Jinja2, Playwright Chromium |
| `prompts/` | Authoritative system, ATS keyword, optimizer, and verifier prompts | Markdown |
| `MONGODB SCHEMA/` | Atlas `$jsonSchema` validators, indexes, and `atlas_setup.js` | MongoDB |
| `API CONTRACTS/` | Public & internal REST contracts and JSON Schemas | Open-spec Markdown + JSON Schema |

## Quick Local Setup

### 1. MongoDB Atlas Setup
Configure your cluster URI and apply validators & indexes:
```bash
MONGODB_URI="mongodb+srv://<user>:<pass>@<cluster>.mongodb.net/?retryWrites=true&w=majority" \
MONGODB_DB="score_your_resume" \
node "MONGODB SCHEMA/atlas_setup.js"
```

### 2. Configure Environment Files
Copy the example env files and fill in your MongoDB URI and keys:
```bash
cp backend/.env.example backend/.env
cp python_parser/.env.example python_parser/.env
cp resume_renderer/.env.example resume_renderer/.env
cp cloudflare_ai/.dev.vars.example cloudflare_ai/.dev.vars
```

- In `backend/.env`:
  - Set `MONGODB_URI` to your MongoDB Atlas URI.
  - Set `ORCHESTRATOR_MODE=n8n` (with `N8N_WEBHOOK_URL`) to route generation through n8n, or `ORCHESTRATOR_MODE=direct` to call `cloudflare_ai` and `resume_renderer` directly.
  - If you want to test the full UI/parser/renderer/MongoDB flow offline before connecting Cloudflare AI credentials, set `AI_MOCK_MODE=true`.

### 3. Install Dependencies

- **Parser (`python_parser/`):**
  ```bash
  cd python_parser
  python3.12 -m venv .venv
  source .venv/bin/activate
  pip install -r requirements.txt
  ```
- **Renderer (`resume_renderer/`):**
  ```bash
  cd resume_renderer
  python3.12 -m venv .venv
  source .venv/bin/activate
  pip install -r requirements.txt
  playwright install chromium
  ```
- **Cloudflare AI (`cloudflare_ai/`):**
  ```bash
  cd cloudflare_ai && npm install
  ```
- **Backend (`backend/`) & Frontend (`frontend/`):**
  ```bash
  cd backend && npm install
  cd ../frontend && npm install
  ```

### 4. Run Services Locally
Start each service in its own terminal (or adjust ports via `.env`):
1. **Parser:** `cd python_parser && .venv/bin/uvicorn app.main:app --port 8000`
2. **Renderer:** `cd resume_renderer && .venv/bin/uvicorn app.main:app --port 8001`
3. **Cloudflare AI:** `cd cloudflare_ai && npm run dev` (listens on `:8787`; or deploy with `npm run deploy`)
4. **n8n (when `ORCHESTRATOR_MODE=n8n`):** import `n8n/ats-resume-master-workflow.json` (see `n8n/README.md`)
5. **Backend:** `cd backend && npm run dev` (listens on `:8080`)
6. **Frontend:** `cd frontend && npm run dev` (opens `http://localhost:5173`)

## Production Deployment (Recommended Architecture)

**Should you deploy everything on Vercel?**
- **Frontend (`frontend/`) → YES, deploy on Vercel:** Set the Vercel project **Root Directory** to `frontend`, add `VITE_API_BASE_URL=https://<your-backend>.onrender.com`, and `frontend/vercel.json` handles SPA routing and headers.
- **Backend, Parser & Renderer → Deploy on Render / Railway / Docker (NOT Vercel):**
  - `python_parser` (`RapidOCR` + `ONNXRuntime` + `PyMuPDF`) and `resume_renderer` (`Playwright` + `Chromium`) exceed Vercel's serverless bundle limits.
  - `backend` uses Server-Sent Events (SSE) and 15–40s AI pipelines that exceed Vercel Hobby function timeouts.
- **Recommended Split:**
  1. **Vercel:** `frontend/` (`frontend/vercel.json`)
  2. **Render Blueprint:** Root [render.yaml](./render.yaml) deploys `ats-resume-backend`, `resume-parser-api`, and `resume-renderer` together
  3. **Cloudflare Workers:** `cloudflare_ai/` (`https://ats-resume-ai.architnevagi.workers.dev`)
  4. **MongoDB Atlas (+ optional Cloudflare R2):** Database + GridFS/R2 storage
  5. **Docker Compose (Self-Hosted):** `docker compose up --build` (add `--profile n8n` to include n8n)
