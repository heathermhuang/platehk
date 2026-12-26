#!/usr/bin/env python3
"""Independently compare curated HTML inputs with complete official PDF handouts.

Pass a directory containing <round-id>.pdf. This check neither downloads sources
nor changes the curated publication set.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from datetime import date
from pathlib import Path

if __package__:
    from ._vendor import pdfplumber
else:
    from _vendor import pdfplumber

from verified_auction_rounds import load_verified_rounds

TRADITIONAL_ROW = re.compile(
    r'(?P<special>\*)?\s*(?P<mark>(?:[A-Z]{1,2}\s+)?\d{1,4}|[A-Z]{1,2})\s+'
    r'(?P<amount>@?\d{1,3}(?:,\d{3})+|U/S)(?=\s|$)'
)


def record(mark: str, raw: str, page: int, special: bool = False) -> tuple:
    normalized = re.sub(r'\s+', '', mark)
    amount = None if raw == 'U/S' else int(raw.replace('@', '').replace(',', ''))
    status = 'unsold' if raw == 'U/S' else 'special_fee' if raw.startswith('@') else 'sold'
    return normalized, amount, status, page, special


def extract_records(path: Path, dataset: str) -> list[tuple]:
    records = []
    unsold_tokens = 0
    with pdfplumber.open(path) as doc:
        for page_number, page in enumerate(doc.pages, 1):
            if dataset == 'pvrm':
                # A separate raw-cell extraction checks the curated bbox-parser output.
                for table in page.extract_tables():
                    for row in table:
                        if len(row) != 3 or not row[0] or not row[2]:
                            continue
                        amount = re.sub(r'\s+', '', row[2])
                        if re.fullmatch(r'@?\d{1,3}(?:,\d{3})+', amount):
                            records.append(record(row[0], amount, page_number))
            else:
                text = page.extract_text() or ''
                # Missing an entire U/S row cannot be detected by proceeds alone.
                # Ignore the bilingual legend ("U/S: The mark is unsold...").
                unsold_tokens += len(re.findall(r'\bU/S\b(?!\s*[:：])', text))
                for line in text.splitlines():
                    matches = list(TRADITIONAL_ROW.finditer(line))
                    # Data rows have four/five cells; exclude dates, prose and footer fees.
                    if len(matches) != (4 if dataset == 'tvrm_eauction' else 5):
                        continue
                    for match in matches:
                        records.append(record(match['mark'], match['amount'], page_number, bool(match['special'])))
    if unsold_tokens != sum(row[2] == "unsold" for row in records):
        raise ValueError(f"Unreconciled unsold marks in {path.name}")
    return records


def handout_metadata(path: Path, start_date: str, end_date: str) -> tuple[int, int]:
    """Check the result header and return the page count and official proceeds."""
    with pdfplumber.open(path) as doc:
        page_text = [page.extract_text() or '' for page in doc.pages]
    if not page_text:
        raise ValueError(f"Empty handout: {path.name}")
    header = '\n'.join(page_text[0].splitlines()[:4])
    for day_value in (start_date, end_date):
        day = date.fromisoformat(day_value)
        chinese = f'{day.year}年{day.month}月{day.day}日'
        english = rf'\b0?{day.day}\s+{day:%B}\s+{day.year}\b'
        if chinese not in header and not re.search(english, header, re.I):
            raise ValueError(f"Auction dates do not match the source header: {path.name}")
    total = re.search(r'total (?:sale )?proceeds[^$]*\$([\d,]+)', '\n'.join(page_text), re.I)
    if not total:
        raise ValueError(f"Official proceeds missing: {path.name}")
    return len(page_text), int(total[1].replace(',', ''))


def verify(pdf_dir: Path) -> list[dict]:
    results = []
    for r in load_verified_rounds():
        path = pdf_dir / f"{r['id']}.pdf"
        if hashlib.sha256(path.read_bytes()).hexdigest() != r['source_sha256']:
            raise ValueError(f"Source changed: {r['id']}; review the complete handout before updating")
        actual = extract_records(path, r['dataset'])
        expected = [(re.sub(r'\s+', '', row['mark']), row['amount_hkd'], row['status'], row['page'], row['special_mark']) for row in r['rows']]
        if sorted(actual, key=lambda row: row[0]) != sorted(expected, key=lambda row: row[0]):
            raise ValueError(f"Mark/amount/disposition/page mismatch: {r['id']}")
        pages, proceeds = handout_metadata(path, r['start_date'], r['end_date'])
        if proceeds != r['official_proceeds_hkd']:
            raise ValueError(f"Official proceeds mismatch: {r['id']}")
        if pages != r['source_pages']:
            raise ValueError(f"Incomplete handout: {r['id']}")
        results.append({'round': r['id'], 'matched_records': len(actual), 'complete_pages': r['source_pages'], 'official_proceeds_hkd': r['official_proceeds_hkd'], 'source_sha256': r['source_sha256']})
    return results


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pdf-dir', type=Path, required=True)
    print(json.dumps(verify(parser.parse_args().pdf_dir), ensure_ascii=False, indent=2))
