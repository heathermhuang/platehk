import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare-worker/src/index.mjs';

test('private index, filtered pagination, price/contact pairing and live consented offers',async()=>{
  const now=Date.now();
  const snapshot={schema_version:1,source:'28car',scraped_at:new Date(now).toISOString(),coverage:{complete:true},
    rows:[['HK88',1000,now,'n1',false],['HK88',2000,now,'n2',true],['HK888',300,0,'n3',true],
      ...Array.from({length:25},(_,i)=>['AB'+(100+i),null,now,'n'+(100+i),false])]};
  const env={CONTACT_UNLOCK_ENABLED:'true',STRIPE_SECRET_KEY:'sk_'+'test_synthetic',CONTACT_UNLOCK_PRICE_ID:'price_test',
    CONTACT_UNLOCK_ENCRYPTION_KEY:'a'.repeat(64),STRIPE_WEBHOOK_SECRET:'whsec_synthetic',
    ASSETS:{fetch:async()=>Response.json(snapshot)},
    MEMBER_MARKET:{fetch:async()=>Response.json({offers:[{id:'a'.repeat(36),mark:'HK8888',
      price_hkd:900,offer:'vehicle_included',expires:Math.floor(now/1000)+90,reviewed:Math.floor(now/1000),private:'forbidden'}]})}};
  const call=path=>worker.fetch(new Request('https://plate.hk/'+path,{headers:{'origin':'https://plate.hk','cf-connecting-ip':'192.0.2.1'}}),env,{});
  const get=async query=>(await call('api/listings?'+query)).json();
  assert.equal((await call('_market/28car/browse.json')).status,404);
  const a=await get('prefix=hk&pattern=double&budget=1500');
  assert.equal(a.total,2);
  assert.equal(a.items[1].eligible,false);
  assert.equal(a.items[1].price,1000);
  assert.ok(!JSON.stringify(a).includes('forbidden'));
  assert.equal((await get('prefix=HK&budget=2000')).items[1].listing,'n2');
  assert.equal((await get('page=2')).items.length,7);
  assert.equal((await get('prefix=HK&pattern=triple')).total,1);
  assert.equal((await call('api/listings?page=-1')).status,400);
  env.ASSETS={fetch:async()=>Response.json({...snapshot,scraped_at:'2020-01-01'})};
  env.MEMBER_MARKET={fetch:async()=>Response.json({offers:[]})};
  assert.equal((await get('')).total,0);
  assert.equal((await get('')).fresh,false);
});
