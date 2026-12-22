import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const scripts = new URL("../assets/", import.meta.url);
const loadScript = (name, context) => vm.runInContext(
  readFileSync(new URL(name, scripts), "utf8"),
  context,
  { filename: name },
);

function fixture({ protocol = "https:", offline } = {}) {
  const requests = [];
  const renders = [];
  const pagination = [];
  const network = { onLine: true };
  const renderStates = [];
  const timers = new Map();
  let timerId = 0;
  const controls = {
    issueEl: { value: "" },
    qEl: { value: "" },
    sortEl: { value: "amount_desc" },
    matchModeEl: { value: "contains" },
    statusEl: {},
  };
  const context = vm.createContext({
    window: { PLATE_INDEX_OFFLINE_DATA: offline },
    AbortController,
    DOMException,
    URLSearchParams,
    setTimeout(callback, delay) {
      timers.set(++timerId, { callback, delay });
      return timerId;
    },
    clearTimeout(id) { timers.delete(id); },
    performance,
    navigator: network,
    location: { protocol },
    localStorage: { setItem() { throw new Error('storage is unavailable'); } },
    fetch(url, { signal }) {
      const { promise, resolve, reject } = Promise.withResolvers();
      // The response can arrive after cancellation and must still be discarded.
      requests.push({ url: new URL(url, "https://plate.test/"), signal, resolve, reject });
      return promise;
    },
  });
  loadScript("auction-datasets.js", context);
  loadScript("request-deadline.js", context);
  loadScript("auction-event-feed.js", context);
  loadScript("auction-result-page.js", context);
  loadScript("index.data.js", context);
  const flow = context.window.createPlateIndexDataFlow({
    normalizePlate: (value) => value,
    validSearchKey: () => true,
    t: (key) => ["modeAll", "modeIssue", "statusFmt"].includes(key) ? () => key : key,
    isLnyMeta: (row) => Boolean(row?.is_lny),
    render(rows, _total, _mode, options) {
      renders.push(rows);
      renderStates.push(options?.state);
    },
    renderPagination(state) { pagination.push(state); },
    updateIssueView() {},
    refreshIssuePanel() {},
    rememberSearchQuery() {},
    ...controls,
    datasetKeys: ["all", "pvrm", "tvrm_physical"],
    pageSize: 25,
  });

  async function takeRequest() {
    // Let the pending response body and request microtasks settle together.
    if (!requests.length) await new Promise(resolve => setImmediate(resolve));
    const request = requests.shift();
    assert.ok(request, "expected a data request");
    return { ...request, respond: (body) => request.resolve(Response.json(body)) };
  }

  async function take(endpoint, dataset) {
    const request = await takeRequest();
    assert.equal(request.url.pathname, `/api/${endpoint}`);
    assert.equal(request.url.searchParams.get("dataset"), dataset);
    return request;
  }

  function expire(delay) {
    const scheduled = [...timers.values()].filter(timer => timer.delay === delay);
    assert.equal(scheduled.length, 1, "expected a single matching deadline");
    scheduled[0].callback();
  }

  return { flow, controls, renders, renderStates, take, takeRequest, expire, timers, network, requests, pagination };
}

test("a late manifest cannot replace the selected dataset manifest", async () => {
  const { flow, take } = fixture();
  const oldLoad = flow.loadDataset("pvrm");
  const old = await take("issues", "pvrm");
  const newLoad = flow.loadDataset("tvrm_physical");
  (await take("issues", "tvrm_physical")).respond({ total_rows: 42 });
  assert.equal(await newLoad, true);
  assert.equal(old.signal.aborted, true);
  old.respond({ total_rows: 7 });
  assert.equal(await oldLoad, false);
  assert.equal(flow.getCurrentDataset(), "tvrm_physical");
  assert.equal(flow.getManifest().total_rows, 42);
});

test("a shared issue date is cached only for its own dataset selection", async () => {
  const { flow, take } = fixture();
  const date = "2025-02-16";
  const oldLoad = flow.loadDataset("pvrm");
  (await take("issues", "pvrm")).respond({});
  await oldLoad;
  const oldRows = flow.loadIssue(date);
  const old = await take("issue", "pvrm");
  const newLoad = flow.loadDataset("tvrm_physical");
  (await take("issues", "tvrm_physical")).respond({});
  await newLoad;
  const latestRows = flow.loadIssue(date);
  const sharedRows = flow.loadIssue(date);
  (await take("issue", "tvrm_physical")).respond({ rows: [{ single_line: "88", auction_date: date }] });
  assert.equal((await latestRows)[0].dataset_key, "tvrm_physical");
  assert.strictEqual(await sharedRows, await latestRows);
  old.respond({ rows: [{ single_line: "HELLO", auction_date: date }] });
  assert.equal(old.signal.aborted, true);
  assert.equal((await oldRows).length, 0);
  assert.equal(flow.getIssueRows(date)[0].single_line, "88");
});

