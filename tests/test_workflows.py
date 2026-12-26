from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import random
import re
import shlex
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import time
import unittest
import urllib.request
import urllib.parse
import xml.etree.ElementTree as ET
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class WorkflowTests(unittest.TestCase):
    def test_refresh_capabilities_are_step_scoped(self):
        for name in ["auto-update.yml", "auto-heal.yml"]:
            workflow = (ROOT / ".github/workflows" / name).read_text()
            for step in workflow.split("      - name: ")[1:]:
                roles = [key for key in ["REFRESH_CONTROL_TOKEN", "REFRESH_PUBLISH_TOKEN", "REFRESH_MARKET_WRITE_TOKEN"]
                         if "secrets." + key in step]
                self.assertLessEqual(len(roles), 1, step.splitlines()[0])
                if "node scripts/refresh_control.mjs " in step:
                    command = step.split("node scripts/refresh_control.mjs ")[1].split()[0]
                    expected = ("REFRESH_MARKET_WRITE_TOKEN" if command in {"store-market", "check-market-writer"}
                                else "REFRESH_PUBLISH_TOKEN" if command in {"ack", "release", "plan"}
                                else "REFRESH_CONTROL_TOKEN")
                    self.assertEqual(roles, [expected])

    def test_security_checkout_has_read_only_access_without_persisted_credentials(self):
        workflow = (ROOT / ".github/workflows/security.yml").read_text()
        self.assertIn("\npermissions:\n  contents: read\n\njobs:", workflow)
        self.assertEqual(workflow.count("permissions:"), 1)
        checkout = workflow.split("uses: actions/checkout@", 1)[1].split("      - name:", 1)[0]
        self.assertIn("persist-credentials: false", checkout)

    def test_scheduled_workflows_use_ci_deploy_command(self) -> None:
        package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
        self.assertIn("--require-market-snapshot", package["scripts"]["cf:deploy"])
        self.assertIn("--require-market-snapshot", package["scripts"]["cf:deploy:ci"])
        for workflow_name in ["auto-update.yml", "auto-heal.yml"]:
            workflow = (ROOT / ".github" / "workflows" / workflow_name).read_text(encoding="utf-8")
            self.assertIn("run: npm run cf:deploy:official", workflow)
            self.assertNotIn("run: npm run cf:deploy\n", workflow)

    def test_workflow_lease_cleanup_uses_owned_handle_not_pending_probe_id(self) -> None:
        for workflow_name, step in (("auto-update.yml", "plan"), ("auto-heal.yml", "repair_lease")):
            with self.subTest(workflow_name=workflow_name):
                workflow = (ROOT / ".github" / "workflows" / workflow_name).read_text()
                release = workflow.split("- name: Release failed or dry-run ", 1)[1].split("- name:", 1)[0]
                self.assertIn(f"steps.{step}.outputs.cleanup_probe_id != ''", release)
                self.assertIn(f"steps.{step}.outputs.cleanup_probe_id }}}}", release)
                self.assertNotIn(f"steps.{step}.outputs.probe_id", release)

    def test_publication_ack_requires_verification_even_without_a_deploy(self) -> None:
        cases = (
            ("auto-update.yml", "Acknowledge verified publication", "steps.plan.outputs.run", 5),
            ("auto-heal.yml", "Acknowledge verified repair", "steps.repair_lease.outputs.run", 6),
        )
        for workflow_name, ack_name, active_lease, attempts in cases:
            with self.subTest(workflow=workflow_name):
                workflow = (ROOT / ".github" / "workflows" / workflow_name).read_text()
                self.assertIn("- name: Verify publication\n", workflow)
                verify = workflow.split("- name: Verify publication\n", 1)[1].split("- name:", 1)[0]
                ack = workflow.split(f"- name: {ack_name}\n", 1)[1].split("- name:", 1)[0]
                self.assertIn("id: verify_publication", verify)
                self.assertIn(f"{active_lease} == 'true'", verify)
                self.assertNotRegex(verify, r"steps\.changes|deploy_required")
                self.assertIn(f"bash scripts/verify_published_update.sh {attempts}", verify)
                self.assertIn("if: steps.verify_publication.outcome == 'success'", ack)
                self.assertIn("node scripts/refresh_control.mjs ack", ack)

    def test_publication_handoff_uses_the_workflow_lease_for_pdf_inputs_and_ack(self) -> None:
        for workflow_name, lease in (("auto-update.yml", "plan"), ("auto-heal.yml", "repair_lease")):
            workflow = (ROOT / ".github/workflows" / workflow_name).read_text()
            probe_id = f"REFRESH_PROBE_ID: ${{{{ steps.{lease}.outputs.probe_id }}}}"
            for command in ("refresh_sources.py apply", "refresh_sources.py catalog", "refresh_control.mjs ack"):
                with self.subTest(workflow=workflow_name, command=command):
                    step = next(step for step in workflow.split("\n      - name: ") if command in step)
                    self.assertIn(probe_id, step)
                    if command.endswith(" ack"):
                        self.assertIn(f"REFRESH_SCOPE: ${{{{ steps.{lease}.outputs.scope }}}}", step)

    def test_publication_verifier_requires_all_probes_and_stops_at_the_retry_bound(self) -> None:
        freshness = "scripts/check_production_freshness.py --base-url https://plate.hk --fail-on-drift"
        market = "scripts/check_market_production.py --base-url https://plate.hk --allow-expired"
        archive = "scripts/check_auction_archive_production.py --base-url https://plate.hk"
        cases = (
            (3, [3, 0, 0, 1, 0, 0, 0],
             [freshness, "sleep 20", freshness, market, archive, "sleep 20", freshness, market, archive], 0),
            (2, [3, 2], [freshness, "sleep 20", freshness], 1),
        )
        with tempfile.TemporaryDirectory() as directory:
            tools = Path(directory)
            trace = tools / "trace"
            index = tools / "index"
            python = tools / "python"
            python.write_text(f"#!{sys.executable}\n" +
                              "import json, os, sys\n"
                              "from pathlib import Path\n"
                              "with open(os.environ['VERIFY_TRACE'], 'a') as log:\n"
                              "    print(' '.join(sys.argv[1:]), file=log)\n"
                              "index = Path(os.environ['VERIFY_INDEX'])\n"
                              "offset = int(index.read_text())\n"
                              "index.write_text(str(offset + 1))\n"
                              "raise SystemExit(json.loads(os.environ['VERIFY_CODES'])[offset])\n")
            sleep = tools / "sleep"
            sleep.write_text('#!/bin/bash\nprintf "sleep %s\\n" "$*" >> "$VERIFY_TRACE"\n')
            for executable in (python, sleep):
                executable.chmod(0o755)
            for attempts, codes, expected, exit_code in cases:
                with self.subTest(attempts=attempts):
                    trace.write_text("")
                    index.write_text("0")
                    env = {**os.environ, "PATH": f"{tools}:{os.environ['PATH']}",
                           "VERIFY_TRACE": str(trace), "VERIFY_INDEX": str(index), "VERIFY_CODES": json.dumps(codes)}
                    result = subprocess.run(["bash", "scripts/verify_published_update.sh", str(attempts)], cwd=ROOT,
                                            env=env, capture_output=True, text=True, timeout=15)
                    self.assertEqual(result.returncode, exit_code, result.stderr)
                    self.assertEqual(trace.read_text().splitlines(), expected)

    def test_official_publication_stages_the_archive_register_and_pages_together(self) -> None:
        build = (ROOT / "scripts/build_site_outputs.sh").read_text()
        verify = 'if [[ "$1" == official ]]; then\n    python3 scripts/update_verified_auction_rounds.py'
        self.assertIn(verify, build)
        self.assertLess(build.index("scripts/build_all_dataset.py"), build.index(verify))
        self.assertLess(build.index(verify), build.index("scripts/build_popular_plate_pages.py"))

        for filename in ("auto-update.yml", "auto-heal.yml"):
            workflow = (ROOT / ".github/workflows" / filename).read_text()
            stage = workflow.split("- name: Stage generated changes", 1)[1].split("- name:", 1)[0]
            self.assertIn("auction-results", stage)
            self.assertIn("config/auction_result_pages.json", stage)

    def test_market_refresh_workflows_are_wired(self) -> None:
        auto_update = (ROOT / ".github" / "workflows" / "auto-update.yml").read_text(encoding="utf-8")
        scrape_marker = "python scripts/scrape_28car_market.py"
        updater_marker = "run: bash scripts/cron_update.sh"
        self.assertIn('cron: "47 0,6,12,18 * * *"', auto_update)
        self.assertIn("steps.plan.outputs.scope == 'market'", auto_update)
        self.assertIn("--max-pages 0", auto_update)
        self.assertIn("--require-complete", auto_update)
        self.assertIn("Plan refresh before installing dependencies", auto_update)
        self.assertLess(auto_update.index("node scripts/refresh_control.mjs plan"), auto_update.index("Install Python dependencies"))
        self.assertLess(auto_update.index("uses: actions/setup-node@"), auto_update.index("node scripts/deploy_refresh_worker.mjs"))
        self.assertIn("Restore content-addressed PDF parsing cache", auto_update)
        cache_step = auto_update.index('name: Save validated PDF parsing results')
        self.assertLess(auto_update.index('name: Build actual parsed-input catalog'), cache_step)
        self.assertLess(cache_step, auto_update.index('name: Run local verification'))
        self.assertIn("if: success() && steps.plan.outputs.run == 'true' && steps.plan.outputs.scope == 'official'", auto_update[cache_step:])
        market = (ROOT / ".github/workflows/market-refresh.yml").read_text()
        self.assertIn('cron: "40 0 * * *"', market)
        self.assertIn("scope: market", market)
        self.assertFalse((ROOT / ".github/workflows/broker-notifications.yml").exists())
        auto_heal = (ROOT / ".github/workflows/auto-heal.yml").read_text()
        self.assertLess(auto_heal.index("uses: actions/setup-node@"), auto_heal.index("node scripts/deploy_refresh_worker.mjs"))
        self.assertNotIn(scrape_marker, auto_heal)
        self.assertIn("node scripts/refresh_control.mjs restore-market", auto_heal)

    def test_auto_heal_supports_safe_repair_drills(self) -> None:
        workflow = (ROOT / ".github" / "workflows" / "auto-heal.yml").read_text(encoding="utf-8")

        self.assertIn("dry_run:", workflow)
        self.assertIn("Run repair and verification without committing or deploying", workflow)
        self.assertIn("steps.changes.outputs.changed == 'true' && (github.event_name != 'workflow_dispatch' || github.event.inputs.dry_run != 'true')", workflow)
        self.assertIn("Open human repair issue", workflow)
        self.assertIn("autoheal-evidence-${{ github.run_id }}", workflow)

    def test_tvrm_scraper_recognizes_current_eauction_url_patterns(self) -> None:
        import sys

        sys.path.insert(0, str(ROOT / "scripts"))
        import build_tvrm_dataset

        cross_month = (
            "https://www.td.gov.hk/filemanager/tc/content_4804/"
            "E-Auction%20Result%20Handout%2030%20April-4%20May%20%202026.Chin.pdf"
        )
        underscore_suffix = (
            "https://www.td.gov.hk/filemanager/sc/content_4804/"
            "E-Auction%20Result%20Handout%2026-30%20March%202026_ch.pdf"
        )
        single_physical = (
            "https://www.td.gov.hk/filemanager/sc/content_4804/"
            "TVRMs%20Auction%20Result%20Handout%2025%20April%202026_TC.pdf"
        )

        self.assertEqual(build_tvrm_dataset.classify_pdf_kind(cross_month, ""), "eauction")
        self.assertEqual(build_tvrm_dataset.extract_date_from_href(cross_month), "2026-04-30")
        self.assertEqual(build_tvrm_dataset.classify_pdf_kind(underscore_suffix, ""), "eauction")
        self.assertEqual(build_tvrm_dataset.extract_date_from_href(underscore_suffix), "2026-03-26")
        self.assertEqual(build_tvrm_dataset.classify_pdf_kind(single_physical, ""), "physical")
        self.assertEqual(build_tvrm_dataset.extract_date_from_href(single_physical), "2026-04-25")
        self.assertIsNone(
            build_tvrm_dataset.classify_pdf_kind(
                "https://www.td.gov.hk/filemanager/tc/content_4804/G%20Notes%20TVRM%20Auction_Rev%204%202025_chi.pdf",
                "傳統車輛登記號碼拍賣重要事項須知",
            )
        )

    def test_build_events_matches_multiple_eauction_windows_to_their_zh_links(self) -> None:
        import sys

        from bs4 import BeautifulSoup

        sys.path.insert(0, str(ROOT / "scripts"))
        import build_events

        html_en = """
        <ul>
          <li><a href="/filemanager/en/content_4802/E-Auction%20Handout%20for%2028.5-1.6.2026.Eng.pdf">28 May noon to 1 June noon 2026</a></li>
          <li><a href="/filemanager/en/content_4802/E-Auction%20Handout%20for%2011-15.6.2026.Eng.pdf">11 June noon to 15 June noon 2026</a></li>
        </ul>
        """
        html_zh = """
        <ul>
          <li><a href="/filemanager/tc/content_4802/E-Auction%20Handout%20for%2028.5-1.6.2026.Chin.pdf">2026年5月28日中午至6月1日中午</a></li>
          <li><a href="/filemanager/tc/content_4802/E-Auction%20Handout%20for%2011-15.6.2026.Chin.pdf">2026年6月11日中午至6月15日中午</a></li>
        </ul>
        """

        events = build_events.scrape_coming_auction_events(
            build_events.hk_datetime(2026, 5, 27),
            BeautifulSoup(html_en, "html.parser"),
            BeautifulSoup(html_zh, "html.parser"),
        )

        eauctions = [event for event in events if event["type"] == "tvrm_eauction"]
        self.assertEqual(len(eauctions), 2)
        self.assertEqual(eauctions[0]["date_label_zh"], "2026年5月28日中午至6月1日中午")
        self.assertTrue(eauctions[0]["source_url_zh"].endswith("28.5-1.6.2026.Chin.pdf"))
        self.assertEqual(eauctions[1]["date_label_zh"], "2026年6月11日中午至6月15日中午")
        self.assertTrue(eauctions[1]["source_url_zh"].endswith("11-15.6.2026.Chin.pdf"))

    def test_build_events_keeps_unsessioned_physical_auction_dates(self) -> None:
        import sys

        from bs4 import BeautifulSoup

        sys.path.insert(0, str(ROOT / "scripts"))
        import build_events

        html_en = """
        <ul>
          <li><a href="/filemanager/en/content_4802/TVRM%20Auction%20Handout%20for%2013.6.2026.Eng.pdf">13 June 2026</a></li>
        </ul>
        """
        html_zh = """
        <ul>
          <li><a href="/filemanager/tc/content_4802/TVRM%20Auction%20Handout%20for%2013.6.2026.Chin.pdf">2026年6月13日</a></li>
        </ul>
        """

        events = build_events.scrape_coming_auction_events(
            build_events.hk_datetime(2026, 5, 27),
            BeautifulSoup(html_en, "html.parser"),
            BeautifulSoup(html_zh, "html.parser"),
        )

        self.assertEqual(len(events), 1)
        event = events[0]
        self.assertEqual(event["type"], "tvrm_physical")
        self.assertEqual(event["date_label_en"], "13 June 2026")
        self.assertEqual(event["date_label_zh"], "2026年6月13日")
        self.assertEqual(event["id"], "tvrm_physical-2026-06-13")

    def test_verify_data_integrity_checks_all_dataset(self) -> None:
        proc = subprocess.run(
            ["python3", "scripts/verify_data_integrity.py"],
            cwd=ROOT,
            check=True,
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertIn("[all] Data integrity OK", proc.stdout)

    def test_duplicate_generated_artifact_gate_checks_tracked_files(self) -> None:
        proc = subprocess.run(
            ["python3", "scripts/check_duplicate_generated_artifacts.py"],
            cwd=ROOT,
            check=True,
            capture_output=True,
            text=True,
            timeout=30,
        )
        self.assertIn("No duplicate generated artifacts found", proc.stdout)

    def test_duplicate_generated_artifact_checker_can_clean_working_tree_scope(self) -> None:
        with tempfile.TemporaryDirectory(dir=ROOT) as tmp_dir:
            tmp_root = Path(tmp_dir)
            rel_root = tmp_root.relative_to(ROOT).as_posix()
            duplicate = tmp_root / "sample 2.json"
            duplicate.write_text("{}", encoding="utf-8")

            proc = subprocess.run(
                [
                    "python3",
                    "scripts/check_duplicate_generated_artifacts.py",
                    "--scope",
                    "working-tree",
                    "--root",
                    rel_root,
                    "--delete",
                ],
                cwd=ROOT,
                check=True,
                capture_output=True,
                text=True,
                timeout=30,
            )

            self.assertIn("Deleted 1 duplicate generated artifacts", proc.stdout)
            self.assertFalse(duplicate.exists())

    def test_production_freshness_uses_published_result_catalog_projection(self) -> None:
        spec = importlib.util.spec_from_file_location(
            "check_production_freshness",
            ROOT / "scripts" / "check_production_freshness.py",
        )
        self.assertIsNotNone(spec)
        self.assertIsNotNone(spec.loader)
        module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)

        with tempfile.TemporaryDirectory() as tmp_dir:
            tmp_root = Path(tmp_dir)
            plates = tmp_root / "api" / "v1" / "all" / "plates.json"
            plates.parent.mkdir(parents=True)
            plates.write_text("{}", encoding="utf-8")
            value = {"datasets": {"all": {"files": {
                "plates": "/api/v1/all/plates.json",
                "auctions": "x",
                "results_slim": "/api/v1/all/results.slim.json",
            }}}}

            normalized, notes = module.normalize_api_index_for_publish(tmp_root, value, max_asset_bytes=1)

        self.assertNotIn("plates", normalized["datasets"]["all"]["files"])
        files = normalized["datasets"]["all"]["files"]
        self.assertIn("auctions", files)
        self.assertNotIn("results_slim", files)
        self.assertEqual(files["results_chunks_manifest"], "/api/v1/all/results.chunks.json")
        self.assertEqual(normalized["datasets"]["all"]["results_export"], {
            "format": "json-array-chunks", "manifest": "/api/v1/all/results.chunks.json",
        })
        self.assertEqual(value["datasets"]["all"]["files"]["plates"], "/api/v1/all/plates.json")
        self.assertTrue(notes)

    def test_run_local_serializes_two_starts_while_the_worker_is_delayed(self) -> None:
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            port = reservation.getsockname()[1]
        node = shutil.which("node")
        self.assertIsNotNone(node)
        with tempfile.TemporaryDirectory() as tools:
            started = Path(tools) / "started"
            shim = Path(tools) / "node"
            shim.write_text(
                '#!/bin/bash\n'
                'if [[ "$1" == scripts/local_worker_dev.mjs ]]; then\n'
                f'  printf "started\\n" >> {shlex.quote(str(started))}\n'
                '  sleep 4\n'
                'fi\n'
                f'exec {shlex.quote(node)} "$@"\n',
                encoding="utf-8",
            )
            shim.chmod(0o755)
            env = {**os.environ, "PATH": f"{tools}:{os.environ['PATH']}", "PVRM_LOCAL_RUNTIME": "node"}
            command = ["bash", "scripts/run_local.sh", str(port)]
            first = subprocess.Popen(command, cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            try:
                deadline = time.monotonic() + 50
                while not started.is_file() and first.poll() is None and time.monotonic() < deadline:
                    time.sleep(0.05)
                self.assertTrue(started.is_file())
                second = subprocess.run(command, cwd=ROOT, env=env, capture_output=True, text=True, timeout=25)
                stdout, stderr = first.communicate(timeout=10)
                self.assertEqual(first.returncode, 0, stderr)
                self.assertIn(f"http://127.0.0.1:{port}", stdout)
                self.assertEqual(second.returncode, 1)
                self.assertIn("already in use", second.stderr)
                self.assertEqual(started.read_text().splitlines(), ["started"])
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=10) as resp:
                    body = resp.read(256).decode("utf-8", errors="replace")
                    self.assertEqual(resp.status, 200)
                self.assertIn("<!doctype html>", body.lower())
                stopped = subprocess.run(["bash", "scripts/stop_local.sh", str(port)], cwd=ROOT,
                                         check=True, capture_output=True, text=True, timeout=10)
                self.assertIn("Stopped PVRM", stopped.stdout)
            finally:
                if first.poll() is None:
                    first.terminate()
                    first.communicate(timeout=10)
                subprocess.run(["bash", "scripts/stop_local.sh", str(port)], cwd=ROOT, check=False, capture_output=True, text=True)

    def test_stop_local_leaves_an_unowned_listener_and_its_recorded_pid_alone(self) -> None:
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            listener.listen()
            port = listener.getsockname()[1]
            record = Path(f"/tmp/pvrm_local_{port}.pid")
            with subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"]) as other:
                try:
                    record.write_text(str(other.pid))
                    result = subprocess.run(
                        ["bash", "scripts/stop_local.sh", str(port)],
                        cwd=ROOT, capture_output=True, text=True, timeout=10,
                    )
                    self.assertEqual(result.returncode, 1)
                    self.assertIn("No verified PVRM launcher", result.stderr)
                    self.assertIsNone(other.poll())
                finally:
                    record.unlink(missing_ok=True)
                    if other.poll() is None:
                        other.terminate()

    def test_run_local_search_api_works_without_cloudflare_cache_runtime(self) -> None:
        # Regression: ISSUE-001 - local worker search crashed when Cloudflare cache globals were unavailable.
        # Found by /qa on 2026-04-19
        # Report: .gstack/qa-reports/qa-report-127-0-0-1-2026-04-19.md
        port = random.randint(19000, 19999)
        try:
            proc = subprocess.run(
                ["bash", "scripts/run_local.sh", str(port)],
                cwd=ROOT,
                check=True,
                capture_output=True,
                text=True,
                timeout=60,
            )
            self.assertIn(f"http://127.0.0.1:{port}", proc.stdout)
            time.sleep(1)
            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/search?dataset=all&q=88&page=1&page_size=5&sort=amount_desc",
                headers={"Accept": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=15) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(resp.status, 200)
            self.assertIsInstance(payload, dict)
            self.assertIn("rows", payload)
            self.assertIn("total", payload)
        finally:
            subprocess.run(["bash", "scripts/stop_local.sh", str(port)], cwd=ROOT, check=False, capture_output=True, text=True)

    def test_run_local_all_issue_api_supports_auction_keys(self) -> None:
        port = random.randint(20000, 20999)
        try:
            proc = subprocess.run(
                ["bash", "scripts/run_local.sh", str(port)],
                cwd=ROOT,
                check=True,
                capture_output=True,
                text=True,
                timeout=60,
            )
            self.assertIn(f"http://127.0.0.1:{port}", proc.stdout)
            time.sleep(1)

            with urllib.request.urlopen(
                urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/issues?dataset=all",
                    headers={"Accept": "application/json"},
                ),
                timeout=15,
            ) as resp:
                issues_payload = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(resp.status, 200)
            self.assertEqual(issues_payload["dataset"], "all")
            first_issue = next(item for item in issues_payload["issues"] if item.get("auction_key"))
            self.assertIn("::", first_issue["auction_key"])

            issue_query = urllib.parse.urlencode(
                {"dataset": "all", "auction_date": first_issue["auction_key"]},
                quote_via=urllib.parse.quote,
            )
            with urllib.request.urlopen(
                urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/issue?{issue_query}",
                    headers={"Accept": "application/json"},
                ),
                timeout=15,
            ) as resp:
                issue_payload = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(resp.status, 200)
            self.assertEqual(issue_payload["issue"]["auction_key"], first_issue["auction_key"])
            self.assertGreater(len(issue_payload["rows"]), 0)
            self.assertTrue(all(row.get("dataset_key") for row in issue_payload["rows"][:20]))
            self.assertTrue(all(row.get("auction_key") == first_issue["auction_key"] for row in issue_payload["rows"][:20]))

            sample_row = next(
                row for row in issue_payload["rows"]
                if isinstance(row.get("single_line"), str) and row["single_line"].strip()
            )
            search_query = urllib.parse.urlencode(
                {
                    "dataset": "all",
                    "q": sample_row["single_line"],
                    "issue": first_issue["auction_key"],
                    "page": 1,
                    "page_size": 10,
                    "sort": "amount_desc",
                },
                quote_via=urllib.parse.quote,
            )
            with urllib.request.urlopen(
                urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/search?{search_query}",
                    headers={"Accept": "application/json"},
                ),
                timeout=15,
            ) as resp:
                search_payload = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(resp.status, 200)
            self.assertEqual(search_payload["issue"], first_issue["auction_key"])
            self.assertGreater(search_payload["total"], 0)
            self.assertTrue(all(row.get("auction_key") == first_issue["auction_key"] for row in search_payload["rows"]))
        finally:
            subprocess.run(["bash", "scripts/stop_local.sh", str(port)], cwd=ROOT, check=False, capture_output=True, text=True)
    def test_package_release_contains_core_outputs(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "smoke.tar.gz"
            subprocess.run(
                ["bash", "scripts/package_release.sh", "--smoke", str(output)],
                cwd=ROOT, check=True, capture_output=True, text=True, timeout=20,
            )
            with tarfile.open(output) as archive:
                members = set(archive.getnames())

        expected = {
            "index.html", "api/v1/index.json", "data/all.search.meta.json",
            "data/all.prefix1.top200.json", "data/all.tvrm_legacy_overlap.json",
            "about.html", "mcp.html", "plates/index.html", "plates/directory/index.html",
            "plates/88.html", "sitemap.xml", "robots.txt", "llms.txt", "agent.md",
        }
        self.assertEqual(expected - members, set())

    def test_full_release_contains_every_sitemap_page_and_both_auction_feeds(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "full.tar.gz"
            subprocess.run(
                ["bash", "scripts/package_release.sh", str(output)],
                cwd=ROOT, check=True, capture_output=True, text=True, timeout=120,
            )
            with tarfile.open(output) as archive:
                members = set(archive.getnames())
                with archive.extractfile("sitemap.xml") as sitemap:
                    locations = ET.parse(sitemap).iterfind(".//{http://www.sitemaps.org/schemas/sitemap/0.9}loc")
                    expected = {urllib.parse.urlsplit(location.text).path.lstrip("/") or "index.html"
                                for location in locations}

        self.assertTrue(expected)
        self.assertEqual(expected - members, set())
        self.assertTrue({"auction-results/feed.xml", "auction-results/en/feed.xml"} <= members)

    def test_build_cloudflare_public_excludes_pipeline_bulks(self) -> None:
        proc = subprocess.run(
            ["python3", "scripts/build_cloudflare_public.py"],
            cwd=ROOT,
            check=True,
            capture_output=True,
            text=True,
            timeout=180,
        )
        self.assertIn(".tmp/cloudflare-public", proc.stdout)
        publish = ROOT / ".tmp" / "cloudflare-public"
        self.assertTrue((publish / "index.html").exists())
        self.assertTrue((publish / "about.html").exists())
        self.assertEqual((publish / "community.html").read_bytes(), (ROOT / "community.html").read_bytes())
        self.assertTrue((publish / "plates" / "directory" / "index.html").exists())
        featured = json.loads((publish / "data" / "popular_plates_manifest.json").read_text(encoding="utf-8"))
        pages = {f"/plates/{page.name}" for page in (publish / "plates").glob("*.html") if page.name != "index.html"}
        self.assertEqual({item["href"] for item in featured}, pages)
        namespace = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
        urls = {
            node.findtext(f"{namespace}loc"): node.findtext(f"{namespace}lastmod")
            for node in ET.parse(publish / "sitemap.xml").getroot()
        }
        for item in featured:
            self.assertEqual(urls[f"https://plate.hk{item['href']}"], item["lastmod"])
        self.assertTrue((publish / "data" / "hot_search" / "manifest.json").exists())
        self.assertTrue((publish / "data" / "events.json").exists())
        self.assertTrue((publish / "data" / "TVRM auction result (1973-2026).xls").exists())
        self.assertTrue((publish / "api" / "v1" / "all" / "results.chunks.json").exists())
        search_index = publish / "api" / "v1" / "all" / "search-index"
        search_meta = json.loads((search_index / "meta.json").read_text(encoding="utf-8"))
        self.assertEqual(search_meta["schema_version"], 1)
        self.assertGreater(search_meta["bigram_counts"]["UA"], 0)
        self.assertTrue((search_index / "prefix1" / "H.json").exists())
        self.assertTrue((search_index / "bigram" / "UA.json").exists())
        legacy_query = "KL777"
        legacy_token = min(
            {legacy_query[idx:idx + 2] for idx in range(len(legacy_query) - 1)},
            key=lambda token: (search_meta["bigram_counts"][token], token),
        )
        legacy_rows = json.loads(
            (search_index / "bigram" / f"{legacy_token}.json").read_text(encoding="utf-8")
        )["rows"]
        self.assertTrue(any(
            search_meta["row_metadata"][row[0]][0] == "tvrm_legacy"
            and re.sub(r"[^A-Z0-9]+", "", str(row[1] or "").upper()) == legacy_query
            and row[3] == 28000
            for row in legacy_rows
        ))
        self.assertTrue((publish / "api" / "v1" / "tvrm_eauction" / "results.chunks.json").exists())
        self.assertTrue((publish / "data" / "all.prefix2" / "HK.json").exists())
        self.assertTrue((publish / ".well-known" / "api-catalog.json").exists())
        self.assertTrue((publish / ".well-known" / "agent-skills" / "index.json").exists())
        self.assertFalse((publish / "data" / "market" / "28car.active.json").exists())
        sw = (publish / "sw.js").read_text(encoding="utf-8")
        self.assertRegex(sw, r"const CACHE_VERSION = '[0-9a-f]{12}';")
        published_home = (publish / "index.html").read_text(encoding="utf-8")
        analytics_asset = re.search(r'(/assets/analytics\.js\?v=[^"\s]+)', published_home).group(1)
        self.assertIn(analytics_asset, sw)
        analytics_version = hashlib.sha256((publish / "assets" / "analytics.js").read_bytes()).hexdigest()[:12]
        self.assertEqual(analytics_asset, f"/assets/analytics.js?v={analytics_version}")
        self.assertFalse(list((publish / "plates").glob("* [0-9].html")))
        self.assertFalse((publish / "data" / "results.json").exists())
        self.assertFalse((publish / "data" / "pdfs").exists())
        self.assertFalse((publish / "data" / "tvrm_physical" / "pdfs").exists())
        self.assertFalse((publish / "data" / "tvrm_eauction" / "pdfs").exists())

    def test_build_cloudflare_public_skips_missing_optional_data_dirs(self) -> None:
        spec = importlib.util.spec_from_file_location(
            "build_cloudflare_public",
            ROOT / "scripts" / "build_cloudflare_public.py",
        )
        self.assertIsNotNone(spec)
        self.assertIsNotNone(spec.loader)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)

        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "publish" / "data" / "missing-index"
            module.copy_optional_path(Path(tmp) / "missing-index", target)
            self.assertFalse(target.exists())

    def test_private_market_snapshot_is_sharded_and_rejects_extra_fields(self) -> None:
        spec = importlib.util.spec_from_file_location(
            "build_cloudflare_public_market_test",
            ROOT / "scripts" / "build_cloudflare_public.py",
        )
        self.assertIsNotNone(spec)
        self.assertIsNotNone(spec.loader)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)

        offer = {
            "listing_id": "n12",
            "source_url": "https://m.28car.com/num_dsp.php?h_vid=12",
            "price_type": "fixed",
            "asking_price_hkd": 80000,
            "first_seen_at": "2026-08-12T00:00:00Z",
            "last_seen_at": "2026-08-12T00:00:00Z",
        }
        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            source = tmp_root / "data" / "market" / "28car.active.json"
            source.parent.mkdir(parents=True)
            payload = {
                "schema_version": 1,
                "source": "28car",
                "scraped_at": "2026-08-12T00:00:00Z",
                "fresh_for_hours": 72,
                "coverage": {"complete": True},
                "signal_count": 1,
                "plate_count": 1,
                "signals": {"JZ": [offer]},
            }
            source.write_text(json.dumps(payload), encoding="utf-8")
            module.ROOT = tmp_root
            publish = tmp_root / "publish"
            module.copy_private_market_signals(publish)

            manifest = json.loads((publish / "_market" / "28car" / "manifest.json").read_text())
            shard = json.loads((publish / "_market" / "28car" / "J.json").read_text())
            self.assertNotIn("signals", manifest)
            self.assertEqual(shard["signals"]["JZ"], [offer])
            self.assertFalse((publish / "data" / "market" / "28car.active.json").exists())

            payload["signals"]["JZ"][0]["seller"] = "must not publish"
            source.write_text(json.dumps(payload), encoding="utf-8")
            with self.assertRaisesRegex(RuntimeError, "Non-allowlisted"):
                module.copy_private_market_signals(publish)

    def test_deploy_publish_requires_a_complete_fresh_private_market_snapshot(self) -> None:
        spec = importlib.util.spec_from_file_location(
            "build_cloudflare_public_deploy_market_test",
            ROOT / "scripts" / "build_cloudflare_public.py",
        )
        self.assertIsNotNone(spec)
        self.assertIsNotNone(spec.loader)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)

        with tempfile.TemporaryDirectory() as tmp:
            module.ROOT = Path(tmp)
            with self.assertRaisesRegex(RuntimeError, "required for deploys"):
                module.copy_private_market_signals(module.ROOT / "publish", required=True)

    def test_site_checker_detects_syntax_failures_in_new_source_files(self) -> None:
        cases = [
            ("scripts/new_helper.py", "def incomplete(\n", ["--fast"]),
            ("scripts/new_command.sh", "if true; then\n", ["--fast"]),
        ]
        if shutil.which("node"):
            cases.append(("assets/new_browser_entry.js", "const = ;\n", []))

        for relative_path, invalid_source, flags in cases:
            with self.subTest(path=relative_path), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                scripts = root / "scripts"
                scripts.mkdir()
                shutil.copyfile(ROOT / "scripts/check_site.sh", scripts / "check_site.sh")
                (scripts / "valid_helper.py").touch()
                (scripts / "check_duplicate_generated_artifacts.py").touch()
                invalid = root / relative_path
                invalid.parent.mkdir(exist_ok=True)
                invalid.write_text(invalid_source, encoding="utf-8")
                result = subprocess.run(
                    ["bash", "scripts/check_site.sh", *flags],
                    cwd=root,
                    env={**os.environ, "PYTHON_BIN": sys.executable, "PYTHONPYCACHEPREFIX": str(root / "cache")},
                    capture_output=True,
                    text=True,
                    timeout=15,
                )
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(relative_path, result.stderr)

    def test_release_ready_script_runs(self) -> None:
        proc = subprocess.run(
            ["bash", "scripts/release_ready.sh", "--fast"],
            cwd=ROOT,
            check=True,
            capture_output=True,
            text=True,
            timeout=30,
        )
        package_line = next(line for line in proc.stdout.splitlines() if line.startswith("Smoke package: "))
        archive = Path(package_line.removeprefix("Smoke package: "))
        self.assertEqual(archive.parent, ROOT / ".tmp" / "releases")
        self.assertRegex(archive.name, r"^platehk-release-\d{8}-\d{6}-smoke-[a-f0-9]{12}\.tar\.gz$")
        self.addCleanup(archive.unlink, missing_ok=True)
        self.assertTrue(archive.is_file())
        self.assertIn("Release checklist", proc.stdout)


if __name__ == "__main__":
    unittest.main()
