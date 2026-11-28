"""Publish the recurring auction schedule contract for Python and browsers."""

from datetime import datetime, timedelta, timezone
import json

try:
    from trusted_sources import EVENT_HOSTS
except ModuleNotFoundError as error:
    if error.name != "trusted_sources":
        raise
    from scripts.trusted_sources import EVENT_HOSTS


HK_TIMEZONE = "Asia/Hong_Kong"
HK_OFFSET_HOURS = 8
HK_TZ = timezone(timedelta(hours=HK_OFFSET_HOURS))
PVRM_APPLICATION_MONTHS = (1, 5, 9)
ESTIMATED_REGISTRATION_SOURCE = "computed_recurring_window_from_td_main_page"


def pvrm_recurring_window(now: datetime) -> tuple[datetime, datetime]:
    local_year = now.astimezone(HK_TZ).year
    for year in (local_year, local_year + 1):
        for month in PVRM_APPLICATION_MONTHS:
            start = datetime(year, month, 1, tzinfo=HK_TZ)
            next_month = (
                datetime(year + 1, 1, 1, tzinfo=HK_TZ) if month == 12
                else datetime(year, month + 1, 1, tzinfo=HK_TZ)
            )
            end = next_month - timedelta(seconds=1)
            if now <= end:
                return start, end
    raise ValueError("The PVRM schedule has no future application window")


def is_estimated_auction_event(event: dict) -> bool:
    return bool(event.get("estimated")) or (event.get("meta") or {}).get("source") == ESTIMATED_REGISTRATION_SOURCE


def render_auction_event_module() -> str:
    return (
        "// Generated from scripts/auction_event_rules.py.\n"
        f"export const HK_TIMEZONE = {json.dumps(HK_TIMEZONE)};\n"
        f"const HK_OFFSET_HOURS = {HK_OFFSET_HOURS};\n"
        f"const PVRM_APPLICATION_MONTHS = {json.dumps(PVRM_APPLICATION_MONTHS)};\n"
        f"const ESTIMATED_REGISTRATION_SOURCE = {json.dumps(ESTIMATED_REGISTRATION_SOURCE)};\n"
        f"const EVENT_LINK_HOSTS = {json.dumps(sorted(EVENT_HOSTS | {'td.gov.hk'}))};\n"
        """
export function readAuctionEventRange(event) {
  if (typeof event?.start_at !== "string" || typeof event.end_at !== "string") return null;
  const startMs = Date.parse(event.start_at);
  const endMs = Date.parse(event.end_at);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
  return { startMs, endMs };
}

export function isEstimatedAuctionEvent(event) {
  return Boolean(event?.estimated) || event?.meta?.source === ESTIMATED_REGISTRATION_SOURCE;
}

export function trustedAuctionEventUrl(value) {
  if (typeof value !== "string" || !value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && EVENT_LINK_HOSTS.includes(url.hostname)
      && !url.username && !url.password && !url.port && !url.hash ? value : null;
  } catch {
    return null;
  }
}

export function pvrmRegistrationWindow(nowMs) {
  const localYear = new Date(nowMs + HK_OFFSET_HOURS * 3600000).getUTCFullYear();
  for (const year of [localYear, localYear + 1]) {
    for (const month of PVRM_APPLICATION_MONTHS) {
      const startMs = Date.UTC(year, month - 1, 1, -HK_OFFSET_HOURS);
      const endMs = Date.UTC(year, month, 1, -HK_OFFSET_HOURS) - 1000;
      if (nowMs <= endMs) return { startMs, endMs };
    }
  }
  throw new Error("The PVRM schedule has no future application window");
}
"""
    )
