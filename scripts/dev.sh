#!/usr/bin/env bash
# Runs the WalkWise API (FastAPI on :8000) and the web app (Vite on :5173) together.
# Press Ctrl+C once to stop both.
#
# Settings come from backend/.env when it exists (see backend/.env.example). If no JWT_SECRET is set in the
# environment or in that file, a throwaway one is generated for this run only, so nothing secret lives in the repo.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND="$ROOT/backend"
FRONTEND="$ROOT/frontend"
PYTHON="$BACKEND/.venv/bin/python"
API_PORT=8000
WEB_PORT=5173

# `python -m uvicorn` works whether or not the virtualenv has a `uvicorn` launcher script.
if [ ! -x "$PYTHON" ] || ! "$PYTHON" -c 'import uvicorn' 2>/dev/null; then
  echo "The backend environment is missing. Create it once with:" >&2
  echo "  python3 -m venv backend/.venv && backend/.venv/bin/pip install -e 'backend[dev]'" >&2
  exit 1
fi
if [ ! -d "$FRONTEND/node_modules" ]; then
  echo "The frontend packages are missing. Install them once with:  (cd frontend && npm install)" >&2
  exit 1
fi

secret_in_env_file() {
  [ -f "$BACKEND/.env" ] && grep -Eq '^[[:space:]]*JWT_SECRET[[:space:]]*=[[:space:]]*[^[:space:]#]' "$BACKEND/.env"
}

if [ -z "${JWT_SECRET:-}" ] && ! secret_in_env_file; then
  JWT_SECRET="$("$PYTHON" -c 'import secrets; print(secrets.token_urlsafe(48))')"
  export JWT_SECRET
  echo "No JWT_SECRET found: using a temporary one for this run (earlier sign-ins stop working next time)."
fi

kill_tree() {
  local pid="$1" child
  for child in $(pgrep -P "$pid" 2>/dev/null); do
    kill_tree "$child"
  done
  kill -TERM "$pid" 2>/dev/null || true
}

API_PID=""
WEB_PID=""

stop_all() {
  trap - INT TERM EXIT
  echo
  echo "Stopping WalkWise..."
  local pid
  for pid in "$WEB_PID" "$API_PID"; do
    if [ -n "$pid" ]; then kill_tree "$pid"; fi
  done
  local waited=0
  while [ "$waited" -lt 50 ]; do
    if ! kill -0 "$API_PID" 2>/dev/null && ! kill -0 "$WEB_PID" 2>/dev/null; then break; fi
    sleep 0.1
    waited=$((waited + 1))
  done
  for pid in "$WEB_PID" "$API_PID"; do
    if [ -n "$pid" ]; then kill -KILL "$pid" 2>/dev/null || true; fi
  done
}

trap 'stop_all; exit 130' INT
trap 'stop_all; exit 143' TERM
trap stop_all EXIT

echo "API  -> http://127.0.0.1:$API_PORT/api/v1/health"
echo "The web address is printed by Vite below."

(cd "$BACKEND" && exec "$PYTHON" -m uvicorn app.main:app --reload --port "$API_PORT") &
API_PID=$!
(cd "$FRONTEND" && exec npm run dev -- --port "$WEB_PORT") &
WEB_PID=$!

while kill -0 "$API_PID" 2>/dev/null && kill -0 "$WEB_PID" 2>/dev/null; do
  sleep 1
done

echo "One of the servers stopped, so the other is being stopped too." >&2
exit 1
