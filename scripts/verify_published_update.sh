#!/usr/bin/env bash
# Verify the public output surfaces before acknowledging a publication.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
if [[ $# -ne 1 || ! $1 =~ ^[1-9][0-9]*$ ]]; then
  echo "Usage: $0 ATTEMPTS" >&2
  exit 2
fi

base_url=https://plate.hk
for ((attempt = 1; attempt <= $1; attempt++)); do
  if python scripts/check_production_freshness.py --base-url "$base_url" --fail-on-drift \
    && python scripts/check_market_production.py --base-url "$base_url" --allow-expired \
    && python scripts/check_auction_archive_production.py --base-url "$base_url"; then
    exit 0
  fi
  if ((attempt < $1)); then
    echo "Production verification failed on attempt ${attempt}/$1. Retrying in 20 seconds."
    sleep 20
  fi
done
exit 1
