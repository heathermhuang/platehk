import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { handleApiRequest } from "../cloudflare-worker/src/api.mjs";
import { buildMcpServerCard, handleMcpRequest } from "../cloudflare-worker/src/mcp.mjs";

const origin = "https://auction-tools.test";
const datasetToolNames = [
  "platehk_list_datasets",
  "platehk_search",
  "platehk_list_issues",
  "platehk_get_issue",
];

function loadWebMcp(fetch) {
  const tools = [];
  const context = vm.createContext({
    URL,
    fetch,
    window: { location: { origin } },
    navigator: { modelContext: { registerTool: (tool) => tools.push(tool) } },
  });
  for (const name of ["auction-datasets.js", "auction-tools.js", "index.webmcp.js"]) {
    const script = readFileSync(new URL(`../assets/${name}`, import.meta.url), "utf8");
    vm.runInContext(script, context, { filename: name });
  }
  return tools;
}

function mcpRequest(method, params) {
  return new Request(`${origin}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "mcp-contract-test", "cf-connecting-ip": "2001:db8::2" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}

test("the Worker server card, tools/list, and WebMCP register identical public tool definitions", async () => {
  const response = await handleMcpRequest(mcpRequest("tools/list"), {});
  assert.equal(response.status, 200);
  const { result } = await response.json();
  assert.deepEqual(result.tools.map((tool) => tool.name), datasetToolNames);
  assert.deepEqual(buildMcpServerCard(mcpRequest("tools/list")).capabilities.tools, result.tools);
  assert.deepEqual(JSON.parse(JSON.stringify(loadWebMcp())), result.tools);
});

test("MCP and WebMCP dispatch all four public tools with the same query defaults", async (t) => {
  const catalog = JSON.parse(readFileSync(new URL("../api/v1/index.json", import.meta.url), "utf8"));
  const indexRow = ["pvrm", "pvrm::2026-01-03", "2026-01-03", "2026-01-03", "day"];
  const fixtures = new Map([
    ["/api/v1/index.json", catalog],
    ["/api/v1/pvrm/issues.manifest.json", { issues: [{ auction_date: "2026-01-03", count: 0 }] }],
    ["/api/v1/all/search-index/meta.json", {
      schema_version: 1, row_metadata: [indexRow], result_states: [["sold", "Sold"]],
      char_counts: { 8: 1 }, bigram_counts: { 88: 1 },
    }],
    ["/api/v1/all/search-index/char1/8.json", { rows: [[0, "88", null, 5000, 0]] }],
    ["/api/v1/all/search-index/bigram/88.json", { rows: [[0, "88", null, 5000, 0]] }],
  ]);
  let forwardedCatalogRequest;
  const env = { ASSETS: { async fetch(request) {
    if (request.headers.get("user-agent") === "mcp-contract-test") forwardedCatalogRequest = request;
    const path = new URL(request.url).pathname;
    return fixtures.has(path) ? Response.json(fixtures.get(path)) : new Response(null, { status: 404 });
  } } };
  const calls = [];
  const browserTools = loadWebMcp(async (url, options) => {
    assert.equal(options.method, "GET");
    assert.equal(options.headers.Accept, "application/json");
    assert.equal(options.credentials, "same-origin");
    calls.push(new URL(url));
    return handleApiRequest(new Request(url, options), env);
  });
  t.mock.method(globalThis, "fetch", () => assert.fail("unexpected network request"));

  for (const [name, args, path] of [
    ["platehk_list_datasets", undefined, "/api/v1/index.json"],
    ["platehk_search", { q: "88" }, "/api/search?dataset=all&q=88&sort=amount_desc&page=1&page_size=20"],
    ["platehk_search", { dataset: "pvrm", q: "8 8", sort: "date_desc", mode: "exact_prefix", page: 2, page_size: 5 },
      "/api/search?dataset=pvrm&q=8+8&sort=date_desc&mode=exact_prefix&page=2&page_size=5"],
    ["platehk_list_issues", { dataset: "tvrm_eauction" }, "/api/issues?dataset=tvrm_eauction"],
    ["platehk_get_issue", { dataset: "pvrm", auction_date: "2026-01-03" }, "/api/issue?dataset=pvrm&auction_date=2026-01-03"],
  ]) {
    const tool = browserTools.find((item) => item.name === name);
    const expected = await tool.execute(args);
    const response = await handleMcpRequest(mcpRequest("tools/call", { name, arguments: args }), env);
    const { result, error } = await response.json();
    assert.equal(response.status, 200, JSON.stringify(error));
    assert.deepEqual(result.structuredContent, expected);
    assert.deepEqual(JSON.parse(result.content[0].text), expected);
    assert.equal(calls.at(-1).href, origin + path);
  }
  assert.equal(calls.length, 5);
  assert.equal(forwardedCatalogRequest.url, origin + "/api/v1/index.json");
  assert.equal(forwardedCatalogRequest.method, "GET");
  assert.equal(forwardedCatalogRequest.headers.get("accept"), "application/json");
  assert.equal(forwardedCatalogRequest.headers.get("cf-connecting-ip"), "2001:db8::2");

  const issueArgs = { dataset: "pvrm", q: "88", issue: "2026-01-03" };
  const issueSearch = browserTools.find((tool) => tool.name === "platehk_search");
  await issueSearch.execute(issueArgs);
  assert.equal(calls.at(-1).searchParams.get("issue"), "2026-01-03");
  const issueAssets = [];
  const issueResponse = await handleMcpRequest(mcpRequest("tools/call", { name: issueSearch.name, arguments: issueArgs }), {
    ASSETS: { async fetch(request) {
      issueAssets.push(new URL(request.url).pathname);
      return Response.json([]);
    } },
  });
  assert.equal(issueResponse.status, 200);
  assert.deepEqual(issueAssets, [
    "/api/v1/pvrm/auctions.json",
    "/api/v1/pvrm/issues/2026-01-03.json",
    "/data/popular_plates_manifest.json",
  ]);
});

test("unknown tools and public API failures keep their transport error contract", async () => {
  const unknown = await handleMcpRequest(mcpRequest("tools/call", { name: "toString" }), {});
  assert.equal(unknown.status, 404);
  const { error: unknownError } = await unknown.json();
  assert.deepEqual(unknownError, { code: -32602, message: "Unknown tool", data: { tool: "toString", detail: "unknown_tool" } });

  const name = "platehk_search";
  const args = { dataset: "missing", q: "88" };
  const badSearch = await handleMcpRequest(mcpRequest("tools/call", { name, arguments: args }), {});
  assert.equal(badSearch.status, 400);
  const { error: apiError } = await badSearch.json();
  assert.deepEqual(apiError, { code: -32602, message: "Tool call failed", data: { tool: name, detail: "invalid dataset" } });
  const webTool = loadWebMcp(async () => Response.json({ error: "invalid dataset" }, { status: 400 })).find((tool) => tool.name === name);
  await assert.rejects(webTool.execute(args), { message: "invalid dataset" });
});

test("non-JSON API replies retain the null result and status-based error", async () => {
  for (const status of [200, 502]) {
    const fetch = async () => new Response("upstream text", { status });
    const name = "platehk_list_datasets";
    const webTool = loadWebMcp(fetch).find((tool) => tool.name === name);
    const response = await handleMcpRequest(mcpRequest("tools/call", { name }), { ASSETS: { fetch } });
    const { result, error } = await response.json();
    if (status === 200) {
      assert.equal(response.status, 200);
      assert.equal(result.structuredContent, null);
      assert.equal(await webTool.execute(), null);
    } else {
      assert.equal(response.status, 400);
      assert.equal(error.data.detail, "request_failed_502");
      await assert.rejects(webTool.execute(), { message: "request_failed_502" });
    }
  }
});
