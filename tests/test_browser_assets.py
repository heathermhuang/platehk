import hashlib
from pathlib import Path
import re
import sys
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from auction_datasets import render_dataset_module, render_openapi_dataset_enums
from browser_assets import CLASSIC_MODULES, render_precache, stamp_browser_assets


WORKER = """const CACHE_VERSION = 'before';
const SHELL_PAGES = ["./", "./index.html", "./plates/index.html"];
const SHELL_ASSETS = [];
const RUNTIME_ASSETS = ["./assets/legacy.mjs?v=2"];
"""


class BrowserAssetTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.target = Path(temporary.name)
        self.enterContext(patch("browser_assets.HOMEPAGE_SCRIPT_DEPENDENCIES", {"main.js": ()}))
        self.write("sw.js", WORKER)
        self.write("index.html", """
<head>
<script defer src="/assets/main.js?v=old"></script>
<script type="module" src="./assets/entry.js?v=3"></script>
<link rel="stylesheet" href="./assets/site.css?v=old">
<link rel="alternate" href="/api/v1/index.json">
<script src="https://external.example/something.js"></script>
</head>
""")
        self.write("plates/index.html", '<script defer src="../assets/directory.js?v=9"></script>')
        self.write("contact.html", '<script src="/assets/private.js"></script>')
        self.write("assets/main.js", "console.log('main');")
        self.write("assets/site.css", "body { color: black }")
        self.write("assets/directory.js", "console.log('directory');")
        self.write("assets/entry.js", "import { result } from './nested.mjs?v=4'; export { result };")
        self.write("assets/nested.mjs", "export { result } from './leaf.mjs';")
        self.write("assets/leaf.mjs", "export const result = true;")
        self.write("assets/legacy.mjs", "export { result } from './legacy-leaf.mjs';")
        self.write("assets/legacy-leaf.mjs", "export const result = false;")
        self.write("assets/analytics.js", "console.log('analytics');")
        for name in CLASSIC_MODULES:
            path = f"assets/{name}.mjs"
            self.write(path, (ROOT / path).read_text(encoding="utf-8"))
        self.write("assets/auction-datasets.mjs", "// outdated registry")
        self.write("assets/private.js", "console.log('private');")

    def write(self, path, source):
        filename = self.target / path
        filename.parent.mkdir(parents=True, exist_ok=True)
        filename.write_text(source, encoding="utf-8")

    def test_precache_includes_nested_assets_and_excludes_private_or_external_pages(self):
        source = render_precache(self.target, WORKER)
        for asset in (
            "./assets/main.js?v=old", "./assets/site.css?v=old", "./assets/directory.js?v=9",
            "./assets/entry.js?v=3", "./assets/nested.mjs?v=4", "./assets/leaf.mjs",
            "./assets/legacy.mjs?v=2", "./assets/legacy-leaf.mjs",
        ):
            self.assertIn(f'"{asset}"', source)
        for excluded in ("external.example", "private.js", "api/v1/index.json"):
            self.assertNotIn(excluded, source)
        self.assertEqual(source.count('"./assets/main.js?v=old"'), 1)

    def test_asset_versioning_precedes_precache_and_service_worker_policy_changes_cache_version(self):
        with patch("browser_assets.STAMPED_ASSETS", ("main.js", "site.css")):
            stamp_browser_assets(self.target)
            registry = (self.target / "assets/auction-datasets.mjs").read_text()
            self.assertEqual(registry, render_dataset_module())
            sw = self.target / "sw.js"
            original = sw.read_text()
            version = hashlib.sha256((self.target / "assets/main.js").read_bytes()).hexdigest()[:12]
            self.assertIn(f'"/assets/main.js?v={version}"', (self.target / 'index.html').read_text())
            self.assertIn(f'"./assets/main.js?v={version}"', original)

            stamp_browser_assets(self.target)
            self.assertEqual(sw.read_text(), original)
            sw.write_text(original + "\n// Changed fetch policy\n")
            stamp_browser_assets(self.target)
            self.assertNotEqual(self.cache_version(original), self.cache_version(sw.read_text()))

    def test_private_market_changes_do_not_change_the_browser_generation(self):
        with patch("browser_assets.STAMPED_ASSETS", ("main.js", "site.css")):
            stamp_browser_assets(self.target, server_only_roots=("_market",))
            sw = self.target / "sw.js"
            original = sw.read_text()

            self.write("_market/28car/contacts/A.json", '{"status":"fixture"}')
            self.write("_market/28car/fixture.html", '<head></head>')
            stamp_browser_assets(self.target, server_only_roots=("_market",))
            self.assertEqual(sw.read_text(), original)
            self.assertEqual((self.target / "_market/28car/fixture.html").read_text(), '<head></head>')

            self.write("data/audit.json", '{"status":"fixture"}')
            stamp_browser_assets(self.target, server_only_roots=("_market",))
            self.assertNotEqual(self.cache_version(sw.read_text()), self.cache_version(original))

    def test_server_only_runtime_path_cannot_enter_the_precache(self):
        source = WORKER.replace("./assets/legacy.mjs?v=2", "./_market/28car/meta.json")
        with self.assertRaisesRegex(ValueError, "Server-only asset in browser precache"):
            render_precache(self.target, source, server_only_roots=("_market",))

    def test_missing_shell_asset_halts_publication(self):
        (self.target / "assets/directory.js").unlink()
        with self.assertRaisesRegex(FileNotFoundError, "Missing shell asset"):
            render_precache(self.target, WORKER)

    def test_homepage_preflight_rejects_a_missing_or_late_classic_provider(self):
        with patch("browser_assets.HOMEPAGE_SCRIPT_DEPENDENCIES", {"main.js": ("dependency.js",)}):
            self.write("assets/dependency.js", "window.fixture = true;")
            with self.assertRaisesRegex(ValueError, "Missing homepage bootstrap scripts: dependency.js"):
                render_precache(self.target, WORKER)
            for tags in (
                '<script src="./assets/main.js"></script><script src="./assets/dependency.js"></script>',
                '<script defer src="./assets/dependency.js"></script><script src="./assets/main.js"></script>',
            ):
                self.write("index.html", tags)
                with self.assertRaisesRegex(ValueError, "dependency.js to execute before main.js"):
                    render_precache(self.target, WORKER)

            self.write("index.html", '<script defer src="./assets/main.js"></script><script src="./assets/dependency.js"></script>')
            compiled = render_precache(self.target, WORKER)
            self.assertIn('"./assets/dependency.js"', compiled)

    def test_homepage_preflight_rejects_inert_async_and_duplicate_providers(self):
        main = '<script src="./assets/main.js"></script>'
        provider = '<script src="./assets/dependency.js"></script>'
        self.write("assets/dependency.js", "window.fixture = true;")
        with patch("browser_assets.HOMEPAGE_SCRIPT_DEPENDENCIES", {"main.js": ("dependency.js",)}):
            for tags, error in (
                (f"<template>{provider}</template>{main}", "Missing homepage bootstrap scripts"),
                (f"<script async src='./assets/dependency.js'></script>{main}", "classic script for dependency.js"),
                (f"<script type='module' src='./assets/dependency.js'></script>{main}", "classic script for dependency.js"),
                (provider + provider + main, "Duplicate homepage bootstrap script"),
            ):
                self.write("index.html", tags)
                with self.assertRaisesRegex(ValueError, error):
                    render_precache(self.target, WORKER)

    def test_missing_authored_runtime_asset_halts_publication(self):
        source = WORKER.replace("./assets/legacy.mjs?v=2", "./data/missing.json?v=2")
        with self.assertRaisesRegex(FileNotFoundError, r"Missing runtime asset: \./data/missing.json"):
            render_precache(self.target, source)

    def test_offline_module_graph_reports_the_importer_of_invalid_edges(self):
        self.write("startup.mjs", "export const startup = true;")
        for specifier, error in (
            ("../startup.mjs", r"entry.js\?v=3 imports .*startup.mjs"),
            ("https://external.example/startup.mjs", "Offline module must be same-origin"),
            ("./absent.mjs", r"missing file.*entry.js\?v=3 imports .*absent.mjs"),
            ("startup-package", r"Bare offline module specifier in ./assets/entry.js"),
        ):
            with self.subTest(specifier=specifier):
                self.write("assets/entry.js", f'import "{specifier}";')
                with self.assertRaisesRegex(ValueError, error):
                    render_precache(self.target, WORKER)

    def test_openapi_dataset_enums_repair_lists_without_changing_endpoint_scopes(self):
        openapi = (ROOT / "api/openapi.yaml").read_text(encoding="utf-8")
        stale, count = re.subn(
            r"(?m)enum: \[[^\]\n]*\]( # dataset-scope: (?:child|all))$",
            r"enum: [outdated]\1",
            openapi,
        )
        self.assertEqual(count, 9)
        self.assertEqual(render_openapi_dataset_enums(stale), openapi)
        with self.assertRaisesRegex(ValueError, "dataset-scope comment"):
            render_openapi_dataset_enums(openapi.replace(" # dataset-scope: child", "", 1))

    @staticmethod
    def cache_version(source):
        return re.search(r"const CACHE_VERSION = '([^']+)';", source).group(1)


if __name__ == "__main__":
    unittest.main()
