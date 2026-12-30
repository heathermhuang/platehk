#!/usr/bin/env python3
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path
from functools import partial


try:
    from asset_copy import COPY_TEMP_PREFIX, LOCAL_METADATA_PATTERNS, copy_file_bytes
    from market_snapshot_files import MARKET_SNAPSHOT_PATH, market_contacts_path
    from market_snapshot_policy import (
        MARKET_SOURCE, MARKET_SCHEMA_VERSION, OFFER_FIELDS, CONTACT_FIELDS,
        FUTURE_TOLERANCE_SECONDS, market_fresh_hours, market_timestamp,
    )
except ModuleNotFoundError as error:
    if error.name not in {"asset_copy", "market_snapshot_files", "market_snapshot_policy"}:
        raise
    from scripts.asset_copy import COPY_TEMP_PREFIX, LOCAL_METADATA_PATTERNS, copy_file_bytes
    from scripts.market_snapshot_files import MARKET_SNAPSHOT_PATH, market_contacts_path
    from scripts.market_snapshot_policy import (
        MARKET_SOURCE, MARKET_SCHEMA_VERSION, OFFER_FIELDS, CONTACT_FIELDS,
        FUTURE_TOLERANCE_SECONDS, market_fresh_hours, market_timestamp,
    )


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_TARGET = ROOT / ".tmp" / "cloudflare-public"
PRIVATE_MARKET_ASSET_ROOT = "_market"
REQUIRED_LOCAL_ASSETS = ("index.html", "api/v1/index.json", "api/v1/all/issues.manifest.json")

ROOT_FILES = [
    "favicon.ico",
    "apple-touch-icon.png",
    "apple-touch-icon-precomposed.png",
    "index.html",
    "landing.html",
    "audit.html",
    "api.html",
    "camera.html",
    "changelog.html",
    "terms.html",
    "privacy.html",
    "contact.html",
    "listings.html",
    "agent-claim.html",
    "mcp.html",
    "community.html",
    "robots.txt",
    "llms.txt",
    "agent.md",
    "auth.md",
    "skill.md",
    "sw.js",
]

ROOT_DIRS = [
    "assets",
    "mcp",
]

SPECIAL_ROOT_DIRS = [
    ".well-known",
]

DATA_ROOT_FILES = [
    "TVRM auction result (1973-2026).xls",
    "TVRM auction result (2006-2026).xlsx",
    "all.prefix1.top200.json",
    "all.preset.amount_desc.top1000.json",
    "all.search.meta.json",
    "all.short_exact.json",
    "all.tvrm_legacy_overlap.json",
    "audit.json",
    "auctions.json",
    "events.json",
    "issues.manifest.json",
    "preset.amount_desc.top1000.json",
    "tvrm_eauction/auctions.json",
    "tvrm_eauction/issues.manifest.json",
    "tvrm_eauction/preset.amount_desc.top1000.json",
    "tvrm_legacy/auctions.json",
    "tvrm_legacy/issues.manifest.json",
    "tvrm_legacy/preset.amount_desc.top1000.json",
    "tvrm_physical/auctions.json",
    "tvrm_physical/issues.manifest.json",
    "tvrm_physical/preset.amount_desc.top1000.json",
]

DATA_ROOT_DIRS = [
    "all.bigram",
    "all.char1",
    "all.prefix2",
    "hot_search",
]

IGNORE_BULKY_PATTERNS = (
    f"{COPY_TEMP_PREFIX}*",
    *LOCAL_METADATA_PATTERNS,
    "__pycache__",
    "all",
    "pdfs",
    "results.json",
    "results.slim.json",
    "sources.tsv",
    "urls.txt",
    "urls.all.txt",
    "results.slim 2.json",
    "issues.manifest 2.json",
    "preset.amount_desc.top1000 2.json",
    "* 2",
    "* 3",
    "* 4",
    "* [2-9]",
    "* 2.json",
    "* 3.json",
    "* 4.json",
    "* 2.*",
    "* 3.*",
    "* [2-9].*",
    "* [0-9].html",
    "* 2.html",
    "* 3.html",
    "design-style-preview.css",
    "XXF5o5o5",
)


