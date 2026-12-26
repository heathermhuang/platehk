export const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

export function reply(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { ...privateHeaders, ...headers } });
}

export class RequestError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

export function requireInput(condition, status = 422, code = 'invalid_input') {
  if (!condition) throw new RequestError(status, code);
}

export async function boundedBytes(request, limit) {
  const reader = request.body?.getReader();
  requireInput(reader);
  const buffer = new Uint8Array(limit);
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return buffer.subarray(0, length);
      if (length + value.length > limit) {
        await reader.cancel();
        throw new RequestError(413, 'too_large');
      }
      buffer.set(value, length);
      length += value.length;
    }
  } finally {
    reader.releaseLock();
  }
}

export async function readJson(request) {
  requireInput(request.headers.get('Content-Type')?.split(';')[0] === 'application/json', 415, 'unsupported_type');
  const bytes = await boundedBytes(request, 8192);
  let body;
  try { body = JSON.parse(new TextDecoder().decode(bytes)); } catch {}
  requireInput(body && typeof body === 'object' && !Array.isArray(body));
  return body;
}

export const nowSeconds = () => Math.floor(Date.now() / 1000);
export const token = () => Array.from(crypto.getRandomValues(new Uint8Array(32)),
  byte => byte.toString(16).padStart(2, '0')).join('');
export async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function cookie(request, name) {
  const value = request.headers.get('Cookie')?.split(/;\s*/).find(part => part.startsWith(name + '='))?.slice(name.length + 1);
  return /^[a-f0-9]{64}$/.test(value ?? '') ? value : null;
}

export const setCookie = (name, value, age) =>
  `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`;

export function markInput(value) {
  requireInput(typeof value === 'string' && value.length <= 40 && /^[A-Za-z0-9 \n]+(?:\/[A-Za-z0-9 \n]+)?$/.test(value));
  const display = value.trim().toUpperCase();
  const key = display.replace(/[ \n/]+/g, '');
  requireInput(/^[A-Z0-9]{1,16}$/.test(key));
  return { display, key };
}