test("cancelling a search suppresses its result during input debounce", async () => {
  const { flow, controls, renders, take, timers } = fixture();
  controls.qEl.value = "88";
  const oldSearch = flow.applyFilters();
  const old = await take("search", "all");
  controls.qEl.value = "99";
  flow.cancelActiveFilterRequest();
  assert.equal(old.signal.aborted, true);
  const settled = await Promise.race([
    oldSearch.then(() => true),
    new Promise(resolve => setImmediate(() => resolve(false))),
  ]);
  assert.equal(settled, true);
  assert.equal(timers.size, 0);
  old.respond({ total: 1, rows: [{ single_line: "88" }] });
  await oldSearch;
  assert.equal(renders.length, 0);

  const search = flow.applyFilters();
  const latest = await take("search", "all");
  assert.equal(latest.url.searchParams.get("q"), "99");
  latest.respond({ total: 1, rows: [{ single_line: "99" }] });
  await search;
  assert.equal(renders[0][0].single_line, "99");
});

test("a server error containing the word abort remains visible", async () => {
  const { flow, controls, renderStates, take } = fixture();
  controls.qEl.value = "88";
  const search = flow.applyFilters();
  const request = await take("search", "all");
  request.resolve(Response.json({ error: "request_failed", message: "Server aborted processing" }, { status: 503 }));
  await search;
  assert.equal(renderStates.at(-1), "error");
});

test("hosted lookups can use cached responses offline and classify uncached failures", async () => {
  const { flow, controls, network, renderStates, renders, take } = fixture();
  controls.qEl.value = "AA88";
  const first = flow.applyFilters();
  (await take("search", "all")).respond({ rows: [{ single_line: "AA88" }], total: 1 });
  await first;

  network.onLine = false;
  const cached = flow.applyFilters();
  (await take("search", "all")).respond({ rows: [{ single_line: "AA88" }], total: 1 });
  await cached;
  assert.equal(renders.at(-1)[0].single_line, "AA88");
  const offline = flow.applyFilters();
  (await take("search", "all")).reject(new Error("Network unavailable"));
  await offline;
  assert.equal(controls.statusEl.textContent, "searchOffline");
  assert.equal(renderStates.at(-1), "error");

  network.onLine = true;
  const reconnected = flow.applyFilters();
  (await take("search", "all")).respond({ rows: [{ single_line: "AA88" }], total: 1 });
  await reconnected;
  assert.equal(renders.at(-1)[0].single_line, "AA88");
});

test("editing a query disables navigation from the previous results", async () => {
  const { flow, controls, take } = fixture();
  controls.qEl.value = "88";
  const search = flow.applyFilters();
  (await take("search", "all")).respond({ total: 50, rows: [{ single_line: "88" }] });
  await search;
  assert.equal(flow.getPagination().canGoNext, true);

  controls.qEl.value = "99";
  flow.cancelActiveFilterRequest();
  assert.equal(flow.getPagination().canGoNext, false);
  assert.equal(flow.getPagination().canGoPrevious, false);
});

test("a zero result total takes precedence over the older dataset manifest", async () => {
  const { flow, take, renders } = fixture();
  const selection = flow.loadDataset("all");
  (await take("issues", "all")).respond({ total_rows: 100 });
  assert.equal(await selection, true);
  const page = flow.applyFilters();
  (await take("results", "all")).respond({ total: 0, rows: [] });
  await page;
  assert.equal(renders.at(-1).length, 0);
  assert.equal(flow.getPagination().canGoNext, false);
});

test("malformed success responses go to the browser error state", async () => {
  const { flow, controls, take, renderStates } = fixture();
  controls.qEl.value = "88";
  for (const payload of [{ total: 0 }, { total: -1, rows: [] }, { total: 1, rows: [null] }]) {
    const search = flow.applyFilters();
    (await take("search", "all")).respond(payload);
    await search;
    assert.equal(renderStates.at(-1), "error");
  }
});

