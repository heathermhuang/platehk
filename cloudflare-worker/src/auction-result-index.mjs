import { ApiError } from "./http.mjs";
import {
  BOUNDED_RESULT_SORTS, CHUNK_FILE_DIGITS, EXPORT_FORMAT, FLAT_RESULTS_FILENAME,
  RESULTS_CHUNKS_DIRECTORY, RESULTS_MANIFEST_FILENAME, RESULTS_SCHEMA_VERSION,
  RESULTS_SORTED_DIRECTORY,
} from "./public-result-contract.mjs";
import { getStaticJson } from "./static-assets.mjs";

export function resultIndexUnavailable() {
  return new ApiError("results_index_unavailable", 503);
}

async function readResultAsset(env, requestUrl, dataset, file, options) {
  try {
    return await getStaticJson(env, requestUrl, `./api/v1/${dataset}/${file}`, options);
  } catch {
    throw resultIndexUnavailable();
  }
}

export async function loadResultChunkPlan(env, requestUrl, dataset, sort = null) {
  const manifest = await readResultAsset(env, requestUrl, dataset, RESULTS_MANIFEST_FILENAME, { retain: true });
  // Historical local builds may have neither the export nor a bounded sort index.
  if (manifest === null && sort === null) return null;
  if (manifest?.schema_version !== RESULTS_SCHEMA_VERSION || manifest.format !== EXPORT_FORMAT
      || manifest.dataset !== dataset || !Number.isSafeInteger(manifest.total_rows) || manifest.total_rows < 0) {
    throw resultIndexUnavailable();
  }

  if (sort !== null && !BOUNDED_RESULT_SORTS.includes(sort)) throw resultIndexUnavailable();
  const index = sort === null ? manifest : manifest.sort_indexes?.[sort];
  if (!Array.isArray(index?.chunks) || (sort !== null && index.sort !== sort)) throw resultIndexUnavailable();
  const directory = sort === null ? RESULTS_CHUNKS_DIRECTORY : `${RESULTS_SORTED_DIRECTORY}/${sort}`;
  const { chunks } = index;
  const flat = sort === null && chunks.length === 1 && chunks[0]?.file === FLAT_RESULTS_FILENAME;
  let offset = 0;
  for (const [position, chunk] of chunks.entries()) {
    const filename = flat ? FLAT_RESULTS_FILENAME
      : `${directory}/${String(position).padStart(CHUNK_FILE_DIGITS, "0")}.json`;
    if (chunk?.file !== filename || chunk.start !== offset || !Number.isSafeInteger(chunk.count)
        || chunk.count <= 0 || chunk.count > manifest.total_rows - offset
        || chunk.end !== offset + chunk.count - 1) {
      throw resultIndexUnavailable();
    }
    offset += chunk.count;
  }
  if (offset !== manifest.total_rows) throw resultIndexUnavailable();
  return { total: offset, chunks };
}

export async function readResultChunk(env, requestUrl, dataset, chunk, options) {
  const rows = await readResultAsset(env, requestUrl, dataset, chunk.file, options);
  if (!Array.isArray(rows) || rows.length !== chunk.count
      || rows.some(row => !row || typeof row !== "object" || Array.isArray(row))) {
    throw resultIndexUnavailable();
  }
  return rows;
}
