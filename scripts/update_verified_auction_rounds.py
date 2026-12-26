#!/usr/bin/env python3
"""Extend the verified archive during an official refresh using complete result PDFs."""
from __future__ import annotations

import hashlib
import json
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from _vendor.pdfplumber.utils.exceptions import MalformedPDFException, PdfminerException
from asset_copy import atomic_output_path
from auction_outcomes import identity
from check_auction_coverage import check_outcomes, missing_archive_issues, reconcile
from refresh_sources import pdf_inventory
from verified_auction_rounds import CONFIG, load_verified_rounds
from verify_auction_result_sources import extract_records, handout_metadata


ROOT = Path(__file__).resolve().parents[1]
SOURCE_KINDS = {"pvrm": "pvrm", "tvrm_physical": "physical", "tvrm_eauction": "eauction"}


def verified_round(issue, rows, inventory, verified_on):
    dataset = issue["dataset_key"]
    start_date = issue["auction_date"]
    source = inventory.get(issue["pdf_url"], {})
    paths = source.get("paths", [])
    if (issue.get("is_lny") or len(paths) != 1 or source.get("date") != start_date
            or source.get("consumers") != {SOURCE_KINDS[dataset]}):
        raise ValueError("Expected one official handout for this dataset and date")

    end_date = start_date
    if dataset == "tvrm_eauction":
        start_label, end_label = issue["auction_date_label"].split("至", 1)
        date_format = "%Y年%m月%d日"
        if datetime.strptime(start_label, date_format).date().isoformat() != start_date:
            raise ValueError("Indexed online auction range does not start on the issue date")
        end_date = datetime.strptime(end_label, date_format).date().isoformat()

    path = paths[0]
    source_hash = hashlib.sha256(path.read_bytes()).hexdigest()
    source_pages, proceeds = handout_metadata(path, start_date, end_date)
    records = extract_records(path, dataset)
    reconcile(issue, rows, [record[:3] for record in records], proceeds)
    if hashlib.sha256(path.read_bytes()).hexdigest() != source_hash:
        raise ValueError("Official handout changed during verification")

    displays = {identity(row)[1]: row.get("single_line") for row in rows}
    return {
        "id": f"{dataset}-{start_date}",
        "dataset": dataset,
        "start_date": start_date,
        "end_date": end_date,
        "verified_on": verified_on,
        "source_url": issue["pdf_url"],
        "source_sha256": source_hash,
        "source_pages": source_pages,
        "official_proceeds_hkd": proceeds,
        "rows": [
            {"mark": displays[mark] or mark, "amount_hkd": amount, "status": status,
             "page": page, "special_mark": special}
            for mark, amount, status, page, special in records
        ],
    }


def update(root: Path = ROOT, *, verified_on: str | None = None) -> list[str]:
    config = root / CONFIG.relative_to(ROOT)
    all_data = root / "data/all"
    issues = json.loads((all_data / "issues.manifest.json").read_text())["issues"]
    missing = missing_archive_issues(issues, load_verified_rounds(config))
    if not missing:
        errors = check_outcomes(root)
        if errors:
            raise ValueError("; ".join(errors))
        return []

    inventory = pdf_inventory(root)
    verified_on = verified_on or datetime.now(ZoneInfo("Asia/Hong_Kong")).date().isoformat()
    additions = []
    for issue in missing:
        try:
            rows = json.loads((all_data / issue["file"]).read_text())
            additions.append(verified_round(issue, rows, inventory, verified_on))
        except (KeyError, OSError, ValueError, MalformedPDFException, PdfminerException) as error:
            raise ValueError(f"{issue['auction_key']}: {error}") from error

    payload = json.loads(config.read_text(encoding="utf-8"))
    payload["rounds"].extend(additions)
    with atomic_output_path(config) as pending:
        pending.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        errors = check_outcomes(root, config_path=pending)
        if errors:
            raise ValueError("; ".join(errors))
    return [r["id"] for r in additions]


if __name__ == "__main__":
    try:
        added = update()
    except (KeyError, OSError, ValueError) as error:
        raise SystemExit(f"SOURCE_PARSE_UNVERIFIED: auction archive verification: {error}") from error
    if added:
        print("Verified new auction rounds:", ", ".join(added))
    else:
        print("All indexed rounds in archive coverage already have verified handouts.")
