// Generated from assets/search-key.mjs by scripts/browser_assets.py.
(() => {
  "use strict";
  const MAX_SEARCH_KEY_LENGTH = 16;

  function normalizeSearchInput(value) {
    return String(value ?? "").normalize("NFKC").toUpperCase().replace(/I/g, "1").replace(/O/g, "0");
  }

  function normalize(value) {
    return normalizeSearchInput(value).replace(/\s+/g, "");
  }

  function hasSearchKeyCharacters(key) {
    return /^[A-HJ-NPR-Z0-9]+$/.test(key);
  }

  function validSearchKey(key) {
    return key.length <= MAX_SEARCH_KEY_LENGTH && hasSearchKeyCharacters(key);
  }

  function validQuery(value) {
    return validSearchKey(normalize(value));
  }

  function describePlateMark(row) {
    const singleLine = String(row?.single_line || "").trim();
    const value = row?.double_line;
    const doubleLines = (Array.isArray(value) ? value : String(value || "").split(/\n+/))
      .map(line => String(line || "").trim()).filter(Boolean);
    return {
      singleLine,
      doubleLines,
      key: normalize(singleLine || doubleLines.join("")),
      label: singleLine || doubleLines.join(" "),
    };
  }
  window.PlateSearchKey = Object.freeze({normalize, normalizeSearchInput, validSearchKey, describePlateMark});
})();
