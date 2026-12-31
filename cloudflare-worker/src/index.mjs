export { VisionGuard } from './vision-guard.mjs';
import { getStaticJson, getStaticText } from "./static-assets.mjs";
import { handleContactUnlock, handleContactWebhook } from "./contact-unlock.mjs";
import { handleApiRequest } from "./api.mjs";
import { renderSearchResponse } from "./search-page.mjs";
import { guardAgentRead, handleAgentRegistration } from "./agent-registration.mjs";
export { AgentRegistrationStore } from "./agent-registration.mjs";
import { ApiError, handleApiError } from "./http.mjs";
import {
  buildOAuthProtectedResourceMetadata,
  buildOAuthAuthorizationServerMetadata,
  getOAuthJwksDocument,
} from "./vision-auth.mjs";
import {
  buildMcpServerCard,
  handleMcpRequest,
} from "./mcp.mjs";

const PRIMARY_HOSTS = new Set(["plate.hk", "www.plate.hk"]);
const STATIC_HTML_ROUTES = new Set([
  "/prices",
  "/discover",
  "/auctions",
  "/availability",
  "/plate",
  "/shortlist",
  "/about",
  "/api",
  "/audit",
  "/camera",
  "/changelog",
  "/landing",
  "/privacy",
  "/terms",
]);
const ENGLISH_SEO_PAGES = new Map([
  ["/", ["Hong Kong Plate Auction Results and Prices | Plate.hk", "Search Hong Kong plate prices by registration mark. Check sale dates and original Transport Department results for personalized plates, traditional auctions and E-Auction."]],
  ["/prices.html", ["Hong Kong Plate Price History | Plate.hk", "Look up historical Hong Kong plate auction results and inspect comparable sales with official source links."]],
  ["/discover.html", ["Find Plates by Budget and Pattern | Plate.hk", "Explore historical Hong Kong plate auction results by number pattern, date and sale price."]],
  ["/auctions.html", ["Hong Kong Plate Auctions and Results | Plate.hk", "Check upcoming Hong Kong plate auctions, application windows and official result sources."]],
  ["/availability.html", ["Plate Availability and Application Guide | Plate.hk", "Find official Hong Kong vehicle registration mark availability and application services."]],
  ["/about.html", ["Hong Kong Plate Auction Data Guide and Methodology | Plate.hk", "Sources, coverage, verification methods and limits of Hong Kong vehicle registration mark auction results."]],
]);
const MAX_LOCALIZED_HTML_BYTES = 512 * 1024;

// Initial text for crawlers and readers before the interactive search initializes.
// Keep the element IDs and both language variants for in-page switching.
const ENGLISH_HOME = new Map(Object.entries({
  titleMain: "Hong Kong plate records", titleDataset: "All Plates",
  searchPanelTitle: "Search", searchPanelNote: "Pick a dataset, enter a plate, or browse issues directly.",
  queryLabel: "Plate query", datasetLabel: "Dataset", issueLabel: "Issue", sortLabel: "Sort",
  reset: "Reset", bottomPrev: "Prev page", bottomNext: "Next page", status: "Loading data...",
  thSingle: "Plate", thDouble: "Double-line", thPrice: "Amount (HKD)", thDate: "Auction Date",
  thCategory: "Category", thPdf: "Source / Share", popularLink: "Popular Plates",
  aboutLink: "Data Guide", termsLink: "Terms of Use", privacyLink: "Privacy Policy",
  changelogLink: "Changelog", auditLink: "Data Audit", apiLink: "API Docs", feedbackLink: "Feedback Form",
}));

function englishHomeBody(body) {
  return body.replace(/(<[^<>]+\bid="([\w-]+)"[^<>]*>)([^<]+)(?=<\/)/g,
    (original, tag, id) => ENGLISH_HOME.has(id) ? tag + ENGLISH_HOME.get(id) : original)
    .replace('placeholder="例如 HK 8788"', 'placeholder="e.g. HK 8788"')
    .replace('aria-label="相機搜尋"', 'aria-label="Camera search"')
    .replace('name="lang" value="zh-HK"', 'name="lang" value="en"')
    .replace('id="langZh" type="button" aria-pressed="true"', 'id="langZh" type="button" aria-pressed="false"')
    .replace('id="langEn" type="button" aria-pressed="false"', 'id="langEn" type="button" aria-pressed="true"')
    .replace('href="./about.html?lang=zh"', 'href="/about.html?lang=en"');
}

