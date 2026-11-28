"""Record the parsing results actually used by this run, including cache hits."""
from __future__ import annotations

import argparse
import json
import os
from contextlib import nullcontext
from pathlib import Path

from asset_copy import atomic_output_path
from trusted_sources import eauction_reference, eauction_pdf_url

ROOT = Path(__file__).resolve().parents[1]
RECEIPTS = ROOT / '.tmp/parse-receipts.jsonl'
BUILDERS = ('pvrm', 'tvrm', 'tvrm-recovery')


def valid_bundle(value: dict | None, kind: str, *, archive: bool = False) -> bool:
    keys = {'rows', 'is_lny', 'total_proceeds_hkd'} | ({'total_proceeds_raw'} if kind == 'pvrm' else {'auction_date', 'auction_date_label'})
    if not isinstance(value, dict) or not keys <= value.keys():
        return False
    if not isinstance(value['rows'], list) or not all(isinstance(row, dict) for row in value['rows']) or not isinstance(value['is_lny'], bool):
        return False
    required = ['single_line'] if archive else ['single_line', 'auction_date', 'pdf_url']
    for row in value['rows']:
        if not all(isinstance(row.get(key), str) and row[key].strip() for key in required):
            return False
        amount = row.get('amount_hkd')
        if amount is not None and (type(amount) is not int or amount < 0):
            return False
    total = value['total_proceeds_hkd']
    if total is not None and (type(total) is not int or total < 0):
        return False
    if kind == 'pvrm':
        return value['total_proceeds_raw'] is None or isinstance(value['total_proceeds_raw'], str)
    return (all(isinstance(value[key], str) for key in ['auction_date', 'auction_date_label'])
            and (not archive or not value['rows'] or bool(value['auction_date'])))


def capture_result(context: dict, version: str, sha256: str, value: dict | None, probe_id: str, output: Path | None = None, *, expected_nonempty: bool = False) -> None:
    output = output or RECEIPTS
    kind = context.get('kind', 'pvrm')
    url = context.get('pdf_url')
    filename = context.get('archive_filename')
    archive = (kind in ('physical', 'eauction') and isinstance(filename, str)
               and filename == Path(filename).name and filename.endswith('.pdf'))
    platform = eauction_reference(url or '')
    schema_valid = kind in ('pvrm', 'physical', 'eauction') and valid_bundle(value, kind, archive=archive)
    if schema_valid and (not archive or platform):
        schema_valid = all(row.get('pdf_url') == url or (
            platform and row.get('source_url') == url and row.get('pdf_url') == eauction_pdf_url(url)
        ) for row in value['rows'])
    record = {'probe_id': probe_id, 'run_id': os.environ.get('GITHUB_RUN_ID', 'local'),
              'url': url, 'sha256': sha256,
              'kind': kind, 'parser_version': version, 'context': context,
              'expected_nonempty': expected_nonempty,
              'schema_valid': schema_valid,
              'row_count': len(value.get('rows', [])) if isinstance(value, dict) and isinstance(value.get('rows'), list) else 0}
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open('a', encoding='utf-8') as stream:
        stream.write(json.dumps(record, ensure_ascii=False) + '\n')


def run_builder(name: str, *, reset: bool = False) -> int:
    probe = json.loads((ROOT / '.tmp/source-probe.json').read_text())
    prior = {}
    for kind, folder in [('pvrm', 'data'), ('physical', 'data/tvrm_physical'), ('eauction', 'data/tvrm_eauction')]:
        # Auction metadata may combine workbook and alternate-language rows.
        # Only rows actually attributed to this PDF establish its baseline.
        rows = ROOT / folder / 'results.slim.json'
        if rows.exists():
            for row in json.loads(rows.read_text()):
                if row.get('source_type') != 'xlsx_exact_dates':
                    url = row.get('source_url') if row.get('source_type') == 'eauction_platform' else row.get('pdf_url')
                    if url:
                        prior[(kind, url)] = True
    if reset:
        RECEIPTS.parent.mkdir(parents=True, exist_ok=True)
        RECEIPTS.write_text('')

    recovery = name == 'tvrm-recovery'
    previous_records = [json.loads(line) for line in RECEIPTS.read_text(encoding='utf-8').splitlines()] if recovery else []
    required = {(item['kind'], item['url']) for item in previous_records
                if item['kind'] != 'pvrm' and item['url'] and item['expected_nonempty']}
    prior.update(dict.fromkeys(required, True))
    recovered = set()

    def record(context, version, sha256, value):
        key = (context.get('kind', 'pvrm'), context.get('pdf_url'))
        if recovery:
            recovered.add(key)
        capture_result(context, version, sha256, value, probe['probe_id'], output,
                       expected_nonempty=prior.get(key, False))

    previous_verified = os.environ.get("PLATEHK_VERIFIED_BUILD")
    os.environ["PLATEHK_VERIFIED_BUILD"] = "1"
    try:
        with (atomic_output_path(RECEIPTS) if recovery else nullcontext(RECEIPTS)) as output:
            if name == 'pvrm':
                from build_dataset import build
            elif name == 'tvrm':
                from build_tvrm_dataset import build
            elif recovery:
                from parse_tvrm_pdfs import main as build

                output.write_text(''.join(json.dumps(item, ensure_ascii=False) + '\n'
                                          for item in previous_records if item['kind'] == 'pvrm'), encoding='utf-8')
            else:
                raise ValueError('Unknown PDF builder')
            status = build(on_parse=record)
            if recovery and (status != 0 or required - recovered):
                raise ValueError('SOURCE_PARSE_UNVERIFIED: TVRM recovery lacks current results for all previous PDF inputs')
            return status
    finally:
        if previous_verified is None:
            os.environ.pop("PLATEHK_VERIFIED_BUILD", None)
        else:
            os.environ["PLATEHK_VERIFIED_BUILD"] = previous_verified


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('builder', choices=BUILDERS)
    parser.add_argument('--reset', action='store_true')
    args = parser.parse_args()
    raise SystemExit(run_builder(args.builder, reset=args.reset))
