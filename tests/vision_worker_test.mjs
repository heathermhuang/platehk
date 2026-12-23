import { plateWorkerModules } from "./fixtures/plate-worker.mjs";
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { handleApiRequest } from '../cloudflare-worker/src/api.mjs';
import { readJsonBody } from '../cloudflare-worker/src/http.mjs';
import { issueOAuthAccessToken } from '../cloudflare-worker/src/vision-auth.mjs';
import worker from '../cloudflare-worker/src/index.mjs';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

const allowedGuard = {
  idFromName: name => name,
  get: () => ({fetch: async () => Response.json({ok:true,id:crypto.randomUUID()})}),
};
const durableObjects = {VISION_GUARD:{className:'VisionGuard',useSQLite:true}};
let sequence = 0;
async function client(run, settings = {}) {
  const calls = [];
  const env = { VISION_GUARD: allowedGuard, APP_SECURITY_TOKEN_SECRET: 'fixture-signing-secret-at-least-32-bytes', VISION_PROVIDER: 'workers_ai', AI: { async run(...args) { calls.push(args); return run(...args); } }, ...settings };
  const headers = { origin: 'https://plate.test', 'user-agent': 'vision-regression', 'cf-connecting-ip': `192.0.2.${++sequence}` };
  const session = await handleApiRequest(new Request('https://plate.test/api/vision_session', { headers }), env, {});
  const { token } = await session.json();
  headers.cookie = session.headers.get('set-cookie').split(';')[0];
  headers['content-type'] = 'application/json';
  return { calls, post: (body = {}, extraHeaders = {}, signal) => handleApiRequest(new Request('https://plate.test/api/vision_plate', {
    method: 'POST', signal, headers: { ...headers, 'x-vision-token': body.vision_token ?? token, ...extraHeaders }, body: JSON.stringify({ image_data_url: 'data:image/jpeg;base64,/9j/2Q==', vision_token: token, lang: 'en', ...body }),
  }), env, {}) };
}
const result = (value) => ({ choices: [{ message: { content: `\`\`\`json\n${JSON.stringify(value)}\n\`\`\`` } }] });

