import assert from "node:assert/strict";

import worker from "../cloudflare-worker/src/index.mjs";
import { loadDatasetAllRows, loadDatasetAuctionMap, loadDatasetSlimRows } from "../cloudflare-worker/src/auction-data.mjs";
import { MAX_BROWSE_SHARD_ROWS, MAX_BROWSE_SHARDS } from "../cloudflare-worker/src/compact-search-contract.mjs";
import { getStaticJson, getStaticText } from "../cloudflare-worker/src/static-assets.mjs";

import { collectSearchMatches, sortSearchMatches } from "../cloudflare-worker/src/auction-search.mjs";

{
  const requests = [];
  const rows = [{ auction_date: "2026-02-01", single_line: "AA 88" }];
  const manifest = {
    schema_version: 1, format: "json-array-chunks", dataset: "pvrm", total_rows: 1,
    chunks: [{ file: "results.slim.json", start: 0, end: 0, count: 1 }],
  };
  const env = { ASSETS: { async fetch(request) {
    const { pathname } = new URL(request.url);
    requests.push(pathname);
    return Response.json(pathname.endsWith("results.chunks.json") ? manifest : rows);
  } } };
  const first = "https://artifact-cache.test/api/results?page=1";
  const second = "https://artifact-cache.test/api/results?page=2";
  assert.strictEqual(await loadDatasetAuctionMap(env, first, "pvrm"), await loadDatasetAuctionMap(env, second, "pvrm"));
  for (const load of [loadDatasetAllRows, loadDatasetSlimRows]) {
    const firstRows = await load(env, first, "pvrm");
    const secondRows = await load(env, second, "pvrm");
    assert.deepEqual(firstRows, rows);
    assert.deepEqual(secondRows, rows);
    assert.notStrictEqual(firstRows, secondRows);
  }
  assert.deepEqual(requests, [
    "/api/v1/pvrm/auctions.json",
    "/api/v1/pvrm/results.chunks.json",
    "/api/v1/pvrm/results.slim.json",
    "/api/v1/pvrm/results.slim.json",
    "/api/v1/pvrm/results.slim.json",
    "/api/v1/pvrm/results.slim.json",
  ]);
}

{
  const rows = [
    { single_line: "K 88", auction_date: "1990-01-01", date_precision: "year_range", amount_hkd: 70000 },
    { single_line: "881", auction_date: "2026-01-01", amount_hkd: 40000 },
    { single_line: "AB 88", auction_date: "2026-01-02", amount_hkd: 70000 },
    { single_line: null, double_line: ["8", "8"], auction_date: "2025-01-01", amount_hkd: null },
    { single_line: "88", auction_date: "2024-01-01", amount_hkd: 10000 },
    { single_line: "77", auction_date: "2026-01-03", amount_hkd: 90000 },
  ];
  for (const [mode, expected] of [
    ["exact", [rows[4], rows[3]]],
    ["exact_prefix", [rows[4], rows[3], rows[1]]],
    ["", [rows[4], rows[3], rows[1], rows[2], rows[0]]],
  ]) {
    const matched = collectSearchMatches(rows, "88", mode);
    assert.deepEqual(sortSearchMatches(matched, "amount_desc", "88"), expected);
  }
  // The old curated caches sort non-prefix rows together without filtering.
  assert.deepEqual(sortSearchMatches([rows[2], rows[5]], "amount_desc", "88"), [rows[5], rows[2]]);
}


{
  const requests = [];
  const env = { ASSETS: { async fetch(request) {
    requests.push(request.url);
    return Response.json({ read: requests.length });
  } } };
  const requestUrl = "https://static-assets.test/api/search?q=88";
  const retained = { retain: true };
  assert.deepEqual(await getStaticJson(env, requestUrl, "./data/probe.json"), { read: 1 });
  assert.deepEqual(await getStaticJson(env, requestUrl, "./data/probe.json"), { read: 2 });
  assert.deepEqual(await getStaticJson(env, requestUrl, "./data/probe.json", retained), { read: 3 });
  assert.deepEqual(await getStaticJson(env, requestUrl, "/data/probe.json", retained), { read: 3 });
  assert.equal(await getStaticText(env, requestUrl, "./data/probe.json", retained), '{"read":4}');
  assert.equal(await getStaticText(env, requestUrl, "/data/probe.json", retained), '{"read":4}');
  const other = { ASSETS: { fetch: async () => Response.json({ read: "another asset binding" }) } };
  assert.deepEqual(await getStaticJson(other, requestUrl, "/data/probe.json", retained), { read: "another asset binding" });
  assert.deepEqual(requests, Array(4).fill("https://static-assets.test/data/probe.json"));
}