test("pagination allows one pending transition and returns empty results to page one", async () => {
  const { flow, controls, take, pagination } = fixture();
  controls.qEl.value = "88";
  const search = flow.applyFilters();
  (await take("search", "all")).respond({ total: 75, rows: [{ single_line: "88" }] });
  await search;
  const next = flow.nextPage();
  const pending = await take("search", "all");
  assert.equal(pending.url.searchParams.get("page"), "2");
  const displayed = flow.getPagination();
  assert.equal(displayed, pagination.at(-1));
  assert.equal(displayed.page, 1);
  assert.equal(displayed.totalPages, 3);
  assert.equal(displayed.canGoNext, false);
  assert.equal(flow.nextPage(), undefined);
  assert.equal(flow.previousPage(), undefined);
  pending.respond({ total: 0, rows: [] });
  await next;
  assert.equal(flow.getCurrentPage(), 1);
  assert.equal(flow.getPagination().canGoPrevious, false);
  assert.equal(flow.getPagination().canGoNext, false);
});

test("pagination reissues a positive result at the last available page after shrinkage", async () => {
  const { flow, controls, take } = fixture();
  controls.qEl.value = "88";
  const search = flow.applyFilters();
  (await take("search", "all")).respond({ total: 50, rows: [{ single_line: "88" }] });
  await search;
  const next = flow.nextPage();
  (await take("search", "all")).respond({ total: 25, rows: [] });
  const corrected = await take("search", "all");
  assert.equal(corrected.url.searchParams.get("page"), "1");
  corrected.respond({ total: 25, rows: [{ single_line: "88" }] });
  await next;
  assert.equal(flow.getCurrentPage(), 1);
  assert.equal(flow.getPagination().canGoPrevious, false);
  assert.equal(flow.getPagination().canGoNext, false);
});

test("selected-issue result metadata is committed with paging and cleared on invalidation", async () => {
  const { flow, controls, take } = fixture();
  controls.issueEl.value = "pvrm::2026-03-28";
  controls.qEl.value = "MISS";
  const pending = flow.applyFilters();
  assert.equal(flow.getIssueResult(), null);
  (await take("search", "all")).respond({ total: 0, rows: [] });
  await pending;
  const result = flow.getIssueResult();
  assert.equal(result.issue, controls.issueEl.value);
  assert.equal(result.q, "MISS");
  assert.equal(result.total, 0);
  assert.equal(result.page, 1);
  assert.equal(result.totalPages, 1);
  assert.ok(Object.isFrozen(result));
  flow.cancelActiveFilterRequest();
  assert.equal(flow.getIssueResult(), null);
});

test("the issue panel keeps the total record count and uses the filtered page bounds", () => {
  const context = vm.createContext({
    window: {},
    document: {
      body: { classList: { add() {}, remove() {} } },
      getElementById() { return null; },
    },
    location: { pathname: "/" },
  });
  context.URL = URL;
  loadScript("auction-source.js", context);
  loadScript("index.present.js", context);
  loadScript("index.issue.js", context);
  const issuePanelEl = {};
  const issue = "2026-03-28";
  const query = { value: "MISS" };
  let result = { dataset: "pvrm", issue, q: "MISS", total: 0, page: 1, totalPages: 1 };
  const { renderIssuePanel } = context.window.createPlateIndexIssueFlow({
    t: key => key === "issuePanelSummaryFiltered" ? () => "filtered" : key === "issuePanelSummaryIssue" ? () => "issue" : key,
    escapeHtml: String,
    normalizePlate: value => value,
    sourceLinks: context.window.createPlateIndexSourceResolver(() => "en"),
    datasetLabelForKey: () => "fixture dataset",
    issueLabelForDate: () => "fixture issue",
    buildStateSearch: () => "",
    getIssueMeta: () => ({ count: 425 }),
    qEl: query,
    issuePanelEl,
    getCurrentDataset: () => "pvrm",
    getIssueDatesDesc: () => [issue],
    getAuctionMeta: () => null,
    getIssueRows: () => undefined,
    getIssueResult: () => result,
  });
  renderIssuePanel({ selectedIssue: issue });
  assert.match(issuePanelEl.innerHTML, /issuePanelRows<\/div><div class="v">425</);
  assert.match(issuePanelEl.innerHTML, /issuePanelVisible<\/div><div class="v">0</);
  assert.match(issuePanelEl.innerHTML, /issuePanelPage<\/div><div class="v">1 \/ 1</);

  query.value = "NEW";
  renderIssuePanel({ selectedIssue: issue });
  assert.match(issuePanelEl.innerHTML, /issuePanelVisible<\/div><div class="v">-</);
  assert.match(issuePanelEl.innerHTML, /issuePanelPage<\/div><div class="v">-</);

  result = { dataset: "pvrm", issue, q: "NEW", total: 202, page: 2, totalPages: 2 };
  renderIssuePanel({ selectedIssue: issue });
  assert.match(issuePanelEl.innerHTML, /issuePanelPage<\/div><div class="v">2 \/ 2</);
});

