import json
import unittest
from unittest.mock import patch

from scripts import build_popular_plate_pages as pages


class PlateStructuredDataTests(unittest.TestCase):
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