{
  const reads = new Map();
  const mib = 1024 * 1024;
  const env = { ASSETS: { async fetch(request) {
    const asset = new URL(request.url).pathname;
    reads.set(asset, (reads.get(asset) || 0) + 1);
    if (asset === "/large") return new Response("x".repeat(9 * mib));
    if (asset.startsWith("/medium/")) return new Response("x".repeat(3 * mib));
    return new Response(asset);
  } } };
  const read = name => getStaticText(env, "https://assets-budget.test/", name, { retain: true });
  for (let i = 0; i < 64; i++) await read(`/small/${i}`);
  await read("/small/0");
  await read("/small/64");
  await read("/small/0");
  await read("/small/1");
  assert.equal(reads.get("/small/0"), 1);
  assert.equal(reads.get("/small/1"), 2);

  for (const name of ["/medium/first", "/medium/second", "/medium/third"]) await read(name);
  await read("/medium/third");
  await read("/medium/first");
  assert.equal(reads.get("/medium/third"), 1);
  assert.equal(reads.get("/medium/first"), 2);

  assert.equal((await read("/large")).length, 9 * mib);
  await read("/large");
  assert.equal(reads.get("/large"), 2);
}


const assetRequests = [];
let overlapSnapshotReads = 0;
const searchRows = Array.from({ length: 125 }, (_, index) => [
  0,
  `A88${String(index).padStart(2, "0")}`,
  null,
  100000 - index,
  0,
]);
const searchMeta = {
  schema_version: 1,
  row_metadata: [[
    "pvrm",
    "pvrm::2026-01-03",
    "2026-01-03",
    "2026年1月3日",
    "day",
    null,
    false,
    "https://example.test/2026-01-03.pdf",
    null,
    null,
    null,
    null,
  ]],
  result_states: [["sold", "sold"]],
  browse_chunks: ["browse/0000.json", "browse/0001.json"],
  char_counts: { 8: searchRows.length },
  prefix_counts: { 8: searchRows.length },
  bigram_counts: { 88: searchRows.length },
};

const issueManifest = {
  generated_at: "2026-08-12",
  total_rows: 600,
  issue_count: 3,
  issues: [
    { dataset_key: "pvrm", auction_key: "pvrm::2026-01-03", auction_date: "2026-01-03", count: 200, file: "issues/pvrm--2026-01-03.json" },
    { dataset_key: "pvrm", auction_key: "pvrm::2026-01-02", auction_date: "2026-01-02", count: 200, file: "issues/pvrm--2026-01-02.json" },
    { dataset_key: "pvrm", auction_key: "pvrm::2026-01-01", auction_date: "2026-01-01", count: 200, file: "issues/pvrm--2026-01-01.json" },
  ],
};

function chunkRows(prefix, length = 200) {
  return Array.from({ length }, (_, index) => ({
    dataset_key: "pvrm",
    auction_key: "pvrm::2026-01-02",
    auction_date: "2026-01-02",
    single_line: `${prefix}${String(index).padStart(3, "0")}`,
    amount_hkd: 50000 - index,
  }));
}

const sortedChunkManifest = {
  schema_version: 1,
  format: "json-array-chunks",
  dataset: "all",
  total_rows: 3000,
  chunk_rows: 1000,
  chunks: [],
  sort_indexes: Object.fromEntries(
    ["amount_desc", "amount_asc", "plate_asc"].map((sort) => [sort, {
      sort,
      chunks: Array.from({ length: 3 }, (_, index) => ({
        file: `results.sorted/${sort}/${String(index).padStart(4, "0")}.json`,
        count: 1000,
        start: index * 1000,
        end: (index + 1) * 1000 - 1,
      })),
    }]),
  ),
};

