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

function validContacts(payload) {
  if (!isMarketSnapshot(payload) || payload.coverage?.complete !== true) return false;
  const observed = Date.parse(payload.scraped_at);
  const now = Date.now();
  return Number.isFinite(observed) && observed <= now + FUTURE_TOLERANCE_MS && observed >= now - MAXIMUM_FRESH_MS
    && payload.contacts && typeof payload.contacts === 'object' && !Array.isArray(payload.contacts)
    && Object.entries(payload.contacts).every(([id, item]) => /^n\d+$/.test(id)
      && hasMarketFields(item, CONTACT_FIELDS)
      && /^[A-Z0-9]{1,16}$/.test(item.plate) && /^852[456789]\d{7}$/.test(item.whatsapp_number)
      && item.observed_at === payload.scraped_at);
}

const SNAPSHOTS = new Map([
  ['/v1/market', {
    key: 'market/28car.active.json',
    missing: 'market_snapshot_missing',
    invalid: 'invalid_market_snapshot',
    validate: validMarket,
  }],
  ['/v1/market-contacts', {
    key: 'market/28car.active.contacts.json',
    missing: 'contact_snapshot_missing',
    invalid: 'invalid_contact_snapshot',
    validate: validContacts,
  }],
]);

export async function handleMarketSnapshot(request, store, pathname) {
  const snapshot = SNAPSHOTS.get(pathname);
  if (!snapshot) return null;
  if (request.method === 'GET') {
    const object = await store.get(snapshot.key);
    if (!object) return json({error: snapshot.missing}, 404);
    return new Response(object.body, {headers: {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}});
  }
  if (request.method === 'PUT') {
    const payload = await readJsonBody(request, 32 * 1024 * 1024);
    if (!snapshot.validate(payload)) return json({error: snapshot.invalid}, 400);
    await store.put(snapshot.key, JSON.stringify(payload));
    return json({stored: true});
  }
  return null;
}
