import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from scripts import tvrm_pdf_content


class TvrmHeaderDateTests(unittest.TestCase):
    @staticmethod
    def mock_document(texts):
        document = MagicMock()
        document.__len__.return_value = len(texts)
        pages = [MagicMock() for _ in texts]
        for page, text in zip(pages, texts):
            page.get_textpage.return_value.get_text_range.return_value = text
        document.__getitem__.side_effect = pages.__getitem__
        return document

    def test_header_dates_preserve_supported_grammars_and_page_limit(self):
        for texts, expected in (
            (["Header", "2 0 2 6 年 9 月 1 日", "2 October 2026"], "2026-09-01"),
            (["14 October 2026"], "2026-10-14"),
            (["October 14, 2026"], "2026-10-14"),
            (["No date", "30 February 2026", "No date", "2026 年 9 月 1 日"], None),
        ):
            with self.subTest(texts=texts):
                document = self.mock_document(texts)
                with patch.object(tvrm_pdf_content.pdfium, "PdfDocument", return_value=document):
                    self.assertEqual(tvrm_pdf_content.extract_tvrm_header_date(Path("fixture.pdf")), expected)
                document.close.assert_called_once()

    def test_only_the_incremental_policy_tolerates_document_open_failure(self):
        with patch.object(tvrm_pdf_content.pdfium, "PdfDocument", side_effect=RuntimeError("fixture unavailable")):
            with self.assertRaisesRegex(RuntimeError, "fixture unavailable"):
                tvrm_pdf_content.extract_tvrm_header_date(Path("fixture.pdf"))
            self.assertIsNone(tvrm_pdf_content.extract_tvrm_header_date(Path("fixture.pdf"), tolerate_open_failure=True))

        document = self.mock_document(["Header"])
        document.__getitem__.side_effect = RuntimeError("fixture page unreadable")
        with patch.object(tvrm_pdf_content.pdfium, "PdfDocument", return_value=document):
            with self.assertRaisesRegex(RuntimeError, "fixture page unreadable"):
                tvrm_pdf_content.extract_tvrm_header_date(Path("fixture.pdf"), tolerate_open_failure=True)
        document.close.assert_called_once()
