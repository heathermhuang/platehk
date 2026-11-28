"""Produce the flat and bounded representations of the public result export."""

from __future__ import annotations

import argparse
import copy
import json
from pathlib import Path
import shutil


RESULTS_MANIFEST_FILENAME = "results.chunks.json"
FLAT_RESULTS_FILENAME = "results.slim.json"
RESULTS_CHUNKS_DIRECTORY = "results.chunks"
RESULTS_SORTED_DIRECTORY = "results.sorted"
CHUNK_FILE_DIGITS = 4
RESULTS_SCHEMA_VERSION = 1
MAX_WORKER_ASSET_BYTES = 25 * 1024 * 1024
API_AGGREGATE_PLATES = Path("api/v1/all/plates.json")
EXPORT_FORMAT = "json-array-chunks"
RESULTS_CHUNK_ROWS = 12000
BOUNDED_RESULT_SORTS = ("amount_desc", "amount_asc", "plate_asc")


def result_export(dataset: str) -> dict[str, str]:
    return {
        "format": EXPORT_FORMAT,
        "manifest": f"/api/v1/{dataset}/{RESULTS_MANIFEST_FILENAME}",
    }


def _chunk(file: str, start: int, count: int) -> dict:
    return {"file": file, "count": count, "start": start, "end": start + count - 1}


def _manifest(dataset: str, total_rows: int, chunk_rows: int, chunks: list[dict]) -> dict:
    return {
        "schema_version": RESULTS_SCHEMA_VERSION,
        "format": EXPORT_FORMAT,
        "dataset": dataset,
        "total_rows": total_rows,
        "chunk_rows": chunk_rows,
        "chunks": chunks,
        "sort_indexes": {},
    }


def flat_result_manifest(dataset: str, total_rows: int) -> dict:
    chunks = [_chunk(FLAT_RESULTS_FILENAME, 0, total_rows)] if total_rows else []
    return _manifest(dataset, total_rows, total_rows, chunks)


def _write_json(path: Path, value) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def _result_amount(row: dict) -> int:
    value = row.get("amount_hkd")
    return -1 if value is None else int(value)


def _sort_result_rows(rows: list[dict], sort: str) -> list[dict]:
    ordered = list(rows)
    if sort == "amount_desc":
        ordered.sort(key=lambda row: str(row.get("single_line") or ""))
        ordered.sort(key=lambda row: str(row.get("auction_date") or ""), reverse=True)
        ordered.sort(key=_result_amount, reverse=True)
    elif sort == "amount_asc":
        ordered.sort(key=lambda row: str(row.get("single_line") or ""))
        ordered.sort(key=lambda row: str(row.get("auction_date") or ""))
        ordered.sort(key=_result_amount)
    elif sort == "plate_asc":
        ordered.sort(key=lambda row: str(row.get("auction_date") or ""), reverse=True)
        ordered.sort(key=lambda row: str(row.get("single_line") or ""))
    else:
        raise ValueError(f"Unsupported bounded result sort: {sort}")
    return ordered


def _write_result_chunks(dataset_dir: Path, rows: list[dict], rel_dir: str, chunk_rows: int) -> list[dict]:
    chunks_dir = dataset_dir / rel_dir
    if chunks_dir.exists():
        shutil.rmtree(chunks_dir)
    chunks_dir.mkdir(parents=True, exist_ok=True)
    chunks = []
    for idx in range(0, len(rows), chunk_rows):
        chunk = rows[idx:idx + chunk_rows]
        filename = f"{idx // chunk_rows:0{CHUNK_FILE_DIGITS}d}.json"
        rel_file = f"{rel_dir}/{filename}"
        _write_json(dataset_dir / rel_file, chunk)
        chunks.append(_chunk(rel_file, idx, len(chunk)))
    return chunks


def write_bounded_results(
    source: Path, dataset_dir: Path, dataset: str, *, chunk_rows: int = RESULTS_CHUNK_ROWS,
) -> None:
    if not source.exists():
        return
    rows = json.loads(source.read_text(encoding="utf-8"))
    chunks = _write_result_chunks(dataset_dir, rows, RESULTS_CHUNKS_DIRECTORY, chunk_rows)
    manifest = _manifest(dataset, len(rows), chunk_rows, chunks)
    sorted_root = dataset_dir / RESULTS_SORTED_DIRECTORY
    if sorted_root.exists():
        shutil.rmtree(sorted_root)
    for sort in BOUNDED_RESULT_SORTS:
        sorted_rows = _sort_result_rows(rows, sort)
        manifest["sort_indexes"][sort] = {
            "sort": sort,
            "chunks": _write_result_chunks(dataset_dir, sorted_rows, f"{RESULTS_SORTED_DIRECTORY}/{sort}", chunk_rows),
        }
    _write_json(dataset_dir / RESULTS_MANIFEST_FILENAME, manifest)


def oversized_asset(path: Path, max_asset_bytes: int = MAX_WORKER_ASSET_BYTES) -> bool:
    return path.exists() and path.stat().st_size > max_asset_bytes


def normalize_api_index_for_publish(root: Path, value, max_asset_bytes: int = MAX_WORKER_ASSET_BYTES):
    """Project the tracked index into the form served with the staged results."""
    normalized = copy.deepcopy(value)
    notes: list[str] = []
    datasets = normalized.get("datasets") if isinstance(normalized, dict) else None
    if not isinstance(datasets, dict):
        return normalized, notes

    omit_aggregate_plates = oversized_asset(root / API_AGGREGATE_PLATES, max_asset_bytes)
    for dataset, metadata in datasets.items():
        if not isinstance(metadata, dict):
            continue
        export = result_export(dataset)
        files = metadata.setdefault("files", {})
        if isinstance(files, dict):
            files.pop("results_slim", None)
            files["results_chunks_manifest"] = export["manifest"]
            if dataset == "all" and omit_aggregate_plates and files.pop("plates", None) is not None:
                notes.append("removed all.files.plates because api/v1/all/plates.json exceeds the Worker asset limit")
        metadata["results_export"] = export
    return normalized, notes


def render_worker_contract() -> str:
    fields = {
        "RESULTS_MANIFEST_FILENAME": RESULTS_MANIFEST_FILENAME,
        "FLAT_RESULTS_FILENAME": FLAT_RESULTS_FILENAME,
        "RESULTS_CHUNKS_DIRECTORY": RESULTS_CHUNKS_DIRECTORY,
        "RESULTS_SORTED_DIRECTORY": RESULTS_SORTED_DIRECTORY,
        "CHUNK_FILE_DIGITS": CHUNK_FILE_DIGITS,
        "RESULTS_SCHEMA_VERSION": RESULTS_SCHEMA_VERSION,
        "EXPORT_FORMAT": EXPORT_FORMAT,
    }
    lines = ["// Generated from scripts/public_result_exports.py."]
    lines.extend(f"export const {name} = {json.dumps(value)};" for name, value in fields.items())
    lines.append(f"export const BOUNDED_RESULT_SORTS = Object.freeze({json.dumps(BOUNDED_RESULT_SORTS)});")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Generate the Worker result export contract.")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    destination = Path(__file__).resolve().parents[1] / "cloudflare-worker/src/public-result-contract.mjs"
    rendered = render_worker_contract()
    if args.check:
        if not destination.is_file() or destination.read_text(encoding="utf-8") != rendered:
            parser.exit(1, "Result export contract changed; run python3 scripts/public_result_exports.py\n")
    else:
        destination.write_text(rendered, encoding="utf-8")