def copy_path(src: Path, dst: Path, *, allow_hidden: bool = False, ignore_patterns: tuple[str, ...] = ()) -> None:
    if src.name.startswith(".") and not allow_hidden:
        return
    if src.is_dir():
        shutil.copytree(
            src,
            dst,
            dirs_exist_ok=True,
            ignore=shutil.ignore_patterns(*IGNORE_BULKY_PATTERNS, *ignore_patterns),
            copy_function=copy_file_bytes,
        )
        return
    copy_file_bytes(src, dst)


def copy_optional_path(src: Path, dst: Path, *, allow_hidden: bool = False, ignore_patterns: tuple[str, ...] = ()) -> None:
    if not src.exists():
        return
    copy_path(src, dst, allow_hidden=allow_hidden, ignore_patterns=ignore_patterns)


def write_json(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")))


def copy_eauction_source_pdfs(target: Path) -> None:
    from trusted_sources import JANUARY_HANDOUT_DATE, JANUARY_HANDOUT_URL, eauction_reference
    from tvrm_source_inventory import iter_tvrm_source_entries, select_tvrm_source_files
    from verified_auction_rounds import load_verified_rounds

    verified = {r["source_url"]: r["source_sha256"] for r in load_verified_rounds()
                if eauction_reference(r["source_url"])}
    inventory = ROOT / "data/tvrm_eauction/sources.tsv"
    if not inventory.exists() and not verified:
        return

    entries = []
    urls_by_round: dict[int | str, str] = {}
    for name, url in iter_tvrm_source_entries(inventory.read_text()):
        reference = eauction_reference(url)
        if not reference and url != JANUARY_HANDOUT_URL:
            continue
        if Path(name).name != name:
            raise ValueError("Invalid E-Auction PDF inventory filename")
        round_id = reference["id"] if reference else JANUARY_HANDOUT_DATE
        if urls_by_round.setdefault(round_id, url) != url:
            raise ValueError(f"Conflicting E-Auction references for round {round_id}")
        entries.append((name, url))

    pdf_dir = inventory.parent / "pdfs"
    files_by_url = select_tvrm_source_files(entries, pdf_dir, include_missing=True)
    for round_id, url in urls_by_round.items():
        source = pdf_dir / files_by_url[url]
        if url in verified and hashlib.sha256(source.read_bytes()).hexdigest() != verified.pop(url):
            raise ValueError(f"Verified E-Auction PDF changed: {round_id}")
        with source.open("rb") as stream:
            if stream.read(5) != b"%PDF-":
                raise ValueError("Invalid archived E-Auction PDF")
        copy_path(source, target / "auction-sources/eauction" / f"{round_id}.pdf")
    if verified:
        raise ValueError("Missing verified E-Auction source in inventory")


def copy_verified_sale_pdfs(target: Path) -> None:
    from auction_outcomes import load_verified_sale_handouts

    for handout in load_verified_sale_handouts():
        archive_path = handout.get("archive_path")
        if not archive_path:
            continue
        source = ROOT / "data/tvrm_physical/pdfs" / handout["archive_filename"]
        raw = source.read_bytes()
        if not raw.startswith(b"%PDF-") or hashlib.sha256(raw).hexdigest() != handout["source_sha256"]:
            raise ValueError(f"Verified sale handout bytes changed: {handout['auction_date']}")
        copy_path(source, target / archive_path)


def copy_retired_td_pdfs(target: Path) -> None:
    from auction_outcomes import archived_pdf_path, load_auction_record_repairs
    from build_auction_result_pages import public_path
    from eauction_pdf import content_digest
    from verified_auction_rounds import load_verified_rounds

    rounds = {r["source_sha256"]: public_path(r) for r in load_verified_rounds()}
    groups: dict[str, list[str]] = {}
    repairs = load_auction_record_repairs()
    for source in repairs["archived_pdfs"].values():
        path = ROOT / source["file"]
        raw = path.read_bytes()
        if not raw.startswith(b"%PDF-") or hashlib.sha256(raw).hexdigest() != source["sha256"]:
            raise ValueError(f"Retained TD handout bytes changed: {source['file']}")
        copy_path(path, target / archived_pdf_path(source))
        # TD publishes byte-distinct editions with the same complete bilingual text.
        groups.setdefault(content_digest(raw), []).append(source["sha256"])

    overrides = {}
    for hashes in groups.values():
        pages = {rounds[h] for h in hashes if h in rounds}
        if len(pages) > 1:
            raise ValueError("Identical handouts refer to different verified auction rounds")
        preferred = next(iter(pages), f"/auction-sources/td/{min(hashes)}.pdf")
        for digest in hashes:
            source_path = f"/auction-sources/td/{digest}.pdf"
            if source_path != preferred:
                overrides[source_path] = preferred
    write_json(target / "data/auction-pdf-canonicals.json", overrides)

    for correction in repairs["price_corrections"]:
        if hashlib.sha256((ROOT / correction["file"]).read_bytes()).hexdigest() != correction["sha256"]:
            raise ValueError(f"Verified price correction handout bytes changed: {correction['file']}")


def copy_public_data_files(target: Path) -> None:
    data_root = ROOT / "data"
    target_data = target / "data"
    for rel in DATA_ROOT_FILES:
        copy_path(data_root / rel, target_data / rel)
    for rel in DATA_ROOT_DIRS:
        copy_optional_path(data_root / rel, target_data / rel)


def copy_private_market_signals(target: Path, *, required: bool = False, allow_stale: bool = False) -> None:
    source = ROOT / MARKET_SNAPSHOT_PATH
    if not source.exists():
        if required:
            raise RuntimeError(
                "A fresh private market snapshot is required for deploys; run scripts/scrape_28car_market.py first"
            )
        return
    payload = json.loads(source.read_text(encoding="utf-8"))
    if payload.get("schema_version") != MARKET_SCHEMA_VERSION or payload.get("source") != MARKET_SOURCE:
        raise RuntimeError("Invalid 28car market signal schema")
    signals = payload.get("signals")
    if not isinstance(signals, dict):
        raise RuntimeError("Invalid 28car market signal payload")
    for plate_norm, offers in signals.items():
        if not isinstance(offers, list):
            raise RuntimeError(f"Invalid 28car offers for {plate_norm}")
        if any(not isinstance(offer, dict) or set(offer) != OFFER_FIELDS for offer in offers):
            raise RuntimeError(f"Non-allowlisted 28car fields for {plate_norm}")
    if required:
        if payload.get("coverage", {}).get("complete") is not True:
            raise RuntimeError("A complete 28car market snapshot is required for deploys")
        try:
            scraped_at = market_timestamp(payload.get("scraped_at"))
        except ValueError as exc:
            raise RuntimeError("Invalid 28car market snapshot timestamp") from exc
        try:
            fresh_hours = market_fresh_hours(payload.get("fresh_for_hours"))
        except (TypeError, ValueError, OverflowError) as exc:
            raise RuntimeError("Invalid 28car market freshness window") from exc
        now = datetime.now(timezone.utc)
        if scraped_at > now + timedelta(seconds=FUTURE_TOLERANCE_SECONDS) or (not allow_stale and scraped_at < now - timedelta(hours=fresh_hours)):
            raise RuntimeError("The private 28car market snapshot is outside its freshness window")
    target = target / PRIVATE_MARKET_ASSET_ROOT / "28car"
    if (target / 'contacts').exists():
        raise RuntimeError('Refusing a target containing obsolete contact assets')
    metadata = {key: payload[key] for key in (
        "schema_version", "source", "source_index_url", "scraped_at", "fresh_for_hours", "coverage", "signal_count", "plate_count"
    ) if key in payload}
    shards: dict[str, dict] = {}
    for plate_norm, offers in signals.items():
        shard = str(plate_norm or "")[:1]
        if not re.fullmatch(r"[A-Z0-9]", shard):
            continue
        shards.setdefault(shard, {})[plate_norm] = offers
    write_json(target / "manifest.json", {
        **metadata,
        "shards": sorted(shards),
    })
    validated = set()
    contact_source = market_contacts_path(source)
    eligibility_source = source.with_name(source.stem + '.eligibility.json')
    if contact_source.exists():
        contacts = json.loads(contact_source.read_text(encoding='utf-8'))
        if (contacts.get('schema_version') != MARKET_SCHEMA_VERSION or contacts.get('source') != MARKET_SOURCE
                or contacts.get('scraped_at') != payload.get('scraped_at')
                or contacts.get('coverage') != payload.get('coverage')):
            raise RuntimeError('Contact snapshot does not match market snapshot')
        for plate_norm, offers in signals.items():
            for offer in offers:
                item = contacts.get('contacts', {}).get(offer['listing_id'])
                if item is None:
                    continue
                if (set(item) != CONTACT_FIELDS
                        or item['plate'] != plate_norm
                        or item['observed_at'] != offer['last_seen_at']
                        or not re.fullmatch(r'852[456789]\d{7}', str(item['whatsapp_number']))):
                    raise RuntimeError('Invalid private WhatsApp contact')
                validated.add((plate_norm, offer["listing_id"], offer["last_seen_at"]))
    elif eligibility_source.exists():
        projection = json.loads(eligibility_source.read_text(encoding='utf-8'))
        if (projection.get('schema_version') != MARKET_SCHEMA_VERSION or projection.get('source') != MARKET_SOURCE
                or projection.get('scraped_at') != payload['scraped_at']
                or projection.get('coverage', {}).get('complete') is not True
                or not isinstance(projection.get('eligible'), dict)):
            raise RuntimeError('Eligibility does not match market snapshot')
        for mark, offers in signals.items():
            for offer in offers:
                if (projection['eligible'].get(offer['listing_id']) == mark
                        and offer['last_seen_at'] == payload['scraped_at']):
                    validated.add((mark, offer['listing_id'], offer['last_seen_at']))
    elif required:
        raise RuntimeError('Contact eligibility required for deployment')

    # Publish only eligible listing identifiers, never the seller directory.
    eligibility: dict[str, list[str]] = {}
    for mark, listing_id, _ in validated:
        eligibility.setdefault(mark[0], []).append(listing_id)
    for shard, shard_signals in sorted(shards.items()):
        write_json(target / f"{shard}.json", {
            "schema_version": payload.get("schema_version"),
            "source": payload.get("source"),
            "scraped_at": payload.get("scraped_at"),
            "fresh_for_hours": payload.get("fresh_for_hours"),
            "coverage": payload.get("coverage"),
            "signals": shard_signals,
            "eligible_listing_ids": sorted(eligibility.get(shard, [])),
        })

    # Private filter index. Never include a seller number or source URL.
    rows = []
    for mark, offers in signals.items():
        for offer in offers:
            if not re.fullmatch(r"n\d+", str(offer["listing_id"])) or not str(offer["source_url"]).startswith("https://m.28car.com/num_dsp.php?"):
                continue
            try:
                seen = int(market_timestamp(offer["last_seen_at"]).timestamp() * 1000)
            except (ValueError, TypeError):
                continue
            price = offer["asking_price_hkd"]
            price = price if type(price) is int and price > 0 else None
            key = (mark, offer["listing_id"], offer["last_seen_at"])
            rows.append([mark, price, seen, offer["listing_id"], key in validated])
    rows.sort(key=lambda r: (r[0], r[1] or float("inf"), -r[2], r[3]))
    write_json(target / "browse.json", {**metadata, "rows": rows})


def build_assets(target: Path, *, require_market_snapshot: bool = False, allow_stale_market_snapshot: bool = False) -> None:
    from auction_datasets import DATASET_KEYS, render_openapi_dataset_enums
    from build_auction_result_pages import build as build_auction_result_pages
    from build_decision_pages import build as build_decision_pages
    from build_popular_plate_pages import write_popular_plate_pages
    from browser_assets import stamp_browser_assets
    from compact_search_index import build_complete_search_index, load_complete_search_index_rows
    from public_result_exports import (
        API_AGGREGATE_PLATES, FLAT_RESULTS_FILENAME, normalize_api_index_for_publish,
        oversized_asset, write_bounded_results,
    )

    build_decision_pages(target)

    for rel in ROOT_FILES:
        copy_path(ROOT / rel, target / rel)

    for rel in ROOT_DIRS:
        copy_path(ROOT / rel, target / rel)

    archive_entries = build_auction_result_pages(target, homepage=target / "index.html")
    write_popular_plate_pages(target, archive_entries)

    copy_public_data_files(target)
    copy_eauction_source_pdfs(target)
    copy_verified_sale_pdfs(target)
    copy_retired_td_pdfs(target)
    copy_private_market_signals(target, required=require_market_snapshot, allow_stale=allow_stale_market_snapshot)

    for rel in SPECIAL_ROOT_DIRS:
        copy_path(ROOT / rel, target / rel, allow_hidden=True)

    api_dir = target / "api"
    api_dir.mkdir(parents=True, exist_ok=True)
    openapi = (ROOT / "api" / "openapi.yaml").read_text(encoding="utf-8")
    (api_dir / "openapi.yaml").write_text(render_openapi_dataset_enums(openapi), encoding="utf-8")
    api_v1_dir = api_dir / "v1"
    api_v1_dir.mkdir(parents=True, exist_ok=True)
    tracked_api = ROOT / "api" / "v1"
    index = json.loads((tracked_api / "index.json").read_text(encoding="utf-8"))
    for dataset in DATASET_KEYS:
        source = tracked_api / dataset
        destination = api_v1_dir / dataset
        copy_path(source, destination)
        write_bounded_results(source / FLAT_RESULTS_FILENAME, destination, dataset)
    published_index, _ = normalize_api_index_for_publish(target, index)
    for asset in (API_AGGREGATE_PLATES, Path("data/all/plates.json")):
        path = target / asset
        if oversized_asset(path):
            path.unlink()
    write_json(api_v1_dir / "index.json", published_index)

    build_complete_search_index(load_complete_search_index_rows(tracked_api), api_v1_dir / "all")
    subprocess.run(["node", ROOT / "scripts/sanitize_auction_sources.mjs", api_v1_dir], check=True)
    stamp_browser_assets(target, server_only_roots=(PRIVATE_MARKET_ASSET_ROOT,))


def _is_ready_for_local_use(target: Path) -> bool:
    return all((target / relative).is_file() for relative in REQUIRED_LOCAL_ASSETS)


def main() -> int:
    from publish_assets import clean_on_termination, ensure_published, publish, run_with_assets

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--require-market-snapshot", action="store_true")
    parser.add_argument("--allow-stale-market-snapshot", action="store_true", help="Reuse a complete previous snapshot for official-data releases; expired offers remain hidden by the API")

    parser.add_argument("--reuse", action="store_true", help="Pin an existing publish instead of building a fresh tree for a command")
    parser.add_argument("--ensure", action="store_true", help="Build the default local tree only if required assets are missing")
    parser.add_argument("command", nargs=argparse.REMAINDER, metavar="-- COMMAND")
    args = parser.parse_args()
    if args.command and (args.command[0] != "--" or len(args.command) == 1):
        parser.error("a consumer command must follow --")
    if args.reuse and (not args.command or args.require_market_snapshot or args.allow_stale_market_snapshot):
        parser.error("--reuse requires a consumer command and cannot change snapshot qualification")
    if args.ensure and (args.command or args.require_market_snapshot or args.allow_stale_market_snapshot):
        parser.error("--ensure only prepares the default local tree")
    build = partial(build_assets, require_market_snapshot=args.require_market_snapshot, allow_stale_market_snapshot=args.allow_stale_market_snapshot)
    if args.command:
        return run_with_assets(DEFAULT_TARGET, args.command[1:], build=None if args.reuse else build)
    with clean_on_termination():
        if args.ensure:
            if not ensure_published(DEFAULT_TARGET, build, _is_ready_for_local_use):
                return 0
        else:
            publish(DEFAULT_TARGET, build)
    print(f"Built Cloudflare publish directory at {DEFAULT_TARGET}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
