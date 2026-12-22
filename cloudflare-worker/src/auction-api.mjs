import { trustedAuctionSource } from "../../assets/auction-source.mjs";
import { CHILD_DATASETS, canonicalIssue, issueLookupKey, validIssueId } from "../../assets/auction-datasets.mjs";
import { readIndexCandidates, readLocalIndexPage, scanIndexPage } from "./auction-index.mjs";
import { collectSearchMatches, plateNormForRow, sortSearchMatches } from "./auction-search.mjs";
import {
  buildPagedDateDescRows,
  buildPagedSortedRows,
  loadDatasetAllRows,
  loadDatasetAuctionMap,
  loadDatasetIndex,
  loadDatasetIssueManifest,
  loadDatasetIssueRows,
  loadManifestIssueRows,
  loadDatasetPreset,
  loadDatasetSlimRows,
  mapStaticRow,
  validDataset,
} from "./auction-data.mjs";
import { getStaticJson } from "./static-assets.mjs";
import { BOUNDED_RESULT_SORTS } from "./public-result-contract.mjs";
import { parseFilters, matchesFilters, filterKeys } from "../../assets/auction-filters.mjs";
import { comparableRows, selectTraditionalPatternComparableCohort } from "../../assets/auction-comparisons.mjs";
import { normalize, validQuery, hasSearchKeyCharacters, MAX_SEARCH_KEY_LENGTH } from "../../assets/search-key.mjs";
import {
  ApiError,
  badRequest,
  enforcePageSize,
  enforcePublicReadRateLimit,
  jsonResponse,
  notFound,
  requireGetLike,
} from "./http.mjs";

async function searchCompleteIndex(env, request, dataset, query, sort, mode, page, pageSize, filters = null) {
  if (!query && filters) {
    const result = await scanIndexPage(env, request, dataset, page, pageSize, row => matchesFilters(row, filters));
    return result && buildSearchPayload(dataset, "", null, null, "date_desc", page, pageSize, result.total, result.rows);
  }
  const datasetRows = await readIndexCandidates(env, request, dataset, query);
  if (datasetRows == null) return null;
  const candidates = filters ? datasetRows.filter(row => matchesFilters(row, filters)) : datasetRows;
  const matching = collectSearchMatches(candidates, query, mode);
  const matched = filters ? sortRowsForResults(matching, sort) : sortSearchMatches(matching, sort, query);
  return buildPagedSearchPayload(dataset, query, null, mode, sort, page, pageSize, matched);
}

function sortRowsForResults(rows, sort) {
  return rows.slice().sort((a, b) => {
    if (sort === "amount_desc" || sort === "amount_asc") {
      const av = a?.amount_hkd == null ? -1 : Number(a.amount_hkd);
      const bv = b?.amount_hkd == null ? -1 : Number(b.amount_hkd);
      if (av !== bv) return sort === "amount_desc" ? bv - av : av - bv;
    } else if (sort === "plate_asc") {
      const cmp = String(a?.single_line || "").localeCompare(String(b?.single_line || ""));
      if (cmp !== 0) return cmp;
    }
    const aDate = String(a?.auction_date || "");
    const bDate = String(b?.auction_date || "");
    if (aDate !== bDate) return sort === "amount_asc" ? aDate.localeCompare(bDate) : bDate.localeCompare(aDate);
    return String(a?.single_line || "").localeCompare(String(b?.single_line || ""));
  });
}

function slicePage(rows, page, pageSize) {
  const offset = (page - 1) * pageSize;
  return rows.slice(offset, offset + pageSize);
}

function isLocalDevelopmentRequest(request) {
  const hostname = new URL(request.url).hostname;
  return hostname === "localhost" || hostname === "127.0.0.1";
}

function publicSourceRow(row) {
  const result = { ...row };
  for (const key of ["pdf_url", "source_url", "archived_pdf_url", "pdf_url_en", "pdf_url_zh", "source_url_en", "source_url_zh"]) {
    if (Object.hasOwn(result, key)) result[key] = trustedAuctionSource(result[key]);
  }
  return result;
}

function buildSearchPayload(dataset, query, issue, mode, sort, page, pageSize, total, rows) {
  return {
    dataset,
    q: query,
    issue: issue || null,
    mode: mode || null,
    sort,
    page,
    page_size: pageSize,
    total,
    rows,
  };
}

