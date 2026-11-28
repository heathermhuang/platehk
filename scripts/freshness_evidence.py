"""Shared evidence contract for the public file probe and its repair planner."""

FRESHNESS_TARGETS = {
    "events": "data/events.json",
    "api_index": "api/v1/index.json",
}


def summarize_freshness(results: object) -> tuple[str, set[str]]:
    """Reduce the required target results. Any incomplete result makes the probe an error."""
    if not isinstance(results, list):
        return "error", set()
    by_name = {}
    for entry in results:
        if not isinstance(entry, dict):
            return "error", set()
        name, status = entry.get("name"), entry.get("status")
        if (not isinstance(name, str) or name not in FRESHNESS_TARGETS or name in by_name
                or status not in ("current", "drift", "error")):
            return "error", set()
        if "matches" in entry and entry["matches"] is not (status == "current"):
            return "error", set()
        by_name[name] = status

    if by_name.keys() != FRESHNESS_TARGETS.keys() or "error" in by_name.values():
        return "error", set()
    drifted = {name for name, status in by_name.items() if status == "drift"}
    return ("drift" if drifted else "current"), drifted


def qualify_freshness(receipt: object) -> tuple[str, set[str]]:
    """Check that the receipt summary agrees with its complete target evidence."""
    if not isinstance(receipt, dict):
        return "error", set()
    status, drifted = summarize_freshness(receipt.get("results"))
    if receipt.get("status") != status:
        return "error", set()
    return status, drifted
