"""Identify dated traditional sales duplicated in the legacy dataset."""

from __future__ import annotations

import json
from pathlib import Path

from auction_datasets import dataset_directory
from auction_search import row_search_key


def _sale_key(row: dict) -> str:
    return json.dumps(
        [row_search_key(row), row.get("amount_hkd"), row.get("auction_date")],
        ensure_ascii=False,
        separators=(",", ":"),
    )


def is_legacy_overlap(row: dict, exact_keys: set[str]) -> bool:
    """Match a legacy row only when it records an actual auction date."""
    return bool(
        row.get("date_precision") == "day"
        and row.get("auction_date")
        and _sale_key(row) in exact_keys
    )


def load_legacy_overlaps(data: Path) -> tuple[set[str], list[dict]]:
    """Return the confirmed overlap keys and matching legacy rows in source order."""
    modern_keys: set[str] = set()
    for dataset in ("tvrm_physical", "tvrm_eauction"):
        rows = json.loads((dataset_directory(data, dataset) / "results.slim.json").read_text(encoding="utf-8"))
        modern_keys.update(_sale_key(row) for row in rows)

    legacy_rows = json.loads((dataset_directory(data, "tvrm_legacy") / "results.slim.json").read_text(encoding="utf-8"))
    overlaps = [row for row in legacy_rows if is_legacy_overlap(row, modern_keys)]
    return {_sale_key(row) for row in overlaps}, overlaps
