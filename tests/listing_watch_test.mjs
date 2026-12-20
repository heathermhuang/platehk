import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../cloudflare-worker/src/index.mjs';
import {observation} from '../assets/listing-watch.mjs';

const when = new Date().toISOString();
const fresh = new Date(Date.now()+900000).toISOString();
const expired = new Date(Date.now()-1000).toISOString();
test('a watch ignores snapshot rotation but recognizes asking-price changes and relistings',()=>{
  const offer={listing_id:'n12',availability_detected:true,fresh_until:fresh,asking_prices_hkd:[24000,22000]};
  assert.equal(observation(offer),'n12/22000/24000');
  assert.equal(observation({...offer,observed_at:when,asking_prices_hkd:[22000,24000]}),observation(offer));
  assert.notEqual(observation({...offer,listing_id:'n13'}),observation(offer));
  assert.notEqual(observation({...offer,asking_prices_hkd:[23000]}),observation(offer));
  assert.equal(observation({...offer,fresh_until:expired}),'');
  assert.equal(observation(undefined),'');
});

test('single-plate Atom feed is stable and never reads a private contact or emits stale listings',async()=>{
  const offer = {listing_id:'n5678',asking_price_hkd:9800,last_seen_at:when,source_url:'https://m.28car.com/num_dsp.php?h_vid=5678'};
  const requests=[];
  let rows=[offer];
  const env={ASSETS:{fetch:async req=>{
    requests.push(new URL(req.url).pathname);
    return Response.json({schema_version:1,source:'28car',fresh_for_hours:72,scraped_at:when,signals:{AA88:rows}});
  }}};
  const get=(q,method='GET')=>worker.fetch(new Request('https://plate.hk/api/listing-feed?'+q,{method,headers:{'cf-connecting-ip':'192.0.2.199'}}),env,{});
  const result=await get('plate=aa%2088');
  assert.equal(result.status,200);
  assert.match(result.headers.get('content-type'),/^application\/atom\+xml/);
  const xml=await result.text();
  assert.match(xml,/HK\$9,800/);
  assert.match(xml,/mode=exact&amp;q=AA88/);
  assert.doesNotMatch(xml,/28car\.com|seller_phone|whatsapp|contact\.html|h_vid/i);
  assert.deepEqual(requests,['/_market/28car/A.json']);
  const id = value=>value.match(/<entry><id>([^<]+)<\/id>/)?.[1];
  assert.ok(id(xml));
  rows=[{...offer,last_seen_at:new Date(Date.now()-1000).toISOString()}];
  assert.equal(id(await (await get('plate=AA88')).text()),id(xml));
  const watch = async () => {
    const response = await worker.fetch(new Request('https://plate.hk/api/market_signal?plates=AA88', {
      headers:{referer:'https://plate.hk/', 'sec-fetch-site':'same-origin','cf-connecting-ip':'192.0.2.199'},
    }),env,{});
    const {signals:[signal]} = await response.json();
    assert.deepEqual(signal.asking_prices_hkd,[9800]);
    return observation(signal);
  };
  const first = await watch();
  rows.push({...offer,listing_id:'n5679'});
  const more = await watch();
  assert.notEqual(more,first);
  rows.reverse();
  assert.equal(await watch(),more);
  rows.reverse();
  rows[1] = {...offer,listing_id:'n5680'};
  assert.notEqual(await watch(),more);
  rows=[{...offer,asking_price_hkd:9000}];
  assert.notEqual(id(await (await get('plate=AA88')).text()),id(xml));
  rows=[{...offer,last_seen_at:'2000-01-01T00:00:00Z'}];
  assert.doesNotMatch(await (await get('plate=AA88')).text(),/<entry>/);
  assert.equal(await (await get('plate=AA88','HEAD')).text(),'');
  for (const q of ['plate=AA%3Cscript%3E','plates=A,B','plate=AA88&plate=X','plate=Q','plate=']) {
    assert.equal((await get(q)).status,400);
  }
  assert.equal((await get('plate=AA88','POST')).status,405);
});
