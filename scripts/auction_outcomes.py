"""Canonical auction outcomes; a positive amount alone never establishes a sale."""
from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

try:
    from auction_datasets import CHILD_DATASETS, dataset_directory
except ModuleNotFoundError as error:
    if error.name != "auction_datasets":
        raise
    from scripts.auction_datasets import CHILD_DATASETS, dataset_directory


CONFIG = Path(__file__).resolve().parents[1] / "config"
SALE_HANDOUTS = CONFIG / "verified_sale_handouts.json"
RECORD_REPAIRS = CONFIG / "auction_record_repairs.json"

LABELS = {
    "sold": ("拍賣售出", "Auction sale"),
    "assigned_special_fee": ("特別費用分配（無人競投）", "Special-fee allocation (no bidder)"),
    "unsold": ("未售出（U/S）", "Unsold (U/S)"),
    "unknown": ("結果未核實", "Outcome unverified"),
}


def status(row: dict) -> str:
    value = row.get("result_status")
    if value == "special_fee":
        value = "assigned_special_fee"
    return value if value in LABELS else "unknown"


def outcome_label(row: dict, lang: str = "zh") -> str:
    return LABELS[status(row)][lang == "en"]


def amount_with_outcome(row: dict, lang: str = "zh") -> str:
    amount = row.get("amount_hkd")
    value = "—" if amount is None or status(row) == "unsold" else f"HK${int(amount):,}"
    return f"{value} · {outcome_label(row, lang)}"


def raw_status(row: dict) -> str:
    raw = re.sub(r"\s+", "", str(row.get("amount_raw") or ""))
    if raw.upper() == "U/S" and row.get("amount_hkd") is None:
        return "unsold"
    # Require the retained source token to agree with the parsed amount.
    if re.fullmatch(r"@?\$?\d[\d,]*@?", raw):
        digits = raw.replace("@", "").replace("$", "").replace(",", "")
        if int(digits) == row.get("amount_hkd"):
            return "assigned_special_fee" if "@" in raw else "sold"
    return status(row)


def identity(row: dict) -> tuple:
    mark = row.get("single_line") or "".join(row.get("double_line") or [])
    return row.get("auction_date"), re.sub(r"\s+", "", mark), row.get("amount_hkd")


def write_json(path: Path, value) -> None:
    encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    if not path.exists() or path.read_text(encoding="utf-8") != encoded:
        path.write_text(encoded, encoding="utf-8")


def is_td_pdf(url: str) -> bool:
    parts = urlsplit(url)
    return (parts.scheme == "https" and parts.netloc == "www.td.gov.hk"
            and not (parts.query or parts.fragment)
            and parts.path.startswith("/filemanager/") and parts.path.lower().endswith(".pdf"))


def load_auction_record_repairs(path: Path = RECORD_REPAIRS) -> dict:
    repairs = json.loads(path.read_text(encoding="utf-8"))
    archives = repairs["archived_pdfs"]
    corrections = repairs["price_corrections"]
    for url, source in archives.items():
        if not is_td_pdf(url) or not re.fullmatch(r"data/tvrm_(?:physical|eauction)/pdfs/[A-Za-z0-9_.% -]+\.pdf", source["file"]):
            raise ValueError("Invalid retired TD PDF source")
    seen = set()
    for correction in corrections:
        day, mark = correction["auction_date"], correction["mark"]
        key = correction["dataset"], day, mark
        if (key in seen or key[0] not in CHILD_DATASETS or date.fromisoformat(day).isoformat() != day
                or not re.fullmatch(r"[A-Z0-9]{1,8}", mark)
                or not is_td_pdf(correction["source_url"])
                or not re.fullmatch(r"data/pdfs/[A-Za-z0-9_.% -]+\.pdf", correction["file"])
                or any(type(correction[k]) is not int or correction[k] <= 0
                       for k in ("amount_hkd", "previous_amount_hkd", "page"))):
            raise ValueError(f"Invalid verified auction price correction: {key}")
        seen.add(key)
    for source in [*archives.values(), *corrections]:
        if not re.fullmatch(r"[a-f0-9]{64}", source["sha256"]):
            raise ValueError("Missing verified auction PDF hash")
    return repairs


def archived_pdf_path(source: dict) -> str:
    return f"auction-sources/td/{source['sha256']}.pdf"


def archived_pdf_url(source: dict) -> str:
    return f"https://plate.hk/{archived_pdf_path(source)}"


