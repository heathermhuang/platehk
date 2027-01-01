import { trustedAuctionSource } from "../../assets/auction-source.mjs";
import {
  BIGRAM_DIRECTORY, BROWSE_PATH_PATTERN, CHAR_DIRECTORY, COMPACT_ROW, MAX_BROWSE_SHARD_ROWS, MAX_BROWSE_SHARDS,
  MIN_COMPACT_ROW_FIELDS, RESULT_STATE, ROW_METADATA, SCHEMA_VERSION,
} from "./compact-search-contract.mjs";
import { plateNormForRow, sortSearchMatches } from "./auction-search.mjs";
import { getStaticJson } from "./static-assets.mjs";

const COMPLETE_INDEX = "./api/v1/all/search-index";
const BROWSE_PATH = new RegExp(BROWSE_PATH_PATTERN);

function duplicateKeyForRow(row) {
  const amount = row.amount_hkd == null ? null : Number(row.amount_hkd);
  if (row.date_precision === "day" && row.auction_date) {
    return JSON.stringify([plateNormForRow(row), amount, String(row.auction_date)]);
  }
  return JSON.stringify([plateNormForRow(row), amount]);
}

async function loadOverlapKeyLookup(env, request) {
  const decoded = await getStaticJson(env, request.url, "./data/all.tvrm_legacy_overlap.json", { retain: true });
  const lookup = { coarse: new Set(), exact: new Set() };
  for (const key of decoded?.keys || []) lookup.coarse.add(key);
  for (const key of decoded?.exact_keys || []) lookup.exact.add(key);
  return lookup;
}

async function createDatasetRowFilter(env, request, dataset) {
  if (dataset !== "all") return row => row.dataset_key === dataset;

  const lookup = await loadOverlapKeyLookup(env, request);
  return row => {
    if (row.dataset_key !== "tvrm_legacy") return true;
    const bucket = row.date_precision === "day" ? lookup.exact : lookup.coarse;
    return !bucket.has(duplicateKeyForRow(row));
  };
}

function rowsFromIndexPayload(decoded) {
  if (Array.isArray(decoded)) {
    return {
      total: decoded.length,
      cachedRows: decoded.length,
      rows: decoded,
    };
  }
  if (!decoded || typeof decoded !== "object" || !Array.isArray(decoded.rows)) {
    return null;
  }
  return {
    total: Number(decoded.total || decoded.rows.length),
    cachedRows: Number(decoded.cached_rows || decoded.rows.length),
    rows: decoded.rows,
  };
}

// A browse scan reuses the same auction metadata for many thousands of rows.
const validatedSources = new WeakMap();

function inflateCompleteSearchIndexRow(compact, meta) {
  if (!Array.isArray(compact) || compact.length < MIN_COMPACT_ROW_FIELDS) return null;
  const rowMeta = Array.isArray(meta?.row_metadata?.[compact[COMPACT_ROW.metadata]])
    ? meta.row_metadata[compact[COMPACT_ROW.metadata]]
    : null;
  const resultState = Array.isArray(meta?.result_states?.[compact[COMPACT_ROW.result_state]])
    ? meta.result_states[compact[COMPACT_ROW.result_state]]
    : [null, null];
  if (!rowMeta) return null;
  let sources = validatedSources.get(rowMeta);
  if (!sources) {
    sources = {
      pdf_url: trustedAuctionSource(rowMeta[ROW_METADATA.pdf_url]),
      source_url: trustedAuctionSource(rowMeta[ROW_METADATA.source_url]),
    };
    validatedSources.set(rowMeta, sources);
  }
  return {
    dataset_key: rowMeta[ROW_METADATA.dataset_key] == null ? "" : String(rowMeta[ROW_METADATA.dataset_key]),
    auction_key: rowMeta[ROW_METADATA.auction_key] == null ? "" : String(rowMeta[ROW_METADATA.auction_key]),
    auction_date: rowMeta[ROW_METADATA.auction_date] == null ? "" : String(rowMeta[ROW_METADATA.auction_date]),
    auction_date_label: rowMeta[ROW_METADATA.auction_date_label] == null ? null : String(rowMeta[ROW_METADATA.auction_date_label]),
    date_precision: rowMeta[ROW_METADATA.date_precision] == null ? null : String(rowMeta[ROW_METADATA.date_precision]),
    year_range: rowMeta[ROW_METADATA.year_range] == null ? null : String(rowMeta[ROW_METADATA.year_range]),
    is_lny: Boolean(rowMeta[ROW_METADATA.is_lny]),
    single_line: compact[COMPACT_ROW.single_line] || null,
    double_line: Array.isArray(compact[COMPACT_ROW.double_line]) ? compact[COMPACT_ROW.double_line] : null,
    amount_hkd: compact[COMPACT_ROW.amount_hkd] == null ? null : Number(compact[COMPACT_ROW.amount_hkd]),
    ...sources,
    source_format: rowMeta[ROW_METADATA.source_format] || null,
    source_type: rowMeta[ROW_METADATA.source_type] || null,
    source_sheet: rowMeta[ROW_METADATA.source_sheet] || null,
    ...(typeof resultState[RESULT_STATE.special_mark] === "boolean" ? {special_mark: resultState[RESULT_STATE.special_mark]} : {}),
    result_status: resultState[RESULT_STATE.result_status] || "unknown",
    result_text: resultState[RESULT_STATE.result_text] || null,
  };
}

