#!/usr/bin/env python3
import json
import re
import sys
from datetime import date
from pathlib import Path
from typing import Optional
from urllib.parse import unquote

from auction_parser_versions import auction_parser_version
from eauction_pdf import read_eauction_pdf_text
from lny_mixed_parser import is_lny_url, parse_lny_mixed_pdf
from pdf_parse_cache import ParseObserver, PdfParseCache
from trusted_sources import eauction_reference, eauction_pdf_url
from tvrm_eauction_pdf import parse_eauction_document
from tvrm_pdf_content import (
    DATE_ZH_RE,
    extract_eauction_range_label,
    extract_tvrm_header_date,
    extract_total_sale_proceeds,
    parse_eauction_text_rows,
    parse_legacy_physical_pdf,
    parse_physical_handout,
)
from verified_auction_rounds import physical_coverage_start
from tvrm_source_inventory import iter_tvrm_source_entries


FILENAME_DATE_RE = re.compile(r"(20\d{2})(\d{2})(\d{2})")


def extract_date_from_filename(name: str) -> Optional[str]:
    m = FILENAME_DATE_RE.search(name or "")
    if not m:
        return None
    y, mth, d = map(int, m.groups())
    try:
        return date(y, mth, d).isoformat()
    except ValueError:
        return None


def extract_date_from_url(url: str) -> Optional[str]:
    """
    Older TD PDFs often have no YYYYMMDD in filename, but the URL contains the date,
    e.g. "...tvrm auction result 1-5-2011.pdf" or "...handout_26.2.2012.pdf".
    """
    if not url:
        return None
    s = unquote(url)

    # Prefer YYYYMMDD if present.
    m = re.search(r"(20\d{2})(\d{2})(\d{2})", s)
    if m:
        y, mo, d = map(int, m.groups())
        try:
            return date(y, mo, d).isoformat()
        except ValueError:
            return None

    # DD-MM-YYYY (common in 2010-2012 filenames). Avoid \b because '_' counts as a word char.
    m = re.search(r"(?<!\d)(\d{1,2})-(\d{1,2})-(\d{4})(?!\d)", s)
    if m:
        d, mo, y = map(int, m.groups())
        try:
            return date(y, mo, d).isoformat()
        except ValueError:
            return None

    # D.M.YYYY / DD.MM.YYYY
    m = re.search(r"(?<!\d)(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d)", s)
    if m:
        d, mo, y = map(int, m.groups())
        try:
            return date(y, mo, d).isoformat()
        except ValueError:
            return None

    # YYYY.M.D / YYYY.MM.DD
    m = re.search(r"(?<!\d)(\d{4})\.(\d{1,2})\.(\d{1,2})(?!\d)", s)
    if m:
        y, mo, d = map(int, m.groups())
        try:
            return date(y, mo, d).isoformat()
        except ValueError:
            return None

    return None


def parse_physical_rows(pdf_path: Path, pdf_url: str = "", force_lny: bool = False) -> list[dict]:
    if force_lny or is_lny_url(pdf_url) or is_lny_url(pdf_path.name):
        return [
            {"single_line": row.single_line, "amount_hkd": row.amount_hkd}
            for row in parse_lny_mixed_pdf(str(pdf_path))
            if row.kind == "tvrm"
        ]
    return parse_legacy_physical_pdf(pdf_path)


def retained_physical_sources(base_dir: Path) -> tuple[dict[str, str], set[str]]:
    """Read unambiguous date hints from the preceding qualified TVRM output."""
    path = base_dir / 'auctions.json'
    if not path.exists():
        return {}, set()
    dates = {}
    lny_urls = set()
    for item in json.loads(path.read_text(encoding='utf-8')):
        day = item.get('auction_date')
        try:
            if not isinstance(day, str) or date.fromisoformat(day).isoformat() != day:
                continue
        except ValueError:
            continue
        primary = item.get('pdf_url')
        for url in [primary, *(item.get('pdf_urls') or [])]:
            if url:
                dates.setdefault(url, set()).add(day)
        if 'lny_pdf_urls' in item:
            lny_urls.update(item['lny_pdf_urls'] or [])
        elif primary and item.get('is_lny'):
            lny_urls.add(primary)
    return {url: next(iter(values)) for url, values in dates.items() if len(values) == 1}, lny_urls


