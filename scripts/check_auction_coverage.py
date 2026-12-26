"""Read-only checks for schedule drift, incomplete outcomes and archive lag."""
from __future__ import annotations

import hashlib
import json
import re
import warnings
from collections import Counter
from datetime import date, datetime
from pathlib import Path

from auction_datasets import dataset_directory
from auction_outcomes import identity, status
from verified_auction_rounds import CONFIG, load_verified_rounds

ROOT = Path(__file__).resolve().parents[1]


def calendar_windows(events, now):
    return Counter((e["start_at"], e["end_at"]) for e in events
                   if e["type"] == "tvrm_eauction" and datetime.fromisoformat(e["end_at"]) >= now)


def check_calendar(expected, published, now):
    windows = calendar_windows(expected, now)
    actual = calendar_windows(published, now)
    if not windows or windows != actual or any(n != 1 for n in actual.values()):
        raise ValueError(f"Online windows differ or missing: official={windows}, published={actual}")


def reconcile(issue, rows, listed, proceeds):
    expected = Counter((mark, amount, status({"result_status": outcome}))
                       for mark, amount, outcome in listed)
    actual = Counter((*identity(row)[1:], status(row)) for row in rows)
    if (not expected or actual != expected or issue["count"] != len(rows)
            or len({mark for mark, _, _ in expected}) != len(rows)):
        raise ValueError(f"{issue['auction_key']}: listed marks or outcomes differ "
                         f"(listed {expected.total()}, indexed {len(rows)})")
    if (proceeds is None or issue["total_sale_proceeds_hkd"] != proceeds
            or sum(row["amount_hkd"] or 0 for row in rows) != proceeds):
        raise ValueError(f"{issue['auction_key']}: proceeds differ from handout")


def missing_archive_issues(issues, rounds):
    starts = {}
    verified = set()
    for round_data in rounds:
        dataset, day = round_data["dataset"], round_data["start_date"]
        starts[dataset] = min(starts.get(dataset, day), day)
        verified.add((dataset, day))
    return [
        issue for issue in issues
        if issue["dataset_key"] in starts
        and issue["auction_date"] >= starts[issue["dataset_key"]]
        and (issue["dataset_key"], issue["auction_date"]) not in verified
    ]


def archive_gaps(issues, rounds):
    gaps = []
    unverified = missing_archive_issues(issues, rounds)
    for dataset in sorted({r["dataset"] for r in rounds}):
        complete = {r["start_date"] for r in rounds if r["dataset"] == dataset}
        indexed = {i["auction_date"] for i in issues if i["dataset_key"] == dataset}
        if complete - indexed:
            raise ValueError(f"{dataset}: verified rounds absent from index {sorted(complete - indexed)}")
        missing = sorted({i["auction_date"] for i in unverified if i["dataset_key"] == dataset})
        if missing:
            lag = (date.fromisoformat(max(indexed)) - date.fromisoformat(max(complete))).days
            gaps.append(f"{dataset}: indexed {max(indexed)}, verified {max(complete)}, "
                        f"lag {lag} days, missing {missing}")
    return gaps


def check_outcomes(root=ROOT, *, config_path=None):
    from refresh_sources import pdf_inventory
    from tvrm_pdf_content import extract_total_sale_proceeds
    from verify_auction_result_sources import extract_records

    data = root / "data"
    issues = json.loads((data / "all/issues.manifest.json").read_text())["issues"]
    rounds = load_verified_rounds(config_path or root / CONFIG.relative_to(ROOT))
    gaps = archive_gaps(issues, rounds)
    verified = {(r["dataset"], r["start_date"]): r for r in rounds}
    inventory = pdf_inventory(root)
    for issue in issues:
        dataset, day = issue["dataset_key"], issue["auction_date"]
        key = dataset, day
        if key in verified:
            r = verified[key]
            listed = [(re.sub(r"\s+", "", row["mark"]), row["amount_hkd"], row["status"])
                      for row in r["rows"]]
            proceeds = r["official_proceeds_hkd"]
            # Retired URLs may only survive in the dated PDF archive.
            files = inventory.get(r["source_url"], {}).get("paths") or (
                dataset_directory(data, dataset) / "pdfs").glob(day + "_*.pdf")
            if not any(hashlib.sha256(p.read_bytes()).hexdigest() == r["source_sha256"] for p in files):
                raise ValueError(f"{r['id']}: verified PDF missing or changed")
        elif any(ds == dataset and start <= day for ds, start in verified):
            # New rounds need independent evidence even before editorial verification.
            files = inventory.get(issue["pdf_url"], {}).get("paths", [])
            if len(files) != 1 or issue.get("is_lny"):
                raise ValueError(f"{issue['auction_key']}: review missing or mixed handout")
            listed = [record[:3] for record in extract_records(files[0], dataset)]
            proceeds = extract_total_sale_proceeds(files[0])
        else:
            continue
        for path in (data / "all" / issue["file"],
                     dataset_directory(data, dataset) / "issues" / f"{day}.json"):
            reconcile(issue, json.loads(path.read_text()), listed, proceeds)
    return gaps


def main():
    from build_events import HK_TZ, build_events
    errors = []
    try:
        errors.extend(check_outcomes())
    except ValueError as error:
        errors.append(str(error))
    now = datetime.now(HK_TZ)
    with warnings.catch_warnings():
        warnings.simplefilter("error", RuntimeWarning)
        try:
            check_calendar(build_events(now)["events"], json.loads((ROOT / "data/events.json").read_text())["events"], now)
        except (ValueError, RuntimeWarning, OSError) as error:
            errors.append(str(error))
    if errors:
        raise SystemExit("\n".join(errors))
    print("Official online windows match. Indexed outcomes reconcile with no verified archive gaps.")


if __name__ == "__main__":
    main()