test("manifest freshness only comes from a valid generated_at value", async () => {
  const { flow, take } = fixture();
  for (const [generated_at, label] of [
    [undefined, null],
    ["2026-02-29", null],
    [" 2024-02-29 ", "2024-02-29"],
  ]) {
    const pending = flow.loadDataset("all");
    (await take("issues", "all")).respond({ generated_at, total_rows: 2 });
    assert.equal(await pending, true);
    assert.equal(flow.getManifest().generated_at, label);
    const date = flow.getLastUpdatedDate();
    assert.equal(date && date.getFullYear(), label ? 2024 : null);
    assert.equal(date && date.getMonth(), label ? 1 : null);
    assert.equal(date && date.getDate(), label ? 29 : null);
  }
});

test("issue lookup retains the first manifest row and the strongest decorated signal", async () => {
  const { flow, take } = fixture();
  const key = "tvrm_physical::2025-02-16";
  const payload = {
    issues: [
      { auction_key: key, auction_date: "2025-02-16", is_lny: true, total_rows: 1 },
      { auction_key: key, auction_date: "2025-02-16", total_rows: 2 },
      { dataset_key: "pvrm", auction_date: "2025-02-16", total_rows: 3 },
    ],
  };
  const pending = flow.loadDataset("all");
  (await take("issues", "all")).respond(payload);
  assert.equal(await pending, true);
  assert.deepEqual(Array.from(flow.getIssueDatesDesc()), [key, key, "pvrm::2025-02-16"]);
  assert.equal(flow.getIssueMeta(key).total_rows, 1);
  assert.equal(flow.getAuctionMeta(key).total_rows, 2);
  assert.equal(flow.getAuctionMeta(key).is_lny, true);
  assert.equal(flow.getIssueMeta("pvrm::2025-02-16").total_rows, 3);
  assert.equal(flow.getAuctionMeta("pvrm::2025-02-16")?.total_rows, 3);
});

test("static issue fallback derives a canonical shard from a historical manifest entry", async () => {
  const { flow, takeRequest } = fixture({ protocol: "file:" });
  const issue = { dataset_key: "pvrm", auction_date: "2025-02-16" };
  const manifest = { issues: [issue] };
  const dataset = flow.loadDataset("all");
  (await takeRequest()).respond(manifest);
  assert.equal(await dataset, true);

  const pending = flow.loadIssue("pvrm::2025-02-16");
  const shard = await takeRequest();
  assert.equal(shard.url.pathname, "/api/v1/all/issues/pvrm--2025-02-16.json");
  shard.respond([{ ...issue, single_line: "AA 88" }]);
  assert.equal((await pending)[0].auction_key, "pvrm::2025-02-16");
});

test("file-mode result pages reuse the manifest already loaded for the selection", async () => {
  const { flow, takeRequest, renders } = fixture({ protocol: "file:" });
  const selection = flow.loadDataset("pvrm");
  const manifest = await takeRequest();
  assert.equal(manifest.url.pathname, "/api/v1/pvrm/issues.manifest.json");
  manifest.respond({ total_rows: 50, issues: [] });
  assert.equal(await selection, true);
  const page = flow.applyFilters();
  const preset = await takeRequest();
  assert.equal(preset.url.pathname, "/api/v1/pvrm/preset.amount_desc.top1000.json");
  preset.respond([{ single_line: "88", amount_hkd: 100 }]);
  await page;
  assert.equal(renders.at(-1)[0].single_line, "88");
});

