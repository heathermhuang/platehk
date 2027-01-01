import { trustedAuctionSource } from "../../assets/auction-source.mjs";
import { CHILD_DATASETS, DATASET_KEYS, composeAuctionKey, issueLookupKey, issueShardPath } from "../../assets/auction-datasets.mjs";
import { loadResultChunkPlan, readResultChunk, resultIndexUnavailable } from "./auction-result-index.mjs";
import { FLAT_RESULTS_FILENAME } from "./public-result-contract.mjs";
import { getStaticJson } from "./static-assets.mjs";

const AUCTION_MAPS = new WeakMap();

export function validDataset(dataset, allowAll = false) {
  return (allowAll ? DATASET_KEYS : CHILD_DATASETS).includes(dataset);
}

export function mapStaticRow(row, datasetKey, auctionMeta = null) {
  const resolvedDatasetKey = String(row?.dataset_key || row?.dataset || datasetKey || "");
  const resolvedAuctionDate = String(row?.auction_date || "");
  const doubleLine = Array.isArray(row?.double_line)
    ? row.double_line
    : (row?.double_top !== undefined || row?.double_bottom !== undefined)
      ? [row.double_top || "", row.double_bottom || ""]
      : null;
  return {
    dataset_key: resolvedDatasetKey,
    auction_key: String(
      row?.auction_key
      || composeAuctionKey(
        resolvedDatasetKey,
        resolvedAuctionDate
      )
      || ""
    ),
    auction_date: resolvedAuctionDate,
    auction_date_label: row?.auction_date_label == null
      ? (auctionMeta?.auction_date_label == null ? null : String(auctionMeta.auction_date_label))
      : String(row.auction_date_label),
    date_precision: row?.date_precision == null ? (auctionMeta?.date_precision || null) : String(row.date_precision),
    year_range: row?.year_range == null ? (auctionMeta?.year_range || null) : String(row.year_range),
    is_lny: row?.is_lny != null ? Boolean(row.is_lny) : Boolean(auctionMeta?.is_lny),
    single_line: row?.single_line || null,
    double_line: doubleLine,
    amount_hkd: row?.amount_hkd == null ? null : Number(row.amount_hkd),
    pdf_url: trustedAuctionSource(row?.pdf_url || auctionMeta?.pdf_url),
    source_url: trustedAuctionSource(row?.source_url || auctionMeta?.source_url),
    source_format: row?.source_format || auctionMeta?.source_format || null,
    source_type: row?.source_type || auctionMeta?.source_type || null,
    source_sheet: row?.source_sheet || auctionMeta?.source_sheet || null,
    ...(typeof row?.special_mark === "boolean" ? {special_mark: row?.special_mark} : {}),
    result_status: row?.result_status || "unknown",
    result_text: row?.result_text || null,
  };
}

export async function loadDatasetIndex(env, requestUrl) {
  return getStaticJson(env, requestUrl, "./api/v1/index.json", { retain: true });
}

export async function loadDatasetIssueManifest(env, requestUrl, dataset) {
  return getStaticJson(env, requestUrl, `./api/v1/${dataset}/issues.manifest.json`, { retain: true });
}

async function loadDatasetAuctions(env, requestUrl, dataset) {
  const rows = await getStaticJson(env, requestUrl, `./api/v1/${dataset}/auctions.json`, { retain: true });
  return Array.isArray(rows) ? rows : [];
}

export async function loadDatasetAuctionMap(env, requestUrl, dataset) {
  const rows = await loadDatasetAuctions(env, requestUrl, dataset);
  const cached = AUCTION_MAPS.get(rows);
  if (cached) return cached;
  const out = new Map();
  for (const row of rows) {
    const key = issueLookupKey(dataset, row);
    if (!key) continue;
    out.set(key, row);
  }
  AUCTION_MAPS.set(rows, out);
  return out;
}

export async function loadDatasetPreset(env, requestUrl, dataset) {
  const rows = await getStaticJson(env, requestUrl, `./api/v1/${dataset}/preset.amount_desc.top1000.json`, { retain: true });
  return Array.isArray(rows) ? rows : [];
}

function readIssueAsset(env, requestUrl, dataset, issueId, relFile) {
  const target = relFile || issueShardPath(dataset, issueId);
  return getStaticJson(env, requestUrl, `./api/v1/${dataset}/${target}`);
}

