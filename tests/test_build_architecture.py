"""Enforce import direction in the Python build and publication scripts."""

import ast
import sys
import unittest
from graphlib import CycleError, TopologicalSorter
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"

DOMAIN_DEPENDENCIES = {
    "asset_copy": set(),
    "auction_datasets": set(),
    "auction_outcomes": {"auction_datasets"},
    "auction_search": set(),
    "compact_search_index": {"auction_datasets"},
    "eauction_pdf": {"pypdfium2"},
    "freshness_evidence": set(),
    "legacy_auction_overlap": {"auction_datasets", "auction_search"},
    "verified_auction_rounds": set(),
    "observer_receipts": set(),
    "pdf_parse_cache": {"asset_copy"},
    "public_result_exports": set(),
}


def imported_modules(path: Path) -> set[str]:
    imports: set[str] = set()
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"), filename=path.name)):
        if isinstance(node, ast.Import):
            names = [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom):
            names = [node.module] if node.module and node.module != "scripts" else [
                alias.name for alias in node.names
            ]
        else:
            continue
        for name in names:
            imports.add(name.removeprefix("scripts.").split(".", 1)[0])
    return imports


class BuildArchitectureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.imports = {path.stem: imported_modules(path) for path in SCRIPTS.glob("*.py")}

    def test_python_build_modules_have_no_import_cycles(self):
        graph = {module: dependencies & self.imports.keys()
                 for module, dependencies in self.imports.items()}
        try:
            TopologicalSorter(graph).prepare()
        except CycleError as error:
            self.fail("Python build import cycle: " + " -> ".join(error.args[1]))

    def test_auction_evidence_and_search_modules_have_no_adapter_dependencies(self):
        for module, allowed in DOMAIN_DEPENDENCIES.items():
            with self.subTest(module=module):
                self.assertEqual(self.imports[module] - sys.stdlib_module_names - allowed, set())

    def test_probe_and_repair_planner_use_the_same_freshness_evidence_contract(self):
        for module in ("check_production_freshness", "auto_heal_update"):
            with self.subTest(module=module):
                self.assertIn("freshness_evidence", self.imports[module])
                self.assertNotIn("check_production_freshness", self.imports[module])

    def test_only_site_assembly_imports_the_auction_archive_renderer(self):
        readers = {
            module for module, dependencies in self.imports.items()
            if "build_auction_result_pages" in dependencies
        }
        self.assertLessEqual(readers, {"build_cloudflare_public", "build_popular_plate_pages"})

    def test_featured_plate_renderer_keeps_private_market_reads_out_of_authoring(self):
        self.assertNotIn("market_snapshot_files", self.imports["build_popular_plate_pages"])

    def test_featured_route_indexes_have_one_writer_in_staging(self):
        from scripts.build_cloudflare_public import DATA_ROOT_FILES, ROOT_FILES

        self.assertNotIn("sitemap.xml", ROOT_FILES)
        self.assertNotIn("popular_plates_manifest.json", DATA_ROOT_FILES)

    def test_decision_page_outputs_have_one_writer_in_staging(self):
        from scripts.build_cloudflare_public import ROOT_FILES
        from scripts.build_decision_pages import PAGES

        self.assertIn("build_decision_pages", self.imports["build_cloudflare_public"])
        self.assertEqual({f"{page}.html" for page in PAGES}.intersection(ROOT_FILES), set())

    def test_tvrm_entry_points_use_the_shared_pdf_content_reader(self):
        for module in ("build_tvrm_dataset", "parse_tvrm_pdfs", "tvrm_eauction_pdf"):
            with self.subTest(module=module):
                self.assertIn("tvrm_pdf_content", self.imports[module])
                self.assertTrue({"pdfplumber", "pypdfium2"}.isdisjoint(self.imports[module]))

    def test_tvrm_recovery_uses_the_eauction_parser_without_the_incremental_builder(self):
        self.assertIn("tvrm_eauction_pdf", self.imports["parse_tvrm_pdfs"])
        self.assertNotIn("build_tvrm_dataset", self.imports["parse_tvrm_pdfs"])

    def test_online_pdf_parsing_and_publication_share_the_fingerprint_reader(self):
        for module in ("parse_tvrm_pdfs", "tvrm_eauction_pdf", "refresh_sources"):
            with self.subTest(module=module):
                self.assertIn("eauction_pdf", self.imports[module])

    def test_pdf_builder_receipts_use_the_injected_observer_boundary(self):
        for module in ("build_dataset", "build_tvrm_dataset", "parse_tvrm_pdfs"):
            self.assertIn("pdf_parse_cache", self.imports[module])
            self.assertIn(module, self.imports["run_cached_builder"])
        self.assertTrue({"pdf_parse_cache", "runpy"}.isdisjoint(self.imports["run_cached_builder"]))

    def test_tvrm_inventory_consumers_share_one_reader(self):
        for module in (
            "build_audit_report", "build_cloudflare_public", "build_tvrm_dataset",
            "parse_tvrm_pdfs", "refresh_sources",
        ):
            with self.subTest(module=module):
                self.assertIn("tvrm_source_inventory", self.imports[module])


if __name__ == "__main__":
    unittest.main()
