#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any
from datetime import datetime, timezone

from freshness_evidence import qualify_freshness
from observer_receipts import (
    eauction_coverage_overdue,
    publication_activity,
    source_coverage_problem,
    source_recovered,
)


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_RULES = ROOT / ".github" / "autoheal" / "rules.json"
DEFAULT_OUTPUT = ROOT / "logs" / "autoheal" / "plan.json"


ACTION_COMMANDS = {
    "run_events_repair": ["bash scripts/build_site_outputs.sh events"],
    "run_incremental_update": ["MODE=incremental bash scripts/cron_update.sh"],
    "retry_auto_update": ["MODE=incremental bash scripts/cron_update.sh"],
    "run_full_update": ["MODE=full bash scripts/cron_update.sh"],
    "alert_human": [],
    "escalate_llm_repair": [],
    "no_op": [],
}


def load_json_file(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def read_text_files(paths: list[Path]) -> str:
    chunks: list[str] = []
    for path in paths:
        if not path.exists():
            continue
        chunks.append(f"\n--- {path} ---\n")
        chunks.append(path.read_text(encoding="utf-8", errors="replace"))
    return "".join(chunks)


def _matches_rule(rule: dict[str, Any], log_text: str) -> list[str]:
    patterns = [str(item) for item in rule.get("patterns") or []]
    matched: list[str] = []
    for pattern in patterns:
        if re.search(pattern, log_text, flags=re.IGNORECASE | re.MULTILINE):
            matched.append(pattern)
    policy = str(rule.get("match", "any")).lower()
    if policy == "all":
        return matched if len(matched) == len(patterns) and patterns else []
    return matched


def classify_freshness(freshness: object) -> dict[str, Any] | None:
    if freshness is None:
        return None

    status, drifted = qualify_freshness(freshness)

    if status == "current":
        return {
            "classification": "production_current",
            "status": "noop",
            "action": "no_op",
            "confidence": "high",
            "deploy_required": False,
            "reason": "Production events.json and api/v1/index.json already match local generated outputs.",
        }

    if drifted == {"events"}:
        return {
            "classification": "production_events_drift",
            "status": "repairable",
            "action": "run_events_repair",
            "confidence": "high",
            "deploy_required": True,
            "reason": "Only data/events.json drifted; run the narrow event-feed repair path before deploy.",
        }

    if status == "drift":
        return {
            "classification": "production_generated_output_drift",
            "status": "repairable",
            "action": "run_incremental_update",
            "confidence": "high",
            "deploy_required": True,
            "reason": "Production generated outputs drifted; run the deterministic updater before deploy.",
        }

    return {
        "classification": "production_freshness_check_error",
        "status": "repairable",
        "action": "retry_auto_update",
        "confidence": "medium",
        "deploy_required": False,
        "reason": "Production freshness evidence is incomplete or inconsistent. Retry the deterministic updater/check path once.",
    }


def classify(log_text: str, freshness: object, rules_config: dict[str, Any], *,
             observer: dict[str, Any] | None = None, observer_verified: bool = False,
             failed_run_updated_at: str | None = None, now: datetime | None = None,
             require_source_coverage: bool = False) -> dict[str, Any]:
    now = now or datetime.now(timezone.utc)
    if require_source_coverage:
        problem = source_coverage_problem(observer, observer_verified, now)
        if problem:
            return make_plan(classification='source_coverage_unverified',status='blocked',action='alert_human',
                confidence='high',deploy_required=False,reason=problem+' Matching generated files cannot establish current data coverage.')
    if eauction_coverage_overdue(observer, observer_verified, now):
        return make_plan(classification='eauction_coverage_overdue',status='blocked',action='alert_human',
            confidence='high',deploy_required=False,
            reason='E-Auction coverage has no recent complete public-source receipt; matching generated files cannot establish current source coverage.')
    matched_rules: list[dict[str, Any]] = []
    rules = sorted(rules_config.get("rules") or [], key=lambda item: int(item.get("priority", 0)), reverse=True)

    for rule in rules:
        matched_patterns = _matches_rule(rule, log_text)
        if not matched_patterns:
            continue
        matched_rules.append(
            {
                "id": rule.get("id"),
                "priority": rule.get("priority", 0),
                "matched_patterns": matched_patterns,
            }
        )
        action = str(rule.get("action"))
        if (rule.get("id") == "source_observation_unavailable"
                and qualify_freshness(freshness)[0] == "current"
                and not any(other.get("id") != rule["id"] and int(other.get("priority", 0)) >= 90
                            and _matches_rule(other, log_text) for other in rules)
                and source_recovered(observer, observer_verified, failed_run_updated_at, now)):
            return make_plan(classification="source_observation_recovered", status="noop", action="no_op",
                confidence="high", deploy_required=False,
                reason="A newer, fresh source observation from the verified current observer is unchanged with zero errors; production is current. Retain the old failure evidence without repeating its alert.",
                matched_rules=matched_rules)
        reason = str(rule.get("summary", "Matched an auto-heal rule."))
        if rule.get("id") == "source_observation_unavailable":
            marker = re.search(r"SOURCE_OBSERVATION_UNAVAILABLE:\s*(eauction_[a-z0-9_]{1,64})\b", log_text)
            if marker:
                code = marker.group(1)
                if code == "eauction_maintenance":
                    reason = "The Transport Department E-Auction website redirected to its maintenance page. PlateHK is retaining the last verified publication until the official service returns."
                elif code == "eauction_history_unverified":
                    reason = "The Transport Department E-Auction history page could not be verified. PlateHK is retaining the last verified publication pending a complete source check."
                else:
                    reason = f"The Transport Department E-Auction source check reported {code}. PlateHK is retaining the last verified publication pending a complete source check."
            elif "observer release verification failed before source collection" in log_text:
                reason = "The deployed source observer could not be verified before source collection. PlateHK is retaining the last verified publication."
        return make_plan(
            classification=str(rule.get("id")),
            status=str(rule.get("status")),
            action=action,
            confidence=str(rule.get("confidence", "medium")),
            deploy_required=bool(rule.get("deploy_required", False)),
            reason=reason,
            matched_rules=matched_rules,
        )

    pending, active = publication_activity(observer, observer_verified, now)
    if pending:
        return make_plan(classification='source_publication_in_progress' if active else 'source_publication_pending',
            status='noop' if active else 'blocked',action='no_op' if active else 'alert_human',
            confidence='high',deploy_required=False,
            reason='New or corrected official results are awaiting a verified publication acknowledgement; matching generated files do not establish current source coverage.')
    freshness_plan = classify_freshness(freshness)
    if freshness_plan:
        return make_plan(matched_rules=matched_rules, **freshness_plan)

    if log_text.strip():
        return make_plan(
            classification="unclassified_failure",
            status="escalate",
            action="escalate_llm_repair",
            confidence="low",
            deploy_required=False,
            reason="No deterministic auto-heal rule matched the failure logs.",
            matched_rules=matched_rules,
        )

    return make_plan(
        classification="no_failure_context",
        status="noop",
        action="no_op",
        confidence="low",
        deploy_required=False,
        reason="No failure logs or freshness drift were provided.",
        matched_rules=matched_rules,
    )


def make_plan(
    *,
    classification: str,
    status: str,
    action: str,
    confidence: str,
    deploy_required: bool,
    reason: str,
    matched_rules: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    return {
        "schema_version": 1,
        "classification": classification,
        "status": status,
        "action": action,
        "confidence": confidence,
        "deploy_required": deploy_required,
        "reason": reason,
        "commands": ACTION_COMMANDS.get(action, []),
        "llm_escalation_required": action == "escalate_llm_repair",
        "matched_rules": matched_rules or [],
    }


def write_github_outputs(path: Path, plan: dict[str, Any]) -> None:
    simple_keys = ["classification", "status", "action", "confidence"]
    with path.open("a", encoding="utf-8") as fh:
        for key in simple_keys:
            fh.write(f"{key}={plan.get(key, '')}\n")
        fh.write("reason=" + " ".join(str(plan.get("reason", "")).split()) + "\n")
        fh.write(f"deploy_required={'true' if plan.get('deploy_required') else 'false'}\n")
        fh.write(f"llm_escalation_required={'true' if plan.get('llm_escalation_required') else 'false'}\n")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Classify PlateHK auto-update failures and choose safe repair actions.")
    sub = parser.add_subparsers(dest="command", required=True)

    classify_parser = sub.add_parser("classify", help="Create an auto-heal repair plan.")
    classify_parser.add_argument("--rules", default=str(DEFAULT_RULES), help="Path to auto-heal rules JSON.")
    classify_parser.add_argument("--log-file", action="append", default=[], help="Failed workflow log file. Can be repeated.")
    classify_parser.add_argument("--freshness-json", help="Optional check_production_freshness.py --json output.")
    classify_parser.add_argument("--output", default=str(DEFAULT_OUTPUT), help="Path to write the repair plan JSON.")
    classify_parser.add_argument("--github-output", help="Optional GITHUB_OUTPUT path for workflow step outputs.")
    classify_parser.add_argument("--require-source-coverage", action="store_true", help="Require current complete source evidence before a healthy production classification.")
    classify_parser.add_argument("--observer-json", help="Optional authenticated current-observer status receipt.")
    classify_parser.add_argument("--observer-verified", choices=["true", "false"], default="false")
    classify_parser.add_argument("--failed-run-updated-at", help="Completion/update timestamp of the failed upstream run.")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    if args.command != "classify":
        raise AssertionError(args.command)

    rules_config = load_json_file(Path(args.rules))
    log_text = read_text_files([Path(item) for item in args.log_file])
    freshness = None
    if args.freshness_json:
        try:
            freshness = load_json_file(Path(args.freshness_json))
        except (OSError, ValueError):
            pass
        if freshness is None:
            freshness = {}  # A supplied but unreadable receipt is not a skipped check.

    observer = None
    if args.observer_json:
        try:
            observer = load_json_file(Path(args.observer_json))
        except (OSError, ValueError):
            pass  # Missing or incomplete evidence cannot establish recovery.
    plan = classify(log_text, freshness, rules_config, observer=observer,
        observer_verified=args.observer_verified == "true", failed_run_updated_at=args.failed_run_updated_at,
        require_source_coverage=args.require_source_coverage)
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(plan, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    if args.github_output:
        write_github_outputs(Path(args.github_output), plan)

    print(json.dumps(plan, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
