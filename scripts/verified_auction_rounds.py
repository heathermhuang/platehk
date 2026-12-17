"""Load and validate the archive of verified Transport Department handouts."""

from __future__ import annotations

import json
import re
from datetime import date
from functools import cache
from pathlib import Path
from urllib.parse import urlparse

CONFIG = Path(__file__).resolve().parents[1] / 'config' / 'auction_result_pages.json'
HANDOUT_STATUSES = ('sold', 'special_fee', 'unsold')
SPECIAL_FEES_HKD = {'pvrm': 5000, 'tvrm_physical': 1000, 'tvrm_eauction': 1000}


def eauction_reference(url: str) -> dict | None:
    """Accept only the canonical, date-bound TD platform reference."""
    match = re.fullmatch(
        r"https://e-auction\.td\.gov\.hk/en/auctions/history\?result=([1-9][0-9]{0,8})&date=([0-9]{4}-[0-9]{2}-[0-9]{2})",
        url,
    )
    if not match:
        return None
    try:
        day = date.fromisoformat(match[2])
    except ValueError:
        return None
    return {"id": int(match[1]), "date": day.isoformat()}


def load_verified_rounds(path: Path = CONFIG) -> list[dict]:
    payload = json.loads(path.read_text(encoding='utf-8'))
    if payload['schema_version'] != 1:
        raise ValueError('Unsupported auction page schema')
    rounds = payload['rounds']
    if not rounds or len({r['id'] for r in rounds}) != len(rounds):
        raise ValueError('Missing or duplicate auction rounds')
    for r in rounds:
        if r['dataset'] not in SPECIAL_FEES_HKD or r['id'] != f"{r['dataset']}-{r['start_date']}":
            raise ValueError('Invalid auction identity')
        if date.fromisoformat(r['start_date']) > date.fromisoformat(r['end_date']):
            raise ValueError('Reversed auction date range')
        if date.fromisoformat(r['verified_on']) < date.fromisoformat(r['end_date']):
            raise ValueError('Verification predates auction end')
        url = urlparse(r['source_url'])
        reference = eauction_reference(r['source_url'])
        if reference:
            if r['dataset'] != 'tvrm_eauction' or reference['date'] != r['start_date']:
                raise ValueError('E-Auction reference differs from verified round')
        elif url.scheme != 'https' or url.netloc != 'www.td.gov.hk' or not url.path.lower().endswith('.pdf'):
            raise ValueError('An official Transport Department result PDF is required')
        if not re.fullmatch(r'[a-f0-9]{64}', r['source_sha256']):
            raise ValueError('Missing source document hash')
        rows = r['rows']
        if not rows or len({re.sub(r'\s+', '', row['mark']) for row in rows}) != len(rows):
            raise ValueError('Missing or duplicate marks')
        for row in rows:
            if not re.fullmatch(r'[A-Z0-9 ]{1,16}', row['mark']) or row['status'] not in HANDOUT_STATUSES:
                raise ValueError('Invalid mark or disposition')
            if type(row['page']) is not int or not 1 <= row['page'] <= r['source_pages']:
                raise ValueError('Invalid source page')
            if type(row['special_mark']) is not bool:
                raise ValueError('Invalid special-mark flag')
            amount = row['amount_hkd']
            if row['status'] == 'unsold':
                if amount is not None:
                    raise ValueError('An unsold mark cannot have a sale amount')
            elif type(amount) is not int or amount <= 0:
                raise ValueError('A priced result must have a positive HKD amount')
            if row['status'] == 'special_fee' and amount != SPECIAL_FEES_HKD[r['dataset']]:
                raise ValueError('Special fee differs from the verified handout footnote')
        if sum(row['amount_hkd'] or 0 for row in rows) != r['official_proceeds_hkd']:
            raise ValueError(f"Source proceeds do not reconcile: {r['id']}")
    return sorted(rounds, key=lambda r: (r['start_date'], r['dataset']), reverse=True)


@cache
def physical_coverage_start() -> str:
    # Earlier, mixed layouts retain the existing individually reviewed backfills.
    return min(r["start_date"] for r in load_verified_rounds() if r["dataset"] == "tvrm_physical")
