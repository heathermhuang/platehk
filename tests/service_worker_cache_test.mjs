import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

const origin = 'https://plate.test';

function loadWorker(fetch, cache) {
  const listeners = new Map();
  vm.runInNewContext(source, {
    URL,
    self: {
      location: {origin, href: `${origin}/sw.js`},
      addEventListener: (name, listener) => listeners.set(name, listener),
      skipWaiting: async () => {},
    },
    console: {warn() {}},
    caches: {open: async () => cache},
    fetch,
  });
  return listeners;
}

function serve(fetch, cache) {
  const event = {
    request: new Request(`${origin}/data/auctions.json`),
    respondWith(response) { this.response = response; },
    waitUntil(lifetime) { this.lifetime = lifetime; },
  };
  loadWorker(fetch, cache).get('fetch')(event);
  return event;
}

test('runtime cache writes stay alive independently of the response', async () => {
  const written = Promise.withResolvers();
  const releaseWrite = Promise.withResolvers();
  const event = serve(async () => Response.json({version: 'new'}), {
    async put(request, response) {
      assert.equal(new URL(request.url).pathname, '/data/auctions.json');
      written.resolve(await response.json());
      await releaseWrite.promise;
    },
  });
  try {
    assert.ok(event.lifetime, 'fetch event must own the write');
    let complete = false;
    const completed = event.lifetime.then(() => { complete = true; });
    assert.deepEqual(await (await event.response).json(), {version: 'new'});
    assert.deepEqual(await written.promise, {version: 'new'});
    assert.equal(complete, false);
    releaseWrite.resolve();
    await completed;
    assert.equal(complete, true);
  } finally {
    releaseWrite.resolve();
  }
});

const replacements = () => new Response('<p>Trying again</p>', {
  headers: {'content-type': 'text/html; charset=utf-8'},
});

test('a live HTML response at a JSON address cannot replace offline auction data', async () => {
  let saved = Response.json({version: 'cached'});
  const cache = {
    async put(_, response) { saved = response; },
    async match() { return saved.clone(); },
  };
  const live = serve(async () => replacements(), cache);
  assert.equal(await (await live.response).text(), '<p>Trying again</p>');
  await live.lifetime;

  const offline = serve(async () => { throw new Error('offline'); }, cache);
  assert.deepEqual(await (await offline.response).json(), {version: 'cached'});
});

test('precache applies the same JSON response rule as runtime writes', async () => {
  const auctions = `${origin}/data/auctions.json`;
  const events = `${origin}/data/events.json`;
  const files = new Map([[auctions, Response.json({version: 'cached'})]]);
  const fetch = async request => {
    const url = new URL(request, origin).href;
    if (url === auctions) return replacements();
    if (url === events) return Response.json({events: []});
    return new Response('', {status: 503});
  };
  const cache = {
    async add(request) {
      const response = await fetch(request);
      if (!response.ok) throw new Error('HTTP error');
      return this.put(request, response);
    },
    async put(request, response) { files.set(new URL(request, origin).href, response); },
  };
  let ready;
  loadWorker(fetch, cache).get('install')({waitUntil(lifetime) { ready = lifetime; }});
  await ready;
  assert.deepEqual(await files.get(auctions).json(), {version: 'cached'});
  assert.deepEqual(await files.get(events).json(), {events: []});
});

test('runtime cache rejection leaves the live response available and a network rejection uses the active cache', async () => {
  const live = serve(async () => Response.json({version: 'live'}), {
    async put() { throw new Error('quota'); },
  });
  assert.deepEqual(await (await live.response).json(), {version: 'live'});
  await live.lifetime;

  const offline = serve(async () => { throw new Error('offline'); }, {
    async match() { return Response.json({version: 'cached'}); },
  });
  assert.deepEqual(await (await offline.response).json(), {version: 'cached'});
  await offline.lifetime;
});

test('only public assets and auction data can use the offline cache', async () => {
  for (const path of ['/api/vision_session', '/api/new', '/account', '/contact.html', '/_market/fixture.json']) {
    const writes = [];
    const event = {
      request: new Request(origin + path),
      respondWith(promise) { this.response = promise; },
      waitUntil(promise) { this.lifetime = promise; },
    };
    loadWorker(async () => Response.json({}, {headers:{'cache-control':'no-store'}}),
      {put: () => writes.push(path)}).get('fetch')(event);
    await event.lifetime;
    assert.deepEqual(writes, []);
    assert.equal(event.response, undefined, path);
  }
});

test('private and no-store responses are excluded during installation and runtime', async () => {
  for (const directive of ['No-Store', 'max-age=30, Private="Set-Cookie"']) {
    const fetch = async () => Response.json({}, {headers:{'cache-control': directive}});
    const writes = [];
    const cache = {put: () => writes.push(true)};
    const live = serve(fetch, cache);
    await live.lifetime;
    assert.equal((await live.response).status, 200);
    assert.equal(writes.length, 0);
    let ready;
    loadWorker(fetch, cache).get('install')({waitUntil(promise) { ready = promise; }});
    await ready;
    assert.equal(writes.length, 0);
  }
});

test('public search can read a saved JSON result offline without caching API responses', async () => {
  const request = new Request(origin + '/api/search?q=AA88');
  const writes = [];
  let saved = Response.json({total: 1});
  const cache = {match: async req => req.url === request.url ? saved : undefined,
    put: (...args) => writes.push(args)};
  function lookup(fetch, req = request) {
    const event = {
      request: req,
      respondWith(promise) { this.response = promise; },
      waitUntil(promise) { this.lifetime = promise; },
    };
    loadWorker(fetch, cache).get('fetch')(event);
    return event;
  }
  const online = lookup(async () => Response.json({total: 2}));
  await online.lifetime;
  assert.deepEqual(await (await online.response).json(), {total: 2});
  assert.equal(writes.length, 0);
  const offline = async () => { throw new Error('offline'); };
  assert.deepEqual(await (await lookup(offline).response).json(), {total: 1});
  for (saved of [
    undefined,
    new Response('html'),
    Response.json({}, {headers: {'cache-control': 'private'}}),
    Response.json({}, {headers: {'cache-control': 'no-store'}}),
  ]) {
    await assert.rejects(lookup(offline).response, /offline/);
  }
  const authenticated = new Request(request, {headers: {authorization: 'fixture'}});
  assert.equal(lookup(offline, authenticated).response, undefined);
});