function buildPagedSearchPayload(dataset, query, issue, mode, sort, page, pageSize, rows, total = rows.length) {
  return buildSearchPayload(dataset, query, issue, mode, sort, page, pageSize, total, slicePage(rows, page, pageSize));
}

async function loadAllVisibleTotal(env, request) {
  const index = await loadDatasetIndex(env, request.url);
  const allTotal = Number(index?.datasets?.all?.total_rows || 0);
  if (allTotal > 0) return allTotal;
  const overlap = await loadOverlapKeyLookup(env, request);
  let total = 0;
  for (const dataset of CHILD_DATASETS) {
    total += Number(index?.datasets?.[dataset]?.total_rows || 0);
  }
  return Math.max(0, total - Number((overlap?.coarse?.size || 0) + (overlap?.exact?.size || 0)));
}

function publicIssueMetadata(dataset, issue, auctionMeta) {
  const archivedPdf = trustedAuctionSource(issue.archived_pdf_url || auctionMeta?.archived_pdf_url);
  return {
    ...(dataset === "all"
      ? {
          auction_key: issue.auction_key == null ? null : String(issue.auction_key),
          dataset_key: issue.dataset_key == null ? null : String(issue.dataset_key),
        }
      : {}),
    auction_date: String(issue.auction_date || ""),
    auction_date_label: issue.auction_date_label == null
      ? (auctionMeta?.auction_date_label == null ? null : String(auctionMeta.auction_date_label))
      : String(issue.auction_date_label),
    date_precision: issue.date_precision == null
      ? (auctionMeta?.date_precision == null ? null : String(auctionMeta.date_precision))
      : String(issue.date_precision),
    year_range: issue.year_range == null
      ? (auctionMeta?.year_range == null ? null : String(auctionMeta.year_range))
      : String(issue.year_range),
    is_lny: issue.is_lny != null ? Boolean(issue.is_lny) : Boolean(auctionMeta?.is_lny),
    pdf_url: archivedPdf || trustedAuctionSource(issue.pdf_url || auctionMeta?.pdf_url),
    ...(archivedPdf ? { archived_pdf_url: archivedPdf } : {}),
    total_sale_proceeds_hkd: issue.total_sale_proceeds_hkd == null
      ? (auctionMeta?.total_sale_proceeds_hkd == null ? null : Number(auctionMeta.total_sale_proceeds_hkd))
      : Number(issue.total_sale_proceeds_hkd),
  };
}

async function loadStaticIssuesPayload(env, request, dataset) {
  const [manifest, auctionMap, preset, index] = await Promise.all([
    loadDatasetIssueManifest(env, request.url, dataset),
    loadDatasetAuctionMap(env, request.url, dataset),
    loadDatasetPreset(env, request.url, dataset),
    loadDatasetIndex(env, request.url),
  ]);
  const topAmount = Array.isArray(preset) && preset.length ? Number(preset[0]?.amount_hkd || 0) || null : null;
  const issues = Array.isArray(manifest?.issues) ? manifest.issues : [];
  return {
    dataset,
    generated_at: manifest?.generated_at || index?.generated_at || null,
    total_rows: Number(manifest?.total_rows || 0),
    issue_count: Number(manifest?.issue_count || 0),
    top_amount_hkd: topAmount,
    top_result_status: preset?.[0]?.result_status || "unknown",
    issues: issues.map((issue) => {
      const auctionMeta = auctionMap.get(issueLookupKey(dataset, issue)) || null;
      return {
        ...publicIssueMetadata(dataset, issue, auctionMeta),
        count: issue.count == null ? null : Number(issue.count),
        file: issue.file == null ? null : String(issue.file),
      };
    }),
  };
}

async function loadStaticIssuePayload(env, request, dataset, issueId) {
  const [manifest, auctionMap] = await Promise.all([
    loadDatasetIssueManifest(env, request.url, dataset),
    dataset === "all" ? null : loadDatasetAuctionMap(env, request.url, dataset),
  ]);
  const issues = Array.isArray(manifest?.issues) ? manifest.issues : [];
  const issue = issues.find((item) => issueLookupKey(dataset, item) === issueId) || null;
  if (!issue) return null;
  const rows = await loadManifestIssueRows(env, request.url, dataset, issue);
  const auctionMeta = dataset === "all"
    ? issue
    : (auctionMap.get(issueId) || auctionMap.get(String(issue.auction_date || "")) || issue);
  const mappedRows = rows.map((row) => mapStaticRow(row, dataset, auctionMeta));
  mappedRows.sort((a, b) => {
    const av = a.amount_hkd == null ? -1 : Number(a.amount_hkd);
    const bv = b.amount_hkd == null ? -1 : Number(b.amount_hkd);
    if (av !== bv) return bv - av;
    return String(a.single_line || "").localeCompare(String(b.single_line || ""));
  });
  return {
    dataset,
    issue: publicIssueMetadata(dataset, issue, auctionMeta),
    rows: mappedRows,
  };
}

