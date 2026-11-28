#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

for arg in "$@"; do
  case "$arg" in
    *)
      echo "Usage: $0" >&2
      exit 1
      ;;
  esac
done

cd "$ROOT_DIR"

python3 scripts/build_dataset.py
python3 scripts/sync_lny_urls_to_tvrm_physical.py
python3 scripts/build_tvrm_dataset.py
bash scripts/build_site_outputs.sh local

echo "Build completed."
