import assert from 'node:assert/strict';
import test from 'node:test';
import {Miniflare, convertV4MiniflareOptions} from 'miniflare';
import {VisionGuard, enforceVisionRate, reserveInference} from '../cloudflare-worker/src/vision-guard.mjs';
import {plateWorkerModules} from './fixtures/plate-worker.mjs';

const model = '@cf/qwen/qwen3.8-27b';
const priceKey = 'workers_ai:' + model;
const input = {action:'reserve',model:priceKey};
const send = (obj,payload) => obj.fetch(new Request('https://fixture.invalid/',{
  method:'POST',body:JSON.stringify(payload),
}));

test('Workerd serializes competing reservations and retains the ceiling across eviction',async()=>{
  const runtime = new Miniflare(convertV4MiniflareOptions({
    name:'guard-test',modules:plateWorkerModules,
    compatibilityDate:'2026-03-24',compatibilityFlags:['nodejs_compat'],
    durableObjects:{VISION_GUARD:{className:'VisionGuard',useSQLite:true}},
  }));
  try {
    const ns = await runtime.getDurableObjectNamespace('VISION_GUARD');
    const stub = name=>ns.get(ns.idFromName(name));
    const reserve=()=>send(stub('vision:daily'),input);
    const results=await Promise.all(Array.from({length:45},reserve));
    assert.equal(results.filter(r=>r.ok).length,41);
    assert.equal(results.filter(r=>r.status===429).length,4);
    await runtime.unsafeEvictDurableObject('guard-test','VisionGuard',{name:'vision:daily'});
    const limit=await reserve();
    assert.equal(limit.status,429);
    assert.equal((await limit.json()).error,'vision_budget_exhausted');
    const id=(await results.find(r=>r.ok).json()).id;
    const settle={action:'settle',id,usage:{input:1000,output:100,total:1100}};
    await Promise.all([send(stub('vision:daily'),settle),send(stub('vision:daily'),settle)]);
    assert.equal((await reserve()).status,200);
    assert.equal((await reserve()).status,429);
    const env={VISION_GUARD:ns};
    const request=new Request('https://fixture.invalid/',{headers:{'cf-connecting-ip':'192.0.2.11'}});
    for(let i=0;i<30;i++) await enforceVisionRate(env,request,'tokenIp');
    await assert.rejects(enforceVisionRate(env,request,'tokenIp'),e=>e.status===429 && e.retryAfter>0);
    await enforceVisionRate(env,request,'tokenClient','clientA');
    await assert.rejects(reserveInference(env,'workers_ai','unpriced'),e=>e.status===503);
  } finally {await runtime.dispose();}
});

function memory() {
  const entries = new Map();
  const state={blockConcurrencyWhile:cb=>cb(),storage:{
    async put(key,value){entries.set(key,structuredClone(value));},
    async get(key){return structuredClone(entries.get(key));},
    async delete(key){entries.delete(key);},async setAlarm(time){state.alarm=time;},
  }};
  return {obj:new VisionGuard(state),entries,state};
}

test('UTC rollover, malformed usage, missing responses and duplicate settlement fail conservatively',async t=>{
  let now=Date.parse('2026-12-22T23:59:59Z');
  t.mock.method(Date,'now',()=>now);
  const {obj,entries}=memory();
  const env={VISION_GUARD:{idFromName:n=>n,get:()=>obj}};
  const settle = await reserveInference(env,'workers_ai',model);
  await settle({prompt_tokens:1000,completion_tokens:100,total_tokens:1100});
  assert.equal(entries.get('ledger').spent,770);
  await settle({prompt_tokens:1,completion_tokens:1,total_tokens:2});
  assert.equal(entries.get('ledger').spent,770);
  const invalid=await reserveInference(env,'workers_ai',model);
  await invalid({prompt_tokens:1000,completion_tokens:-1,total_tokens:999});
  const lost=await reserveInference(env,'workers_ai',model);
  assert.equal(entries.get('ledger').spent,240770);
  now+=1000;
  const next=await reserveInference(env,'openai','gpt-4.1-mini');
  await lost({prompt_tokens:1000,completion_tokens:100,total_tokens:1100});
  assert.equal(entries.get('ledger').spent,420000);
  await next({input_tokens:1000,output_tokens:100,total_tokens:1100});
  assert.equal(entries.get('ledger').spent,560);
  await assert.rejects(reserveInference({},'workers_ai',model),e=>e.status===503);
});

test('rolling token quotas survive bursts and expire old identities',async t=>{
  let now=Date.parse('2026-12-22T22:00:00Z');
  t.mock.method(Date,'now',()=>now);
  const {obj,state,entries}=memory();
  const request={action:'rate',bucket:'tokenClient'};
  for (let i=0;i<10;i++) {
    for(let n=0;n<60;n++)assert.equal((await send(obj,request)).status,200);
    assert.equal((await send(obj,request)).status,429);
    now+=60000;
  }
  assert.equal((await send(obj,request)).status,429);
  now=state.alarm;
  await obj.alarm();
  assert.ok(state.alarm>now);
  now=state.alarm;
  await obj.alarm();
  assert.equal(entries.size,0);
  assert.equal((await send(obj,request)).status,200);
});

test('a real Worker session reaches the Durable Object and holds an unpriced model before provider access', async()=>{
  const runtime = new Miniflare(convertV4MiniflareOptions({
    name:'guard-integration',modules:plateWorkerModules,compatibilityDate:'2026-03-24',
    compatibilityFlags:['nodejs_compat'],durableObjects:{VISION_GUARD:{className:'VisionGuard',useSQLite:true}},
    bindings:{APP_ENV:'production',VISION_PROVIDER:'openai',OPENAI_API_KEY:'fixture',
      OPENAI_VISION_MODEL:'unpriced',APP_SECURITY_TOKEN_SECRET:'fixture-only-signing-key-at-least-32-bytes'},
    outboundService(){assert.fail('an unpriced model must never be called');},
  }));
  try {
    const origin='https://fixture.invalid';
    const headers={origin,'user-agent':'budget-integration'};
    const session=await runtime.dispatchFetch(origin+'/api/vision_session',{headers});
    assert.equal(session.status,200);
    const {token}=await session.json();
    const r=await runtime.dispatchFetch(origin+'/api/vision_plate',{method:'POST',
      headers:{...headers,'content-type':'application/json','x-vision-token':token,
        cookie:session.headers.get('set-cookie').split(';')[0]},
      body:JSON.stringify({image_data_url:'data:image/png;base64,AA=='})});
    assert.equal(r.status,503);
    assert.deepEqual(await r.json(),{error:'vision_guard_unavailable'});
  } finally {await runtime.dispose();}
});
