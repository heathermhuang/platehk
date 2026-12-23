import { getStaticJson } from "./static-assets.mjs";

const MARKET_SNAPSHOT_DIR = "./_market/28car";

export function readMarketOffers(env, requestUrl, shard) {
  return getStaticJson(env, requestUrl, `${MARKET_SNAPSHOT_DIR}/${shard}.json`);
}

export async function readMarketContacts(env, plate, listing_id, scraped_at) {
  if (!env.PRIVATE_CONTACTS) return null;
  const response = await env.PRIVATE_CONTACTS.fetch(new Request('https://contacts.internal/lookup', {
    method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify({plate, listing_id, scraped_at}), redirect:'manual',
  }));
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Private contact lookup unavailable');
  return response.json();
}
