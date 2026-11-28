import assert from 'node:assert/strict';
import test from 'node:test';
import { createShortlist } from '../assets/decision-shortlist.mjs';

const key = 'platehk.shortlist.v1';

function memoryStorage(plates) {
  const values = new Map([[key, JSON.stringify(plates)]]);
  return {
    getItem: name => values.get(name) ?? null,
    setItem: (name, value) => values.set(name, value),
  };
}

test('edits reread the stored list inside the shared lock and apply the requested mark only', async () => {
  const storage = memoryStorage(['ＡＡ ８８']);
  const waiting = [];
  const locks = {
    request(name, update) {
      assert.equal(name, key);
      return new Promise(resolve => waiting.push(() => resolve(update())));
    },
  };
  const first = createShortlist({getStorage: () => storage, locks});
  const other = createShortlist({getStorage: () => storage, locks});
  const remove = first.setSaved('AA88', false);
  const add = other.setSaved('HK99', true);
  storage.setItem(key, JSON.stringify(['AA88', 'DB']));
  waiting.shift()();
  waiting.shift()();
  assert.equal((await remove).status, 'removed');
  assert.equal((await add).status, 'saved');
  assert.deepEqual(JSON.parse(storage.getItem(key)), ['DB', 'HK99']);
  assert.equal(first.syncStorageEvent({key, storageArea: storage}), true);
  assert.deepEqual(first.getSaved(), ['DB', 'HK99']);
  assert.equal(first.syncStorageEvent({key, storageArea: storage}), false);
});

test('denied writes preserve the current tab edits and the existing limit', async () => {
  const storage = memoryStorage(Array.from({length: 49}, (_, index) => `AA${index + 1}`));
  const getStorage = () => storage;
  storage.setItem = () => { throw new Error('quota'); };
  const list = createShortlist({getStorage, locks: null});
  assert.deepEqual(await list.setSaved('ＨＫ ８８', true), {status: 'saved', persistent: false});
  assert.equal((await list.setSaved('YY99', true)).status, 'full');
  assert.equal((await list.setSaved('AA1', false)).status, 'removed');
  assert.equal((await list.setSaved('YY99', true)).status, 'saved');
  assert.equal(list.getSaved().length, 50);
  assert.deepEqual(list.getSaved().slice(-2), ['HK88', 'YY99']);
});
