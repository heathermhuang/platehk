export const EVENT_FEED_TIMEOUT_MS = 15000;

export async function readAuctionEventFeed(url, { signal, networkOnly = false } = {}) {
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
