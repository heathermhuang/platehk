// Generated from scripts/auction_datasets.py.
export const CHILD_DATASETS = Object.freeze(["pvrm", "tvrm_physical", "tvrm_eauction", "tvrm_legacy"]);
export const DATASET_KEYS = Object.freeze(["all", ...CHILD_DATASETS]);
const AUCTION_KEY_SEPARATOR = "::";
const ISSUE_FILE_SEPARATOR = "--";
const ISSUE_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function composeAuctionKey(dataset, auctionDate) {
  const key = String(dataset || "");
  const date = String(auctionDate || "");
  return key && date ? [key, date].join(AUCTION_KEY_SEPARATOR) : "";
}

export function canonicalIssue(dataset, id) {
  if (dataset === "tvrm_physical" && id === "2026-01-08") return ["tvrm_eauction", id];
  if (dataset === "all" && id === "tvrm_physical::2026-01-08") return [dataset, "tvrm_eauction::2026-01-08"];
  return [dataset, id];
}

export function issueLookupKey(dataset, item) {
  if (!item || typeof item !== "object") return "";
  if (dataset === "all") {
    return String(item.auction_key || composeAuctionKey(item.dataset_key || item.dataset, item.auction_date));
  }
  return String(item.auction_date || "");
}

export function issueShardPath(dataset, issueId) {
  const key = String(issueId || "");
  const filename = dataset === "all" ? key.replace(AUCTION_KEY_SEPARATOR, ISSUE_FILE_SEPARATOR) : key;
  return `issues/${filename}.json`;
}

export function validIssueId(dataset, issueId) {
  const key = String(issueId || "");
  if (dataset !== "all") return ISSUE_DATE.test(key);
  const parts = key.split(AUCTION_KEY_SEPARATOR);
  return parts.length === 2 && CHILD_DATASETS.includes(parts[0]) && ISSUE_DATE.test(parts[1]);
}