export async function loadDatasetIssueRows(env, requestUrl, dataset, issueId, relFile = "") {
  const rows = await readIssueAsset(env, requestUrl, dataset, issueId, relFile);
  return Array.isArray(rows) ? rows : [];
}

function manifestIssueCount(issue) {
  const raw = issue?.count;
  if (raw === null || raw === undefined || raw === "") return null;
  const count = Number(raw);
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

export async function loadManifestIssueRows(env, requestUrl, dataset, issue) {
  let rows;
  try {
    rows = await readIssueAsset(
      env, requestUrl, dataset, issueLookupKey(dataset, issue) || String(issue?.auction_date || ""),
      String(issue?.file || ""),
    );
  } catch {
    throw resultIndexUnavailable();
  }
  const count = manifestIssueCount(issue);
  if (rows === null && count === 0) return [];
  if (!Array.isArray(rows) || (count !== null && rows.length !== count)
      || rows.some(row => !row || typeof row !== "object" || Array.isArray(row))) {
    throw resultIndexUnavailable();
  }
  return rows;
}

export async function loadDatasetSlimRows(env, requestUrl, dataset) {
  const rows = await getStaticJson(env, requestUrl, `./api/v1/${dataset}/${FLAT_RESULTS_FILENAME}`);
  return Array.isArray(rows) ? rows : [];
}

export async function buildPagedSortedRows(env, requestUrl, dataset, sort, page, pageSize) {
  const plan = await loadResultChunkPlan(env, requestUrl, dataset, sort);

  const offset = (page - 1) * pageSize;
  const limit = offset + pageSize;
  const auctionMap = dataset === "all"
    ? null
    : await loadDatasetAuctionMap(env, requestUrl, dataset);
  const out = [];
  for (const chunk of plan.chunks) {
    const { start, count } = chunk;
    const endExclusive = start + count;
    if (endExclusive <= offset) continue;
    if (start >= limit) break;

    const rows = await readResultChunk(env, requestUrl, dataset, chunk, { retain: true });
    const localStart = Math.max(0, offset - start);
    const localEnd = Math.min(rows.length, limit - start);
    for (const row of rows.slice(localStart, localEnd)) {
      const auctionMeta = auctionMap?.get(String(row?.auction_date || "")) || null;
      out.push(mapStaticRow(row, dataset, auctionMeta));
    }
  }
  return { total: plan.total, rows: out };
}

export async function loadDatasetAllRows(env, requestUrl, dataset) {
  const plan = await loadResultChunkPlan(env, requestUrl, dataset);
  if (!plan) return [];
  const collected = [];
  for (const chunk of plan.chunks) {
    const rows = await readResultChunk(env, requestUrl, dataset, chunk);
    for (const row of rows) collected.push(row);
  }
  return collected;
}

export async function buildPagedDateDescRows(env, requestUrl, dataset, page, pageSize) {
  const manifest = await loadDatasetIssueManifest(env, requestUrl, dataset);
  const auctionMap = dataset === "all" ? null : await loadDatasetAuctionMap(env, requestUrl, dataset);
  const issues = Array.isArray(manifest?.issues) ? manifest.issues : [];
  const offset = (page - 1) * pageSize;
  const limit = offset + pageSize;
  let seen = 0;
  const out = [];
  for (const issue of issues) {
    const auctionDate = String(issue?.auction_date || "");
    if (!auctionDate) continue;
    const manifestCount = manifestIssueCount(issue);
    if (manifestCount !== null && seen + manifestCount <= offset) {
      seen += manifestCount;
      continue;
    }
    const issueRows = await loadManifestIssueRows(env, requestUrl, dataset, issue);
    const issueMeta = dataset === "all" ? issue : (auctionMap.get(auctionDate) || issue || null);
    const issueStart = seen;
    const localStart = Math.max(0, offset - issueStart);
    const localEnd = Math.min(issueRows.length, limit - issueStart);
    for (const row of issueRows.slice(localStart, localEnd)) {
      out.push(mapStaticRow(row, dataset, issueMeta));
    }
    seen += issueRows.length;
    if (seen >= limit && out.length >= pageSize) {
      return { total: Number(manifest?.total_rows || seen), rows: out };
    }
  }
  return { total: Number(manifest?.total_rows || seen), rows: out };
}
