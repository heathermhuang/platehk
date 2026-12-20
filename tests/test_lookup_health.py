import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from check_lookup_health import check_market_run, check_public


class LookupHealthTests(unittest.TestCase):
    def test_stale_or_failed_market_publication_fails(self):
        now = datetime(2026, 12, 20, 12, tzinfo=timezone.utc)
        success = dict(createdAt="2026-12-20T01:00:00Z", conclusion="success")
        check_market_run([success], now)
        for runs in ([], [dict(success, conclusion="failure"), success],
                     [dict(success, createdAt="2026-12-19T00:00:00Z")]):
            with self.assertRaises(ValueError):
                check_market_run(runs, now)

    def test_readback_catches_silent_regressions(self):
        unsold = dict(single_line="WM 38", auction_date="2026-12-05", result_status="unsold", amount_hkd=None)
        sold = dict(single_line="HK 8788", auction_date="2025-10-25", result_status="sold", amount_hkd=53000)
        comparisons = [sold]

        def read(path):
            if path.endswith("index.json"):
                return {"datasets": {"all": {"total_rows": 2, "issue_count": 2}}}
            if path.startswith("/api/comparables"):
                return {"query": "HK8788", "rows": comparisons}
            return {"rows": [unsold if path.endswith("WM38") else sold]}

        check_public(read)
        unsold["amount_hkd"] = 0
        with self.assertRaisesRegex(ValueError, "WM38"):
            check_public(read)
        unsold["amount_hkd"] = None
        comparisons.clear()
        with self.assertRaisesRegex(ValueError, "Comparable"):
            check_public(read)
