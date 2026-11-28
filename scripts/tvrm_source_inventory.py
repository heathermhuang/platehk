"""Parse TVRM source inventories and choose the preferred local file for a URL."""

from collections.abc import Iterable, Iterator
from pathlib import Path


def iter_tvrm_source_entries(text: str, *, legacy_columns: bool = False) -> Iterator[tuple[str, str]]:
    for line in text.splitlines():
        filename, separator, url = line.partition("\t")
        if not separator:
            continue
        if legacy_columns:
            if not line.strip():
                continue
            url = url.partition("\t")[0]
        yield filename, url


def select_tvrm_source_files(
    entries: Iterable[tuple[str, str]], pdf_dir: Path, *, include_missing: bool = False,
) -> dict[str, str]:
    """Prefer available, dated files, with the filename as a stable tie-breaker."""
    choices: dict[str, tuple[bool, bool, str]] = {}
    for filename, url in entries:
        missing = not (pdf_dir / filename).exists()
        if missing and not include_missing:
            continue
        rank = (missing, filename.startswith("1970-01-01_"), filename)
        if url not in choices or rank < choices[url]:
            choices[url] = rank
    return {url: rank[2] for url, rank in choices.items()}
