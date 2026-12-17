from __future__ import annotations
import hashlib,json,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import build_tvrm_dataset as builder
import refresh_sources
import tvrm_eauction_pdf
from trusted_sources import eauction_reference

ROOT=Path(__file__).resolve().parents[1]
URL='https://e-auction.td.gov.hk/en/auctions/history?result=78&date=2026-11-05'
class EauctionPlatformTests(unittest.TestCase):
    def test_only_canonical_public_round_references_are_accepted(self):
        self.assertEqual(eauction_reference(URL),{'id':78,'date':'2026-11-05'})
        for bad in [URL+'&x=1',URL+'#token',URL.replace('https:','http:'),URL.replace('78','0'),URL.replace('2026-11-05','2026-02-30')]:
            self.assertIsNone(eauction_reference(bad))
        self.assertEqual(builder.extract_date_from_href(URL),'2026-11-05')
    def test_inventory_retains_platform_rounds_and_exact_download_hash_is_required(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            for folder in ['data','data/tvrm_physical','data/tvrm_eauction']:
                base=root/folder;base.mkdir(parents=True,exist_ok=True)
                (base/'auctions.json').write_text('[]');(base/'sources.tsv').write_text('')
            source=root/'.tmp/eauction-pdfs/78.pdf';source.parent.mkdir(parents=True);source.write_bytes(b'%PDF-fixture')
            item={'url':URL,'date':'2026-11-05','kind':'eauction','sha256':hashlib.sha256(source.read_bytes()).hexdigest(),
                  'content_sha256':'a'*64}
            with patch.object(refresh_sources, 'content_digest', return_value=item['content_sha256']) as fingerprint:
                self.assertEqual(refresh_sources.apply_updates({'updates':[item]},root),1)
                self.assertEqual(builder.load_urls_file(root/'data/tvrm_eauction/urls.all.txt'),[URL])
                destination=root/'data/tvrm_eauction/pdfs'/builder.local_pdf_name(item['date'],URL)
                self.assertEqual(destination.read_bytes(),source.read_bytes())
                item['sha256']='0'*64
                with self.assertRaisesRegex(ValueError,'hash no longer matches'):
                    refresh_sources.apply_updates({'updates':[item]},root)
                fingerprint.assert_called_once_with(source.read_bytes())
    def test_platform_dates_and_proceeds_are_verified_before_publication(self):
        source = builder.AuctionPdf("eauction", "2026-11-05", "", URL)
        cases = [
            ("2026年11月5日至2026年11月9日", 2000, "reconcile"),
            ("2026年10月22日至2026年10月26日", 1000, "dates differ"),
        ]
        for label, proceeds, expected_error in cases:
            with self.subTest(label=label, proceeds=proceeds), \
                    patch.object(tvrm_eauction_pdf, "read_eauction_pdf_text", return_value=f"{label}\nAB 123 1,000"), \
                    patch.object(tvrm_eauction_pdf, "extract_total_sale_proceeds", return_value=proceeds):
                with self.assertRaisesRegex(ValueError, expected_error):
                    builder.parse_tvrm_document("eauction", Path("fixture.pdf"), source, None, None)
    def test_scheduled_collection_precedes_plan_and_remains_model_free(self):
        workflow=(ROOT/'.github/workflows/auto-update.yml').read_text()
        self.assertLess(workflow.index('node scripts/eauction_source.mjs observe'),workflow.index('node scripts/refresh_control.mjs plan'))
        self.assertLess(workflow.index('pypdfium2==5.15.2'),workflow.index('node scripts/eauction_source.mjs observe'))
        self.assertNotIn('OPENAI_API_KEY',workflow)

class EauctionCoverageAlertTests(unittest.TestCase):
    def test_matching_generated_files_cannot_hide_an_overdue_platform_check(self):
        from datetime import datetime,timezone
        import auto_heal_update as heal
        now=datetime(2026,11,15,12,tzinfo=timezone.utc)
        rules=json.loads((ROOT/'.github/autoheal/rules.json').read_text())
        for checked in [None,'2026-11-14T00:00:00Z']:
            observer={'eauction_observation':{'enabled':True,'checked_at':checked,'sources_observed':3}}
            plan=heal.classify('',{'status':'current'},rules,observer=observer,observer_verified=True,now=now)
            self.assertEqual(plan['classification'],'eauction_coverage_overdue')
            self.assertEqual(plan['action'],'alert_human')
            self.assertFalse(plan['llm_escalation_required'])
    def test_pdf_archive_and_original_official_reference_remain_distinct(self):
        import build_cloudflare_public as publish
        from trusted_sources import eauction_pdf_url
        self.assertEqual(eauction_pdf_url(URL),'https://plate.hk/auction-sources/eauction/78.pdf')
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);base=root/'data/tvrm_eauction';(base/'pdfs').mkdir(parents=True)
            raw=b'%PDF-original-byte-evidence';(base/'pdfs/result.pdf').write_bytes(raw)
            (base/'sources.tsv').write_text('result.pdf\t'+URL+'\n')
            verified = {"source_url": URL, "source_sha256": hashlib.sha256(raw).hexdigest()}
            with patch.object(publish,'ROOT',root), patch('verified_auction_rounds.load_verified_rounds', return_value=[verified]):
                publish.copy_eauction_source_pdfs(root/'public')
                (base/'pdfs/result.pdf').write_bytes(raw + b'changed')
                with self.assertRaisesRegex(ValueError, 'Verified E-Auction PDF changed'):
                    publish.copy_eauction_source_pdfs(root/'changed')
            self.assertEqual((root/'public/auction-sources/eauction/78.pdf').read_bytes(),raw)

    def test_public_archive_copy_uses_the_refreshed_pdf_when_aliases_share_a_round(self):
        import build_cloudflare_public as publish

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for folder in ("data", "data/tvrm_physical", "data/tvrm_eauction"):
                dataset = root / folder
                (dataset / "pdfs").mkdir(parents=True)
                (dataset / "auctions.json").write_text("[]")
                (dataset / "sources.tsv").touch()
            base = root / "data/tvrm_eauction"
            preferred_name = "2026-11-05_current.pdf"
            old_name = "1970-01-01_old.pdf"
            (base / "pdfs" / preferred_name).write_bytes(b"%PDF-preferred")
            (base / "pdfs" / old_name).write_bytes(b"%PDF-old-placeholder")
            entries = f"{preferred_name}\t{URL}\n{old_name}\t{URL}\n"
            (base / "sources.tsv").write_text(entries)
            preferred = refresh_sources.pdf_inventory(root)[URL]["paths"][0]
            self.assertEqual(preferred.name, preferred_name)
            with patch.object(publish, "ROOT", root), patch("verified_auction_rounds.load_verified_rounds", return_value=[]):
                publish.copy_eauction_source_pdfs(root / "public")
            self.assertEqual((root / "public/auction-sources/eauction/78.pdf").read_bytes(), preferred.read_bytes())

            conflicting_url = URL.replace("2026-11-05", "2026-11-06")
            (base / "sources.tsv").write_text(entries + f"{old_name}\t{conflicting_url}\n")
            with patch.object(publish, "ROOT", root), patch("verified_auction_rounds.load_verified_rounds", return_value=[]):
                with self.assertRaisesRegex(ValueError, "Conflicting E-Auction references for round 78"):
                    publish.copy_eauction_source_pdfs(root / "conflicting")
            self.assertFalse((root / "conflicting/auction-sources/eauction/78.pdf").exists())


