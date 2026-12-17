from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import build_tvrm_dataset as builder
import eauction_pdf
import parse_tvrm_pdfs as recovery
import tvrm_eauction_pdf
import tvrm_pdf_content as pdf_content


class PhysicalAuctionParserTests(unittest.TestCase):
    def source(self):
        return builder.AuctionPdf(
            "physical", "2026-09-12", "2026年9月12日",
            "https://www.td.gov.hk/filemanager/tc/content_4804/"
            "TVRMs%20Auction%20Result%20Handout%2012%20Sept%202026_CH.pdf",
        )

    def pdf_document(self, *page_texts):
        pages = [MagicMock() for _ in page_texts]
        for page, raw in zip(pages, page_texts):
            page.get_textpage.return_value.get_text_range.return_value = raw
        document = MagicMock()
        document.__len__.return_value = len(pages)
        document.__getitem__.side_effect = pages.__getitem__
        return document

    def test_special_fee_tokens_are_retained_for_outcome_classification(self):
        page = MagicMock()
        page.extract_tables.return_value = [[["AB", "123", "@1,000"]]]
        document = MagicMock()
        document.pages = [page]
        with patch.object(pdf_content.pdfplumber, "open") as open_pdf, \
                patch.object(pdf_content, "extract_total_sale_proceeds", return_value=None):
            open_pdf.return_value.__enter__.return_value = document
            rows, _ = builder._parse_physical_pdf(Path("test.pdf"), self.source())
        self.assertEqual(rows[0]["amount_raw"], "@1,000")
        self.assertEqual(rows[0]["amount_hkd"], 1000)
        online_doc = self.pdf_document("AB 123 @1,000 CD 456 5,000")
        with patch.object(eauction_pdf.pdfium, "PdfDocument", return_value=online_doc), \
                patch.object(tvrm_eauction_pdf, "extract_total_sale_proceeds", return_value=None):
            online = builder.parse_tvrm_document("eauction", Path("test.pdf"), self.source(), None, None)["rows"]
        online_doc.close.assert_called_once_with()
        self.assertEqual([r["amount_raw"] for r in online], ["@1,000", "5,000"])

    def test_online_range_and_unsold_policies_preserve_recovery_behavior(self):
        cases = [
            ("2026年 2月2 6日 至 2026年3月2日", "2026年2月26日至2026年3月2日", True),
            ("2026年2月26日至3月2日", "2026年2月26日至2026年3月2日", False),
            ("05-09 NOVEMBER 2026", "2026年11月5日至2026年11月9日", False),
            ("26 February - 2 March 2026", "2026年2月26日至2026年3月2日", False),
            ("Held on 26 February 2026 to 2 March 2026", None, False),
        ]
        for header, expected, full_chinese in cases:
            with self.subTest(header=header):
                self.assertEqual(pdf_content.extract_eauction_range_label(header), expected)
                self.assertEqual(
                    pdf_content.extract_eauction_range_label(header, full_chinese_range_only=True),
                    expected if full_chinese else None,
                )

        text = "AB 123 1,000\nCD 456 U/S\nAB 123 @1,000"
        paid = pdf_content.parse_eauction_text_rows(text, include_unsold=False)
        results = pdf_content.parse_eauction_text_rows(text, include_unsold=True)
        self.assertEqual([row["amount_raw"] for row in paid], ["@1,000"])
        self.assertEqual([row["amount_raw"] for row in results], ["@1,000", "U/S"])
        self.assertIsNone(results[1]["amount_hkd"])

    def test_official_september_handout_includes_numeric_mark_and_reconciles(self):
        pdf = ROOT / "data/tvrm_physical/pdfs/2026-09-12_1e3cc10d5e.pdf"
        rows, total = builder._parse_physical_pdf(pdf, self.source())
        numeric = [r for r in rows if r["single_line"] == "1314"]
        self.assertEqual(len(numeric), 1)
        self.assertEqual(numeric[0]["amount_hkd"], 310000)
        self.assertEqual(numeric[0]["pdf_url"], self.source().pdf_url)
        self.assertEqual(len(rows), 220)
        self.assertEqual(sum(r["amount_hkd"] is None for r in rows), 163)
        self.assertEqual(total, 1295000)
        self.assertEqual(sum(r["amount_hkd"] or 0 for r in rows), total)

    def test_recovery_and_incremental_handouts_keep_the_same_unsold_marks(self):
        pdf = ROOT / "data/tvrm_physical/pdfs/2026-12-05_71133b45d5.pdf"
        url = "https://www.td.gov.hk/filemanager/tc/content_5420/TVRMs%20Auction%20Result%20Handout%205%20Dec%202026.Chin.pdf"
        source = builder.AuctionPdf("physical", "2026-12-05", "", url)
        rows, total = builder._parse_physical_pdf(pdf, source)
        recovered = recovery.parse_archive_pdf(pdf, "physical", url, None, False)
        self.assertEqual(recovered["rows"], rows)
        self.assertEqual(recovered["total_proceeds_hkd"], total)
        self.assertEqual(sum(row["amount_hkd"] is None for row in rows), 139)
        self.assertEqual(sum(row["amount_hkd"] is not None for row in rows), 81)
        self.assertEqual(next(r["amount_raw"] for r in rows if r["single_line"] == "WM 38"), "U/S")

    def test_sparse_mark_cells_preserve_letters_digits_and_unsold_boundary(self):
        table = [
            ["*", "", "1314", "310,000", "", "*", "SB", "8", "175,000", ""],
            ["*", "R", "", "25,500,000", "", "*", "", "7283", "U/S", ""],
            ["*", "CK", "9922", "U/S", "", "*", "WH", "123", "U/S", ""],
        ]
        page = MagicMock()
        page.extract_tables.return_value = [table]
        document = MagicMock()
        document.pages = [page]
        with patch.object(pdf_content.pdfplumber, "open") as open_pdf, \
                patch.object(pdf_content, "extract_total_sale_proceeds", return_value=None):
            open_pdf.return_value.__enter__.return_value = document
            rows, _ = builder._parse_physical_pdf(Path("test.pdf"), self.source())
        self.assertEqual(
            {(r["single_line"], r["amount_hkd"]) for r in rows},
            {("1314", 310000), ("SB 8", 175000), ("R", 25500000),
             ("7283", None), ("CK 9922", None), ("WH 123", None)},
        )
        self.assertEqual(len(rows), 6)

    def test_archive_table_fallback_keeps_complete_marks_before_a_failed_page(self):
        first_page = MagicMock()
        first_page.extract_tables.return_value = [[["AB", "", "1,000", "CD", "456", "@2,000"]]]
        failed_page = MagicMock()
        failed_page.extract_tables.side_effect = RuntimeError("unreadable table")
        document = MagicMock()
        document.pages = [first_page, failed_page]
        path = Path("test.pdf")
        text_document = self.pdf_document("Traditional Vehicle Registration Marks")
        with patch.object(pdf_content.pdfplumber, "open") as open_pdf, \
                patch.object(pdf_content, "parse_physical_rows_by_words", return_value=[]), \
                patch.object(pdf_content.pdfium, "PdfDocument", return_value=text_document):
            open_pdf.return_value.__enter__.return_value = document
            archived = recovery.parse_physical_rows(path)
            with self.assertRaisesRegex(RuntimeError, "unreadable table"):
                builder._parse_physical_pdf(path, self.source())
        self.assertEqual(archived, [
            {"single_line": "CD 456", "double_line": None, "amount_hkd": 2000, "page": 1},
        ])

    def test_archive_text_fallback_reuses_first_page_and_preserves_evidence(self):
        source = Path("test.pdf")
        document = self.pdf_document(
            "Traditional Vehicle Registration Marks\nAB 123 2,000",
            "AB 123 2,000\nVV 6,100,000\n8388 900,000",
        )
        with patch.object(pdf_content.pdfium, "PdfDocument", return_value=document) as open_pdf, \
                patch.object(pdf_content, "parse_physical_rows_by_words", return_value=[]), \
                patch.object(pdf_content, "iter_physical_table_rows") as tables:
            rows = recovery.parse_physical_rows(source)
        open_pdf.assert_called_once_with(str(source))
        self.assertEqual([call.args for call in document.__getitem__.call_args_list], [(0,), (1,)])
        self.assertEqual([(row["single_line"], row["amount_hkd"], row["page"]) for row in rows],
                         [("AB 123", 2000, 2), ("VV", 6100000, 2), ("8388", 900000, 2)])
        document.close.assert_called_once_with()
        tables.assert_not_called()

    def test_archive_does_not_feed_personalized_or_unknown_headers_to_row_parsers(self):
        for header in ("Personalized Vehicle Registration Marks\n傳統車輛登記號碼", "Results"):
            with self.subTest(header=header):
                document = self.pdf_document(header)
                with patch.object(pdf_content.pdfium, "PdfDocument", return_value=document), \
                        patch.object(pdf_content, "parse_physical_rows_by_words") as words:
                    self.assertEqual(recovery.parse_physical_rows(Path("test.pdf")), [])
                words.assert_not_called()
                document.close.assert_called_once_with()

    def test_archive_rejects_an_unreadable_header_and_reports_later_text_errors(self):
        source = Path("test.pdf")
        unreadable = RuntimeError("unreadable PDF page")
        document = self.pdf_document("Traditional Vehicle Registration Marks", "")
        first_page = document[0]
        document.__getitem__.side_effect = unreadable
        with patch.object(pdf_content.pdfium, "PdfDocument", return_value=document):
            self.assertEqual(recovery.parse_physical_rows(source), [])
        document.close.assert_called_once_with()

        document.reset_mock()
        document.__getitem__.side_effect = [first_page, unreadable]
        with patch.object(pdf_content.pdfium, "PdfDocument", return_value=document), \
                patch.object(pdf_content, "parse_physical_rows_by_words", return_value=[]):
            with self.assertRaisesRegex(RuntimeError, "unreadable PDF page"):
                recovery.parse_physical_rows(source)
        document.close.assert_called_once_with()

    def test_proceeds_scan_closes_after_reading_the_last_page_with_a_total(self):
        document = self.pdf_document("Total sale proceeds from today's auction: $1,000", "拍賣所得 $2,000", "")
        with patch.object(pdf_content.pdfium, "PdfDocument", return_value=document):
            self.assertEqual(pdf_content.extract_total_sale_proceeds(Path("test.pdf")), 2000)
        self.assertEqual([call.args for call in document.__getitem__.call_args_list], [(2,), (1,)])
        document.close.assert_called_once_with()

    def test_official_june_handout_recovers_rows_outside_detected_table(self):
        pdf = ROOT / "data/tvrm_physical/pdfs/2026-06-27_78ef571b84.pdf"
        source = builder.AuctionPdf(
            "physical", "2026-06-27", "2026年6月27日",
            "https://www.td.gov.hk/filemanager/tc/content_4804/"
            "TVRMs%20Auction%20Result%20Handout%2027%20June%202026_CH.pdf",
        )
        rows, total = builder._parse_physical_pdf(pdf, source)
        self.assertEqual(len(rows), 64)
        self.assertEqual(sum(row["amount_hkd"] for row in rows), total)
        self.assertEqual(total, 1227000)
        self.assertIn(("LH 17", 8000), {(r["single_line"], r["amount_hkd"]) for r in rows})
        self.assertIn(("ME 98", 22000), {(r["single_line"], r["amount_hkd"]) for r in rows})
        self.assertTrue(all(row["auction_date"] == "2026-06-27" for row in rows))

    def test_reconciled_fallback_cannot_discard_a_table_record(self):
        page = MagicMock()
        page.extract_tables.return_value = [[["SB", "8", "175,000"]]]
        document = MagicMock()
        document.pages = [page]
        with patch.object(pdf_content.pdfplumber, "open") as open_pdf, \
                patch.object(pdf_content, "extract_total_sale_proceeds", return_value=310000), \
                patch.object(pdf_content, "parse_physical_rows_by_words", return_value=[
                    {"single_line": "1314", "amount_hkd": 310000, "page": 1},
                ]):
            open_pdf.return_value.__enter__.return_value = document
            rows, _ = builder._parse_physical_pdf(Path("test.pdf"), self.source())
        self.assertEqual([(r["single_line"], r["amount_hkd"]) for r in rows], [("SB 8", 175000)])

    def test_document_publishes_the_same_total_used_to_select_physical_rows(self):
        path = Path("test.pdf")
        table_rows = [{"single_line": "SB 8", "double_line": None, "amount_hkd": 1000,
                       "amount_raw": "1,000", "page": 1}]
        word_rows = [{"single_line": "SB 8", "amount_hkd": 1000, "page": 1},
                     {"single_line": "1314", "amount_hkd": 310000, "page": 2}]
        with patch.object(builder, "extract_tvrm_header_date", return_value=None), \
                patch.object(pdf_content, "iter_physical_table_rows", return_value=iter(table_rows)), \
                patch.object(pdf_content, "extract_total_sale_proceeds", return_value=311000) as proceeds, \
                patch.object(pdf_content, "parse_physical_rows_by_words", return_value=word_rows):
            result = builder.parse_tvrm_document("physical", path, self.source(), None, None)
        proceeds.assert_called_once_with(path)
        self.assertEqual(result["total_proceeds_hkd"], 311000)
        self.assertEqual([row["single_line"] for row in result["rows"]], ["SB 8", "1314"])


if __name__ == "__main__":
    unittest.main()
