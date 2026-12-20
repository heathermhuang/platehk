import { describePlateMark, validSearchKey } from "../assets/search-key.mjs";
import assert from "node:assert/strict";
import { mock } from "node:test";

mock.timers.enable({ apis: ["Date", "setTimeout"], now: new Date("2026-08-11T14:12:00Z") });

class FakeClassList {
  constructor() {
    this.values = new Set();
  }
  add(value) { this.values.add(value); }
  remove(value) { this.values.delete(value); }
}

class FakeElement {
  constructor() {
    this.attributes = new Map();
    this.children = [];
    this.classList = new FakeClassList();
    this.dataset = {};
    this.hidden = false;
    this.innerHTML = "";
    this.listeners = new Map();
    this.parentElement = null;
    this.textContent = "";
    this.value = "";
  }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  append(child) {
    child.parentElement = this;
    this.children.push(child);
  }
  closest(selector) {
    if (selector === "[data-market-inquire]" && Object.hasOwn(this.dataset, "marketInquire")) return this;
    if (selector === "[data-market-sell]" && Object.hasOwn(this.dataset, "marketSell")) return this;
    return null;
  }
  focus() {}
  querySelector() { return new FakeElement(); }
  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
  }
  reset() {}
  reportValidity() { return true; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
}

const candidateRows = [
  { single_line: "HUANG" },
  ...Array.from({ length: 198 }, (_, index) => ({ single_line: `HUANG${index + 1}` })),
  { single_line: "DR HUANG" },
];
const rowActions = new Map(candidateRows.map((row) => [
  String(row.single_line).replace(/\s+/g, ""),
  new FakeElement(),
]));
const rowsEl = new FakeElement();
rowsEl.querySelectorAll = (selector) => {
  if (selector === ".row-market-btn") {
    return Array.from(rowActions.values()).flatMap((actions) => actions.children.filter((child) => child.className === "icon-btn row-market-btn"));
  }
  const match = /^tr\[data-plate="([A-Z0-9]+)"\] \.row-actions$/.exec(selector);
  return match && rowActions.has(match[1]) ? [rowActions.get(match[1])] : [];
};

const marketSignalEl = new FakeElement();
marketSignalEl.hidden = true;
const brokerModalEl = new FakeElement();
brokerModalEl.hidden = true;
const brokerFormEl = new FakeElement();
const brokerPlateEl = new FakeElement();
const brokerBudgetEl = new FakeElement();
const brokerNoteEl = new FakeElement();
const brokerSubmitEl = new FakeElement();

globalThis.location = { href: "https://plate.hk/?lang=en&q=HUANG", search: "?lang=en&q=HUANG" };
globalThis.document = {
  activeElement: null,
  addEventListener() {},
  body: { classList: new FakeClassList() },
  createElement() { return new FakeElement(); },
};
globalThis.window = {
  openedUrls: [],
  open(url) { this.openedUrls.push(url); },
  setTimeout(callback) { callback(); },
};

const signals = {
  HUANG: {
    plate: "HUANG",
    availability_detected: true,
    inquiry_enabled: true,
    introduction_enabled: true,
    introduction_whatsapp_number: "85261112222",
    asking_prices_hkd: [],
    has_contact_price: true,
    observed_at: "2026-08-11T14:11:42Z",
    fresh_until: new Date(Date.now() + 60_000).toISOString(),
    source_url: "https://m.28car.com/num_dsp.php?h_vid=62255017&h_f_do=1",
  },
  DRHUANG: {
    plate: "DRHUANG",
    availability_detected: true,
    inquiry_enabled: true,
    introduction_enabled: true,
    introduction_whatsapp_number: "85261112222",
    asking_prices_hkd: [100000],
    has_contact_price: false,
    observed_at: "2026-08-11T14:11:42Z",
    fresh_until: new Date(Date.now() + 60_000).toISOString(),
    source_url: "https://m.28car.com/num_dsp.php?h_vid=69543484&h_f_do=1",
  },
};
const fetchedBatches = [];
const fetchedSignals = [];
const pendingBatches = [];
let deferBatches = false;
globalThis.fetch = async (input, { signal } = {}) => {
  const plates = new URL(input, location.href).searchParams.get("plates").split(",");
  fetchedBatches.push(plates);
  fetchedSignals.push(signal);
  if (deferBatches) return new Promise(resolve => pendingBatches.push(resolve));
  return {
    ok: true,
    async json() {
      return {
        plates_requested: plates.length,
        signals: plates.flatMap((plate) => signals[plate] ? [structuredClone(signals[plate])] : []),
      };
    },
  };
};

