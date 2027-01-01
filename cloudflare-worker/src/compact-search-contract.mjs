// Generated from scripts/compact_search_index.py.
export const SCHEMA_VERSION = 1;
export const MAX_BROWSE_SHARDS = 64;
export const MAX_BROWSE_SHARD_ROWS = 12000;
export const BROWSE_PATH_PATTERN = "^browse/[0-9]{4}\\.json$";
export const CHAR_DIRECTORY = "char1";
export const BIGRAM_DIRECTORY = "bigram";
export const MIN_COMPACT_ROW_FIELDS = 5;
export const COMPACT_ROW = Object.freeze({"metadata": 0, "single_line": 1, "double_line": 2, "amount_hkd": 3, "result_state": 4});
export const ROW_METADATA = Object.freeze({"dataset_key": 0, "auction_key": 1, "auction_date": 2, "auction_date_label": 3, "date_precision": 4, "year_range": 5, "is_lny": 6, "pdf_url": 7, "source_url": 8, "source_format": 9, "source_type": 10, "source_sheet": 11});
export const RESULT_STATE = Object.freeze({"result_status": 0, "result_text": 1, "special_mark": 2});
