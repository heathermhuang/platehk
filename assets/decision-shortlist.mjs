import { normalize, validSearchKey } from './search-key.mjs';

const STORAGE_KEY = 'platehk.shortlist.v1';
const LIMIT = 50;

export function createShortlist({
  getStorage = () => globalThis.localStorage,
  locks = globalThis.navigator?.locks,
} = {}) {
  let plates = Object.freeze([]);
  let unsaved = false;

  function read(storage) {
    const value = JSON.parse(storage.getItem(STORAGE_KEY) || '[]');
    const marks = Array.isArray(value)
      ? value.filter(mark => typeof mark === 'string').map(normalize).filter(validSearchKey)
      : [];
    const next = [...new Set(marks)].slice(0, LIMIT);
    if (next.length === plates.length && next.every((plate, index) => plate === plates[index])) return false;
    plates = Object.freeze(next);
    return true;
  }

  function readLatest() {
    if (unsaved) return;
    try { read(getStorage()); } catch {}
  }

  readLatest();

  async function setSaved(plate, shouldSave) {
    const mark = normalize(plate);
    if (!validSearchKey(mark)) return { status: 'unchanged' };

    const update = () => {
      readLatest();
      if (plates.includes(mark) === shouldSave) return { status: 'unchanged' };
      if (shouldSave && plates.length === LIMIT) return { status: 'full' };

      plates = Object.freeze(shouldSave ? [...plates, mark] : plates.filter(saved => saved !== mark));
      try {
        getStorage().setItem(STORAGE_KEY, JSON.stringify(plates));
        unsaved = false;
      } catch {
        unsaved = true;
      }
      return { status: shouldSave ? 'saved' : 'removed', persistent: !unsaved };
    };

    if (!locks) return update();
    let entered = false;
    try {
      return await locks.request(STORAGE_KEY, () => {
        entered = true;
        return update();
      });
    } catch (error) {
      if (entered) throw error;
      return update();
    }
  }

  function syncStorageEvent(event) {
    if (event.key !== STORAGE_KEY && event.key !== null) return false;
    try {
      const storage = getStorage();
      if (event.storageArea !== storage) return false;
      const changed = read(storage);
      unsaved = false;
      return changed;
    } catch {
      return false;
    }
  }

  return { getSaved: () => plates, setSaved, syncStorageEvent };
}
