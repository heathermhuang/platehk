import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class SiteBuildSequenceTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        scripts = self.root / "scripts"
        scripts.mkdir()
        for name in ("build_site.sh", "cron_update.sh", "build_site_outputs.sh"):
            shutil.copyfile(ROOT / "scripts" / name, scripts / name)
        fake_python = self.root / "python3"
        fake_python.write_text(
            """#!/usr/bin/env bash
if [[ "$1" == - ]]; then
  cat >/dev/null
  echo 0
  exit
fi
printf '%s\n' "${*#scripts/}" >> "$BUILD_TRACE"
if [[ "$1" == "${FAIL_SCRIPT:-}" ]]; then exit 37; fi
""",
            encoding="utf-8",
        )
        fake_python.chmod(0o755)
        self.trace = self.root / "trace.txt"
        self.env = {
            **os.environ,
            "PATH": f"{self.root}{os.pathsep}{os.environ['PATH']}",
            "BUILD_TRACE": str(self.trace),
            "ROOT": str(self.root),
            "MODE": "incremental",
            "REFRESH_BUILD_SCOPE": "official",
            "FAIL_SCRIPT": "",
        }

    def run_entry_point(self, *args, **env):
        self.trace.unlink(missing_ok=True)
        result = subprocess.run(
            ["bash", *args],
            cwd=self.root,
            env={**self.env, **env},
            capture_output=True,
            text=True,
            timeout=10,
        )
        steps = self.trace.read_text().splitlines() if self.trace.exists() else []
        return result, steps

    def test_build_entry_points_keep_their_input_and_output_order(self):
        sources = ["build_dataset.py", "sync_lny_urls_to_tvrm_physical.py", "build_tvrm_dataset.py"]
        qualified_sources = [
            "run_cached_builder.py pvrm --reset",
            "sync_lny_urls_to_tvrm_physical.py",
            "run_cached_builder.py tvrm",
        ]
        aggregate = [
            "build_all_dataset.py",
            "build_all_search_index.py", "build_hot_search_cache.py",
        ]
        official_aggregate = [aggregate[0], "update_verified_auction_rounds.py", *aggregate[1:]]
        publish = [
            "build_popular_plate_pages.py", "build_public_api.py",
            "build_audit_report.py", "browser_assets.py", "verify_data_integrity.py",
        ]
        events = ["build_events.py"]
        cases = [
            (("scripts/build_site.sh",), {}, sources + events + ["build_decision_pages.py"] + aggregate + publish),
            (("scripts/cron_update.sh",), {}, sources + events + official_aggregate + publish),
            (("scripts/cron_update.sh",), {"MODE": "full"},
             sources + ["parse_tvrm_pdfs.py", "merge_tvrm_exact_workbook.py"] + events + official_aggregate + publish),
            (("scripts/cron_update.sh",), {"REFRESH_BUILD_SCOPE": "events"}, events + publish),
            (("scripts/build_site_outputs.sh", "events"), {}, events + publish),
        ]
        for args, env, expected in cases:
            with self.subTest(args=args, env=env):
                result, actual = self.run_entry_point(*args, **env)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(actual, expected)

        probe = self.root / ".tmp" / "source-probe.json"
        probe.parent.mkdir()
        probe.write_text("{}")
        result, actual = self.run_entry_point("scripts/cron_update.sh")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(actual, qualified_sources + events + official_aggregate + publish)
        result, actual = self.run_entry_point("scripts/cron_update.sh", MODE="full")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(actual, qualified_sources + [
            "run_cached_builder.py tvrm-recovery", "merge_tvrm_exact_workbook.py",
        ] + events + official_aggregate + publish)

    def test_failed_step_stops_before_downstream_output(self):
        result, actual = self.run_entry_point(
            "scripts/build_site_outputs.sh", "official", FAIL_SCRIPT="scripts/build_all_search_index.py",
        )
        self.assertEqual(result.returncode, 37)
        self.assertEqual(actual, [
            "build_events.py", "build_all_dataset.py", "update_verified_auction_rounds.py",
            "build_all_search_index.py",
        ])
        result, actual = self.run_entry_point(
            "scripts/build_site_outputs.sh", "official", FAIL_SCRIPT="scripts/update_verified_auction_rounds.py",
        )
        self.assertEqual(result.returncode, 37)
        self.assertEqual(actual, [
            "build_events.py", "build_all_dataset.py", "update_verified_auction_rounds.py",
        ])
        result, actual = self.run_entry_point(
            "scripts/cron_update.sh", MODE="full", FAIL_SCRIPT="scripts/merge_tvrm_exact_workbook.py",
        )
        self.assertEqual(result.returncode, 37)
        self.assertEqual(actual[-2:], ["parse_tvrm_pdfs.py", "merge_tvrm_exact_workbook.py"])
        self.assertNotIn("build_events.py", actual)

    def test_unknown_scope_is_rejected_before_building(self):
        result, actual = self.run_entry_point("scripts/build_site_outputs.sh", "market")
        self.assertEqual(result.returncode, 2)
        self.assertEqual(actual, [])


if __name__ == "__main__":
    unittest.main()
