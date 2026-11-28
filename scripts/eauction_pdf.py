"""Fingerprint the exact extracted PDF text consumed by the auction parser.

The public download regenerates encrypted PDF bytes on every request. Retain
byte hashes for provenance; compare extracted text to detect real corrections.
"""
from __future__ import annotations
import hashlib
import sys
from contextlib import closing
from pathlib import Path
import pypdfium2 as pdfium


def read_eauction_pdf_text(source: Path | bytes) -> str:
    with closing(pdfium.PdfDocument(str(source) if isinstance(source, Path) else source)) as document:
        pages = []
        for index in range(len(document)):
            page = document[index]
            try:
                text_page = page.get_textpage()
                try:
                    pages.append(text_page.get_text_range())
                finally:
                    text_page.close()
            finally:
                page.close()
    return "\n".join(pages)


def content_digest(source: Path | bytes) -> str:
    try:
        text = read_eauction_pdf_text(source)
    except pdfium.PdfiumError as error:
        raise ValueError("SOURCE_PARSE_UNVERIFIED: E-Auction PDF text could not be read") from error
    if not text.strip():
        raise ValueError("SOURCE_PARSE_UNVERIFIED: E-Auction PDF has no extractable text")
    return hashlib.sha256(text.encode()).hexdigest()


if __name__ == '__main__':
    print(content_digest(Path(sys.argv[1])))
