export const MAX_SEARCH_KEY_LENGTH = 16;

export function normalizeSearchInput(value) {
  return String(value ?? "").normalize("NFKC").toUpperCase().replace(/I/g, "1").replace(/O/g, "0");
}

export function normalize(value) {
  return normalizeSearchInput(value).replace(/\s+/g, "");
}

export function hasSearchKeyCharacters(key) {
  return /^[A-HJ-NPR-Z0-9]+$/.test(key);
}

export function validSearchKey(key) {
  return key.length <= MAX_SEARCH_KEY_LENGTH && hasSearchKeyCharacters(key);
}

export function validQuery(value) {
  return validSearchKey(normalize(value));
}

export function describePlateMark(row) {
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
