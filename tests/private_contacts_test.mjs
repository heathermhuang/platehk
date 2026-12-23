import assert from 'node:assert/strict';
import test from 'node:test';
import {Miniflare, convertV4MiniflareOptions} from 'miniflare';
import {workerdModules} from './fixtures/worker-modules.mjs';
import {handleMarketSnapshot} from '../refresh-worker/src/market-store.mjs';

test('only the named binding resolves one active or transitioning seller, never the public route', async () => {
  const modules = await workerdModules(new URL('../refresh-worker/src/entry/index.mjs', import.meta.url));
  const runtime = new Miniflare(convertV4MiniflareOptions({workers:[
    {name:'consumer', modules:true, compatibilityDate:'2026-03-24',
      script:'export default {fetch(request, env){return env.PRIVATE_CONTACTS.fetch(request)}}',
      serviceBindings:{PRIVATE_CONTACTS:{name:'observer',entrypoint:'ContactLookup'}}},
    {name:'observer',modules,compatibilityDate:'2026-10-05',compatibilityFlags:['nodejs_compat'],
      r2Buckets:{STORE:'test-private'},bindings:{CONTROL_TOKEN:'fixture'}},
  ]}));
  try {
    const store = await runtime.getR2Bucket('STORE','observer');
    const path = '/v1/market-contacts';
    const plate = 'TEST8';
    const times = [3,2,1].map(minutes=>new Date(Date.now()-minutes*60000).toISOString());
    const save = async at => handleMarketSnapshot(new Request('https://fixture.invalid'+path, {
      method:'PUT',body:JSON.stringify({source:'28car',schema_version:1,coverage:{complete:true},scraped_at:at,
        contacts:Object.fromEntries(['n1','n2'].map(id=>[id,{plate,observed_at:at,whatsapp_number:'85261112222'}]))}),
    }),store,path);
    const get = (at,mark=plate) => runtime.dispatchFetch('https://fixture.invalid/lookup',{
      method:'POST',body:JSON.stringify({plate:mark,listing_id:'n1',scraped_at:at}),
    });
    for (const at of times.slice(0,2)) assert.equal((await save(at)).status,200);
    const observer = await runtime.getWorker('observer');
    for (const url of ['/lookup',path]) {
      const r = await observer.fetch('https://fixture.invalid'+url, {headers:{authorization:'Bearer fixture'}});
      assert.equal(r.status,404);
    }
    assert.equal((await get(times[0],'OTHER')).status,404);
    for (const at of times.slice(0,2)) {
      const reply = await get(at);
      assert.equal(reply.status,200);
      assert.equal(reply.headers.get('cache-control'),'no-store');
      assert.deepEqual(Object.keys((await reply.json()).contacts), ['n1']);
    }
    assert.equal((await save(times[2])).status,200);
    assert.equal((await get(times[0])).status,404);
    assert.equal((await save(times[0])).status,409);
  } finally {
    await runtime.dispose();
  }
});
