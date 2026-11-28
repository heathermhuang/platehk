"""Ordered auction datasets and their public representations."""

import json
from pathlib import Path
import re


CHILD_DATASETS = ("pvrm", "tvrm_physical", "tvrm_eauction", "tvrm_legacy")
DATASET_KEYS = ("all", *CHILD_DATASETS)
AUCTION_KEY_SEPARATOR = "::"
ISSUE_FILE_SEPARATOR = "--"


def compose_auction_key(dataset: str, auction_date: str) -> str:
    if not dataset or not auction_date:
        return ""
    return f"{dataset}{AUCTION_KEY_SEPARATOR}{auction_date}"


def issue_shard_path(dataset: str, issue_id: str) -> str:
    filename = issue_id.replace(AUCTION_KEY_SEPARATOR, ISSUE_FILE_SEPARATOR, 1) if dataset == "all" else issue_id
    return f"issues/{filename}.json"


def dataset_directory(data_root: Path, dataset: str) -> Path:
    """Resolve a known dataset under the build's data root."""
    if dataset not in DATASET_KEYS:
        raise ValueError(f"Unknown auction dataset: {dataset}")
    return data_root if dataset == "pvrm" else data_root / dataset


_OPENAPI_DATASET_ENUM = re.compile(
    r"(^ +name: dataset\n +required: (?:true|false)\n +schema:\n +type: string\n +enum: )"
    r"\[[^\]\n]*\](?: # dataset-scope: (child|all))?$",
    re.MULTILINE,
)


def render_openapi_dataset_enums(source: str) -> str:
    """Keep the inline API enums and the declared scope of each endpoint."""
    def render(match: re.Match) -> str:
        prefix, scope = match.groups()
        if scope is None:
            raise ValueError("OpenAPI dataset enum needs a dataset-scope comment")
        keys = CHILD_DATASETS if scope == "child" else DATASET_KEYS
        return f"{prefix}[{', '.join(keys)}] # dataset-scope: {scope}"

    return _OPENAPI_DATASET_ENUM.sub(render, source)


def render_dataset_module() -> str:
    """Emit the registry and issue identity contract for JavaScript consumers."""
    return (
        "// Generated from scripts/auction_datasets.py.\n"
        f"export const CHILD_DATASETS = Object.freeze({json.dumps(CHILD_DATASETS)});\n"
        f"export const DATASET_KEYS = Object.freeze([{json.dumps(DATASET_KEYS[0])}, ...CHILD_DATASETS]);\n"
        f"const AUCTION_KEY_SEPARATOR = {json.dumps(AUCTION_KEY_SEPARATOR)};\n"
        f"const ISSUE_FILE_SEPARATOR = {json.dumps(ISSUE_FILE_SEPARATOR)};\n"
        r"""const ISSUE_DATE = /^\d{4}-\d{2}-\d{2}$/;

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
"""
    )