function englishSeoHtml(html, pathname) {
  const details = ENGLISH_SEO_PAGES.get(pathname);
  if (!details) return html;
  const headEnd = html.indexOf("</head>");
  if (headEnd < 0) throw new Error(`Missing head in English page ${pathname}`);
  const canonical = `https://plate.hk${pathname}?lang=en`;
  let head = html.slice(0, headEnd);
  const replaceRequired = (pattern, replacement) => {
    if (!pattern.test(head)) throw new Error(`Missing English SEO metadata in ${pathname}`);
    head = head.replace(pattern, replacement);
  };
  replaceRequired(/<title>[^<]*<\/title>/i, `<title>${details[0]}</title>`);
  replaceRequired(/<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="description" content="${details[1]}">`);
  replaceRequired(/<link\s+rel="canonical"\s+href="[^"]+"\s*\/?>/i,
    `<link rel="canonical" href="${canonical}">`);
  head = head.replace(/<meta\s+property="og:url"\s+content="[^"]+"\s*\/?>/i,
    `<meta property="og:url" content="${canonical}">`);
  head = head.replace(/<meta\s+property="og:locale"\s+content="[^"]+"\s*\/?>/i,
    '<meta property="og:locale" content="en_HK">');
  head = head.replace(/<meta\s+property="og:locale:alternate"\s+content="[^"]+"\s*\/?>/i,
    '<meta property="og:locale:alternate" content="zh_HK">');
  head = head.replace(/(<meta\s+(?:property="og:|name="twitter:)(title|description)"\s+content=")[^"]+"/gi,
    (_, prefix, field) => prefix + details[field === "title" ? 0 : 1] + '"');
  let body = html.slice(headEnd);
  if (pathname === "/prices.html") {
    // Keep the visible answer and the page entity aligned with the English canonical before JS runs.
    head = head.replace(/(<script type="application\/ld\+json">)([^<]+)(<\/script>)/g, (block, start, raw, end) => {
      const page = JSON.parse(raw);
      if (page["@type"] !== "WebPage") return block;
      const english = { ...page, url: canonical, name: page.alternateName, alternateName: page.name,
        description: details[1], inLanguage: "en" };
      return start + JSON.stringify(english).replaceAll("<", "\\u003c") + end;
    });
    body = body.replaceAll('data-lang-only="zh">', 'data-lang-only="zh" hidden>')
      .replaceAll('data-lang-only="en" hidden>', 'data-lang-only="en">')
      .replaceAll('name="lang" value="zh" data-form-lang', 'name="lang" value="en" data-form-lang')
      .replace(/(<a data-preserve-lang href=")(\/[^"]+)"/g, (_, prefix, path) => {
        const target = new URL(path, canonical);
        target.searchParams.set("lang", "en");
        return prefix + target.pathname + target.search.replaceAll("&", "&amp;") + target.hash + '"';
      });
  }
  return head.replace(/<html lang="zh-HK">/i, '<html lang="en">') + (pathname === "/" ? englishHomeBody(body) : body);
}

function isPrimaryHost(hostname) {
  return PRIMARY_HOSTS.has(String(hostname || "").toLowerCase());
}

function canonicalPublicPath(pathname) {
  if (pathname === "/index" || pathname === "/index.html") return "/";
  if (pathname === "/plates" || pathname === "/plates/" || pathname === "/plates/index") {
    return "/plates/index.html";
  }
  if (STATIC_HTML_ROUTES.has(pathname)) return `${pathname}.html`;
  if (/^\/plates\/[A-Za-z0-9]+$/.test(pathname)) return `${pathname}.html`;
  return null;
}

function redirectToCanonicalHtml(request, url) {
  if (!isPrimaryHost(url.hostname) || !["GET", "HEAD"].includes(request.method)) return null;
  const canonicalPath = canonicalPublicPath(url.pathname);
  if (!canonicalPath) return null;
  const redirectUrl = new URL(url);
  redirectUrl.pathname = canonicalPath;
  return Response.redirect(redirectUrl.toString(), 301);
}

function requestForHtmlAsset(request, url) {
  if (!isPrimaryHost(url.hostname)
      || !["GET", "HEAD"].includes(request.method)
      || !url.pathname.endsWith(".html")) {
    return request;
  }
  const assetUrl = new URL(url);
  assetUrl.pathname = url.pathname.endsWith("/index.html")
    ? url.pathname.slice(0, -"index.html".length)
    : url.pathname.slice(0, -".html".length);
  return new Request(assetUrl.toString(), request);
}

function securityHeadersForAsset(request, response, { noindex = false } = {}) {
  const headers = new Headers(response.headers);
  headers.set("x-content-type-options", "nosniff");
  headers.set("x-frame-options", "SAMEORIGIN");
  headers.set("referrer-policy", "strict-origin-when-cross-origin");
  headers.set("permissions-policy", "geolocation=(), microphone=(), camera=(self), browsing-topics=()");
  headers.set("cross-origin-resource-policy", "same-origin");
  const contentType = String(headers.get("content-type") || "").toLowerCase();
  if (contentType.includes("text/html")) {
    headers.set(
      "content-security-policy",
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://static.cloudflareinsights.com https://aeo.io",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "img-src 'self' data: https:",
        "font-src 'self' data: https://fonts.gstatic.com",
        "connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com https://www.google-analytics.com https://region1.google-analytics.com https://analytics.google.com https://stats.g.doubleclick.net https://aeo.io",
        "worker-src 'self' blob:",
        "frame-ancestors 'self'",
        "base-uri 'self'",
        "object-src 'none'",
        "form-action 'self'",
        "upgrade-insecure-requests",
      ].join("; "),
    );
  }
  if (noindex) {
    headers.set("x-robots-tag", "noindex, nofollow, noarchive");
  }
  return headers;
}

function isMarkdownPreferred(request) {
  const accept = String(request.headers.get("accept") || "").toLowerCase();
  return accept.includes("text/markdown");
}

function appendLink(headers, value) {
  headers.append("link", value);
}

function appendDiscoveryLinkHeaders(headers, url) {
  appendLink(headers, `</.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json"`);
  appendLink(headers, `</.well-known/ard.json>; rel="ard"; type="application/json"`);
  appendLink(headers, `</.well-known/ai-catalog.json>; rel="ai-catalog"; type="application/json"`);
  appendLink(headers, `</auth.md>; rel="describedby"; type="text/markdown"`);
  appendLink(headers, `</.well-known/poppy.json>; rel="alternate"; type="application/json"`);
  appendLink(headers, `</.well-known/oauth-protected-resource>; rel="alternate"; type="application/json"`);
  appendLink(headers, `</.well-known/oauth-authorization-server>; rel="alternate"; type="application/json"`);
  appendLink(headers, `</.well-known/jwks.json>; rel="alternate"; type="application/jwk-set+json"`);
  appendLink(headers, `</.well-known/mcp/server-card.json>; rel="alternate"; type="application/json"`);
  appendLink(headers, `</.well-known/mcp-server-card>; rel="alternate"; type="application/json"`);
  appendLink(headers, `</mcp>; rel="alternate"; type="application/json"`);
  appendLink(headers, `</api/openapi.yaml>; rel="service-desc"; type="application/openapi+yaml"`);
  appendLink(headers, `</api.html>; rel="service-doc"; type="text/html"`);
  appendLink(headers, `</sitemap.xml>; rel="sitemap"; type="application/xml"`);
  appendLink(headers, `</llms.txt>; rel="describedby"; type="text/plain"`);
  appendLink(headers, `</about.html>; rel="describedby"; type="text/html"`);
  appendLink(headers, `</skill.md>; rel="alternate"; type="text/markdown"`);
  if (url.pathname === "/" || url.pathname === "/index.html") {
    appendLink(headers, `</agent.md>; rel="alternate"; type="text/markdown"`);
  }
}

function withDiscoveryLinkHeaders(response, url) {
  const headers = new Headers(response.headers);
  appendDiscoveryLinkHeaders(headers, url);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function serveHomepageMarkdown(request, env, { noindex = false } = {}) {
  const body = await getStaticText(env, request.url, "./agent.md", { retain: true });
  if (body == null) return new Response("Markdown representation unavailable", { status: 503 });
  const headers = new Headers({
    "content-type": "text/markdown; charset=utf-8",
    "cache-control": "public, max-age=0, must-revalidate",
    vary: "Accept",
    "x-content-type-options": "nosniff",
    "x-frame-options": "SAMEORIGIN",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "geolocation=(), microphone=(), camera=(self), browsing-topics=()",
    "cross-origin-resource-policy": "same-origin",
  });
  if (noindex) headers.set("x-robots-tag", "noindex, nofollow, noarchive");
  appendDiscoveryLinkHeaders(headers, new URL(request.url));
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  return new Response(body, { status: 200, headers });
}

async function serveApiCatalog(request, env, { noindex = false } = {}) {
  const body = await getStaticText(env, request.url, "./.well-known/api-catalog.json", { retain: true });
  if (body == null) return new Response("Not found", { status: 404 });
  const headers = new Headers({
    "content-type": 'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"',
    "cache-control": "public, max-age=0, must-revalidate",
    "x-content-type-options": "nosniff",
    "x-frame-options": "SAMEORIGIN",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "geolocation=(), microphone=(), camera=(self), browsing-topics=()",
    "cross-origin-resource-policy": "same-origin",
  });
  if (noindex) headers.set("x-robots-tag", "noindex, nofollow, noarchive");
  appendLink(headers, `</api/openapi.yaml>; rel="service-desc"; type="application/openapi+yaml"`);
  appendLink(headers, `</api.html>; rel="service-doc"; type="text/html"`);
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  return new Response(body, { status: 200, headers });
}

function jsonAssetHeaders(contentType, { noindex = false, cacheControl = "public, max-age=300, must-revalidate", crossOrigin = false } = {}) {
  const headers = new Headers({
    "content-type": `${contentType}; charset=utf-8`,
    "cache-control": cacheControl,
    "x-content-type-options": "nosniff",
    "x-frame-options": "SAMEORIGIN",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "geolocation=(), microphone=(), camera=(self), browsing-topics=()",
    "cross-origin-resource-policy": crossOrigin ? "cross-origin" : "same-origin",
  });
  if (crossOrigin) headers.set("access-control-allow-origin", "*");
  if (noindex) headers.set("x-robots-tag", "noindex, nofollow, noarchive");
  return headers;
}

function serveOauthAuthorizationServerMetadata(request, env, { noindex = false } = {}) {
  const headers = jsonAssetHeaders("application/json", { noindex, crossOrigin: true });
  appendLink(headers, `</.well-known/jwks.json>; rel="alternate"; type="application/jwk-set+json"`);
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  return new Response(JSON.stringify(buildOAuthAuthorizationServerMetadata(request, env)), { status: 200, headers });
}

function serveOauthProtectedResourceMetadata(request, env, { noindex = false } = {}) {
  const headers = jsonAssetHeaders("application/json", { noindex, crossOrigin: true });
  appendLink(headers, `</.well-known/oauth-authorization-server>; rel="alternate"; type="application/json"`);
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  const resourcePath = new URL(request.url).pathname.slice("/.well-known/oauth-protected-resource".length);
  return new Response(JSON.stringify(buildOAuthProtectedResourceMetadata(request, env, resourcePath)), { status: 200, headers });
}

async function serveAgentCatalog(request, env, { noindex = false } = {}) {
  const body = await getStaticText(env, request.url, "/.well-known/ard.json", { retain: true });
  if (body == null) return new Response("Not found", { status: 404 });
  const headers = jsonAssetHeaders("application/json", { noindex, crossOrigin: true });
  appendLink(headers, `</.well-known/ard.json>; rel="ard"; type="application/json"`);
  return new Response(request.method === "HEAD" ? null : body, { status: 200, headers });
}

function servePersonalAgentMetadata(request, { noindex = false } = {}) {
  const headers = jsonAssetHeaders("application/json", { noindex, crossOrigin: true });
  const metadata = {
    protocol_version: "0.2",
    organization: { name: "Plate.hk", domain: new URL(request.url).hostname },
    web: {},
  };
  return new Response(request.method === "HEAD" ? null : JSON.stringify(metadata), { status: 200, headers });
}

function serveOauthJwks(request, env, { noindex = false } = {}) {
  const headers = jsonAssetHeaders("application/jwk-set+json", {
    noindex,
    cacheControl: "public, max-age=3600, must-revalidate",
    crossOrigin: true,
  });
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  return new Response(JSON.stringify(getOAuthJwksDocument(env)), { status: 200, headers });
}

function serveMcpServerCard(request, { noindex = false } = {}) {
  const headers = jsonAssetHeaders("application/json", { noindex, crossOrigin: true });
  appendLink(headers, `</mcp>; rel="alternate"; type="application/json"`);
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  return new Response(JSON.stringify(buildMcpServerCard(request)), { status: 200, headers });
}

function buildStagingRobotsTxt() {
  return [
    "User-agent: *",
    "Disallow: /",
  ].join("\n");
}

function buildEmptySitemapXml() {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>',
  ].join("");
}

async function serveAsset(request, env) {
  const url = new URL(request.url);
  let decodedPathname = "";
  try {
    decodedPathname = decodeURIComponent(url.pathname);
  } catch {
    return new Response("Not found", {
      status: 404,
      headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
    });
  }
  // Reject encoded separators and dot segments before asset routing. Bindings
  // and local adapters must not interpret a public API path as a private shard.
  if (/%(?:2f|5c|25)/i.test(url.pathname) || decodedPathname.includes("\\")
      || decodedPathname.split("/").some((part) => part === "." || part === "..")
      || decodedPathname === "/_market" || decodedPathname.startsWith("/_market/")) {
    return new Response("Not found", {
      status: 404,
      headers: {
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "x-robots-tag": "noindex, nofollow, noarchive",
      },
    });
  }
  if ((url.pathname === "/landing.html" || url.pathname === "/landing") && (request.method === "GET" || request.method === "HEAD")) {
    const destination=new URL("/",url);if(url.searchParams.get("lang")==="en")destination.searchParams.set("lang","en");
    return Response.redirect(destination.toString(),301);
  }
  const primaryHost = isPrimaryHost(url.hostname);
  const genericNoindex = !primaryHost;
  const isHome = url.pathname === "/" || url.pathname === "/index.html";
  if (primaryHost && isHome && (request.method === "GET" || request.method === "HEAD") && isMarkdownPreferred(request)) {
    return serveHomepageMarkdown(request, env);
  }
  if (url.pathname === "/.well-known/api-catalog" && (request.method === "GET" || request.method === "HEAD")) {
    return serveApiCatalog(request, env, { noindex: genericNoindex });
  }
  if ((url.pathname === "/.well-known/ard.json" || url.pathname === "/.well-known/ai-catalog.json")
      && (request.method === "GET" || request.method === "HEAD")) {
    return serveAgentCatalog(request, env, { noindex: genericNoindex });
  }
  if (url.pathname === "/.well-known/poppy.json" && (request.method === "GET" || request.method === "HEAD")) {
    return servePersonalAgentMetadata(request, { noindex: genericNoindex });
  }
  if ((url.pathname === "/.well-known/oauth-protected-resource"
      || url.pathname === "/.well-known/oauth-protected-resource/api/vision_plate")
      && (request.method === "GET" || request.method === "HEAD")) {
    return serveOauthProtectedResourceMetadata(request, env, { noindex: genericNoindex });
  }
  if (url.pathname === "/.well-known/oauth-authorization-server" && (request.method === "GET" || request.method === "HEAD")) {
    return serveOauthAuthorizationServerMetadata(request, env, { noindex: genericNoindex });
  }
  if (url.pathname === "/.well-known/jwks.json" && (request.method === "GET" || request.method === "HEAD")) {
    return serveOauthJwks(request, env, { noindex: genericNoindex });
  }
  if ((url.pathname === "/.well-known/mcp/server-card.json" || url.pathname === "/.well-known/mcp-server-card")
      && (request.method === "GET" || request.method === "HEAD")) {
    return serveMcpServerCard(request, { noindex: genericNoindex });
  }
  if (!primaryHost && url.pathname === "/robots.txt") {
    return new Response(buildStagingRobotsTxt(), {
      status: 200,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
        "x-robots-tag": "noindex, nofollow, noarchive",
      },
    });
  }
  if (!primaryHost && url.pathname === "/sitemap.xml") {
    return new Response(buildEmptySitemapXml(), {
      status: 200,
      headers: {
        "content-type": "application/xml; charset=utf-8",
        "cache-control": "no-store",
        "x-robots-tag": "noindex, nofollow, noarchive",
      },
    });
  }
  if (!env.ASSETS || typeof env.ASSETS.fetch !== "function") {
    return new Response("Static assets binding not configured", { status: 500 });
  }
  const response = await env.ASSETS.fetch(requestForHtmlAsset(request, url));
  const isResultFeed = ["/auction-results/feed.xml", "/auction-results/en/feed.xml"].includes(url.pathname);
  const isHandout = primaryHost && /^\/auction-sources\/td\/[a-f0-9]{64}\.pdf$/.test(url.pathname);
  if (!response.ok && !((isResultFeed || isHandout) && response.status === 304)) return response;
  const contentType = String(response.headers.get("content-type") || "").toLowerCase();
  let localizedHtml = null;
  if (request.method === "GET" && contentType.includes("text/html")
      && url.searchParams.get("lang") === "en" && ENGLISH_SEO_PAGES.has(url.pathname)) {
    const advertisedSize = Number(response.headers.get("content-length") || 0);
    if (advertisedSize > MAX_LOCALIZED_HTML_BYTES) return new Response("Localized page too large", { status: 500 });
    const html = await response.text();
    if (new TextEncoder().encode(html).length > MAX_LOCALIZED_HTML_BYTES) {
      return new Response("Localized page too large", { status: 500 });
    }
    localizedHtml = englishSeoHtml(html, url.pathname);
  }
  const isPublicDataJson = primaryHost
    && url.pathname.startsWith("/data/")
    && contentType.includes("application/json");
  const privateDecisionView = ["/plate.html", "/shortlist.html"].includes(url.pathname)
    || url.pathname === "/contact.html"
    || (url.pathname === "/discover.html" && url.searchParams.has("q"));
  const noindex = ((genericNoindex || privateDecisionView) && contentType.includes("text/html")) || isPublicDataJson;
  if (!primaryHost && contentType.includes("text/html")) {
    const rewritten = (localizedHtml ?? await response.text()).replaceAll("https://plate.hk", url.origin);
    const headers = securityHeadersForAsset(request, response, { noindex });
    if (url.pathname === "/contact.html") {
      headers.set("cache-control", "private, no-store");
      headers.set("referrer-policy", "no-referrer");
    }
    headers.delete("content-length");
    headers.delete("content-encoding");
    headers.delete("etag");
    if (url.pathname.endsWith(".md")) headers.set("content-type", "text/markdown; charset=utf-8");
    if (primaryHost) appendDiscoveryLinkHeaders(headers, url);
    if (isHome) headers.append("vary", "Accept");
    return new Response(rewritten, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
  const headers = securityHeadersForAsset(request, response, { noindex });
  if (isHandout && (contentType.startsWith("application/pdf") || response.status === 304)) {
    // Preserve the original download even if the optional canonical lookup is unavailable.
    const targets = await getStaticJson(env, request.url, "/data/auction-pdf-canonicals.json", { retain: true })
      .catch(() => null);
    const target = targets?.[url.pathname] ?? url.pathname;
    appendLink(headers, `<https://plate.hk${target}>; rel="canonical"`);
  }
  if (isResultFeed) {
    headers.set("content-type", "application/atom+xml; charset=utf-8");
    headers.set("cache-control", "public, max-age=300, must-revalidate");
  }
  if (localizedHtml !== null) {
    headers.delete("content-length");
    headers.delete("content-encoding");
    headers.delete("etag");
  }
  if (url.pathname === "/contact.html") {
    headers.set("cache-control", "private, no-store");
    headers.set("referrer-policy", "no-referrer");
  }
  if (primaryHost && privateDecisionView) headers.set("x-robots-tag", "noindex, follow");
  if (url.pathname.endsWith(".md")) headers.set("content-type", "text/markdown; charset=utf-8");
  if (primaryHost) appendDiscoveryLinkHeaders(headers, url);
  if (isHome) headers.append("vary", "Accept");
  return new Response(localizedHtml ?? response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (/%(?:2f|5c|25)/i.test(url.pathname)) {
      return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
    }
    if (url.hostname === "www.plate.hk" || url.hostname === "pvrm.hk" ||
        (url.hostname === "plate.hk" && url.protocol === "http:")) {
      const redirectUrl = new URL(request.url);
      redirectUrl.protocol = "https:";
      redirectUrl.host = "plate.hk";
      redirectUrl.port = "";
      return Response.redirect(redirectUrl.toString(), 301);
    }
    const canonicalHtmlRedirect = redirectToCanonicalHtml(request, url);
    if (canonicalHtmlRedirect) return canonicalHtmlRedirect;
    if (url.pathname === "/search" || url.pathname === "/search/") {
      const chineseForm = !url.searchParams.has("q") && url.searchParams.get("lang") === "zh-HK";
      if (["GET", "HEAD"].includes(request.method) && (url.pathname === "/search/" || chineseForm)) {
        url.pathname = "/search";
        if (chineseForm) url.searchParams.delete("lang");
        return Response.redirect(url, 301);
      }
      const response = await renderSearchResponse(request, env, url);
      const primaryHost = isPrimaryHost(url.hostname);
      const headers = securityHeadersForAsset(request, response, { noindex: !primaryHost });
      if (primaryHost && url.searchParams.has("q")) headers.set("x-robots-tag", "noindex, follow");
      if (primaryHost) appendDiscoveryLinkHeaders(headers, url);
      return new Response(response.body, { status: response.status, headers });
    }
    if (["/agent/claim", "/agent-claim", "/agent-claim.html"].includes(url.pathname)) {
      if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405, headers: { allow: "GET, HEAD", "cache-control": "no-store" } });
      // Fetch the clean asset path directly. Cloudflare redirects .html assets;
      // following that redirect must not bypass the claim page's privacy headers.
      const response = await env.ASSETS.fetch(new Request(new URL("/agent-claim", url), request));
      const headers = securityHeadersForAsset(request, response, { noindex: true });
      headers.set("cache-control", "private, no-store");
      headers.set("referrer-policy", "no-referrer");
      return new Response(response.body, { status: response.status, headers });
    }
    if (url.pathname.startsWith("/api/agent/")) return handleAgentRegistration(request, env);
    if (url.pathname.startsWith("/api/") || url.pathname === "/mcp") {
      try {
        const denied = await guardAgentRead(request, env);
        if (denied) return denied;
      } catch (error) {
        if (error instanceof ApiError) return handleApiError(error);
        return new Response('{"error":"agent_registration_unavailable"}', { status: 503, headers: { "content-type": "application/json", "cache-control": "no-store" } });
      }
    }
    if (url.pathname === "/api/contact/webhook") return handleContactWebhook(request,env);
    if (url.pathname.startsWith("/api/contact/")) return handleContactUnlock(request, env);
    if (url.pathname.startsWith("/api/")) {
      let response = await handleApiRequest(request, env);
      if (/^Bearer\s+phk_/i.test(request.headers.get("authorization") || "")) {
        const headers = new Headers(response.headers);
        headers.set("cache-control", "private, no-store");
        headers.append("vary", "Authorization");
        response = new Response(response.body, { status: response.status, statusText: response.statusText, headers });
      }
      return isPrimaryHost(url.hostname) ? withDiscoveryLinkHeaders(response, url) : response;
    }
    if (url.pathname === "/mcp") {
      const response = await handleMcpRequest(request, env);
      return isPrimaryHost(url.hostname) ? withDiscoveryLinkHeaders(response, url) : response;
    }
    return serveAsset(request, env);
  },
};
