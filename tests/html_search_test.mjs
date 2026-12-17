import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { SCHEMA_VERSION } from "../cloudflare-worker/src/compact-search-contract.mjs";
import worker from "../cloudflare-worker/src/index.mjs";

const workbook = "/data/auction-history.xls";
const indexPath = "/api/v1/all/search-index";
const indexAssets = new Map([
  [`${indexPath}/meta.json`, {
    schema_version: SCHEMA_VERSION,
    bigram_counts: { 55: 2 },
    row_metadata: [
      ["tvrm_legacy", "tvrm_legacy::1990-01-01", "1990-01-01", "1990-1999", "year_range", "1990-1999", false, workbook],
    ],
    result_states: [["sold", "Auction sale"]],
  }],
  [`${indexPath}/bigram/55.json`, { rows: [[0, "5555", null, 860000, 0], [0, "AA 5555", null, 60000, 0]] }],
]);

function request(path, init, origin = "https://plate.hk") {
  return worker.fetch(new Request(new URL(path, origin), init), {
    ASSETS: {
      async fetch(asset) {
        const url = new URL(asset.url);
        if (url.pathname === "/" || url.pathname === "/llms.txt") {
          const file = url.pathname === "/" ? "index.html" : "llms.txt";
          return new Response(await readFile(new URL(`../${file}`, import.meta.url)), {
            headers: { "content-type": url.pathname === "/" ? "text/html" : "text/plain" },
          });
        }
        return indexAssets.has(url.pathname) && url.hostname !== "missing-index.test"
          ? Response.json(indexAssets.get(url.pathname))
          : new Response(null, { status: 404 });
      },
    },
  });
}

test("discovery and the exact auction record are present in the initial HTML", async () => {
  const home = await (await request("/")).text();
  assert.match(home, /href="\/search"/);
  assert.match(home, /href="\/llms\.txt"/);
  const llms = await (await request("/llms.txt")).text();
  assert.match(llms, /https:\/\/plate\.hk\/search\?q=5555&lang=en/);

  const response = await request("/search?q=5555");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^text\/html/);
  assert.equal(response.headers.get("x-robots-tag"), "noindex, follow");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.ok(response.headers.has("content-security-policy"));
  const html = await response.text();
  assert.match(html, /<title>5555.*Plate\.hk<\/title>/);
  assert.match(html, /<form action="\/search" method="get">/);
  assert.match(html, /拍賣紀錄 \(1\)/);
  assert.match(html, /HK\$860,000/);
  assert.match(html, /1990-1999/);
  assert.match(html, /href="https:\/\/plate\.hk\/data\/auction-history\.xls"/);
  assert.doesNotMatch(html, /AA 5555|<script[\s>]/);
  assert.match(html, /href="\/llms\.txt"/);
  const jsonHref = html.match(/href="(\/api\/search\?[^"]+)"/)[1].replaceAll("&amp;", "&");
  const { total, rows, mode } = await (await request(jsonHref)).json();
  assert.equal(mode, "exact");
  assert.equal(total, 1);
  assert.equal(rows[0].amount_hkd, 860000);
});

test("Chinese form aliases redirect to the preferred search URL in one hop", async () => {
  for (const method of ["GET", "HEAD"]) {
    for (const [path, target] of [
      ["/search?lang=zh-HK", "/search"],
      ["/search/?lang=zh-HK", "/search"],
      ["/search?lang=zh-HK&utm_source=test", "/search?utm_source=test"],
    ]) {
      const response = await request(path, { method });
      assert.equal(response.status, 301);
      assert.equal(response.headers.get("location"), new URL(target, "https://plate.hk").href);
      assert.equal((await request(target, { method })).status, 200);
    }
  }
  assert.equal((await request("/search?lang=zh-HK", { method: "POST" })).status, 405);
});

test("search forms declare one preferred URL per language and link directly to it", async () => {
  const zh = "https://plate.hk/search";
  const en = "https://plate.hk/search?lang=en";
  for (const [path, canonical, switchTo] of [
    ["/search", zh, "/search?lang=en"],
    ["/search?lang=en", en, "/search"],
    ["/search?lang=en&utm_source=test", en, "/search"],
  ]) {
    const response = await request(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.has("x-robots-tag"), false);
    const html = await response.text();
    const head = html.split("</head>")[0];
    assert.deepEqual(head.match(/<link rel="canonical"[^>]*>/g), [`<link rel="canonical" href="${canonical}">`]);
    for (const [language, href] of [["zh-HK", zh], ["en", en], ["x-default", zh]]) {
      assert.ok(head.includes(`<link rel="alternate" hreflang="${language}" href="${href}">`));
    }
    assert.ok(html.includes(`<a href="${switchTo}" lang=`));
  }
});

test("query URLs keep noindex and preserve the search when switching languages", async () => {
  for (const path of ["/search?q=", "/search?lang=zh-HK&q=", "/search?lang=en&q=5555", "/search?q=%3Cinvalid%3E"]) {
    const response = await request(path);
    assert.equal(response.headers.get("x-robots-tag"), "noindex, follow");
    const html = await response.text();
    assert.doesNotMatch(html, /rel="canonical"|hreflang=/);
    if (path.includes("5555")) {
      const href = html.match(/<a href="([^"]+)" lang="zh-HK">/)[1];
      const target = new URL(href.replaceAll("&amp;", "&"), "https://plate.hk");
      assert.equal(target.searchParams.get("q"), "5555");
      assert.equal(target.searchParams.get("lang"), "zh-HK");
      const translated = await request(target);
      assert.equal(translated.status, 200);
      assert.equal(translated.headers.get("x-robots-tag"), "noindex, follow");
      assert.match(await translated.text(), /<html lang="zh-HK">/);
    }
  }
});

test("search handles canonical URLs, broader results, empty results, and API errors", async () => {
  const redirect = await request("/search/?q=5555&lang=en&mode=");
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.get("location"), "https://plate.hk/search?q=5555&lang=en&mode=");

  const browse = await (await request("/search?q=5555&lang=en&mode=&page_size=1")).text();
  assert.match(browse, /<html lang="en">/);
  assert.match(browse, /Auction records \(2\)/);
  const next = browse.match(/href="([^"]+)">Next page/)[1].replaceAll("&amp;", "&");
  const second = await (await request(next)).text();
  assert.match(second, /AA 5555/);

  const form = await request("/search");
  assert.equal(form.status, 200);
  assert.match(await form.text(), /<form action="\/search"/);
  const noMatch = await request("/search?q=123456&lang=en");
  assert.equal(noMatch.status, 200);
  assert.match(await noMatch.text(), /No published auction records/);

  const invalid = await request("/search?q=%3Cinvalid%3E&lang=en");
  assert.equal(invalid.status, 400);
  const invalidHtml = await invalid.text();
  assert.match(invalidHtml, /&lt;invalid&gt;/);
  assert.doesNotMatch(invalidHtml, /<invalid>/);

  const unavailable = await request("/search?q=5555&lang=en", undefined, "https://missing-index.test");
  assert.equal(unavailable.status, 503);
  assert.match(await unavailable.text(), /temporarily unavailable/);
  const head = await request("/search?q=5555", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  const post = await request("/search", { method: "POST" });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("allow"), "GET, HEAD");
});
