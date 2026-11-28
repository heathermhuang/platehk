// Generated from assets/auction-event-feed.mjs by scripts/browser_assets.py.
(() => {
  "use strict";
  const EVENT_FEED_TIMEOUT_MS = 15000;

  async function readAuctionEventFeed(url, { signal, networkOnly = false } = {}) {
    const response = await fetch(url, {
      cache: "no-store",
      signal,
      headers: {
        Accept: "application/json",
        ...(networkOnly ? { "X-PlateHK-Event-Read": "network" } : {}),
      },
    });
    if (!response.ok) throw new Error("Event feed request failed");
    const payload = await response.json();
    if (!Array.isArray(payload?.events)) throw new Error("Invalid event feed");
    return payload;
  }
  window.PlateAuctionEventFeed = Object.freeze({EVENT_FEED_TIMEOUT_MS, readAuctionEventFeed});
})();
