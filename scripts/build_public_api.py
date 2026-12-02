#!/usr/bin/env python3
from __future__ import annotations

import json
from pathlib import Path

try:
    from asset_copy import copy_file_bytes
    from auction_datasets import DATASET_KEYS, dataset_directory
    from public_result_exports import RESULTS_MANIFEST_FILENAME, flat_result_manifest, result_export
except ModuleNotFoundError as error:
    if error.name not in {"asset_copy", "auction_datasets", "public_result_exports"}:
        raise
    from scripts.asset_copy import copy_file_bytes
    from scripts.auction_datasets import DATASET_KEYS, dataset_directory
    from scripts.public_result_exports import RESULTS_MANIFEST_FILENAME, flat_result_manifest, result_export


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
API = ROOT / "api" / "v1"


def _read_json(p: Path):
    return json.loads(p.read_text(encoding="utf-8"))


def _write_json(p: Path, obj) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def prefer_archived_pdf(item: dict) -> None:
    archive = item.get("archived_pdf_url")
    original = item.get("pdf_url")
    if archive and original != archive:
        if original:
            item.setdefault("source_url", original)
        item["pdf_url"] = archive


def build() -> int:
    all_manifest = _read_json(dataset_directory(DATA, "all") / "issues.manifest.json")
    dataset_generated_at = str(all_manifest.get("generated_at") or "").strip()
    index = {
        "version": "v1",
        "generated_at": dataset_generated_at or None,
        "datasets": {},
        "notes": [
            "All data comes from Transport Department published PDFs and official workbook exports. If any discrepancy is found, the official published results shall prevail.",
            "This API is a static Open Data API. Download complete datasets through each dataset's results_chunks_manifest; every listed chunk is a JSON array.",
            "For full-text search, use the issue shards and build your own index, or use an external query service.",
            "Every record has result_status: sold, assigned_special_fee, unsold, or unknown. Positive amounts do not establish sales; unsold amounts are null. Comparables include confirmed sales only.",
        ],
    }

    # Build a stable API tree that mirrors the existing data files.
    for key in DATASET_KEYS:
        base = dataset_directory(DATA, key)
        out = API / key
        out.mkdir(parents=True, exist_ok=True)

        manifest = _read_json(base / "issues.manifest.json")
        auctions = _read_json(base / "auctions.json")
        manifest_issues = manifest.get("issues") or []
        latest_issue = manifest_issues[0] if manifest_issues else {}
        issue_key_field = "auction_key" if key == "all" else "auction_date"
        expected_root_files = {
            "issues.manifest.json",
            "auctions.json",
            RESULTS_MANIFEST_FILENAME,
            "results.slim.json",
            "preset.amount_desc.top1000.json",
        }

        # Copy core files
        for item in [*manifest_issues, *auctions]:
            prefer_archived_pdf(item)
        _write_json(out / "issues.manifest.json", manifest)
        _write_json(out / "auctions.json", auctions)
        copy_file_bytes(base / "results.slim.json", out / "results.slim.json")
        copy_file_bytes(base / "preset.amount_desc.top1000.json", out / "preset.amount_desc.top1000.json")
        total_rows = int(manifest.get("total_rows") or 0)
        _write_json(out / RESULTS_MANIFEST_FILENAME, flat_result_manifest(key, total_rows))
        if (base / "plates.json").exists():
            copy_file_bytes(base / "plates.json", out / "plates.json")
            expected_root_files.add("plates.json")
        elif (out / "plates.json").exists():
            (out / "plates.json").unlink()
        for stale in out.glob("*.json"):
            if stale.name not in expected_root_files:
                stale.unlink()

        # Copy only manifest-listed per-issue shards. This avoids carrying
        # Finder/iCloud duplicate files such as " 2.json" into the public API.
        expected_issue_files = set()
        issues_out = out / "issues"
        issues_out.mkdir(parents=True, exist_ok=True)
        for item in manifest.get("issues", []):
            f = item.get("file")
            if not f:
                continue
            src = base / f
            dst = out / f
            if src.exists():
                expected_issue_files.add(dst.name)
                copy_file_bytes(src, dst)
        for stale in issues_out.glob("*.json"):
            if stale.name not in expected_issue_files:
                stale.unlink()

        export = result_export(key)
        index["datasets"][key] = {
            "base": f"/api/v1/{key}",
            "issue_count": int(manifest.get("issue_count") or 0),
            "total_rows": int(manifest.get("total_rows") or 0),
            "latest_issue": latest_issue.get("auction_date"),
            "latest_issue_key": latest_issue.get(issue_key_field) or latest_issue.get("auction_date"),
            "issue_key_field": issue_key_field,
            "results_export": export,
            "files": {
                "issues_manifest": f"/api/v1/{key}/issues.manifest.json",
                "auctions": f"/api/v1/{key}/auctions.json",
                "results_chunks_manifest": export["manifest"],
                "preset_amount_desc_top1000": f"/api/v1/{key}/preset.amount_desc.top1000.json",
                "issue_shard_template": (
                    f"/api/v1/{key}/issues/{{auction_key}}.json"
                    if key == "all"
                    else f"/api/v1/{key}/issues/{{auction_date}}.json"
                ),
                **({"plates": f"/api/v1/{key}/plates.json"} if (base / "plates.json").exists() else {}),
            },
            "pdfs_listed": len(auctions),
        }

    # Downloaded releases and static mirrors need readable JSON at the two
    # original paths. Keep aliases out of manifests and result exports.
    for old, new in (
        ("tvrm_physical/issues/2026-01-08.json", "tvrm_eauction/issues/2026-01-08.json"),
        ("all/issues/tvrm_physical--2026-01-08.json", "all/issues/tvrm_eauction--2026-01-08.json"),
    ):
        if (API / new).exists():
            if (API / old).exists():
                raise ValueError(f"Conflicting January issue classifications at {old} and {new}")
            copy_file_bytes(API / new, API / old)
            copy_file_bytes(DATA / new, DATA / old)

    _write_json(API / "index.json", index)
    return 0


if __name__ == "__main__":
    raise SystemExit(build())