const env = {
  ASSETS: {
    async fetch(request) {
      const url = new URL(request.url);
      const path = decodeURIComponent(url.pathname);
      assetRequests.push({ origin: url.origin, path });
      if (["missing-index.test", "child-missing-index.test"].includes(url.hostname)
          && path === "/api/v1/all/search-index/meta.json") {
        return new Response("Not found", { status: 404 });
      }
      if (url.hostname === "malformed-index.test" && path === "/api/v1/all/search-index/bigram/88.json") {
        return Response.json({ not_rows: [] });
      }
      if (url.hostname === "short-index.test" && path === "/api/v1/all/search-index/bigram/88.json") {
        return Response.json({ rows: searchRows.slice(1) });
      }
      if (url.hostname === "invalid-index-row.test" && path === "/api/v1/all/search-index/bigram/88.json") {
        return Response.json({ rows: [...searchRows.slice(1), [999999, "CD88", null, 500, 0]] });
      }
      if (url.hostname === "budget-missing-shard.test" && path.endsWith("browse/0001.json")) return new Response("Missing", {status:404});
      if (url.hostname === "budget-oversized-shard.test" && path.endsWith("browse/0000.json")) return Response.json({rows:Array.from({length: MAX_BROWSE_SHARD_ROWS + 1},()=>searchRows[0])});
      if (url.hostname === "budget-invalid-row.test" && path.endsWith("browse/0001.json")) {
        return Response.json({ rows: [[999999, "CD88", null, 500, 0]] });
      }
      if (path === "/api/v1/all/search-index/meta.json" && url.hostname === "budget-duplicate-shard.test") {
        return Response.json({ ...searchMeta, browse_chunks: ["browse/0000.json", "browse/0000.json"] });
      }
      if (path === "/api/v1/all/search-index/meta.json" && url.hostname === "budget-shard-limit.test") {
        const browse_chunks = Array.from({ length: MAX_BROWSE_SHARDS + 1 },
          (_, index) => `browse/${String(index).padStart(4, "0")}.json`);
        return Response.json({ ...searchMeta, browse_chunks });
      }
      if (url.hostname === "budget-overlap-snapshot.test") {
        if (path === "/api/v1/all/search-index/meta.json") {
          return Response.json({
            ...searchMeta,
            row_metadata: [["tvrm_legacy", "tvrm_legacy::1990-01-01", "1990-01-01", null, "year_range"]],
          });
        }
        if (path === "/data/all.tvrm_legacy_overlap.json") {
          if (++overlapSnapshotReads === 1) return new Response(null, { status: 404 });
          return Response.json({ keys: [JSON.stringify(["AB88", 1000]), JSON.stringify(["CD88", 1000])] });
        }
        if (path.endsWith("browse/0000.json")) return Response.json({ rows: [[0, "AB88", null, 1000, 0]] });
        if (path.endsWith("browse/0001.json")) return Response.json({ rows: [[0, "CD88", null, 1000, 0]] });
      }
      if (path === "/api/v1/all/search-index/meta.json") return Response.json(searchMeta);
      if (path === "/api/v1/all/search-index/browse/0000.json") return Response.json({ rows: searchRows.slice(0,60) });
      if (path === "/api/v1/all/search-index/browse/0001.json") return Response.json({ rows: searchRows.slice(60) });
      if (path === "/api/v1/all/search-index/bigram/88.json") return Response.json({ rows: searchRows });
      if (path === "/api/v1/all/search-index/char1/8.json") return Response.json({ rows: searchRows });
      if (path === "/data/all.tvrm_legacy_overlap.json") return Response.json({ keys: [], exact_keys: [] });
      if (url.hostname === "no-freshness.test" && path === "/api/v1/all/issues.manifest.json") {
        return Response.json({ ...issueManifest, generated_at: null });
      }
      if (url.hostname === "date-no-count.test" && path === "/api/v1/all/issues.manifest.json") {
        return Response.json({
          ...issueManifest,
          issues: issueManifest.issues.map((issue, index) => index === 0 ? { ...issue, count: null } : issue),
        });
      }
      if (url.hostname === "date-derived-path.test" && path === "/api/v1/all/issues.manifest.json") {
        return Response.json({
          ...issueManifest,
          issues: issueManifest.issues.map(({ file, ...issue }) => issue),
        });
      }
      if (path === "/api/v1/all/issues.manifest.json") return Response.json(issueManifest);
      if (path === "/api/v1/all/auctions.json") return Response.json([]);
      if (path === "/api/v1/all/preset.amount_desc.top1000.json") return Response.json([{ amount_hkd: 999999 }]);
      if (url.hostname === "no-freshness.test" && path === "/api/v1/index.json") {
        return Response.json({ generated_at: null });
      }
      if (path === "/api/v1/index.json") return Response.json({ generated_at: "2026-08-11" });
      if (url.hostname === "127.0.0.1" && path === "/api/v1/all/results.chunks.json") {
        return Response.json({
          schema_version: 1,
          format: "json-array-chunks",
          dataset: "all",
          total_rows: 3,
          chunks: [{ file: "results.slim.json", count: 3, start: 0, end: 2 }],
          sort_indexes: {},
        });
      }
      if (url.hostname === "missing-sort.test" && path === "/api/v1/all/results.chunks.json") {
        return Response.json({ ...sortedChunkManifest, sort_indexes: {} });
      }
      if (url.hostname === "gap-sort.test" && path === "/api/v1/all/results.chunks.json") {
        const manifest = structuredClone(sortedChunkManifest);
        manifest.sort_indexes.plate_asc.chunks[1].start += 1;
        return Response.json(manifest);
      }
      if (["cross-chunk.test", "missing-chunk.test", "short-chunk.test"].includes(url.hostname)
          && path === "/api/v1/all/results.chunks.json") {
        return Response.json({
          ...sortedChunkManifest,
          total_rows: 300,
          sort_indexes: {
            plate_asc: {
              sort: "plate_asc",
              chunks: [
                { file: "results.sorted/plate_asc/0000.json", count: 150, start: 0, end: 149 },
                { file: "results.sorted/plate_asc/0001.json", count: 150, start: 150, end: 299 },
              ],
            },
          },
        });
      }
      if (path === "/api/v1/all/results.chunks.json") return Response.json(sortedChunkManifest);
      if (url.hostname === "127.0.0.1" && path === "/api/v1/all/results.slim.json") {
        return Response.json([
          { dataset_key: "pvrm", auction_date: "2026-01-01", single_line: "C 3", amount_hkd: 300 },
          { dataset_key: "pvrm", auction_date: "2026-01-01", single_line: "A 1", amount_hkd: 100 },
          { dataset_key: "pvrm", auction_date: "2026-01-01", single_line: "B 2", amount_hkd: 200 },
        ]);
      }
      if (path === "/api/v1/all/issues/pvrm--2026-01-03.json") {
        if (url.hostname === "date-missing-issue.test") return new Response("Not found", { status: 404 });
        return Response.json(chunkRows("DATE-FIRST"));
      }
      if (path === "/api/v1/all/issues/pvrm--2026-01-02.json") return Response.json(chunkRows("DATE-SECOND"));
      if (path === "/api/v1/tvrm_physical/issues.manifest.json") return Response.json({ ...issueManifest, generated_at: null });
      if (path === "/api/v1/tvrm_physical/auctions.json") return Response.json([]);
      if (path === "/api/v1/tvrm_physical/results.chunks.json") {
        return Response.json({ ...sortedChunkManifest, dataset: "tvrm_physical" });
      }
      const sortedMatch = /^\/api\/v1\/(all|tvrm_physical)\/results\.sorted\/([^/]+)\/(\d{4})\.json$/.exec(path);
      if (sortedMatch) {
        const rows = chunkRows(`${sortedMatch[2]}-${sortedMatch[3]}-`, 1000);
        if (url.hostname === "missing-chunk.test" && sortedMatch[3] === "0001") {
          return new Response("Not found", { status: 404 });
        }
        if (url.hostname === "short-chunk.test" && sortedMatch[3] === "0001") {
          return Response.json(rows.slice(0, 149));
        }
        return Response.json(["cross-chunk.test", "missing-chunk.test", "short-chunk.test"].includes(url.hostname)
          ? rows.slice(0, 150) : rows);
      }
      return new Response("Not found", { status: 404 });
    },
  },
};
const ctx = { waitUntil() {} };

