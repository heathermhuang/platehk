"""Parser dependency sets shared by the build cache and receipt validator."""

import hashlib

from pdf_parse_cache import parser_version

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
        "scripts/tvrm_source_inventory.py",
    ),
}


def auction_parser_version(kind: str) -> str:
    return parser_version(_PARSER_FILES[kind])


if __name__ == "__main__":
    versions = (auction_parser_version(kind) for kind in sorted(_PARSER_FILES))
    digest = hashlib.sha256("".join(versions).encode("ascii")).hexdigest()
    print(f"sha={digest}")
