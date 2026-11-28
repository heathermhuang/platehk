import { normalize, validQuery } from './search-key.mjs';

const TEXT_FILTERS = ['prefix', 'suffix'];
const NUMBER_FILTERS = ['min_amount', 'max_amount', 'digits'];
const DATE_FILTERS = ['from', 'to'];

export function parseFilters(params) {
  const out = {};
  for (const key of TEXT_FILTERS) {
    const value = normalize(params.get(key));
    if (value && !validQuery(value)) throw new Error(`invalid ${key}`);
    out[key] = value;
  }
  for (const key of NUMBER_FILTERS) {
    const raw = params.get(key);
    if (raw == null || raw === '') { out[key] = null; continue; }
    if (!/^\d+$/.test(raw)) throw new Error(`invalid ${key}`);
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value > (key === 'digits' ? 8 : 1e9)) throw new Error(`invalid ${key}`);
    out[key] = value;
  }
  if (out.min_amount != null && out.max_amount != null && out.min_amount > out.max_amount) throw new Error('invalid price range');
  out.pattern = params.get('pattern') || '';
  if (!['', 'repeated', 'palindrome'].includes(out.pattern)) throw new Error('invalid pattern');
  for (const key of DATE_FILTERS) {
    const value = params.get(key) || '';
    if (value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(value).toISOString().slice(0, 10) !== value)) throw new Error(`invalid ${key}`);
    out[key] = value;
  }
  if (out.from && out.to && out.from > out.to) throw new Error('invalid date range');
  return out;
}
export const filterKeys = [...TEXT_FILTERS, ...NUMBER_FILTERS, 'pattern', ...DATE_FILTERS];

export function comparisonPlateKey(row) {
  return normalize(row.single_line || (row.double_line || []).join(''));
}

export function matchesFilters(row, f) {
  const plate = comparisonPlateKey(row);
  if (f.prefix && !plate.startsWith(f.prefix)) return false;
  if (f.suffix && !plate.endsWith(f.suffix)) return false;
  const digits = plate.replace(/\D/g, '');
  if (f.digits != null && digits.length !== f.digits) return false;
  if (f.pattern === 'repeated' && (digits.length < 2 || !/^(\d)\1+$/.test(digits))) return false;
  if (f.pattern === 'palindrome' && (digits.length < 2 || digits !== [...digits].reverse().join(''))) return false;
  if (f.min_amount != null || f.max_amount != null) {
    if (row.amount_hkd == null || !Number.isFinite(Number(row.amount_hkd)) || Number(row.amount_hkd) <= 0) return false;
    if (f.min_amount != null && Number(row.amount_hkd) < f.min_amount) return false;
    if (f.max_amount != null && Number(row.amount_hkd) > f.max_amount) return false;
  }
  // A coarse year range cannot satisfy an exact-day filter.
  if (f.from || f.to) {
    if (row.date_precision === 'year_range' || row.year_range || !/^\d{4}-\d{2}-\d{2}$/.test(row.auction_date || '')) return false;
    if (f.from && row.auction_date < f.from) return false;
    if (f.to && row.auction_date > f.to) return false;
  }
  return true;
}