await import("../assets/index.market.js");
const flow = window.createPlateMarketFlow({
  describePlateMark,
  validSearchKey,
  normalizePlate(value) {
    const raw = Array.isArray(value) ? value.join("") : String(value || "");
    return raw.toUpperCase().replace(/\s+/g, "").replace(/I/g, "1").replace(/O/g, "0").replace(/Q/g, "");
  },
  getCurrentLang: () => "en",
  rowsEl,
  marketSignalEl,
  brokerModalEl,
  brokerCloseEl: new FakeElement(),
  brokerFormEl,
  brokerPlateEl,
  brokerBudgetEl,
  brokerNoteEl,
  brokerSubmitEl,
});

await flow.update({
  query: "HUANG",
  rows: candidateRows,
});

assert.equal(fetchedBatches.length, 1);
assert.equal(fetchedBatches[0].length, 200);
assert.equal(fetchedBatches[0][0], "HUANG");
assert.equal(fetchedBatches[0][199], "DRHUANG");
assert.equal(rowActions.get("HUANG").children.length, 0);
assert.equal(rowActions.get("DRHUANG").children.length, 0);
assert.equal(rowActions.get("HUANG88").children.length, 0);
assert.equal((marketSignalEl.innerHTML.match(/class="market-signal-item"/g) || []).length, 1);
assert.match(marketSignalEl.innerHTML, /data-market-plate="HUANG"/);
assert.doesNotMatch(marketSignalEl.innerHTML, /data-market-plate="DRHUANG"/);
assert.match(marketSignalEl.innerHTML, /data-market-sell="HUANG"/);
assert.doesNotMatch(marketSignalEl.innerHTML, /href="https:\/\/m\.28car\.com/);
assert.match(marketSignalEl.innerHTML,/Contact unavailable/);
assert.doesNotMatch(marketSignalEl.innerHTML,/data-market-inquire=/);

const sellerButton = new FakeElement();
sellerButton.dataset.marketSell = "HUANG";
marketSignalEl.listeners.get("click")({ target: sellerButton });
const sellerUrl = new URL(window.openedUrls.at(-1));
assert.equal(sellerUrl.origin, "https://wa.me");
assert.equal(sellerUrl.pathname, "/85261112222");
assert.match(sellerUrl.searchParams.get("text"), /^\[PLATEHK SELL\]/);
assert.match(sellerUrl.searchParams.get("text"), /Plate: HUANG/);

const drHuangButton = new FakeElement();
drHuangButton.dataset.marketInquire = 'DRHUANG';
rowsEl.listeners.get("click")({ target: drHuangButton });
assert.equal(brokerModalEl.hidden, true);
const beforeSubmit=window.openedUrls.length;
brokerFormEl.listeners.get('submit')({preventDefault(){}});
assert.equal(window.openedUrls.length,beforeSubmit);

console.log("Single-listing market signal frontend test passed.");

mock.timers.tick(60_000);
assert.equal(marketSignalEl.hidden, true);
const openedBeforeExpiredClick = window.openedUrls.length;
marketSignalEl.listeners.get("click")({ target: sellerButton });
assert.equal(window.openedUrls.length, openedBeforeExpiredClick);

signals.HUANG.contact_unlock_available = true;
signals.HUANG.listing_id = 'n100001';
signals.HUANG.fresh_until = new Date(Date.now() + 60_000).toISOString();
await flow.update({query:'HUANG',rows:candidateRows});
assert.match(marketSignalEl.innerHTML,/Unlock seller mobile — HK\$99/);
assert.match(marketSignalEl.innerHTML,/WhatsApp availability is unverified/);
assert.match(marketSignalEl.innerHTML,/contact.html\?plate=HUANG&listing_id=n100001/);
assert.doesNotMatch(marketSignalEl.innerHTML,/data-market-sell=/);
let navigated;
location.assign = url => { navigated = url; };
rowsEl.listeners.get('click')({target:rowActions.get('HUANG').children[0]});
assert.equal(navigated,'/contact.html?plate=HUANG&listing_id=n100001&lang=en');
console.log('Eligible contact routes to HK$99 checkout instead of the introduction modal.');


await flow.update({ query: "NEW8", rows: [] });
assert.equal(marketSignalEl.hidden, true);
const misses = fetchedBatches.length;
signals.NEW8 = { ...signals.HUANG, plate: "NEW8" };
await flow.update({ query: "NEW8", rows: [] });
assert.equal(fetchedBatches.length, misses);
mock.timers.tick(30_000);
await flow.update({ query: "NEW8", rows: [] });
assert.equal(fetchedBatches.length, misses + 1);
assert.match(marketSignalEl.innerHTML, /data-market-plate="NEW8"/);

signals.EXPIRED = { ...signals.HUANG, plate: "EXPIRED", fresh_until: new Date(Date.now()).toISOString() };
signals.INVALID = { ...signals.HUANG, plate: "INVALID", fresh_until: "not-a-time" };
signals.MISSING = { ...signals.HUANG, plate: "MISSING", fresh_until: undefined };
for (const query of ["EXPIRED", "INVALID", "MISSING"]) {
  await flow.update({ query, rows: [] });
  assert.equal(marketSignalEl.hidden, true);
}
deferBatches = true;
const superseded = flow.update({ query: "RACE8", rows: [] });
const active = flow.update({ query: "RACE8", rows: [{ single_line: "AB 8" }] });
assert.equal(pendingBatches.length, 2);
assert.equal(fetchedSignals.at(-2)?.aborted, true);
assert.equal(fetchedSignals.at(-1)?.aborted, false);
const responseWithPrice = amount => ({
  ok: true,
  async json() {
    return { signals: [{
      ...signals.HUANG, plate: "RACE8", asking_prices_hkd: [amount],
      fresh_until: new Date(Date.now() + 60_000).toISOString(),
    }] };
  },
});
pendingBatches[1](responseWithPrice(20000));
await active;
pendingBatches[0](responseWithPrice(10000));
await superseded;
deferBatches = false;
await flow.update({ query: "RACE8", rows: [] });
assert.match(marketSignalEl.innerHTML, /HK\$20,000/);
assert.doesNotMatch(marketSignalEl.innerHTML, /HK\$10,000/);

const wholePage = Array.from({ length: 200 }, (_, index) => ({ single_line: `MK${index}` }));
signals.MK199 = { ...signals.HUANG, plate: "MK199", fresh_until: new Date(Date.now() + 60_000).toISOString() };
const beforeWholePage = fetchedBatches.length;
await flow.update({ query: "TEST99", rows: wholePage });
assert.deepEqual(fetchedBatches.slice(beforeWholePage).map(batch => batch.length), [200, 1]);
assert.equal(fetchedBatches.at(-1)[0], "MK199");
assert.match(marketSignalEl.innerHTML, /data-market-plate="MK199"/);

deferBatches = true;
const disconnected = flow.update({ query: "RACE9", rows: [] });
flow.clear();
assert.equal(fetchedSignals.at(-1)?.aborted, true);
pendingBatches.at(-1)({
  ok: true,
  async json() { return { signals: [{ ...signals.HUANG, plate: "RACE9" }] }; },
});
await disconnected;
assert.equal(marketSignalEl.hidden, true);

const beforeRelabel = fetchedBatches.length;
const labelLookup = flow.update({ query: "LABEL9", rows: [{ single_line: "AC99" }] });
await flow.update({ query: "LABEL9", rows: [{ single_line: "AC 99" }] });
assert.equal(fetchedBatches.length, beforeRelabel + 1);
pendingBatches.at(-1)({
  ok: true,
  async json() {
    return { signals: [{ ...signals.HUANG, plate: "AC99", fresh_until: new Date(Date.now() + 60_000).toISOString() }] };
  },
});
await labelLookup;
assert.match(marketSignalEl.innerHTML, /Similar plate: AC 99/);

const outcomes = [];
window.PlateAnalytics = { market: (name, ms) => outcomes.push([name, ms]) };
const delayedStart = fetchedBatches.length;
flow.schedule({query:"FAST7", rows:[]});
mock.timers.tick(175);
flow.schedule({query:"FAST78", rows:[]});
mock.timers.tick(199);
assert.equal(fetchedBatches.length, delayedStart);
mock.timers.tick(1);
assert.deepEqual(fetchedBatches.at(-1), ["FAST78"]);
flow.clear();
await new Promise(resolve => setImmediate(resolve));
assert.deepEqual(outcomes.map(([name])=>name), ["market_requested","market_cancelled"]);
flow.schedule({query:"NEVER", rows:[]});
flow.clear();
mock.timers.tick(201);
assert.equal(fetchedBatches.length, delayedStart + 1);
const stalled = flow.update({ query: "LATE99", rows: [] });
const stalledSignal = fetchedSignals.at(-1);
mock.timers.tick(12_000);
const settled = await Promise.race([
  stalled.then(() => true),
  new Promise(resolve => setImmediate(() => resolve(false))),
]);
assert.equal(settled, true);
assert.equal(stalledSignal.aborted, true);
assert.deepEqual(outcomes.at(-1), ["market_timeout", 12000]);
assert.equal(marketSignalEl.hidden, true);
deferBatches = false;
signals.LATE99 = { ...signals.HUANG, plate: "LATE99", fresh_until: new Date(Date.now() + 60_000).toISOString() };
await flow.update({ query: "LATE99", rows: [] });
assert.match(marketSignalEl.innerHTML, /data-market-plate="LATE99"/);

assert.deepEqual(outcomes.slice(-3).map(([name])=>name), ["market_requested","market_complete","listing_shown"]);
mock.timers.reset();
console.log("Market signals expire, misses retry, and unverifiable deadlines stay hidden.");