for (const page of [1, 2, 6]) {
  const response = await worker.fetch(
    new Request(`https://canonical-search.test/api/search?dataset=all&q=88&sort=amount_desc&page=${page}&page_size=20`, {
      headers: { "cf-connecting-ip": `192.0.2.${30 + page}` },
    }),
    env,
    ctx,
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.total, 125);
  assert.equal(payload.rows.length, 20);
}
const searchRequests = assetRequests.filter(({ origin }) => origin === "https://canonical-search.test");
assert.equal(searchRequests.some(({ path }) => path.includes("/data/hot_search/")), false);
assert.equal(searchRequests.some(({ path }) => path.includes("results.chunks")), false);

{
  const url = "https://current-search.test/api/search?dataset=all&q=88&sort=amount_desc&page_size=1";
  for (const amount of [110000, 120000]) {
    const updatedEnv = { ASSETS: { async fetch(request) {
      if (!new URL(request.url).pathname.endsWith("/bigram/88.json")) return env.ASSETS.fetch(request);
      const first = searchRows[0].slice();
      first[3] = amount;
      return Response.json({ rows: [first, ...searchRows.slice(1)] });
    } } };
    const response = await worker.fetch(new Request(url), updatedEnv);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal((await response.json()).rows[0].amount_hkd, amount);
  }
}

