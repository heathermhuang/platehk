"""Read-only daily check of public search, comparison and the last market publication."""
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys
from urllib.request import Request, urlopen

from market_snapshot_policy import DEFAULT_FRESH_HOURS, market_timestamp


def fetch(path):
    request = Request("https://plate.hk" + path, headers={
        "User-Agent": "PlateHK-Reader/1.0", "Accept": "application/json",
    })
    with urlopen(request, timeout=15) as response:
        return json.load(response)


def check_market_run(runs, now):
    # The daily market workflow forces a complete crawl, deployment and live
    # exact-match readback. An unrelated green auction update cannot stand in.
    if not runs or runs[0].get("conclusion") != "success":
        raise ValueError("Latest completed market refresh did not succeed")
    age = now - market_timestamp(runs[0]["createdAt"])
    if not timedelta(0) <= age < timedelta(hours=min(36, DEFAULT_FRESH_HOURS)):
        raise ValueError("Market refresh overdue")


def check_public(read=fetch):
    index = read("/api/v1/index.json")["datasets"]["all"]
    if not index["total_rows"] or not index["issue_count"]:
        raise ValueError("Empty auction index")
    for mark, day, status, price in (
        ("HK8788", "2025-10-25", "sold", 53000),
        ("WM38", "2026-12-05", "unsold", None),
    ):
        result = read(f"/api/search?dataset=all&mode=exact&q={mark}")
        if not any("".join(row["single_line"].split()) == mark and row["auction_date"] == day
                   and row["result_status"] == status and row["amount_hkd"] == price
                   for row in result["rows"]):
            raise ValueError(f"Incorrect historical result for {mark}")
    comparison = read("/api/comparables?q=HK8788")
    if comparison["query"] != "HK8788" or not comparison["rows"]:
        raise ValueError("Comparable sales lookup failed")


if __name__ == "__main__":
    check_market_run(json.loads(Path(sys.argv[1]).read_text()), datetime.now(timezone.utc))
    check_public()
    print("Verified market publication age, public index, sold and unsold searches and comparable sales.")
