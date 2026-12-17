import sys
import unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from check_auction_coverage import archive_gaps, check_calendar, reconcile


class CoverageTests(unittest.TestCase):
    def test_unchanged_schedule_still_detects_missing_and_duplicate_windows(self):
        event = dict(type="tvrm_eauction", start_at="2026-12-31T12:00:00+08:00",
                     end_at="2027-01-04T12:00:00+08:00")
        now = datetime.fromisoformat(event["start_at"])
        check_calendar([event], [event], now)
        for published in ([], [event, event], [dict(event, end_at="2027-01-05T12:00:00+08:00")]):
            with self.assertRaises(ValueError):
                check_calendar([event], published, now)

    def test_missing_unsold_and_relabelled_allocations_fail_even_when_proceeds_match(self):
        listed = [("WM38", None, "unsold"), ("AA1", 1000, "special_fee")]
        rows = [dict(single_line="WM 38", amount_hkd=None, result_status="unsold"),
                dict(single_line="AA 1", amount_hkd=1000, result_status="assigned_special_fee")]
        issue = dict(auction_key="example", count=2, total_sale_proceeds_hkd=1000)
        reconcile(issue, rows, listed, 1000)
        for bad in (rows[1:], [rows[0], dict(rows[1], result_status="sold")],
                    [dict(rows[0], amount_hkd=0), rows[1]], rows + rows[:1]):
            with self.assertRaisesRegex(ValueError, "listed marks"):
                reconcile(dict(issue, count=len(bad)), bad, listed, 1000)
        with self.assertRaisesRegex(ValueError, "proceeds"):
            reconcile(issue, rows, listed, 2000)

    def test_archive_monitor_finds_interior_gaps_as_well_as_latest_lag(self):
        days = ["2026-09-12", "2026-10-03", "2026-10-10"]
        issues = [dict(dataset_key="tvrm_physical", auction_date=day) for day in days]
        verified = [dict(dataset="tvrm_physical", start_date=day) for day in days]
        self.assertEqual(archive_gaps(issues, verified), [])
        self.assertIn("lag 28 days", archive_gaps(issues, verified[:1])[0])
        self.assertIn("2026-10-03", archive_gaps(issues, verified[::2])[0])
        with self.assertRaisesRegex(ValueError, "absent"):
            archive_gaps(issues[:-1], verified)