test("offline issue fallback preserves dataset identity for rows on the same day", async () => {
  const auction_date = "2025-02-16";
  const fixtureData = {
    pvrm: { dataset_key: "pvrm", auction_date, single_line: "AA 88" },
    tvrm: { dataset_key: "tvrm_physical", auction_date, single_line: "BB 88" },
  };
  const { flow, controls, renders, network } = fixture({
    protocol: "file:",
    offline: { datasets: { all: {
      manifest: { issues: Object.values(fixtureData) },
      presetAmountDesc: Object.values(fixtureData),
    } } },
  });
  network.onLine = false;
  assert.equal(await flow.loadDataset("all"), true);
  const rows = await flow.loadIssue("pvrm::2025-02-16");
  assert.deepEqual(Array.from(rows, row => row.single_line), ["AA 88"]);
  controls.issueEl.value = "pvrm::2025-02-16";
  controls.qEl.value = "AA 88";
  controls.matchModeEl.value = "exact";
  await flow.applyFilters();
  assert.deepEqual(Array.from(renders.at(-1), row => row.single_line), ["AA 88"]);
});

test("issue failures stay failed for their selection and never render empty success", async () => {
  const { flow, controls, renderStates, take } = fixture();
  const key = "pvrm::2025-02-16";
  controls.issueEl.value = key;
  const failed = flow.applyFilters();
  (await take("issue", "all")).reject(new Error("transport failure"));
  await failed;
  assert.equal(renderStates.at(-1), "error");
  assert.equal(flow.getIssueResult(), null);
  assert.equal(flow.getIssueRows(key), undefined);
  await assert.rejects(flow.loadIssue(key), /transport failure/);

  const newSelection = flow.loadDataset("all");
  (await take("issues", "all")).respond({});
  assert.equal(await newSelection, true);
  assert.equal(flow.getIssueRows(key), undefined);
  const retry = flow.loadIssue(key);
  (await take("issue", "all")).respond({ rows: [{ dataset_key: "pvrm", auction_date: "2025-02-16" }] });
  assert.equal((await retry)[0].auction_key, key);
});

test("an explicit retry reloads a failed issue in the current dataset", async () => {
  const { flow, controls, take, renders, renderStates } = fixture();
  const key = "pvrm::2025-02-16";
  controls.issueEl.value = key;
  const first = flow.applyFilters();
  (await take("issue", "all")).reject(new Error("transport failure"));
  await first;
  assert.equal(renderStates.at(-1), "error");

  const retry = flow.applyFilters({ retryFailedIssue: true });
  (await take("issue", "all")).respond({ rows: [{ single_line: "AA 88" }] });
  await retry;
  assert.equal(renders.at(-1)[0].single_line, "AA 88");
  assert.equal(flow.getIssueResult().total, 1);
});

test("downloaded pages resolve the fallback agenda without a feed request", async () => {
  const { flow, requests, timers } = fixture({ protocol: "file:" });
  const loading = flow.loadEventFeed();
  assert.equal(requests.length, 0);
  assert.equal(timers.size, 0);
  await loading;
  assert.equal(flow.getEventFeed().events.length, 0);
});

