#!/usr/bin/env node
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import worker from "../cloudflare-worker/src/index.mjs";

const MIME_TYPES = new Map([
  [".css", "text/css; charset=utf-8"],
  [".csv", "text/csv; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".md", "text/markdown; charset=utf-8"],
  [".pdf", "application/pdf"],
  [".png", "image/png"],
  [".svg", "image/svg+xml; charset=utf-8"],
  [".txt", "text/plain; charset=utf-8"],
  [".webmanifest", "application/manifest+json; charset=utf-8"],
  [".webp", "image/webp"],
  [".xls", "application/vnd.ms-excel"],
  [".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  [".xml", "application/xml; charset=utf-8"],
  [".yaml", "application/yaml; charset=utf-8"],
  [".yml", "application/yaml; charset=utf-8"],
]);

function parseArgs(argv) {
  const args = {
    assets: ".tmp/cloudflare-public",
    host: "127.0.0.1",
    port: 8080,
  };
  for (let idx = 0; idx < argv.length; idx += 1) {
    const arg = argv[idx];
    if (arg === "--assets") args.assets = argv[++idx] || args.assets;
    else if (arg === "--host") args.host = argv[++idx] || args.host;
    else if (arg === "--port") args.port = Number(argv[++idx] || args.port);
  }
  return args;
}

function toAssetPath(root, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname || "/"); } catch { return null; }
  if (/%(?:2f|5c|25)/i.test(pathname) || decoded.includes("\\")
      || decoded.split("/").some((part) => part === "." || part === "..")) return null;
  const rootWithSep = root.endsWith(sep) ? root : `${root}${sep}`;
  const routes = decoded === "/"
    ? ["/index.html"]
    : decoded.endsWith("/")
      ? [`${decoded}index.html`]
      : extname(decoded)
        ? [decoded]
        : [`${decoded}.html`];
  for (const route of routes) {
    const withoutLeadingSlash = route.replace(/^\/+/, "");
    const candidate = resolve(root, normalize(withoutLeadingSlash));
    if (candidate !== root && !candidate.startsWith(rootWithSep)) return null;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function createAssetBinding(root) {
  return {
    async fetch(request) {
      const url = new URL(request.url);
      const path = toAssetPath(root, url.pathname);
      if (!path || !existsSync(path)) return new Response("Not found", { status: 404 });
      const stats = statSync(path);
      if (!stats.isFile()) return new Response("Not found", { status: 404 });
      const headers = new Headers({
        "content-length": String(stats.size),
        "content-type": MIME_TYPES.get(extname(path).toLowerCase()) || "application/octet-stream",
      });
      if (request.method === "HEAD") return new Response(null, { status: 200, headers });
      // Give Response a web stream directly. Node 22's conversion from an
      // async iterable can close its byte controller twice on cancellation.
      const body = ReadableStream.from(createReadStream(path));
      return new Response(body, { status: 200, headers });
    },
  };
}

function bodyForRequest(req) {
  if (req.method === "GET" || req.method === "HEAD") return undefined;
  // Let the Worker stop reading without destroying the socket before its response.
  return ReadableStream.from(req.iterator({ destroyOnReturn: false }));
}

async function writeNodeResponse(res, response, signal) {
  const headers = {};
  for (const [key, value] of response.headers) headers[key] = value;
  // This adapter serves HTTP. WebKit otherwise upgrades localhost assets to
  // HTTPS, which has no TLS listener. Preserve every other CSP directive.
  if (headers["content-security-policy"]) {
    headers["content-security-policy"] = headers["content-security-policy"]
      .split(";").map((directive) => directive.trim())
      .filter((directive) => directive !== "upgrade-insecure-requests").join("; ");
  }
  res.writeHead(response.status, response.statusText, headers);
  if (!response.body || res.req.method === "HEAD") {
    res.end();
    await response.body?.cancel();
    return;
  }
  const body = Readable.fromWeb(response.body);
  try {
    await pipeline(body, res, { signal });
  } catch (error) {
    if (signal.aborted && (error.code === "ABORT_ERR" || error.code === "ERR_STREAM_PREMATURE_CLOSE")) return;
    console.error("[local-worker-dev]", error);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const assetsRoot = resolve(process.cwd(), args.assets);
  if (!existsSync(join(assetsRoot, "index.html"))) {
    console.error(`Asset directory is missing index.html: ${assetsRoot}`);
    process.exit(1);
  }

  const env = {
    ...process.env,
    APP_ENV: process.env.APP_ENV || "local",
    ASSETS: createAssetBinding(assetsRoot),
  };
  const server = createServer(async (req, res) => {
    const client = new AbortController();
    res.once("close", () => {
      if (!res.writableFinished) client.abort();
    });
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || `${args.host}:${args.port}`}`);
      const request = new Request(url, {
        body: bodyForRequest(req),
        headers: req.headers,
        method: req.method,
        signal: client.signal,
        duplex: "half",
      });
      const response = await worker.fetch(request, env);
      if (res.destroyed) {
        await response.body?.cancel();
        return;
      }
      // An early rejection may leave bytes on the connection.
      if (!req.complete) res.setHeader("connection", "close");
      await writeNodeResponse(res, response, client.signal);
    } catch (error) {
      if (res.destroyed) return;
      console.error("[local-worker-dev]", error);
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end("Internal Server Error");
    }
  });

  server.listen(args.port, args.host, () => {
    console.log(`PVRM local Worker shim listening on http://${args.host}:${server.address().port}`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