const missingIndexResponse = await worker.fetch(
  new Request("https://missing-index.test/api/search?dataset=all&q=88&sort=amount_desc&page=1&page_size=20", {
    headers: { "cf-connecting-ip": "192.0.2.38" },
  }),
  env,
  ctx,
);
assert.equal(missingIndexResponse.status, 503);
assert.equal((await missingIndexResponse.json()).error, "search_index_unavailable");
const missingIndexRequests = assetRequests.filter(({ origin }) => origin === "https://missing-index.test");
assert.equal(missingIndexRequests.some(({ path }) => path.includes("/data/hot_search/")), false);
assert.equal(missingIndexRequests.some(({ path }) => path.includes("results.chunks")), false);

for (const [origin, query] of [
  ["https://absent-char.test", "9"],
  ["https://absent-bigram.test", "89"],
]) {
  const response = await worker.fetch(
    new Request(`${origin}/api/search?dataset=all&q=${query}&sort=amount_desc&page=1&page_size=20`, {
      headers: { "cf-connecting-ip": "192.0.2.40" },
    }),
    env,
    ctx,
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.total, 0);
  assert.deepEqual(payload.rows, []);
  const requests = assetRequests.filter(({ origin: requestOrigin }) => requestOrigin === origin);
  assert.equal(requests.some(({ path }) => path.includes("/data/hot_search/")), false);
  assert.equal(requests.some(({ path }) => path.includes("results.chunks")), false);
}

for (const [origin, dataset] of [
  ["https://malformed-index.test", "all"],
  ["https://short-index.test", "all"],
  ["https://invalid-index-row.test", "all"],
  ["https://child-missing-index.test", "pvrm"],
]) {
  const response = await worker.fetch(
    new Request(`${origin}/api/search?dataset=${dataset}&q=88&sort=amount_desc&page=1&page_size=20`, {
      headers: { "cf-connecting-ip": "192.0.2.41" },
    }),
    env,
    ctx,
  );
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "search_index_unavailable");
}

const exactPrefixResponse = await worker.fetch(
  new Request("https://exact-prefix.test/api/search?dataset=all&q=88&mode=exact_prefix&sort=amount_desc&page=1&page_size=20", {
    headers: { "cf-connecting-ip": "192.0.2.42" },
  }),
  env,
  ctx,
);
assert.equal(exactPrefixResponse.status, 200);
assert.equal((await exactPrefixResponse.json()).total, 0);

const oneCharResponse = await worker.fetch(
  new Request("https://one-char-search.test/api/search?dataset=all&q=8&sort=amount_desc&page=1&page_size=20", {
    headers: { "cf-connecting-ip": "192.0.2.39" },
  }),
  env,
  ctx,
);
assert.equal(oneCharResponse.status, 200);
const oneCharPayload = await oneCharResponse.json();
assert.equal(oneCharPayload.total, 125);
assert.equal(oneCharPayload.rows.length, 20);
assert.equal(oneCharPayload.rows.every((row) => row.single_line.includes("8")), true);
assert.equal(oneCharPayload.rows.some((row) => row.single_line.startsWith("8")), false);
assert.equal(
  assetRequests.some(({ origin, path }) => origin === "https://one-char-search.test" && path.endsWith("/char1/8.json")),
  true,
);

for (const [sort, page, expectedChunk] of [
  ["amount_desc", 6, "0001"],
  ["amount_asc", 11, "0002"],
  ["plate_asc", 6, "0001"],
]) {
  const origin = `https://${sort.replace("_", "-")}.test`;
  const response = await worker.fetch(
    new Request(`${origin}/api/results?dataset=all&sort=${sort}&page=${page}&page_size=200`, {
      headers: { "cf-connecting-ip": `198.51.100.${page}` },
    }),
    env,
    ctx,
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.total, 3000);
  assert.equal(payload.rows.length, 200);
  const requests = assetRequests.filter(({ origin: requestOrigin }) => requestOrigin === origin);
  const sortedRequests = requests.filter(({ path }) => path.includes("/results.sorted/"));
  assert.deepEqual(sortedRequests.map(({ path }) => path), [
    `/api/v1/all/results.sorted/${sort}/${expectedChunk}.json`,
  ]);
  assert.equal(requests.some(({ path }) => path.includes("/results.chunks/")), false);
  assert.equal(requests.some(({ path }) => path.endsWith("/issues.manifest.json")), false);
  if (sort === "amount_desc") {
    assert.equal(requests.some(({ path }) => path.includes("preset.amount_desc")), false);
  }
}

