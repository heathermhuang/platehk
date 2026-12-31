// Limit the search-term dimension to an explicit list of public topics. No raw query export.
export const TERMS = new Map([
  ["拍牌易", "online"], ["拍牌易網站", "online"], ["傳統車牌拍賣", "traditional"],
  ["傳統車牌號碼查詢", "traditional"], ["自訂車牌", "personalized"],
  ["自訂車牌查詢", "personalized"], ["自訂車牌申請", "personalized"],
  ["車牌價錢查詢", "prices"], ["車牌拍賣", "auctions"],
  ["香港車牌號碼查詢", "lookup"], ["car plate", "lookup"], ["car plate number hk", "lookup"],
]);
import {topicFor} from "./topics.mjs";

export async function landingPages(query, {start, end}) {
  const rows = await query({
    type: "web", dataState: "final", startDate: start, endDate: end,
    dimensions: ["query", "page"], aggregationType: "byPage", rowLimit: 1000,
    dimensionFilterGroups: [{filters: [{dimension: "query", operator: "includingRegex",
      expression: "^(" + [...TERMS.keys()].join("|") + ")$"}]}],
  });
  if (rows.length >= 1000) throw new Error("Incomplete landing-page report");
  const pairs = [];
  for (const {keys, clicks, impressions, position} of rows) {
    const [term, address] = keys;
    if (typeof term !== "string" || !TERMS.has(term.toLowerCase())) continue;
    const url = new URL(address);
    if (url.origin !== "https://plate.hk" || url.username || url.password ||
        !/^\/(?:[a-zA-Z0-9_-]+\/)*(?:[a-zA-Z0-9_-]+(?:\.html)?)?$/.test(url.pathname)) continue;
    if (![clicks, impressions].every(n => Number.isSafeInteger(n) && n >= 0) || !impressions ||
        !Number.isFinite(position) || position <= 0) throw new Error("Invalid search result");
    // Keep an individual URL's numbers intact. Never add together several parameter variants.
    if (url.search && url.search !== "?lang=en" && url.search !== "?lang=zh") continue;
    pairs.push({term:term.toLowerCase(), page:url.pathname+url.search, topic:topicFor(address),
      impressions, clicks, ctr:clicks/impressions, position});
  }
  return pairs;
}

export function review(current, previous) {
  const entries = [];
  for (const [term, target] of TERMS) {
    const lead = current.filter(row=>row.term===term).sort((a,b)=>b.impressions-a.impressions || b.clicks-a.clicks)[0];
    if (!lead) continue;
    const prior = previous.find(row=>row.term===term && row.page===lead.page);
    const change = prior ? lead.clicks - prior.clicks : null;
    const priority = lead.impressions >= 100 && lead.position <= 10 && lead.ctr < .03;
    const falling = prior && change <= -5 && lead.impressions >= prior.impressions;
    const reason = priority ? "low CTR" : falling ? "clicks down" : null;
    entries.push({...lead, change, reason, target});
  }
  return entries.sort((a,b)=>Number(!!b.reason)-Number(!!a.reason) || b.impressions-a.impressions);
}

export function searchReview(data, heading, paragraph, table) {
  heading("Web queries and landing pages");
  if (!data.searchReview?.length) {
    paragraph("No usable query and page pairs returned. The overall search and AI reports are independent.");
    return;
  }
  const n = v=>v.toLocaleString("en-US");
  paragraph("The most visible page for each monitored query in web search. Click changes compare the same pair over two 28-day periods. A dash means no comparable row.");
  table(["Query / page","Impr.","Clicks","CTR","Pos."],data.searchReview.map(row=>[
    row.term+"\n"+row.page, n(row.impressions), n(row.clicks)+"\n"+(row.change==null?"—":(row.change>0?"+":"")+n(row.change)),
    (row.ctr*100).toFixed(1)+"%", row.position.toFixed(1)
  ]));
  heading("Search opportunities");
  const flagged = data.searchReview.filter(row=>row.reason);
  if (!flagged.length) paragraph("No monitored pair met the review thresholds.");
  for (const row of flagged.slice(0,3)) {
    const action = row.target !== row.topic
      ? "Check whether a more specific page should receive stronger internal links."
      : "Compare the mobile title and opening answer with the search intent.";
    paragraph(row.term+" · "+row.page+" · "+row.reason+". "+action);
  }
  paragraph("Low CTR flags pages with at least 100 impressions, average position 10 or better and CTR below 3%. Clicks down flags losses of five or more with steady or growing impressions. These are review prompts.");
  const losses = data.aiTopics.rows.filter(r=>r.change?.impressions<=-50 && r.change.clicks<0)
    .sort((a,b)=>a.change.clicks-b.change.clicks);
  for (const r of losses.slice(0,2)) paragraph(r.label+" lost "+n(-r.change.clicks)+" AI clicks and "+n(-r.change.impressions)+" AI page impressions. Check the pages whose visibility fell.");
}
