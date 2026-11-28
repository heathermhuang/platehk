import assert from 'node:assert/strict';
import test from 'node:test';
import { loadResultPage } from '../assets/auction-result-page.mjs';

test('result pages normalize invalid bookmarks and settle actual empty results on page one', async () => {
  const requests = [];
  const read = page => {
    requests.push(page);
    return { total: 0, rows: [] };
  };
  const empty = { total: 0, rows: [], page: 1, totalPages: 1 };
  for (const page of [9, 2.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(await loadResultPage(read, { page, pageSize: 24 }), empty);
  }
  assert.deepEqual(requests, [9, 1, 1, 1]);
});

test('a positive total with no rows fails after at most one correction', async () => {
  const requests = [];
  await assert.rejects(loadResultPage(page => {
    requests.push(page);
    return { total: page === 9 ? 25 : 1, rows: [] };
  }, { page: 9, pageSize: 24 }), /Result page no longer available/);
  assert.deepEqual(requests, [9, 2]);

  await assert.rejects(loadResultPage(() => ({ total: 1, rows: [] }), {
    page: 1, pageSize: 24,
  }), /Result page no longer available/);
});

test('an aborted response cannot start the correction', async () => {
  const controller = new AbortController();
  const requests = [];
  const load = loadResultPage(page => {
    requests.push(page);
    controller.abort();
    return { total: 25, rows: [] };
  }, { page: 9, pageSize: 24, signal: controller.signal });
  await assert.rejects(load, { name: 'AbortError' });
  assert.deepEqual(requests, [9]);
});
