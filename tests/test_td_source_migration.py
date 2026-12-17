from __future__ import annotations

import sys
import json
import subprocess
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from bs4 import BeautifulSoup

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import build_dataset
import build_events
import build_tvrm_dataset
import merge_tvrm_exact_workbook
from auction_event_rules import HK_TZ, pvrm_recurring_window
from tvrm_source_inventory import iter_tvrm_source_entries, select_tvrm_source_files

BASE = 'https://www.td.gov.hk'
ROOT = '/tc/public_services/vehicle_registration_mark_n/ar/'


class TdSourceMigrationTests(unittest.TestCase):
    def test_browser_and_generator_agree_at_hong_kong_window_boundaries(self):
        instants = [
            int(datetime(year, month, 1, tzinfo=HK_TZ).timestamp() * 1000) + delta
            for year in range(2024, 2031)
            for month in range(1, 13)
            for delta in (-60_000, -30_000, -1001, -1000, -1, 0, 1, 30_000)
        ]
        browser = subprocess.run(
            ["node", "--input-type=module", "-e", """
import { readFileSync } from 'node:fs';
import { pvrmRegistrationWindow } from './assets/auction-event-range.mjs';
console.log(JSON.stringify(JSON.parse(readFileSync(0, 'utf8')).map(pvrmRegistrationWindow)));
"""],
            cwd=Path(__file__).resolve().parents[1], input=json.dumps(instants),
            capture_output=True, check=True, text=True, timeout=15,
        )
        expected = []
        for now in instants:
            start, end = pvrm_recurring_window(datetime.fromtimestamp(now / 1000, timezone.utc))
            expected.append({"startMs": int(start.timestamp() * 1000), "endMs": int(end.timestamp() * 1000)})
        self.assertEqual(json.loads(browser.stdout), expected)

    def test_calendar_parser_failure_preserves_the_previous_feed(self):
        with tempfile.TemporaryDirectory() as directory:
            published = Path(directory) / "events.json"
            previous = b'{"events":[{"id":"previous-auction"}]}\n'
            published.write_bytes(previous)
            with patch.object(build_events, "DATA_PATH", published), \
                    patch.object(build_events, "request_html", return_value="<html></html>"), \
                    patch.object(build_events, "scrape_coming_auction_events", side_effect=ValueError("invalid dates")):
                with self.assertRaisesRegex(ValueError, "invalid dates"):
                    build_events.main()
            self.assertEqual(published.read_bytes(), previous)

    def test_calendar_reconciles_cross_year_rows_and_rejects_bad_sources(self):
        def table(label):
            return BeautifulSoup(f'<table><tr><th>Date</th></tr><tr><td>{label}</td>'
                                 '<td>Please visit <a href="https://e-auction.td.gov.hk/en">E-Auction</a></td>'
                                 '</tr></table>', 'html.parser')

        now = build_events.hk_datetime(2026, 12, 17)
        en = "31 December noon 2026 to 4 January noon 2027"
        zh = "2026年12月31日中午至2027年1月4日中午"
        scrape = build_events.scrape_coming_auction_events
        event, = scrape(now, table(en), table(zh))
        self.assertEqual((event['date_label_en'], event['date_label_zh']), (en, zh))
        self.assertEqual(event['start_at'], '2026-12-31T12:00:00+08:00')
        self.assertEqual(event['end_at'], '2027-01-04T12:00:00+08:00')
        with self.assertWarnsRegex(RuntimeWarning, 'Unmatched'):
            recovered, = scrape(now, BeautifulSoup('', 'html.parser'), table(zh))
        self.assertEqual(recovered['id'], event['id'])
        for bad in ('unknown', en.replace('December', 'November'), en.replace('2027', '2025')):
            with self.assertRaisesRegex(ValueError, 'Invalid auction event'):
                scrape(now, table(bad), table(zh))
        with self.assertRaisesRegex(ValueError, 'Conflicting'):
            scrape(now, table(en), table(zh.replace('4日', '5日')))

    def test_calendar_does_not_replace_a_schedule_with_empty_tables(self):
        with tempfile.TemporaryDirectory() as directory:
            published = Path(directory) / "events.json"
            previous = b'{"events":[{"type":"tvrm_eauction"}]}'
            published.write_bytes(previous)
            with patch.object(build_events, "DATA_PATH", published), patch.object(
                    build_events, "request_html", return_value="<html></html>"):
                with self.assertRaisesRegex(ValueError, "windows disappeared"):
                    build_events.main()
            self.assertEqual(published.read_bytes(), previous)

    def test_calendar_rejects_a_reversed_authoritative_window(self):
        html = """
        <table><tr><td>22 October noon to 8 October noon 2026</td>
        <td><a href="https://e-auction.td.gov.hk/en">E-Auction</a></td></tr></table>
        """
        with patch.object(build_events, "request_html", side_effect=[html, "<html></html>"]):
            with self.assertRaisesRegex(ValueError, "Invalid auction event range for tvrm_eauction"):
                build_events.build_events(build_events.hk_datetime(2026, 10, 1))

    def test_calendar_rejects_conflicting_windows_with_the_same_identifier(self):
        html = """
        <table><tr><td>3 December noon to 7 December noon 2026</td>
        <td><a href="https://e-auction.td.gov.hk/en">E-Auction</a></td></tr>
        <tr><td>3 December noon to 8 December noon 2026</td></tr></table>
        """
        with patch.object(build_events, "request_html", side_effect=[html, "<html></html>"]):
            with self.assertRaisesRegex(ValueError, "Conflicting auction event identity"):
                build_events.build_events(build_events.hk_datetime(2026, 11, 30))

    def test_successful_calendar_generation_replaces_a_truncated_feed(self):
        with tempfile.TemporaryDirectory() as directory:
            published = Path(directory) / "events.json"
            published.write_bytes(b'{"events":')
            with patch.object(build_events, "DATA_PATH", published), \
                    patch.object(build_events, "request_html", return_value="<html></html>"):
                self.assertEqual(build_events.main(), 0)
                first = published.read_bytes()
                payload = json.loads(first)
                self.assertEqual([event["type"] for event in payload["events"]], ["pvrm_registration"])
                payload["generated_at"] = "2099-01-01T00:00:00Z"
                with patch.object(build_events, "build_events", return_value=payload):
                    self.assertEqual(build_events.main(), 0)
            self.assertEqual(published.read_bytes(), first)
            self.assertEqual(list(published.parent.iterdir()), [published])

    def test_source_file_priority_prefers_an_existing_then_a_dated_filename(self):
        candidates = [
            ("2019-missing.pdf", "source-a"),
            ("1970-01-01_known.pdf", "source-a"),
            ("2026-z.pdf", "source-b"),
            ("1970-01-01_another.pdf", "source-b"),
            ("2026-a.pdf", "source-b"),
            ("1970-01-01_missing.pdf", "source-c"),
            ("2018-missing.pdf", "source-c"),
        ]
        with tempfile.TemporaryDirectory() as directory:
            pdf_dir = Path(directory)
            for filename in ("1970-01-01_known.pdf", "2026-z.pdf", "1970-01-01_another.pdf", "2026-a.pdf"):
                (pdf_dir / filename).touch()
            selected = {"source-a": "1970-01-01_known.pdf", "source-b": "2026-a.pdf"}
            self.assertEqual(select_tvrm_source_files(candidates, pdf_dir), selected)
            self.assertEqual(
                select_tvrm_source_files(candidates, pdf_dir, include_missing=True),
                {**selected, "source-c": "2018-missing.pdf"},
            )

    def test_incremental_builder_persists_the_preferred_source_alias(self):
        from auction_outcomes import enrich_sources
        from trusted_sources import JANUARY_HANDOUT_DATE, JANUARY_HANDOUT_URL

        base = Path(__file__).resolve().parents[1] / "data/tvrm_eauction"
        source_name = next(name for name, url in iter_tvrm_source_entries(
            (base / "sources.tsv").read_text()) if url == JANUARY_HANDOUT_URL)
        source = build_tvrm_dataset.AuctionPdf("eauction", JANUARY_HANDOUT_DATE, "", JANUARY_HANDOUT_URL)
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "tvrm_eauction"
            pdfs = target / "pdfs"
            pdfs.mkdir(parents=True)
            (pdfs / source_name).write_bytes((base / "pdfs" / source_name).read_bytes())
            missing = "1970-01-01_missing.pdf"
            (target / "sources.tsv").write_text(
                f"{missing}\t{source.pdf_url}\n{source_name}\t{source.pdf_url}\n")
            with patch.dict("os.environ", {"PDF_PARSE_CACHE_DIR": str(target / "cache")}):
                self.assertEqual(build_tvrm_dataset.build_one("eauction", [source], target), 0)
            self.assertEqual((target / "sources.tsv").read_text(), f"{source_name}\t{source.pdf_url}\n")
            self.assertEqual(len(json.loads((target / "issues" / f"{source.date_iso}.json").read_text())), 220)
            enrich_sources(Path(directory), [])
            summary, = json.loads((target / "auctions.json").read_text())
            self.assertEqual(summary["source_type"], "td_handout")
            self.assertEqual(summary["source_format"], "pdf")


    def test_source_tsv_preserves_the_previous_legacy_column_policy(self):
        inventory = " filename.pdf\t source \tcolumn\nignored\n\t\n"
        self.assertEqual(list(iter_tvrm_source_entries(inventory)),
                         [(" filename.pdf", " source \tcolumn"), ("", "")])
        self.assertEqual(list(iter_tvrm_source_entries(inventory, legacy_columns=True)),
                         [(" filename.pdf", " source ")])

    def test_migrated_pvrm_metadata_preserves_old_mixed_tvrm_inputs(self):
        repo = Path(__file__).resolve().parents[1]
        old = [
            {'auction_date': date, 'auction_date_label': date, 'is_lny': True,
             'pdf_url': BASE + '/filemanager/tc/content_4806/' + name}
            for date, name in [('2008-02-23', '20080223ret.pdf'), ('2009-02-07', '20090207ret.pdf'), ('2010-02-28', 'auctionresultshandout_20100228.pdf')]
        ]
        sources = dict(line.split('\t', 1)[::-1] for line in (repo / 'data/tvrm_physical/sources.tsv').read_text().splitlines())
        counts = []

        def build_one(kind, pdfs, out_dir, *, lny_url_set, pvrm_date_by_url, on_parse):
            if kind == 'physical':
                for pdf in pdfs:
                    path = repo / 'data/tvrm_physical/pdfs' / sources[pdf.pdf_url]
                    parsed = build_tvrm_dataset.parse_tvrm_document(kind, path, pdf, lny_url_set, pvrm_date_by_url)
                    counts.append(len(parsed['rows']))

        with tempfile.TemporaryDirectory() as temp:
            data = Path(temp)
            (data / 'tvrm_physical').mkdir()
            (data / 'tvrm_eauction').mkdir()
            migrated = [{**x, 'pdf_url': x['pdf_url'].replace('content_4806', 'content_5438')} for x in old]
            (data / 'auctions.json').write_text(json.dumps(migrated))
            (data / 'tvrm_physical/auctions.json').write_text(json.dumps(old))
            (data / 'tvrm_physical/urls.all.txt').write_text('\n'.join(x['pdf_url'] for x in old))
            with patch.object(build_tvrm_dataset, 'DATA_DIR', data), \
                    patch.object(build_tvrm_dataset, 'scrape_index_seed_pdfs', return_value=[]), \
                    patch.object(build_tvrm_dataset, 'discover_physical_standard_pdfs', return_value=[]), \
                    patch.object(build_tvrm_dataset, 'discover_eauction_by_thursdays', return_value=[]), \
                    patch.object(build_tvrm_dataset, 'build_one', side_effect=build_one), \
                    patch.object(build_tvrm_dataset.subprocess, 'check_call'):
                build_tvrm_dataset.build()
        self.assertEqual(counts, [36, 39, 37])

    def test_grouped_metadata_retains_each_mixed_pdf_without_labeling_other_pdfs(self):
        url = BASE + '/filemanager/tc/content_4806/20080223ret.pdf'
        alias = url.replace('content_4806', 'content_5438')
        ordinary = BASE + '/filemanager/tc/content_4804/tvrm_auction_result_20080223_chi.pdf'
        day = '2008-02-23'
        with tempfile.TemporaryDirectory() as temp:
            data = Path(temp)
            base = data / 'tvrm_physical'
            (base / 'issues').mkdir(parents=True)
            records = [{'auction_date': day, 'pdf_url': u, 'is_lny': mixed} for u, mixed in [(url, True), (alias, True), (ordinary, False)]]
            (base / 'auctions.json').write_text(json.dumps(records))
            (base / 'issues.manifest.json').write_text(json.dumps({'issues': [{'auction_date': day}]}))
            (base / 'issues' / (day + '.json')).write_text(json.dumps([{'auction_date': day, 'single_line': '18', 'double_line': None, 'amount_hkd': 16500000, 'pdf_url': url}]))
            with patch.object(merge_tvrm_exact_workbook, 'DATA', data):
                state = merge_tvrm_exact_workbook.load_dataset_state('tvrm_physical')
                self.assertEqual(set(state['auctions_by_date'][day].get('lny_pdf_urls', [])), {url, alias})
                merge_tvrm_exact_workbook.rebuild_dataset('tvrm_physical', state)
                rebuilt = merge_tvrm_exact_workbook.load_dataset_state('tvrm_physical')
            meta = rebuilt['auctions_by_date'][day]
            self.assertEqual(set(meta['lny_pdf_urls']), {url, alias})
            self.assertEqual(set(meta['pdf_urls']), {url, alias, ordinary})

            # The grouped representative can be an ordinary PDF; classification is per source.
            (data / 'auctions.json').write_text('[]')
            (base / 'urls.all.txt').write_text(url)
            (data / 'tvrm_eauction').mkdir()
            contexts = []
            def capture(kind, pdfs, out_dir, *, lny_url_set, pvrm_date_by_url, on_parse):
                if kind == 'physical':
                    contexts.append(lny_url_set)
            with patch.object(build_tvrm_dataset, 'DATA_DIR', data), \
                    patch.object(build_tvrm_dataset, 'scrape_index_seed_pdfs', return_value=[]), \
                    patch.object(build_tvrm_dataset, 'discover_physical_standard_pdfs', return_value=[]), \
                    patch.object(build_tvrm_dataset, 'discover_eauction_by_thursdays', return_value=[]), \
                    patch.object(build_tvrm_dataset, 'build_one', side_effect=capture), \
                    patch.object(build_tvrm_dataset.subprocess, 'check_call'):
                build_tvrm_dataset.build()
            self.assertEqual(contexts, [{url, alias}])

    def test_pvrm_discovery_retains_current_archive_and_mixed_lny_results(self):
        pages = {
            BASE + ROOT + 'cy/index.html': '<li><a href="/filemanager/tc/content_5436/pvrm_result_20261003_chi.pdf">2026年10月3日上午</a></li>',
            BASE + ROOT + 'pyar/index.html': '<li><a href="/filemanager/tc/content_5437/20060916pvrmret.pdf">2006年9月16日</a></li>',
            BASE + ROOT + 'lnyar/index.html': '<li><a href="/filemanager/tc/content_5438/20080223ret.pdf">2008年2月23日</a></li>',
            BASE + ROOT + 'index.html': '<table><tr><td><a href="/filemanager/tc/content_5416/TVRMs Auction Result Handout 3 Oct 2026.pdf">拍賣結果</a></td></tr><tr><td><a href="/filemanager/tc/content_5420/lny_auction_result_20260301_CHI.pdf">2026</a></td></tr></table>',
        }
        with patch.object(build_dataset, 'request_bytes', side_effect=lambda url: pages[url].encode()):
            items = build_dataset.scrape_pdf_index()
        self.assertEqual(len(items), 4)
        self.assertEqual({x.date_iso for x in items}, {'2006-09-16', '2008-02-23', '2026-03-01', '2026-10-03'})
        self.assertEqual(items[-1].session, '上午')
        self.assertTrue(all('TVRM' not in x.pdf_url for x in items))

    def test_tvrm_discovery_uses_new_results_page_and_abbreviated_months(self):
        html = '<table><tr><td>2026年10月3日</td><td><a href="/filemanager/tc/content_5416/TVRMs Auction Result Handout 3 Oct 2026.pdf">拍賣結果</a></td></tr></table>'
        with patch.object(build_tvrm_dataset, 'request_bytes', return_value=html.encode()) as request:
            items = build_tvrm_dataset.scrape_index_seed_pdfs()
        self.assertEqual(request.call_args.args[0], BASE + ROOT + 'index.html')
        self.assertEqual(items[0].date_iso, '2026-10-03')

    def test_calendar_reads_row_dates_and_linkless_online_windows(self):
        en = '''<table><tr><td>8 October noon to 12 October noon 2026</td><td><a href="https://e-auction.td.gov.hk/en">E-Auction</a></td></tr><tr><td>22 October noon to 26 October noon 2026</td></tr></table>
        <table><tr><td>10 October 2026 (Sat)</td><td><a href="/filemanager/tc/content_5419/TVRM%20Auction%20Handout%20for%2010.10.2026.Chi.pdf">Auction List (afternoon)</a></td></tr><tr><td>10 October 2026 (Sat)</td><td><a href="/filemanager/tc/content_5419/PVRM%20Auction%20Handout%20for%2010.10.2026.Chi.pdf">Auction List (morning)</a></td></tr></table>'''
        zh = en.replace('8 October noon to 12 October noon 2026', '2026年10月8日中午至2026年10月12日中午').replace('22 October noon to 26 October noon 2026', '2026年10月22日中午至2026年10月26日中午').replace('10 October 2026 (Sat)', '2026年10月10日(星期六)').replace('Auction List (afternoon)', '拍賣名單(下午)').replace('Auction List (morning)', '拍賣名單(上午)')
        items = build_events.scrape_coming_auction_events(build_events.hk_datetime(2026, 10, 9), BeautifulSoup(en, 'html.parser'), BeautifulSoup(zh, 'html.parser'))
        self.assertEqual(len(items), 4)
        physical = {x['type']: x for x in items if x['type'] != 'tvrm_eauction'}
        self.assertEqual(physical['pvrm_physical']['start_at'], '2026-10-10T00:00:00+08:00')
        self.assertEqual(physical['tvrm_physical']['start_at'], '2026-10-10T12:00:00+08:00')
        online = [x for x in items if x['type'] == 'tvrm_eauction']
        self.assertEqual(online[1]['start_at'], '2026-10-22T12:00:00+08:00')
        self.assertIn('10月22日', online[1]['date_label_zh'])

    def test_calendar_matches_localized_rows_by_time_range_across_tables(self):
        def table(text, lang):
            return f'<table><tr><td>{text}</td><td><a href="https://e-auction.td.gov.hk/{lang}">E-Auction</a></td></tr></table>'

        early = "2026年10月8日中午12時至12日中午12時 第一輪"
        later = "2026年10月22日中午至10月26日中午 第二輪"
        en = (
            table("8 October noon to 12 October noon 2026", "en")
            + table("22 October noon to 26 October noon 2026", "en")
            + table("5 November noon to 9 November noon 2026", "en")
        )
        zh = table(later, "tc") + table(early, "tc")
        with self.assertWarnsRegex(RuntimeWarning, "Unmatched"):
            events = build_events.scrape_coming_auction_events(
                build_events.hk_datetime(2026, 10, 1), BeautifulSoup(en, "html.parser"), BeautifulSoup(zh, "html.parser"),
            )
        self.assertEqual(
            [event["date_label_zh"] for event in events],
            [early, later, "2026年11月5日中午12時至2026年11月9日中午12時"],
        )


if __name__ == '__main__':
    unittest.main()
