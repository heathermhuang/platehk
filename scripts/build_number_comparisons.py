#!/usr/bin/env python3
"""Render bilingual number comparisons from the canonical auction results."""
from __future__ import annotations

import html
import json
import re
from datetime import date
from pathlib import Path
from urllib.parse import urlencode, urlsplit

if __package__:
    from .auction_outcomes import is_td_pdf, status
    from .auction_search import row_search_key
    from .auction_page_format import SITE, choose, link, money
else:
    from auction_outcomes import is_td_pdf, status
    from auction_search import row_search_key
    from auction_page_format import SITE, choose, link, money


ROOT = Path(__file__).resolve().parents[1]
NUMBERS = ("8899", "8800", "8888")
TRADITIONAL = {"tvrm_physical", "tvrm_eauction"}
MIN_SAMPLE = 5
MARK_PATTERN = re.compile(r"([A-Z]{2})([1-9][0-9]{0,3})")
ARCHIVE_PATTERN = re.compile(r"/auction-sources/(?:td/[0-9a-f]{64}|eauction/[0-9]{4}-[0-9]{2}-[0-9]{2})\.pdf")
WORKBOOK_PATTERN = re.compile(r"/data/TVRM%20auction%20result%20%28[0-9]{4}-[0-9]{4}%29\.xlsx")


def page_path(lang="zh"):
    directory = "/plates/compare/en/" if lang == "en" else "/plates/compare/"
    return directory + "-".join(NUMBERS) + ".html"


def sale_source(row):
    """Use TD documents and their existing Plate.hk archives and workbook exports."""
    url = row.get("pdf_url") or row.get("source_url") or ""
    if is_td_pdf(url):
        return url
    parts = urlsplit(url)
    if parts.query or parts.fragment:
        return ""
    if parts.scheme == "https" and parts.netloc == "plate.hk" and ARCHIVE_PATTERN.fullmatch(parts.path):
        return parts.path
    if (url.startswith("./data/") and row.get("source_format") == "xlsx"
            and WORKBOOK_PATTERN.fullmatch(parts.path[1:])):
        return parts.path[1:]
    return ""


def select_sales(rows, start, end):
    latest = {number: {} for number in NUMBERS}
    for row in rows:
        mark = row_search_key(row)
        match = MARK_PATTERN.fullmatch(mark)
        if not match or match[2] not in latest:
            continue
        prefix, number = match.groups()
        if prefix in {"HK", "XX"} or prefix[0] == prefix[1] or row.get("dataset_key") not in TRADITIONAL:
            continue
        day, amount = row.get("auction_date") or "", row.get("amount_hkd")
        if (not start <= day <= end or row.get("year_range") or row.get("date_precision") == "year_range"
                or status(row) != "sold" or type(amount) is not int or amount <= 0):
            continue
        source = sale_source(row)
        if not source:
            continue
        previous = latest[number].get(mark)
        if previous is None or day > previous["auction_date"]:
            latest[number][mark] = {**row, "source": source, "display_mark": f"{prefix} {number}"}
    return {
        number: sorted(samples.values(), key=lambda row: (row["auction_date"], row["display_mark"]), reverse=True)
        for number, samples in latest.items()
    }


def read_comparison(data):
    manifest = json.loads((data / "issues.manifest.json").read_text(encoding="utf-8"))
    issues = [issue for issue in manifest["issues"]
              if issue["dataset_key"] in TRADITIONAL and not issue.get("year_range")
              and issue.get("date_precision") != "year_range"]
    end = date.fromisoformat(max(issue["auction_date"] for issue in issues))
    start = end.replace(year=end.year - 3, day=28 if (end.month, end.day) == (2, 29) else end.day)
    start_day, end_day = start.isoformat(), end.isoformat()

    def rows():
        for issue in issues:
            if start_day <= issue["auction_date"] <= end_day:
                document = json.loads((data / issue["file"]).read_text(encoding="utf-8"))
                yield from document if isinstance(document, list) else document["rows"]

    return start_day, end_day, select_sales(rows(), start_day, end_day)


