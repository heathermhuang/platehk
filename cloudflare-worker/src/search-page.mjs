import { trustedAuctionSource } from "../../assets/auction-source.mjs";
import { handleApiRequest } from "./api.mjs";

const copy = {
  en: {
    title: "Hong Kong plate auction search",
    flagged: "The handout marks this registration as non-transferable.",
    plate: "Plate",
    match: "Match",
    exact: "Exact plate",
    exact_prefix: "Exact plate or prefix",
    partial: "Partial match",
    search: "Search",
    results: "Auction records",
    date: "Date or year range",
    amount: "Recorded amount",
    dataset: "Dataset",
    result: "Result",
    source: "Source",
    previous: "Previous page",
    next: "Next page",
    empty: "No published auction records match this search.",
    emptyPage: "This page has no records. Return to the first page to see matches.",
    invalid: "Check the plate number and search options.",
    busy: "Too many searches. Try again shortly.",
    unavailable: "Auction search is temporarily unavailable. Try again shortly.",
    scope: "Historical auction records. For verification, use the linked result document or workbook.",
    datasets: {
      pvrm: "Personalized marks",
      tvrm_physical: "Traditional physical auctions",
      tvrm_eauction: "Traditional E-Auction",
      tvrm_legacy: "Traditional auction history (legacy workbook)",
    },
    statuses: { sold: "Auction sale", assigned_special_fee: "Special-fee allocation", unsold: "Unsold" },
  },
  "zh-HK": {
    title: "香港車牌拍賣紀錄搜尋",
    flagged: "本場拍賣結果註明此號碼不得轉讓。",
    plate: "車牌",
    match: "比對",
    exact: "完全相符",
    exact_prefix: "完全相符或前綴",
    partial: "部分相符",
    search: "搜尋",
    results: "拍賣紀錄",
    date: "日期或年份範圍",
    amount: "記錄金額",
    dataset: "資料集",
    result: "結果",
    source: "來源",
    previous: "上一頁",
    next: "下一頁",
    empty: "沒有相符的公開拍賣紀錄。",
    emptyPage: "此頁沒有紀錄。返回第一頁查看相符結果。",
    invalid: "請檢查車牌號碼及搜尋選項。",
    busy: "搜尋次數過多，請稍後再試。",
    unavailable: "暫時無法搜尋拍賣紀錄，請稍後再試。",
    scope: "歷史拍賣紀錄。請參閱所連結的拍賣結果文件或試算表核實資料。",
    datasets: {
      pvrm: "自訂車牌",
      tvrm_physical: "傳統車牌實體拍賣",
      tvrm_eauction: "傳統車牌網上拍賣",
      tvrm_legacy: "傳統車牌歷史拍賣（試算表）",
    },
    statuses: { sold: "拍賣成交", assigned_special_fee: "按特別費用分配", unsold: "未售出" },
  },
};

const htmlCharacters = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => htmlCharacters[character]);
}

function sourceLink(value, origin) {
  const safe = trustedAuctionSource(value);
  return safe ? new URL(safe, origin).href : "";
}

function renderRow(row, labels, origin) {
  const mark = escapeHtml(row.single_line);
  const lines = Array.isArray(row.double_line) ? row.double_line.join("\n") : row.double_line;
  const date = row.year_range || row.auction_date_label || row.auction_date;
  const amount = Number.isFinite(row.amount_hkd) ? `HK$${row.amount_hkd.toLocaleString("en-HK")}` : "—";
  const source = sourceLink(row.pdf_url, origin) || sourceLink(row.source_url, origin);
  return `<tr>
    <th scope="row">${mark}${lines && lines !== row.single_line ? `<small class="plate">${escapeHtml(lines)}</small>` : ""}</th>
    <td>${escapeHtml(date || "—")}</td>
    <td>${amount}</td>
    <td>${escapeHtml(labels.datasets[row.dataset_key] || row.dataset_key || "—")}</td>
    <td>${escapeHtml(labels.statuses[row.result_status] || row.result_text || "—")}${row.dataset_key === "tvrm_physical" && row.special_mark === true ? `<br>${labels.flagged}` : ""}</td>
    <td>${source ? `<a href="${escapeHtml(source)}">${labels.source}</a>` : "—"}</td>
  </tr>`;
}

function withPage(url, page) {
  const next = new URL(url);
  next.searchParams.set("page", page);
  return escapeHtml(next.pathname + next.search);
}

function renderResults(payload, labels, url) {
  if (!payload.total) return `<p>${labels.empty}</p>`;
  const { page, page_size: pageSize, rows, total } = payload;
  const previousPage = rows.length ? page - 1 : 1;
  return `<h2>${labels.results} (${total.toLocaleString("en-HK")})</h2>
  ${rows.length ? `<div class="results" role="region" aria-label="${labels.results}" tabindex="0">
    <table>
      <thead><tr>${["plate", "date", "amount", "dataset", "result", "source"].map(key => `<th scope="col">${labels[key]}</th>`).join("")}</tr></thead>
      <tbody>${rows.map(row => renderRow(row, labels, url.origin)).join("")}</tbody>
    </table>
  </div>` : `<p>${labels.emptyPage}</p>`}
  <p>${page > 1 ? `<a href="${withPage(url, previousPage)}">${labels.previous}</a>` : ""}
  ${page * pageSize < total ? `<a href="${withPage(url, page + 1)}">${labels.next}</a>` : ""}</p>`;
}