test('native vision returns normalized plate with bounded image inference', async () => {
  const c = await client(() => result({ plate: 'AA 88', confidence: .99, plate_type: 'hong_kong', is_hong_kong_plate: true }));
  const r = await c.post(); assert.equal(r.status, 200); const data = await r.json();
  assert.equal(data.plate, 'AA88'); assert.equal(data.model, '@cf/qwen/qwen3.8-27b');
  const [model, input, options] = c.calls[0]; assert.equal(model, data.model);
  assert.equal(input.messages[0].content[1].image_url.url, 'data:image/jpeg;base64,/9j/2Q==');
  assert.equal(input.max_completion_tokens, 384); assert.equal(input.stream, false); assert.equal(input.store, false); assert.ok(options.signal instanceof AbortSignal);
});
test('native vision converts fractional seconds to a valid integer timer', async (t) => {
  const observed = [];
  const realTimeout = AbortSignal.timeout;
  t.mock.method(Date, 'now', () => 1786300000000);
  t.mock.method(AbortSignal, 'timeout', milliseconds => {
    observed.push(milliseconds);
    return realTimeout(milliseconds);
  });
  const c = await client(() => result({ plate: 'AA88' }), {
    OPENAI_TIMEOUT_SECONDS: '5.1255',
    CLOUDFLARE_VISION_MODEL: 'fixture-native-override',
    OPENAI_BASE_URL: 'unused-by-native',
  });
  const response = await c.post();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).model, 'fixture-native-override');
  assert.deepEqual(observed, [5125]);
});
test('native vision preserves Macau and Mainland exclusion', async () => {
  for (const [plate, plate_type] of [['MA-12-34', 'macau'], ['粤Z1234港', 'mainland_china']]) {
    const c = await client(() => result({ plate, plate_type, is_hong_kong_plate: false }));
    const data = await (await c.post()).json(); assert.equal(data.plate, ''); assert.equal(data.confidence, 0); assert.equal(data.ignored_plate_type, plate_type);
  }
});
test('session and origin checks run before native inference', async () => {
  const c = await client(() => { throw Error('must not run'); });
  assert.equal((await c.post({ vision_token: 'invalid' })).status, 403);
  assert.equal((await c.post({}, { origin: 'https://other.test' })).status, 403);
  assert.equal(c.calls.length, 0);
});
test('invalid and oversized uploads never invoke inference', async () => {
  const c = await client(() => { throw Error('must not run'); });
  assert.equal((await c.post({ image_data_url: 'data:text/html;base64,AAAA' })).status, 400);
  const data = `data:image/jpeg;base64,${Buffer.alloc(5 * 1024 * 1024 + 1).toString('base64')}`;
  assert.equal((await c.post({ image_data_url: data })).status, 400); assert.equal(c.calls.length, 0);
});
test('provider failure returns a retryable error without exposing upstream details', async () => {
  const c = await client(() => { throw Error('private provider details'); });
  const r = await c.post(); assert.equal(r.status, 502); assert.deepEqual(await r.json(), { error: 'vision_upstream_error' });
});
test('one scan recovers from a transient native timeout or capacity failure', async () => {
  for (const code of [3007, 3040]) {
    let attempts = 0;
    const c = await client(() => {
      if (++attempts === 1) throw Object.assign(new Error('private provider details'), { code });
      return result({ plate: 'AA88', confidence: .99, is_hong_kong_plate: true });
    });
    const response = await c.post();
    assert.equal(response.status, 200);
    assert.equal((await response.json()).plate, 'AA88');
    assert.equal(attempts, 2);
  }
});
test('transient inference failure is bounded to two attempts and sanitized diagnostics', async () => {
  const originalWarn = console.warn;
  const diagnostics = [];
  console.warn = (...args) => diagnostics.push(args.join(' '));
  try {
    const c = await client(() => { throw Object.assign(new Error('private provider details'), { code: 3007 }); });
    const response = await c.post();
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: 'vision_upstream_error' });
    assert.equal(c.calls.length, 2);
    assert.match(diagnostics.join('\n'), /3007/);
    assert.match(diagnostics.join('\n'), /"provider":"workers_ai"/);
    assert.doesNotMatch(diagnostics.join('\n'), /private provider details|base64|fixture-signing-secret-at-least-32-bytes|fixture-token/);
  } finally { console.warn = originalWarn; }
});
test('malformed inference output gets one recovery attempt, while valid non-HK output is final', async () => {
  let attempts = 0;
  const c = await client(() => ++attempts === 1 ? { response: '{"plate":' }
    : result({ plate: 'MA-12-34', plate_type: 'macau', is_hong_kong_plate: false }));
  const response = await c.post();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).ignored_plate_type, 'macau');
  assert.equal(attempts, 2);
});
test('permanent native failures and an aborted client never trigger inference replay', async () => {
  for (const code of [3006, 3036, 3042]) {
    const c = await client(() => { throw Object.assign(new Error('private provider details'), { code }); });
    assert.equal((await c.post()).status, 502);
    assert.equal(c.calls.length, 1);
  }
  const controller = new AbortController();
  const c = await client(() => { controller.abort(); throw Object.assign(new Error('request ended'), { code: 3007 }); });
  assert.equal((await c.post({}, {}, controller.signal)).status, 502);
  assert.equal(c.calls.length, 1);
});
test('an exhausted overall inference deadline prevents a second provider request', async () => {
  const originalNow = Date.now;
  const started = originalNow();
  try {
    const c = await client(() => { Date.now = () => started + 30_001; throw Object.assign(new Error('late timeout'), { code: 3007 }); });
    assert.equal((await c.post()).status, 502);
    assert.equal(c.calls.length, 1);
  } finally { Date.now = originalNow; }
});
test('empty and malformed provider output return clear errors', async () => {
  for (const [output, error] of [[{}, 'vision_empty_output'], ...['not JSON', 'null', '[]'].map(response => [{ response }, 'vision_invalid_output'])]) {
    const c = await client(() => output); const r = await c.post(); assert.equal(r.status, 502); assert.deepEqual(await r.json(), { error });
  }
});
test('unusable model confidence is zero rather than null', async () => {
  const c = await client(() => result({ plate: 'AA88', confidence: 'not numeric', is_hong_kong_plate: true }));
  assert.equal((await (await c.post()).json()).confidence, 0);
});

