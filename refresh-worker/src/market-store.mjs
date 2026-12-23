import {json, readJsonBody} from "./http.mjs";
import {
  CONTACT_FIELDS, FUTURE_TOLERANCE_MS, MAXIMUM_FRESH_MS, OFFER_FIELDS,
  hasMarketFields, isMarketSnapshot, marketFreshnessMs,
} from "../../config/market-snapshot.mjs";

function validMarket(payload) {
  const signals = payload?.signals;
  if (!isMarketSnapshot(payload) || payload.coverage?.complete !== true
      || !signals || typeof signals !== 'object' || Array.isArray(signals) || !Object.keys(signals).length) return false;
  const lifetime = marketFreshnessMs(payload);
  const timestamp = Date.parse(payload.scraped_at);
  const now = Date.now();
  if (!Number.isFinite(lifetime) || !Number.isFinite(timestamp) || timestamp < now - lifetime || timestamp > now + FUTURE_TOLERANCE_MS) return false;
  return Object.entries(signals).every(([plate, offers]) => /^[A-Z0-9]{1,8}$/.test(plate)
    && Array.isArray(offers)
    && offers.every(offer => hasMarketFields(offer, OFFER_FIELDS) && /^https:\/\/m\.28car\.com\//.test(offer.source_url)));
}

function validContacts(payload, requireFresh = true) {
  if (!isMarketSnapshot(payload) || payload.coverage?.complete !== true) return false;
  const observed = Date.parse(payload.scraped_at);
  const now = Date.now();
  return Number.isFinite(observed) && observed <= now + FUTURE_TOLERANCE_MS && (!requireFresh || observed >= now - MAXIMUM_FRESH_MS)
    && payload.contacts && typeof payload.contacts === 'object' && !Array.isArray(payload.contacts)
    && Object.entries(payload.contacts).every(([id, item]) => /^n\d+$/.test(id)
      && hasMarketFields(item, CONTACT_FIELDS)
      && /^[A-Z0-9]{1,16}$/.test(item.plate) && /^852[456789]\d{7}$/.test(item.whatsapp_number)
      && item.observed_at === payload.scraped_at);
}

const CONTACT_KEY = 'market/28car.active.contacts.json';
const PRIOR_KEY = 'market/28car.previous.contacts.json';

async function readContacts(store, key) {
  const object = await store.get(key);
  if (!object) return null;
  if (object.size > 32 * 1024 * 1024) throw new Error('contact_snapshot_too_large');
  return object.json();
}

// The public Worker may still have the preceding release while the next
// snapshot is staged. Only use the exact observation requested by its offer.
async function matchingContacts(store, at) {
  const active = await readContacts(store, CONTACT_KEY);
  if (!at || active?.scraped_at === at) return active;
  const previous = await readContacts(store, PRIOR_KEY);
  return previous?.scraped_at === at ? previous : null;
}

export async function lookupContact(store, {plate, listing_id: id, scraped_at: at}) {
  if (typeof plate !== 'string' || !/^[A-Z0-9]{1,16}$/.test(plate)
      || typeof id !== 'string' || !/^n[0-9]{1,24}$/.test(id)
      || typeof at !== 'string' || !Number.isFinite(Date.parse(at))) return null;
  const snapshot = await matchingContacts(store, at);
  const item = snapshot?.contacts?.[id];
  if (!isMarketSnapshot(snapshot) || snapshot.coverage?.complete !== true
      || !item || item.plate !== plate || item.observed_at !== at
      || !/^852[456789]\d{7}$/.test(item.whatsapp_number)
      || !(Math.abs(Date.now() - Date.parse(at)) <= marketFreshnessMs(snapshot))
      || Date.parse(at) > Date.now() + FUTURE_TOLERANCE_MS) return null;
  return {schema_version:snapshot.schema_version, source:snapshot.source, scraped_at:at,
    fresh_for_hours:snapshot.fresh_for_hours, coverage:{complete:true},
    contacts:{[id]:{plate,observed_at:at,whatsapp_number:item.whatsapp_number}}};
}

const SNAPSHOTS = new Map([
  ['/v1/market', {
    key: 'market/28car.active.json',
    missing: 'market_snapshot_missing',
    invalid: 'invalid_market_snapshot',
    validate: validMarket,
  }],
  ['/v1/market-contacts', {
    key: CONTACT_KEY,
    missing: 'contact_snapshot_missing',
    invalid: 'invalid_contact_snapshot',
    validate: validContacts,
  }],
]);

export async function handleMarketSnapshot(request, store, pathname) {
  if (pathname === '/v1/market-eligibility' && request.method === 'GET') {
    const at = new URL(request.url).searchParams.get('at');
    const contacts = await matchingContacts(store, at);
    if (!contacts) return json({error:'contact_snapshot_missing'}, 404);
    if (!validContacts(contacts, false)) return json({error:'invalid_contact_snapshot'}, 409);
    const eligible = Object.fromEntries(Object.entries(contacts.contacts).map(([id,item]) => [id,item.plate]));
    return json({schema_version:contacts.schema_version, source:contacts.source,
      scraped_at:contacts.scraped_at, coverage:{complete:true}, eligible});
  }
  const snapshot = SNAPSHOTS.get(pathname);
  if (!snapshot) return null;
  if (request.method === 'GET') {
    if (snapshot.key === CONTACT_KEY) return json({error:'not_found'},404);
    const object = await store.get(snapshot.key);
    if (!object) return json({error: snapshot.missing}, 404);
    return new Response(object.body, {headers: {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}});
  }
  if (request.method === 'PUT') {
    const payload = await readJsonBody(request, 32 * 1024 * 1024);
    if (!snapshot.validate(payload)) return json({error: snapshot.invalid}, 400);
    if (snapshot.key === CONTACT_KEY) {
      const active = await readContacts(store, CONTACT_KEY);
      if (active && active.scraped_at !== payload.scraped_at) {
        if (Date.parse(active.scraped_at) >= Date.parse(payload.scraped_at)) return json({error:'stale_snapshot'},409);
        if (validContacts(active)) await store.put(PRIOR_KEY, JSON.stringify(active));
        else await store.delete(PRIOR_KEY);
      }
    }
    await store.put(snapshot.key, JSON.stringify(payload));
    return json({stored: true});
  }
  return null;
}
