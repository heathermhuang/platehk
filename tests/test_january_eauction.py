"""The dated workbook and both TVRM parsers agree on TD's misnamed handout."""

from collections import Counter
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import build_tvrm_dataset as incremental
import parse_tvrm_pdfs as recovery
from auction_outcomes import raw_status
from trusted_sources import JANUARY_HANDOUT_DATE as DAY, JANUARY_HANDOUT_URL as URL, eauction_pdf_url
from tvrm_source_inventory import iter_tvrm_source_entries


class JanuaryEauctionTests(unittest.TestCase):
    def test_both_builders_read_the_header_and_preserve_fee_markers(self):
        base = ROOT / "data/tvrm_eauction"
        name, = [n for n, u in iter_tvrm_source_entries((base / "sources.tsv").read_text()) if u == URL]
        path = base / "pdfs" / name
        source = incremental.AuctionPdf("eauction", "2025-01-08", "", URL)
        parsed = incremental.parse_tvrm_document("eauction", path, source, None, None)
        recovered = recovery.parse_archive_pdf(path, "eauction", URL, None, False)
        self.assertEqual(parsed, recovered)
        self.assertEqual(parsed["auction_date"], DAY)
        rows = parsed["rows"]
        self.assertEqual(len({row["single_line"] for row in rows}), 220)
        self.assertEqual(Counter(map(raw_status, rows)), {"sold": 215, "assigned_special_fee": 5})
        self.assertEqual(sum(row["amount_hkd"] for row in rows), parsed["total_proceeds_hkd"])
        self.assertEqual(parsed["total_proceeds_hkd"], 1550000)
        self.assertEqual({(r["source_url"], r["pdf_url"]) for r in rows}, {(URL, eauction_pdf_url(URL))})

    def test_static_and_downloaded_aliases_do_not_duplicate_the_round(self):
        for base in (ROOT / "data", ROOT / "api/v1"):
            for old, new in (
                ("tvrm_physical/issues/2026-01-08.json", "tvrm_eauction/issues/2026-01-08.json"),
                ("all/issues/tvrm_physical--2026-01-08.json", "all/issues/tvrm_eauction--2026-01-08.json"),
            ):
                self.assertEqual((base / old).read_bytes(), (base / new).read_bytes())
            issues = json.loads((base / "all/issues.manifest.json").read_text())["issues"]
            matches = [r for r in issues if r["auction_date"] == DAY and r["dataset_key"] in ("tvrm_physical", "tvrm_eauction")]
            self.assertEqual([(r["dataset_key"], r["count"]) for r in matches], [("tvrm_eauction", 220)])
