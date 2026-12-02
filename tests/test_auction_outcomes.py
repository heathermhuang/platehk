from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from auction_outcomes import LABELS, archived_pdf_url, enrich_sources, load_auction_record_repairs, raw_status
from verified_auction_rounds import load_verified_rounds
from verify_data_integrity import verify_dataset


class AuctionOutcomeTests(unittest.TestCase):
    def test_amounts_do_not_imply_a_sale_or_an_allocation(self):
        self.assertEqual(raw_status({"amount_hkd": 5000}), "unknown")
        self.assertEqual(raw_status({"amount_hkd": 5000, "amount_raw": "5,000"}), "sold")
        for raw in ("@5,000", "5,000@", "@ 5,000"):
            self.assertEqual(raw_status({"amount_hkd": 5000, "amount_raw": raw}), "assigned_special_fee")
        self.assertEqual(raw_status({"amount_hkd": 6000, "amount_raw": "@5,000"}), "unknown")
        self.assertEqual(raw_status({"amount_hkd": None, "amount_raw": "U/S"}), "unsold")

    def test_verified_outcomes_match_the_round_without_reclassifying_other_sales(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            (base / "issues").mkdir()
            original_day, verified_day = "2026-01-01", "2026-02-01"
            rows = [{"single_line": "AA 88", "auction_date": day, "amount_hkd": 5000}
                    for day in (original_day, verified_day)]
            (base / "results.slim.json").write_text(json.dumps(rows))
            (base / "results.json").write_text(json.dumps([{**rows[0], "amount_raw": "5,000"}]))
            issues = [{"auction_date": day, "file": f"issues/{day}.json"} for day in (original_day, verified_day)]
            (base / "issues.manifest.json").write_text(json.dumps({"issue_count": len(issues), "issues": issues}))
            auctions_path = base / "auctions.json"
            summaries = [{"auction_date": original_day, "entry_count": count} for count in (1, 0)]
            auctions_path.write_text(json.dumps([*summaries, {"auction_date": verified_day, "entry_count": 1}]))
            rounds = [{"dataset": "pvrm", "id": "pvrm-2026-02-01", "start_date": "2026-02-01",
                       "source_url": "https://www.td.gov.hk/result.pdf", "rows": [
                           {"mark": "AA 88", "status": "special_fee", "amount_hkd": 5000, "page": 1},
                           {"mark": "BB 88", "status": "unsold", "amount_hkd": None, "page": 1}]}]
            enrich_sources(base, rounds)
            first = (base / "results.slim.json").read_bytes()
            actual = json.loads(first)
            self.assertEqual([r["result_status"] for r in actual], ["sold", "assigned_special_fee", "unsold"])
            self.assertIsNone(actual[-1]["amount_hkd"])
            self.assertEqual(actual[-1]["pdf_url"], rounds[0]["source_url"])
            self.assertEqual(actual[-1]["page"], 1)
            summaries_after = auctions_path.read_bytes()
            self.assertEqual(json.loads(summaries_after), [*summaries, {"auction_date": verified_day, "entry_count": 2}])
            self.assertEqual(verify_dataset(base, "pvrm"), 0)
            enrich_sources(base, rounds)
            self.assertEqual(first, (base / "results.slim.json").read_bytes())
            self.assertEqual(summaries_after, auctions_path.read_bytes())
            auctions_path.write_text(json.dumps([*summaries, {"auction_date": verified_day, "entry_count": 1}]))
            self.assertEqual(verify_dataset(base, "pvrm"), 1)
            rounds[0]["rows"][0]["amount_hkd"] = 10000
            with self.assertRaisesRegex(ValueError, "conflicts"):
                enrich_sources(base, rounds)

    def test_lny_outcomes_use_the_dated_source_and_exact_price(self):
        old = "https://www.td.gov.hk/filemanager/tc/content_4806/lny_auction_result_20260301_CHI.pdf"
        current = "https://www.td.gov.hk/filemanager/tc/content_5420/lny_auction_result_20260301_CHI.pdf"
        other = "https://www.td.gov.hk/filemanager/tc/another.pdf"
        day, other_day = "2026-03-01", "2026-03-02"
        sale = {"auction_date": day, "single_line": "30", "amount_hkd": 4550000, "pdf_url": old}
        rows = [
            sale,
            {**sale, "amount_hkd": 4500000},
            {**sale, "pdf_url": other},
            {**sale, "auction_date": other_day},
        ]
        with tempfile.TemporaryDirectory() as directory:
            data = Path(directory)
            base = data / "tvrm_physical"
            (base / "issues").mkdir(parents=True)
            auctions_path = base / "auctions.json"
            auctions_path.write_text(json.dumps([
                {"auction_date": day, "pdf_url": old, "is_lny": True},
                {"auction_date": other_day, "pdf_url": old},
            ]))
            manifest = [{"auction_date": d} for d in (day, other_day)]
            (base / "issues.manifest.json").write_text(json.dumps({"issues": manifest}))
            results = base / "results.slim.json"
            results.write_text(json.dumps(rows))

            enrich_sources(data, [])
            first = results.read_bytes()
            actual = json.loads(first)
            self.assertEqual([r["pdf_url"] for r in actual[:4]], [current, current, other, old])
            self.assertEqual([r["amount_hkd"] for r in actual[:4]], [r["amount_hkd"] for r in rows])
            self.assertEqual([r["result_status"] for r in actual[:4]], ["sold", "unknown", "unknown", "unknown"])
            self.assertEqual(len(actual[4:]), 14)
            self.assertTrue(all(r["result_status"] == "unsold" and r["amount_hkd"] is None for r in actual[4:]))
            summaries = json.loads(auctions_path.read_bytes())
            self.assertEqual(summaries[0]["pdf_url"], current)
            self.assertEqual(summaries[0]["lny_pdf_urls"], [old])
            self.assertEqual(summaries[1]["pdf_url"], old)
            self.assertEqual(json.loads((base / "issues" / f"{day}.json").read_bytes()), actual[:3] + actual[4:])
            enrich_sources(data, [])
            self.assertEqual(results.read_bytes(), first)

    def test_retired_physical_handout_gets_a_verified_public_archive(self):
        import build_cloudflare_public as publish
        from build_popular_plate_pages import source_link_html

        day = "2026-06-27"
        published = f"https://plate.hk/auction-sources/tvrm-physical/{day}.pdf"
        original = ("https://www.td.gov.hk/filemanager/sc/content_4804/"
                    "TVRMs%20Auction%20Result%20Handout%2027%20June%202026_Ch.pdf")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            data = root / "data"
            base = data / "tvrm_physical"
            (base / "issues").mkdir(parents=True)
            row = {"auction_date": day, "single_line": "HK 866", "amount_hkd": 200000,
                   "pdf_url": original, "page": 1}
            (base / "results.slim.json").write_text(json.dumps([row]))
            (base / "issues.manifest.json").write_text(json.dumps({"issues": [{"auction_date": day}]}))
            auctions = base / "auctions.json"
            auctions.write_text(json.dumps([{"auction_date": day, "pdf_url": original}]))
            enrich_sources(data, [])
            issue_rows = json.loads((base / "issues" / f"{day}.json").read_text())
            output = issue_rows[0]
            self.assertEqual(len(issue_rows), 357)
            for mark, page in (("HY 424", 1), ("HP 151", 2)):
                unsold = next(item for item in issue_rows if item["single_line"] == mark)
                self.assertEqual((unsold["result_status"], unsold["amount_hkd"], unsold["page"], unsold["pdf_url"]),
                                 ("unsold", None, page, published))
            self.assertEqual((output["source_url"], output["pdf_url"], output["result_status"]),
                             (original, published, "sold"))
            self.assertIn(f'href="{published}"', source_link_html(output))
            summary = json.loads(auctions.read_text())[0]
            self.assertEqual((summary["pdf_url"], summary["archived_pdf_url"]), (original, published))
            enrich_sources(data, [])
            self.assertEqual(json.loads((base / "issues" / f"{day}.json").read_text())[0], output)

            path = Path("data/tvrm_physical/pdfs/2026-06-27_78ef571b84.pdf")
            (root / path).parent.mkdir()
            raw = (ROOT / path).read_bytes()
            (root / path).write_bytes(raw)
            with patch.object(publish, "ROOT", root):
                publish.copy_verified_sale_pdfs(root / "public")
                archived = root / "public" / f"auction-sources/tvrm-physical/{day}.pdf"
                self.assertEqual(archived.read_bytes(), raw)
                (root / path).write_bytes(raw + b"corrupt")
                with self.assertRaisesRegex(ValueError, "handout bytes changed"):
                    publish.copy_verified_sale_pdfs(root / "public")

    def test_verified_price_correction_is_source_bound_and_repeatable(self):
        repairs = load_auction_record_repairs()
        correction = repairs["price_corrections"][0]
        day = correction["auction_date"]
        with tempfile.TemporaryDirectory() as directory:
            data = Path(directory)
            (data / "issues").mkdir()
            results = data / "results.slim.json"
            row = {"auction_date": day, "single_line": "JY", "amount_hkd": 200000,
                   "result_status": "sold", "pdf_url": correction["source_url"]}
            (data / "auctions.json").write_text(json.dumps([{"auction_date": day, "pdf_url": row["pdf_url"]}]))
            (data / "issues.manifest.json").write_text(json.dumps({"issues": [{"auction_date": day}]}))
            results.write_text(json.dumps([row]))
            enrich_sources(data, [])
            corrected = json.loads(results.read_bytes())[0]
            self.assertEqual((corrected["amount_hkd"], corrected["page"], corrected["result_status"]),
                             (1200000, 2, "sold"))
            enrich_sources(data, [])
            self.assertEqual(json.loads(results.read_bytes())[0], corrected)
            results.write_text(json.dumps([{**row, "pdf_url": "https://www.td.gov.hk/other.pdf"}]))
            with self.assertRaisesRegex(ValueError, "price correction missing"):
                enrich_sources(data, [])

    def test_retired_record_and_issue_use_the_verified_public_pdf(self):
        from build_public_api import prefer_archived_pdf

        original = "https://www.td.gov.hk/filemanager/tc/content_4804/tvrm_auction_result_20260905_chi.pdf"
        archive = load_auction_record_repairs()["archived_pdfs"][original]
        day = "2026-09-05"
        with tempfile.TemporaryDirectory() as directory:
            data = Path(directory)
            base = data / "tvrm_physical"
            (base / "issues").mkdir(parents=True)
            original_row = {"auction_date": day, "single_line": "HW 9988", "amount_hkd": 6000,
                            "result_status": "sold", "pdf_url": original}
            (base / "results.slim.json").write_text(json.dumps([original_row]))
            (base / "issues.manifest.json").write_text(json.dumps({"issues": [{"auction_date": day}]}))
            (base / "auctions.json").write_text(json.dumps([{"auction_date": day, "pdf_url": original}]))
            enrich_sources(data, [])
            row = json.loads((base / "results.slim.json").read_bytes())[0]
            self.assertEqual((row["source_url"], row["pdf_url"], row["result_status"]),
                             (original, archived_pdf_url(archive), "sold"))
            issue = json.loads((base / "auctions.json").read_bytes())[0]
            self.assertEqual(issue["pdf_url"], original)
            prefer_archived_pdf(issue)
            self.assertEqual((issue["source_url"], issue["pdf_url"]), (original, archived_pdf_url(archive)))

    def test_all_verified_handout_rows_survive_in_each_public_dataset(self):
        for auction in load_verified_rounds():
            dataset = auction["dataset"]
            base = ROOT / "api/v1" / dataset
            rows = json.loads((base / "issues" / f"{auction['start_date']}.json").read_text())
            summaries = json.loads((base / "auctions.json").read_text())
            counts = [item["entry_count"] for item in summaries if item["auction_date"] == auction["start_date"]]
            self.assertEqual(counts, [len(rows)], auction["id"])
            by_mark = {r["single_line"].replace(" ", ""): r for r in rows}
            for expected in auction["rows"]:
                row = by_mark[expected["mark"].replace(" ", "")]
                self.assertEqual(row["amount_hkd"], expected["amount_hkd"])
                status = "assigned_special_fee" if expected["status"] == "special_fee" else expected["status"]
                self.assertEqual(row["result_status"], status)

    def test_every_canonical_record_and_summary_exposes_its_outcome(self):
        rows = json.loads((ROOT / "data/all/results.slim.json").read_text())
        for row in rows:
            self.assertIn(row["result_status"], LABELS)
            self.assertEqual(row["result_text"], LABELS[row["result_status"]][1])
            if row["result_status"] == "unsold":
                self.assertIsNone(row["amount_hkd"])
        for row in json.loads((ROOT / "data/all/plates.json").read_text()):
            self.assertIn(row["highest_result_status"], LABELS)
            self.assertIn(row["latest_result_status"], LABELS)

    def test_static_english_answers_do_not_reuse_chinese_outcome_labels(self):
        from bs4 import BeautifulSoup
        import build_popular_plate_pages as pages
        entries, _ = pages.build_plate_data()
        entry = entries[0]
        doc = BeautifulSoup(pages.render_page({entry["plate_norm"]: entry}, entry, []), "html.parser")
        english = " ".join(node.get_text() for node in doc.select('[data-lang-only="en"]'))
        for labels in LABELS.values():
            self.assertNotIn(labels[0], english)
        self.assertIn(LABELS[entry["top_row"]["result_status"]][1], english)
        graph = json.loads(doc.select_one('script[type="application/ld+json"]').string)
        faq = next(item for item in graph["@graph"] if item.get("@type") == "FAQPage")
        for question in faq["mainEntity"]:
            if question["name"].startswith("What"):
                self.assertNotIn("結果未核實", question["acceptedAnswer"]["text"])

    def test_python_and_browser_outcome_vocabulary_agree(self):
        script = "import './assets/auction-outcomes.js'; console.log(JSON.stringify(Object.fromEntries(['sold','assigned_special_fee','unsold','unknown'].map(result_status=>[result_status,['zh','en'].map(lang=>globalThis.PlateAuctionOutcomes.label({result_status},lang))]))))"
        actual = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", script], cwd=ROOT))
        self.assertEqual(actual, {key: list(labels) for key, labels in LABELS.items()})


if __name__ == "__main__":
    unittest.main()