def parse_archive_pdf(path: Path, kind: str, pdf_url: str, pvrm_date: str | None, pvrm_lny: bool,
                      retained_date: str | None = None, retained_lny: bool = False) -> dict:
    date_label = None
    if kind == "eauction":
        date_iso = extract_date_from_filename(path.name)
        eauction_text = read_eauction_pdf_text(path)
        date_label = extract_eauction_range_label(eauction_text, full_chinese_range_only=True)
        if date_iso is None and date_label:
            match = DATE_ZH_RE.search(date_label)
            if match:
                date_iso = date(*map(int, match.groups())).isoformat()
    else:
        date_from_pdf = extract_tvrm_header_date(path)
        date_from_name = extract_date_from_filename(path.name)
        date_iso = date_from_pdf or date_from_name or extract_date_from_url(pdf_url) or pvrm_date
        if date_iso is None and retained_date is not None:
            date_iso = retained_date
            pvrm_lny = pvrm_lny or retained_lny
        if date_from_pdf and date_from_name and date_from_pdf != date_from_name:
            print(f"[physical] WARN: filename date mismatch; using PDF date {date_from_pdf} name={path.name}")

    result = {
        "auction_date": date_iso or "",
        "auction_date_label": date_label or "",
        "is_lny": bool(pdf_url and (pvrm_lny or is_lny_url(pdf_url))),
        "total_proceeds_hkd": None,
        "rows": [],
    }
    if date_iso is None and not (kind == "eauction" and eauction_pdf_url(pdf_url)):
        return result

    total = None
    reference = eauction_reference(pdf_url) if kind == "eauction" else None
    if kind == "physical":
        if date_iso >= physical_coverage_start() and not result["is_lny"] and pdf_url:
            rows, total = parse_physical_handout(path, date_iso, pdf_url, include_unsold=True)
        else:
            rows = parse_physical_rows(path, pdf_url, force_lny=pvrm_lny)
    elif eauction_pdf_url(pdf_url):
        if reference and reference["date"] != date_iso:
            raise ValueError("SOURCE_PARSE_UNVERIFIED: E-Auction inventory date differs from its official reference")
        parsed = parse_eauction_document(path, source_date=date_iso, fallback_label=date_label or "",
                                        source_url=pdf_url, text=eauction_text)
        result["auction_date"] = parsed["auction_date"]
        result["auction_date_label"] = parsed["auction_date_label"]
        rows = parsed["rows"]
        total = parsed["total_proceeds_hkd"]
    else:
        rows = parse_eauction_text_rows(eauction_text, include_unsold=False)
        for row in rows:
            row.pop("amount_raw")
            row["page"] = None

    result["total_proceeds_hkd"] = extract_total_sale_proceeds(path) if total is None else total
    result["rows"] = rows
    return result


