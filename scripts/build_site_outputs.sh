#!/usr/bin/env bash
# Rebuild the generated outputs from the current source datasets.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
case "$#:${1:-}" in
  1:local|1:official|1:events) ;;
  *) echo "Usage: $0 local|official|events" >&2; exit 2 ;;
esac

python3 scripts/build_events.py
if [[ "$1" == local ]]; then
  python3 scripts/build_decision_pages.py
fi
if [[ "$1" != events ]]; then
  python3 scripts/build_all_dataset.py
  if [[ "$1" == official ]]; then
    python3 scripts/update_verified_auction_rounds.py
  fi
  python3 scripts/build_all_search_index.py
  python3 scripts/build_hot_search_cache.py
fi
python3 scripts/build_popular_plate_pages.py
python3 scripts/build_public_api.py
python3 scripts/build_audit_report.py
python3 scripts/browser_assets.py
python3 scripts/verify_data_integrity.py