async function loadStaticResults(env, request, dataset, sort, page, pageSize) {
  if (sort === "date_desc") {
    return buildPagedDateDescRows(env, request.url, dataset, page, pageSize);
  }

  const usePreset = sort === "amount_desc" && page <= 5;
  if (!usePreset) {
    try {
      return await buildPagedSortedRows(env, request.url, dataset, sort, page, pageSize);
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== "results_index_unavailable" || !isLocalDevelopmentRequest(request)) {
        throw error;
      }
    }
  }

  const manifest = await loadDatasetIssueManifest(env, request.url, dataset);
  const combined = dataset === "all";
  const loadRows = usePreset ? loadDatasetPreset : loadDatasetAllRows;
  const [rows, auctionMap] = await Promise.all([
    loadRows(env, request.url, dataset),
    combined ? null : loadDatasetAuctionMap(env, request.url, dataset),
  ]);
  // The aggregate preset already has the public row shape.
  const mapped = combined && usePreset
    ? rows.map(publicSourceRow)
    : rows.map(row => mapStaticRow(row, dataset, auctionMap?.get(String(row?.auction_date || "")) || null));
  const ordered = usePreset ? mapped : sortRowsForResults(mapped, sort);
  return {
    total: Number(manifest?.total_rows || (combined ? ordered.length : 0)),
    rows: slicePage(ordered, page, pageSize),
  };
}

async function searchStaticDataset(env, request, dataset, query, issue, sort, mode, page, pageSize) {
  if (!issue) {
    const indexedPayload = await searchCompleteIndex(env, request, dataset, query, sort, mode, page, pageSize);
    if (indexedPayload) return indexedPayload;
    if (!isLocalDevelopmentRequest(request)) throw new ApiError("search_index_unavailable", 503);
  }
  const auctionMap = await loadDatasetAuctionMap(env, request.url, dataset);
  const rows = issue
    ? await loadDatasetIssueRows(env, request.url, dataset, issue)
    : (mode === "exact_prefix"
        ? await loadDatasetSlimRows(env, request.url, dataset)
        : await loadDatasetAllRows(env, request.url, dataset));
  const matched = sortSearchMatches(
    collectSearchMatches(
      rows,
      query,
      mode,
      (row) => mapStaticRow(row, dataset, auctionMap.get(String(row?.auction_date || "")) || null),
    ),
    sort,
    query,
  );
  return buildPagedSearchPayload(dataset, query, issue, mode, sort, page, pageSize, matched);
}

async function searchStaticAll(env, request, query, issue, sort, mode, page, pageSize) {
  if (issue) {
    const issuePayload = await loadStaticIssuePayload(env, request, "all", issue);
    if (!issuePayload) return buildPagedSearchPayload("all", query, issue, mode, sort, page, pageSize, [], 0);
    const matched = sortSearchMatches(collectSearchMatches(issuePayload.rows, query, mode), sort, query);
    return buildPagedSearchPayload("all", query, issue, mode, sort, page, pageSize, matched);
  }
  const indexedPayload = await searchCompleteIndex(env, request, "all", query, sort, mode, page, pageSize);
  if (indexedPayload) return indexedPayload;
  if (!isLocalDevelopmentRequest(request)) throw new ApiError("search_index_unavailable", 503);
  const cached = await readLocalIndexPage(env, request, query, sort, page, pageSize);
  if (cached) {
    const payload = buildSearchPayload("all", query, null, mode, sort, page, pageSize, cached.total, cached.rows.map(publicSourceRow));
    // The original hot-cache payload predates the mode field.
    if (cached.source === "hot") delete payload.mode;
    return payload;
  }
  const rows = await loadDatasetAllRows(env, request.url, "all");
  const matched = sortSearchMatches(
    collectSearchMatches(rows, query, mode, (row) => mapStaticRow(row, "all", null)),
    sort,
    query,
  );
  return buildPagedSearchPayload("all", query, null, mode, sort, page, pageSize, matched);
}

