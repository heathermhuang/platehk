"""Parser dependency sets shared by the build cache and receipt validator."""

import hashlib

from pdf_parse_cache import parser_version
from verified_auction_rounds import physical_coverage_start

_PVRM_FILES = ("scripts/build_dataset.py", "scripts/lny_mixed_parser.py")
_PARSER_FILES = {
    "pvrm": _PVRM_FILES,
    "tvrm": (
        *_PVRM_FILES,
        "scripts/build_tvrm_dataset.py",
        "scripts/parse_tvrm_pdfs.py",
        "scripts/eauction_pdf.py",
        "scripts/trusted_sources.py",
        "scripts/tvrm_eauction_pdf.py",
        "scripts/tvrm_pdf_content.py",
        "scripts/verified_auction_rounds.py",
        "scripts/tvrm_source_inventory.py",
    ),
}


def auction_parser_version(kind: str) -> str:
    version = parser_version(_PARSER_FILES[kind])
    # Appending another curated handout does not invalidate unrelated cached PDFs.
    if kind == "tvrm":
        version = hashlib.sha256(f"{version}:{physical_coverage_start()}".encode()).hexdigest()
    return version


if __name__ == "__main__":
    versions = (auction_parser_version(kind) for kind in sorted(_PARSER_FILES))
    digest = hashlib.sha256("".join(versions).encode("ascii")).hexdigest()
    print(f"sha={digest}")
