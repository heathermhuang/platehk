"""Refresh only observer-verified PDF changes and publish the actual parsed-input catalog."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

import build_dataset
import build_tvrm_dataset
from asset_copy import atomic_output_path
from auction_parser_versions import auction_parser_version
from trusted_sources import eauction_reference
from tvrm_source_inventory import iter_tvrm_source_entries, select_tvrm_source_files
from eauction_pdf import content_digest

ROOT = Path(__file__).resolve().parents[1]


def pdf_inventory(root: Path = ROOT) -> dict[str, dict]:
    inventory = {}
    for base, kind in [(root / 'data', 'pvrm'), (root / 'data/tvrm_physical', 'physical'), (root / 'data/tvrm_eauction', 'eauction')]:
        metadata = json.loads((base / 'auctions.json').read_text())
        names = {}
        if kind == 'pvrm':
            for item in metadata:
                name = item.get('pdf_local') or ''
                if name:
                    names[item.get('pdf_url')] = Path(name).name
        else:
            entries = list(iter_tvrm_source_entries((base / "sources.tsv").read_text()))
            if any(Path(name).name != name for name, _ in entries):
                raise ValueError("Invalid PDF inventory filename")
            names = select_tvrm_source_files(entries, base / "pdfs")
        metadata_by_url = {item.get('pdf_url'):item for item in metadata}
        for url,name in names.items():
            if (urlsplit(url).hostname != 'www.td.gov.hk' or not url.startswith('https://')) and not eauction_reference(url):
                continue
            item = metadata_by_url.get(url,{})
            path = base / 'pdfs' / name
            if path.exists():
                existing = inventory.get(url)
                if existing:
                    existing['consumers'].add(kind)
                    if path not in existing['paths']:
                        existing['paths'].append(path)
                else:
                    inventory[url] = {'kind':kind, 'date':item.get('auction_date') or build_tvrm_dataset.extract_date_from_href(url) or '', 'paths':[path], 'consumers':{kind}}
    return inventory


def require_eauction_content_digest(item: dict, actual: str | None) -> None:
    expected = item.get('content_sha256')
    if not isinstance(expected, str) or not re.fullmatch(r'[a-f0-9]{64}', expected) or actual != expected:
        raise ValueError('SOURCE_PARSE_UNVERIFIED: observed E-Auction PDF content digest mismatch')


def apply_updates(probe: dict, root: Path = ROOT) -> int:
    inventory = pdf_inventory(root)
    updated = 0
    for item in probe.get('updates', []):
        url = item['url']
        parts = urlsplit(url)
        reference=eauction_reference(url)
        if not reference and (parts.scheme != 'https' or parts.hostname != 'www.td.gov.hk' or parts.port or parts.username or parts.password or parts.query or parts.fragment or not parts.path.startswith('/filemanager/')):
            raise ValueError('Untrusted PDF update URL')
        kind = item['kind']
        if url in inventory:
            paths = inventory[url]['paths']
        elif kind == 'pvrm':
            pdf = build_dataset.AuctionPdf(item['date'],item['date'],None,url)
            paths = [root / 'data/pdfs' / build_dataset.local_pdf_name(pdf)]
        elif kind in ('physical','eauction'):
            name = build_tvrm_dataset.local_pdf_name(item['date'] or '1970-01-01',url)
            paths = [root / f'data/tvrm_{"physical" if kind == "physical" else "eauction"}/pdfs' / name]
        else:
            raise ValueError('Invalid PDF update kind')
        if reference:
            if kind!='eauction' or item['date']!=reference['date']:
                raise ValueError('Untrusted E-Auction round identity')
            raw=(root / '.tmp/eauction-pdfs' / f"{reference['id']}.pdf").read_bytes()
        else:
            raw = subprocess.check_output(['curl','--fail','--silent','--show-error','--max-time','60','--proto','=https',url],timeout=65)
        if not raw.startswith(b'%PDF-') or hashlib.sha256(raw).hexdigest() != item['sha256']:
            raise ValueError('Observed PDF hash no longer matches source; retain previous input')
        if reference:
            require_eauction_content_digest(item, content_digest(raw))
        for path in paths:
            with atomic_output_path(path) as pending:
                pending.write_bytes(raw)
        if reference:
            inventory_file=root / 'data/tvrm_eauction/urls.all.txt'
            urls=inventory_file.read_text().splitlines() if inventory_file.exists() else []
            if url not in urls:
                with atomic_output_path(inventory_file) as pending:
                    pending.write_text('\n'.join([*urls, url]) + '\n', encoding='utf-8')
        updated += 1
    return updated


def catalog(root: Path = ROOT) -> dict:
    output = {}
    for url,item in pdf_inventory(root).items():
        path, *aliases = item['paths']
        raw = path.read_bytes()
        pdf_hash = hashlib.sha256(raw).hexdigest()
        if any(hashlib.sha256(alias.read_bytes()).hexdigest() != pdf_hash for alias in aliases):
            raise ValueError(f'Conflicting parsed PDF copies for {url}')
        output[url] = {'kind':item['kind'],'date':item['date'],'sha256':pdf_hash,'consumers':sorted(item['consumers'])}
        if eauction_reference(url): output[url]['content_sha256']=content_digest(raw)
    return output


def validate_catalog(value: dict, probe: dict, *, receipts: Path | None = None, root: Path = ROOT) -> None:
    for item in probe.get('updates', []):
        source = value.get(item['url'], {})
        if source.get('sha256') != item['sha256']:
            raise ValueError('Changed PDF did not reach the parsed-input catalog')
        if eauction_reference(item['url']):
            require_eauction_content_digest(item, source.get('content_sha256'))
    missing = set(probe.get('index_urls', [])) - set(value)
    if missing:
        raise ValueError(f'{len(missing)} observed result PDFs are missing from the input catalog; publication stopped')
    versions = {kind: auction_parser_version(kind) for kind in ('pvrm', 'tvrm')}
    expected = {(item['url'], item['sha256'], kind) for item in probe.get('updates', [])
                for kind in set(value[item['url']].get('consumers', [value[item['url']]['kind']])) | {item['kind']}}
    path = receipts or ROOT / '.tmp/parse-receipts.jsonl'
    if not path.exists():
        raise ValueError('SOURCE_PARSE_UNVERIFIED: current-run parser receipts are missing')
    try:
        records = [json.loads(line) for line in path.read_text().splitlines() if line]
    except (OSError, ValueError) as error:
        raise ValueError('SOURCE_PARSE_UNVERIFIED: invalid parser receipts') from error
    if not records:
        raise ValueError('SOURCE_PARSE_UNVERIFIED: no current-run parsing results')
    parsed = {}
    tvrm_producers = set()
    for record in records:
        if not isinstance(record, dict):
            raise ValueError('SOURCE_PARSE_UNVERIFIED: malformed parsing result')
        kind = record.get('kind')
        version = versions['pvrm' if kind == 'pvrm' else 'tvrm']
        if kind not in ('pvrm','physical','eauction') or record.get('probe_id') != probe.get('probe_id') or record.get('run_id') != os.environ.get('GITHUB_RUN_ID', 'local') or record.get('parser_version') != version or record.get('schema_valid') is not True:
            raise ValueError('SOURCE_PARSE_UNVERIFIED: stale or malformed parsing result')
        source = value.get(record.get('url'))
        if source is not None and source.get('sha256') != record.get('sha256'):
            raise ValueError('SOURCE_PARSE_UNVERIFIED: parsed PDF bytes no longer match the catalog')
        context = record.get('context') or {}
        if not isinstance(context, dict):
            raise ValueError('SOURCE_PARSE_UNVERIFIED: malformed parser context')
        if 'archive_filename' in context:
            name = context['archive_filename']
            if (kind not in ('physical', 'eauction') or not isinstance(name, str)
                    or Path(name).name != name or not name.endswith('.pdf')):
                raise ValueError('SOURCE_PARSE_UNVERIFIED: invalid archive receipt filename')
            path = root / f'data/tvrm_{kind}/pdfs' / name
            try:
                archived_hash = hashlib.sha256(path.read_bytes()).hexdigest()
            except OSError as error:
                raise ValueError('SOURCE_PARSE_UNVERIFIED: archive receipt input is missing') from error
            if archived_hash != record.get('sha256'):
                raise ValueError('SOURCE_PARSE_UNVERIFIED: archive PDF bytes changed after recovery')
            tvrm_producers.add('recovery')
        elif kind != 'pvrm':
            tvrm_producers.add('incremental')
        if len(tvrm_producers) > 1:
            raise ValueError('SOURCE_PARSE_UNVERIFIED: TVRM receipts mix incremental and recovery output')
        if record.get('expected_nonempty') and not record.get('row_count'):
            raise ValueError(f"SOURCE_PARSE_UNVERIFIED: previously nonempty source has zero extracted rows ({kind}: {record.get('url')})")
        key = (record.get('url'), record.get('sha256'), kind)
        if key in expected:
            if type(record.get('row_count')) is not int or record['row_count'] <= 0:
                raise ValueError('SOURCE_PARSE_UNVERIFIED: changed result PDF has zero extracted rows; source review required')
            parsed.setdefault(key[0], {})[kind] = parsed.get(key[0], {}).get(kind, 0) + record['row_count']
    for url, sha, kind in expected:
        if not parsed.get(url, {}).get(kind):
            raise ValueError('SOURCE_PARSE_UNVERIFIED: a consuming dataset has no current-run parsing result')
    for url, counts in parsed.items():
        value[url]['parsed'] = counts


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['apply','catalog'])
    args = parser.parse_args()
    probe = json.loads((ROOT / '.tmp/source-probe.json').read_text(encoding='utf-8'))
    expected_id = os.environ.get('REFRESH_PROBE_ID')
    if (not expected_id or not isinstance(probe, dict) or probe.get('probe_id') != expected_id
            or probe.get('scope') != 'official'):
        raise ValueError('Local probe handoff does not match the official workflow lease')
    if args.command == 'apply':
        print(f'Refreshed {apply_updates(probe, ROOT)} observer-verified PDF inputs')
    else:
        run_id = os.environ.get('GITHUB_RUN_ID', '')
        if not re.fullmatch(r'[0-9]+', run_id):
            raise ValueError('Invalid workflow run ID for parsed-input catalog')
        value = catalog(ROOT)
        validate_catalog(value, probe, receipts=ROOT / '.tmp/parse-receipts.jsonl', root=ROOT)
        receipt = {'probe_id': expected_id, 'run_id': run_id, 'sources': value}
        with atomic_output_path(ROOT / '.tmp/source-catalog.json') as pending:
            pending.write_text(json.dumps(receipt, sort_keys=True), encoding='utf-8')
        print(f'Catalogued {len(value)} parsed PDF inputs')


if __name__ == '__main__':
    main()
