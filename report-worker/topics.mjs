// Classify the page Google linked to, never the visitor's query or a plate's spelling.
const labels = {
  lookup: "General search",
  directory: "Plate directory",
  camera: "Camera search",
  prices: "Prices & comparisons",
  histories: "Individual plates",
  personalized: "Personalized plates",
  online: "E-Auction",
  traditional: "Traditional physical auctions",
  reports: "Auction reports",
  auctions: "Auction archive & dates",
  availability: "Availability & applications",
  listings: "Listings",
  other: "Other pages",
};

export function topicFor(address) {
  const url = new URL(address);
  if (!["plate.hk", "www.plate.hk"].includes(url.hostname)) return "other";
  const path = url.pathname.replace(/\.html$/, "").replace(/\/index$/, "").replace(/\/$/, "") || "/";
  if (path === "/" || path === "/search") return "lookup";
  if (path === "/plates" || path === "/plates/directory") return "directory";
  if (path === "/camera") return "camera";
  if (["/prices", "/discover", "/plates/compare"].includes(path) || path.startsWith("/plates/compare/")) return "prices";
  if (path === "/plate" || /^\/plates\/[A-Z0-9]+$/.test(path)) return "histories";
  if (path === "/availability") return "availability";
  if (path === "/listings") return "listings";
  if (path.startsWith("/auction-sources/eauction/")) return "online";
  const round = path.match(/^\/auction-results\/(?:en\/)?([^/]+)$/)?.[1];
  if (round) {
    if (round === "traditional" || round.startsWith("tvrm_physical-")) return "traditional";
    if (/^report-\d{4}(-\d{2})?$/.test(round)) return "reports";
    if (round === "personalized" || round.startsWith("pvrm-")) return "personalized";
    if (round === "eauction" || round.startsWith("tvrm_eauction-")) return "online";
  }
  if (path.startsWith("/auction-results/") || path === "/auction-results" || path === "/auctions" || path.startsWith("/auction-sources/")) return "auctions";
  return "other";
}

function aggregate({pages, page_limit_reached}) {
  if (page_limit_reached) throw new Error("Incomplete AI page data");
  const totals = {pages: 0, clicks: 0, impressions: 0};
  const topics = {};
  for (const [url, metrics] of Object.entries(pages)) {
    const key = topicFor(url);
    const row = topics[key] ??= {pages: 0, clicks: 0, impressions: 0};
    for (const target of [totals, row]) {
      target.pages++;
      target.clicks += metrics.clicks;
      target.impressions += metrics.impressions;
    }
  }
  if (!totals.impressions) throw new Error("No AI page impressions");
  for (const row of Object.values(topics)) {
    row.ctr = row.impressions ? row.clicks / row.impressions : null;
    row.share = row.impressions / totals.impressions;
  }
  return {totals, topics};
}

export function compareTopics(data) {
  const now = aggregate(data.current.generativeAi);
  const before = aggregate(data.previous.generativeAi);
  const rows = [];
  for (const [id, label] of Object.entries(labels)) {
    const current = now.topics[id] ?? null;
    const previous = before.topics[id] ?? null;
    if (!current && !previous) continue;
    const change = current && previous ? {
      impressions: current.impressions - previous.impressions,
      clicks: current.clicks - previous.clicks,
      sharePoints: 100 * (current.share - previous.share),
      ctrPoints: current.ctr === null || previous.ctr === null ? null : 100 * (current.ctr - previous.ctr),
    } : null;
    rows.push({id, label, current, previous, change});
  }
  rows.sort((a, b) => (b.current?.impressions ?? -1) - (a.current?.impressions ?? -1));
  return {version: 1, basis: "generativeAi.pages", current: now.totals, previous: before.totals, rows};
}
