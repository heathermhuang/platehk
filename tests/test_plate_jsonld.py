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

    def test_featured_list_and_card_dates_follow_the_same_record(self):
        from bs4 import BeautifulSoup
        from urllib.parse import urljoin
        doc = BeautifulSoup((pages.OUT / 'index.html').read_text(), 'html.parser')
        featured = json.loads(doc.select_one('script[type="application/ld+json"]').string)['@graph'][0]['mainEntity']
        cards = doc.select('[data-popular-card]')
        self.assertEqual(featured['numberOfItems'], len(cards))
        self.assertEqual([item['url'] for item in featured['itemListElement']],
                         [urljoin('https://plate.hk/plates/', card['href']) for card in cards])
        for card in cards:
            self.assertTrue(card.select_one('.meta')['data-copy-en'])
            price = card.select_one('.price [data-lang-only="en"]').get_text()
            self.assertEqual(int(card['data-sale-hkd']), int(price.split(' ')[0][3:].replace(',', ''))
                             if 'Auction sale' in price else -1)

    def test_latest_answer_distinguishes_a_fee_from_an_earlier_high_sale(self):
        from bs4 import BeautifulSoup
        rows = [dict(single_line='AB88', auction_date='2025-02-01', amount_hkd=90000, result_status='sold'),
                dict(single_line='AB88', auction_date='2026-01-20', amount_hkd=5000, result_status='assigned_special_fee')]
        with patch.object(pages, "overlap_lookup", return_value=(set(), set())), \
             patch.object(pages, "CHILD_DATASETS", ["pvrm"]), \
             patch.object(pages, "load_json", return_value=rows):
            entries, _ = pages.build_plate_data()
        doc = BeautifulSoup(pages.render_page({}, entries[0], []), 'html.parser')
        graph = json.loads(doc.select_one('script[type="application/ld+json"]').string)['@graph']
        faq = next(obj for obj in graph if obj['@type']=='FAQPage')
        answer = next(q['acceptedAnswer']['text'] for q in faq['mainEntity'] if 'latest' in q['name'])
        self.assertIn('20 Jan 2026', answer)
        self.assertIn('HK$5,000 · Special-fee allocation', answer)
        self.assertNotIn('90,000', answer)
        self.assertIn(answer, doc.select_one('.answer-list').get_text())