const childOrigin = "https://child-sort.test";
const childResponse = await worker.fetch(
  new Request(`${childOrigin}/api/results?dataset=tvrm_physical&sort=amount_asc&page=11&page_size=200`, {
    headers: { "cf-connecting-ip": "198.51.100.50" },
  }),
  env,
  ctx,
);
assert.equal(childResponse.status, 200);
assert.equal((await childResponse.json()).rows.length, 200);
const childRequests = assetRequests.filter(({ origin }) => origin === childOrigin);
assert.deepEqual(
  childRequests.filter(({ path }) => path.includes("/results.sorted/")).map(({ path }) => path),
  ["/api/v1/tvrm_physical/results.sorted/amount_asc/0002.json"],
);
assert.equal(childRequests.some(({ path }) => path.includes("/results.chunks/")), false);

const missingSortResponse = await worker.fetch(
  new Request("https://missing-sort.test/api/results?dataset=all&sort=plate_asc&page=1&page_size=20", {
    headers: { "cf-connecting-ip": "198.51.100.51" },
  }),
  env,
  ctx,
);
assert.equal(missingSortResponse.status, 503);
assert.equal((await missingSortResponse.json()).error, "results_index_unavailable");

for (const [suffix, host] of ["gap-sort.test", "missing-chunk.test", "short-chunk.test"].entries()) {
  const response = await worker.fetch(
    new Request(`https://${host}/api/results?dataset=all&sort=plate_asc&page=1&page_size=200`, {
      headers: { "cf-connecting-ip": `198.51.100.${55 + suffix}` },
    }), env, ctx,
  );
  assert.equal(response.status, 503, host);
  assert.equal((await response.json()).error, "results_index_unavailable");
}
assert.equal(assetRequests.some(({ origin, path }) =>
  origin === "https://gap-sort.test" && path.includes("/results.sorted/")), false);

const crossChunkOrigin = "https://cross-chunk.test";
for (let request = 0; request < 2; request++) {
  const response = await worker.fetch(
    new Request(`${crossChunkOrigin}/api/results?dataset=all&sort=plate_asc&page=1&page_size=200`, {
      headers: { "cf-connecting-ip": "198.51.100.52" },
    }),
    env,
    ctx,
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).rows.length, 200);
}
assert.deepEqual(
  assetRequests.filter(({ origin }) => origin === crossChunkOrigin).map(({ path }) => path),
  [
    "/api/v1/all/results.chunks.json",
    "/api/v1/all/results.sorted/plate_asc/0000.json",
    "/api/v1/all/results.sorted/plate_asc/0001.json",
  ],
);

const outOfRangeOrigin = "https://out-of-range-sort.test";
const outOfRangeResponse = await worker.fetch(
  new Request(`${outOfRangeOrigin}/api/results?dataset=all&sort=plate_asc&page=20&page_size=200`, {
    headers: { "cf-connecting-ip": "198.51.100.53" },
  }),
  env,
  ctx,
);
assert.equal(outOfRangeResponse.status, 200);
assert.deepEqual((await outOfRangeResponse.json()).rows, []);
assert.equal(
  assetRequests.some(({ origin, path }) => origin === outOfRangeOrigin && path.includes("/results.sorted/")),
  false,
);

const localFallbackResponse = await worker.fetch(
  new Request("http://127.0.0.1/api/results?dataset=all&sort=plate_asc&page=1&page_size=20", {
    headers: { "cf-connecting-ip": "127.0.0.1" },
  }),
  env,
  ctx,
);
assert.equal(localFallbackResponse.status, 200);
assert.deepEqual(
  (await localFallbackResponse.json()).rows.map((row) => row.single_line),
  ["A 1", "B 2", "C 3"],
);

