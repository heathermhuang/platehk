#!/usr/bin/env python3
from __future__ import annotations

import json
import re
import warnings
from collections.abc import Iterator
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional
from urllib.parse import quote, unquote, urljoin, urlsplit, urlunsplit

from bs4 import BeautifulSoup
from asset_copy import atomic_output_path
from auction_event_rules import ESTIMATED_REGISTRATION_SOURCE, HK_TIMEZONE, HK_TZ, pvrm_recurring_window
from trusted_sources import EVENT_HOSTS, read_source, trusted_url


ROOT = Path(__file__).resolve().parents[1]
DATA_PATH = ROOT / "data" / "events.json"
BASE_URL = "https://www.td.gov.hk"
MAIN_EN_URL = f"{BASE_URL}/en/public_services/vehicle_registration_mark_n/ca/index.html"
MAIN_ZH_URL = f"{BASE_URL}/tc/public_services/vehicle_registration_mark_n/ca/index.html"
EAUCTION_URL_EN = "https://e-auction.td.gov.hk/en"
EAUCTION_URL_ZH = "https://e-auction.td.gov.hk/tc"

MONTH_EN = {
    "january": 1,
    "february": 2,
    "march": 3,
    "april": 4,
    "may": 5,
    "june": 6,
    "july": 7,
    "august": 8,
    "september": 9,
    "october": 10,
    "november": 11,
    "december": 12,
}


