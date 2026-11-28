from __future__ import annotations
import hashlib,json,sys,tempfile,unittest
from dataclasses import asdict
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import build_dataset,build_tvrm_dataset,parse_tvrm_pdfs,refresh_sources,run_cached_builder
from auction_parser_versions import auction_parser_version
from eauction_pdf import content_digest
from pdf_parse_cache import PdfParseCache

URL='https://www.td.gov.hk/filemanager/tc/content_4806/lny_auction_result_20260301_CHI.pdf'
PLATFORM_URL = 'https://e-auction.td.gov.hk/en/auctions/history?result=78&date=2026-11-05'
ROOT = Path(__file__).resolve().parents[1]

def blank_pdf():
    objects=[b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Count 1 /Kids [3 0 R] >>',b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 4 0 R >>',b'<< /Length 0 >>\nstream\n\nendstream']
    raw=b'%PDF-1.4\n';offsets=[]
    for i,obj in enumerate(objects,1):
        offsets.append(len(raw));raw+=f'{i} 0 obj\n'.encode()+obj+b'\nendobj\n'
    xref=len(raw);raw+=b'xref\n0 5\n0000000000 65535 f \n'+b''.join(f'{n:010d} 00000 n \n'.encode() for n in offsets)
    return raw+f'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'.encode()

def bundle(kind='pvrm'):
    row={'single_line':'TEST','amount_hkd':1000,'auction_date':'2026-03-01','pdf_url':URL}
    result={'rows':[row],'total_proceeds_hkd':1000,'is_lny':True}
    if kind=='pvrm':result['total_proceeds_raw']='1,000'
    else:result.update(auction_date='2026-03-01',auction_date_label='2026年3月1日')
    return result

class RefreshPublicationTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name);self.pdf=self.root/'source.pdf';self.pdf.write_bytes(blank_pdf());self.sha=hashlib.sha256(self.pdf.read_bytes()).hexdigest();self.receipts=self.root/'receipts.jsonl'
        self.probe={'probe_id':'fixture-probe','updates':[{'url':URL,'sha256':self.sha,'kind':'physical'}],'index_urls':[URL]}
        self.catalog={URL:{'kind':'pvrm','sha256':self.sha,'consumers':['pvrm','physical']}}
        self.pvrm=PdfParseCache(auction_parser_version('pvrm'),self.root/'cache')
        self.tvrm=PdfParseCache(auction_parser_version('tvrm'),self.root/'cache')
        self.env=patch.dict('os.environ',{'GITHUB_RUN_ID':'local'});self.env.start()
    def tearDown(self):self.env.stop();self.temp.cleanup()
    def capture(self,kind,value=None,probe='fixture-probe'):
        context={'pdf_url':URL}
        if kind!='pvrm':context['kind']=kind
        version = (self.pvrm if kind == 'pvrm' else self.tvrm).version
        run_cached_builder.capture_result(context, version, self.sha, value if value is not None else bundle(kind),
                                          probe, self.receipts)
    def verify(self):refresh_sources.validate_catalog(self.catalog,self.probe,receipts=self.receipts)
    def test_shared_tvrm_parser_changes_only_the_tvrm_cache_identity(self):
        original_read = Path.read_bytes

        for parser in ("eauction_pdf.py", "tvrm_pdf_content.py", "tvrm_eauction_pdf.py", "tvrm_source_inventory.py"):
            def modified_content(path):
                content = original_read(path)
                return content + b"\n# changed parser\n" if path.name == parser else content

            with self.subTest(parser=parser), patch.object(Path, "read_bytes", modified_content):
                self.assertEqual(auction_parser_version("pvrm"), self.pvrm.version)
                self.assertNotEqual(auction_parser_version("tvrm"), self.tvrm.version)

    def test_cached_entry_alone_is_not_current_run_evidence(self):
        self.pvrm.parse(self.pdf,{'pdf_url':URL},lambda _snapshot:bundle())
        with self.assertRaisesRegex(ValueError,'receipts are missing'):self.verify()
    def test_shared_pdf_requires_each_dataset_and_zero_rows_stop_publication(self):
        self.capture('pvrm')
        with self.assertRaisesRegex(ValueError,'consuming dataset'):self.verify()
        empty=bundle('physical');empty['rows']=[];self.capture('physical',empty)
        with self.assertRaisesRegex(ValueError,'zero extracted rows'):self.verify()
    def test_actual_textless_pdf_is_held_instead_of_acknowledged(self):
        source=build_dataset.AuctionPdf('2026-03-01','2026年3月1日',None,URL)
        value=build_dataset.parse_pvrm_document(self.pdf,source);self.assertEqual(value['rows'],[])
        self.capture('pvrm',value)
        with self.assertRaisesRegex(ValueError,'zero extracted rows'):self.verify()
    def test_qualified_shared_results_supply_all_consumer_counts(self):
        self.capture('pvrm');self.capture('physical');self.verify()
        self.assertEqual(self.catalog[URL]['parsed'],{'pvrm':1,'physical':1})

    def test_catalog_rejects_replaced_pdf_even_without_a_listed_source_change(self):
        self.capture('pvrm')
        self.probe['updates'] = []
        self.catalog[URL]['sha256'] = 'c' * 64
        with self.assertRaisesRegex(ValueError, 'SOURCE_PARSE_UNVERIFIED:.*parsed PDF bytes'):
            self.verify()

    def test_recovery_receipts_replace_incremental_tvrm_evidence_and_check_the_archive_bytes(self):
        tmp = self.root / '.tmp'
        tmp.mkdir()
        (tmp / 'source-probe.json').write_text(json.dumps({'probe_id': 'fixture-probe'}))
        base = self.root / 'data/tvrm_eauction'
        filename = build_tvrm_dataset.local_pdf_name('2026-11-05', PLATFORM_URL)
        path = base / 'pdfs' / filename
        path.parent.mkdir(parents=True)
        path.write_bytes((ROOT / 'data/tvrm_eauction/pdfs' / filename).read_bytes())
        (base / 'sources.tsv').write_text(f'{filename}\t{PLATFORM_URL}\n')
        sha = hashlib.sha256(path.read_bytes()).hexdigest()
        source = {'kind': 'eauction', 'sha256': sha, 'content_sha256': content_digest(path)}
        probe = {'probe_id': 'fixture-probe', 'updates': [{'url': PLATFORM_URL, **source}]}
        self.capture('pvrm')
        incremental = {'kind': 'eauction', 'url': PLATFORM_URL, 'expected_nonempty': True}
        with self.receipts.open('a') as ledger:
            ledger.write(json.dumps(incremental) + '\n')

        def recover(*, on_parse):
            return parse_tvrm_pdfs.build_dataset(base, 'eauction', on_parse=on_parse)

        with (patch.object(run_cached_builder, 'ROOT', self.root),
              patch.object(run_cached_builder, 'RECEIPTS', self.receipts),
              patch.object(parse_tvrm_pdfs, 'main', side_effect=recover),
              patch.dict('os.environ', {'PDF_PARSE_CACHE_DIR': str(self.root / 'archive-cache')})):
            self.assertEqual(run_cached_builder.run_builder('tvrm-recovery'), 0)
        records = [json.loads(line) for line in self.receipts.read_text().splitlines()]
        self.assertEqual([record['kind'] for record in records], ['pvrm', 'eauction'])
        archive = records[-1]
        self.assertEqual(archive['context']['archive_filename'], filename)
        self.assertTrue(archive['schema_valid'])
        self.assertTrue(archive['expected_nonempty'])
        self.assertEqual(archive['row_count'], 220)
        self.assertEqual(archive['sha256'], sha)
        refresh_sources.validate_catalog({PLATFORM_URL: source}, probe, receipts=self.receipts, root=self.root)
        self.assertEqual(source['parsed'], {'eauction': 220})

        ledger = self.receipts.read_text()
        with self.receipts.open('a') as mixed:
            mixed.write(json.dumps(dict(archive, context={'pdf_url': PLATFORM_URL})) + '\n')
        with self.assertRaisesRegex(ValueError, 'TVRM receipts mix incremental and recovery output'):
            refresh_sources.validate_catalog({PLATFORM_URL: source}, probe, receipts=self.receipts, root=self.root)
        self.receipts.write_text(ledger)
        path.write_bytes(b'late replacement')
        with self.assertRaisesRegex(ValueError, 'archive PDF bytes changed'):
            refresh_sources.validate_catalog({PLATFORM_URL: source}, probe, receipts=self.receipts, root=self.root)

    def test_incomplete_recovery_leaves_the_previous_receipt_file_intact(self):
        tmp = self.root / '.tmp'
        tmp.mkdir()
        (tmp / 'source-probe.json').write_text(json.dumps({'probe_id': 'fixture-probe'}))
        previous = json.dumps({'kind': 'physical', 'url': URL, 'expected_nonempty': True}) + '\n'
        self.receipts.write_text(previous)
        with (patch.object(run_cached_builder, 'ROOT', self.root),
              patch.object(run_cached_builder, 'RECEIPTS', self.receipts),
              patch.object(parse_tvrm_pdfs, 'main', return_value=0),
              self.assertRaisesRegex(ValueError, 'TVRM recovery lacks current results')):
            run_cached_builder.run_builder('tvrm-recovery')
        self.assertEqual(self.receipts.read_text(), previous)

    def test_unmapped_archive_files_do_not_share_a_previous_row_requirement(self):
        tmp = self.root / '.tmp'
        tmp.mkdir()
        (tmp / 'source-probe.json').write_text(json.dumps({'probe_id': 'fixture-probe'}))
        base = self.root / 'data/tvrm_physical'
        base.mkdir(parents=True)
        (base / 'results.slim.json').write_text(json.dumps([{'pdf_url': ''}]))
        self.capture('pvrm')

        def recover(*, on_parse):
            empty = dict(bundle('physical'), rows=[])
            on_parse({'kind': 'physical', 'pdf_url': '', 'archive_filename': 'unmapped.pdf'},
                     self.tvrm.version, self.sha, empty)
            return 0

        with (patch.object(run_cached_builder, 'ROOT', self.root),
              patch.object(run_cached_builder, 'RECEIPTS', self.receipts),
              patch.object(parse_tvrm_pdfs, 'main', side_effect=recover)):
            self.assertEqual(run_cached_builder.run_builder('tvrm-recovery'), 0)
        archive = json.loads(self.receipts.read_text().splitlines()[-1])
        self.assertTrue(archive['schema_valid'])
        self.assertFalse(archive['expected_nonempty'])

    def test_verified_recovery_uses_retained_date_for_a_date_less_lunar_new_year_pdf(self):
        base = self.root / 'data/tvrm_physical'
        filename = 'lny%20result%202011.pdf'
        url = 'https://www.td.gov.hk/filemanager/tc/content_4806/' + filename
        pdf = base / 'pdfs' / filename
        pdf.parent.mkdir(parents=True)
        pdf.write_bytes((ROOT / 'data/tvrm_physical/pdfs' / filename).read_bytes())
        (base / 'sources.tsv').write_text(f'{filename}\t{url}\n')
        (base / 'auctions.json').write_text(json.dumps([{
            'auction_date': '2011-02-20', 'pdf_urls': [url], 'lny_pdf_urls': [url],
        }]))
        seen = []
        with patch.dict('os.environ', {'PDF_PARSE_CACHE_DIR': str(self.root / 'archive-cache')}):
            self.assertEqual(parse_tvrm_pdfs.build_dataset(base, 'physical', on_parse=lambda *receipt: seen.append(receipt)), 0)
        rows = json.loads((base / 'results.slim.json').read_text())
        self.assertEqual(len(rows), 39)
        self.assertTrue(all(row['auction_date'] == '2011-02-20' and row['pdf_url'] == url for row in rows))
        self.assertEqual(len(seen[0][-1]['rows']), 39)

    def test_retained_date_hints_are_unambiguous_and_secondary_to_pdf_dates(self):
        (self.root / 'auctions.json').write_text(json.dumps([
            {'auction_date': '2026-03-01', 'pdf_url': URL, 'is_lny': True},
            {'auction_date': '2026-03-02', 'pdf_urls': [URL]},
        ]))
        dates, lny_urls = parse_tvrm_pdfs.retained_physical_sources(self.root)
        self.assertNotIn(URL, dates)
        self.assertIn(URL, lny_urls)
        with (patch.object(parse_tvrm_pdfs, 'extract_tvrm_header_date', return_value='2026-03-05'),
              patch.object(parse_tvrm_pdfs, 'parse_physical_rows', return_value=[]),
              patch.object(parse_tvrm_pdfs, 'extract_total_sale_proceeds', return_value=None)):
            parsed = parse_tvrm_pdfs.parse_archive_pdf(self.pdf, 'physical', URL, None, False, '2026-03-02', True)
        self.assertEqual(parsed['auction_date'], '2026-03-05')

    def test_catalog_receipt_is_bound_to_the_probe_and_the_parser_run(self):
        tmp = self.root / '.tmp'
        tmp.mkdir()
        (tmp / 'source-probe.json').write_text(json.dumps(dict(self.probe, scope='official')))
        target = tmp / 'source-catalog.json'
        with (patch.object(refresh_sources, 'ROOT', self.root),
              patch.object(refresh_sources, 'catalog', return_value=self.catalog),
              patch.object(sys, 'argv', ['refresh_sources.py', 'catalog']),
              patch.dict('os.environ', {'GITHUB_RUN_ID': '123', 'REFRESH_PROBE_ID': 'fixture-probe'})):
            self.capture('pvrm')
            self.capture('physical')
            self.receipts.replace(tmp / 'parse-receipts.jsonl')
            refresh_sources.main()
            original = target.read_bytes()
            self.assertEqual(json.loads(original), {
                'probe_id': 'fixture-probe', 'run_id': '123', 'sources': self.catalog,
            })
            with (patch.dict('os.environ', {'GITHUB_RUN_ID': '124'}),
                  self.assertRaisesRegex(ValueError, 'stale or malformed')):
                refresh_sources.main()
            self.assertEqual(target.read_bytes(), original)

    def test_source_pipeline_rejects_a_probe_from_another_lease_before_work(self):
        tmp = self.root / '.tmp'
        tmp.mkdir()
        (tmp / 'source-probe.json').write_text(json.dumps(dict(self.probe, scope='official')))
        with (patch.object(refresh_sources, 'ROOT', self.root),
              patch.object(refresh_sources, 'apply_updates') as apply,
              patch.object(refresh_sources, 'catalog') as catalog,
              patch.dict('os.environ', {'REFRESH_PROBE_ID': 'another-probe'})):
            for command in ('apply', 'catalog'):
                with (patch.object(sys, 'argv', ['refresh_sources.py', command]),
                      self.assertRaisesRegex(ValueError, 'probe handoff')):
                    refresh_sources.main()
        apply.assert_not_called()
        catalog.assert_not_called()

    def test_platform_pdf_bytes_and_content_must_be_verified_before_replacing_input(self):
        downloaded = self.root / '.tmp/eauction-pdfs/78.pdf'
        downloaded.parent.mkdir(parents=True)
        raw = self.pdf.read_bytes()
        downloaded.write_bytes(raw)
        (self.root / 'data/tvrm_eauction').mkdir(parents=True)
        previous = self.root / 'input.pdf'
        previous.write_bytes(b'previous input')
        inventory = {PLATFORM_URL: {'paths': [previous]}}
        probe = {'updates': [{'url': PLATFORM_URL, 'kind': 'eauction', 'date': '2026-11-05',
                              'sha256': self.sha, 'content_sha256': 'b' * 64}]}
        with (patch.object(refresh_sources, 'pdf_inventory', return_value=inventory),
              patch.object(refresh_sources, 'content_digest', return_value='c' * 64) as fingerprint):
            with self.assertRaisesRegex(ValueError, 'SOURCE_PARSE_UNVERIFIED:.*E-Auction.*content digest'):
                refresh_sources.apply_updates(probe, self.root)
            self.assertEqual(previous.read_bytes(), b'previous input')
            fingerprint.assert_called_once_with(raw)
            fingerprint.return_value = 'b' * 64
            self.assertEqual(refresh_sources.apply_updates(probe, self.root), 1)
            self.assertEqual(previous.read_bytes(), raw)

    def test_platform_catalog_requires_observed_content_digest_in_addition_to_byte_hash(self):
        version = auction_parser_version('tvrm')
        update = {'url': PLATFORM_URL, 'kind': 'eauction', 'sha256': self.sha, 'content_sha256': 'b' * 64}
        probe = {'probe_id': 'fixture-probe', 'updates': [update], 'index_urls': [PLATFORM_URL]}
        source = {'kind': 'eauction', 'sha256': self.sha, 'content_sha256': 'c' * 64}
        self.receipts.write_text(json.dumps({'url': PLATFORM_URL, 'kind': 'eauction', 'sha256': self.sha,
            'probe_id': 'fixture-probe', 'run_id': 'local', 'parser_version': version,
            'row_count': 2, 'schema_valid': True}) + '\n')
        with self.assertRaisesRegex(ValueError, 'SOURCE_PARSE_UNVERIFIED:.*E-Auction.*content digest'):
            refresh_sources.validate_catalog({PLATFORM_URL: source}, probe, receipts=self.receipts)
        source['content_sha256'] = 'b' * 64
        refresh_sources.validate_catalog({PLATFORM_URL: source}, probe, receipts=self.receipts)
        self.assertEqual(source['parsed'], {'eauction': 2})

    def test_malformed_platform_pdf_reports_unverified_source(self):
        with self.assertRaisesRegex(ValueError, 'SOURCE_PARSE_UNVERIFIED: E-Auction PDF text'):
            content_digest(b'%PDF-malformed fixture')
    def test_stale_or_malformed_results_cannot_satisfy_the_guard(self):
        self.capture('pvrm',probe='previous-probe')
        with self.assertRaisesRegex(ValueError,'stale or malformed'):self.verify()
        self.receipts.unlink();self.capture('pvrm',{'rows':[{}]})
        with self.assertRaisesRegex(ValueError,'stale or malformed'):self.verify()
    def test_cache_hits_produce_new_receipts_without_reparsing(self):
        tmp=self.root/'.tmp';tmp.mkdir();(tmp/'source-probe.json').write_text(json.dumps({'probe_id':'fixture-probe'}))
        context={'pdf_url':URL};self.pvrm.parse(self.pdf,context,lambda _snapshot:bundle())
        def execute(*, on_parse):
            cache = PdfParseCache(self.pvrm.version, self.pvrm.directory, on_parse=on_parse)
            cache.parse(self.pdf, context, lambda _snapshot: self.fail('valid cache must be reused'))
            self.assertEqual(cache.hits, 1)
            return 0
        with patch.object(run_cached_builder,'ROOT',self.root),patch.object(run_cached_builder,'RECEIPTS',self.receipts),patch.object(build_dataset,'build',side_effect=execute):
            run_cached_builder.run_builder('pvrm',reset=True)
        record=json.loads(self.receipts.read_text());self.assertTrue(record['schema_valid']);self.assertEqual(record['row_count'],1);self.assertEqual(record['probe_id'],'fixture-probe');self.assertEqual(record['sha256'],self.sha)
    def test_zero_cached_rows_cannot_remove_an_unchanged_nonempty_source(self):
        value=bundle();value['rows']=[]
        run_cached_builder.capture_result({'pdf_url': URL}, self.pvrm.version, self.sha, value,
                                          'fixture-probe', self.receipts, expected_nonempty=True)
        self.probe['updates']=[]
        with self.assertRaisesRegex(ValueError,'previously nonempty') as error:self.verify()
        self.assertIn(URL,str(error.exception))
        self.assertIn('pvrm:',str(error.exception))
    def test_builder_caught_parser_exception_still_leaves_a_failed_receipt(self):
        tmp=self.root/'.tmp';tmp.mkdir();(tmp/'source-probe.json').write_text(json.dumps({'probe_id':'fixture-probe'}))
        def failed(_snapshot):raise RuntimeError('parser failed')
        def execute(*, on_parse):
            cache = PdfParseCache(self.pvrm.version, self.pvrm.directory, on_parse=on_parse)
            try:cache.parse(self.pdf,{'pdf_url':URL},failed)
            except RuntimeError:pass
            return 0
        with patch.object(run_cached_builder,'ROOT',self.root),patch.object(run_cached_builder,'RECEIPTS',self.receipts),patch.object(build_dataset,'build',side_effect=execute):
            run_cached_builder.run_builder('pvrm',reset=True)
        self.assertFalse(json.loads(self.receipts.read_text())['schema_valid'])
        with self.assertRaisesRegex(ValueError,'stale or malformed'):self.verify()
    def test_merged_workbook_counts_do_not_create_a_false_pdf_baseline(self):
        tmp=self.root/'.tmp';tmp.mkdir();(tmp/'source-probe.json').write_text(json.dumps({'probe_id':'fixture-probe'}))
        data=self.root/'data/tvrm_physical';data.mkdir(parents=True)
        (data/'auctions.json').write_text(json.dumps([{'pdf_url':URL,'entry_count':220}]))
        (data/'results.slim.json').write_text(json.dumps([{'pdf_url':URL,'source_type':'xlsx_exact_dates'}]))
        context={'pdf_url':URL,'kind':'physical'};value=bundle('physical');value['rows']=[]
        def execute(*, on_parse):
            cache = PdfParseCache(self.tvrm.version, self.tvrm.directory, on_parse=on_parse)
            cache.parse(self.pdf, context, lambda _snapshot: value)
            return 0
        with patch.object(run_cached_builder,'ROOT',self.root),patch.object(run_cached_builder,'RECEIPTS',self.receipts),patch.object(build_tvrm_dataset,'build',side_effect=execute):
            run_cached_builder.run_builder('tvrm',reset=True)
        self.assertFalse(json.loads(self.receipts.read_text())['expected_nonempty'])
        self.probe['updates']=[];self.verify()
        self.probe['updates']=[{'url':URL,'sha256':self.sha,'kind':'physical'}]
        with self.assertRaisesRegex(ValueError,'zero extracted rows'):self.verify()

if __name__=='__main__':unittest.main()
