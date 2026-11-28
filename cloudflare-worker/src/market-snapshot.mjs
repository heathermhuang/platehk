import { getStaticJson } from "./static-assets.mjs";

const MARKET_SNAPSHOT_DIR = "./_market/28car";

export function readMarketOffers(env, requestUrl, shard) {
  return getStaticJson(env, requestUrl, `${MARKET_SNAPSHOT_DIR}/${shard}.json`);
}

export function readMarketContacts(env, requestUrl, shard) {
  return getStaticJson(env, requestUrl, `${MARKET_SNAPSHOT_DIR}/contacts/${shard}.json`);
}
