#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="${ROOT_DIR}/backend"
FRONTEND_DIR="${ROOT_DIR}/frontend"
VENV_PYTHON="${BACKEND_DIR}/.venv/bin/python"
VENV_UVICORN="${BACKEND_DIR}/.venv/bin/uvicorn"
VITE_BIN="${FRONTEND_DIR}/node_modules/.bin/vite"

if [[ ! -x "${VENV_UVICORN}" || ! -x "${VENV_PYTHON}" ]]; then
  echo "[clearpath] ERROR: Backend virtualenv not found at ${BACKEND_DIR}/.venv" >&2
  echo "[clearpath] Run: cd backend && uv venv --python 3.12 && uv pip install -r requirements.txt" >&2
  exit 1
fi

if [[ ! -d "${FRONTEND_DIR}/node_modules" ]]; then
  echo "[clearpath] ERROR: ${FRONTEND_DIR}/node_modules not found." >&2
  echo "[clearpath] Run: cd frontend && npm install" >&2
  exit 1
fi

# Load optional backend/.env without failing if absent
if [[ -f "${BACKEND_DIR}/.env" ]]; then
  echo "[clearpath] Loading ${BACKEND_DIR}/.env"
  set -a
  # shellcheck disable=SC1091
  source "${BACKEND_DIR}/.env"
  set +a
fi

