import {conversions} from "./conversions.mjs";
import {landingPages, review} from "./opportunities.mjs";
import {compareTopics} from "./topics.mjs";

// No property enumeration, redirects, mutation methods or arbitrary Google URLs.
const ORIGIN = "https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aplate.hk";
const READ_ONLY = "https://www.googleapis.com/auth/webmasters.readonly";
const EMAIL = "https://www.googleapis.com/auth/userinfo.email";
const PROFILE = "https://openidconnect.googleapis.com/v1/userinfo";
const TOKEN = "https://oauth2.googleapis.com/token";
const DAY = 86400000;

async function google(fetcher, url, options, limit = 32768) {
  const response = await fetcher(url, { ...options, redirect: "error", signal: AbortSignal.timeout(25000) });
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw new Error("Google response unavailable");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    limit -= value.byteLength;
    if (limit < 0) {
      await reader.cancel();
      throw new Error("Oversized response");
    }
    text += decoder.decode(value, {stream:true});
  }
  return JSON.parse(text + decoder.decode());
}

async function reader(secret, recipient, fetcher) {
  const {client_id, client_secret, refresh_token} = JSON.parse(secret);
  if (!client_id || !client_secret || !refresh_token) throw new Error("Missing credential");
  const token = await google(fetcher, TOKEN, {
    method:"POST", body:new URLSearchParams({grant_type:"refresh_token", client_id, client_secret, refresh_token})
  });
  const scopes = new Set((token.scope || "").split(" "));
  if (!token.access_token || scopes.size !== 3 || ![READ_ONLY, EMAIL, "openid"].every(v => scopes.has(v))) {
    throw new Error("Unexpected permissions");
  }
  const headers = {Authorization:"Bearer " + token.access_token};
  const identity = await google(fetcher, PROFILE, {headers});
  if (identity.email_verified !== true || identity.email?.toLowerCase() !== recipient) throw new Error("Owner mismatch");
  const site = await google(fetcher, ORIGIN, {headers});
  if (site.siteUrl !== "sc-domain:plate.hk" || site.permissionLevel !== "siteOwner") throw new Error("Property mismatch");
  return async payload => {
    const result = await google(fetcher, ORIGIN + "/searchAnalytics/query", {
      method:"POST", headers:{...headers, "Content-Type":"application/json"}, body:JSON.stringify(payload)
    }, 8 * 1024 * 1024);
    const rows = result.rows ?? [];
    if (!Array.isArray(rows) || (payload.scope === "generativeAi" && rows.some(row => "position" in row))) {
      throw new Error("Invalid scope response");
    }
    return rows;
  };
}

function iso(ms) {
  return new Date(ms).toISOString().slice(0,10);
}

function stats(row) {
  if (row === undefined) return null;
  const {clicks, impressions, ctr} = row;
  if (![clicks, impressions].every(n=>Number.isSafeInteger(n) && n>=0) || !Number.isFinite(ctr)
      || Math.abs((impressions ? clicks/impressions : 0) - ctr)>0.000001) throw new Error("Invalid metrics");
  return {clicks, impressions, ctr};
}

async function segment(query, base) {
  const result = {};
  for (const [key, dimension, expression] of [["total"],["hk","country","hkg"],["mobile","device","MOBILE"]]) {
    const body = {...base};
    if (dimension) body.dimensionFilterGroups = [{filters:[{dimension,operator:"equals",expression}]}];
    const rows = await query(body);
    if (rows.length > 1) throw new Error("Unexpected breakdown");
    result[key] = stats(rows[0]);
  }
  if (!result.total?.impressions) throw new Error("Missing aggregate");
  const pages = Object.create(null);
  const rows = await query({...base,dimensions:["page"],rowLimit:25000});
  if (!rows.length || rows.length >= 25000) throw new Error("Unavailable or truncated page report");
  for (const row of rows) {
    const address = row.keys[0];
    const page = new URL(address);
    if (!(page.hostname === "plate.hk" || page.hostname.endsWith(".plate.hk"))
        || !["http:","https:"].includes(page.protocol) || page.username || page.password || pages[address]) {
      throw new Error("Invalid page");
    }
    pages[address] = stats(row);
  }
  return {...result,pages,page_limit_reached:false};
}

export async function collect(env, timestamp, fetcher = fetch) {
  const query = await reader(env.GOOGLE_OAUTH, env.RECIPIENT, fetcher);
  const pacific = new Intl.DateTimeFormat("sv-SE", {timeZone:"America/Los_Angeles"}).format(new Date(timestamp));
  const today = Date.parse(pacific);
  const scopes = {web: {}, generativeAi:{scope:"generativeAi"}};
  let end = today-DAY;
  const common = {type:"web",dataState:"final"};
  for (const scope of Object.values(scopes)) {
    const dates = await query({...common,...scope,startDate:iso(today-10*DAY),endDate:iso(today-DAY),dimensions:["date"]});
    const cutoff = Math.max(...dates.map(r=>Date.parse(r.keys[0])));
    if (!Number.isFinite(cutoff) || cutoff < today-7*DAY || cutoff >= today) throw new Error("No recent data");
    end = Math.min(end,cutoff);
  }
  const data = {property:"sc-domain:plate.hk",fetched_at:new Date(timestamp).toISOString(),groups:null};
  for (const period of ["current","previous"]) {
    const block = {start:iso(end-27*DAY),end:iso(end)};
    for (const [key, scope] of Object.entries(scopes)) {
      block[key] = await segment(query, {...common,...scope,startDate:block.start,endDate:block.end});
    }
    if (block.generativeAi.total.clicks > block.web.total.clicks) throw new Error("Inconsistent totals");
    data[period] = block;
    end -= 28*DAY;
  }
  data.aiTopics = compareTopics(data);
  try {
    const now = await landingPages(query, data.current);
    const prior = await landingPages(query, data.previous);
    data.searchReview = review(now, prior);
  } catch {
    data.searchReview = null;
    console.warn("Optional landing-page report unavailable");
  }
  if (env.GA4_VIEWER) {
    try { data.conversions = await conversions(env,data,google,fetcher); }
    catch { data.conversions = null; console.warn("Optional conversion report unavailable"); }
  }
  return data;
}
