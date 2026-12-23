import importlib.util
import json
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import asset_copy, compact_search_index
from scripts.public_result_exports import normalize_api_index_for_publish, write_bounded_results


ROOT = Path(__file__).resolve().parents[1]


def _load_script(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / filename)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load {filename}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class BackendBuildContractTests(unittest.TestCase):
    def test_default_release_targets_are_independent_with_a_fixed_clock(self) -> None:
        code = """
from datetime import datetime
from pathlib import Path
import sys
from unittest.mock import patch

sys.path.insert(0, sys.argv[1])
import package_release as release

class FixedTime(datetime):
    @classmethod
    def now(cls):
        return cls(2026, 11, 28, 5, 28, 1)

root = Path(sys.argv[2])
with patch.object(release, "ROOT", root), patch.object(release, "datetime", FixedTime), \
        patch.object(release, "package_release") as write:
    for args in ([], ["--smoke"], ["--smoke"], ["named.tar.gz"]):
        with patch.object(sys, "argv", ["package_release.py", *args]):
            assert release.main() == 0
    assert write.call_args.args == (root / "named.tar.gz",)
"""
        with tempfile.TemporaryDirectory() as directory:
            result = subprocess.run(
                [sys.executable, "-c", code, str(ROOT / "scripts"), directory],
                check=True, capture_output=True, text=True, timeout=15,
            )
        full, smoke, next_smoke, explicit = result.stdout.splitlines()
        self.assertEqual(len({full, smoke, next_smoke}), 3)
        self.assertIn("-full-", Path(full).name)
        self.assertIn("-smoke-", Path(smoke).name)
        self.assertIn("-smoke-", Path(next_smoke).name)
        self.assertEqual(explicit, "named.tar.gz")

    def test_asset_copy_preserves_the_previous_file_on_partial_copy_or_timeout(self) -> None:
        def interrupted_copy(_source, output, *, length):
            output.write(b"partial copy")
            raise OSError("fixture interrupted transfer")

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, destination = root / "source.json", root / "target.json"
            source.write_bytes(b"complete replacement")
            destination.write_bytes(b"last good")

            with patch.object(asset_copy.subprocess, "run", side_effect=subprocess.TimeoutExpired("cp", 10)):
                with self.assertRaisesRegex(RuntimeError, "Timed out clone-copying"):
                    asset_copy.copy_file_bytes(source, destination)
            self.assertEqual(destination.read_bytes(), b"last good")

            with patch.object(asset_copy.subprocess, "run", side_effect=subprocess.CalledProcessError(1, "cp")):
                with patch.object(asset_copy.shutil, "copyfileobj", side_effect=interrupted_copy):
                    with self.assertRaisesRegex(OSError, "interrupted transfer"):
                        asset_copy.copy_file_bytes(source, destination)
                self.assertEqual(destination.read_bytes(), b"last good")
                asset_copy.copy_file_bytes(source, destination)
            self.assertEqual(destination.read_bytes(), b"complete replacement")
            self.assertEqual(set(root.iterdir()), {source, destination})

    def test_release_archive_preserves_its_boundary_and_previous_output(self) -> None:
        module = _load_script("in_progress_copy_test", "build_cloudflare_public.py")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            checkout = root / "checkout"
            source = checkout / "api/v1/all"
            stage = root / "stage"
            pending = source / f"{asset_copy.COPY_TEMP_PREFIX}fixture"
            pending.mkdir(parents=True)
            (pending / "contents").write_bytes(b"partial copy")
            (source / "stable.json").write_bytes(b"[]")
            for filename in ("._stable.json", ".DS_Store"):
                (source / filename).write_bytes(b"fixture local metadata")
            module.copy_path(source, stage)
            self.assertEqual([path.name for path in stage.iterdir()], ["stable.json"])

            scripts_dir = checkout / "scripts"
            scripts_dir.mkdir()
            for name in (
                "package_release.sh", "package_release.py", "asset_copy.py", "publish_assets.py",
                "market_snapshot_files.py", "market_snapshot_files.json",
            ):
                shutil.copyfile(ROOT / "scripts" / name, scripts_dir / name)
            for relative in ("data", "assets", "plates", "auction-results"):
                (checkout / relative).mkdir()
            icons = ["favicon.ico", "apple-touch-icon.png", "apple-touch-icon-precomposed.png"]
            for name in [path.name for path in ROOT.glob("*.html")] + icons + [
                "sitemap.xml", "robots.txt", "llms.txt", "agent.md", "sw.js"
            ]:
                (checkout / name).touch()
            private = checkout / "data/market"
            private.mkdir()
            for name in ("28car.active.json", "28car.active.contacts.json"):
                (private / name).write_text("fixture private input")
            package = root / "release.tar.gz"
            subprocess.run(["bash", str(scripts_dir / "package_release.sh"), str(package)], check=True, capture_output=True)
            with tarfile.open(package) as archive:
                names = archive.getnames()
            self.assertIn("api/v1/all/stable.json", names)
            self.assertTrue(set(icons) <= set(names))
            self.assertFalse(any(asset_copy.COPY_TEMP_PREFIX in name for name in names))
            self.assertFalse(any(name == "data/market" or name.startswith("data/market/") for name in names))
            self.assertFalse(any(Path(name).name == ".DS_Store" or Path(name).name.startswith("._") for name in names))

            original = package.read_bytes()
            package.chmod(0o600)
            (checkout / "index.html").unlink()
            command = ["bash", str(scripts_dir / "package_release.sh"), str(package)]
            failed = subprocess.run(command, capture_output=True)
            self.assertNotEqual(failed.returncode, 0)
            self.assertIn(b"index.html", failed.stderr)
            self.assertEqual(failed.stdout, b"")
            self.assertEqual(package.read_bytes(), original)
            self.assertFalse(list(root.glob(f"{asset_copy.COPY_TEMP_PREFIX}*")))

            (checkout / "index.html").write_text("complete replacement")
            subprocess.run(command, check=True, capture_output=True)
            with tarfile.open(package) as archive, archive.extractfile("index.html") as page:
                self.assertEqual(page.read(), b"complete replacement")
            self.assertEqual(package.stat().st_mode & 0o777, 0o600)

            nested = checkout / "data/release[1].tar.gz"
            nested.write_bytes(b"previous archive")
            sibling = checkout / "data/sub/data/release[1].tar.gz"
            sibling.parent.mkdir(parents=True)
            sibling.hardlink_to(nested)
            subprocess.run(["bash", str(scripts_dir / "package_release.sh"), str(nested)],
                           check=True, capture_output=True)
            with tarfile.open(nested) as archive:
                self.assertNotIn("data/release[1].tar.gz", archive.getnames())
                with archive.extractfile("data/sub/data/release[1].tar.gz") as member:
                    self.assertEqual(member.read(), b"previous archive")

            required = checkout / "index.html"
            failed = subprocess.run(["bash", str(scripts_dir / "package_release.sh"), str(required)],
                                    capture_output=True)
            self.assertNotEqual(failed.returncode, 0)
            self.assertIn(b"overwrite a required input", failed.stderr)
            self.assertEqual(required.read_text(), "complete replacement")

    def test_private_contact_build_keeps_the_signal_schema_separate(self) -> None:
        module = _load_script('contact_build_test', 'build_cloudflare_public.py')
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            module.ROOT = root
            publish = root / 'publish'
            source = root / 'data' / 'market' / '28car.active.json'
            source.parent.mkdir(parents=True)
            observed = '2026-10-06T00:00:00Z'
            offer = {'listing_id': 'n100001', 'source_url': 'https://m.28car.com/num_dsp.php?h_vid=1', 'price_type': 'fixed', 'asking_price_hkd': 88000, 'first_seen_at': observed, 'last_seen_at': observed}
            snapshot = {'schema_version': 1, 'source': '28car', 'scraped_at': observed, 'fresh_for_hours': 72, 'coverage': {'complete': True}, 'signals': {'TEST8': [offer]}}
            contacts = {'schema_version': 1, 'source': '28car', 'scraped_at': observed, 'coverage': {'complete': True}, 'contacts': {'n100001': {'plate': 'TEST8', 'whatsapp_number': '85261112222', 'observed_at': observed}}}
            source.write_text(json.dumps(snapshot))
            companion = source.with_name('28car.active.contacts.json')
            companion.write_text(json.dumps(contacts))
            module.copy_private_market_signals(publish)
            target = publish / '_market' / '28car'
            self.assertNotIn('61112222', (target / 'T.json').read_text())
            self.assertNotIn('61112222', (target / 'manifest.json').read_text())
            browse = (target / 'browse.json').read_text()
            self.assertNotIn('61112222', browse)
            self.assertEqual(json.loads(browse)['rows'][0][3:], ['n100001', True])
            self.assertFalse((target / 'contacts').exists())
            self.assertEqual(json.loads((target / 'T.json').read_text())['eligible_listing_ids'], ['n100001'])
            for path in publish.rglob('*.json'):
                self.assertNotIn('61112222', path.read_text())
                self.assertNotIn('whatsapp_number', path.read_text())
            companion.rename(root / 'raw.json')
            projection = {key: value for key, value in contacts.items() if key != 'contacts'}
            projection['eligible'] = {'n100001': 'TEST8'}
            source.with_name('28car.active.eligibility.json').write_text(json.dumps(projection))
            module.copy_private_market_signals(root / 'restored')
            restored = root / 'restored' / '_market' / '28car'
            self.assertEqual((restored / 'T.json').read_bytes(), (target / 'T.json').read_bytes())
            self.assertEqual((restored / 'browse.json').read_bytes(), (target / 'browse.json').read_bytes())
            contacts['contacts']['n100001']['plate'] = 'OTHER8'
            companion.write_text(json.dumps(contacts))
            with self.assertRaisesRegex(RuntimeError, 'Invalid private WhatsApp contact'):
                module.copy_private_market_signals(publish)
            contacts['scraped_at'] = '2026-01-01T00:00:00Z'
            companion.write_text(json.dumps(contacts))
            with self.assertRaisesRegex(RuntimeError, 'Contact snapshot does not match'):
                module.copy_private_market_signals(publish)

    def test_tracked_catalog_matches_published_chunk_contract(self) -> None:
        index = json.loads((ROOT / "api" / "v1" / "index.json").read_text(encoding="utf-8"))
        all_manifest = json.loads((ROOT / "data" / "all" / "issues.manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(index["generated_at"], all_manifest["generated_at"])
        for dataset, metadata in index["datasets"].items():
            self.assertNotIn("results_slim", metadata["files"])
            self.assertEqual(
                metadata["files"]["results_chunks_manifest"],
                f"/api/v1/{dataset}/results.chunks.json",
            )

    def test_cloudflare_results_export_has_bounded_sort_indexes(self) -> None:
        rows = [
            {"single_line": "B 2", "auction_date": "2025-01-01", "amount_hkd": None},
            {"single_line": "C 3", "auction_date": "2024-01-01", "amount_hkd": 50},
            {"single_line": "A 1", "auction_date": "2026-01-01", "amount_hkd": 100},
        ]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / "api" / "v1" / "all" / "results.slim.json"
            source.parent.mkdir(parents=True)
            source.write_text(json.dumps(rows), encoding="utf-8")
            child_source = root / "api" / "v1" / "tvrm_physical" / "results.slim.json"
            child_source.parent.mkdir(parents=True)
            child_source.write_text(json.dumps(rows), encoding="utf-8")
            publish = root / "publish"
            write_bounded_results(source, publish / "api/v1/all", "all", chunk_rows=2)
            write_bounded_results(child_source, publish / "api/v1/tvrm_physical", "tvrm_physical", chunk_rows=2)

            dataset_dir = publish / "api" / "v1" / "all"
            manifest = json.loads((dataset_dir / "results.chunks.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["schema_version"], 1)
            self.assertEqual(manifest["format"], "json-array-chunks")
            self.assertEqual(manifest["chunks"], [
                {"file": "results.chunks/0000.json", "count": 2, "start": 0, "end": 1},
                {"file": "results.chunks/0001.json", "count": 1, "start": 2, "end": 2},
            ])
            self.assertEqual(set(manifest["sort_indexes"]), {"amount_desc", "amount_asc", "plate_asc"})

            def ordered_plates(sort: str) -> list[str]:
                result = []
                for chunk in manifest["sort_indexes"][sort]["chunks"]:
                    result.extend(json.loads((dataset_dir / chunk["file"]).read_text(encoding="utf-8")))
                return [row["single_line"] for row in result]

            self.assertEqual(ordered_plates("amount_desc"), ["A 1", "C 3", "B 2"])
            self.assertEqual(ordered_plates("amount_asc"), ["B 2", "C 3", "A 1"])
            self.assertEqual(ordered_plates("plate_asc"), ["A 1", "B 2", "C 3"])
            child_manifest = json.loads(
                (publish / "api" / "v1" / "tvrm_physical" / "results.chunks.json").read_text(encoding="utf-8")
            )
            self.assertEqual(set(child_manifest["sort_indexes"]), {"amount_desc", "amount_asc", "plate_asc"})

            index_path = publish / "api" / "v1" / "index.json"
            index_path.write_text(json.dumps({
                "datasets": {
                    "all": {"files": {"results_slim": "/api/v1/all/results.slim.json"}},
                },
            }), encoding="utf-8")
            publish_index, _ = normalize_api_index_for_publish(publish, json.loads(index_path.read_text(encoding="utf-8")))
            self.assertNotIn("results_slim", publish_index["datasets"]["all"]["files"])
            self.assertEqual(
                publish_index["datasets"]["all"]["files"]["results_chunks_manifest"],
                "/api/v1/all/results.chunks.json",
            )

            compact_search_index.build_complete_search_index([
                {
                    "dataset_key": "pvrm",
                    "auction_key": "pvrm::2026-01-01",
                    "auction_date": "2026-01-01",
                    "single_line": "A8",
                    "amount_hkd": 100,
                },
            ], dataset_dir)
            search_meta = json.loads((dataset_dir / "search-index" / "meta.json").read_text(encoding="utf-8"))
            self.assertEqual(search_meta["char_counts"]["8"], 1)
            char_rows = json.loads(
                (dataset_dir / "search-index" / "char1" / "8.json").read_text(encoding="utf-8")
            )["rows"]
            self.assertEqual(len(char_rows), 1)

    def test_browse_writer_rejects_capacity_overflow_before_replacing_the_index(self) -> None:
        rows = [{"single_line": plate} for plate in ("AB88", "CD88", "EF88")]
        with tempfile.TemporaryDirectory() as directory:
            dataset_dir = Path(directory)
            with (
                patch.object(compact_search_index, "MAX_BROWSE_SHARDS", 2),
                patch.object(compact_search_index, "MAX_BROWSE_SHARD_ROWS", 1),
            ):
                compact_search_index.build_complete_search_index(rows[:2], dataset_dir)
                index = dataset_dir / "search-index"
                before = {path.relative_to(index): path.read_bytes() for path in index.rglob("*.json")}
                self.assertEqual(
                    json.loads(before[Path("meta.json")])["browse_chunks"],
                    ["browse/0000.json", "browse/0001.json"],
                )
                with self.assertRaisesRegex(ValueError, "3 rows, above capacity 2"):
                    compact_search_index.build_complete_search_index(rows, dataset_dir)
                self.assertEqual(
                    {path.relative_to(index): path.read_bytes() for path in index.rglob("*.json")},
                    before,
                )

    def test_public_catalog_advertises_chunk_manifest_not_removed_flat_file(self) -> None:
        module = _load_script("build_public_api_contract", "build_public_api.py")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            module.API = root / "api" / "v1"
            module.DATA = root / "data"
            datasets = ("all", "pvrm", "tvrm_physical", "tvrm_eauction", "tvrm_legacy")
            for dataset in datasets:
                base = module.DATA if dataset == "pvrm" else module.DATA / dataset
                base.mkdir(parents=True, exist_ok=True)
                manifest = {"issue_count": 0, "total_rows": 0, "issues": []}
                if dataset == "all":
                    manifest["generated_at"] = "2026-08-12"
                (base / "issues.manifest.json").write_text(
                    json.dumps(manifest),
                    encoding="utf-8",
                )
                (base / "auctions.json").write_text("[]", encoding="utf-8")
                (base / "results.slim.json").write_text("[]", encoding="utf-8")
                (base / "preset.amount_desc.top1000.json").write_text("[]", encoding="utf-8")

            module.build()

            index = json.loads((module.API / "index.json").read_text(encoding="utf-8"))
            self.assertEqual(index["generated_at"], "2026-08-12")
            self.assertEqual(tuple(index["datasets"]), datasets)
            for dataset, metadata in index["datasets"].items():
                self.assertNotIn("results_slim", metadata["files"])
                self.assertEqual(
                    metadata["files"]["results_chunks_manifest"],
                    f"/api/v1/{dataset}/results.chunks.json",
                )
                export_manifest = json.loads(
                    (module.API / dataset / "results.chunks.json").read_text(encoding="utf-8")
                )
                for chunk in export_manifest["chunks"]:
                    self.assertTrue((module.API / dataset / chunk["file"]).exists())
                self.assertEqual(metadata["results_export"]["format"], "json-array-chunks")

            openapi = (ROOT / "api" / "openapi.yaml").read_text(encoding="utf-8")
            self.assertNotIn("/api/v1/{dataset}/results.slim.json", openapi)
            self.assertIn("/api/v1/{dataset}/results.chunks.json", openapi)

            all_manifest_path = module.DATA / "all" / "issues.manifest.json"
            all_manifest = json.loads(all_manifest_path.read_text(encoding="utf-8"))
            all_manifest.pop("generated_at")
            all_manifest_path.write_text(json.dumps(all_manifest), encoding="utf-8")
            module.build()
            rebuilt_index = json.loads((module.API / "index.json").read_text(encoding="utf-8"))
            self.assertIsNone(rebuilt_index["generated_at"])


if __name__ == "__main__":
    unittest.main()
