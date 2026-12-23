import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { unstable_readConfig } from "wrangler";
import { plateWorkerModules } from "./fixtures/plate-worker.mjs";

test("native Workerd keeps checkout, reveal and webhook REST calls at the Stripe endpoint", async () => {
  const config = unstable_readConfig({config: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url))});
  const origin = "https://plate.hk";
  const stripe = "https://api.stripe.com/v1";
  const webhookSecret = "whsec_fixture";
  const now = new Date().toISOString();
  const snapshot = {schema_version: 1, source: "28car", scraped_at: now, coverage: {complete: true}};
  const listing = {plate: "TEST8", listing_id: "n100001"};
  const session = {session_id: "cs_test_fixture"};
  const assets = new Map([
    ["/_market/28car/T.json", {...snapshot, eligible_listing_ids:[listing.listing_id], signals: {TEST8: [{
      listing_id: listing.listing_id, source_url: "https://m.28car.com/num_dsp.php?h_vid=50000001",
      asking_price_hkd: 88000, price_type: "fixed", first_seen_at: now, last_seen_at: now,
    }]}}],
  ]);
  const calls = [];
  let status = 307;
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: plateWorkerModules,
    compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
    bindings: {
      CONTACT_UNLOCK_ENABLED: "true", STRIPE_SECRET_KEY: "rk_test_fixture",
      STRIPE_WEBHOOK_SECRET: webhookSecret, CONTACT_UNLOCK_PRICE_ID: "price_fixture",
      CONTACT_UNLOCK_ENCRYPTION_KEY: "ab".repeat(32),
    },
    serviceBindings: {PRIVATE_CONTACTS: async request => {
      assert.deepEqual(await request.json(), {...listing, scraped_at:now});
      return Response.json({...snapshot, contacts: {n100001: {
        plate: listing.plate, whatsapp_number: "85261112222", observed_at: now,
      }}});
    }, ASSETS(request) {
      const asset = assets.get(new URL(request.url).pathname);
      return asset ? Response.json(asset) : new Response(null, {status: 404});
    }},
    outboundService(request) {
      calls.push([request.method, request.url]);
      assert.equal(new URL(request.url).origin, "https://api.stripe.com");
      if (request.url === stripe + "/prices/price_fixture") return Response.json({
        active: true, type: "one_time", currency: "hkd", unit_amount: 9900, livemode: false,
      });
      return new Response("fixture response body", {
        status, headers: status === 307 ? {location: "https://redirect.invalid/unused"} : {},
      });
    },
  }));
  try {
    const post = (route, body, headers = {}) => runtime.dispatchFetch(origin + "/api/contact/" + route, {
      method: "POST",
      headers: {origin, "content-type": "application/json", ...headers},
      body,
    });
    const availability = await post("availability", JSON.stringify(listing));
    assert.equal(availability.status, 200);
    const cookie = availability.headers.get("set-cookie").split(";", 1)[0];
    const event = JSON.stringify({
      livemode: false, type: "checkout.session.completed",
      data: {object: {id: session.session_id, metadata: {purpose: "seller_whatsapp_unlock"}}},
    });
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac("sha256", webhookSecret).update(`${timestamp}.${event}`).digest("hex");
    for (const [route, body, headers, error, expectedCalls] of [
      ["checkout", JSON.stringify(listing), {cookie}, "contact_unlock_unavailable", [
        ["GET", stripe + "/prices/price_fixture"], ["POST", stripe + "/checkout/sessions"],
      ]],
      ["reveal", JSON.stringify(session), {cookie}, "contact_unlock_unavailable", [
        ["GET", stripe + "/checkout/sessions/cs_test_fixture?expand[]=payment_intent.latest_charge"],
      ]],
      ["webhook", event, {"stripe-signature": `t=${timestamp},v1=${signature}`}, "fulfillment_unavailable", [
        ["GET", stripe + "/checkout/sessions/cs_test_fixture?expand[]=payment_intent.latest_charge"],
      ]],
    ]) {
      for (status of [307, 503]) {
        const firstCall = calls.length;
        const response = await post(route, body, headers);
        assert.equal(response.status, 503);
        assert.equal(response.headers.get("cache-control"), "private, no-store");
        assert.deepEqual(await response.json(), {error});
        assert.deepEqual(calls.slice(firstCall), expectedCalls);
      }
    }
  } finally { await runtime.dispose(); }
});