def normalize_space(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


def normalize_url(url: str) -> str:
    parts = urlsplit(url)
    path = quote(unquote(parts.path), safe="/%")
    query = quote(unquote(parts.query), safe="=&%")
    return urlunsplit((parts.scheme, parts.netloc, path, query, parts.fragment))


def request_html(url: str) -> str:
    return read_source(normalize_url(url), hosts=EVENT_HOSTS).decode("utf-8", errors="replace")


def hk_datetime(year: int, month: int, day: int, hour: int = 0, minute: int = 0, second: int = 0) -> datetime:
    return datetime(year, month, day, hour, minute, second, tzinfo=HK_TZ)


def iso_hk(dt: datetime) -> str:
    return dt.isoformat(timespec="seconds")


def month_number(name: str) -> int:
    value = MONTH_EN.get((name or "").lower())
    if not value:
        raise ValueError(f"unknown month: {name}")
    return value


def parse_eauction_noon_range(text: str) -> Optional[tuple[datetime, datetime]]:
    m = re.search(
        r"\b(\d{1,2})\s+([A-Za-z]+)\s+noon(?:\s+(20\d{2}))?\s+to\s+(\d{1,2})\s+([A-Za-z]+)\s+noon\s+(20\d{2})\b",
        text or "",
        re.IGNORECASE,
    )
    if not m:
        return None
    d1, m1, y1, d2, m2, y2 = m.groups()
    try:
        start = hk_datetime(int(y1 or y2), month_number(m1), int(d1), 12)
        end = hk_datetime(int(y2), month_number(m2), int(d2), 12)
    except ValueError:
        return None
    return (start, end) if start < end else None


def parse_eauction_noon_range_zh(text: str) -> Optional[tuple[datetime, datetime]]:
    match = re.search(
        r"(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*中午"
        r"(?:\s*12\s*時(?:正)?)?\s*至\s*"
        r"(?:(20\d{2})\s*年\s*)?(?:(\d{1,2})\s*月\s*)?(\d{1,2})\s*日\s*中午",
        text,
    )
    if not match:
        return None
    y1, m1, d1, y2, m2, d2 = match.groups()
    start_year, start_month = int(y1), int(m1)
    end_month = int(m2 or m1)
    end_year = int(y2) if y2 else start_year + (end_month < start_month)
    try:
        start = hk_datetime(start_year, start_month, int(d1), 12)
        end = hk_datetime(end_year, end_month, int(d2), 12)
    except ValueError:
        return None
    return (start, end) if start < end else None


def eauction_window_label_zh(start: datetime, end: datetime) -> str:
    return f"{zh_date(start)}中午12時至{zh_date(end)}中午12時"


def parse_physical_session(text: str) -> Optional[tuple[datetime, datetime, str]]:
    m = re.search(r"\b(\d{1,2})\s+([A-Za-z]+)\s+(20\d{2})\s+(morning|afternoon)\b", text or "", re.IGNORECASE)
    if not m:
        return None
    day, month_name, year, session = m.groups()
    session = session.lower()
    if session == "morning":
        start = hk_datetime(int(year), month_number(month_name), int(day), 0)
        end = hk_datetime(int(year), month_number(month_name), int(day), 12, 59, 59)
    else:
        start = hk_datetime(int(year), month_number(month_name), int(day), 12)
        end = hk_datetime(int(year), month_number(month_name), int(day), 23, 59, 59)
    return start, end, session


def parse_physical_date(text: str) -> Optional[tuple[datetime, datetime]]:
    m = re.search(r"\b(\d{1,2})\s+([A-Za-z]+)\s+(20\d{2})\b", text or "", re.IGNORECASE)
    if not m:
        return None
    day, month_name, year = m.groups()
    start = hk_datetime(int(year), month_number(month_name), int(day), 0)
    end = hk_datetime(int(year), month_number(month_name), int(day), 23, 59, 59)
    return start, end


def zh_date(dt: datetime) -> str:
    return f"{dt.year}年{dt.month}月{dt.day}日"


def en_date(dt: datetime) -> str:
    return f"{dt.day} {dt.strftime('%B')} {dt.year}"


def absolute_url(href: str) -> str:
    if (href or "").strip().lower().startswith("javascript:"):
        return ""
    try:
        return trusted_url(normalize_url(urljoin(BASE_URL, href or "")), EVENT_HOSTS)
    except ValueError:
        return ""


def pdf_signature(href: str) -> str:
    path = urlsplit(absolute_url(href)).path.rsplit("/", 1)[-1]
    signature = unquote(path).lower()
    signature = re.sub(r"\.(eng|chin|chi)(?=\.pdf$)", "", signature)
    signature = re.sub(r"_(eng|chin|chi)(?=\.pdf$)", "", signature)
    signature = re.sub(r"[ _]+", "", signature)
    return signature


def event_id(kind: str, start: datetime, suffix: str = "") -> str:
    tail = f"-{suffix}" if suffix else ""
    return f"{kind}-{start.date().isoformat()}{tail}"


def make_event(
    *,
    kind: str,
    start: datetime,
    end: datetime,
    source_page_url_en: str,
    source_page_url_zh: str,
    source_text_en: str,
    source_url_en: str,
    source_url_zh: Optional[str] = None,
    action_url_en: Optional[str] = None,
    action_url_zh: Optional[str] = None,
    date_label_en: Optional[str] = None,
    date_label_zh: Optional[str] = None,
    suffix: str = "",
    meta: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    if end <= start:
        raise ValueError(f"Invalid auction event range for {kind}")
    return {
        "id": event_id(kind, start, suffix),
        "type": kind,
        "start_at": iso_hk(start),
        "end_at": iso_hk(end),
        "date_label_en": date_label_en or f"{en_date(start)} to {en_date(end)}",
        "date_label_zh": date_label_zh or f"{zh_date(start)}至{zh_date(end)}",
        "source_page_url_en": source_page_url_en,
        "source_page_url_zh": source_page_url_zh,
        "source_url_en": source_url_en,
        "source_url_zh": source_url_zh or source_url_en,
        "action_url_en": action_url_en,
        "action_url_zh": action_url_zh,
        "source_text_en": source_text_en,
        "meta": meta or {},
    }


def scrape_application_links(soup: BeautifulSoup) -> dict[str, str]:
    out: dict[str, str] = {}
    for a in soup.find_all("a", href=True):
        href = a["href"].strip()
        lower = href.lower()
        if "pvrm_application" in lower or '/opvrmba/aanfa/' in lower:
            out["pvrm"] = absolute_url(href)
        elif "tvrm_application" in lower or '/otvrmba/' in lower:
            out["tvrm"] = absolute_url(href)
    return out


def pvrm_registration_event(now: datetime, app_links_en: dict[str, str], app_links_zh: dict[str, str]) -> dict[str, Any]:
    start, end = pvrm_recurring_window(now)
    source_text = "Computed from the recurring January, May and September PVRM application windows linked from the TD auction overview."

    return make_event(
        kind="pvrm_registration",
        start=start,
        end=end,
        source_page_url_en=MAIN_EN_URL,
        source_page_url_zh=MAIN_ZH_URL,
        source_text_en=source_text,
        source_url_en=app_links_en.get("pvrm") or MAIN_EN_URL,
        source_url_zh=app_links_zh.get("pvrm") or MAIN_ZH_URL,
        date_label_en=f"{en_date(start)} to {en_date(end)}",
        date_label_zh=f"{zh_date(start)}至{zh_date(end)}",
        meta={"source": ESTIMATED_REGISTRATION_SOURCE},
    )


def classify_coming_link(text: str, href: str) -> Optional[tuple[str, str]]:
    haystack = f"{text} {unquote(href or '')}".lower()
    if "e-auction" in haystack:
        return "tvrm_eauction", ""
    session = ""
    if "morning" in haystack or "上午" in haystack:
        session = "morning"
    elif "afternoon" in haystack or "下午" in haystack:
        session = "afternoon"
    if "pvrm" in haystack or "personalized" in haystack or "自訂" in haystack:
        return "pvrm_physical", session
    if "tvrm" in haystack or "traditional" in haystack or "傳統" in haystack:
        return "tvrm_physical", session
    return None


def scrape_coming_link_records(soup: BeautifulSoup) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for a in soup.find_all("a", href=True):
        text = normalize_space(a.get_text(" ", strip=True))
        href = a["href"].strip()
        if not text or ".pdf" not in href.lower() or not any(folder in href.lower() for folder in ('content_4802', 'content_5419')):
            continue
        row = a.find_parent('tr')
        if row:
            text = normalize_space(row.get_text(' ', strip=True))
        classified = classify_coming_link(text, href)
        if not classified:
            continue
        kind, session_hint = classified
        abs_url = absolute_url(href)
        if not abs_url:
            continue
        eauction_range = parse_eauction_noon_range(text) if kind == "tvrm_eauction" else None
        session_parsed = parse_physical_session(text) if kind != "tvrm_eauction" else None
        date_parsed = None
        session = session_hint
        start = None
        end = None
        if session_parsed:
            start, end, session = session_parsed
        else:
            date_parsed = parse_physical_date(text) if kind != "tvrm_eauction" else None
            if date_parsed:
                start, end = date_parsed
                if session_hint == 'morning':
                    end = start.replace(hour=12, minute=59, second=59)
                elif session_hint == 'afternoon':
                    start = start.replace(hour=12)
            elif eauction_range:
                start, end = eauction_range
        out.append(
            {
                "kind": kind,
                "session": session,
                "text": text,
                "url": abs_url,
                "signature": pdf_signature(href),
                "start": start,
                "end": end,
            }
        )
    return out


def online_auction_table_rows(soup: BeautifulSoup) -> Iterator[str]:
    for table in soup.find_all("table"):
        if table.find("a", href=re.compile(r"^https://e-auction\.td\.gov\.hk/")):
            for row in table.find_all("tr"):
                cell = row.find("td")
                if cell:
                    yield normalize_space(cell.get_text(" ", strip=True))


def scrape_coming_auction_events(now: datetime, soup_en: BeautifulSoup, soup_zh: BeautifulSoup) -> list[dict[str, Any]]:
    zh_records = scrape_coming_link_records(soup_zh)
    events: list[dict[str, Any]] = []

    for record in scrape_coming_link_records(soup_en):
        kind_from_link = record["kind"]
        start = record["start"]
        end = record["end"]
        session = record["session"]
        text = record["text"]
        abs_url = record["url"]
        if not start or not end:
            continue
        zh = next(
            (
                candidate
                for candidate in zh_records
                if candidate["kind"] == kind_from_link
                and candidate["signature"] == record["signature"]
            ),
            None,
        )

        if kind_from_link == "tvrm_eauction":
            events.append(
                make_event(
                    kind="tvrm_eauction",
                    start=start,
                    end=end,
                    source_page_url_en=MAIN_EN_URL,
                    source_page_url_zh=MAIN_ZH_URL,
                    source_text_en=text,
                    source_url_en=abs_url,
                    source_url_zh=(zh or {}).get("url") or abs_url,
                    action_url_en=EAUCTION_URL_EN,
                    action_url_zh=EAUCTION_URL_ZH,
                    date_label_en=text,
                    date_label_zh=(zh or {}).get("text") or eauction_window_label_zh(start, end),
                    meta={"source": "td_coming_auction"},
                )
            )
            continue

        session_zh = "上午" if session == "morning" else "下午"
        events.append(
            make_event(
                kind=kind_from_link,
                start=start,
                end=end,
                source_page_url_en=MAIN_EN_URL,
                source_page_url_zh=MAIN_ZH_URL,
                source_text_en=text,
                source_url_en=abs_url,
                source_url_zh=(zh or {}).get("url") or abs_url,
                date_label_en=text,
                date_label_zh=(zh or {}).get("text") or (f"{zh_date(start)}{session_zh}" if session else zh_date(start)),
                suffix=session,
                meta={"source": "td_coming_auction", **({"session": session} if session else {})},
            )
        )

    # The new schedule publishes online windows as table rows, with one shared action link.
    labels = {}
    for language, soup, parse in (("en", soup_en, parse_eauction_noon_range),
                                  ("zh", soup_zh, parse_eauction_noon_range_zh)):
        for text in online_auction_table_rows(soup):
            window = parse(text)
            if not window:
                raise ValueError(f"Invalid auction event range for tvrm_eauction ({language}): {text}")
            start, end = window
            if start in labels and labels[start]["end"] != end:
                raise ValueError(f"Conflicting auction event identity: {start}")
            labels.setdefault(start, {"end": end})[language] = text

    ordered = sorted(labels)
    for previous, current in zip(ordered, ordered[1:]):
        if current < labels[previous]["end"]:
            raise ValueError(f"Conflicting official e-auction windows: {previous} and {current}")

    for start, row in labels.items():
        end = row["end"]
        if "en" not in row or "zh" not in row:
            warnings.warn(f"Unmatched official e-auction window: {start} to {end}", RuntimeWarning)
        text = row.get("en") or f"{start.day} {start:%B} noon {start.year} to {end.day} {end:%B} noon {end.year}"
        events.append(make_event(
            kind='tvrm_eauction', start=start, end=end,
            source_page_url_en=MAIN_EN_URL, source_page_url_zh=MAIN_ZH_URL,
            source_text_en=text, source_url_en=MAIN_EN_URL, source_url_zh=MAIN_ZH_URL,
            action_url_en=EAUCTION_URL_EN, action_url_zh=EAUCTION_URL_ZH,
            date_label_en=text,
            date_label_zh=row.get("zh") or eauction_window_label_zh(start, end),
            meta={'source': 'td_coming_auction'},
        ))
    return dedupe_events([event for event in events if datetime.fromisoformat(event["end_at"]) >= now])


def dedupe_events(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[tuple[str, str, str]] = set()
    identities: dict[str, tuple[str, str, str]] = {}
    out: list[dict[str, Any]] = []
    for event in sorted(events, key=lambda item: (item["start_at"], item["type"], item["id"])):
        key = (event["type"], event["start_at"], event["end_at"])
        if identities.setdefault(event["id"], key) != key:
            raise ValueError(f"Conflicting auction event identity: {event['id']}")
        if key in seen:
            continue
        seen.add(key)
        out.append(event)
    return out


def build_events(now: Optional[datetime] = None) -> dict[str, Any]:
    now = now or datetime.now(HK_TZ)
    html_en = request_html(MAIN_EN_URL)
    html_zh = request_html(MAIN_ZH_URL)
    soup_en = BeautifulSoup(html_en, "html.parser")
    soup_zh = BeautifulSoup(html_zh, "html.parser")
    app_links_en = scrape_application_links(soup_en)
    app_links_zh = scrape_application_links(soup_zh)

    events = [pvrm_registration_event(now, app_links_en, app_links_zh)]
    events.extend(scrape_coming_auction_events(now, soup_en, soup_zh))
    return {
        "schema_version": 1,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "timezone": HK_TIMEZONE,
        "source_urls": [MAIN_EN_URL, MAIN_ZH_URL],
        "events": dedupe_events(events),
    }


def main() -> int:
    payload = build_events()
    if DATA_PATH.exists():
        try:
            previous = json.loads(DATA_PATH.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            previous = None
        if isinstance(previous, dict) and not any(e["type"] == "tvrm_eauction" for e in payload["events"]):
            if any(e.get("type") == "tvrm_eauction" for e in previous.get("events", [])):
                raise ValueError("All official e-auction windows disappeared, retaining the previous feed")
        if isinstance(previous, dict) and {k:v for k,v in previous.items() if k != "generated_at"} == {k:v for k,v in payload.items() if k != "generated_at"}:
            payload["generated_at"] = previous.get("generated_at", payload["generated_at"])
    with atomic_output_path(DATA_PATH) as pending:
        pending.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {DATA_PATH} with {len(payload['events'])} events")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