test("event feed ignores HTTP error bodies and bounds a stalled JSON body", async () => {
  const { flow, takeRequest, expire, timers } = fixture();
  const errorFeed = flow.loadEventFeed();
  const errorRequest = await takeRequest();
  assert.equal(errorRequest.url.pathname, "/data/events.json");
  errorRequest.resolve(Response.json({ events: [{ id: "failure-payload" }] }, { status: 503 }));
  await errorFeed;
  assert.equal(flow.getEventFeed().events.length, 0);

  const loading = flow.loadEventFeed();
  const pending = await takeRequest();
  const entered = Promise.withResolvers();
  const body = Promise.withResolvers();
  pending.resolve({
    ok: true,
    json() {
      entered.resolve();
      return body.promise;
    },
  });
  await entered.promise;
  expire(15000);
  await loading;
  assert.equal(pending.signal.aborted, true);
  assert.equal(flow.getEventFeed().events.length, 0);
  assert.equal(timers.size, 0);
  body.resolve({ events: [{ id: "late" }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(flow.getEventFeed().events.length, 0);

  const recovered = flow.loadEventFeed();
  (await takeRequest()).respond({ events: [{ id: "verified" }] });
  await recovered;
  assert.equal(flow.getEventFeed().events[0].id, "verified");
});

test("search timeout is visible and a late successful body cannot repaint", async () => {
  const { flow, controls, renders, renderStates, take, expire, timers } = fixture();
  controls.qEl.value = "88";
  const search = flow.applyFilters();
  const pending = await take("search", "all");
  const entered = Promise.withResolvers();
  const body = Promise.withResolvers();
  pending.resolve({
    ok: true,
    json() {
      entered.resolve();
      return body.promise;
    },
  });
  await entered.promise;
  expire(15000);
  await search;
  assert.equal(pending.signal.aborted, true);
  assert.deepEqual(renderStates, ["error"]);
  assert.equal(timers.size, 0);
  body.resolve({ total: 1, rows: [{ single_line: "88" }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(renders.length, 1);
  assert.equal(renders[0].length, 0);
});

test("issue deadline aborts its transport after twelve seconds", async () => {
  const { flow, take, expire, timers } = fixture();
  const loading = flow.loadIssue("pvrm::2025-02-16");
  const pending = await take("issue", "all");
  const failure = assert.rejects(loading, /Request timed out/);
  expire(12000);
  await failure;
  assert.equal(pending.signal.aborted, true);
  assert.equal(timers.size, 0);
});

function createIssueProceedsFixture({ getIssueRows, getAuctionMeta, loadIssue }) {
  const context = vm.createContext({
    window: {},
    document: {
      body: { classList: { add() {}, remove() {} } },
      getElementById() { return null; },
    },
    location: { pathname: "/" },
  });
  context.URL = URL;
  loadScript("auction-source.js", context);
  loadScript("index.present.js", context);
  loadScript("index.issue.js", context);
  const issuePanelEl = {};
  const issueTotalEl = {};
  const issueEl = { value: "2026-03-28" };
  let dataset = "pvrm";
  const view = context.window.createPlateIndexIssueFlow({
    t: key => key === "issuePanelSummaryIssue" ? () => "issue" : key,
    escapeHtml: String,
    normalizePlate: value => value,
    sourceLinks: context.window.createPlateIndexSourceResolver(() => "en"),
    datasetLabelForKey: () => "fixture dataset",
    issueLabelForDate: () => "fixture issue",
    buildStateSearch: () => "",
    getIssueMeta: () => ({ count: 425 }),
    qEl: { value: "" },
    issueEl,
    issuePanelEl,
    issueTotalEl,
    getCurrentDataset: () => dataset,
    getIssueDatesDesc: () => [issueEl.value],
    getAuctionMeta: () => getAuctionMeta(dataset),
    getIssueRows,
    getIssueResult: () => null,
    loadIssue,
  });
  return {
    view, issuePanelEl, issueTotalEl, issueEl,
    selectDataset(value) { dataset = value; },
  };
}

test("issue proceeds are computed once and shared by both views", () => {
  let reads = 0;
  let storedAmount = 1000;
  const rows = [{ get amount_hkd() { reads++; return storedAmount; } }];
  const { view, issuePanelEl, issueTotalEl, issueEl } = createIssueProceedsFixture({
    getIssueRows: () => rows,
    getAuctionMeta: () => ({ source_url: "https://plate.hk/fixture.xlsx?download=1" }),
    loadIssue: () => assert.fail("cached rows should not be loaded again"),
  });
  view.updateIssueView(issueEl.value);
  assert.match(issueTotalEl.innerHTML, /HK\$1,000/);
  assert.match(issueTotalEl.innerHTML, /totalProceedsComputed.*fromSourceFile/);
  assert.match(issuePanelEl.innerHTML, /issuePanelTotal<\/div><div class="v">HK\$1,000</);
  view.renderIssuePanel({ selectedIssue: issueEl.value });
  assert.equal(reads, 1);

  storedAmount = "malformed";
  view.updateIssueView(issueEl.value);
  assert.match(issueTotalEl.textContent, /totalProceedsUnavailable/);
  assert.match(issuePanelEl.innerHTML, /issuePanelTotal<\/div><div class="v">HK\$-</);
});

test("a pending total cannot repaint a different dataset on the same issue date", async () => {
  const { promise, resolve } = Promise.withResolvers();
  const { view, issuePanelEl, issueTotalEl, issueEl, selectDataset } = createIssueProceedsFixture({
    getIssueRows: () => undefined,
    getAuctionMeta: dataset => dataset === "pvrm" ? {} : { total_sale_proceeds_hkd: 0 },
    loadIssue: () => promise,
  });
  view.updateIssueView(issueEl.value);
  assert.match(issueTotalEl.textContent, /Calculating/);

  selectDataset("tvrm_physical");
  view.updateIssueView(issueEl.value);
  resolve([{ amount_hkd: 888 }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(issueTotalEl.innerHTML, /HK\$0/);
  assert.match(issuePanelEl.innerHTML, /issuePanelTotal<\/div><div class="v">HK\$0</);
  assert.doesNotMatch(issuePanelEl.innerHTML, /HK\$888/);
});

test("a language switch flushes one pending query and otherwise preserves the page", () => {
  function control(value = "") {
    const callbacks = new Map();
    return {
      value,
      addEventListener(event, callback) { callbacks.set(event, callback); },
      emit(event) { callbacks.get(event)(); },
    };
  }
  const timers = new Map();
  const history = [];
  const location = { protocol: "https:", pathname: "/", search: "" };
  let timerId = 0;
  const context = vm.createContext({
    window: {},
    URLSearchParams,
    location,
    history: { replaceState: (_state, _title, url) => history.push(url) },
    setTimeout(callback) {
      timers.set(++timerId, callback);
      return timerId;
    },
    clearTimeout(id) { timers.delete(id); },
  });
  loadScript("auction-datasets.js", context);
  loadScript("index.config.js", context);
  loadScript("index.state.js", context);
  const qEl = control("JL");
  const langZhEl = control();
  const langEnEl = control();
  const refreshes = [];
  let language = "zh";
  let cancellations = 0;
  const flow = context.window.createPlateIndexStateFlow({
    resultSort: context.window.PLATE_INDEX_CONFIG.resultSort,
    normalizePlate: value => value,
    normalizePlateInput: value => value,
    qEl,
    matchModeEl: control("contains"),
    datasetEl: control("all"),
    issueEl: control(),
    sortEl: control("amount_desc"),
    langZhEl,
    langEnEl,
    resetEl: control(),
    searchHistoryEl: control(),
    getCurrentLang: () => language,
    setCurrentLang: value => { language = value; },
    getCurrentDataset: () => "all",
    cancelActiveFilterRequest() { cancellations++; },
    onError(error) { throw error; },
  });
  flow.bindControlEvents({
    async applyFilters({ resetPage }) { refreshes.push({ resetPage, language }); },
    applyLanguage() {},
    syncResultHeadings() {},
  });

  qEl.emit("input");
  assert.equal(timers.size, 1);
  assert.equal(cancellations, 1);
  langEnEl.emit("click");
  assert.equal(timers.size, 0);
  assert.deepEqual(refreshes, [{ resetPage: true, language: "en" }]);
  assert.deepEqual(history, ["/?lang=en&q=JL&mode=contains"]);

  langZhEl.emit("click");
  assert.deepEqual(refreshes[1], { resetPage: false, language: "zh" });
  assert.equal(history[1], "/?lang=zh&q=JL&mode=contains");

  location.search = "?sort=plate_asc";
  assert.equal(flow.parseInitialState().sort, "plate_asc");
  location.search = "?sort=unknown";
  assert.equal(flow.parseInitialState().sort, "amount_desc");
});

function preferencesFixture(storageFactory) {
  const listeners = new Map();
  let changes = 0;
  const window = { addEventListener: (type, listener) => listeners.set(type, listener) };
  Object.defineProperty(window, "localStorage", { get: storageFactory });
  const context = vm.createContext({ window });
  loadScript("index.preferences.js", context);
  const preferences = window.createPlateIndexPreferences({
    normalizePlate(value) {
      return (Array.isArray(value) ? value.join("") : String(value ?? "")).normalize("NFKC").toUpperCase().replace(/\s/g, "");
    },
    validSearchKey: value => /^[A-Z0-9]{1,16}$/.test(value),
    onHistoryChange: () => { changes++; },
  });
  return { preferences, listeners, changeCount: () => changes };
}

test("homepage preferences work in memory when storage access is denied", () => {
  const { preferences } = preferencesFixture(() => { throw new Error("fixture storage denied"); });
  preferences.rememberSearchQuery("ＡＡ ８８");
  preferences.rememberSearchQuery("AA88");
  preferences.rememberSearchQuery("X!");
  preferences.setIntroOpen("all", false);
  assert.deepEqual(Array.from(preferences.getSearchHistory()), ["AA88"]);
  assert.equal(preferences.getIntroOpen("all"), false);
  assert.equal(preferences.getIntroOpen("pvrm"), null);
  preferences.clearSearchHistory();
  assert.deepEqual(Array.from(preferences.getSearchHistory()), []);
});

test("history mutations use the newest shared list and honor a clear event", () => {
  const key = "platehk.searchHistory.v1";
  const values = new Map([[key, JSON.stringify(["AA88", ["DR", "88"], "BAD!"])]]);
  let writesBlocked = false;
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem(key, value) {
      if (writesBlocked) throw new Error("fixture write denied");
      values.set(key, value);
    },
    removeItem(key) { values.delete(key); },
  };
  const first = preferencesFixture(() => storage);
  const second = preferencesFixture(() => storage);
  assert.deepEqual(Array.from(second.preferences.getSearchHistory()), ["AA88", "DR88"]);
  first.preferences.rememberSearchQuery("JL");
  second.preferences.rememberSearchQuery("88");
  assert.deepEqual(JSON.parse(values.get(key)), ["88", "JL", "AA88", "DR88"]);

  writesBlocked = true;
  second.preferences.rememberSearchQuery("QQ8");
  assert.equal(second.preferences.getSearchHistory()[0], "QQ8");
  first.preferences.clearSearchHistory();
  second.listeners.get("storage")({ key, newValue: null, storageArea: storage });
  assert.deepEqual(Array.from(second.preferences.getSearchHistory()), []);
  assert.equal(second.changeCount(), 3);
  writesBlocked = false;
  second.preferences.rememberSearchQuery("HK8");
  assert.deepEqual(JSON.parse(values.get(key)), ["HK8"]);
});

test("source kind is derived from the chosen localized file", () => {
  const context = vm.createContext({ window: {} });
  context.URL = URL;
  loadScript("auction-source.js", context);
  loadScript("index.present.js", context);
  let lang = "en";
  const links = context.window.createPlateIndexSourceResolver(() => lang);
  const row = {
    source_url: "https://www.td.gov.hk/default.pdf",
    pdf_url_en: "https://www.td.gov.hk/localized.XLSX?download=1#sheet",
  };
  const english = links.forRow(row);
  assert.equal(english.href, row.pdf_url_en);
  assert.equal(english.kind, "workbook");
  lang = "zh";
  assert.equal(links.forRow(row).href, row.source_url);
  assert.equal(links.forRow(row).kind, "pdf");
  const issue = links.forIssue({ pdf_url: "./data/tvrm_physical/pdfs/fixture.pdf" });
  assert.equal(issue.href, "https://www.td.gov.hk/filemanager/common/fixture.pdf");
  assert.equal(issue.kind, "pdf");
});

test("the bundled plate identity resolves blank and legacy line representations", async () => {
  const canonical = await import("../assets/search-key.mjs");
  const context = vm.createContext({ window: {} });
  loadScript("search-key.js", context);
  const records = [
    [{ single_line: "  ", double_line: ["AB", "88"] }, "AB88", "AB 88"],
    [{ single_line: null, double_line: "ＡＢ\n８８" }, "AB88", "ＡＢ ８８"],
    [{ single_line: " AB 88 ", double_line: ["AB", "88"] }, "AB88", "AB 88"],
  ];
  for (const [record, key, label] of records) {
    const mark = canonical.describePlateMark(record);
    assert.equal(mark.key, key);
    assert.equal(mark.label, label);
    const bundled = context.window.PlateSearchKey.describePlateMark(record);
    assert.deepEqual(JSON.parse(JSON.stringify(bundled)), mark);
  }
});

test("homepage configuration and WebMCP expose the catalog's dataset order", () => {
  const tools = [];
  const context = vm.createContext({
    window: {},
    navigator: { modelContext: { registerTool: (tool) => tools.push(tool) } },
  });
  loadScript("auction-datasets.js", context);
  loadScript("index.config.js", context);
  loadScript("auction-tools.js", context);
  loadScript("index.webmcp.js", context);
  const { datasets } = JSON.parse(readFileSync(new URL("../api/v1/index.json", import.meta.url), "utf8"));
  const keys = Object.keys(datasets);
  const config = context.window.PLATE_INDEX_CONFIG;
  assert.deepEqual(Array.from(config.datasetKeys), keys);
  assert.deepEqual(Object.keys(config.DATASETS), keys);
  for (const [name, expected] of [
    ["platehk_search", keys],
    ["platehk_list_issues", keys.slice(1)],
    ["platehk_get_issue", keys.slice(1)],
  ]) {
    const tool = tools.find((tool) => tool.name === name);
    assert.ok(tool);
    assert.deepEqual(Array.from(tool.inputSchema.properties.dataset.enum), expected);
  }
});