test('explicit OpenAI deployments retain Responses API compatibility', async () => {
  const original = globalThis.fetch;
  const env = { VISION_GUARD: allowedGuard, APP_SECURITY_TOKEN_SECRET: 'fixture-signing-secret-at-least-32-bytes', OPENAI_API_KEY: 'test-only-provider-key' };
  const headers = { origin: 'https://plate.test', 'user-agent': 'vision-regression', 'cf-connecting-ip': `192.0.2.${++sequence}` };
  const session = await handleApiRequest(new Request('https://plate.test/api/vision_session', { headers }), env, {});
  const { token } = await session.json(); headers.cookie = session.headers.get('set-cookie').split(';')[0]; headers['content-type'] = 'application/json'; headers['x-vision-token'] = token;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/responses'); assert.equal(JSON.parse(init.body).max_output_tokens, 190);
    return Response.json({ output_text: JSON.stringify({ plate: 'AA88', confidence: .9, is_hong_kong_plate: true }) });
  };
  try {
    const r = await handleApiRequest(new Request('https://plate.test/api/vision_plate', { method: 'POST', headers, body: JSON.stringify({ image_data_url: 'data:image/jpeg;base64,/9j/2Q==', vision_token: token }) }), env, {});
    assert.equal(r.status, 200); assert.equal((await r.json()).plate, 'AA88');
  } finally { globalThis.fetch = original; }
});

test('OpenAI uses one timeout policy for overrides and invalid timer settings', async (t) => {
  const delays = [];
  const realTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback, milliseconds, ...args) => {
    delays.push(milliseconds);
    return realTimeout(callback, milliseconds, ...args);
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(options.redirect, 'manual');
    assert.equal(JSON.parse(options.body).model, 'fixture-openai-override');
    return Response.json({ output_text: JSON.stringify({ plate: 'AA88' }) });
  });
  for (const [value, milliseconds] of [
    ['7', 7000], ['0.0001', 5000], ['0', 20000], ['invalid', 20000],
    ['Infinity', 20000], ['2147484', 20000],
  ]) {
    const c = await client(() => assert.fail('native binding selected for OpenAI'), {
      VISION_PROVIDER: 'openai',
      OPENAI_API_KEY: 'fixture-provider-key',
      OPENAI_TIMEOUT_SECONDS: value,
      OPENAI_VISION_MODEL: 'fixture-openai-override',
    });
    const response = await c.post();
    assert.equal(response.status, 200, value);
    assert.equal(delays.at(-1), milliseconds, value);
  }
});

test('OpenAI transport and envelope failures return 502 with sanitized diagnostics', async (t) => {
  const privateDetail = 'fixture provider body or error detail';
  const diagnostics = [];
  t.mock.method(console, 'warn', (...args) => diagnostics.push(args));
  t.mock.method(console, 'error', (...args) => diagnostics.push(args));
  const realTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) =>
    realTimeout(callback, delay === 20000 ? 1 : delay, ...args));
  const c = await client(() => assert.fail('native binding selected for OpenAI'), {
    VISION_PROVIDER: 'openai', OPENAI_API_KEY: 'fixture-provider-key',
  });
  const cases = [
    ['transport', undefined, () => { throw new Error(privateDetail); }],
    ['timeout', undefined, ({ signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error(privateDetail)), { once: true });
    })],
    ['response_body', 200, () => new Response(new ReadableStream({
      start(controller) { controller.error(new Error(privateDetail)); },
    }))],
    ['http_status', 503, () => new Response(privateDetail, { status: 503 })],
    ['invalid_json', 200, () => new Response(privateDetail)],
    ['invalid_response', 200, () => Response.json({ output: { message: privateDetail } })],
  ];
  let calls = 0;
  let reply;
  t.mock.method(globalThis, 'fetch', async (_url, options) => { calls++; return reply(options); });
  for (const [reason, status, fixture] of cases) {
    reply = fixture;
    const response = await c.post();
    assert.equal(response.status, 502, reason);
    assert.deepEqual(await response.json(), { error: 'vision_upstream_error' });
    const expected = { event: 'inference_failed', provider: 'openai', reason };
    if (status !== undefined) expected.upstream_status = status;
    assert.deepEqual(diagnostics.at(-1), ['[vision_plate]', JSON.stringify(expected)]);
  }
  assert.equal(calls, cases.length);
  assert.equal(diagnostics.length, cases.length);
  assert.doesNotMatch(diagnostics.flat().join(' '), /fixture provider|fixture-provider-key|base64/);
});

