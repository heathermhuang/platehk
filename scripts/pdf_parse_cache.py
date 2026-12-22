"""Reuse validated parsing results only for identical PDF bytes and parser inputs."""
from __future__ import annotations

import hashlib
import importlib.metadata
import json
import os
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Callable

try:
    from asset_copy import atomic_output_path
except ModuleNotFoundError as error:
    if error.name != 'asset_copy':
        raise
    from scripts.asset_copy import atomic_output_path

ROOT = Path(__file__).resolve().parents[1]
ParseObserver = Callable[[dict, str, str, dict | None], None]


def parser_version(files: tuple[str, ...]) -> str:
    digest = hashlib.sha256()
    for name in sorted((*files, 'scripts/pdf_parse_cache.py', 'requirements.txt')):
        digest.update(name.encode())
        digest.update((ROOT / name).read_bytes())
    for module in sorted((ROOT / 'scripts/_vendor/pdfplumber').rglob('*.py')):
        digest.update(module.relative_to(ROOT).as_posix().encode())
        digest.update(module.read_bytes())
    for package in ('pdfminer.six', 'pypdfium2'):
        digest.update(f'{package}:{importlib.metadata.version(package)}'.encode())
    digest.update(str(sys.version_info[:2]).encode())
    return digest.hexdigest()


class PdfParseCache:
    def __init__(self, version: str, directory: Path | None = None, *, on_parse: ParseObserver | None = None):
        self.version = version
        self.directory = directory or Path(os.environ.get('PDF_PARSE_CACHE_DIR', '.tmp/pdf-parse-cache'))
        self.hits = 0
        self.misses = 0
        self.on_parse = on_parse

    def _cached_value(self, target: Path, identity: dict) -> dict | None:
        if os.environ.get('PDF_PARSE_FORCE') == '1':
            return None
        try:
            entry = json.loads(target.read_text(encoding='utf-8'))
            value = entry['value']
            if entry['identity'] == identity and isinstance(value.get('rows'), list):
                return value
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            pass
        return None

    def parse(self, path: Path, context: dict, parser: Callable[[Path], dict]) -> dict:
        pdf_hash = ''
        try:
            raw = path.read_bytes()
            pdf_hash = hashlib.sha256(raw).hexdigest()
            identity = {'version': self.version, 'pdf_sha256': pdf_hash, 'context': context}
            key = hashlib.sha256(json.dumps(identity, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
            target = self.directory / f'{key}.json'
            value = self._cached_value(target, identity)
            hit = value is not None
            if hit:
                self.hits += 1
            else:
                self.misses += 1
                with TemporaryDirectory(prefix='platehk-parse-') as directory:
                    snapshot = Path(directory) / path.name
                    snapshot.write_bytes(raw)
                    value = parser(snapshot)
                if not isinstance(value, dict) or not isinstance(value.get('rows'), list):
                    raise ValueError('PDF parser did not return a row list')
            if self.on_parse is not None and raw != path.read_bytes():
                raise ValueError('SOURCE_PARSE_UNVERIFIED: PDF input changed during parsing')
            if not hit:
                with atomic_output_path(target) as pending:
                    pending.write_text(json.dumps({'identity': identity, 'value': value}, ensure_ascii=False,
                                                  separators=(',', ':')), encoding='utf-8')
        except Exception:
            if self.on_parse is not None:
                self.on_parse(context, self.version, pdf_hash, None)
            raise
        if self.on_parse is not None:
            self.on_parse(context, self.version, pdf_hash, value)
        return value
