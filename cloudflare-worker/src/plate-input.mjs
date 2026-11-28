export function normalizeQuery(value) {
  return String(value || "").trim().toUpperCase().replace(/\s+/g, "")
    .replace(/[^A-Z0-9]+/g, "").replaceAll("I", "1").replaceAll("O", "0").replaceAll("Q", "");
}
