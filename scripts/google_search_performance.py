"""Read Plate.hk Search Analytics, keeping Google AI separate from web totals."""
from __future__ import annotations

import argparse
import csv
import json
import os
import subprocess
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo


ROOT = Path(__file__).resolve().parents[1]
PRIVATE = ROOT / ".private" / "seo-aeo"
PROPERTIES = ("sc-domain:plate.hk", "https://plate.hk/")
BANDS = {f"{start}-{start + 20}%" for start in range(0, 100, 20)}
SCOPES = {"web": "All web", "generativeAi": "Google AI (within web)"}
WINDOW = timedelta(days=28)


def token():
    supplied = os.environ.get("GSC_ACCESS_TOKEN", "").strip()
    if supplied:
        return supplied
    try:
        return subprocess.run(
            ["gcloud", "auth", "application-default", "print-access-token"],
            check=True, capture_output=True, text=True, timeout=30,
        ).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        raise ValueError("Google login unavailable. Provide read-only Search Console access.") from None


def google_query(site, access_token):
    if site not in PROPERTIES:
        raise ValueError("Expected the Plate.hk domain or URL-prefix property")
    endpoint = f"https://www.googleapis.com/webmasters/v3/sites/{quote(site, safe='')}/searchAnalytics/query"

    def query(payload):
        request = Request(endpoint, json.dumps(payload).encode(), headers={
            "Authorization": "Bearer " + access_token, "Content-Type": "application/json",
        })
        try:
            with urlopen(request, timeout=30) as response:
                result = json.load(response)
        except HTTPError as exc:
            raise ValueError(f"Search Console returned HTTP {exc.code} for {payload.get('scope', 'web')}") from None
        except URLError:
            raise ValueError("Search Console connection failed") from None
        return result.get("rows", [])

    return query


def query_groups(path, start, end):
    """Insights bands are manual evidence, not available from Search Analytics."""
    if not path.is_file():
        return None
    groups = []
    with path.open(encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            if (row["start"], row["end"]) != (str(start), str(end)):
                raise ValueError("Insights and current report windows differ")
            count = int(row["impressions"])
            band = row["band"].strip().replace("–", "-")
            if count < 0 or not row["group"].strip() or (band and (count <= 100 or band not in BANDS)):
                raise ValueError("Invalid query group or impression share band")
            groups.append({"name": row["group"].strip(), "impressions": count, "band": band or None})
    return groups or None


def collect(query, end):
    if end - 2 * WINDOW + timedelta(days=1) < date(2026, 5, 18):
        raise ValueError("Both windows must fall within the Google AI reporting period")
    report = {}
    for period, last in (("previous", end - WINDOW), ("current", end)):
        first = last - WINDOW + timedelta(days=1)
        block = report[period] = {"start": str(first), "end": str(last)}
        for scope in SCOPES:
            payload = {"type": "web", "dataState": "final", "startDate": str(first), "endDate": str(last)}
            if scope == "generativeAi":
                payload["scope"] = scope
            section = block[scope] = {}
            # Separate property aggregates prevent double counting links to multiple pages.
            for key, dimension, value in (("total", None, None), ("hk", "country", "hkg"),
                                          ("mobile", "device", "MOBILE"), ("pages", "page", None)):
                request = dict(payload)
                if value:
                    request["dimensionFilterGroups"] = [{"filters": [
                        {"dimension": dimension, "operator": "equals", "expression": value}
                    ]}]
                elif dimension:
                    request.update(dimensions=[dimension], rowLimit=25000)
                rows = query(request)
                if scope == "generativeAi" and any("position" in row for row in rows):
                    raise ValueError("Unexpected average position in AI response. Check API scope support.")
                if key == "pages":
                    section[key] = {row["keys"][0]: metrics(row) for row in rows}
                    section["page_limit_reached"] = len(rows) == request["rowLimit"]
                else:
                    section[key] = metrics(rows[0]) if rows else None
    return report


def metrics(row):
    return {key: row[key] for key in ("clicks", "impressions", "ctr")}


def display(stats):
    if not stats:
        return "unavailable"
    return f'{stats["clicks"]:,.0f} / {stats["impressions"]:,.0f} / {stats["ctr"]:.2%}'


def cell(value):
    return value.replace("|", "\\|").replace("\n", " ").replace("<", "&lt;").replace(">", "&gt;")


def markdown(report):
    previous, current = report["previous"], report["current"]
    lines = [
        "## Google Search performance", "",
        "Google AI is included in web totals. Each cell shows clicks / impressions / CTR.",
        "Missing rows are unavailable. Page impressions can overlap.", "",
        f'| Segment | {previous["start"]} to {previous["end"]} | {current["start"]} to {current["end"]} |',
        "|---|---:|---:|",
    ]
    for scope, label in SCOPES.items():
        before, after = previous[scope], current[scope]
        for key, segment in (("total", "All"), ("hk", "Hong Kong"), ("mobile", "Mobile")):
            lines.append(f"| {label} · {segment} | {display(before[key])} | {display(after[key])} |")
        for url, stats in sorted(after["pages"].items(), key=lambda pair: -pair[1]["impressions"])[:10]:
            lines.append(f'| {label} · {cell(url)} | {display(before["pages"].get(url))} | {display(stats)} |')
    lines.extend(["", "### Google AI query groups", ""])
    if not report.get("groups"):
        lines.append("Insights data unavailable. No impression share inferred.")
    for group in report.get("groups") or []:
        lines.append(f'- {cell(group["name"])} · {group["impressions"]:,} impressions · {group["band"] or "share unavailable"}')
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--end", type=date.fromisoformat)
    parser.add_argument("--property", choices=PROPERTIES, default=PROPERTIES[0])
    args = parser.parse_args()
    today = datetime.now(ZoneInfo("America/Los_Angeles")).date()
    end = args.end or today - timedelta(days=3)
    if end >= today:
        raise ValueError("Use a completed Search Console reporting day")
    folder = PRIVATE / str(end)
    output = folder / "google-search.json"
    summary = folder / "google-search.md"
    if output.exists() or summary.exists():
        raise ValueError("This window has already been collected. Preserve the original report.")
    groups = query_groups(folder / "google-ai-groups.csv", end - WINDOW + timedelta(days=1), end)
    report = collect(google_query(args.property, token()), end)
    report.update(property=args.property, groups=groups)
    if not report["current"]["web"]["total"]:
        raise ValueError("No current web data. Check the selected property and reporting dates.")
    rendered = markdown(report)
    folder.mkdir(parents=True, exist_ok=True)
    with output.open("x", encoding="utf-8") as handle:
        json.dump(report, handle, ensure_ascii=False, indent=2)
    with summary.open("x", encoding="utf-8") as handle:
        handle.write(rendered)
    print(f"Private Google Search comparison saved in {folder}")
    return 0


if __name__ == "__main__":
    os.umask(0o077)
    try:
        sys.exit(main())
    except (OSError, KeyError, ValueError, csv.Error) as exc:
        sys.exit(f"Google Search report unavailable: {exc}")
