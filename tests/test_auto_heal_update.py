from __future__ import annotations

import argparse
import contextlib
import importlib.util
import io
import json
import sys
import subprocess
import tempfile
import unittest
from datetime import datetime, timezone, timedelta
from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
CURRENT_FRESHNESS = {
    "status": "current",
    "results": [{"name": "events", "status": "current"},
                {"name": "api_index", "status": "current"}],
}


def _load_module():
    spec = importlib.util.spec_from_file_location(
        "auto_heal_update",
        ROOT / "scripts" / "auto_heal_update.py",
    )
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


class AutoHealUpdateTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.module = _load_module()
        cls.rules = json.loads((ROOT / ".github" / "autoheal" / "rules.json").read_text(encoding="utf-8"))

    def classify(self, log_text: str = "", freshness=None):
        return self.module.classify(log_text, freshness, self.rules)

    def test_events_only_drift_uses_narrow_event_repair(self) -> None:
        plan = self.classify(
            freshness={
                "status": "drift",
                "results": [
                    {"name": "events", "status": "drift"},
                    {"name": "api_index", "status": "current"},
                ],
            }
        )

        self.assertEqual(plan["status"], "repairable")
        self.assertEqual(plan["classification"], "production_events_drift")
        self.assertEqual(plan["action"], "run_events_repair")
        self.assertTrue(plan["deploy_required"])
        self.assertEqual(plan["commands"], ["bash scripts/build_site_outputs.sh events"])

    def test_api_index_drift_runs_incremental_update(self) -> None:
        plan = self.classify(
            freshness={
                "status": "drift",
                "results": [
                    {"name": "events", "status": "current"},
                    {"name": "api_index", "status": "drift"},
                ],
            }
        )

        self.assertEqual(plan["status"], "repairable")
        self.assertEqual(plan["classification"], "production_generated_output_drift")
        self.assertEqual(plan["action"], "run_incremental_update")

    def test_mixed_probe_failure_and_drift_uses_retry_without_requiring_deploy(self) -> None:
        import check_production_freshness as probe

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for rel in ("data/events.json", "api/v1/index.json"):
                path = root / rel
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("{}", encoding="utf-8")
            args = argparse.Namespace(base_url="https://fixture.test", local_root=root,
                                      timeout=1, json=True, fail_on_drift=True)
            output = io.StringIO()
            with (patch.object(probe, "parse_args", return_value=args),
                  patch.object(probe, "fetch_json", side_effect=[{"events": []}, TimeoutError("fixture")]),
                  contextlib.redirect_stdout(output)):
                self.assertEqual(probe.main(), 3)

        report = json.loads(output.getvalue())
        self.assertEqual(report["status"], "error")
        self.assertEqual([entry["status"] for entry in report["results"]], ["drift", "error"])
        plan = self.classify(freshness=report)
        self.assertEqual(plan["classification"], "production_freshness_check_error")
        self.assertEqual(plan["action"], "retry_auto_update")
        self.assertFalse(plan["deploy_required"])

    def test_incomplete_or_inconsistent_receipts_cannot_authorize_a_freshness_decision(self) -> None:
        events = {"name": "events", "status": "current"}
        api = {"name": "api_index", "status": "current"}
        receipts = [
            {"status": "current"},
            {"status": "current", "results": [events, events]},
            {"status": "drift", "results": [dict(events, status="drift")]},
            {"status": "current", "results": [dict(events, status="drift"), api]},
            {"status": "current", "results": [dict(events, matches=False), api]},
        ]
        for receipt in receipts:
            with self.subTest(receipt=receipt):
                plan = self.classify(freshness=receipt)
                self.assertEqual(plan["action"], "retry_auto_update")
                self.assertFalse(plan["deploy_required"])

    def test_invalid_freshness_file_still_produces_a_retry_plan(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            receipt = root / "freshness.json"
            for content in (None, "{partial", "null"):
                with self.subTest(content=content):
                    if content is not None:
                        receipt.write_text(content, encoding="utf-8")
                    run = subprocess.run([
                        sys.executable, str(ROOT / "scripts" / "auto_heal_update.py"), "classify",
                        "--freshness-json", str(receipt), "--output", str(root / "plan.json"),
                    ], check=True, capture_output=True, text=True, timeout=15)
                    plan = json.loads(run.stdout)
                    self.assertEqual(plan["action"], "retry_auto_update")
                    self.assertFalse(plan["deploy_required"])

    def test_missing_cloudflare_token_blocks_human_required_work(self) -> None:
        plan = self.classify("::error::Set the CLOUDFLARE_API_TOKEN GitHub Actions repository secret.")

        self.assertEqual(plan["status"], "blocked")
        self.assertEqual(plan["action"], "alert_human")
        self.assertFalse(plan["deploy_required"])

    def test_source_failure_and_unqualified_parse_alert_without_rebuilding_or_using_a_model(self):
        for marker in ['SOURCE_OBSERVATION_UNAVAILABLE', 'SOURCE_PARSE_UNVERIFIED']:
            plan = self.classify(marker + '\nValueError: source failed', freshness={'status':'current','results':[]})
            self.assertEqual(plan['status'], 'blocked')
            self.assertEqual(plan['action'], 'alert_human')
            self.assertEqual(plan['commands'], [])
            self.assertFalse(plan['llm_escalation_required'])

    def test_eauction_maintenance_alert_reports_the_reason_and_retains_publication(self):
        plan = self.classify("::error::SOURCE_OBSERVATION_UNAVAILABLE: eauction_maintenance", CURRENT_FRESHNESS)
        self.assertEqual(plan["classification"], "source_observation_unavailable")
        self.assertEqual(plan["action"], "alert_human")
        self.assertFalse(plan["deploy_required"])
        self.assertIn("Transport Department E-Auction website redirected to its maintenance page", plan["reason"])
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "github.out"
            self.module.write_github_outputs(output, plan)
            self.assertIn(f"reason={plan['reason']}\n", output.read_text())
        workflow = (ROOT / ".github" / "workflows" / "auto-heal.yml").read_text()
        self.assertIn("Reason: ${{ steps.plan.outputs.reason }}", workflow)
        unknown = self.classify("SOURCE_OBSERVATION_UNAVAILABLE: eauction_history_unverified", CURRENT_FRESHNESS)
        self.assertIn("history page could not be verified", unknown["reason"])
        self.assertNotIn("maintenance", unknown["reason"])

    def test_shell_syntax_failure_escalates_to_llm_repair_lane(self) -> None:
        plan = self.classify("scripts/cron_update.sh: line 21: syntax error near unexpected token `('")

        self.assertEqual(plan["status"], "escalate")
        self.assertEqual(plan["action"], "escalate_llm_repair")
        self.assertTrue(plan["llm_escalation_required"])

    def test_verification_failure_is_not_mislabelled_as_parser_or_retried_for_test_output(self):
        log = """Run local verification 2026-11-09T13:19:34Z FAIL: test_legacy_overlap_report_matches_source_data (test_generated_data.GeneratedDataTests.test_legacy_overlap_report_matches_source_data)
Traceback (most recent call last):
  File "tests/test_generated_data.py", line 49, in test_legacy_overlap_report_matches_source_data
AssertionError: 1829 != 0
FAILED (failures=1)
Network fixture reported HTTP 503
"""
        plan = self.classify(log, freshness={"status": "current"})
        self.assertEqual(plan["classification"], "verification_failure")
        self.assertEqual(plan["status"], "escalate")
        self.assertEqual(plan["action"], "escalate_llm_repair")
        self.assertEqual(plan["commands"], [])
        self.assertEqual(plan["confidence"], "high")

    def test_generic_python_errors_do_not_claim_source_shape_evidence(self):
        for log in ["Traceback (most recent call last):\nRuntimeError: unexpected", "ValueError: invalid option",
                    "AttributeError: missing setting", "json.decoder.JSONDecodeError: invalid local config"]:
            with self.subTest(log=log):
                plan = self.classify(log)
                self.assertEqual(plan["classification"], "unclassified_python_failure")
                self.assertEqual(plan["action"], "escalate_llm_repair")
        self.assertEqual(self.classify("ValueError: cannot determine auction date")["classification"],
                         "unknown_parser_or_source_shape")

    def test_verification_classification_preserves_source_and_credential_holds(self):
        for marker in ["SOURCE_OBSERVATION_UNAVAILABLE", "SOURCE_PARSE_UNVERIFIED", "Set the CLOUDFLARE_API_TOKEN"]:
            with self.subTest(marker=marker):
                plan = self.classify(marker + "\nFAIL: test_check (tests.Check)\nFAILED (failures=1)")
                self.assertEqual(plan["status"], "blocked")
                self.assertEqual(plan["action"], "alert_human")

    def test_pytest_verification_failure_escalates_without_blind_retry(self):
        plan = self.classify("FAILED tests/test_checks.py::test_consistency - AssertionError")
        self.assertEqual(plan["classification"], "verification_failure")
        self.assertFalse(plan["deploy_required"])

    def test_node_verification_failures_do_not_become_healthy_noops(self):
        for log in ["not ok 12 - Worker preserves record counts\nHTTP 503 in an earlier fixture",
                    "AssertionError [ERR_ASSERTION]: counts differ"]:
            with self.subTest(log=log):
                plan = self.classify(log, freshness={"status": "current"})
                self.assertEqual(plan["classification"], "verification_failure")
                self.assertEqual(plan["action"], "escalate_llm_repair")

    def test_specific_listener_failure_still_uses_environment_retry(self):
        plan = self.classify("not ok 1 - local server\nError: listen EPERM: operation not permitted 127.0.0.1")
        self.assertEqual(plan["classification"], "local_listener_permission")
        self.assertEqual(plan["action"], "retry_auto_update")
        self.assertFalse(plan["llm_escalation_required"])

    def test_old_source_alert_requires_verified_newer_unchanged_source_evidence(self) -> None:
        observer = {"last_checked_at":"2026-10-14T01:10:00Z", "last_outcome":"unchanged", "last_error":None,
                    "pending_source_count":0, "lease_until":0, "source_revision":"a"*64,
                    "source_observation":{"checked_at":"2026-10-14T01:10:00Z", "source_revision":"a"*64, "source_error_count":0}}
        now = datetime(2026, 10, 14, 1, 20, tzinfo=timezone.utc)
        args = {"observer":observer, "observer_verified":True, "failed_run_updated_at":"2026-10-14T01:00:00Z", "now":now}
        plan = self.module.classify("SOURCE_OBSERVATION_UNAVAILABLE", CURRENT_FRESHNESS, self.rules, **args)
        self.assertEqual(plan["classification"], "source_observation_recovered")
        self.assertEqual(plan["status"], "noop")
        self.assertEqual(plan["commands"], [])
        self.assertEqual(self.module.classify("SOURCE_OBSERVATION_UNAVAILABLE", {"status": "current"},
                                              self.rules, **args)["status"], "blocked")
        for changes in [{"source_observation":{**observer["source_observation"], "checked_at":"2026-10-13T23:00:00Z"}}, {"last_outcome":"published"},
                        {"last_outcome":"failed"}, {"last_error":"pdf_http_503"}, {"pending_source_count":1},
                        {"lease_until":int(now.timestamp())+100},
                        *[{"source_observation":{**observer["source_observation"], **change}} for change in
                          [{"checked_at":"invalid"}, {"checked_at":"2026-10-14T02:00:00Z"}, {"source_revision":"b"*64}, {"source_error_count":1}]],
                        {"source_observation":None}, {"source_revision":"unversioned"}]:
            with self.subTest(changes=changes):
                blocked = self.module.classify("SOURCE_OBSERVATION_UNAVAILABLE", CURRENT_FRESHNESS, self.rules,
                    **{**args,"observer":{**observer,**changes}})
                self.assertEqual(blocked["status"], "blocked")
        for changes in [{"pending_source_count":False}, {"lease_until":False}, {"lease_until":"0"},
                        {"source_observation":{**observer["source_observation"], "source_error_count":False}}]:
            self.assertEqual(self.module.classify("SOURCE_OBSERVATION_UNAVAILABLE", CURRENT_FRESHNESS, self.rules,
                **{**args,"observer":{**observer,**changes}})["status"], "blocked")
        for changes in [{"observer_verified":False}, {"failed_run_updated_at":None},
                        {"failed_run_updated_at":"2026-10-14T01:15:00Z"}]:
            self.assertEqual(self.module.classify("SOURCE_OBSERVATION_UNAVAILABLE", CURRENT_FRESHNESS, self.rules,
                **{**args,**changes})["status"], "blocked")
        for log in ["SOURCE_PARSE_UNVERIFIED", "SOURCE_OBSERVATION_UNAVAILABLE\nSOURCE_PARSE_UNVERIFIED",
                    "SOURCE_OBSERVATION_UNAVAILABLE\nSet the CLOUDFLARE_API_TOKEN"]:
            self.assertEqual(self.module.classify(log, CURRENT_FRESHNESS, self.rules, **args)["status"], "blocked")
        self.assertEqual(self.module.classify("SOURCE_OBSERVATION_UNAVAILABLE", {"status":"drift"}, self.rules, **args)["status"], "blocked")

    def test_issue_count_shrink_runs_full_repair(self) -> None:
        plan = self.classify("Guardrail failed: issue_count shrank after incremental build.")

        self.assertEqual(plan["status"], "repairable")
        self.assertEqual(plan["action"], "run_full_update")
        self.assertTrue(plan["deploy_required"])

    def test_cloud_evicted_copy_timeout_retries_on_clean_runner(self) -> None:
        plan = self.classify("RuntimeError: Timed out clone-copying api/v1/tvrm_physical/issues/2023-10-21.json; the file may be cloud-evicted.")

        self.assertEqual(plan["status"], "repairable")
        self.assertEqual(plan["classification"], "cloud_evicted_copy_timeout")
        self.assertEqual(plan["action"], "retry_auto_update")
        self.assertFalse(plan["deploy_required"])

    def test_github_output_writer_uses_simple_booleans(self) -> None:
        plan = self.classify(
            freshness={
                "status": "drift",
                "results": [
                    {"name": "events", "status": "drift"},
                    {"name": "api_index", "status": "current"},
                ],
            }
        )

        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "github.out"
            self.module.write_github_outputs(output, plan)
            text = output.read_text(encoding="utf-8")

        self.assertIn("classification=production_events_drift\n", text)
        self.assertIn("action=run_events_repair\n", text)
        self.assertIn("deploy_required=true\n", text)

    def test_recovery_cli_requires_a_complete_status_receipt(self) -> None:
        now = datetime.now(timezone.utc)
        observed = now-timedelta(minutes=1)
        receipt = {"last_outcome":"unchanged", "last_error":None, "pending_source_count":0, "lease_until":0,
                   "source_revision":"a"*64, "source_observation":{"source_revision":"a"*64,
                    "checked_at":observed.isoformat(), "source_error_count":0}}
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root/"failed.log").write_text("SOURCE_OBSERVATION_UNAVAILABLE")
            (root/"freshness.json").write_text(json.dumps(CURRENT_FRESHNESS))
            for content, expected in [(json.dumps(receipt), "noop"), ("{partial", "blocked"), (None, "blocked")]:
                status = root/"status.json"
                if content is None:
                    status.unlink(missing_ok=True)
                else:
                    status.write_text(content)
                result = subprocess.run([sys.executable, str(ROOT/"scripts/auto_heal_update.py"), "classify",
                    "--log-file", str(root/"failed.log"), "--freshness-json", str(root/"freshness.json"),
                    "--observer-json", str(status), "--observer-verified", "true",
                    "--failed-run-updated-at", (now-timedelta(minutes=5)).isoformat(), "--output", str(root/"plan.json")],
                    capture_output=True, text=True, check=True)
                self.assertEqual(json.loads(result.stdout)["status"], expected)

    def test_workflow_is_failure_triggered_and_uses_classifier(self) -> None:
        workflow = (ROOT / ".github" / "workflows" / "auto-heal.yml").read_text(encoding="utf-8")

        self.assertIn("workflow_run:", workflow)
        self.assertIn("Auto Update Data", workflow)
        self.assertIn("scripts/auto_heal_update.py classify", workflow)
        self.assertIn("issues: write", workflow)
        self.assertIn("Open human repair issue", workflow)
        self.assertIn("Stop for human or LLM repair", workflow)
        self.assertIn("steps.plan.outputs.status == 'escalate'", workflow)
        self.assertIn("actions/upload-artifact@v4", workflow)
        self.assertIn("dry_run", workflow)
        self.assertIn("github.event.inputs.dry_run != 'true'", workflow)
        self.assertIn("npm run cf:deploy:official", workflow)
        self.assertIn("node scripts/refresh_control.mjs restore-market", workflow)
        self.assertNotIn("python scripts/scrape_28car_market.py", workflow)
        evidence = workflow.index("name: Inspect current observer and E-Auction coverage")
        classify = workflow.index("name: Classify repair plan")
        alert = workflow.index("name: Open human repair issue")
        self.assertLess(evidence, classify)
        self.assertLess(classify, alert)
        self.assertIn('echo "verified=true"', workflow[evidence:classify])
        self.assertIn('--observer-verified "$OBSERVER_VERIFIED"', workflow)


if __name__ == "__main__":
    unittest.main()
