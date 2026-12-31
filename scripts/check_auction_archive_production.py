#!/usr/bin/env python3
"""Check the published auction archive and the latest verified batch per dataset."""
from __future__ import annotations

import argparse
import hashlib
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

from bs4 import BeautifulSoup

from trusted_sources import eauction_pdf_url
from verified_auction_rounds import CONFIG, load_verified_rounds


ROOT = Path(__file__).resolve().parents[1]


def latest_batches(rounds):
    latest = {}
    for round_data in rounds:
        dataset, day = round_data["dataset"], round_data["verified_on"]
        latest[dataset] = max(latest.get(dataset, day), day)
    return [r for r in rounds if r["verified_on"] == latest[r["dataset"]]]


def fetch_asset(url):
    return subprocess.check_output([
        "curl", "--fail", "--silent", "--show-error", "--location",
        "--proto", "=https", "--max-time", "20", "--max-filesize", str(16 * 1024 * 1024), "--", url,
    ])


def page_content(data):
    page = BeautifulSoup(data, "html.parser")
    main = page.select_one("main")
    canonical = page.select_one('link[rel="canonical"]')
    lang = page.html.get("lang") if page.html else None
    if not main or not canonical or not lang:
        raise ValueError("Incomplete archive page HTML")
    return lang, canonical["href"], main


def verify(url, root=ROOT):
    base = url.rstrip("/")
    rounds = latest_batches(load_verified_rounds(root / CONFIG.relative_to(ROOT)))
    for directory in ("auction-results", "auction-results/en"):
        for filename in ["index.html", "eauction.html", "personalized.html", "traditional.html", "feed.xml",
                         *(p.name for p in sorted((root / directory).glob("report-*.html"))), *(f"{r['id']}.html" for r in rounds)]:
            path = f"{directory}/{filename}"
            expected = (root / path).read_bytes()
            actual = fetch_asset(f"{base}/{path}")
            # Cloudflare can inject an analytics script outside the archive content.
            if filename.endswith(".html"):
                matches = page_content(actual) == page_content(expected)
            else:
                matches = actual == expected
            if not matches:
                raise ValueError(f"Published archive differs: {path}")

    published_sitemap = fetch_asset(f"{base}/sitemap.xml")
    if published_sitemap != (root / "sitemap.xml").read_bytes():
        raise ValueError("Published archive sitemap differs")
    for round_data in rounds:
        if pdf_url := eauction_pdf_url(round_data["source_url"]):
            path = urlsplit(pdf_url).path
            content = fetch_asset(f"{base}{path}")
            if hashlib.sha256(content).hexdigest() != round_data["source_sha256"]:
                raise ValueError(f"Published archive PDF differs: {path}")
    return len(rounds)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="https://plate.hk")
    args = parser.parse_args()
    try:
        count = verify(args.base_url)
    except (KeyError, OSError, ValueError, subprocess.CalledProcessError) as error:
        raise SystemExit(f"Auction archive publication check failed: {error}") from error
    print(f"Verified both live auction archive indexes, feeds, sitemap and {count} auction rounds.")
