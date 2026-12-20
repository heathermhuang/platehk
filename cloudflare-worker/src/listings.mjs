import { contactUnlockEnabled } from './contact-unlock.mjs';
import { badRequest, enforcePublicReadRateLimit, jsonResponse, requireGetLike, sameOriginError } from './http.mjs';
import { getStaticJson } from './static-assets.mjs';
import { FUTURE_TOLERANCE_MS, isMarketSnapshot, marketFreshnessMs } from '../../config/market-snapshot.mjs';

const size = 20;
const patterns = {
  any: () => true,
  double: mark => /(\d)\1/.test(mark),
  triple: mark => /(\d)\1\1/.test(mark),
  mirror: mark => {
    const digits = mark.match(/\d{3,}$/)?.[0];
    return digits && digits === [...digits].reverse().join('');
  },
  short: mark => /^[A-Z]*\d{1,2}$/.test(mark),
};
const validMark = mark => /^[A-Z0-9]{1,16}$/.test(mark);

async function memberOffers(env, now) {
  if (!env.MEMBER_MARKET) return null;
  try {
    const response = await env.MEMBER_MARKET.fetch('https://member-market.internal/api/market/public', {
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) return null;
    const {offers} = await response.json();
    return offers.filter(o => o.offer === 'vehicle_included' && validMark(o.mark)
      && /^[a-f0-9-]{36}$/.test(o.id) && Number.isSafeInteger(o.expires) && o.expires*1000 > now)
      .map(o => ({mark:o.mark, price:o.price_hkd, seen:o.reviewed*1000, expires:o.expires*1000,
        member:o.id, eligible:false}));
  } catch { return null; }
}

export async function handleListings(request, env) {
  const denied = requireGetLike(request) || sameOriginError(request);
  if (denied) return denied;
  enforcePublicReadRateLimit(request,'browse-listings',45,300);
  const q = new URL(request.url).searchParams;
  const prefix = (q.get('prefix') || '').trim().toUpperCase();
  const pattern = q.get('pattern') || 'any';
  const budget = q.get('budget') || '';
  const page = q.get('page') || '1';
  if (!/^[A-Z0-9]{0,8}$/.test(prefix) || !Object.hasOwn(patterns,pattern)
    || !/^(?:[1-9]\d{0,8})?$/.test(budget) || !/^[1-9]\d{0,4}$/.test(page)) return badRequest('invalid_filters');
  const now = Date.now();
  const [snapshot,members] = await Promise.all([
    getStaticJson(env,request.url,'./_market/28car/browse.json',{retain:true}).catch(()=>null),
    memberOffers(env,now),
  ]);
  const age = now - Date.parse(snapshot?.scraped_at);
  const ttl = marketFreshnessMs(snapshot || {});
  const fresh = isMarketSnapshot(snapshot) && snapshot.coverage?.complete === true
    && age >= -FUTURE_TOLERANCE_MS && age < ttl && Array.isArray(snapshot.rows);
  const unlocked = contactUnlockEnabled(env);
  const selected = new Map();
  const fits = (mark,price) => mark.startsWith(prefix) && (!budget || (price > 0 && price <= Number(budget)))
    && patterns[pattern](mark);
  let inventory = 0, eligible = 0, incremental = 0;
  if (fresh) {
    // Sorted cheapest first per mark. Keep each action attached to that exact asking price.
    const inventoryMarks = new Set(), reachable = new Set();
    for (const [mark,price,seen,id,hasContact] of snapshot.rows) {
      if (!validMark(mark) || !/^n\d+$/.test(id) || !Number.isFinite(seen)
          || seen > now + FUTURE_TOLERANCE_MS || seen + ttl <= now) continue;
      inventoryMarks.add(mark);
      const usable = Boolean(unlocked && hasContact);
      if (usable) reachable.add(mark);
      if (!fits(mark,price)) continue;
      const prior = selected.get(mark);
      if (!prior || (!prior.eligible && usable)) {
        selected.set(mark,{mark,price,seen,expires:Math.min(seen+ttl,Date.parse(snapshot.scraped_at)+ttl),
          eligible:usable,listing:usable ? id : undefined});
      }
    }
    inventory = inventoryMarks.size;
    eligible = reachable.size;
    for (const o of members || []) if (!inventoryMarks.has(o.mark)) incremental++;
  }
  // A vehicle-inclusive offer is a different product. Keep its enquiry path separate.
  const rows = [...(members || []).filter(o=>fits(o.mark,o.price)),...selected.values()];
  const start = (Number(page)-1)*size;
  return jsonResponse({fresh,memberAvailable:members !== null,total:rows.length,page:Number(page),size,
    inventory:fresh ? {marks:inventory,eligible,incremental:members ? incremental : null} : null,
    items:rows.slice(start,start+size)},200,{'cache-control':'private, no-store'});
}
