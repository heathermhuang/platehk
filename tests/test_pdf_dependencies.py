import hashlib
import importlib.util
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
VENDOR = ROOT / "scripts" / "_vendor"


class PdfDependencyTests(unittest.TestCase):
    def test_extracts_public_handout_without_imaging_modules(self):
        # Run in a fresh interpreter even if a developer has Pillow installed.
        check = """
import sys
from pathlib import Path
sys.path.insert(0, "scripts")
sys.modules["PIL"] = None
sys.modules["pdfplumber"] = None
import build_dataset, lny_mixed_parser, tvrm_pdf_content, verify_auction_result_sources
from _vendor import pdfplumber
for module in (build_dataset, lny_mixed_parser, tvrm_pdf_content, verify_auction_result_sources):
    assert module.pdfplumber is pdfplumber
with pdfplumber.open(Path("data/pdfs/2006-09-16_32771ac2d4.pdf")) as doc:
    page = doc.pages[0]
    assert page.extract_text().strip()
    assert page.extract_words()
    assert page.extract_tables()
"""
        subprocess.run([sys.executable, "-c", check], cwd=ROOT, check=True)

    def test_vendor_matches_audited_version_and_source(self):
        from scripts._vendor import pdfplumber

        self.assertEqual((VENDOR / "audit.txt").read_text().split()[0], f"pdfplumber=={pdfplumber.__version__}")
        package = VENDOR / "pdfplumber"
        self.assertIsNone(importlib.util.find_spec("scripts._vendor.pdfplumber.display"))
        actual = {str(p.relative_to(package)): hashlib.sha256(p.read_bytes()).hexdigest()
                  for p in package.rglob("*.py")}
        expected = {}
        for line in (VENDOR / "SHA256SUMS").read_text().splitlines():
            digest, filename = line.split("  ")
            expected[filename] = digest
        self.assertEqual(actual, expected)