test('OpenAI structured output and empty OCR text keep their existing result contract', async (t) => {
  const c = await client(() => assert.fail('native binding selected for OpenAI'), {
    VISION_PROVIDER: 'openai', OPENAI_API_KEY: 'fixture-provider-key',
  });
  let providerOutput = { output: [
    { type: 'reasoning' },
    { type: 'message', content: [{ type: 'output_text', text: '{"plate":"AA 88","confidence":0.87}' }] },
  ] };
  t.mock.method(globalThis, 'fetch', async () => Response.json(providerOutput));
  const result = await c.post();
  assert.equal(result.status, 200);
  assert.equal((await result.json()).plate, 'AA88');
  providerOutput = {};
  const empty = await c.post();
  assert.equal(empty.status, 502);
  assert.deepEqual(await empty.json(), { error: 'vision_empty_output' });
});

test('OpenAI skips pre-cancelled requests and cancels inference response-body reads', async (t) => {
  const c = await client(() => assert.fail('native binding selected for OpenAI'), {
    VISION_PROVIDER: 'openai', OPENAI_API_KEY: 'fixture-provider-key',
  });
  const diagnostics = [];
  t.mock.method(console, 'warn', (_tag, data) => diagnostics.push(JSON.parse(data)));
  const reading = Promise.withResolvers();
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
    calls++;
    return new Response(new ReadableStream({
      pull(controller) {
        reading.resolve();
        return new Promise(resolve => {
          signal.addEventListener('abort', () => {
            controller.error(signal.reason);
            resolve();
          }, { once: true });
        });
      },
    }, {highWaterMark: 0}));
  });
  const alreadyAborted = await c.post({}, {}, AbortSignal.abort());
  assert.equal(alreadyAborted.status, 502);
  assert.equal(calls, 0);
  assert.equal(diagnostics.at(-1).reason, 'aborted');

  const controller = new AbortController();
  const pending = c.post({}, {}, controller.signal);
  await Promise.race([reading.promise, pending.then(() => assert.fail('OCR finished before reading its response body'))]);
  controller.abort();
  const response = await pending;
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: 'vision_upstream_error' });
  assert.equal(calls, 1);
  assert.deepEqual(diagnostics.at(-1), {
    event: 'inference_failed', provider: 'openai', reason: 'aborted', upstream_status: 200,
  });
});

// A zero-buffer source makes consumption/cancellation observable without relying
// on Content-Length or replacing the application reader/authentication boundary.
function streamedRequest(path, chunks, headers = {}) {
  const observed = { bytes: 0, cancelled: false };
  let position = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (position === chunks.length) { controller.close(); return; }
      const chunk = chunks[position++];
      observed.bytes += chunk.byteLength;
      controller.enqueue(chunk);
    },
    cancel() { observed.cancelled = true; },
  }, { highWaterMark: 0 });
  const request = new Request(`https://plate.test${path}`, {
    method: 'POST', body, duplex: 'half', headers,
  });
  return { request, observed };
}
const encode = value => new TextEncoder().encode(value);
const repeatedChunks = (size, count) => Array.from({ length: count }, () => new Uint8Array(size).fill(32));

