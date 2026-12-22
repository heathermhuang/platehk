// Only process the staged static API, including the compact search metadata.
import {readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {trustedAuctionSource} from '../assets/auction-source.mjs';
import {ROW_METADATA} from '../cloudflare-worker/src/compact-search-contract.mjs';

const fields = /^(?:archived_pdf_url|(?:pdf|source)_url(?:_en|_zh)?)$/;
const root = process.argv[2];
for (const name of readdirSync(root, {recursive:true})) {
  if (!name.endsWith('.json')) continue;
  const file = join(root, name);
  const text = readFileSync(file, 'utf8');
  if (!/row_metadata|pdf_url|source_url/.test(text)) continue;
  const data = JSON.parse(text);
  let changed = false;
  const clean = (record, key) => {
    if (record[key] == null) return;
    const safe = trustedAuctionSource(record[key]);
    if (safe !== record[key]) {
      record[key] = safe;
      changed = true;
    }
  };
  function visit(record) {
    if (!record || typeof record !== 'object') return;
    if (Array.isArray(record)) return record.forEach(visit);
    for (const key of Object.keys(record)) {
      if (fields.test(key)) clean(record, key);
      else if (key === 'row_metadata') {
        for (const row of record[key]) {
          clean(row, ROW_METADATA.pdf_url);
          clean(row, ROW_METADATA.source_url);
        }
      } else visit(record[key]);
    }
  }
  visit(data);
  if (changed) writeFileSync(file, JSON.stringify(data));
}