def quartiles(rows):
    if len(rows) < MIN_SAMPLE:
        return None
    amounts = sorted(row["amount_hkd"] for row in rows)
    result = []
    for numerator in (1, 2, 3):
        index, remainder = divmod((len(amounts) - 1) * numerator, 4)
        weighted = amounts[index] * (4 - remainder) + amounts[min(index + 1, len(amounts) - 1)] * remainder
        result.append((weighted + 2) // 4)
    return result


def sample_link(row, lang):
    source = row["source"]
    if source.endswith(".xlsx"):
        return link(source, choose("運輸署工作簿", "TD workbook", lang))
    page = row.get("page")
    if type(page) is int and page > 0:
        return link(f"{source}#page={page}", choose(f"官方 PDF 第 {page} 頁", f"Official PDF p. {page}", lang))
    return link(source, choose("官方 PDF", "Official PDF", lang))


def sample_table(number, rows, lang):
    heading = choose(f"{number} 的成交紀錄", f"{number} sample sales", lang)
    if not rows:
        body = f"<p>{choose('這段期間沒有符合條件的成交。', 'No sales qualified in this period.', lang)}</p>"
    else:
        headings = (("車牌", "Plate"), ("拍賣日期", "Auction date"), ("成交價", "Sale price"), ("來源", "Source"))
        headers = "".join(f'<th scope="col">{choose(zh, en, lang)}</th>' for zh, en in headings)
        entries = []
        for row in rows:
            query = urlencode({"q": row["display_mark"], "lang": lang})
            entries.append(
                f'<tr><th scope="row">{link("/plate.html?" + query, row["display_mark"])}</th>'
                f'<td><time datetime="{row["auction_date"]}">{row["auction_date"]}</time></td>'
                f'<td>{money(row["amount_hkd"])}</td><td>{sample_link(row, lang)}</td></tr>'
            )
        body = (f'<div class="auction-table-wrap"><table aria-labelledby="sample-{number}">'
                f'<thead><tr>{headers}</tr></thead><tbody>{"".join(entries)}</tbody></table></div>')
    return f'<section aria-labelledby="sample-{number}"><h2 id="sample-{number}">{heading}</h2>{body}</section>'


def render(lang, start, end, groups):
    other = "zh" if lang == "en" else "en"
    language = choose("zh-HK", "en", lang)
    heading = choose("8899、8800、8888 車牌成交價比較", "8899 vs 8800 vs 8888 plate prices", lang)
    description = choose(
        "比較香港一般雙字母字首車牌 8899、8800 及 8888 的拍賣成交中位數、價格區間與原始來源。",
        "Compare Hong Kong auction prices for 8899, 8800 and 8888 with standard two-letter prefixes. See medians, price ranges and source-linked sales.",
        lang,
    )
    links = " ".join([
        link(f"/prices.html?lang={lang}", choose("查歷史成交價", "Price history", lang)),
        link(f"/listings.html?lang={lang}", choose("現時放售", "Current listings", lang)),
        link(f"/auctions.html?lang={lang}", choose("即將舉行的拍賣", "Upcoming auctions", lang)),
        link(page_path(other), "繁體中文" if other == "zh" else "English",
             hreflang="zh-HK" if other == "zh" else "en", lang="zh-HK" if other == "zh" else "en"),
    ])
    overview = []
    for number, rows in groups.items():
        summary = quartiles(rows)
        median = money(summary[1]) if summary else "—"
        price_range = f"{money(summary[0])}–{money(summary[2])}" if summary else choose("樣本不足", "Too few sales", lang)
        overview.append(
            f'<tr><th scope="row">{link(f"#sample-{number}", number)}</th><td>{len(rows)}</td>'
            f'<td>{median}</td><td>{price_range}</td></tr>'
        )
    labels = (("完整數字", "Number"), ("不同車牌數", "Distinct plates"),
              ("中位數", "Median"), ("中間 50%", "Middle 50%"))
    headers = "".join(f'<th scope="col">{choose(zh, en, lang)}</th>' for zh, en in labels)
    lookup = choose("成交價一覽", "Auction prices at a glance", lang)
    coverage = choose("一般雙字母字首車牌近三年的拍賣成交。", "Three years of auction sales for standard two-letter prefixes.", lang)
    numeric = link("/plates/8888.html?lang=en" if lang == "en" else "/plates/8888.html", choose("純數字車牌 8888", "number-only plate 8888", lang))
    distinction = choose(f'{numeric} 的獨立拍賣紀錄不計入以下雙字母字首統計。',
                         f'The {numeric} has its own auction history and is excluded from these two-letter comparisons.', lang)
    methodology = choose("如何選取成交？", "How were sales selected?", lang)
    explanation = choose(
        "三組均採用同一個三年期間，以最新傳統車牌拍賣日期為基準。只納入完整數字相同、具兩個不同字母字首的傳統車牌成交，並排除 HK、XX、純數字和自訂車牌。每個車牌只取最近一筆有確實日期及官方來源的成交。未售出、特別費用分配及未核實結果均不納入。",
        "All groups use the same three-year window, ending on the latest traditional auction date in our data. Each plate contributes its latest exact-dated sale with an official source. The complete number must match and the prefix must have two different letters. The sample excludes HK, XX, number-only and personalized marks, unsold lots, special-fee allocations and unverified outcomes.",
        lang,
    )
    interpretation = choose(
        "中間 50% 為第 25 至第 75 百分位。每組至少要有五個不同車牌才顯示中位數和區間。這些是歷史拍賣成交價，現時叫價請查閱放售。",
        "The middle 50% runs from the 25th to the 75th percentile. A group needs five distinct plates to show a median and range. For current asking prices, browse listings.",
        lang,
    )
    return f'''<!doctype html>
<html lang="{language}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{heading} | Plate.hk</title>
<meta name="description" content="{html.escape(description, quote=True)}">
<link rel="canonical" href="{SITE + page_path(lang)}">
<link rel="alternate" hreflang="zh-HK" href="{SITE + page_path()}">
<link rel="alternate" hreflang="en" href="{SITE + page_path("en")}">
<link rel="stylesheet" href="/assets/ledger.css?v=20260915-01">
<link rel="stylesheet" href="/assets/auction-results.css?v=20261224-01">
</head><body class="auction-page auction-comparison">
<a class="auction-skip" href="#main-content">{choose("跳至內容", "Skip to content", lang)}</a>
<header class="auction-header"><a class="auction-brand" href="/?lang={lang}">Plate.hk</a><nav aria-label="{choose("車牌查詢", "Plate tools", lang)}">{links}</nav></header>
<main id="main-content">
<h1>{heading}</h1>
<p>{coverage} {distinction}</p>
<p class="auction-kicker"><time datetime="{start}">{start}</time> — <time datetime="{end}">{end}</time></p>
<div class="auction-table-wrap"><table>
<caption>{lookup}</caption>
<thead><tr>{headers}</tr></thead><tbody>{"".join(overview)}</tbody>
</table></div>
{"".join(sample_table(number, rows, lang) for number, rows in groups.items())}
<section aria-labelledby="method"><h2 id="method">{methodology}</h2><p>{explanation}</p><p>{interpretation}</p></section>
</main>
<footer class="auction-footer">{link("/auction-results/en/index.html" if lang == "en" else "/auction-results/index.html", choose("已核對拍賣結果", "Verified auction results", lang))} · {link(f"/about.html?lang={lang}", choose("Plate.hk 資料來源", "Plate.hk data sources", lang))}</footer>
</body></html>
'''


def build(target=ROOT, data=ROOT / "data/all"):
    start, end, groups = read_comparison(data)
    entries = []
    for lang in ("zh", "en"):
        path = page_path(lang)
        output = target / path.lstrip("/")
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(render(lang, start, end, groups), encoding="utf-8")
        entries.append({"href": path, "lastmod": end})
    return entries


if __name__ == "__main__":
    build()