export async function renderSearchResponse(request, env, url) {
  const headers = new Headers({ "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  if (request.method !== "GET" && request.method !== "HEAD") {
    headers.set("allow", "GET, HEAD");
    return new Response(null, { status: 405, headers });
  }

  const lang = url.searchParams.get("lang") === "en" ? "en" : "zh-HK";
  const labels = copy[lang];
  const query = (url.searchParams.get("q") || "").trim();
  const mode = url.searchParams.get("mode") ?? "exact";
  const apiUrl = new URL("/api/search", url);
  apiUrl.search = new URLSearchParams({ dataset: "all", q: query || "5555", mode, sort: "amount_desc", page: "1", page_size: "20" });
  for (const key of ["dataset", "issue", "sort", "page", "page_size"]) {
    if (url.searchParams.has(key)) apiUrl.searchParams.set(key, url.searchParams.get(key));
  }

  const dataset = apiUrl.searchParams.get("dataset");
  const datasetControl = Object.hasOwn(labels.datasets, dataset)
    ? `<div><label for="dataset">${labels.dataset}</label><select id="dataset" name="dataset">
        <option value="all">${lang === "en" ? "All plates" : "全部車牌"}</option>
        ${Object.entries(labels.datasets).map(([key, name]) =>
          `<option value="${key}"${key === dataset ? " selected" : ""}>${name}</option>`).join("")}
      </select></div>` : "";

  const resultsUrl = new URL("/search", url);
  resultsUrl.search = apiUrl.search;
  resultsUrl.searchParams.set("lang", lang);

  let status = 200;
  let results = "";
  if (query) {
    const response = await handleApiRequest(new Request(apiUrl, { headers: request.headers }), env);
    status = response.status;
    if (response.ok && request.method === "GET") {
      results = renderResults(await response.json(), labels, resultsUrl);
    } else {
      if (!response.ok) {
        const retryAfter = response.headers.get("retry-after");
        if (retryAfter) headers.set("retry-after", retryAfter);
        const error = status === 429 ? labels.busy : status >= 500 ? labels.unavailable : labels.invalid;
        results = `<p>${error}</p>`;
      }
      await response.body?.cancel();
    }
  }
  if (request.method === "HEAD") return new Response(null, { status, headers });

  const escapedQuery = escapeHtml(query.slice(0, 128));
  const title = escapedQuery ? `${escapedQuery} · ${labels.title}` : labels.title;
  const jsonHref = status >= 400 ? "/api/search?dataset=all&amp;q=5555&amp;mode=exact&amp;page_size=20"
    : escapeHtml(apiUrl.pathname + apiUrl.search);
  const formPaths = { "zh-HK": "/search", en: "/search?lang=en" };
  const otherLang = lang === "en" ? "zh-HK" : "en";
  let languageHref = formPaths[otherLang];
  if (query && status === 200) {
    resultsUrl.searchParams.set("lang", otherLang);
    languageHref = escapeHtml(resultsUrl.pathname + resultsUrl.search);
  }
  const formLinks = url.searchParams.has("q") ? "" : `
  <link rel="canonical" href="https://plate.hk${formPaths[lang]}">
  <link rel="alternate" hreflang="zh-HK" href="https://plate.hk${formPaths["zh-HK"]}">
  <link rel="alternate" hreflang="en" href="https://plate.hk${formPaths.en}">
  <link rel="alternate" hreflang="x-default" href="https://plate.hk${formPaths["zh-HK"]}">`;
  return new Response(`<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} | Plate.hk</title>${formLinks}
  <link rel="alternate" type="application/json" href="${jsonHref}">
  <link rel="describedby" type="text/plain" href="/llms.txt">
  <style>
    :root { color-scheme: light dark; }
    body { font: 1rem/1.5 system-ui, sans-serif; max-width: 72rem; margin: 2rem auto; padding: 0 1rem; }
    form { display: flex; align-items: end; flex-wrap: wrap; gap: .75rem; }
    label, small.plate { display: block; white-space: pre-wrap; }
    input, select, button { font: inherit; padding: .35rem; }
    .results { overflow-x: auto; }
    table { border-collapse: collapse; width: 100%; text-align: left; }
    th, td { border-bottom: 1px solid GrayText; padding: .55rem; }
    footer { margin-top: 2rem; }
    a + a { margin-inline-start: 1rem; }
  </style>
</head>
<body>
  <header><a href="/">Plate.hk</a> <a href="${languageHref}" lang="${otherLang}">${lang === "en" ? "繁體中文" : "English"}</a></header>
  <main>
    <h1>${title}</h1>
    <form action="/search" method="get">
      <input type="hidden" name="lang" value="${lang}">
      <div><label for="q">${labels.plate}</label><input id="q" name="q" value="${escapedQuery}" required></div>
      ${datasetControl}
      <div><label for="mode">${labels.match}</label><select id="mode" name="mode">
        <option value="exact"${mode === "exact" ? " selected" : ""}>${labels.exact}</option>
        <option value="exact_prefix"${mode === "exact_prefix" ? " selected" : ""}>${labels.exact_prefix}</option>
        <option value=""${mode === "" ? " selected" : ""}>${labels.partial}</option>
      </select></div>
      <button type="submit">${labels.search}</button>
    </form>
    ${results}
    <p>${labels.scope}</p>
  </main>
  <footer><a href="${jsonHref}">JSON API</a> <a href="/llms.txt">llms.txt</a></footer>
</body>
</html>`, { status, headers });
}