// Older local publications may have a capped hot bucket and a wider prefix bucket.
{
  const origin = "http://localhost:19551";
  const requests = [];
  const pathHot = "/data/hot_search/all_amount_desc/H.json";
  const pathPrefix = "/data/all.prefix1.top200.json";
  const stock = [
    { dataset_key: "pvrm", single_line: "H", amount_hkd: 100 },
    { dataset_key: "pvrm", single_line: "H 9", amount_hkd: 200 },
    { dataset_key: "pvrm", single_line: "H 8", amount_hkd: 300 },
  ];
  const localEnv = { ASSETS: { async fetch(request) {
    const path = new URL(request.url).pathname;
    requests.push(path);
    if (path === pathHot) return Response.json({ total: 3, cached_rows: 1, rows: [stock[2]] });
    if (path === pathPrefix) return Response.json({ H: { total: 3, rows: stock } });
    return new Response("Not found", { status: 404 });
  } } };
  const page = async (number) => {
    const response = await worker.fetch(new Request(
      `${origin}/api/search?dataset=all&q=H&mode=exact_prefix&sort=amount_desc&page_size=1&page=${number}`
    ), localEnv, ctx);
    assert.equal(response.status, 200);
    return response.json();
  };
  const hot = await page(1);
  assert.equal(hot.total, 3);
  assert.equal(hot.rows[0].single_line, "H 8");
  assert.equal(Object.hasOwn(hot, "mode"), false);
  assert.ok(!requests.includes(pathPrefix));
  const prefix = await page(2);
  assert.equal(prefix.total, 3);
  assert.equal(prefix.mode, "exact_prefix");
  assert.equal(prefix.rows[0].single_line, "H 8");
  assert.ok(requests.includes(pathPrefix));
  assert.ok(!requests.some(path => path.includes("results.chunks")));
}

const dateOrigin = "https://date-page.test";
for (let request = 0; request < 2; request++) {
  const response = await worker.fetch(
    new Request(`${dateOrigin}/api/results?dataset=all&sort=date_desc&page=3&page_size=100`, {
      headers: { "cf-connecting-ip": "203.0.113.40" },
    }),
    env,
    ctx,
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).rows.length, 100);
}
assert.deepEqual(
  assetRequests.filter(({ origin }) => origin === dateOrigin).map(({ path }) => path),
  ["/api/v1/all/issues.manifest.json",
    "/api/v1/all/issues/pvrm--2026-01-02.json",
    "/api/v1/all/issues/pvrm--2026-01-02.json"],
);

const noCountOrigin = "https://date-no-count.test";
const noCountResponse = await worker.fetch(
  new Request(`${noCountOrigin}/api/results?dataset=all&sort=date_desc&page=3&page_size=100`, {
    headers: { "cf-connecting-ip": "203.0.113.42" },
  }),
  env,
  ctx,
);
assert.equal(noCountResponse.status, 200);
assert.equal((await noCountResponse.json()).rows.length, 100);
assert.deepEqual(
  assetRequests.filter(({ origin, path }) => origin === noCountOrigin && path.includes("/issues/")).map(({ path }) => path),
  [
    "/api/v1/all/issues/pvrm--2026-01-03.json",
    "/api/v1/all/issues/pvrm--2026-01-02.json",
  ],
);

const firstPageParams = "dataset=all&sort=date_desc&page=1&page_size=1";
const derivedDateResponse = await worker.fetch(
  new Request(`https://date-derived-path.test/api/results?${firstPageParams}`), env, ctx,
);
assert.equal(derivedDateResponse.status, 200);
assert.match((await derivedDateResponse.json()).rows[0].single_line, /^DATE-FIRST/);
const missingIssueResponse = await worker.fetch(
  new Request(`https://date-missing-issue.test/api/results?${firstPageParams}`), env, ctx,
);
assert.equal(missingIssueResponse.status, 503);
assert.equal((await missingIssueResponse.json()).error, "results_index_unavailable");
assert.equal(assetRequests.some(({ origin, path }) =>
  origin === "https://date-missing-issue.test" && path.endsWith("pvrm--2026-01-02.json")), false);
const directIssueResponse = await worker.fetch(
  new Request("https://date-missing-issue.test/api/issue?dataset=all&auction_date=pvrm%3A%3A2026-01-03"), env, ctx,
);
assert.equal(directIssueResponse.status, 503);
assert.equal((await directIssueResponse.json()).error, "results_index_unavailable");

const dateSpanOrigin = "https://date-span.test";
const dateSpanResponse = await worker.fetch(
  new Request(`${dateSpanOrigin}/api/results?dataset=all&sort=date_desc&page=2&page_size=150`, {
    headers: { "cf-connecting-ip": "203.0.113.43" },
  }),
  env,
  ctx,
);
assert.equal(dateSpanResponse.status, 200);
assert.equal((await dateSpanResponse.json()).rows.length, 150);
assert.deepEqual(
  assetRequests.filter(({ origin, path }) => origin === dateSpanOrigin && path.includes("/issues/")).map(({ path }) => path),
  [
    "/api/v1/all/issues/pvrm--2026-01-03.json",
    "/api/v1/all/issues/pvrm--2026-01-02.json",
  ],
);