export async function handleIssues(request, env) {
  const methodErr = requireGetLike(request);
  if (methodErr) return methodErr;
  const url = new URL(request.url);
  const dataset = String(url.searchParams.get("dataset") || "");
  if (!validDataset(dataset, true)) return badRequest("invalid dataset");
  enforcePublicReadRateLimit(request, `issues:${dataset}`, 180, 2400);
  return jsonResponse(await loadStaticIssuesPayload(env, request, dataset));
}

export async function handleIssue(request, env) {
  const methodErr = requireGetLike(request);
  if (methodErr) return methodErr;
  const url = new URL(request.url);
  const dataset = String(url.searchParams.get("dataset") || "");
  const issueId = String(url.searchParams.get("auction_date") || "");
  if (!validDataset(dataset, true)) return badRequest("invalid dataset");
  if (!validIssueId(dataset, issueId)) return badRequest("invalid auction_date");
  enforcePublicReadRateLimit(request, `issue:${dataset}`, 240, 3200);
  const payload = await loadStaticIssuePayload(env, request, ...canonicalIssue(dataset, issueId));
  if (!payload) return notFound("issue not found");
  return jsonResponse(payload);
}

export async function handleResults(request, env) {
  const methodErr = requireGetLike(request);
  if (methodErr) return methodErr;
  const url = new URL(request.url);
  const dataset = String(url.searchParams.get("dataset") || "");
  const sort = String(url.searchParams.get("sort") || "date_desc");
  const page = Number(url.searchParams.get("page") || 1);
  const pageSize = Number(url.searchParams.get("page_size") || 200);
  if (!validDataset(dataset, true)) return badRequest("invalid dataset");
  if (sort !== "date_desc" && !BOUNDED_RESULT_SORTS.includes(sort)) return badRequest("invalid sort");
  if (!Number.isInteger(page) || page < 1) return badRequest("invalid paging");
  enforcePageSize("results", pageSize, 200);
  enforcePublicReadRateLimit(request, `results:${dataset}`, dataset === "all" ? 90 : 180, dataset === "all" ? 900 : 1800);

  const payload = await loadStaticResults(env, request, dataset, sort, page, pageSize);
  return jsonResponse({
    dataset,
    sort,
    page,
    page_size: pageSize,
    total: Number(payload.total || 0),
    rows: payload.rows || [],
  });
}

async function addDetailPaths(payload, request, env) {
  const manifest = await getStaticJson(env, request.url, "./data/popular_plates_manifest.json", { retain: true });
  const paths = new Map((Array.isArray(manifest) ? manifest : [])
    .filter(item => /^[A-Z0-9]+$/.test(item.plate_norm || "") && item.href === `/plates/${item.plate_norm}.html`)
    .map(item => [item.plate_norm, item.href]));
  return { ...payload, rows: (payload.rows || []).map(row => ({...row,
    detail_path: paths.get(plateNormForRow(row)) || `/plate.html?q=${encodeURIComponent(plateNormForRow(row))}` })) };
}

