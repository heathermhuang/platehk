from __future__ import annotations

import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class FreshnessContractTests(unittest.TestCase):
    def test_frontend_reports_unavailable_dataset_freshness_in_both_languages(self) -> None:
        index_config = (ROOT / "assets" / "index.config.js").read_text(encoding="utf-8")
        index_js = (ROOT / "assets" / "index.js").read_text(encoding="utf-8")
        self.assertIn('updateUnavailable: "資料更新時間未提供"', index_config)
        self.assertIn('updateUnavailable: "Dataset update unavailable"', index_config)
        self.assertIn('t("updateUnavailable")', index_js)


if __name__ == "__main__":
    unittest.main()
