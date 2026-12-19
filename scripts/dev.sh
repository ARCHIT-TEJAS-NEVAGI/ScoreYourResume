#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PIDS=()

cleanup() {
  echo ""
  echo "Stopping local services..."
  for pid in "${PIDS[@]:-}"; do
    kill "$pid" 2>/dev/null || true
  done
}
trap cleanup EXIT INT TERM

if [ ! -f "$ROOT_DIR/backend/.env" ]; then
  echo "ERROR: backend/.env is missing. Copy backend/.env.example to backend/.env and set MONGODB_URI."
  exit 1
fi

echo "Starting python_parser on :8000..."
(cd "$ROOT_DIR/python_parser" && .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000) &
PIDS+=($!)

echo "Starting resume_renderer on :8001..."
(cd "$ROOT_DIR/resume_renderer" && .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8001) &
PIDS+=($!)

if [ -f "$ROOT_DIR/cloudflare_ai/.dev.vars" ]; then
  echo "Starting cloudflare_ai on :8787..."
  (cd "$ROOT_DIR/cloudflare_ai" && npm run dev) &
  PIDS+=($!)
else
  echo "Skipping cloudflare_ai (cloudflare_ai/.dev.vars not found)."
fi

echo "Starting backend on :8080..."
(cd "$ROOT_DIR/backend" && npm run dev) &
PIDS+=($!)

echo "Starting frontend on :5173..."
(cd "$ROOT_DIR/frontend" && npm run dev) &
PIDS+=($!)

echo "All services launched. Frontend: http://localhost:5173 | Backend: http://localhost:8080"
wait