async function readCompleteIndexAsset(env, request, path, options) {
  try {
    return await getStaticJson(env, request.url, `${COMPLETE_INDEX}/${path}`, options);
  } catch {
    return null;
  }
}

async function loadCompleteSearchIndexRows(env, request, query) {
  const meta = await readCompleteIndexAsset(env, request, "meta.json", { retain: true });
  if (meta?.schema_version !== SCHEMA_VERSION) return null;

  const single = query.length === 1;
  const tokens = single ? [query] : [...new Set(Array.from(
    { length: query.length - 1 },
    (_, idx) => query.slice(idx, idx + 2),
  ))];
  const counts = single ? meta.char_counts : meta.bigram_counts;
  const candidates = tokens.map(token => [token, counts?.[token] ?? 0]);
  if (candidates.some(([, count]) => !Number.isSafeInteger(count) || count < 0)) return null;
  if (!candidates.length || candidates.some(([, count]) => count === 0)) return [];

  candidates.sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
  const [token, count] = candidates[0];
  const directory = single ? CHAR_DIRECTORY : BIGRAM_DIRECTORY;
  // The asset layer already caches these shards. Keeping every decoded shard
  // in isolate memory would let diverse searches grow the process without a
  // bound, so only the small shared metadata table stays in the JS cache.
  const payload = await readCompleteIndexAsset(env, request, `${directory}/${encodeURIComponent(token)}.json`);
  if (!Array.isArray(payload?.rows) || payload.rows.length !== count) return null;
  return inflateIndexRows(payload.rows, meta);
}

function inflateIndexRows(rows, meta) {
  const decoded = [];
  for (const row of rows) {
    const value = inflateCompleteSearchIndexRow(row, meta);
    if (!value) return null;
    decoded.push(value);
  }
  return decoded;
}

export async function readIndexCandidates(env, request, dataset, query) {
  const rows = await loadCompleteSearchIndexRows(env, request, query);
  if (rows == null) return null;
  return rows.filter(await createDatasetRowFilter(env, request, dataset));
}

export async function scanIndexPage(env, request, dataset, page, pageSize, matches) {
  const meta = await readCompleteIndexAsset(env, request, "meta.json", { retain: true });
  const chunks = meta?.browse_chunks;
  if (meta?.schema_version !== SCHEMA_VERSION || !Array.isArray(chunks) || !chunks.length
      || chunks.length > MAX_BROWSE_SHARDS || new Set(chunks).size !== chunks.length
      || chunks.some(path => typeof path !== "string" || !BROWSE_PATH.test(path))) return null;
  const offset = (page - 1) * pageSize;
  let total = 0;
  const rows = [];
  let selectRow;
  for (const path of chunks) {
    const payload = await readCompleteIndexAsset(env, request, path);
    if (!Array.isArray(payload?.rows) || payload.rows.length > MAX_BROWSE_SHARD_ROWS) return null;
    const decoded = inflateIndexRows(payload.rows, meta);
    if (!decoded) return null;
    selectRow ??= await createDatasetRowFilter(env, request, dataset);
    for (const row of decoded) {
      if (!selectRow(row) || !matches(row)) continue;
      if (total >= offset && rows.length < pageSize) rows.push(row);
      total++;
    }
  }
  return { rows, total };
}

function beyondCachedRows(bucket, offset) {
  return offset >= bucket.cachedRows && bucket.total > bucket.cachedRows;
}

async function readPrefixBucket(env, request, query) {
  if (query.length === 1) {
    const decoded = await getStaticJson(env, request.url, "./data/all.prefix1.top200.json");
    const bucket = decoded?.[query];
    if (!bucket || !Array.isArray(bucket.rows)) return null;
    return { total: Number(bucket.total || bucket.rows.length), cachedRows: bucket.rows.length, rows: bucket.rows };
  }
  if (query.length === 2) {
    return rowsFromIndexPayload(
      await getStaticJson(env, request.url, `./data/all.prefix2/${encodeURIComponent(query)}.json`)
    );
  }
  return null;
}

export async function readLocalIndexPage(env, request, query, sort, page, pageSize) {
  if (sort !== "amount_desc") return null;
  const offset = (page - 1) * pageSize;
  const hot = await getStaticJson(env, request.url, `./data/hot_search/all_amount_desc/${encodeURIComponent(query)}.json`);
  if (Array.isArray(hot?.rows)) {
    const bucket = rowsFromIndexPayload(hot);
    if (!beyondCachedRows(bucket, offset)) {
      return { source: "hot", total: bucket.total, rows: bucket.rows.slice(offset, offset + pageSize) };
    }
  }

  const prefix = await readPrefixBucket(env, request, query);
  if (!prefix || beyondCachedRows(prefix, offset)) return null;
  const selectRow = await createDatasetRowFilter(env, request, "all");
  const ranked = sortSearchMatches(prefix.rows.filter(selectRow), sort, query);
  return { source: "prefix", total: Number(prefix.total || 0), rows: ranked.slice(offset, offset + pageSize) };
}
