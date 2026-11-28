window.createPlateIndexPreferences = function createPlateIndexPreferences({
  normalizePlate,
  validSearchKey,
  onHistoryChange,
}) {
  const HISTORY_KEY = "platehk.searchHistory.v1";
  const HISTORY_LIMIT = 8;
  const INTRO_PREFIX = "intro_open::";
  const memory = new Map();
  const unsaved = new Set();

  function read(key) {
    if (!unsaved.has(key)) {
      try {
        memory.set(key, window.localStorage.getItem(key));
      } catch {}
    }
    return memory.get(key) ?? null;
  }

  function write(key, value) {
    memory.set(key, value);
    try {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
      unsaved.delete(key);
    } catch {
      unsaved.add(key);
    }
  }

  function historyKey(value) {
    const key = normalizePlate(value);
    return key.length >= 2 && validSearchKey(key) ? key : "";
  }

  function getSearchHistory() {
    try {
      const decoded = JSON.parse(read(HISTORY_KEY) ?? "[]");
      if (!Array.isArray(decoded)) return [];
      const history = new Set();
      for (const value of decoded) {
        const key = historyKey(value);
        if (key) history.add(key);
        if (history.size === HISTORY_LIMIT) break;
      }
      return [...history];
    } catch {
      return [];
    }
  }

  function rememberSearchQuery(query) {
    const key = historyKey(query);
    if (!key) return;
    const latest = getSearchHistory();
    const next = [key, ...latest.filter(value => value !== key)].slice(0, HISTORY_LIMIT);
    write(HISTORY_KEY, JSON.stringify(next));
    onHistoryChange();
  }

  function clearSearchHistory() {
    write(HISTORY_KEY, null);
    onHistoryChange();
  }

  window.addEventListener("storage", (event) => {
    const { key, newValue } = event;
    if (key !== null && key !== HISTORY_KEY && !key.startsWith(INTRO_PREFIX)) return;
    try {
      if (event.storageArea !== window.localStorage) return;
    } catch {
      return;
    }
    if (key === null) {
      memory.clear();
      unsaved.clear();
    } else {
      memory.set(key, newValue);
      unsaved.delete(key);
    }
    if (key === null || key === HISTORY_KEY) onHistoryChange();
  });

  return {
    getSearchHistory,
    rememberSearchQuery,
    clearSearchHistory,
    getIntroOpen(dataset) {
      const value = read(INTRO_PREFIX + dataset);
      return value === "1" ? true : value === "0" ? false : null;
    },
    setIntroOpen(dataset, open) {
      write(INTRO_PREFIX + dataset, open ? "1" : "0");
    },
  };
};
