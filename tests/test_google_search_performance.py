import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

from scripts import google_search_performance as search


class SearchPerformanceTests(unittest.TestCase):
    def test_overlapping_page_counts_never_replace_property_totals(self):
        requests = []

        def query(payload):
            requests.append(payload)
            if payload.get("scope") and payload.get("dimensionFilterGroups"):
                return []
            row = {"impressions": 10, "clicks": 2, "ctr": .2}
            if payload.get("dimensions"):
                return [dict(row, keys=[url]) for url in ["https://plate.hk/", "https://plate.hk/?lang=en"]]
            return [row]

        report = search.collect(query, date(2026, 12, 26))
        self.assertEqual(len(requests), 16)
        self.assertEqual(report["previous"]["start"], "2026-11-01")
        self.assertEqual(report["previous"]["end"], "2026-11-28")
        self.assertEqual(report["current"]["start"], "2026-11-29")
        self.assertEqual(report["current"]["generativeAi"]["total"]["impressions"], 10)
        self.assertIsNone(report["current"]["generativeAi"]["hk"])
        self.assertEqual(len(report["current"]["web"]["pages"]), 2)
        self.assertIn("unavailable", search.markdown(report))
        self.assertEqual(sum(q.get("scope") == "generativeAi" for q in requests), 8)
        self.assertTrue(all(q.get("dimensions", []) in ([], ["page"]) for q in requests))
        self.assertTrue(all(q["dataState"] == "final" for q in requests))
        self.assertIn("hkg", str(requests))
        self.assertIn("MOBILE", str(requests))

    def test_position_cannot_be_misreported_as_ai_data(self):
        with self.assertRaisesRegex(ValueError, "position"):
            search.collect(lambda p: [{"position": 1}] if p.get("scope") else [], date(2026, 12, 26))
        with self.assertRaisesRegex(ValueError, "period"):
            search.collect(lambda p: [], date(2026, 6, 1))

    def test_group_thresholds_and_window(self):
        start, end = date(2026, 11, 29), date(2026, 12, 26)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "groups.csv"
            self.assertIsNone(search.query_groups(path, start, end))
            for count, band in [(101, "20–40%"), (100, "20-40%"), (110, "25%"), (40, "")]:
                path.write_text(f"start,end,group,impressions,band\n{start},{end},車牌,{count},{band}\n")
                if count == 101 or not band:
                    row = search.query_groups(path, start, end)[0]
                    self.assertEqual(row["band"], "20-40%" if band else None)
                else:
                    with self.assertRaises(ValueError):
                        search.query_groups(path, start, end)
            with self.assertRaisesRegex(ValueError, "windows differ"):
                search.query_groups(path, start, start)

    @patch.object(search, "urlopen")
    def test_request_encodes_property(self, opened):
        opened.return_value.__enter__.return_value.read.return_value = b'{}'
        self.assertEqual(search.google_query("sc-domain:plate.hk", "test")({"scope": "generativeAi"}), [])
        request = opened.call_args.args[0]
        self.assertEqual(request.get_method(), "POST")
        self.assertIn("sc-domain%3Aplate.hk/searchAnalytics/query", request.full_url)
        self.assertNotIn("test", request.full_url)
        with self.assertRaises(ValueError):
            search.google_query("sc-domain:example.org", "test")

    def test_collection_joins_private_baseline_and_preserves_first_receipt(self):
        import json
        import sys
        from scripts import build_seo_aeo_baseline as baseline

        with tempfile.TemporaryDirectory() as folder, patch.object(search, 'PRIVATE', Path(folder)), \
                patch.object(search, 'token', return_value='test'), patch.object(search, 'google_query') as request, \
                patch.object(sys, 'argv', ['collector', '--end', '2026-12-26']):
            request.return_value = lambda p: [] if 'scope' in p or 'dimensions' in p else [
                {'clicks': 2, 'impressions': 10, 'ctr': .2}]
            self.assertEqual(search.main(), 0)
            with self.assertRaisesRegex(ValueError, 'already been collected'):
                search.main()
            target = Path(folder) / '2026-12-26'
            args = ['--input-dir', str(target), '--allow-incomplete']
            self.assertEqual(baseline.main(args), 0)
            self.assertIn('Google AI (within web)', (target / 'baseline.md').read_text())
            report = json.loads((target / 'baseline.json').read_text())
            self.assertIsNone(report['google_search_performance']['current']['generativeAi']['total'])
            self.assertNotEqual(report['status'], 'complete')
            (target / 'site-metrics.json').write_text(json.dumps({
                'schema_version': 1, 'search_window': {'end_date': '2026-12-22'}}))
            self.assertEqual(baseline.main(args), 2)
