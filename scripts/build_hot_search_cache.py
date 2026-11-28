#!/usr/bin/env python3
from __future__ import annotations

import json
import shutil
from pathlib import Path

from auction_search import (
    CURATED_SEARCH_QUERIES,
    amount_desc_search_order,
    row_search_key,
    search_plate_key,
)


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
OUT_DIR = DATA / "hot_search" / "all_amount_desc"
OUT_MANIFEST = DATA / "hot_search" / "manifest.json"
POPULAR_MANIFEST = DATA / "popular_plates_manifest.json"
ALL_RESULTS = DATA / "all" / "results.slim.json"

MAX_QUERIES = 240
MAX_ROWS = 200


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def candidate_queries() -> list[str]:
    popular = load_json(POPULAR_MANIFEST)
    out: list[str] = []
    seen: set[str] = set()

    def add(q: str) -> None:
        norm = search_plate_key(q)
        if len(norm) < 1 or norm in seen:
            return
        seen.add(norm)
        out.append(norm)

    for q in CURATED_SEARCH_QUERIES:
        add(q)
    for item in popular[:MAX_QUERIES]:
        display = str(item.get("plate_display") or item.get("plate_norm") or "")
        norm = search_plate_key(display)
        add(norm)
        for width in (2, 3, 4):
            if len(norm) >= width:
                add(norm[:width])
    return out


def trim_bucket(rows: list[dict]) -> None:
    rows.sort(key=amount_desc_search_order)
    del rows[MAX_ROWS:]


def build() -> int:
    queries = candidate_queries()
    query_set = set(queries)
    query_lengths = sorted({len(q) for q in queries})
    totals = {q: 0 for q in queries}
    top_rows = {q: [] for q in queries}

    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    for row in load_json(ALL_RESULTS):
        plate = row_search_key(row)
        if not plate:
            continue
        matched_queries: set[str] = set()
        for size in query_lengths:
            if size > len(plate):
                continue
            for start in range(0, len(plate) - size + 1):
                token = plate[start : start + size]
                if token in query_set:
                    matched_queries.add(token)
        for query in matched_queries:
            totals[query] += 1
            bucket = top_rows[query]
            bucket.append(row)
            if len(bucket) > MAX_ROWS * 2:
                trim_bucket(bucket)

    manifest: list[dict] = []
    for query in queries:
        rows = top_rows[query]
        if not totals[query]:
            continue
        trim_bucket(rows)
        payload = {
            "dataset": "all",
            "q": query,
            "issue": None,
            "sort": "amount_desc",
            "page": 1,
            "page_size": MAX_ROWS,
            "total": totals[query],
            "rows": rows,
            "cached_rows": len(rows),
        }
        (OUT_DIR / f"{query}.json").write_text(
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        manifest.append({"q": query, "total": totals[query], "cached_rows": len(rows)})

    OUT_MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    OUT_MANIFEST.write_text(
        json.dumps(
            {
                "dataset": "all",
                "sort": "amount_desc",
                "query_count": len(manifest),
                "queries": manifest,
            },
            ensure_ascii=False,
            separators=(",", ":"),
        ),
        encoding="utf-8",
    )
    print(f"Built {len(manifest)} hot search cache files into {OUT_DIR}")
    return 0


if __name__ == "__main__":
    raise SystemExit(build())
