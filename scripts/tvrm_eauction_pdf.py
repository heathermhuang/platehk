"""Parse online auction documents and reconcile official platform results."""

import re
from datetime import date
from pathlib import Path

from eauction_pdf import read_eauction_pdf_text
from trusted_sources import JANUARY_HANDOUT_DATE, JANUARY_HANDOUT_URL, eauction_pdf_url
from tvrm_pdf_content import (
    extract_eauction_range_label,
    extract_total_sale_proceeds,
    parse_eauction_text_rows,
)


def _range_start(date_label: str | None) -> str | None:
    match = re.search(r"(\d{4})年(\d{1,2})月(\d{1,2})日", date_label or "")
    if match:
        try:
            return date(*map(int, match.groups())).isoformat()
        except ValueError:
            return None
    return None


def validate_eauction_result(
    source_date: str, date_label: str | None, rows: list[dict], total: int | None
) -> None:
    if _range_start(date_label) != source_date:
        raise ValueError("SOURCE_PARSE_UNVERIFIED: E-Auction PDF dates differ from the published round")
    if not rows or total is None or sum(row["amount_hkd"] or 0 for row in rows) != total:
        raise ValueError("SOURCE_PARSE_UNVERIFIED: E-Auction rows do not reconcile to official proceeds")


def parse_eauction_document(
    pdf_path: Path,
    *,
    source_date: str,
    fallback_label: str,
    source_url: str,
    text: str | None = None,
) -> dict:
    if text is None:
        text = read_eauction_pdf_text(pdf_path)
    header_label = extract_eauction_range_label(text)
    if source_url == JANUARY_HANDOUT_URL:
        if _range_start(header_label) != JANUARY_HANDOUT_DATE:
            raise ValueError("SOURCE_PARSE_UNVERIFIED: archived January handout date differs from its verified header")
        source_date = JANUARY_HANDOUT_DATE
    date_label = header_label or fallback_label
    rows = [
        {"auction_date": source_date, **row, "pdf_url": source_url, "page": None}
        for row in parse_eauction_text_rows(text, include_unsold=True)
    ]
    total = extract_total_sale_proceeds(pdf_path)
    published_pdf_url = eauction_pdf_url(source_url)
    if published_pdf_url:
        validate_eauction_result(source_date, date_label, rows, total)
        for row in rows:
            row.update(
                pdf_url=published_pdf_url,
                source_url=source_url,
                source_format="pdf",
                source_type="td_handout" if source_url == JANUARY_HANDOUT_URL else "eauction_platform",
            )

    auction_date = source_date
    if source_date == "1970-01-01":
        auction_date = _range_start(date_label) or source_date
    return {
        "rows": rows,
        "auction_date": auction_date,
        "auction_date_label": date_label,
        "total_proceeds_hkd": total,
    }
