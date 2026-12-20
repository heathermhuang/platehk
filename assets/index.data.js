window.createPlateIndexDataFlow = function createPlateIndexDataFlow({
  normalizePlate,
  validSearchKey,
  t,
  isLnyMeta,
  render,
  renderPagination,
  updateIssueView,
  refreshIssuePanel,
  rememberSearchQuery,
  onResultsInvalidated = () => {},
  datasetKeys,
  qEl,
  issueEl,
  sortEl,
  matchModeEl,
  statusEl,
  pageSize,
}) {
  const { composeAuctionKey, issueLookupKey, issueShardPath, validIssueId } = window.PlateAuctionDatasets;
  const { withRequestDeadline } = window.PlateRequestDeadline;
  const { lastResultPage, loadResultPage, readResultRows } = window.PlateAuctionResultPage;
  const { EVENT_FEED_TIMEOUT_MS, readAuctionEventFeed } = window.PlateAuctionEventFeed;
  let activeDataset = createDatasetSession("all");
  let activeFilterRequest = null;
  let eventFeed = null;
  let currentPage = 1;
  let pagination = Object.freeze({ page: 1, totalPages: null, canGoPrevious: false, canGoNext: false });
  let issueResult = null;

  function createDatasetSession(key) {
    return {
      key,
      controller: new AbortController(),
      manifest: { generated_at: null, total_rows: 0, issue_count: 0, issues: [], top_amount_hkd: null },
      manifestReady: false,
      lastUpdatedDate: null,
      issueKeys: [],
      issueMeta: new Map(),
      auctionMeta: new Map(),
      issues: new Map(),
    };
  }

  function indexIssues(session) {
    for (const row of session.manifest.issues) {
      const key = issueLookupKey(session.key, row);
      if (!key) continue;
      session.issueKeys.push(key);
      // Preserve the first manifest row for issue navigation and display fallbacks.
      if (!session.issueMeta.has(key)) session.issueMeta.set(key, row);

      const previous = session.auctionMeta.get(key);
      session.auctionMeta.set(key, {
        ...previous,
        ...row,
        is_lny: isLnyMeta(previous) || isLnyMeta(row),
      });
    }
  }
  function parseDatasetGeneratedAt(value) {
    if (typeof value !== "string" || !value.trim()) return null;
    const raw = value.trim();
    const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (dateOnly) {
      const year = Number(dateOnly[1]);
      const month = Number(dateOnly[2]);
      const day = Number(dateOnly[3]);
      const parsed = new Date(year, month - 1, day);
      return parsed.getFullYear() === year
        && parsed.getMonth() === month - 1
        && parsed.getDate() === day
        ? parsed
        : null;
    }
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  function cancelActiveFilterRequest() {
    activeFilterRequest?.abort();
    activeFilterRequest = null;
    onResultsInvalidated();
    publishPagination(pagination.page, pagination.totalPages, false);
    if (issueResult !== null) {
      issueResult = null;
      refreshIssuePanel();
    }
  }

  function resetResultsPage() {
    currentPage = 1;
  }

  function publishPagination(page, totalPages, enabled) {
    pagination = Object.freeze({
      page,
      totalPages,
      canGoPrevious: enabled && page > 1,
      canGoNext: enabled && page < totalPages,
    });
    renderPagination(pagination);
  }

  function renderResultPage({ rows, total, totalPages, selectedIssue = "", q = "" }) {
    issueResult = selectedIssue ? Object.freeze({
      dataset: activeDataset.key, issue: selectedIssue, q, total, totalPages, page: currentPage,
    }) : null;
    publishPagination(currentPage, totalPages, true);
    updateIssueView(selectedIssue);
    const mode = selectedIssue
      ? t("modeIssue")(total.toLocaleString(), currentPage, totalPages)
      : t("modeAll")(currentPage, totalPages);
    render(rows, total, mode);
  }

  function changeResultsPage(step) {
    const canNavigate = step < 0 ? pagination.canGoPrevious : pagination.canGoNext;
    if (!canNavigate) return;
    currentPage = pagination.page + step;
    return applyFilters({ resetPage: false });
  }

  function isExactPlateMatch(row, q) {
    if (!q) return false;
    const s = normalizePlate(row.single_line);
    const d = normalizePlate(row.double_line);
    return s === q || d === q;
  }

  function isFileMode() {
    try {
      return typeof location !== "undefined" && location.protocol === "file:";
    } catch {
      return false;
    }
  }

  function isOfflineNow() {
    try {
      return typeof navigator !== "undefined" && navigator.onLine === false;
    } catch {
      return false;
    }
  }

  async function readAssetJson(url, options) {
    const response = await fetch(url, options);
    if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
    const text = await response.text();
    try {
      return JSON.parse(text);
    } catch {
      const snippet = text.slice(0, 32).replace(/\s+/g, " ");
      throw new Error(`Invalid JSON from ${url}: ${snippet}`);
    }
  }

  async function loadEventFeed() {
    if (isFileMode()) {
      eventFeed = { events: [] };
      return;
    }
    try {
      eventFeed = await withRequestDeadline(null, EVENT_FEED_TIMEOUT_MS, signal =>
        readAuctionEventFeed("./data/events.json", { signal }),
      );
    } catch {
      eventFeed = { events: [] };
    }
  }

  async function loadStaticIssueRows(dataset, base, offline, readManifest, key, signal) {
    if (!key) return [];
    const canonical = validIssueId(dataset, key);
    const matchesIssue = row => canonical
      ? issueLookupKey(dataset, row) === key
      : String(row?.auction_key || "") === key || String(row?.auction_date || "") === key;
    if (offline?.presetAmountDesc) return offline.presetAmountDesc.filter(matchesIssue);

    const manifest = await readManifest();
    const issue = (manifest.issues || []).find(matchesIssue);
    const file = issue && String(issue.file || (canonical ? issueShardPath(dataset, key) : ""));
    if (!file) return [];
    const rows = await readAssetJson(`${base}/${file}`, { cache: "force-cache", signal });
    return Array.isArray(rows) ? rows : [];
  }

  async function staticApiJson(endpoint, params, signal) {
    const dataset = params.get("dataset") || "all";
    const base = `./api/v1/${dataset}`;
    const offlineRoot = typeof window !== "undefined" ? window.PLATE_INDEX_OFFLINE_DATA : null;
    const offline = isFileMode()
      ? offlineRoot?.datasets?.[dataset]
      : null;
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const session = activeDataset.key === dataset ? activeDataset : null;
    const readManifest = () => session?.manifestReady ? session.manifest
      : offline?.manifest || readAssetJson(`${base}/issues.manifest.json`, { cache: "force-cache", signal });
    const readIssueRows = key => loadStaticIssueRows(dataset, base, offline, readManifest, key, signal);

    if (endpoint === "issues") {
      return readManifest();
    }

    if (endpoint === "issue") {
      return { rows: await readIssueRows(params.get("auction_date")) };
    }

    if (endpoint === "results") {
      const sortMode = params.get("sort") || "amount_desc";
      const page = Math.max(1, Number(params.get("page") || 1));
      const requestedPageSize = Math.max(1, Number(params.get("page_size") || pageSize));
      const manifestPayload = await readManifest();
      let rows = [];
      if (offline?.presetAmountDesc) {
        rows = sortRows(offline.presetAmountDesc, sortMode);
      } else if (sortMode === "amount_desc") {
        rows = await readAssetJson(`${base}/preset.amount_desc.top1000.json`, { cache: "force-cache", signal });
      } else if (dataset !== "all") {
        rows = await readAssetJson(`${base}/results.slim.json`, { cache: "force-cache", signal });
        rows = sortRows(Array.isArray(rows) ? rows : [], sortMode);
      }
      const total = Number(manifestPayload.total_rows || rows.length || 0);
      const start = (page - 1) * requestedPageSize;
      return {
        page,
        page_size: requestedPageSize,
        total,
        rows: (Array.isArray(rows) ? rows : []).slice(start, start + requestedPageSize),
      };
    }

    if (endpoint === "search") {
      const q = normalizePlate(params.get("q") || "");
      const sortMode = params.get("sort") || "amount_desc";
      const page = Math.max(1, Number(params.get("page") || 1));
      const requestedPageSize = Math.max(1, Number(params.get("page_size") || pageSize));
      const issue = params.get("issue");
      const exact = params.get("mode") === "exact";
      const sourceRows = issue
        ? await readIssueRows(issue)
        : offline?.presetAmountDesc
          || await readAssetJson(`${base}/preset.amount_desc.top1000.json`, { cache: "force-cache", signal });
      const rows = sortRows((Array.isArray(sourceRows) ? sourceRows : []).filter((row) => {
        if (!q) return true;
        if (exact) return isExactPlateMatch(row, q);
        return normalizePlate(row.single_line).includes(q) || normalizePlate(row.double_line).includes(q);
      }), sortMode, q);
      const start = (page - 1) * requestedPageSize;
      return {
        page,
        page_size: requestedPageSize,
        total: rows.length,
        rows: rows.slice(start, start + requestedPageSize),
      };
    }

    throw new Error(`Unsupported static API endpoint: ${endpoint}`);
  }

  function fetchApiJson(endpoint, params, signal) {
    const timeoutMs = endpoint === "issue" ? 12000 : 15000;
    return withRequestDeadline(signal, timeoutMs, async requestSignal => {
      if (isFileMode()) return staticApiJson(endpoint, params, requestSignal);
      const response = await fetch(`./api/${endpoint}?${params.toString()}`, {
        cache: "no-store",
        signal: requestSignal,
      });
      return readApiResponse(response);
    });
  }

  async function readApiResponse(resp) {
    if (!resp.ok) {
      const retryAfter = Number(resp.headers.get("Retry-After") || 0) || 0;
      const contentType = String(resp.headers.get("Content-Type") || "").toLowerCase();
      let errorCode = "";
      let message = "";
      if (contentType.includes("application/json")) {
        const payload = await resp.json().catch(() => null);
        if (payload && typeof payload === "object") {
          errorCode = String(payload.error || "");
          message = String(payload.message || payload.error || "");
        }
      } else {
        message = await resp.text();
      }
      const err = new Error(message || `HTTP ${resp.status}`);
      err.status = resp.status;
      err.code = errorCode;
      err.retryAfter = retryAfter;
      throw err;
    }
    return await resp.json();
  }

  function readableApiError(err) {
    if ((err?.status === 429 || err?.code === "rate_limited")) {
      return t("apiRateLimited")(Number(err?.retryAfter || 0) || 0);
    }
    if (err?.code === "invalid_paging") {
      return t("apiInvalidPaging");
    }
    return err?.message || String(err);
  }

  async function apiSearch({ dataset, q, issue, matchMode, sortMode, page, pageSize, signal }) {
    const params = new URLSearchParams();
    params.set("dataset", dataset);
    params.set("q", q);
    if (matchMode === "exact") params.set("mode", "exact");
    if (issue) params.set("issue", issue);
    params.set("sort", sortMode);
    params.set("page", String(page));
    params.set("page_size", String(pageSize));
    return await fetchApiJson("search", params, signal);
  }

  async function apiResults({ dataset, sortMode, page, pageSize, signal }) {
    const params = new URLSearchParams();
    params.set("dataset", dataset);
    params.set("sort", sortMode);
    params.set("page", String(page));
    params.set("page_size", String(pageSize));
    return await fetchApiJson("results", params, signal);
  }

  function sortRows(rows, sortMode, q = "") {
    return rows.slice().sort((a, b) => {
      const aPlate = String(a?.single_line ?? "");
      const bPlate = String(b?.single_line ?? "");
      if (q) {
        const aExact = isExactPlateMatch(a, q);
        const bExact = isExactPlateMatch(b, q);
        if (aExact !== bExact) return aExact ? -1 : 1;
      }
      if (sortMode === "amount_desc" || sortMode === "amount_asc") {
        const av0 = a?.amount_hkd == null ? -1 : Number(a.amount_hkd);
        const bv0 = b?.amount_hkd == null ? -1 : Number(b.amount_hkd);
        const av = Number.isFinite(av0) ? av0 : -1;
        const bv = Number.isFinite(bv0) ? bv0 : -1;
        if (av !== bv) return sortMode === "amount_desc" ? bv - av : av - bv;
      }
      if (sortMode === "plate_asc") {
        return aPlate.localeCompare(bPlate);
      }
      const aDate = String(a?.auction_date ?? "");
      const bDate = String(b?.auction_date ?? "");
      if (aDate !== bDate) {
        return aDate < bDate ? 1 : -1;
      }
      return aPlate.localeCompare(bPlate);
    });
  }

  async function apiIssues(dataset, signal) {
    const params = new URLSearchParams();
    params.set("dataset", dataset);
    return await fetchApiJson("issues", params, signal);
  }

  async function apiIssue(dataset, auctionDate, signal) {
    const params = new URLSearchParams();
    params.set("dataset", dataset);
    params.set("auction_date", auctionDate);
    return await fetchApiJson("issue", params, signal);
  }

  async function loadIssue(issueKey, { retryFailed = false } = {}) {
    if (!issueKey) return [];
    const session = activeDataset;
    let issue = session.issues.get(issueKey);
    if (!issue || (retryFailed && issue.failed)) {
      issue = { rows: undefined, failed: false };
      issue.pending = fetchIssueRows(session, issueKey).then((rows) => {
        issue.rows = rows;
        return rows;
      }, error => {
        issue.failed = true;
        throw error;
      });
      session.issues.set(issueKey, issue);
    }
    try {
      const rows = await issue.pending;
      return session === activeDataset ? rows : [];
    } catch (error) {
      if (session !== activeDataset) return [];
      throw error;
    }
  }

  async function fetchIssueRows(session, issueKey) {
    const { key, controller } = session;
    const rows = readResultRows(await apiIssue(key, issueKey, controller.signal));
    return rows.map((row) => {
      const datasetKey = row.dataset_key || key;
      return {
        ...row,
        dataset_key: datasetKey,
        auction_key: row.auction_key || (
          key === "all" ? composeAuctionKey(datasetKey, row.auction_date) : row.auction_date
        ),
      };
    });
  }

  async function applyFilters({ resetPage = true, retryFailedIssue = false } = {}) {
    const session = activeDataset;
    const { key: dataset } = session;
    const startedAt = performance.now();
    const q = normalizePlate(qEl.value);
    const selectedIssue = issueEl.value || "";
    const sortMode = sortEl.value;
    const matchMode = matchModeEl.value === "exact" ? "exact" : "contains";
    cancelActiveFilterRequest();
    if (resetPage) resetResultsPage();
    const page = currentPage;

    if (q && !validSearchKey(q)) {
      updateIssueView(selectedIssue);
      window.PlateAnalytics?.market?.('lookup_invalid');
      render([], 0, "", { state: "invalid", message: t("invalidQuery") });
      return;
    }
    const request = new AbortController();
    activeFilterRequest = request;
    const { signal } = request;
    try {
      statusEl.textContent = t("loading");

      if (q || !selectedIssue) {
        const read = q
          ? page => apiSearch({ dataset, q, issue: selectedIssue, matchMode, sortMode, page, pageSize, signal })
          : page => apiResults({ dataset, sortMode, page, pageSize, signal });
        const result = await loadResultPage(read, {
          page, pageSize, signal, fallbackTotal: q ? 0 : session.manifest.total_rows,
        });
        if (signal.aborted) return;
        const { rows, total, totalPages } = result;
        currentPage = result.page;
        renderResultPage({
          rows: q ? sortRows(rows, sortMode, q) : rows,
          total,
          totalPages,
          selectedIssue,
          q,
        });
        if (!q) return;
        statusEl.textContent = t("statusFmt")(
          Number(session.manifest.total_rows || 0).toLocaleString(),
          total.toLocaleString(),
          ""
        );
        const exactMatch = rows.some(row => isExactPlateMatch(row, q));
        window.PlateAnalytics?.track("search_complete", {plate: q, result_count: total, duration_ms: performance.now()-startedAt,
          exact_match: exactMatch, dataset, page_number: currentPage});
        window.PlateAnalytics?.lookup?.({plate:q, result_count:total, duration_ms:performance.now()-startedAt,
          exact_match:exactMatch, dataset,
          issue:selectedIssue, action:'main_lookup', page_number:currentPage,
          match_mode: matchMode});
        rememberSearchQuery(q);
        return;
      }

      const rows = await loadIssue(selectedIssue, { retryFailed: retryFailedIssue });
      if (signal.aborted) return;
      const out = sortRows(rows, sortMode);
      const totalCount = out.length;
      const totalPages = lastResultPage(totalCount, pageSize);
      currentPage = Math.min(page, totalPages);
      const start = (currentPage - 1) * pageSize;
      const pageRows = out.slice(start, start + pageSize);
      renderResultPage({ rows: pageRows, total: totalCount, totalPages, selectedIssue });
    } catch (err) {
      if (signal.aborted || err?.name === "AbortError") return;
      // A Service Worker can fulfill a hosted request while the browser is offline.
      const offline = !isFileMode() && isOfflineNow();
      const message = t(offline ? "searchOffline" : "searchFailed");
      const errorKind = offline ? "api_unavailable" : "request_failed";
      statusEl.textContent = message;
      publishPagination(1, 1, false);
      updateIssueView(selectedIssue || "");
      window.PlateAnalytics?.track("search_error", {dataset, error_kind: errorKind});
      window.PlateAnalytics?.lookupError?.({plate:q, dataset, issue:selectedIssue, action:'main_lookup', page_number:page, error_kind:errorKind});
      render([], 0, "", { state: "error", message });
    } finally {
      if (activeFilterRequest === request) activeFilterRequest = null;
    }
  }

  async function loadDataset(datasetKey) {
    const previous = activeDataset;
    const key = datasetKeys.includes(datasetKey) ? datasetKey : "all";
    const session = createDatasetSession(key);
    activeDataset = session;
    previous.controller.abort();
    cancelActiveFilterRequest();

    resetResultsPage();
    issueEl.value = "";
    updateIssueView("");

    try {
      const payload = await apiIssues(key, session.controller.signal);
      if (session !== activeDataset) return false;
      const lastUpdatedDate = parseDatasetGeneratedAt(payload.generated_at);
      session.lastUpdatedDate = lastUpdatedDate;
      session.manifest = {
        generated_at: lastUpdatedDate ? payload.generated_at.trim() : null,
        total_rows: Number(payload.total_rows || 0),
        issue_count: Number(payload.issue_count || 0),
        issues: Array.isArray(payload.issues) ? payload.issues : [],
        top_amount_hkd: payload.top_amount_hkd == null ? null : Number(payload.top_amount_hkd),
        top_result_status: payload.top_result_status || "unknown",
      };
      indexIssues(session);
      session.manifestReady = true;
      return true;
    } catch (error) {
      if (session !== activeDataset) return false;
      throw error;
    }
  }

  return {
    cancelActiveFilterRequest,
    resetResultsPage,
    getCurrentPage: () => currentPage,
    getPagination: () => pagination,
    getIssueResult: () => issueResult,
    previousPage: () => changeResultsPage(-1),
    nextPage: () => changeResultsPage(1),
    loadIssue,
    applyFilters,
    loadDataset,
    loadEventFeed,
    getEventFeed: () => eventFeed,
    getCurrentDataset: () => activeDataset.key,
    getManifest: () => activeDataset.manifest,
    getLastUpdatedDate: () => activeDataset.lastUpdatedDate,
    getAuctionMeta: (key) => activeDataset.auctionMeta.get(key),
    getIssueDatesDesc: () => activeDataset.issueKeys,
    getIssueRows: (key) => activeDataset.issues.get(key)?.rows,
    getIssueMeta: (key) => activeDataset.issueMeta.get(key) ?? null,
  };
};
