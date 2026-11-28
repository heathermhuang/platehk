#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

export PYTHONPYCACHEPREFIX="${PYTHONPYCACHEPREFIX:-/tmp/pvrm-pyc}"

FAST=0
for arg in "$@"; do
  case "$arg" in
    --fast) FAST=1 ;;
    *)
      echo "Usage: $0 [--fast]" >&2
      exit 1
      ;;
  esac
done

echo "[1/3] Running checks"
if [[ "$FAST" -eq 1 ]]; then
  ./scripts/check_site.sh --fast
else
  ./scripts/check_site.sh
fi

echo "[2/3] Building smoke package"
SMOKE_PATH="$(./scripts/package_release.sh --smoke)"
echo "Smoke package: $SMOKE_PATH"

echo "[3/3] Release checklist"
cat <<'EOF'
- If data changed, run ./scripts/build_site.sh first.
- Deploy with `npm run cf:deploy` so Worker code and static assets ship together.
- Hard refresh once after deploy to activate the new service worker cache.
- Verify issue links, all-datasets search, and audit filters on the live site.
EOF