test('JSON byte limit cancels headerless and understated streams at the first overflowing chunk', async () => {
  for (const headers of [{}, { 'content-length': '1' }]) {
    const { request, observed } = streamedRequest('/api/vision_plate', repeatedChunks(16, 6), headers);
    await assert.rejects(readJsonBody(request, 32), error => error.code === 'payload_too_large' && error.status === 413);
    assert.equal(observed.bytes, 48);
    assert.equal(observed.cancelled, true);
  }
});

test('JSON limits count UTF-8 bytes and preserve multibyte text split across chunks', async () => {
  const bytes = encode('{"plate":"香港"}');
  const exact = streamedRequest('/api/vision_plate', [bytes.slice(0, 11), bytes.slice(11)]);
  assert.deepEqual(await readJsonBody(exact.request, bytes.length), { plate: '香港' });
  const over = streamedRequest('/api/vision_plate', [bytes]);
  await assert.rejects(readJsonBody(over.request, bytes.length - 1), error => error.status === 413);
});

test('oversized advertised body is cancelled without consuming a chunk', async () => {
  const { request, observed } = streamedRequest('/api/vision_plate', repeatedChunks(16, 6), { 'content-length': '96' });
  await assert.rejects(readJsonBody(request, 32), error => error.status === 413);
  assert.equal(observed.bytes, 0);
  assert.equal(observed.cancelled, true);
});

test('MCP cancels oversized streams and preserves ordinary public tool requests', async () => {
  const { request, observed } = streamedRequest('/mcp', repeatedChunks(16384, 8), { 'content-type': 'application/json' });
  const rejected = await worker.fetch(request, {}, {});
  assert.equal(rejected.status, 413);
  assert.equal(observed.bytes, 65536 + 16384);
  assert.equal(observed.cancelled, true);
  const accepted = await worker.fetch(new Request('https://plate.test/mcp', {
    method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    headers: { 'content-type': 'application/json' },
  }), {}, {});
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).result.tools.length, 4);
});

test('invalid OCR bearer is rejected before the request stream is consumed', async () => {
  const { request, observed } = streamedRequest('/api/vision_plate', repeatedChunks(1024, 4), {
    'content-type': 'application/json', authorization: 'Bearer invalid', 'cf-connecting-ip': '192.0.2.190',
  });
  const response = await handleApiRequest(request, { VISION_GUARD: allowedGuard, VISION_PROVIDER: 'workers_ai', AI: { run() { assert.fail('must not infer'); } } }, {});
  assert.equal(response.status, 403);
  assert.equal(observed.bytes, 0);
});

test('invalid bearer attempts cannot bypass the pre-authentication OCR IP limit', async () => {
  for (let attempt = 0; attempt < 180; attempt++) {
    const response = await handleApiRequest(new Request('https://plate.test/api/vision_plate', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer invalid', 'cf-connecting-ip': '192.0.2.191' }, body: '{}',
    }), {VISION_GUARD:allowedGuard}, {});
    assert.equal(response.status, 403);
  }
  const { request, observed } = streamedRequest('/api/vision_plate', repeatedChunks(1024, 4), {
    'content-type': 'application/json', authorization: 'Bearer invalid', 'cf-connecting-ip': '192.0.2.191',
  });
  assert.equal((await handleApiRequest(request, {}, {})).status, 429);
  assert.equal(observed.bytes, 0);
});

let oauthFixture;
async function oauth() {
  if (!oauthFixture) {
    const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    const privateJwk = { ...await crypto.subtle.exportKey('jwk', pair.privateKey), kid: 'fixture' };
    const publicJwk = { ...await crypto.subtle.exportKey('jwk', pair.publicKey), kid: 'fixture' };
    const client = { client_id: 'fixture-client', client_secret: 'fixture-secret', scopes: ['vision:ocr'], token_ttl_seconds: 300 };
    const env = { VISION_GUARD:allowedGuard, OAUTH_ISSUER: 'https://plate.test', OAUTH_JWT_PRIVATE_JWK: JSON.stringify(privateJwk), OAUTH_JWKS_JSON: JSON.stringify({ keys: [publicJwk] }), OAUTH_CLIENTS_JSON: JSON.stringify({ [client.client_id]: client }) };
    const issued = await issueOAuthAccessToken(new Request('https://plate.test/api/oauth/token'), env, client);
    oauthFixture = { env, token: issued.access_token };
  }
  return oauthFixture;
}