export async function handleSearch(request, env) {
  const methodErr = requireGetLike(request);
  if (methodErr) return methodErr;
  const url = new URL(request.url);
  const dataset = String(url.searchParams.get("dataset") || "");
  const rawQuery = String(url.searchParams.get("q") || "");
  const issue = String(url.searchParams.get("issue") || "");
  const sort = String(url.searchParams.get("sort") || "amount_desc");
  const mode = String(url.searchParams.get("mode") || "");
  const page = Number(url.searchParams.get("page") || 1);
  const pageSize = Number(url.searchParams.get("page_size") || 200);
  if (!validDataset(dataset, true)) return badRequest("invalid dataset");
  const query = normalize(rawQuery);
  if (query && !hasSearchKeyCharacters(query)) return badRequest("invalid query characters");
  if (query.length > MAX_SEARCH_KEY_LENGTH) return badRequest("q too long");
  if (!Number.isInteger(page) || page < 1) return badRequest("invalid paging");
  enforcePageSize("search", pageSize, 200);
  if (issue && !validIssueId(dataset, issue)) return badRequest("invalid issue");
  if (!["amount_desc", "amount_asc", "date_desc", "plate_asc"].includes(sort)) return badRequest("invalid sort");
  if (!["", "exact_prefix", "exact"].includes(mode)) return badRequest("invalid mode");

  let filters = null;
  if (filterKeys.some(key => url.searchParams.has(key))) {
    try { filters = parseFilters(url.searchParams); } catch (error) { return badRequest(error.message); }
    if (issue) return badRequest("discovery filters do not support issue");
  }
  if (!query && (!filters || !Object.values(filters).some(value => value !== null && value !== ""))) return badRequest("q is required");
  if (!query && (mode || sort !== "date_desc")) return badRequest("budget browsing requires date_desc and no match mode");
  let minuteLimit = dataset === "all" ? 180 : 300;
  let hourLimit = dataset === "all" ? 1800 : 3600;
  if (!query) { minuteLimit = 30; hourLimit = 300; }
  if (query.length <= 2) {
    minuteLimit = Math.min(minuteLimit, dataset === "all" ? 120 : 220);
    hourLimit = Math.min(hourLimit, dataset === "all" ? 1200 : 2600);
  }
  if (issue) {
    minuteLimit += 60;
    hourLimit += 600;
  }
  enforcePublicReadRateLimit(request, `search:${dataset}`, minuteLimit, hourLimit);

  if (filters) {
    const payload = await searchCompleteIndex(env, request, dataset, query, sort, mode, page, pageSize, filters);
    if (!payload) throw new ApiError("search_index_unavailable", 503);
    return jsonResponse(await addDetailPaths({ ...payload, filters }, request, env));
  }
  const [issueDataset, issueId] = canonicalIssue(dataset, issue);
  const payload = issueDataset === "all"
    ? await searchStaticAll(env, request, query, issueId, sort, mode, page, pageSize)
    : await searchStaticDataset(env, request, issueDataset, query, issueId, sort, mode, page, pageSize);
  return jsonResponse(await addDetailPaths(payload, request, env));
}

export async function handleComparables(request, env) {
  const methodErr = requireGetLike(request);
  if (methodErr) return methodErr;
  const params = new URL(request.url).searchParams;
  const query = normalize(params.get("q"));
  if (!validQuery(query)) return badRequest("invalid query");
  const page = Number(params.get("page") || 1);
  const pageSize = Number(params.get("page_size") || 8);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) return badRequest("invalid paging");
  enforcePublicReadRateLimit(request, "comparables", 60, 600);
  const exact = await searchCompleteIndex(env, request, "all", query, "date_desc", "exact", 1, 200);
  if (!exact) throw new ApiError("search_index_unavailable", 503);
  const target = exact.rows.find(row => row.result_status === "sold" && row.amount_hkd != null && Number(row.amount_hkd) > 0);
  const traditionalPattern = /^([A-Z]{2})(\d{1,4})$/.exec(query);
  const useTraditionalPatternCohort = traditionalPattern
    && !["HK", "XX"].includes(traditionalPattern[1])
    && !exact.rows.some(row => row.dataset_key === "pvrm");
  if (!target && !useTraditionalPatternCohort) return jsonResponse({ query, rows: [], reason: "no_confirmed_sale_history", total_history: exact.total });
  const digits = query.match(/\d+$/)?.[0] || "";
  const token = digits.length >= 2 ? digits.slice(-2) : query[0];
  const candidates = await readIndexCandidates(env, request, "all", useTraditionalPatternCohort ? digits : token);
  if (!candidates) throw new ApiError("search_index_unavailable", 503);
  if (useTraditionalPatternCohort) {
    const cohort = selectTraditionalPatternComparableCohort(query, candidates);
    const snapshot = await addDetailPaths(cohort, request, env);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(snapshot)));
    const revision = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    return jsonResponse({
      query, target: target || null, total_history: exact.total, page, page_size: pageSize,
      method: "Other two-letter traditional-pattern marks with the same complete number and prefix tier; latest confirmed priced event per plate. Structural comparison, not an official classification or current valuation.",
      cohort: "traditional_pattern_same_number_prefix_tier", ...snapshot, cohort_revision: revision,
      rows: snapshot.rows.slice((page - 1) * pageSize, page * pageSize),
    });
  }
  return jsonResponse(await addDetailPaths({ query, target, match_text: token, total_history: exact.total, page, page_size: pageSize,
    method: "Latest dated confirmed auction sale per other plate, same source dataset and letter/digit shape, sharing the displayed fragment. Structural examples, not a valuation or legal classification.",
    rows: page === 1 ? comparableRows(target, candidates, token, pageSize) : [] }, request, env));
}
