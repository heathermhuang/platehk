from __future__ import annotations
import hashlib
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1] / 'scripts'))
from pdf_parse_cache import PdfParseCache
import refresh_sources


class PdfParseCacheTests(unittest.TestCase):
    def test_identical_document_reuses_results_and_changed_inputs_reparse(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); pdf = root/'input.pdf'; pdf.write_bytes(b'%PDF-first')
            calls = []
            def parse(_snapshot):
                calls.append(1); return {'rows':[{'plate':'AA88'}], 'total':123}
            cache = PdfParseCache('parser-v1',root/'cache')
            self.assertEqual(cache.parse(pdf,{'date':'2026-10-03'},parse),cache.parse(pdf,{'date':'2026-10-03'},parse))
            self.assertEqual(len(calls),1)
            pdf.write_bytes(b'%PDF-corrected')
            cache.parse(pdf,{'date':'2026-10-03'},parse)
            cache.parse(pdf,{'date':'2026-10-04'},parse)
            PdfParseCache('parser-v2',root/'cache').parse(pdf,{'date':'2026-10-04'},parse)
            self.assertEqual(len(calls),4)

    def test_failed_or_corrupt_results_are_not_accepted(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp); pdf=root/'input.pdf'; pdf.write_bytes(b'%PDF-test')
            cache=PdfParseCache('v1',root/'cache')
            def failed(_snapshot): raise RuntimeError('parser failure')
            with self.assertRaises(RuntimeError): cache.parse(pdf,{},failed)
            self.assertFalse((root/'cache').exists())
            cache.parse(pdf,{},lambda _snapshot:{'rows':[{'plate':'AA88'}]})
            next((root/'cache').glob('*.json')).write_text('broken')
            self.assertEqual(cache.parse(pdf,{},lambda _snapshot:{'rows':[{'plate':'BB99'}]})['rows'][0]['plate'],'BB99')

    def test_force_reparse_keeps_content_cache_valid(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp); pdf=root/'input.pdf'; pdf.write_bytes(b'%PDF-test');cache=PdfParseCache('v1',root/'cache')
            cache.parse(pdf,{},lambda _snapshot:{'rows':[]})
            with patch.dict(os.environ,{'PDF_PARSE_FORCE':'1'}): cache.parse(pdf,{},lambda _snapshot:{'rows':[{'plate':'AA88'}]})
            self.assertEqual(cache.parse(pdf,{},lambda _snapshot: self.fail('must reuse forced results'))['rows'][0]['plate'],'AA88')

    def test_replacement_during_parse_keeps_snapshot_and_emits_only_a_failure_receipt(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            pdf = root / 'input.pdf'
            original = b'%PDF-first'
            pdf.write_bytes(original)
            observations = []
            cache = PdfParseCache('v1', root / 'cache', on_parse=lambda *args: observations.append(args))

            def replace_while_parsing(snapshot):
                self.assertEqual(snapshot.name, pdf.name)
                self.assertNotEqual(snapshot, pdf)
                pdf.write_bytes(b'%PDF-replacement')
                self.assertEqual(snapshot.read_bytes(), original)
                return {'rows': [{'plate': 'AA88'}]}

            with self.assertRaisesRegex(ValueError, 'PDF input changed'):
                cache.parse(pdf, {}, replace_while_parsing)
            self.assertFalse((root / 'cache').exists())
            self.assertEqual(observations, [({}, 'v1', hashlib.sha256(original).hexdigest(), None)])

    def test_replacement_during_warm_lookup_cannot_attest_the_new_bytes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            pdf = root / 'input.pdf'
            original = b'%PDF-first'
            pdf.write_bytes(original)
            observations = []
            cache = PdfParseCache('v1', root / 'cache', on_parse=lambda *args: observations.append(args))
            value = {'rows': [{'plate': 'AA88'}]}
            cache.parse(pdf, {}, lambda _snapshot: value)
            lookup = cache._cached_value

            def replace_while_reading(*args):
                cached = lookup(*args)
                pdf.write_bytes(b'%PDF-replacement')
                return cached

            with (patch.object(cache, '_cached_value', side_effect=replace_while_reading),
                  self.assertRaisesRegex(ValueError, 'PDF input changed')):
                cache.parse(pdf, {}, lambda _snapshot: self.fail('cache hit must not parse'))
            pdf_hash = hashlib.sha256(original).hexdigest()
            self.assertEqual(observations, [({}, 'v1', pdf_hash, value), ({}, 'v1', pdf_hash, None)])
            self.assertEqual(len(list((root / 'cache').glob('*.json'))), 1)

    def test_changed_shared_pdf_updates_both_dataset_inputs_and_mismatch_preserves_them(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);a=root/'a.pdf';b=root/'b.pdf';a.write_bytes(b'%PDF-old');b.write_bytes(b'%PDF-old')
            url='https://www.td.gov.hk/filemanager/tc/content_4804/test.pdf'
            raw=b'%PDF-corrected';probe={'updates':[{'url':url,'kind':'physical','sha256':hashlib.sha256(raw).hexdigest()}]}
            with patch.object(refresh_sources,'pdf_inventory',return_value={url:{'paths':[a,b]}}),patch.object(refresh_sources.subprocess,'check_output',return_value=raw):
                self.assertEqual(refresh_sources.apply_updates(probe,root),1)
            self.assertEqual(a.read_bytes(),raw);self.assertEqual(b.read_bytes(),raw)
            with patch.object(refresh_sources,'pdf_inventory',return_value={url:{'paths':[a,b]}}),patch.object(refresh_sources.subprocess,'check_output',return_value=b'%PDF-other'):
                with self.assertRaisesRegex(ValueError,'hash'):refresh_sources.apply_updates(probe,root)
            self.assertEqual(a.read_bytes(),raw)

    def test_source_updates_reject_nonofficial_urls_before_fetch(self):
        with patch.object(refresh_sources,'pdf_inventory',return_value={}),patch.object(refresh_sources.subprocess,'check_output') as fetch:
            for url in ['https://evil.test/filemanager/x.pdf','https://www.td.gov.hk@evil.test/filemanager/x.pdf','http://www.td.gov.hk/filemanager/x.pdf']:
                with self.assertRaisesRegex(ValueError,'Untrusted'):refresh_sources.apply_updates({'updates':[{'url':url}]})
            fetch.assert_not_called()

    def test_real_pvrm_and_physical_documents_match_after_cache_restore(self):
        import build_dataset
        import build_tvrm_dataset
        root=Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as temp:
            cache=PdfParseCache('parity-test',Path(temp))
            pvrm_meta=next(item for item in json.loads((root/'data/auctions.json').read_text()) if item['auction_date']=='2026-10-03')
            source=build_dataset.AuctionPdf(pvrm_meta['auction_date'],pvrm_meta['auction_date_label'],pvrm_meta.get('session'),pvrm_meta['pdf_url'])
            pdf=root/pvrm_meta['pdf_local']
            cold=cache.parse(pdf,{'kind':'pvrm'},lambda snapshot:build_dataset.parse_pvrm_document(snapshot,source))
            warm=cache.parse(pdf,{'kind':'pvrm'},lambda _snapshot:self.fail('unchanged PDF was reparsed'))
            self.assertEqual(cold,warm)
            self.assertTrue(all('pdf_local' not in row for row in warm['rows']))
            expected=json.loads((root/'data/issues/2026-10-03.json').read_text())
            self.assertEqual(len(warm['rows']),len(expected))
            self.assertEqual(warm['total_proceeds_hkd'],1810000)
            physical_meta=next(item for item in json.loads((root/'data/tvrm_physical/auctions.json').read_text()) if item['auction_date']=='2026-10-03')
            inventory=refresh_sources.pdf_inventory(root)
            pdf=inventory[physical_meta['pdf_url']]['paths'][0]
            source=build_tvrm_dataset.AuctionPdf('physical','2026-10-03',physical_meta['auction_date_label'],physical_meta['pdf_url'])
            cold=cache.parse(pdf,{'kind':'physical'},lambda snapshot:build_tvrm_dataset.parse_tvrm_document('physical',snapshot,source,set(),{}))
            warm=cache.parse(pdf,{'kind':'physical'},lambda _snapshot:self.fail('unchanged PDF was reparsed'))
            self.assertEqual(cold,warm)
            self.assertEqual(len(warm['rows']), 220)
            self.assertEqual(sum(r['amount_hkd'] is not None for r in warm['rows']), 49)
            self.assertEqual(sum(r['amount_raw'] == 'U/S' for r in warm['rows']), 171)
            self.assertEqual(warm['total_proceeds_hkd'],897000)

    def test_pvrm_audit_rows_name_the_original_input_after_cold_and_warm_builds(self):
        import build_dataset as builder

        root = Path(__file__).resolve().parents[1]
        issue = next(row for row in json.loads((root / 'data/auctions.json').read_text())
                     if row['auction_date'] == '2026-10-03')
        original = root / issue['pdf_local']
        with tempfile.TemporaryDirectory() as directory:
            data = Path(directory)
            input_dir = data / 'pdfs'
            input_dir.mkdir()
            pdf = input_dir / original.name
            pdf.write_bytes(original.read_bytes())
            (data / 'auctions.json').write_text(json.dumps([issue]), encoding='utf-8')
            with (patch.multiple(builder, DATA_DIR=data, PDF_DIR=input_dir, ISSUES_DIR=data / 'issues',
                                 JSON_PATH=data / 'results.json', SLIM_JSON_PATH=data / 'results.slim.json',
                                 META_PATH=data / 'auctions.json', ISSUES_MANIFEST_PATH=data / 'issues.manifest.json',
                                 PRESET_AMOUNT_DESC_PATH=data / 'preset.amount_desc.top1000.json'),
                  patch.dict(os.environ, {'PDF_PARSE_CACHE_DIR': str(data / 'cache'), 'PDF_PARSE_FORCE': '0'}),
                  patch.object(sys, 'argv', ['build_dataset.py', '--offline'])):
                for phase in ('cold', 'warm'):
                    with self.subTest(phase=phase):
                        self.assertEqual(builder.build(), 0)
                        rows = json.loads((data / 'results.json').read_text())
                        self.assertTrue(rows)
                        self.assertEqual({row['pdf_local'] for row in rows}, {str(pdf)})


if __name__ == '__main__': unittest.main()