test('approved OAuth OCR still reaches inference and oversized streams are cancelled', async () => {
  const { env, token } = await oauth();
  let calls = 0;
  const runtime = { ...env, VISION_PROVIDER: 'workers_ai', AI: { async run() { calls++; return result({ plate: 'AA88', confidence: 1 }); } } };
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'cf-connecting-ip': '192.0.2.192' };
  const response = await handleApiRequest(new Request('https://plate.test/api/vision_plate', {
    method: 'POST', headers, body: JSON.stringify({ image_data_url: 'data:image/jpeg;base64,/9j/2Q==' }),
  }), runtime, {});
  assert.equal(response.status, 200);
  assert.equal(calls, 1);
  const { request, observed } = streamedRequest('/api/vision_plate', repeatedChunks(1024 * 1024, 10), headers);
  assert.equal((await handleApiRequest(request, runtime, {})).status, 413);
  assert.equal(observed.bytes, 8 * 1024 * 1024);
  assert.equal(observed.cancelled, true);
  assert.equal(calls, 1);
});

test('OAuth form ingestion is byte-bounded while legitimate token issuance works', async () => {
  const { env } = await oauth();
  const { request, observed } = streamedRequest('/api/oauth/token', repeatedChunks(4096, 8), { 'content-type': 'application/x-www-form-urlencoded' });
  assert.equal((await handleApiRequest(request, env, {})).status, 413);
  assert.equal(observed.bytes, 12288);
  assert.equal(observed.cancelled, true);
  const response = await handleApiRequest(new Request('https://plate.test/api/oauth/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: 'fixture-client', client_secret: 'fixture-secret' }),
  }), env, {});
  assert.equal(response.status, 200);
  assert.equal((await response.json()).token_type, 'Bearer');
});

test('Workers runtime preserves body rejection and legitimate MCP behavior', async () => {
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: plateWorkerModules, durableObjects,
    compatibilityDate: '2026-03-24', compatibilityFlags: ['nodejs_compat'],
  }));
  try {
    const oversized = await mf.dispatchFetch('https://plate.test/mcp', {
      method: 'POST', body: ' '.repeat(65537), headers: { 'content-type': 'application/json' },
    });
    assert.equal(oversized.status, 413);
    const invalid = await mf.dispatchFetch('https://plate.test/api/vision_plate', {
      method: 'POST', body: 'not JSON', headers: { 'content-type': 'application/json', authorization: 'Bearer invalid' },
    });
    assert.equal(invalid.status, 403);
    const legitimate = await mf.dispatchFetch('https://plate.test/mcp', {
      method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(legitimate.status, 200);
    assert.equal((await legitimate.json()).result.tools.length, 4);
  } finally { await mf.dispose(); }
});

