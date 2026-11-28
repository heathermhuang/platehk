import { advertisedContact, contactUnlockEnabled, CONTACT_UNLOCK_PRICE_HKD } from "./contact-unlock.mjs";
import { readMarketContacts, readMarketOffers } from "./market-snapshot.mjs";
import { MARKET_SOURCE, isMarketSnapshot, marketFreshnessMs } from "../../config/market-snapshot.mjs";
import { MAX_MARKET_BATCH_SIZE } from "../../assets/market-request.mjs";
import {
  badRequest,
  enforcePublicReadRateLimit,
  jsonResponse,
  requireGetLike,
  sameOriginError,
} from "./http.mjs";
import { normalizeQuery } from "./plate-input.mjs";

async function loadMarketSignalShard(request, env, shard) {
  if (!/^[A-Z0-9]$/.test(shard)) return null;
  const payload = await readMarketOffers(env, request.url, shard);
  if (!isMarketSnapshot(payload)) {
    return null;
  }
  return payload;
}

function offerObservedMs(offer) {
  return Date.parse(String(offer.last_seen_at || ""));
}

function activeMarketOffers(payload, plate) {
  if (!payload) return [];
  const cutoff = Date.now() - marketFreshnessMs(payload);
  const candidates = Array.isArray(payload?.signals?.[plate]) ? payload.signals[plate] : [];
  return candidates.filter((offer) => {
    if (!offer || typeof offer !== "object") return false;
    if (!/^n\d+$/.test(String(offer.listing_id || ""))) return false;
    if (!/^https:\/\/m\.28car\.com\/num_dsp\.php\?/i.test(String(offer.source_url || ""))) return false;
    const lastSeen = offerObservedMs(offer);
    return Number.isFinite(lastSeen) && lastSeen >= cutoff;
  });
}

function introductionServiceBaseUrl(env) {
  try {
    const url = new URL(String(env.INTRODUCTION_SERVICE_URL || ""));
    if (url.protocol !== "https:" || url.username || url.password) return null;
    url.search = "";
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

function introductionWhatsAppNumber(env) {
  const value = String(env.INTRODUCTION_WHATSAPP_NUMBER || "").replace(/\D/g, "");
  return /^\d{8,15}$/.test(value) ? value : "";
}

async function publicMarketSignal(plate, payload, offers, env, request, contactShard) {
  const introductionNumber = introductionWhatsAppNumber(env);
  const introductionEnabled = Boolean(introductionServiceBaseUrl(env) && introductionNumber);
  if (!payload || !offers.length) {
    return {
      plate,
      availability_detected: false,
      inquiry_enabled: false,
      introduction_enabled: introductionEnabled,
      ...(introductionEnabled ? { introduction_whatsapp_number: introductionNumber } : {}),
    };
  }
  const prices = [...new Set(offers
    .map((offer) => Number(offer.asking_price_hkd))
    .filter((amount) => Number.isSafeInteger(amount) && amount > 0))]
    .sort((a, b) => a - b);
  let primary = offers.find((offer) => Number(offer.asking_price_hkd) === prices[0]) || offers[0];
  let contactAvailable = false;
  if (contactUnlockEnabled(env)) {
    const price = (offer) => {
      const amount = Number(offer.asking_price_hkd);
      return Number.isSafeInteger(amount) && amount > 0 ? amount : Infinity;
    };
    const candidates = [primary, ...offers.filter((offer) => offer !== primary).sort((a, b) => price(a) - price(b))];
    for (const offer of candidates) {
      if (await advertisedContact(request, env, plate, String(offer.listing_id), { market: payload, contacts: contactShard })) {
        primary = offer;
        contactAvailable = true;
        break;
      }
    }
  }
  const observedAt = String(primary.last_seen_at || payload.scraped_at || "");
  // Prices, offer count and contact-price flags describe all active offers.
  const oldestObservedMs = offers.reduce((earliest, offer) => Math.min(earliest, offerObservedMs(offer)), Infinity);
  return {
    plate,
    availability_detected: true,
    source: MARKET_SOURCE,
    offer_count: offers.length,
    asking_prices_hkd: prices.slice(0, 8),
    has_contact_price: offers.some((offer) => offer.price_type === "contact"),
    observed_at: observedAt,
    fresh_until: new Date(oldestObservedMs + marketFreshnessMs(payload)).toISOString(),
    contact_unlock_available: contactAvailable,
    contact_unlock_price_hkd: CONTACT_UNLOCK_PRICE_HKD,
    listing_id: String(primary.listing_id),
    source_url: String(primary.source_url),
    source_attribution: MARKET_SOURCE,
    inquiry_enabled: contactAvailable,
    introduction_enabled: introductionEnabled,
    ...(introductionEnabled ? { introduction_whatsapp_number: introductionNumber } : {}),
  };
}

export async function handleMarketSignal(request, env) {
  const methodErr = requireGetLike(request);
  if (methodErr) return methodErr;
  const url = new URL(request.url);
  const rawBatch = url.searchParams.get("plates");
  if (rawBatch !== null) {
    const originErr = sameOriginError(request);
    if (originErr) return originErr;
    const requested = rawBatch.split(",");
    if (!requested.length || requested.length > MAX_MARKET_BATCH_SIZE) {
      return badRequest(`plates must contain 1 to ${MAX_MARKET_BATCH_SIZE} exact plates`);
    }
    const plates = [];
    const seen = new Set();
    for (const rawPlate of requested) {
      const plate = normalizeQuery(rawPlate);
      if (!plate) return badRequest("plates contains an empty plate");
      if (plate.length > 16) return badRequest("plate too long");
      if (seen.has(plate)) continue;
      seen.add(plate);
      plates.push(plate);
    }
    enforcePublicReadRateLimit(request, "market-signal-batch", 30, 300);
    const shards = [...new Set(plates.map((plate) => plate[0]))];
    const shardEntries = await Promise.all(shards.map(async (shard) => [
      shard,
      await loadMarketSignalShard(request, env, shard),
    ]));
    const payloads = new Map(shardEntries);
    const contactShards = contactUnlockEnabled(env)
      ? new Map(await Promise.all(shards.map(async (shard) => [shard, await readMarketContacts(env, request.url, shard)])))
      : new Map();
    const signalResults = await Promise.all(plates
      .map((plate) => {
        const payload = payloads.get(plate[0]) || null;
        return publicMarketSignal(plate, payload, activeMarketOffers(payload, plate), env, request, contactShards.get(plate[0]));
      }));
    const signals = signalResults.filter((signal) => signal.availability_detected);
    return jsonResponse({ plates_requested: plates.length, signals });
  }
  const plate = normalizeQuery(url.searchParams.get("plate") || "");
  if (!plate) return badRequest("plate is required");
  if (plate.length > 16) return badRequest("plate too long");
  enforcePublicReadRateLimit(request, "market-signal", 90, 600);
  const payload = await loadMarketSignalShard(request, env, plate[0]);
  const offers = activeMarketOffers(payload, plate);
  const contactShard = contactUnlockEnabled(env) ? await readMarketContacts(env, request.url, plate[0]) : null;
  return jsonResponse(await publicMarketSignal(plate, payload, offers, env, request, contactShard));
}