class EauctionFullRecoveryTests(unittest.TestCase):
    def test_full_recovery_keeps_the_verified_platform_source_and_fee_marker(self):
        import shutil
        import parse_tvrm_pdfs as full
        original=ROOT/'data/tvrm_eauction/pdfs'/builder.local_pdf_name('2026-11-05',URL)
        with tempfile.TemporaryDirectory() as directory:
            base=Path(directory);(base/'pdfs').mkdir()
            shutil.copyfile(original,base/'pdfs'/original.name)
            (base/'sources.tsv').write_text(original.name+'\t'+URL+'\n')
            with patch.object(full, "read_eauction_pdf_text", wraps=full.read_eauction_pdf_text) as read_pdf, \
                    patch.object(tvrm_eauction_pdf, "read_eauction_pdf_text") as duplicate_read:
                self.assertEqual(full.build_dataset(base,'eauction'),0)
            read_pdf.assert_called_once_with(base / "pdfs" / original.name)
            duplicate_read.assert_not_called()
            rows=json.loads((base/'results.slim.json').read_text())
            self.assertEqual(len(rows),220)
            self.assertEqual(sum(row['amount_hkd'] or 0 for row in rows),1566000)
            fee=next(row for row in rows if row['single_line']=='KP 2734')
            self.assertEqual(fee['amount_raw'],'@1,000')
            self.assertEqual(fee['source_url'],URL)
            self.assertEqual(fee['pdf_url'],'https://plate.hk/auction-sources/eauction/78.pdf')


class PendingPublicationCoverageTests(unittest.TestCase):
    def test_a_fresh_source_check_cannot_hide_results_awaiting_publication(self):
        from datetime import datetime,timezone
        import auto_heal_update as heal
        now=datetime(2026,11,15,12,tzinfo=timezone.utc)
        rules=json.loads((ROOT/'.github/autoheal/rules.json').read_text())
        observer={'pending_source_count':3,'lease_until':0,
                  'eauction_observation':{'enabled':True,'checked_at':now.isoformat(),'sources_observed':3}}
        plan=heal.classify('',{'status':'current'},rules,observer=observer,observer_verified=True,now=now)
        self.assertEqual(plan['classification'],'source_publication_pending')
        self.assertEqual(plan['action'],'alert_human')
        observer['lease_until']=int(now.timestamp())+3600
        plan=heal.classify('',{'status':'current'},rules,observer=observer,observer_verified=True,now=now)
        self.assertEqual(plan['classification'],'source_publication_in_progress')
        self.assertEqual(plan['action'],'no_op')

    def test_publication_in_progress_never_masks_source_credentials_or_test_failures(self):
        from datetime import datetime,timezone
        import auto_heal_update as heal
        now=datetime(2026,11,15,12,tzinfo=timezone.utc)
        observer={'pending_source_count':3,'lease_until':int(now.timestamp())+3600}
        rules=json.loads((ROOT/'.github/autoheal/rules.json').read_text())
        for failure in ['SOURCE_PARSE_UNVERIFIED','Set the CLOUDFLARE_API_TOKEN','FAIL: test_platform (test_module.Platform)']:
            plan=heal.classify(failure,{'status':'current'},rules,observer=observer,observer_verified=True,now=now)
            self.assertNotEqual(plan['action'],'no_op')