const issuesResponse = await worker.fetch(
  new Request("https://issues-freshness.test/api/issues?dataset=all", {
    headers: { "cf-connecting-ip": "203.0.113.41" },
  }),
  env,
  ctx,
);
assert.equal(issuesResponse.status, 200);
assert.equal((await issuesResponse.json()).generated_at, "2026-08-12");

const childIssuesResponse = await worker.fetch(
  new Request("https://child-freshness.test/api/issues?dataset=tvrm_physical", {
    headers: { "cf-connecting-ip": "203.0.113.44" },
  }),
  env,
  ctx,
);
assert.equal(childIssuesResponse.status, 200);
assert.equal((await childIssuesResponse.json()).generated_at, "2026-08-11");

const noFreshnessResponse = await worker.fetch(
  new Request("https://no-freshness.test/api/issues?dataset=all", {
    headers: { "cf-connecting-ip": "203.0.113.45" },
  }),
  env,
  ctx,
);
assert.equal(noFreshnessResponse.status, 200);
assert.equal((await noFreshnessResponse.json()).generated_at, null);

console.log("Worker bounded data-access and API freshness regression tests passed.");

// Budget-only queries filter the complete disjoint scan before paging, including
// matches after the first chunk; the endpoint still rejects unconstrained reads.
const budgetRequest=page=>worker.fetch(new Request(`https://budget.test/api/search?dataset=all&max_amount=99990&min_amount=99900&sort=date_desc&page=${page}&page_size=24`),env,{waitUntil(){}});
const budgetFirst=await budgetRequest(1);assert.equal(budgetFirst.status,200);const budgetA=await budgetFirst.json();
const budgetThird=await budgetRequest(3);assert.equal(budgetThird.status,200);const budgetB=await budgetThird.json();
assert.equal(budgetA.total,91);assert.equal(budgetB.total,91);assert.equal(budgetA.rows.length,24);assert.equal(budgetB.rows.length,24);
assert.ok(budgetB.rows.some(row=>Number(row.amount_hkd)<99940));
for(const row of [...budgetA.rows,...budgetB.rows])assert.ok(row.amount_hkd>=99900&&row.amount_hkd<=99990);
assert.equal(new Set([...budgetA.rows,...budgetB.rows].map(row=>row.single_line)).size,48);
const noConstraint=await worker.fetch(new Request('https://budget.test/api/search?dataset=all&sort=date_desc'),env,{waitUntil(){}});assert.equal(noConstraint.status,400);
console.log('Budget-only complete-set paging passed.');

for (const host of [
  "budget-missing-shard.test",
  "budget-oversized-shard.test",
  "budget-invalid-row.test",
  "budget-duplicate-shard.test",
  "budget-shard-limit.test",
]) {
  const response = await worker.fetch(
    new Request(`https://${host}/api/search?dataset=all&max_amount=100000&sort=date_desc&page_size=24`),
    env, { waitUntil() {} },
  );
  assert.equal(response.status, 503);
  const payload = await response.json();
  assert.equal(payload.error, "search_index_unavailable");
  assert.equal(payload.rows, undefined);
  if (host === "budget-duplicate-shard.test" || host === "budget-shard-limit.test") {
    assert.ok(!assetRequests.some(({ origin, path }) => origin === `https://${host}` && path.includes("/browse/")));
  }
}
console.log("Incomplete budget scans fail closed without partial rows.");

const overlapRequest = page => worker.fetch(
  new Request(`https://budget-overlap-snapshot.test/api/search?dataset=all&max_amount=100000&sort=date_desc&page_size=2&page=${page}`),
  env, { waitUntil() {} },
);
const firstOverlap = await overlapRequest(1);
assert.equal(firstOverlap.status, 200);
const firstOverlapPayload = await firstOverlap.json();
assert.equal(firstOverlapPayload.total, 2);
assert.deepEqual(firstOverlapPayload.rows.map(row => row.single_line), ["AB88", "CD88"]);
assert.equal(overlapSnapshotReads, 1);
const recoveredOverlap = await overlapRequest(2);
assert.equal(recoveredOverlap.status, 200);
assert.equal((await recoveredOverlap.json()).total, 0);
assert.equal(overlapSnapshotReads, 2);
console.log("A budget scan uses one overlap snapshot across all shards.");
