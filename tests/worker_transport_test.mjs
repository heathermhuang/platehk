import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { unstable_readConfig } from "wrangler";
import { plateWorkerModules } from "./fixtures/plate-worker.mjs";

const root = new URL("../", import.meta.url);
const fixture = new URL("./fixtures/ocr-disconnect.mjs", import.meta.url);
const entry = new URL("cloudflare-worker/src/index.mjs", root);
const bindings = {
  APP_SECURITY_TOKEN_SECRET: "fixture-signing-secret-for-ocr-disconnect",
  OPENAI_API_KEY: "fixture-provider-key",
};

async function waitForProvider(origin, provider, event) {
  const deadline = AbortSignal.timeout(5000);
  do {
    const response = await fetch(`${origin}/fixture/ocr-disconnect`, { signal: deadline });
    assert.equal(response.status, 200);
    if ((await response.json())[provider][event]) return;
    await delay(20);
  } while (!deadline.aborted);
  assert.fail(`${provider} never reported ${event}`);
}

async function exerciseDisconnect(origin, closeClient) {
  const headers = { origin, "user-agent": "ocr-disconnect-test" };
  const session = await fetch(`${origin}/api/vision_session`, { headers });
  assert.equal(session.status, 200);
  const cookie = session.headers.get("set-cookie").split(";")[0];
  const { token } = await session.json();
  const body = JSON.stringify({ image_data_url: "data:image/jpeg;base64,/9j/2Q==" });

  for (const provider of ["workers_ai", "openai"]) {
    const connection = request(`${origin}/api/vision_plate?fixture-provider=${provider}`, {
      method: "POST",
      headers: {
        ...headers, cookie, "x-vision-token": token, "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
      },
    });
    connection.on("error", () => {});
    connection.end(body);
    try {
      await waitForProvider(origin, provider, "started");
      closeClient(connection);
      await waitForProvider(origin, provider, "aborted");
    } finally {
      connection.destroy();
    }
  }

  const states = await (await fetch(`${origin}/fixture/ocr-disconnect`)).json();
  assert.deepEqual(states, {
    openai: { started: 1, aborted: 1 },
    workers_ai: { started: 1, aborted: 1 },
  });
  assert.equal((await fetch(`${origin}/api/health`)).status, 200);
}

async function launchLocalWorker(t, preload = "") {
  const assets = await mkdtemp(join(tmpdir(), "platehk-ocr-test-"));
  t.after(() => rm(assets, { recursive: true, force: true }));
  await writeFile(join(assets, "index.html"), "<html></html>");
  const launcher = fileURLToPath(new URL("scripts/local_worker_dev.mjs", root));
  const imports = preload ? ["--import", `data:text/javascript,${encodeURIComponent(preload)}`] : [];
  const child = spawn(process.execPath, [
    ...imports, launcher, "--port", "0", "--assets", assets,
  ], { env: bindings });
  const closed = once(child, "close");
  t.after(async () => { child.kill("SIGTERM"); await closed; });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  const lines = createInterface({ input: child.stdout });
  t.after(() => lines.close());
  const [line] = await once(lines, "line", { signal: AbortSignal.timeout(5000) });
  const origin = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(origin, line);
  return { origin, stderr: () => stderr };
}

test("Node launcher forwards a client disconnect to both OCR providers", async (t) => {
  const preload = [
    `import worker from ${JSON.stringify(entry.href)};`,
    `import { installOcrDisconnectProbe } from ${JSON.stringify(fixture.href)};`,
    "installOcrDisconnectProbe(worker);",
  ].join("\n");
  const { origin, stderr } = await launchLocalWorker(t, preload);
  await exerciseDisconnect(origin, connection => connection.destroy());
  assert.doesNotMatch(stderr(), /\[local-worker-dev\]/);
});

