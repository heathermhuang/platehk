#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

PYTHON_BIN="${PYTHON_BIN:-python3}"
export PYTHONPYCACHEPREFIX="${PYTHONPYCACHEPREFIX:-${TMPDIR:-/tmp}/pvrm-pycache}"

case "$#:${1:-}" in
  0:) FAST=0 ;;
  1:--fast) FAST=1 ;;
  *)
    echo "Usage: $0 [--fast]" >&2
    exit 1
    ;;
esac

shopt -s nullglob
"${PYTHON_BIN}" -m py_compile scripts/*.py
for source in scripts/*.sh; do
  bash -n "$source"
done

if [[ "$FAST" -eq 1 ]]; then
  "${PYTHON_BIN}" scripts/check_duplicate_generated_artifacts.py
  echo "Checks completed."
  exit 0
fi

for source in refresh-worker/src/*.mjs cloudflare-worker/src/*.mjs scripts/*.mjs \
              assets/*.js assets/*.mjs lib/*.mjs services/whatsapp-introductions/src/*.mjs; do
  node --check "$source"
done

"${PYTHON_BIN}" scripts/market_snapshot_policy.py --check
"${PYTHON_BIN}" scripts/scan_repo_secrets.py
"${PYTHON_BIN}" scripts/check_duplicate_generated_artifacts.py
"${PYTHON_BIN}" scripts/browser_assets.py --check
"${PYTHON_BIN}" scripts/compact_search_index.py --check
"${PYTHON_BIN}" scripts/public_result_exports.py --check
"${PYTHON_BIN}" scripts/build_cloudflare_public.py >/dev/null
npm run test:node

if [[ "${CHECK_SITE_SKIP_TESTS:-0}" != "1" ]]; then
  "${PYTHON_BIN}" -m unittest discover -s tests
fi

echo "Checks completed."