def load_verified_sale_handouts(path: Path = SALE_HANDOUTS) -> list[dict]:
    """Read handouts reconciled to the official sale proceeds."""
    handouts = json.loads(path.read_text(encoding="utf-8"))
    dates = set()
    for handout in handouts:
        day = handout["auction_date"]
        sales = handout["sales_hkd"]
        if (day in dates or date.fromisoformat(day).isoformat() != day
                or not re.fullmatch(r"[a-f0-9]{64}", handout["source_sha256"])
                or not sales
                or any(not re.fullmatch(r"[A-Z0-9]{1,8}", mark)
                       or type(amount) is not int or amount <= 0 for mark, amount in sales.items())
                or sum(sales.values()) != handout["official_proceeds_hkd"]):
            raise ValueError(f"Invalid verified sale handout: {day}")
        dates.add(day)
        urls = [handout["source_url"], *handout["previous_urls"]]
        if len(urls) != len(set(urls)):
            raise ValueError(f"Duplicate verified sale handout URL: {day}")
        if not all(is_td_pdf(url) for url in urls):
            raise ValueError(f"Invalid verified sale handout URL: {day}")
        unsold = handout.get("unsold_marks", {})
        if sales.keys() & unsold.keys() or any(
            not re.fullmatch(r"(?:[A-Z]{1,2})?[0-9]{1,4}", mark)
            or type(page) is not int or page <= 0 for mark, page in unsold.items()
        ):
            raise ValueError(f"Invalid verified unsold marks: {day}")
        filename = handout.get("archive_filename")
        if filename:
            if not re.fullmatch(rf"{day}_[a-f0-9]{{10}}\.pdf", filename):
                raise ValueError(f"Invalid archived handout filename: {day}")
            handout["archive_path"] = f"auction-sources/tvrm-physical/{day}.pdf"
        handout["published_url"] = (
            f"https://plate.hk/{handout['archive_path']}" if filename else handout["source_url"]
        )
    return handouts