test("Node launcher runs Worker authentication and byte limits before an upload finishes", async (t) => {
  const { origin, stderr } = await launchLocalWorker(t);
  const requests = [
    {
      path: "/api/vision_plate", headers: { authorization: "Bearer invalid", "content-length": 1024 },
      status: 403, json: { error: "oauth_token_invalid" },
    },
    { path: "/mcp", headers: { "content-length": 65_537 }, status: 413 },
    { path: "/mcp", headers: { "transfer-encoding": "chunked" }, chunk: "x".repeat(65_537), status: 413 },
  ];
  for (const { path, headers, chunk, status, json } of requests) {
    const outgoing = request(origin + path, {
      method: "POST",
      headers: { "content-type": "application/json", connection: "keep-alive", ...headers },
    });
    outgoing.on("error", () => {});
    const incoming = once(outgoing, "response", { signal: AbortSignal.timeout(5000) });
    try {
      outgoing.flushHeaders();
      if (chunk) outgoing.write(chunk);
      const [response] = await incoming;
      assert.equal(response.statusCode, status);
      assert.equal(response.headers.connection, "close");
      response.setEncoding("utf8");
      let body = "";
      for await (const part of response) body += part;
      assert.deepEqual(JSON.parse(body), json ?? {
        jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large" },
      });
    } finally {
      outgoing.destroy();
    }
  }

  const validBody = Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: "工具", method: "tools/list" }));
  const boundary = validBody.indexOf(Buffer.from("工具")) + 1;
  const healthy = await fetch(`${origin}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: ReadableStream.from([validBody.subarray(0, boundary), validBody.subarray(boundary)]),
    duplex: "half",
  });
  assert.equal(healthy.status, 200);
  const result = await healthy.json();
  assert.equal(result.id, "工具");
  assert.equal(result.result.tools.length, 4);
  assert.doesNotMatch(stderr(), /\[local-worker-dev\]/);
});

const responsePreload = [
  `import worker from ${JSON.stringify(entry.href)};`,
  `import { installResponseStreamProbes } from ${JSON.stringify(new URL("./fixtures/response-streams.mjs", import.meta.url).href)};`,
  "installResponseStreamProbes(worker);",
].join("\n");

test("Node streams bytes before the body finishes and cancels unread HEAD bodies", async (t) => {
  const { origin, stderr } = await launchLocalWorker(t, responsePreload);
  const signal = AbortSignal.timeout(5000);
  const response = await fetch(`${origin}/fixture/gated`, { signal });
  assert.equal(response.status, 200);
  assert.equal(response.statusText, "Fixture stream");
  assert.equal(response.headers.get("content-length"), "10");
  assert.equal(response.headers.get("x-fixture"), "streamed");

  const body = response.body.getReader();
  assert.equal(Buffer.from((await body.read()).value).toString(), "first ");
  assert.equal((await fetch(`${origin}/fixture/release`, { signal })).status, 204);
  assert.equal(Buffer.from((await body.read()).value).toString(), "last");
  assert.equal((await body.read()).done, true);

  const head = await fetch(`${origin}/fixture/gated`, { method: "HEAD", signal });
  assert.equal(head.status, response.status);
  assert.equal(head.headers.get("content-length"), "10");
  assert.equal(await head.text(), "");
  assert.deepEqual(await (await fetch(`${origin}/fixture/head-state`, { signal })).json(), { pulls: 0, cancelled: true });
  assert.doesNotMatch(stderr(), /\[local-worker-dev\]/);
});

test("Node backpressures a paused response and cancels its source on disconnect", async (t) => {
  const { origin, stderr } = await launchLocalWorker(t, responsePreload);
  const signal = AbortSignal.timeout(5000);
  const connection = request(`${origin}/fixture/burst`);
  connection.on("error", () => {});
  const incoming = once(connection, "response", { signal });
  connection.end();
  try {
    const [response] = await incoming;
    response.on("error", () => {});
    assert.equal(response.statusCode, 200);
    // IncomingMessage starts paused, so the socket will stop reading.
    const before = await (await fetch(`${origin}/fixture/burst-state`, { signal })).json();
    assert.ok(before.bytes > 0 && before.bytes < before.size, JSON.stringify(before));
    connection.destroy();
    const cancelled = await fetch(`${origin}/fixture/burst-cancelled`, { signal });
    assert.ok((await cancelled.json()).bytes < before.size);
    assert.equal((await fetch(`${origin}/api/health`, { signal })).status, 200);
    assert.doesNotMatch(stderr(), /\[local-worker-dev\]/);
  } finally {
    connection.destroy();
  }
});

test("Node closes a partial response on a source error and logs its cause", async (t) => {
  const { origin, stderr } = await launchLocalWorker(t, responsePreload);
  const signal = AbortSignal.timeout(5000);
  const response = await fetch(`${origin}/fixture/broken`, { signal });
  assert.equal(response.status, 200);
  const body = response.body.getReader();
  assert.equal(Buffer.from((await body.read()).value).toString(), "first ");
  assert.equal((await fetch(`${origin}/fixture/fail`, { signal })).status, 204);
  await assert.rejects(body.read(), TypeError);
  for (let attempt = 0; attempt < 10 && !stderr().includes("fixture response source failed"); attempt++) {
    await delay(20);
  }
  assert.match(stderr(), /\[local-worker-dev\] Error: fixture response source failed/);
});

test("Workerd forwards TCP resets to both OCR providers with the checked-in configuration", async () => {
  const config = unstable_readConfig({ config: fileURLToPath(new URL("wrangler.jsonc", root)) });
  const wrapper = {
    type: "ESModule",
    path: fileURLToPath(new URL("cloudflare-worker/src/ocr-disconnect-fixture.mjs", root)),
    contents: [
      'import worker from "./index.mjs";',
      'import { installOcrDisconnectProbe } from "../../tests/fixtures/ocr-disconnect.mjs";',
      "installOcrDisconnectProbe(worker);",
      "export default worker;",
    ].join("\n"),
  };
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: [wrapper, ...plateWorkerModules, { type: "ESModule", path: fileURLToPath(fixture) }],
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    bindings,
    // The Miniflare proxy can outlive the client socket. Connect to Workerd itself.
    unsafeDirectSockets: [{ host: "127.0.0.1", proxy: false }],
  }));
  try {
    const origin = (await runtime.unsafeGetDirectURL()).origin;
    // A clean FIN can be treated as a half-close. RST is an explicit disconnect.
    await exerciseDisconnect(origin, connection => connection.socket.resetAndDestroy());
  } finally {
    await runtime.dispose();
  }
});
