import { BodyLimitError, readBoundedBytes as readBytes, readBoundedText as readText } from "../../lib/bounded-body.mjs";

export { discardBody } from "../../lib/bounded-body.mjs";

const ISOLATE_RATE_LIMITS = new Map();

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return apiJsonResponse(JSON.stringify(data), status, extraHeaders);
}

export function apiJsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-frame-options": "SAMEORIGIN",
      "referrer-policy": "strict-origin-when-cross-origin",
      "permissions-policy": "geolocation=(), microphone=(), camera=(), browsing-topics=()",
      "x-robots-tag": "noindex, nofollow, noarchive",
      "cross-origin-resource-policy": "same-origin",
      ...extraHeaders,
    },
  });
}

export function badRequest(code) {
  return jsonResponse({ error: code }, 400);
}

export function notFound(code = "not_found") {
  return jsonResponse({ error: code }, 404);
}

function methodNotAllowed() {
  return jsonResponse({ error: "method_not_allowed" }, 405);
}

function unsupportedMediaType() {
  return jsonResponse({ error: "unsupported_media_type" }, 415);
}

function tooManyRequests(code = "rate_limited", retryAfterSeconds = 60) {
  return jsonResponse({ error: code }, 429, {
    "retry-after": String(Math.max(1, Math.floor(retryAfterSeconds))),
  });
}

export function clientIp(request) {
  const forwarded = request.headers.get("cf-connecting-ip")
    || request.headers.get("x-forwarded-for")
    || "";
  if (!forwarded) return "unknown";
  return forwarded.split(",")[0].trim() || "unknown";
}

export function requireMethod(request, method) {
  if (request.method !== method) return methodNotAllowed();
  return null;
}

export function requireGetLike(request) {
  if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowed();
  return null;
}

export function requireJsonContentType(request) {
  const contentType = request.headers.get("content-type") || "";
  const mediaType = contentType.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "application/json") return unsupportedMediaType();
  return null;
}

export function requireFormUrlencodedContentType(request) {
  const contentType = request.headers.get("content-type") || "";
  const mediaType = contentType.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "application/x-www-form-urlencoded") return unsupportedMediaType();
  return null;
}

export function sameOriginError(request) {
  const current = new URL(request.url);
  const origin = (request.headers.get("origin") || "").trim();
  const referer = (request.headers.get("referer") || "").trim();
  const secFetchSite = (request.headers.get("sec-fetch-site") || "").trim().toLowerCase();
  const matches = (candidate) => {
    if (!candidate) return false;
    try {
      const url = new URL(candidate);
      return url.protocol === current.protocol && url.host === current.host;
    } catch {
      return false;
    }
  };
  if (origin && !matches(origin)) return jsonResponse({ error: "invalid_origin" }, 403);
  if (!origin && referer && !matches(referer)) return jsonResponse({ error: "invalid_origin" }, 403);
  if (!origin && !referer) return jsonResponse({ error: "origin_required" }, 403);
  if (secFetchSite && !["same-origin", "same-site", "none"].includes(secFetchSite)) {
    return jsonResponse({ error: "invalid_origin" }, 403);
  }
  return null;
}

async function readRequestBody(read, request, maxBytes) {
  try {
    return await read(request, maxBytes);
  } catch (error) {
    if (error instanceof BodyLimitError) throw new ApiError("payload_too_large", 413);
    throw error;
  }
}

export function readBoundedText(request, maxBytes) {
  return readRequestBody(readText, request, maxBytes);
}

export function readBoundedBytes(request, maxBytes) {
  return readRequestBody(readBytes, request, maxBytes);
}

export async function readJsonBody(request, maxBytes = 7 * 1024 * 1024) {
  const raw = await readBoundedText(request, maxBytes);
  if (!raw) throw new ApiError("empty_body", 400);
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ApiError("invalid_json", 400);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ApiError("invalid_json", 400);
  }
  return parsed;
}

export function enforcePageSize(endpointKey, pageSize, maxPageSize = 200) {
  const n = Number(pageSize);
  if (!Number.isInteger(n) || n < 1 || n > maxPageSize) {
    throw new ApiError("invalid_paging", 400, { endpoint: endpointKey, pageSize: n });
  }
}

export function enforceRateLimit(bucket, limit, windowSeconds) {
  const now = Date.now();
  const windowStart = now - windowSeconds * 1000;
  const current = (ISOLATE_RATE_LIMITS.get(bucket) || []).filter((ts) => ts >= windowStart);
  if (current.length >= limit) {
    const retryAfterMs = Math.max(1000, current[0] + windowSeconds * 1000 - now);
    throw new ApiError("rate_limited", 429, { bucket }, Math.ceil(retryAfterMs / 1000));
  }
  current.push(now);
  ISOLATE_RATE_LIMITS.set(bucket, current);
}

export function enforcePublicReadRateLimit(request, endpointKey, minuteLimit, hourLimit) {
  const ip = clientIp(request);
  enforceRateLimit(`public-read:${endpointKey}:minute:${ip}`, minuteLimit, 60);
  enforceRateLimit(`public-read:${endpointKey}:hour:${ip}`, hourLimit, 3600);
}

export class ApiError extends Error {
  constructor(code, status = 400, context = null, retryAfter = null) {
    super(code);
    this.code = code;
    this.status = status;
    this.context = context;
    this.retryAfter = retryAfter;
  }
}

export async function handleApiError(error) {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return tooManyRequests(error.code, error.retryAfter || 60);
    }
    return jsonResponse({ error: error.code }, error.status);
  }
  console.error("[worker-api]", error);
  return jsonResponse({ error: "server_error" }, 500);
}
