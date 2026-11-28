"""Qualify the Refresh Worker receipts used by the auto-heal planner."""
from __future__ import annotations

from datetime import datetime
import re
from typing import Any


OBSERVATION_MAX_AGE = 90 * 60
EAUCTION_MAX_AGE = 8 * 3600
CLOCK_SKEW_SECONDS = 600


def _timestamp(value: Any) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo is not None else None


def _publication_state(observer: dict[str, Any]) -> tuple[int, int] | None:
    pending = observer.get("pending_source_count")
    lease = observer.get("lease_until")
    if type(pending) is not int or pending < 0 or type(lease) is not int or lease < 0:
        return None
    return pending, lease


def _checked_observation(
    observer: dict[str, Any], now: datetime, *, future_tolerance: int,
) -> tuple[datetime | None, str | None]:
    observation = observer.get("source_observation")
    revision = observer.get("source_revision")
    if (
        not isinstance(observation, dict)
        or not isinstance(revision, str)
        or not re.fullmatch(r"[a-f0-9]{64}", revision)
        or observation.get("source_revision") != revision
    ):
        return None, "The source observation is missing or belongs to another observer version."
    checked = _timestamp(observation.get("checked_at"))
    if checked is None or now.tzinfo is None or not -future_tolerance <= (now - checked).total_seconds() <= OBSERVATION_MAX_AGE:
        return None, "The hourly official-source observation is missing, stale or future-dated."
    errors = observation.get("source_error_count")
    if type(errors) is not int or errors != 0:
        return None, "One or more official sources could not be verified."
    return checked, None


def source_recovered(observer: dict[str, Any] | None, verified: bool, failed_at: str | None, now: datetime) -> bool:
    if verified is not True or not isinstance(observer, dict) or not failed_at:
        return False
    if observer.get("last_outcome") != "unchanged" or "last_error" not in observer or observer["last_error"] is not None:
        return False
    state = _publication_state(observer)
    if state is None or state[0] != 0 or state[1] > now.timestamp():
        return False
    checked, _ = _checked_observation(observer, now, future_tolerance=0)
    failed = _timestamp(failed_at)
    return checked is not None and failed is not None and failed < checked


def source_coverage_problem(observer: dict[str, Any] | None, verified: bool, now: datetime) -> str | None:
    if not verified or not isinstance(observer, dict):
        return "The current source observer could not be verified."
    coverage = observer.get("eauction_observation")
    if not isinstance(coverage, dict) or coverage.get("enabled") is not True:
        return "Required E-Auction collection is disabled or its evidence is missing."
    count = coverage.get("sources_observed")
    if type(count) is not int or not 1 <= count <= 12:
        return "E-Auction coverage has no valid complete collection receipt."
    unpublished = coverage.get("unpublished_sources")
    if type(unpublished) is not int or not 0 <= unpublished <= count:
        return "The latest collected E-Auction results have no verified publication coverage."
    _, problem = _checked_observation(observer, now, future_tolerance=CLOCK_SKEW_SECONDS)
    if problem:
        return problem
    if _publication_state(observer) is None:
        return "Pending source-publication state could not be verified."
    return None


def eauction_coverage_overdue(observer: dict[str, Any] | None, verified: bool, now: datetime) -> bool:
    coverage = observer.get("eauction_observation") if isinstance(observer, dict) else None
    if not verified or not isinstance(coverage, dict) or coverage.get("enabled") is not True:
        return False
    checked = _timestamp(coverage.get("checked_at"))
    return (
        checked is None
        or now.tzinfo is None
        or not -CLOCK_SKEW_SECONDS <= (now - checked).total_seconds() <= EAUCTION_MAX_AGE
        or not coverage.get("sources_observed")
    )


def publication_activity(observer: dict[str, Any] | None, verified: bool, now: datetime) -> tuple[bool, bool]:
    """An unpublished collection or pending correction can keep publication open."""
    if not verified or not isinstance(observer, dict):
        return False, False
    pending = int(observer.get("pending_source_count") or 0)
    coverage = observer.get("eauction_observation")
    if isinstance(coverage, dict):
        pending = max(pending, int(coverage.get("unpublished_sources") or 0))
    if pending <= 0:
        return False, False
    return True, int(observer.get("lease_until") or 0) > now.timestamp()