test('native Workerd sends OpenAI OCR only to the configured endpoint and rejects redirect responses', async () => {
  const { unstable_readConfig } = await import('wrangler');
  const config = unstable_readConfig({config: fileURLToPath(new URL('../wrangler.jsonc', import.meta.url))});
  const calls = [];
  let redirect = false;
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: plateWorkerModules, durableObjects,
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    bindings: {
      VISION_PROVIDER: 'openai', OPENAI_API_KEY: 'fixture-openai-key',
      APP_SECURITY_TOKEN_SECRET: 'fixture-signing-secret-at-least-32-bytes',
    },
    outboundService(request) {
      calls.push(request.url);
      assert.equal(request.url, 'https://api.openai.com/v1/responses');
      assert.equal(request.method, 'POST');
      assert.equal(request.headers.get('authorization'), 'Bearer fixture-openai-key');
      return redirect
        ? new Response('unused redirect body', {status: 307, headers: {location: 'https://redirect.invalid'}})
        : Response.json({output_text: '{"plate":"AB1234","confidence":1}'});
    },
  }));
  try {
    const origin = 'https://plate.test';
    const headers = {origin, 'user-agent': 'fixture-workerd-ocr', 'cf-connecting-ip': '192.0.2.87'};
    const session = await mf.dispatchFetch(origin + '/api/vision_session', {headers});
    assert.equal(session.status, 200);
    const {token} = await session.json();
    const post = () => mf.dispatchFetch(origin + '/api/vision_plate', {
      method: 'POST',
      headers: {
        ...headers, 'content-type': 'application/json', 'x-vision-token': token,
        cookie: session.headers.get('set-cookie').split(';', 1)[0],
      },
      body: JSON.stringify({image_data_url: 'data:image/jpeg;base64,/9j/2Q=='}),
    });
    const success = await post();
    assert.equal(success.status, 200);
    assert.equal((await success.json()).plate, 'AB1234');

    redirect = true;
    const rejected = await post();
    assert.equal(rejected.status, 502);
    assert.deepEqual(await rejected.json(), {error: 'vision_upstream_error'});
    assert.deepEqual(calls, Array(2).fill('https://api.openai.com/v1/responses'));
  } finally { await mf.dispose(); }
});

test('unavailable or exhausted admission blocks paid calls before inference', async () => {
  const blocked = await client(() => result({plate:'AB88'}), {VISION_GUARD:{
    idFromName:key=>key,
    get:key=>({fetch:async()=>key==='vision:daily'
      ? Response.json({error:'vision_budget_exhausted'}, {status:429,headers:{'retry-after':'600'}})
      : Response.json({ok:true})}),
  }});
  const response = await blocked.post();
  assert.equal(response.status,429);
  assert.equal(response.headers.get('retry-after'),'600');
  assert.equal(blocked.calls.length,0);
  const missing = await handleApiRequest(new Request('https://plate.test/api/vision_session',{headers:{origin:'https://plate.test'}}), {
    APP_SECURITY_TOKEN_SECRET:'fixture-signing-secret-at-least-32-bytes',
  });
  assert.equal(missing.status,503);
});

test('every transient OCR retry must reserve separately', async () => {
  let attempts=0;
  const c=await client(()=>{throw Object.assign(new Error('temporary'),{code:3007});}, {
    VISION_GUARD:{idFromName:key=>key,get:key=>({fetch:async req=>{
      if(key!=='vision:daily')return Response.json({ok:true});
      assert.equal((await req.json()).action,'reserve');
      return ++attempts===1 ? Response.json({id:crypto.randomUUID()}) : Response.json({}, {status:429});
    }})},
  });
  assert.equal((await c.post()).status,429);
  assert.equal(attempts,2);
  assert.equal(c.calls.length,1);
});

test('OAuth IP and client quotas are enforced before token issuance',async()=>{
  const {env}=await oauth();
  const seen=[];
  const guards={idFromName:key=>key,get:key=>({fetch:async req=>{
    const data=await req.json();
    assert.equal(JSON.stringify(data).includes('fixture-'),false);
    assert.equal(key.includes('fixture-'),false);
    seen.push(data.bucket);
    return data.bucket==='tokenClient' ? Response.json({},{status:429}) : Response.json({ok:true});
  }})};
  for (const basic of [true,false]) {
    const headers={'content-type':'application/x-www-form-urlencoded','cf-connecting-ip':'192.0.2.144'};
    const body=new URLSearchParams({grant_type:'client_credentials'});
    if(basic) headers.authorization='Basic '+btoa('fixture-client:fixture-secret');
    else {body.set('client_id','fixture-client');body.set('client_secret','fixture-secret');}
    const r=await handleApiRequest(new Request('https://plate.test/api/oauth/token',{method:'POST',headers,body}),{...env,VISION_GUARD:guards});
    assert.equal(r.status,429);
  }
  assert.deepEqual(seen,['tokenIp','tokenClient','tokenIp','tokenClient']);
});