def enrich_sources(data: Path, rounds: list[dict]) -> dict:
    """Backfill retained evidence and verified handouts before deriving any view.

    Re-running is idempotent. Unreviewed records remain explicit unknowns. Only
    already-indexed rounds can gain omitted unsold rows from a verified handout.
    """
    sale_handouts = load_verified_sale_handouts()
    repairs = load_auction_record_repairs()
    archives = repairs["archived_pdfs"]
    counts = {}
    for dataset in CHILD_DATASETS:
        handouts_by_source = {
            (handout["auction_date"], url): handout
            for handout in sale_handouts
            if dataset == "tvrm_physical" or (dataset == "pvrm" and not handout.get("archive_path"))
            for url in (handout["source_url"], handout["published_url"], *handout["previous_urls"])
        }
        base = dataset_directory(data, dataset)
        source = base / "results.slim.json"
        if not source.exists():
            continue
        rows = json.loads(source.read_text(encoding="utf-8"))
        raw_path = base / "results.json"
        raw_rows = json.loads(raw_path.read_text(encoding="utf-8")) if raw_path.exists() else []
        evidence = defaultdict(set)
        for row in raw_rows:
            value = raw_status(row)
            if value != "unknown":
                evidence[identity(row)].add(value)
        verified = {}
        dates = {row.get("auction_date") for row in rows}
        for auction in rounds:
            if auction["dataset"] != dataset or auction["start_date"] not in dates:
                continue
            indexed = {identity(row)[1]: row for row in rows if row.get("auction_date") == auction["start_date"]}
            for record in auction["rows"]:
                key = auction["start_date"], re.sub(r"\s+", "", record["mark"])
                verified[key] = record
                if key[1] not in indexed:
                    if record["status"] != "unsold":
                        raise ValueError(f"Verified priced mark missing from index: {auction['id']} {record['mark']}")
                    rows.append({"auction_date": auction["start_date"], "single_line": record["mark"],
                                 "double_line": None, "amount_hkd": None, "pdf_url": auction["source_url"],
                                 "page": record["page"]})
        if dataset == "tvrm_physical":
            existing_marks = {identity(row)[:2] for row in rows}
            for handout in sale_handouts:
                day = handout["auction_date"]
                if day not in dates:
                    continue
                for mark, page in handout.get("unsold_marks", {}).items():
                    if (day, mark) not in existing_marks:
                        display = re.sub(r"^([A-Z]+)([0-9]+)$", r"\1 \2", mark)
                        rows.append({"auction_date": day, "single_line": display,
                                     "double_line": None, "amount_hkd": None,
                                     "pdf_url": handout["source_url"], "page": page})
                verified.update({
                    (day, mark): {"status": "unsold", "amount_hkd": None}
                    for mark in handout.get("unsold_marks", {})
                })
        corrections = {
            (item["auction_date"], item["mark"]): item for item in repairs["price_corrections"]
            if item["dataset"] == dataset and item["auction_date"] in dates
        }
        corrected = set()
        for row in rows:
            key = identity(row)
            original_url = row.get("pdf_url")
            handout = handouts_by_source.get((key[0], original_url))
            if handout:
                row["pdf_url"] = handout["published_url"]
                if handout.get("archive_path"):
                    row.update(source_url=handout["source_url"], source_format="pdf", source_type="td_handout")
            if archive := archives.get(original_url):
                # The source inventory and issue summary retain the original URL.
                row["pdf_url"] = archived_pdf_url(archive)
            record = verified.get(key[:2])
            # A handout flag describes this event only. Remove stale evidence on rebuild.
            row.pop("special_mark", None)
            if dataset == "tvrm_physical" and record and isinstance(record.get("special_mark"), bool):
                row["special_mark"] = record["special_mark"]
            correction = corrections.get(key[:2])
            if correction and original_url == correction["source_url"]:
                if key[:2] in corrected or key[2] not in (correction["previous_amount_hkd"], correction["amount_hkd"]):
                    raise ValueError(f"Verified price correction conflicts with index: {dataset} {key[:2]}")
                row.update(amount_hkd=correction["amount_hkd"], page=correction["page"])
                value = "sold"
                corrected.add(key[:2])
            elif record:
                if row.get("amount_hkd") != record["amount_hkd"]:
                    raise ValueError(f"Verified amount conflicts with index: {dataset} {key[:2]}")
                value = status({"result_status": record["status"]})
            elif handout and key[2] is not None and handout["sales_hkd"].get(key[1]) == key[2]:
                value = "sold"
            else:
                candidates = evidence.get(key, set())
                if len(candidates) > 1:
                    raise ValueError(f"Conflicting source outcomes: {dataset} {key}")
                value = next(iter(candidates)) if candidates else raw_status(row)
            amount = row.get("amount_hkd")
            if value == "unsold" and amount is not None:
                raise ValueError(f"Unsold record has an amount: {dataset} {key}")
            if value in ("sold", "assigned_special_fee") and (type(amount) is not int or amount <= 0):
                raise ValueError(f"Priced outcome has no positive amount: {dataset} {key}")
            row["result_status"] = value
            row["result_text"] = LABELS[value][1]
        if corrections.keys() != corrected:
            raise ValueError(f"Verified price correction missing from index: {dataset} {corrections.keys() - corrected}")
        by_date = defaultdict(list)
        for row in rows:
            by_date[row["auction_date"]].append(row)
        write_json(source, rows)
        for day, issue_rows in by_date.items():
            write_json(base / "issues" / f"{day}.json", issue_rows)
        preset = sorted(rows, key=lambda r: (-(r["amount_hkd"] if r.get("amount_hkd") is not None else -1),
                                             r["auction_date"], r.get("single_line") or ""))[:1000]
        write_json(base / "preset.amount_desc.top1000.json", preset)
        manifest_path = base / "issues.manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest["total_rows"] = len(rows)
        manifest["top_result_status"] = status(preset[0]) if preset else "unknown"
        issue_counts = {}
        for issue in manifest["issues"]:
            day = issue["auction_date"]
            count = len(by_date[day])
            issue["count"] = count
            issue_counts[day] = count
        write_json(manifest_path, manifest)

        auctions_path = base / "auctions.json"
        auctions = json.loads(auctions_path.read_text(encoding="utf-8"))
        summaries_per_date = Counter(auction.get("auction_date") for auction in auctions)
        archived_handouts = {
            row["source_url"]: row for row in rows
            if row.get("source_type") == "td_handout" and row.get("source_url") and row.get("pdf_url")
        }
        for auction in auctions:
            if archive := archived_handouts.get(auction.get("pdf_url")):
                auction.update(
                    archived_pdf_url=archive["pdf_url"],
                    source_type=archive["source_type"],
                    source_format=archive["source_format"],
                )
            day = auction.get("auction_date")
            previous_url = auction.get("pdf_url")
            if archive := archives.get(previous_url):
                auction["archived_pdf_url"] = archived_pdf_url(archive)
            handout = handouts_by_source.get((day, previous_url))
            if dataset == "tvrm_physical" and handout and previous_url in handout["previous_urls"]:
                auction.setdefault("lny_pdf_urls", [previous_url])
                auction["pdf_url"] = handout["source_url"]
            # Several summaries can describe separate source documents on a date.
            if summaries_per_date[day] == 1 and day in issue_counts:
                auction["entry_count"] = issue_counts[day]
        write_json(auctions_path, auctions)
        counts[dataset] = dict(Counter(row["result_status"] for row in rows))
    return counts
