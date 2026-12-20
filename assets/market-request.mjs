import { withRequestDeadline } from "./request-deadline.mjs";

export const MAX_MARKET_BATCH_SIZE = 200;

export async function requestMarketSignals(plates, { signal, onStatus } = {}) {
  return withRequestDeadline(signal, 12000, async requestSignal => {
    const batches = [];
    for (let start = 0; start < plates.length; start += MAX_MARKET_BATCH_SIZE) {
      const batch = plates.slice(start, start + MAX_MARKET_BATCH_SIZE);
      const params = new URLSearchParams({ plates: batch.join(",") });
      batches.push((async () => {
        const response = await fetch(`./api/market_signal?${params}`, { cache: "no-store", signal: requestSignal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = await response.json();
        if (!Array.isArray(payload?.signals)) throw new Error("Invalid market signal batch");
        if (start === 0) onStatus?.(payload.first_status);
        return payload.signals;
      })());
    }
    return (await Promise.all(batches)).flat();
  });
}
