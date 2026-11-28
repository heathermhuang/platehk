// Generated from assets/auction-datasets.mjs by scripts/browser_assets.py.
(() => {
  "use strict";
  // Generated from scripts/auction_datasets.py.
  const CHILD_DATASETS = Object.freeze(["pvrm", "tvrm_physical", "tvrm_eauction", "tvrm_legacy"]);
  const DATASET_KEYS = Object.freeze(["all", ...CHILD_DATASETS]);
  const AUCTION_KEY_SEPARATOR = "::";
  const ISSUE_FILE_SEPARATOR = "--";
  const ISSUE_DATE = /^\d{4}-\d{2}-\d{2}$/;

  function composeAuctionKey(dataset, auctionDate) {
    const key = String(dataset || "");
    const date = String(auctionDate || "");
    return key && date ? [key, date].join(AUCTION_KEY_SEPARATOR) : "";
  }

  function canonicalIssue(dataset, id) {
    if (dataset === "tvrm_physical" && id === "2026-01-08") return ["tvrm_eauction", id];
    if (dataset === "all" && id === "tvrm_physical::2026-01-08") return [dataset, "tvrm_eauction::2026-01-08"];
    return [dataset, id];
  }

  function issueLookupKey(dataset, item) {
    if (!item || typeof item !== "object") return "";
    if (dataset === "all") {
      return String(item.auction_key || composeAuctionKey(item.dataset_key || item.dataset, item.auction_date));
    }
    return String(item.auction_date || "");
  }

  function issueShardPath(dataset, issueId) {
    const key = String(issueId || "");
    const filename = dataset === "all" ? key.replace(AUCTION_KEY_SEPARATOR, ISSUE_FILE_SEPARATOR) : key;
    return `issues/${filename}.json`;
  }

  function validIssueId(dataset, issueId) {
    const key = String(issueId || "");
    if (dataset !== "all") return ISSUE_DATE.test(key);
    const parts = key.split(AUCTION_KEY_SEPARATOR);
    return parts.length === 2 && CHILD_DATASETS.includes(parts[0]) && ISSUE_DATE.test(parts[1]);
  }
  window.PlateAuctionDatasets = Object.freeze({CHILD_DATASETS, DATASET_KEYS, composeAuctionKey, canonicalIssue, issueLookupKey, issueShardPath, validIssueId});
})();
