// Generated from assets/auction-event-range.mjs by scripts/browser_assets.py.
(() => {
  "use strict";
  // Generated from scripts/auction_event_rules.py.
  const HK_TIMEZONE = "Asia/Hong_Kong";
  const HK_OFFSET_HOURS = 8;
  const PVRM_APPLICATION_MONTHS = [1, 5, 9];
  const ESTIMATED_REGISTRATION_SOURCE = "computed_recurring_window_from_td_main_page";
  const EVENT_LINK_HOSTS = ["e-auction.td.gov.hk", "td.gov.hk", "www.gov.hk", "www.td.gov.hk"];

  function readAuctionEventRange(event) {
    if (typeof event?.start_at !== "string" || typeof event.end_at !== "string") return null;
    const startMs = Date.parse(event.start_at);
    const endMs = Date.parse(event.end_at);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
    return { startMs, endMs };
  }

  function isEstimatedAuctionEvent(event) {
    return Boolean(event?.estimated) || event?.meta?.source === ESTIMATED_REGISTRATION_SOURCE;
  }

  function trustedAuctionEventUrl(value) {
    if (typeof value !== "string" || !value) return null;
    try {
      const url = new URL(value);
      return url.protocol === "https:" && EVENT_LINK_HOSTS.includes(url.hostname)
        && !url.username && !url.password && !url.port && !url.hash ? value : null;
    } catch {
      return null;
    }
  }

  function pvrmRegistrationWindow(nowMs) {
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
  window.PlateAuctionEventRange = Object.freeze({HK_TIMEZONE, readAuctionEventRange, isEstimatedAuctionEvent, pvrmRegistrationWindow, trustedAuctionEventUrl});
})();
