const RETAINED_ASSETS = new WeakMap();
const MAX_RETAINED_ENTRIES = 64;
const MAX_RETAINED_SOURCE_BYTES = 8 * 1024 * 1024;
const utf8 = new TextDecoder();

async function readStaticAsset(env, requestUrl, path, format, retain) {
  const origin = new URL(requestUrl).origin;
  const relativePath = String(path || "");
  const assetPath = relativePath.startsWith("./") ? `/${relativePath.slice(2)}` : relativePath;
  const assetUrl = new URL(assetPath, `${origin}/`).toString();
  const assets = env.ASSETS;
  let cache;
  if (retain) {
    cache = RETAINED_ASSETS.get(assets);
    if (!cache) {
      cache = { entries: new Map(), bytes: 0 };
      RETAINED_ASSETS.set(assets, cache);
    }
  }
  const key = `${format}::${assetUrl}`;
  const existing = cache?.entries.get(key);
  if (existing) {
    cache.entries.delete(key);
    cache.entries.set(key, existing);
    return existing.data;
  }

  const asset = await assets.fetch(new Request(assetUrl, { method: "GET" }));
  if (!asset.ok) return null;
  if (!cache) return asset[format]();

  const body = await asset.arrayBuffer();
  const text = utf8.decode(body);
  const data = format === "json" ? JSON.parse(text) : text;
  const bytes = body.byteLength;
  if (bytes <= MAX_RETAINED_SOURCE_BYTES && !cache.entries.has(key)) {
    while (cache.entries.size >= MAX_RETAINED_ENTRIES || cache.bytes + bytes > MAX_RETAINED_SOURCE_BYTES) {
      const oldest = cache.entries.keys().next().value;
      cache.bytes -= cache.entries.get(oldest).bytes;
      cache.entries.delete(oldest);
    }
    cache.entries.set(key, { data, bytes });
    cache.bytes += bytes;
  }
  return data;
}

export function getStaticJson(env, requestUrl, path, { retain = false } = {}) {
  return readStaticAsset(env, requestUrl, path, "json", retain);
}

export function getStaticText(env, requestUrl, path, { retain = false } = {}) {
  return readStaticAsset(env, requestUrl, path, "text", retain);
}
