import hashlib
import json
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import check_auction_archive_production as production
import update_verified_auction_rounds as refresh


DECEMBER_ROUNDS = {
    "pvrm-2026-12-19", "tvrm_physical-2026-12-19", "tvrm_eauction-2026-12-17",
}


class ArchiveRefreshTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        (self.root / "data").symlink_to(ROOT / "data", target_is_directory=True)
        self.config = self.root / "config/auction_result_pages.json"
        self.config.parent.mkdir()
        self.existing = json.loads((ROOT / "config/auction_result_pages.json").read_text())
        remaining = [r for r in self.existing["rounds"] if r["id"] not in DECEMBER_ROUNDS]
        self.config.write_text(json.dumps({**self.existing, "rounds": remaining}))

    def test_automatic_refresh_replays_verified_december_handouts_and_is_idempotent(self):
        self.assertEqual(set(refresh.update(self.root, verified_on="2026-12-26")), DECEMBER_ROUNDS)
        actual = json.loads(self.config.read_text())
        self.assertEqual({r["id"]: r for r in actual["rounds"]},
                         {r["id"]: r for r in self.existing["rounds"]})
        before = self.config.read_bytes()
        self.assertEqual(refresh.update(self.root, verified_on="2026-12-27"), [])
        self.assertEqual(self.config.read_bytes(), before)

    def test_failed_candidate_or_final_reconciliation_does_not_rewrite_the_register(self):
        before = self.config.read_bytes()
        with patch.object(refresh, "pdf_inventory", return_value={}):
            with self.assertRaisesRegex(ValueError, "Expected one official handout"):
                refresh.update(self.root, verified_on="2026-12-26")
        self.assertEqual(self.config.read_bytes(), before)

        def reject_pending(root, *, config_path):
            staged = json.loads(config_path.read_text())
            actual = {r["id"] for r in staged["rounds"]}
            self.assertTrue(DECEMBER_ROUNDS.issubset(actual))
            raise ValueError("individual issue export disagrees")

        with patch.object(refresh, "check_outcomes", side_effect=reject_pending):
            with self.assertRaisesRegex(ValueError, "individual issue export disagrees"):
                refresh.update(self.root, verified_on="2026-12-26")
        self.assertEqual(self.config.read_bytes(), before)


    def test_candidate_rejects_handout_replaced_during_verification(self):
        source = self.root / "result.pdf"
        source.write_bytes(b"first handout")
        url = "https://www.td.gov.hk/results.pdf"
        day = "2026-12-19"
        issue = dict(dataset_key="tvrm_physical", auction_date=day, pdf_url=url,
                     auction_key=f"tvrm_physical::{day}", count=1, total_sale_proceeds_hkd=5000)
        rows = [dict(single_line="AA 108", amount_hkd=5000, result_status="sold")]
        inventory = {url: dict(paths=[source], date=day, consumers={"physical"})}

        def decode_replaced_handout(*args):
            source.write_bytes(b"replacement handout")
            return [("AA108", 5000, "sold", 1, False)]

        with patch.object(refresh, "handout_metadata", return_value=(1, 5000)), \
                patch.object(refresh, "extract_records", side_effect=decode_replaced_handout):
            with self.assertRaisesRegex(ValueError, "handout changed during verification"):
                refresh.verified_round(issue, rows, inventory, "2026-12-26")


class ArchivePublicationTests(unittest.TestCase):
    def test_checks_both_languages_all_rounds_in_the_latest_batch_and_the_archived_pdf(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            old = dict(id="tvrm_eauction-2026-12-03", dataset="tvrm_eauction",
                       verified_on="2026-12-05")
            online = dict(
                id="tvrm_eauction-2026-12-17", dataset="tvrm_eauction", verified_on="2026-12-26",
                source_url="https://e-auction.td.gov.hk/en/auctions/history?result=83&date=2026-12-17",
                source_sha256=hashlib.sha256(b"archived PDF").hexdigest(),
            )
            physical = dict(
                id="tvrm_physical-2026-12-19", dataset="tvrm_physical", verified_on="2026-12-26",
                source_url="https://www.td.gov.hk/results.pdf",
            )
            previous_physical = dict(physical, id="tvrm_physical-2026-12-05")
            rounds = [old, online, physical, previous_physical]
            expected = {"/sitemap.xml": b"<sitemap/>", "/auction-sources/eauction/83.pdf": b"archived PDF"}
            for prefix in ("/auction-results", "/auction-results/en"):
                (root / prefix.lstrip("/")).mkdir(parents=True)
                expected[f"{prefix}/feed.xml"] = b"<feed/>"
                for name in ["index", "eauction", "personalized", "traditional", "report-2026-12", online["id"], physical["id"], previous_physical["id"]]:
                    relative = f"{prefix}/{name}.html"
                    page = f'<html lang="en"><link rel="canonical" href="{relative}"><main>{name}</main></html>'
                    expected[relative] = page.encode()
                    (root / relative.lstrip("/")).write_bytes(page.encode())
                (root / prefix.lstrip("/") / "feed.xml").write_bytes(b"<feed/>")
            (root / "sitemap.xml").write_bytes(b"<sitemap/>")

            def fetch(url):
                path = urlsplit(url).path
                result = expected[path]
                return result + b"<script></script>" if path.endswith(".html") else result

            with patch.object(production, "load_verified_rounds", return_value=rounds), \
                    patch.object(production, "fetch_asset", side_effect=fetch) as requests:
                self.assertEqual(production.verify("https://plate.hk", root), 3)
                self.assertEqual({urlsplit(call.args[0]).path for call in requests.call_args_list}, set(expected))

                expected[f"/auction-results/en/{previous_physical['id']}.html"] = (
                    b'<html lang="en"><link rel="canonical" href="/wrong"><main>Stale</main></html>'
                )
                with self.assertRaisesRegex(ValueError, previous_physical["id"]):
                    production.verify("https://plate.hk", root)
