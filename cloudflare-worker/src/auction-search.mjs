function normalizePlateForSearch(value) {
  return String(value || "")
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/[^A-Z0-9]+/g, "");
}

function searchMatchRank(plate, query) {
  if (plate === query) return 0;
  if (plate.startsWith(query)) return 1;
  if (plate.includes(query)) return 2;
  return 3;
}

export function plateNormForRow(row) {
  if (row.single_line) return normalizePlateForSearch(row.single_line);
  if (Array.isArray(row.double_line)) return normalizePlateForSearch(row.double_line.join(""));
  return "";
}

function compareSearchRows(a, b, sort, query) {
  // Cached compatibility buckets can include non-matching rows. Their
  // ordering has always used the same tier as other non-prefix rows.
  const aRank = Math.min(2, searchMatchRank(plateNormForRow(a), query));
  const bRank = Math.min(2, searchMatchRank(plateNormForRow(b), query));
  if (aRank !== bRank) return aRank - bRank;
  if (sort === "amount_desc" || sort === "amount_asc") {
    const aAmount = a.amount_hkd == null ? -1 : Number(a.amount_hkd);
    const bAmount = b.amount_hkd == null ? -1 : Number(b.amount_hkd);
    if (aAmount !== bAmount) return sort === "amount_desc" ? (bAmount - aAmount) : (aAmount - bAmount);
  } else if (sort === "plate_asc") {
    const cmp = String(a.single_line || "").localeCompare(String(b.single_line || ""));
    if (cmp !== 0) return cmp;
  }
  if (a.auction_date !== b.auction_date) return String(b.auction_date).localeCompare(String(a.auction_date));
  return String(a.single_line || "").localeCompare(String(b.single_line || ""));
}

function rowMatchesSearch(row, query, mode) {
  const plate = plateNormForRow(row);
  if (!plate) return false;
  const rank = searchMatchRank(plate, query);
  if (mode === "exact") return rank === 0;
  if (mode === "exact_prefix") return rank <= 1;
  return rank <= 2;
}

export function collectSearchMatches(rows, query, mode, mapRow = (row) => row) {
  const matched = [];
  for (const row of rows || []) {
    const mapped = mapRow(row);
    if (rowMatchesSearch(mapped, query, mode)) matched.push(mapped);
  }
  return matched;
}

export function sortSearchMatches(rows, sort, query) {
  rows.sort((a, b) => compareSearchRows(a, b, sort, query));
  return rows;
}
