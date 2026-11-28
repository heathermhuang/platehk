#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/scripts/local_runtime_state.sh"
set_local_runtime_port "${1:-8080}"
lock_local_runtime

if local_port_has_listener; then
  echo "Port ${PORT} is already in use. Stop it first or choose another port." >&2
  exit 1
fi

cd "${ROOT_DIR}"

RUNTIME="${PVRM_LOCAL_RUNTIME:-node}"
WRANGLER_LOG_DIR="${HOME:-}/.wrangler/logs"

python3 scripts/build_cloudflare_public.py --ensure >/dev/null

start_runtime() {
  local -a runtime_args
  if [[ "$1" == "node" ]]; then
    runtime_args=(node scripts/local_worker_dev.mjs --host 127.0.0.1 --port "${PORT}")
  else
    runtime_args=(npx wrangler dev
      --config wrangler.jsonc
      --local
      --ip 127.0.0.1
      --port "${PORT}"
      --local-protocol http
      --log-level error
      --show-interactive-dev-session=false)
  fi
  nohup python3 scripts/build_cloudflare_public.py --reuse -- "${runtime_args[@]}" \
    >>"${LOG_FILE}" 2>&1 9>&- &
  PID=$!
  echo "${PID}" > "${PID_FILE}"
}

wait_for_startup() {
  local deadline=$((SECONDS + 15))
  while (( SECONDS < deadline )) && kill -0 "${PID}" 2>/dev/null; do
    if curl --fail --silent --max-time 1 "http://127.0.0.1:${PORT}/" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.25
  done
  return 1
}

stop_starting_runtime() {
  [[ -n "${PID}" ]] || return 0
  kill -TERM "${PID}" 2>/dev/null || true
  wait "${PID}" 2>/dev/null || true
  if [[ -f "${PID_FILE}" ]] && [[ "$(<"${PID_FILE}")" == "${PID}" ]]; then
    rm -f "${PID_FILE}"
  fi
  PID=""
}

startup_failed() {
  echo "Server did not become healthy. Log: ${LOG_FILE}" >&2
  exit 1
}

if [[ "${RUNTIME}" == "wrangler" ]] && ! mkdir -p "${WRANGLER_LOG_DIR}" >/dev/null 2>&1; then
  echo "Wrangler log directory is not writable: ${WRANGLER_LOG_DIR}" >&2
  exit 1
fi

if [[ "${RUNTIME}" == "auto" ]] && ! mkdir -p "${WRANGLER_LOG_DIR}" >/dev/null 2>&1; then
  RUNTIME="node"
fi

: > "${LOG_FILE}"
PID=""
trap stop_starting_runtime EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

start_runtime "${RUNTIME}"
if ! wait_for_startup; then
  [[ "${RUNTIME}" == "auto" ]] || startup_failed
  stop_starting_runtime
  echo "Wrangler did not become healthy on port ${PORT}. Falling back to the local Worker shim." >>"${LOG_FILE}"
  start_runtime node
  wait_for_startup || startup_failed
fi

trap - EXIT INT TERM
echo "PVRM started: http://127.0.0.1:${PORT}"
echo "PID: ${PID}  Log: ${LOG_FILE}"
