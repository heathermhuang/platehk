#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/scripts/local_runtime_state.sh"
set_local_runtime_port "${1:-8080}"
lock_local_runtime

if [[ -f "${PID_FILE}" ]]; then
  PID="$(cat "${PID_FILE}")"
  if is_local_runtime_owner "$PID" && kill "$PID" >/dev/null 2>&1; then
    rm -f "${PID_FILE}"
    echo "Stopped PVRM on port ${PORT} (PID ${PID})."
    exit 0
  fi
fi

if local_port_has_listener; then
  echo "No verified PVRM launcher owns the listener on port ${PORT}." >&2
  exit 1
else
  echo "No running server found on port ${PORT}."
fi
