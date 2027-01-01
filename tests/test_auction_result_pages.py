from __future__ import annotations

import copy
import json
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path
from unittest.mock import patch

from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import build_auction_result_pages as pages
import build_popular_plate_pages as popular
import verify_auction_result_sources as sources
from trusted_sources import eauction_pdf_url
from auction_outcomes import load_auction_record_repairs
from verified_auction_rounds import load_verified_rounds


class AuctionResultPageTests(unittest.TestCase):
    def test_physical_flags_follow_the_verified_round_only(self):
        checked = 0
        for auction in load_verified_rounds():
            if auction['dataset'] != 'tvrm_physical':
                continue
            day = auction['start_date']
            actual = json.loads((ROOT/'data/tvrm_physical/issues'/f'{day}.json').read_text())
            rows = {''.join(r['single_line'].split()): r for r in actual}
            for record in auction['rows']:
                row = rows[''.join(record['mark'].split())]
                self.assertIs(row.get('special_mark'), record['special_mark'])
                self.assertEqual(row['amount_hkd'],record['amount_hkd'])
                self.assertEqual(row['result_status'], 'assigned_special_fee' if record['status']=='special_fee' else record['status'])
                checked += 1
        self.assertGreaterEqual(checked,220)

    def setUp(self):
        self.sorted_rounds = load_verified_rounds()
        self.rounds = {r['id']: r for r in self.sorted_rounds}
        archives = load_auction_record_repairs()['archived_pdfs']
        self.published_sources = {
            r['id']: eauction_pdf_url(r['source_url']) or (f"https://plate.hk/auction-sources/td/{archives[r['source_url']]['sha256']}.pdf"
                      if r['source_url'] in archives else r['source_url'])
            for r in self.sorted_rounds
        }

    def test_archived_handouts_prefer_complete_rounds_or_one_equivalent_pdf(self):
        import build_cloudflare_public as publish
        from eauction_pdf import content_digest
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            publish.copy_retired_td_pdfs(root)
            targets = json.loads((root / 'data/auction-pdf-canonicals.json').read_text())
            for digest, auction in [
                ('2c3c81a3d83309fd19baedf30d77328c9406925161902910d6a5b918aa13a036', 'tvrm_eauction-2026-09-03'),
                ('5aaabcec31e0902a25c78ddc0ec0eed262fd8fa8b18e226bdfbf3c4be0e07d07', 'tvrm_eauction-2026-09-03'),
                ('ea1db4adfcf54a9d82c8e1846fc4ac25347ece69772e7329a06911711c2a15ea', 'tvrm_physical-2026-09-05'),
            ]:
                self.assertEqual(targets[f'/auction-sources/td/{digest}.pdf'], pages.public_path(self.rounds[auction]))
            rounds = {pages.public_path(r) for r in self.sorted_rounds}
            for source, target in targets.items():
                self.assertTrue((root / source.lstrip('/')).is_file())
                self.assertNotIn(target, targets, 'Canonical chains are not allowed')
                if target not in rounds:
                    self.assertEqual(content_digest(root / source[1:]), content_digest(root / target[1:]))

    def test_source_counts_and_known_dispositions(self):
        expected = {
            'pvrm-2026-09-12': (77, 23, 0, 1366000),
            'tvrm_physical-2026-09-12': (57, 0, 163, 1295000),
            'tvrm_eauction-2026-09-17': (216, 4, 0, 1650000),
            'pvrm-2026-09-05': (73, 27, 0, 1767000),
            'pvrm-2026-08-22': (83, 17, 0, 1669000),
            'tvrm_physical-2026-09-05': (68, 0, 152, 1259000),
            'tvrm_physical-2026-08-22': (97, 0, 123, 1454000),
            'tvrm_eauction-2026-09-03': (214, 6, 0, 1485000),
            'tvrm_eauction-2026-08-20': (213, 7, 0, 1550000),
        }
        for key, (sold, fee, unsold, proceeds) in expected.items():
            r = self.rounds[key]
            self.assertEqual(Counter(row['status'] for row in r['rows']), Counter({'sold': sold, 'special_fee': fee, 'unsold': unsold}))
            self.assertEqual(r['official_proceeds_hkd'], proceeds)
        physical = {row['mark']: row for row in self.rounds['tvrm_physical-2026-09-12']['rows']}
        self.assertEqual((physical['1314']['status'], physical['1314']['amount_hkd']), ('sold', 310000))
        self.assertEqual((physical['9549']['status'], physical['9549']['amount_hkd']), ('unsold', None))
        online = {row['mark']: row for row in self.rounds['tvrm_eauction-2026-09-17']['rows']}
        for mark in ['JN 6224', 'UE 4071', 'WE 7470', 'YY 4367']:
            self.assertEqual((online[mark]['status'], online[mark]['amount_hkd']), ('special_fee', 1000))
        self.assertEqual(sources.record('JN 6224', '@1,000', 1), ('JN6224', 1000, 'special_fee', 1, False))
        self.assertEqual(sources.record('9549', 'U/S', 1, True), ('9549', None, 'unsold', 1, True))

    def test_invalid_publication_inputs_fail_closed(self):
        for mutation in [
            lambda r: r['rows'][0].update(status='unsold'),
            lambda r: r['rows'][0].update(amount_hkd=-1),
            lambda r: r.update(official_proceeds_hkd=1),
            lambda r: r.update(source_url='https://example.com/results.pdf'),
            lambda r: r.update(end_date='2025-01-01'),
            lambda r: r['rows'].append(copy.deepcopy(r['rows'][0])),
        ]:
            data = {'schema_version': 1, 'rounds': copy.deepcopy(list(self.rounds.values()))}
            mutation(data['rounds'][0])
            with tempfile.TemporaryDirectory() as folder:
                config = Path(folder) / 'rounds.json'
                config.write_text(json.dumps(data))
                with self.assertRaises(ValueError):
                    load_verified_rounds(config)

    def test_complete_original_html_and_language_metadata(self):
        for r in self.rounds.values():
            for lang in ('zh', 'en'):
                doc = BeautifulSoup(pages.render_round(r, lang, self.sorted_rounds), 'html.parser')
                self.assertEqual(doc.html['lang'], 'en' if lang == 'en' else 'zh-HK')
                canonical = pages.SITE + pages.public_path(r, lang)
                self.assertEqual(doc.select_one('link[rel="canonical"]')['href'], canonical)
                self.assertEqual({x['hreflang']: x['href'] for x in doc.select('link[hreflang]')}, {
                    'zh-HK': pages.SITE + pages.public_path(r, 'zh'), 'en': pages.SITE + pages.public_path(r, 'en')})
                self.assertEqual(len(doc.select('tbody tr')), len(r['rows']))
                self.assertFalse(doc.select('[hidden]'))
                graph = json.loads(doc.select_one('script[type="application/ld+json"]').string)['@graph']
                self.assertEqual(graph[0]['url'], canonical)
                self.assertEqual(graph[0]['name'], doc.h1.get_text())
                self.assertEqual(graph[0]['isBasedOn'], r['source_url'])
                for row in r['rows']:
                    tr = doc.find(id=pages.anchor(row))
                    self.assertEqual(tr['data-status'], row['status'])
                    self.assertEqual(tr.select('td')[1].get_text(), pages.money(row['amount_hkd']))
                    self.assertEqual(tr.select_one('a')['href'], r['source_url'] + f"#page={row['page']}")
                    self.assertEqual(len(tr.select('a')), 2)
                    self.assertIn('q=' + row['mark'].replace(' ', ''), tr.select('a')[1]['href'])
                for a in doc.select('.auction-top a'):
                    self.assertEqual(doc.select_one(a['href'])['data-status'], 'sold')

    def test_online_range_and_subtotals_are_explicit(self):
        doc = BeautifulSoup(pages.render_round(self.rounds['tvrm_eauction-2026-09-17'], 'en', self.sorted_rounds), 'html.parser')
        self.assertIn('17 September 2026 to 21 September 2026', doc.h1.get_text())
        self.assertIn('not an individual mark’s sale or payment date', doc.get_text())
        self.assertIn('Auction-sale subtotal HK$1,646,000 + special fees HK$4,000 = official published proceeds HK$1,650,000', doc.get_text())
        pvrm = pages.render_round(self.rounds['pvrm-2026-09-12'], 'en', self.sorted_rounds)
        self.assertIn('HK$1,251,000 + special fees HK$115,000', pvrm)

    def test_build_is_bounded_and_reproducible(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            pages.build(root)
            before = {p.relative_to(root): p.read_bytes() for p in root.rglob('*.html')}
            self.assertEqual(len(before), 2 * (1 + len(pages.GUIDES) + len(self.sorted_rounds) + len(pages.periods(self.sorted_rounds))))
            pages.build(root)
            self.assertEqual(before, {p.relative_to(root): p.read_bytes() for p in root.rglob('*.html')})
            for lang in ('zh', 'en'):
                doc = BeautifulSoup(pages.render_index(lang, self.sorted_rounds), 'html.parser')
                self.assertEqual(len(doc.select('article h2 a')), len(self.sorted_rounds))

    def test_reports_use_closing_month_and_exclude_allocations(self):
        r = copy.deepcopy(self.sorted_rounds[0])
        r.update(start_date='2026-12-31', end_date='2027-01-04')
        r['rows'] = [dict(status=s, amount_hkd=p) for s, p in
                     [('sold', 8000), ('sold', 12000), ('unsold', None), ('special_fee', 5000)]]
        self.assertEqual(set(pages.periods([r])), {'2027', '2027-01'})
        self.assertEqual(pages.summary([r]), dict(lots=4, sold=2, unsold=1, fees=1, median=10000, proceeds=20000))
        r['rows'] = r['rows'][2:]
        self.assertIsNone(pages.summary([r])['median'])
        for period, selected in pages.periods(self.sorted_rounds).items():
            for lang in ('zh', 'en'):
                doc = BeautifulSoup(pages.render_report(period, selected, self.sorted_rounds, lang), 'html.parser')
                self.assertEqual(doc.select_one('link[rel="canonical"]')['href'], pages.SITE + pages.report_path(period, lang))
                marks = {pages.public_path(r, lang) + '#' + pages.anchor(row)
                         for r in selected for row in r['rows'] if row['status'] == 'sold'}
                linked = [a['href'] for a in doc.select('a[href*="#mark-"]')]
                self.assertEqual(len(linked), min(5, len(marks)))
                self.assertTrue(set(linked) <= marks)
                for r in selected:
                    self.assertTrue(doc.find('a', href=r['source_url']))
                    self.assertTrue(doc.find('a', href=pages.public_path(r, lang)))

    def test_sitemap_preserves_canonical_pages_and_verified_rounds(self):
        manifest = json.loads((ROOT / 'data/popular_plates_manifest.json').read_text())
        tree = ET.fromstring(popular.render_sitemap(manifest, pages.sitemap_entries(self.sorted_rounds)))
        namespace = {'s': 'http://www.sitemaps.org/schemas/sitemap/0.9'}
        urls = [node.text for node in tree.findall('s:url/s:loc', namespace)]
        expected_count = 2 * (1 + len(pages.GUIDES) + len(self.sorted_rounds) + len(pages.periods(self.sorted_rounds)))
        self.assertEqual(len(urls), len(popular.STATIC_PAGES) + len(manifest) + expected_count)
        self.assertNotIn("https://plate.hk/landing.html", urls)
        self.assertEqual(len(urls), len(set(urls)))
        self.assertEqual(sum('/auction-results/' in url for url in urls), expected_count)
        for page in popular.STATIC_PAGES:
            self.assertIn(page, urls)
        for item in manifest:
            self.assertIn(pages.SITE + item['href'], urls)

    def test_sitemap_uses_the_rounds_written_by_the_archive(self):
        namespace = {'s': 'http://www.sitemaps.org/schemas/sitemap/0.9'}
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder)
            with patch.object(pages, 'load_verified_rounds', side_effect=[
                self.sorted_rounds[:-1], self.sorted_rounds,
            ]) as read:
                entries = pages.build(target)
                tree = ET.fromstring(popular.render_sitemap([], entries))
            read.assert_called_once_with()
            actual = {
                node.text.removeprefix(pages.SITE)
                for node in tree.findall('s:url/s:loc', namespace)
                if node.text.startswith(pages.SITE + '/auction-results/')
            }
            self.assertEqual(actual, {f'/{path.relative_to(target)}' for path in target.rglob('*.html')})
            self.assertNotIn(pages.public_path(self.sorted_rounds[-1]), actual)

    def test_feed_has_stable_complete_entries_and_language_correct_links(self):
        for lang in ('zh', 'en'):
            rendered = pages.render_feed(lang, self.sorted_rounds)
            self.assertEqual(rendered, pages.render_feed(lang, self.sorted_rounds))
            tree = ET.fromstring(rendered)
            ns = {'a': pages.ATOM}
            entries = tree.findall('a:entry', ns)
            self.assertEqual(len(entries), len(self.sorted_rounds))
            identities = [entry.findtext('a:id', namespaces=ns) for entry in entries]
            self.assertEqual(len(set(identities)), len(self.sorted_rounds))
            for entry, r in zip(entries, self.sorted_rounds):
                self.assertEqual(entry.findtext('a:id', namespaces=ns), pages.SITE + pages.public_path(r, lang))
                self.assertEqual(entry.findtext('a:updated', namespaces=ns), r['verified_on'] + 'T00:00:00Z')
                self.assertEqual(entry.find("a:link[@rel='related']", ns).get('href'), r['source_url'])
            with tempfile.TemporaryDirectory() as folder:
                root = Path(folder)
                pages.build(root)
                published = ET.parse(root / pages.feed_path(lang).lstrip('/'))
                published_entries = published.findall('a:entry', ns)
                self.assertEqual(len(published_entries), len(self.sorted_rounds))
                for entry, r in zip(published_entries, self.sorted_rounds):
                    self.assertEqual(entry.find("a:link[@rel='related']", ns).get('href'), self.published_sources[r['id']])

    def test_older_online_rounds_use_their_own_source_date_ranges(self):
        for key in ('tvrm_eauction-2026-09-03', 'tvrm_eauction-2026-08-20'):
            r = self.rounds[key]
            content = pages.render_round(r, 'en', self.sorted_rounds)
            self.assertIn('This round covers ' + pages.date_label(r, 'en'), content)
            self.assertNotIn('This round covers 17–21 September', content)

    def test_round_publication_preserves_homepage_and_source_summaries(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder)
            homepage = target / 'index.html'
            original = (ROOT / 'index.html').read_text(encoding='utf-8')
            homepage.write_text(original, encoding='utf-8')
            with patch.object(pages, 'load_verified_rounds', wraps=load_verified_rounds) as load:
                pages.build(target)
                load.assert_called_once_with()
            self.assertEqual(homepage.read_text(encoding='utf-8'), original)
            for lang in ('zh', 'en'):
                doc = BeautifulSoup((target / pages.public_path(lang=lang).lstrip('/')).read_text(encoding='utf-8'), 'html.parser')
                cards = doc.select('.auction-rounds article')
                self.assertEqual(len(cards), len(self.sorted_rounds))
                for card, r in zip(cards, self.sorted_rounds):
                    self.assertEqual(card.select_one('h2 a')['href'], pages.public_path(r, lang))
                    self.assertIn(pages.money(r['official_proceeds_hkd']), card.get_text(' ', strip=True))
                    source = self.published_sources[r['id']]
                    self.assertIsNotNone(card.select_one(f'a[href="{source}"]'))

    def test_homepage_and_archive_exclude_fee_allocations_from_highest_sales(self):
        sample = copy.deepcopy(self.sorted_rounds[0])
        sample['rows'] = [
            {'mark': 'AB 12', 'status': 'sold', 'amount_hkd': 2000},
            {'mark': 'XY 8', 'status': 'special_fee', 'amount_hkd': 5000},
            {'mark': 'XX 9', 'status': 'unsold', 'amount_hkd': None},
        ]
        older = dict(sample, end_date='2001-01-01', id='old')
        doc = BeautifulSoup(pages.homepage_results([older, sample]), 'html.parser')
        self.assertEqual(len(doc.select('li')), 1)
        self.assertNotIn('old.html', str(doc))
        self.assertIn('1 sold, 1 allocated at a special fee, 1 unsold', doc.text)
        for lang in ('zh', 'en'):
            target = pages.public_path(sample, lang) + '#mark-AB12'
            self.assertIsNotNone(doc.select_one(f'a[href="{target}"]'))
            self.assertIn(target, pages.archive_sales(lang, [sample]))
        self.assertNotIn('5,000', doc.text)
        sample['rows'].pop(0)
        self.assertNotIn('Highest sale', pages.homepage_results([sample]))
        self.assertEqual(pages.archive_sales('en', [sample]), '')

    def test_personalized_bounds_exclude_fees_and_unsold_marks(self):
        sample = copy.deepcopy(next(r for r in self.sorted_rounds if r['dataset'] == 'pvrm'))
        sample['rows'] = [
            dict(mark='LOW', status='sold', amount_hkd=12000),
            dict(mark='HIGH', status='sold', amount_hkd=66000),
            dict(mark='FEE', status='special_fee', amount_hkd=5000),
            dict(mark='NONE', status='unsold', amount_hkd=None)]
        for lang in ('en', 'zh'):
            doc = BeautifulSoup(pages.render_guide(lang, 'pvrm', [sample]), 'html.parser')
            graph = json.loads(doc.select_one('script[type="application/ld+json"]').string)['@graph']
            listing = next(n for n in graph if n['@type'] == 'ItemList')
            path = pages.public_path(sample, lang)
            self.assertEqual(listing['itemListElement'][0]['url'], pages.SITE + path)
            self.assertEqual([a['href'] for a in doc.select('section a[href*="#mark-"]')],
                             [path + '#mark-HIGH', path + '#mark-LOW'])
            self.assertNotIn('HK$5,000', doc.select_one('#verified-round').get_text())
            self.assertIn('HK$5,000', doc.select_one('#application').get_text())
        sample['rows'] = sample['rows'][2:]
        self.assertNotIn('Lowest sale', pages.render_guide('en', 'pvrm', [sample]))

    def test_guides_only_list_matching_verified_rounds_and_link_both_languages(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            entries = pages.build(root)
            for key in pages.GUIDES:
                for lang in ('zh', 'en'):
                    path = pages.guide_path(key, lang)
                    self.assertIn(path, {x['href'] for x in entries})
                    page = BeautifulSoup((root / path[1:]).read_text(), 'html.parser')
                    self.assertEqual(page.select_one('link[rel=canonical]')['href'], pages.SITE + path)
                    self.assertEqual(page.select_one('form[action="/search"] input[name=dataset]')['value'], key)
                    self.assertEqual({a['href'] for a in page.select('link[hreflang]')},
                                     {pages.SITE + pages.guide_path(key, lng) for lng in ('zh', 'en')})
                    self.assertEqual([a['href'] for a in page.select('.auction-rounds article h2 a')],
                                     [pages.public_path(r, lang) for r in self.sorted_rounds if r['dataset'] == key])
                    self.assertIn(path, (root / pages.public_path(lang=lang)[1:]).read_text())
