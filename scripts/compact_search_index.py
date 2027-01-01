"""Write the staged compact index and define its cross-runtime wire format."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import shutil

try:
    from auction_datasets import CHILD_DATASETS, compose_auction_key
except ModuleNotFoundError as error:
    if error.name != "auction_datasets":
        raise
    from scripts.auction_datasets import CHILD_DATASETS, compose_auction_key


SCHEMA_VERSION = 1
MAX_BROWSE_SHARDS = 64
MAX_BROWSE_SHARD_ROWS = 12000
BROWSE_DIRECTORY = "browse"
BROWSE_NUMBER_DIGITS = 4
CHAR_DIRECTORY = "char1"
BIGRAM_DIRECTORY = "bigram"

COMPACT_VALUE_FIELDS = ("single_line", "double_line", "amount_hkd")
COMPACT_ROW_FIELDS = ("metadata", *COMPACT_VALUE_FIELDS, "result_state")
ROW_METADATA_FIELDS = (
    "dataset_key", "auction_key", "auction_date", "auction_date_label", "date_precision",
    "year_range", "is_lny", "pdf_url", "source_url", "source_format", "source_type", "source_sheet",
)
RESULT_STATE_FIELDS = ("result_status", "result_text", "special_mark")

COMPACT_ROW = {field: offset for offset, field in enumerate(COMPACT_ROW_FIELDS)}
ROW_METADATA = {field: offset for offset, field in enumerate(ROW_METADATA_FIELDS)}
RESULT_STATE = {field: offset for offset, field in enumerate(RESULT_STATE_FIELDS)}


def _write_json(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def _search_plate(row: dict) -> str:
    value = row.get("single_line") or row.get("double_line") or ""
    if isinstance(value, list):
        value = "".join(str(part or "") for part in value)
    return re.sub(r"[^A-Z0-9]+", "", str(value).upper())


def build_complete_search_index(rows: list[dict], dataset_dir: Path) -> None:
    """Build compact, complete candidate shards for dynamic search.

    Search previously had to read every results chunk when a query missed the
    small curated indexes. Each shard below stores compact row arrays plus a
    shared metadata table, keeping arbitrary searches exact without copying the
    98 MB unified dataset into a Worker request.
    """
    row_metadata: list[list] = []
    row_metadata_ids: dict[str, int] = {}
    result_states: list[list] = []
    result_state_ids: dict[str, int] = {}
    char_rows: dict[str, list[list]] = {}
    prefix_rows: dict[str, list[list]] = {}
    bigram_rows: dict[str, list[list]] = {}
    browse_rows: list[list] = []

    for row in rows:
        plate = _search_plate(row)
        if not plate:
            continue

        metadata = [row.get(field) for field in ROW_METADATA_FIELDS]
        metadata_key = json.dumps(metadata, ensure_ascii=False, separators=(",", ":"))
        metadata_id = row_metadata_ids.get(metadata_key)
        if metadata_id is None:
            metadata_id = len(row_metadata)
            row_metadata_ids[metadata_key] = metadata_id
            row_metadata.append(metadata)

        result_state = [row.get(field) for field in RESULT_STATE_FIELDS]
        result_state_key = json.dumps(result_state, ensure_ascii=False, separators=(",", ":"))
        result_state_id = result_state_ids.get(result_state_key)
        if result_state_id is None:
            result_state_id = len(result_states)
            result_state_ids[result_state_key] = result_state_id
            result_states.append(result_state)

        compact_row = [metadata_id, *(row.get(field) for field in COMPACT_VALUE_FIELDS), result_state_id]
        browse_rows.append(compact_row)
        for token in set(plate):
            char_rows.setdefault(token, []).append(compact_row)
        prefix_rows.setdefault(plate[0], []).append(compact_row)
        for token in {plate[idx:idx + 2] for idx in range(len(plate) - 1)}:
            bigram_rows.setdefault(token, []).append(compact_row)

    browse_capacity = MAX_BROWSE_SHARDS * MAX_BROWSE_SHARD_ROWS
    if len(browse_rows) > browse_capacity:
        raise ValueError(f"Complete search browse index has {len(browse_rows)} rows, above capacity {browse_capacity}")

    search_dir = dataset_dir / "search-index"
    if search_dir.exists():
        shutil.rmtree(search_dir)
    char_dir = search_dir / CHAR_DIRECTORY
    prefix_dir = search_dir / "prefix1"
    bigram_dir = search_dir / BIGRAM_DIRECTORY
    char_dir.mkdir(parents=True, exist_ok=True)
    prefix_dir.mkdir(parents=True, exist_ok=True)
    bigram_dir.mkdir(parents=True, exist_ok=True)

    # A date-ordered, disjoint scan supports budget-only discovery without
    # loading the complete decoded dataset into one Worker request.
    browse_rows.sort(key=lambda row: str(row[COMPACT_ROW["single_line"]] or ""))
    browse_rows.sort(
        key=lambda row: str(row_metadata[row[COMPACT_ROW["metadata"]]][ROW_METADATA["auction_date"]] or ""),
        reverse=True,
    )
    browse_chunks = []
    for offset in range(0, len(browse_rows), MAX_BROWSE_SHARD_ROWS):
        filename = f"{BROWSE_DIRECTORY}/{offset // MAX_BROWSE_SHARD_ROWS:0{BROWSE_NUMBER_DIGITS}d}.json"
        _write_json(search_dir / filename, {"rows": browse_rows[offset:offset + MAX_BROWSE_SHARD_ROWS]})
        browse_chunks.append(filename)
    _write_json(search_dir / "meta.json", {
        "schema_version": SCHEMA_VERSION,
        "row_metadata": row_metadata,
        "result_states": result_states,
        "browse_chunks": browse_chunks,
        "char_counts": {token: len(bucket) for token, bucket in sorted(char_rows.items())},
        "prefix_counts": {token: len(bucket) for token, bucket in sorted(prefix_rows.items())},
        "bigram_counts": {token: len(bucket) for token, bucket in sorted(bigram_rows.items())},
    })
    for token, bucket in sorted(char_rows.items()):
        _write_json(char_dir / f"{token}.json", {"rows": bucket})
    for token, bucket in sorted(prefix_rows.items()):
        _write_json(prefix_dir / f"{token}.json", {"rows": bucket})
    for token, bucket in sorted(bigram_rows.items()):
        _write_json(bigram_dir / f"{token}.json", {"rows": bucket})


def load_complete_search_index_rows(tracked_api: Path) -> list[dict]:
    """Load every child dataset row before unified-view overlap filtering."""
    rows: list[dict] = []
    for dataset in CHILD_DATASETS:
        source = tracked_api / dataset / "results.slim.json"
        if not source.exists():
            continue
        auctions_source = tracked_api / dataset / "auctions.json"
        auctions = json.loads(auctions_source.read_text()) if auctions_source.exists() else []
        auctions_by_date = {
            str(auction.get("auction_date") or ""): auction
            for auction in auctions
            if isinstance(auction, dict)
        }
        for source_row in json.loads(source.read_text()):
            row = dict(source_row)
            auction_date = str(row.get("auction_date") or "")
            auction = auctions_by_date.get(auction_date, {})
            row["dataset_key"] = dataset
            row["auction_key"] = compose_auction_key(dataset, auction_date)
            for key in ("auction_date_label", "date_precision", "year_range"):
                if row.get(key) is None and auction.get(key) is not None:
                    row[key] = auction[key]
            row["is_lny"] = bool(row.get("is_lny") if row.get("is_lny") is not None else auction.get("is_lny"))
            for key in ("pdf_url", "source_url", "source_format", "source_type", "source_sheet"):
                if not row.get(key) and auction.get(key):
                    row[key] = auction[key]
            rows.append(row)
    return rows


def render_worker_contract() -> str:
    path_pattern = rf"^{BROWSE_DIRECTORY}/[0-9]{{{BROWSE_NUMBER_DIGITS}}}\.json$"
    literals = {
        "SCHEMA_VERSION": SCHEMA_VERSION,
        "MAX_BROWSE_SHARDS": MAX_BROWSE_SHARDS,
        "MAX_BROWSE_SHARD_ROWS": MAX_BROWSE_SHARD_ROWS,
        "BROWSE_PATH_PATTERN": path_pattern,
        "CHAR_DIRECTORY": CHAR_DIRECTORY,
        "BIGRAM_DIRECTORY": BIGRAM_DIRECTORY,
        "MIN_COMPACT_ROW_FIELDS": len(COMPACT_ROW_FIELDS),
    }
    fields = {"COMPACT_ROW": COMPACT_ROW, "ROW_METADATA": ROW_METADATA, "RESULT_STATE": RESULT_STATE}
    lines = ["// Generated from scripts/compact_search_index.py."]
    lines.extend(f"export const {name} = {json.dumps(value)};" for name, value in literals.items())
    lines.extend(f"export const {name} = Object.freeze({json.dumps(value)});" for name, value in fields.items())
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Generate the Worker compact search index contract.")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    destination = Path(__file__).resolve().parents[1] / "cloudflare-worker/src/compact-search-contract.mjs"
    rendered = render_worker_contract()
    if args.check:
        if not destination.is_file() or destination.read_text(encoding="utf-8") != rendered:
            parser.exit(1, "Compact index contract changed; run python3 scripts/compact_search_index.py\n")
    else:
        destination.write_text(rendered, encoding="utf-8")