def build_dataset(base_dir: Path, kind: str, *, on_parse: ParseObserver | None = None) -> int:
    pdf_dir = base_dir / "pdfs"
    issues_dir = base_dir / "issues"
    pdf_dir.mkdir(parents=True, exist_ok=True)
    issues_dir.mkdir(parents=True, exist_ok=True)

    pdfs = sorted([p for p in pdf_dir.glob("*.pdf") if p.is_file()], key=lambda p: p.name)
    if not pdfs:
        print(f"[{kind}] No PDFs found in {pdf_dir}")
        return 1

    map_path = base_dir / "sources.tsv"
    url_map = {}
    if map_path.exists():
        inventory_text = map_path.read_text(encoding="utf-8", errors="replace")
        url_map = dict(iter_tvrm_source_entries(inventory_text, legacy_columns=True))

    # Fallback URL candidates by auction date from discovered URL inventories.
    date_url_map: dict[str, set[str]] = {}
    for inv_name in ("urls.all.txt", "urls.txt"):
        inv_path = base_dir / inv_name
        if not inv_path.exists():
            continue
        for raw in inv_path.read_text(encoding="utf-8", errors="replace").splitlines():
            u = (raw or "").strip()
            if not u:
                continue
            d = extract_date_from_url(u)
            if not d:
                continue
            date_url_map.setdefault(d, set()).add(u)

    # Some LNY/CNY PDFs don't include a parseable date in filename nor extractable zh date.
    # Use PVRM auctions metadata as a fallback mapping: pdf_url -> auction_date.
    pvrm_url_to_date: dict[str, str] = {}
    pvrm_url_to_is_lny: dict[str, bool] = {}
    try:
        pvrm_auctions = (Path(__file__).resolve().parents[1] / "data" / "auctions.json")
        if pvrm_auctions.exists():
            raw = json.loads(pvrm_auctions.read_text(encoding="utf-8"))
            for x in raw:
                u = x.get("pdf_url")
                d = x.get("auction_date")
                if u and d:
                    pvrm_url_to_date[str(u)] = str(d)
                    pvrm_url_to_is_lny[str(u)] = bool(x.get("is_lny"))
    except Exception:
        pvrm_url_to_date = {}
        pvrm_url_to_is_lny = {}

    def url_preference_key(u: str) -> tuple[int, int, str]:
        # Lower is better.
        # Prefer language-specific content_4804 PDFs over older common/ variants.
        if "/filemanager/tc/content_4804/" in u:
            lang_rank = 0
        elif "/filemanager/sc/content_4804/" in u:
            lang_rank = 1
        elif "/filemanager/en/content_4804/" in u:
            lang_rank = 2
        elif "/filemanager/common/" in u:
            lang_rank = 3
        else:
            lang_rank = 9

        # Prefer result PDFs over handouts/other PDFs.
        ul = u.lower()
        name_rank = 5
        if "tvrm_auction_result_" in ul:
            name_rank = 0
        elif "tvrm%20auction%20result" in ul or "tvrm auction result" in ul:
            name_rank = 1
        elif "tvrmauctionresult" in ul or "tvrm_auction_result" in ul:
            name_rank = 1
        elif "auction_result" in ul or "auction result" in ul or "auction%20result" in ul:
            name_rank = 2
        elif "handout" in ul:
            name_rank = 9
        return (lang_rank, name_rank, u)

    # Merge duplicates across language variants: issue_key -> aggregated data.
    issues: dict[str, dict] = {}
    cache = PdfParseCache(auction_parser_version("tvrm"), on_parse=on_parse) if on_parse is not None else None
    retained_dates, retained_lny_urls = retained_physical_sources(base_dir) if cache is not None and kind == 'physical' else ({}, set())

    for idx, p in enumerate(pdfs, start=1):
        if idx % 25 == 0 or idx == 1 or idx == len(pdfs):
            print(f"[{kind}] Parsing {idx}/{len(pdfs)}: {p.name}")
        pdf_url = url_map.get(p.name, "")
        pvrm_date = pvrm_url_to_date.get(pdf_url)
        pvrm_lny = bool(pvrm_url_to_is_lny.get(pdf_url))
        if cache is None:
            parsed = parse_archive_pdf(p, kind, pdf_url, pvrm_date, pvrm_lny)
        else:
            retained_date = retained_dates.get(pdf_url)
            retained_lny = pdf_url in retained_lny_urls
            context = {"kind": kind, "pdf_url": pdf_url, "archive_filename": p.name,
                       "pvrm_date": pvrm_date, "pvrm_lny": pvrm_lny,
                       "retained_date": retained_date, "retained_lny": retained_lny}
            parsed = cache.parse(p, context, lambda snapshot: parse_archive_pdf(
                snapshot, kind, pdf_url, pvrm_date, pvrm_lny, retained_date, retained_lny,
            ))
        date_iso = parsed["auction_date"]
        if not date_iso:
            print(f"[{kind}] WARN: cannot determine auction date for {p.name} url={pdf_url!r}")
            continue
        issue = issues.setdefault(
            date_iso,
            {
                "auction_date": date_iso,
                "auction_date_label": "",
                "pdf_urls": set(),
                "rows": {},  # (single_line, amount_hkd) -> row
                "total_sale_proceeds_hkd": None,
                "errors": [],
            },
        )
        if parsed["auction_date_label"] and not issue["auction_date_label"]:
            issue["auction_date_label"] = parsed["auction_date_label"]
        if pdf_url:
            issue["pdf_urls"].add(pdf_url)
            if parsed["is_lny"]:
                issue["is_lny"] = True

        total = parsed["total_proceeds_hkd"]
        if issue["total_sale_proceeds_hkd"] is None and total is not None:
            issue["total_sale_proceeds_hkd"] = total

        for r in parsed["rows"]:
            k = (r["single_line"], r["amount_hkd"])
            if k not in issue["rows"]:
                issue["rows"][k] = r

    # Build canonical auctions.json (one entry per auction_date) + slim rows
    auctions_meta = []
    all_rows = []
    for date_iso in sorted(issues.keys()):
        issue = issues[date_iso]
        pdf_urls = sorted([u for u in issue["pdf_urls"] if u], key=url_preference_key)
        if not pdf_urls and date_iso in date_url_map:
            pdf_urls = sorted(date_url_map[date_iso], key=url_preference_key)
            if any((is_lny_url(u) for u in pdf_urls)):
                issue["is_lny"] = True
        canonical_pdf = pdf_urls[0] if pdf_urls else ""

        row_items = list(issue["rows"].values())
        auctions_meta.append(
            {
                "auction_date": date_iso,
                "auction_date_label": issue.get("auction_date_label") or "",
                "pdf_url": canonical_pdf,
                "pdf_urls": pdf_urls,
                "entry_count": len(row_items),
                "total_sale_proceeds_hkd": issue.get("total_sale_proceeds_hkd"),
                "is_lny": bool(issue.get("is_lny")),
                "error": None,
            }
        )
        for r in row_items:
            all_rows.append(
                {
                    **(r if eauction_pdf_url(canonical_pdf) else {}),
                    **({k: r[k] for k in ("amount_raw", "page") if k in r}
                       if kind == "physical" and date_iso >= physical_coverage_start() else {}),
                    "auction_date": date_iso,
                    "single_line": r["single_line"],
                    "double_line": None,
                    "amount_hkd": r["amount_hkd"],
                    "pdf_url": eauction_pdf_url(canonical_pdf) or canonical_pdf,
                }
            )

    # Shard by auction_date (including issues with zero parsed rows).
    by_issue: dict[str, list[dict]] = {d: [] for d in issues.keys()}
    for r in all_rows:
        by_issue.setdefault(r["auction_date"], []).append(r)
    issue_dates_desc = sorted(issues.keys(), reverse=True)

    manifest_items = []
    for d in issue_dates_desc:
        rows = by_issue[d]
        (issues_dir / f"{d}.json").write_text(json.dumps(rows, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        manifest_items.append({"auction_date": d, "count": len(rows), "file": f"issues/{d}.json"})

    # Remove stale issue JSONs no longer present after a rebuild.
    keep = {f"{d}.json" for d in issue_dates_desc}
    for p in issues_dir.glob("*.json"):
        if p.name not in keep:
            try:
                p.unlink()
            except Exception:
                pass

    manifest = {"total_rows": len(all_rows), "issue_count": len(manifest_items), "issues": manifest_items}
    (base_dir / "issues.manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    amount_desc = sorted(
        all_rows,
        key=lambda r: (-(r["amount_hkd"] if r["amount_hkd"] is not None else -1), r["auction_date"], r["single_line"] or ""),
    )
    (base_dir / "preset.amount_desc.top1000.json").write_text(
        json.dumps(amount_desc[:1000], ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    (base_dir / "auctions.json").write_text(json.dumps(auctions_meta, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (base_dir / "results.slim.json").write_text(json.dumps(all_rows, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return 0


def main(*, on_parse: ParseObserver | None = None) -> int:
    root = Path(__file__).resolve().parents[1]
    data = root / "data"
    rc1 = build_dataset(data / "tvrm_physical", "physical", on_parse=on_parse)
    rc2 = build_dataset(data / "tvrm_eauction", "eauction", on_parse=on_parse)
    return 0 if rc1 == 0 and rc2 == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