# Probe for a free localhost TCP port (checks both active listeners & bindability)
pick_free_port() {
  local preferred="$1"
  local fallback_start="$2"
  local fallback_end="$3"
  "${VENV_PYTHON}" - "${preferred}" "${fallback_start}" "${fallback_end}" <<'PY'
import socket
import sys

preferred = int(sys.argv[1])
fallback_start = int(sys.argv[2])
fallback_end = int(sys.argv[3])

def is_free(port: int) -> bool:
    # 1. Active listener check on IPv4 & IPv6 loopback
    for family, addr in ((socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")):
        try:
            with socket.socket(family, socket.SOCK_STREAM) as s:
                s.settimeout(0.15)
                if s.connect_ex((addr, port)) == 0:
                    return False
        except OSError:
            pass
    # 2. Direct bind check without SO_REUSEADDR
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(("127.0.0.1", port))
            return True
    except OSError:
        return False

candidates = [preferred] + [
    p for p in range(fallback_start, fallback_end + 1) if p != preferred
]
for port in candidates:
    if is_free(port):
        print(port)
        sys.exit(0)

sys.exit(1)
PY
}

REQUESTED_BACKEND_PORT="${BACKEND_PORT:-8000}"
BACKEND_PORT="$(pick_free_port "${REQUESTED_BACKEND_PORT}" 8010 8099)" || {
  echo "[clearpath] ERROR: No free backend port available (${REQUESTED_BACKEND_PORT}, 8010-8099)." >&2
  exit 1
}

if [[ "${BACKEND_PORT}" != "${REQUESTED_BACKEND_PORT}" ]]; then
  echo "[clearpath] Port ${REQUESTED_BACKEND_PORT} is busy -> auto-selected backend port ${BACKEND_PORT}"
fi

REQUESTED_FRONTEND_PORT="${FRONTEND_PORT:-5173}"
FRONTEND_PORT="$(pick_free_port "${REQUESTED_FRONTEND_PORT}" 5174 5199)" || {
  echo "[clearpath] ERROR: No free frontend port available (${REQUESTED_FRONTEND_PORT}, 5174-5199)." >&2
  exit 1
}

if [[ "${FRONTEND_PORT}" != "${REQUESTED_FRONTEND_PORT}" ]]; then
  echo "[clearpath] Port ${REQUESTED_FRONTEND_PORT} is busy -> auto-selected frontend port ${FRONTEND_PORT}"
fi

export BACKEND_PORT
export FRONTEND_PORT
export VITE_API_PROXY_TARGET="http://127.0.0.1:${BACKEND_PORT}"

BACKEND_PID=""
FRONTEND_PID=""
CLEANED_UP=0

terminate_tree() {
  local pid="$1"
  if [[ -z "${pid}" ]]; then
    return 0
  fi
  if kill -0 "${pid}" 2>/dev/null; then
    pkill -TERM -P "${pid}" 2>/dev/null || true
    kill -TERM "${pid}" 2>/dev/null || true
  fi
}

force_kill_tree() {
  local pid="$1"
  if [[ -z "${pid}" ]]; then
    return 0
  fi
  if kill -0 "${pid}" 2>/dev/null; then
    pkill -KILL -P "${pid}" 2>/dev/null || true
    kill -KILL "${pid}" 2>/dev/null || true
  fi
}

cleanup() {
  if [[ "${CLEANED_UP}" -eq 1 ]]; then
    return 0
  fi
  CLEANED_UP=1
  trap - INT TERM EXIT

  echo ""
  echo "[clearpath] Shutting down ClearPath AI..."
  terminate_tree "${FRONTEND_PID}"
  terminate_tree "${BACKEND_PID}"

  # Wait up to 3s for graceful shutdown before escalating
  local i=0
  while (( i < 30 )); do
    local alive=0
    if [[ -n "${FRONTEND_PID}" ]] && kill -0 "${FRONTEND_PID}" 2>/dev/null; then
      alive=1
    fi
    if [[ -n "${BACKEND_PID}" ]] && kill -0 "${BACKEND_PID}" 2>/dev/null; then
      alive=1
    fi
    if [[ "${alive}" -eq 0 ]]; then
      break
    fi
    sleep 0.1
    ((i += 1))
  done

  force_kill_tree "${FRONTEND_PID}"
  force_kill_tree "${BACKEND_PID}"
  wait "${FRONTEND_PID}" "${BACKEND_PID}" 2>/dev/null || true
  echo "[clearpath] Stopped cleanly."
}

on_signal() {
  cleanup
  exit 0
}

trap on_signal INT TERM
trap cleanup EXIT

echo "[clearpath] Starting FastAPI + AWS Strands backend on http://127.0.0.1:${BACKEND_PORT}"
(
  cd "${BACKEND_DIR}"
  exec "${VENV_UVICORN}" main:app --host 127.0.0.1 --port "${BACKEND_PORT}" --reload
) &
BACKEND_PID=$!

echo "[clearpath] Starting Vite + WebGL2 Cockpit frontend on http://127.0.0.1:${FRONTEND_PORT} (proxy -> ${VITE_API_PROXY_TARGET})"
(
  cd "${FRONTEND_DIR}"
  if [[ -x "${VITE_BIN}" ]]; then
    exec "${VITE_BIN}" --host 127.0.0.1 --port "${FRONTEND_PORT}" --strictPort
  else
    exec npm run dev -- --host 127.0.0.1 --port "${FRONTEND_PORT}" --strictPort
  fi
) &
FRONTEND_PID=$!

# Probe backend capabilities & print clean startup summary once ready
CAPS_JSON=""
for _ in $(seq 1 40); do
  if ! kill -0 "${BACKEND_PID}" 2>/dev/null; then
    echo "[clearpath] ERROR: Backend exited during startup." >&2
    exit 1
  fi
  if CAPS_JSON="$("${VENV_PYTHON}" - "${BACKEND_PORT}" <<'PY' 2>/dev/null
import sys, urllib.request
port = sys.argv[1]
with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/capabilities", timeout=0.5) as resp:
    if resp.status == 200:
        print(resp.read().decode("utf-8"))
        sys.exit(0)
sys.exit(1)
PY
  )"; then
    break
  fi
  sleep 0.25
done

echo ""
echo "========================================================================="
echo " ClearPath AI — Real-Time Winter Fog Vision Cockpit & AWS Strands Copilot"
echo "-------------------------------------------------------------------------"
echo "  Frontend Cockpit : http://127.0.0.1:${FRONTEND_PORT}"
echo "  Backend API      : http://127.0.0.1:${BACKEND_PORT}  (Vite /api proxy active)"
if [[ -n "${CAPS_JSON}" ]]; then
  "${VENV_PYTHON}" - "${CAPS_JSON}" <<'PY'
import json, sys
c = json.loads(sys.argv[1])
provider = c.get("provider", "unknown")
model_id = c.get("model_id", "unknown")
sdk_ver = c.get("strands_sdk_version", "?")
region = c.get("aws_region", "ap-south-1")
cloud_services = []
if c.get("bedrock_enabled"):
    cloud_services.append("Bedrock")
if c.get("rekognition_enabled"):
    cloud_services.append("Rekognition")
if c.get("polly_enabled"):
    cloud_services.append("Polly")
if c.get("dynamodb_enabled"):
    cloud_services.append("DynamoDB")
cloud_str = ", ".join(cloud_services) if cloud_services else "None (Local AWS OSS Mode — Bedrock-Ready)"
print(f"  AWS Strands SDK  : v{sdk_ver}  |  Provider: {provider} ({model_id})")
print(f"  AWS Powertools   : {'active' if c.get('powertools_enabled') else 'off'}  |  Region: {region}")
print(f"  AWS Cloud Active : {cloud_str}")
PY
else
  echo "  AWS Capabilities : initializing (check http://127.0.0.1:${BACKEND_PORT}/api/capabilities)"
fi
echo "-------------------------------------------------------------------------"
echo "  Press Ctrl+C to stop both services cleanly."
echo "========================================================================="
echo ""

# Wait for either child process to exit
while kill -0 "${BACKEND_PID}" 2>/dev/null && kill -0 "${FRONTEND_PID}" 2>/dev/null; do
  sleep 0.5
done

wait "${BACKEND_PID}" "${FRONTEND_PID}" 2>/dev/null || true
