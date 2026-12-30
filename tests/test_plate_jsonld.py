import json
import unittest
from unittest.mock import patch

from scripts import build_popular_plate_pages as pages


class PlateStructuredDataTests(unittest.TestCase):
    def test_moving_down_in_rank_preserves_a_published_mark_with_current_data(self):
        ranked = [{"plate_norm": key} for key in ("NEW", "UNLISTED", "HK68")]
        with patch.object(pages, "FEATURED_LIMIT", 1):
            first = pages.select_plate_pages(ranked, {"HK68", "RETRACTED"})
            self.assertEqual(first, [ranked[0], ranked[2]])
            second = pages.select_plate_pages(ranked[::-1], {p["plate_norm"] for p in first})
            self.assertEqual(second, first[::-1])

    def test_display_text_stays_inside_json_ld(self):
        mark = "AB</script>"
        row = dict(single_line=mark, auction_date="2026-01-01", amount_hkd=5000)
        with patch.object(pages, "overlap_lookup", return_value=(set(), set())), \
             patch.object(pages, "CHILD_DATASETS", ["pvrm"]), \
             patch.object(pages, "load_json", return_value=[row]):
            entries, _ = pages.build_plate_data()
        html = pages.render_page({}, entries[0], [])
        block = html.split('application/ld+json">', 1)[1].split("</script>", 1)[0]
        self.assertNotIn("<", block)
        self.assertIn(mark, json.dumps(json.loads(block)))
