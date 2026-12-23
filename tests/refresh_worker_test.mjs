import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {unstable_readConfig, unstable_splitSqlQuery} from 'wrangler';
import worker from '../refresh-worker/src/index.mjs';
import {recordObservation,combineObservation} from '../refresh-worker/src/observation.mjs';
import {claim} from '../refresh-worker/src/publication.mjs';
import {observe,digest,officialUrl,sourceFetch,discoveryCandidates,INDEXES,resultKind} from '../refresh-worker/src/probe.mjs';
import {boundedRead, boundedText, readJsonBody} from '../refresh-worker/src/http.mjs';
import {limitedRead} from '../refresh-worker/src/eauction.mjs';
import {recordDispatch, readControl, readPublished, persistObservations, pendingSources} from '../refresh-worker/src/control-store.mjs';
import {legacyHandbackSql, rollbackReceiptSql} from '../refresh-worker/src/receipt-store.mjs';
import {workerdModules} from './fixtures/worker-modules.mjs';

const refreshModules = await workerdModules(new URL('../refresh-worker/src/index.mjs', import.meta.url));

const pvrm='https://www.td.gov.hk/filemanager/tc/content_4806/pvrm_result_20261003_chi.pdf';
const physical='https://www.td.gov.hk/filemanager/tc/content_4804/tvrm_auction_result_20261003_chi.pdf';
const bytes=new TextEncoder().encode('%PDF-fixture');
function upstream({extra='',changed=null,physicalChanged=false,indexStatus=200,pdfStatus=200}={}) {
  return async (url,options={}) => {
    if (options.method==='HEAD') return new Response(null,{status:404});
    if (INDEXES.includes(url)) {
      if (indexStatus!==200) return new Response('unavailable',{status:indexStatus});
      const link=url.includes('/ar/index.html')?physical:INDEXES.indexOf(url)<INDEXES.length-2?pvrm:'https://www.td.gov.hk/filemanager/tc/content_4802/auction.pdf';
      return new Response(`<html><a href="${link}">3 October 2026</a>${url===INDEXES[0]?extra:''}</html>`);
    }
    return new Response(changed && url===pvrm ? '%PDF-correction' : physicalChanged && url===physical ? '%PDF-physical-correction' : bytes,{status:pdfStatus});
  };
}
async function migrate(db) {
  const dir=new URL('../refresh-worker/migrations/',import.meta.url);
  for (const name of (await readdir(dir)).filter(x=>x.endsWith('.sql')).sort()) {
    const schema=await readFile(new URL(name,dir),'utf8');
    for (const statement of unstable_splitSqlQuery(schema)) await db.prepare(statement).run();
  }
}
async function baseline() {
  const now=new Date();
  const first=await observe({}, {fetcher:upstream(),now});
  return {now,published:{sources:{[pvrm]:{kind:'pvrm',date:'2026-10-03',sha256:await digest(bytes)},[physical]:{kind:'physical',date:'2026-10-03',sha256:await digest(bytes)}},index_urls:first.index_urls,index_entries:first.index_entries,calendar_digest:first.calendar_digest}};
}

test('Refresh and E-Auction release body locks and preserve their size errors', async () => {
  const payload = new TextEncoder().encode('中文');
  for (const [reader, overflow] of [[boundedRead, 'source_too_large'], [limitedRead, 'eauction_response_too_large']]) {
    const fragmented = new Response(ReadableStream.from([payload.subarray(0, 2), payload.subarray(2)]));
    assert.deepEqual(await reader(fragmented, payload.length), payload);
    assert.equal(fragmented.body.locked, false);

    for (const [declared, expectedPulls] of [['9', 0], ['1e2', 1]]) {
      let pulls = 0;
      let cancelled = false;
      const stream = new ReadableStream({
        pull(controller) { pulls++; controller.enqueue(payload); },
        cancel() { cancelled = true; throw Error('fixture cancellation failed'); },
      }, {highWaterMark: 0});
      const response = new Response(stream, {headers: {'content-length': declared}});
      await assert.rejects(reader(response, 4), {message: overflow});
      assert.equal(pulls, expectedPulls);
      assert.equal(cancelled, true);
      assert.equal(response.body.locked, false);
    }

    const failure = Error('fixture upstream truncation');
    const truncated = new Response(new ReadableStream({
      pull(controller) { controller.error(failure); },
    }));
    await assert.rejects(reader(truncated, 8), error => error === failure);
    assert.equal(truncated.body.locked, false);
  }
});

test('Refresh parses split UTF-8 with the same limits and JSON semantics', async () => {
  const value = { label: '工具' };
  const bytes = new TextEncoder().encode('\uFEFF' + JSON.stringify(value));
  const fragmented = () => new Response(ReadableStream.from(
    Array.from(bytes, (_, index) => bytes.subarray(index, index + 1)),
  ));
  assert.deepEqual(await readJsonBody(fragmented(), bytes.length), value);
  await assert.rejects(readJsonBody(fragmented(), bytes.length - 1), { message: 'source_too_large' });
  assert.equal(await readJsonBody(new Response('null'), 4), null);
  await assert.rejects(readJsonBody(new Response('FIXTUREPRIVATEVALUE')), {
    name: 'SyntaxError', message: 'invalid_json',
  });
  const interrupted = new Error('fixture interrupted stream');
  await assert.rejects(readJsonBody(new Response(new ReadableStream({
    pull(controller) { controller.error(interrupted); },
  }))), error => error === interrupted);

  const malformed = Uint8Array.from([0x22, 0xc3, 0x22]);
  assert.equal(await readJsonBody(new Response(ReadableStream.from(
    [malformed.subarray(0, 2), malformed.subarray(2)],
  ))), '\uFFFD');
  await assert.rejects(boundedText(new Response('12345'), 4, 'eauction_response_too_large'), {
    message: 'eauction_response_too_large',
  });
});

test('unchanged sources do not require an auction or calendar import',async()=>{
  const {now,published}=await baseline();const result=await observe(published,{fetcher:upstream(),now});
  assert.equal(result.auction_changed,false);assert.equal(result.calendar_changed,false);assert.deepEqual(result.updates,[]);assert.deepEqual(result.source_errors,[]);
});
test('a new PDF and a same-URL correction both trigger verified inputs',async()=>{
  const {now,published}=await baseline();
  const correction=await observe(published,{fetcher:upstream({changed:true}),now});
  assert.equal(correction.auction_changed,true);assert.equal(correction.updates.length,1);assert.equal(correction.updates[0].sha256,await digest('%PDF-correction'));
  const added='https://www.td.gov.hk/filemanager/tc/content_4806/pvrm_result_20261004_chi.pdf';
  const result=await observe(published,{fetcher:upstream({extra:`<a href="${added}">4 October 2026</a>`}),now});
  assert.equal(result.auction_changed,true);assert(result.updates.some(item=>item.url===added));
});
test('network failures and malformed PDFs cannot become an unchanged success',async()=>{
  const {now,published}=await baseline();
  await assert.rejects(observe(published,{fetcher:upstream({indexStatus:503}),now}),/index_http_503/);
  const result=await observe(published,{fetcher:upstream({pdfStatus:503}),now});
  assert(result.source_errors.length>0);assert.equal(result.updates.length,0);
});
test('removed historical PDFs retain their published data without blocking current sources',async()=>{
  const {now,published}=await baseline();
  const retired='https://www.td.gov.hk/filemanager/tc/content_4804/tvrm_auction_result_20260912_chi.pdf';
  const source={kind:'physical',date:'2026-09-12',sha256:await digest(bytes),consumers:['physical']};
  published.sources[retired]=source;
  for (const status of [404,410]) {
    const fetcher=async(url,options)=>url===retired ? new Response('removed',{status}) : upstream()(url,options);
    const result=await observe(published,{fetcher,now,priority:[{url:retired}]});
    assert.deepEqual(result.source_errors,[]);assert.deepEqual(result.updates,[]);
    assert.equal(result.auction_changed,false);
    assert.deepEqual(result.retired_sources,[{url:retired,sha256:source.sha256,status,observed_at:now.toISOString()}]);
    assert.deepEqual(published.sources[retired],source);
    assert.equal(result.observed_hashes[retired],undefined);
  }
});
test('retirement never masks linked PDFs, new inputs, server errors or invalid content',async()=>{
  const {now,published}=await baseline();
  const archived='https://www.td.gov.hk/filemanager/tc/content_4804/tvrm_auction_result_20260912_chi.pdf';
  published.sources[archived]={kind:'physical',date:'2026-09-12',sha256:await digest(bytes),consumers:['physical']};
  const cases=[{url:physical,status:404},{url:physical,status:410},{url:archived,status:503},{url:archived,status:200,body:'not a PDF'},
    {url:archived,status:404,unpublished:true}];
  for (const item of cases) {
    const input=item.unpublished ? {...published,sources:{...published.sources,[archived]:undefined}} : published;
    if (item.unpublished) delete input.sources[archived];
    const fetcher=async(url,options)=>url===item.url ? new Response(item.body || 'unavailable',{status:item.status}) : upstream()(url,options);
    const result=await observe(input,{fetcher,now,priority:[{url:archived,kind:'physical',date:'2026-09-12'}]});
    assert(result.source_errors.some(error=>error.url===item.url),JSON.stringify(item));
    assert.deepEqual(result.retired_sources,[]);
  }
  for (const source of [{kind:'physical',date:'2026-09-12',sha256:'invalid',consumers:['physical']},
    {kind:'physical',date:'2026-09-12',sha256:await digest(bytes),consumers:[]}]) {
    const input={...published,sources:{...published.sources,[archived]:source}};
    const fetcher=async(url,options)=>url===archived ? new Response('removed',{status:404}) : upstream()(url,options);
    const result=await observe(input,{fetcher,now});
    assert(result.source_errors.some(error=>error.url===archived));assert.deepEqual(result.retired_sources,[]);
  }
});
test('calendar-only changes and registration month rollover stay independent',async()=>{
  const {now,published}=await baseline();
  const hkNow=new Date(now.getTime()+8*3600000);
  const rollover=new Date(Date.UTC(hkNow.getUTCFullYear(),hkNow.getUTCMonth()+1,1)-8*3600000);
  const result=await observe(published,{fetcher:upstream(),now:rollover});
  assert.equal(result.auction_changed,false);assert.equal(result.calendar_changed,true);
});
test('source URLs, redirects and oversized responses are bounded',async()=>{
  assert.equal(officialUrl('https://www.td.gov.hk@evil.test/a'),null);
  assert.equal(officialUrl('http://www.td.gov.hk/a'),null);
  await assert.rejects(sourceFetch(pvrm,async()=>new Response(null,{status:302,headers:{location:'https://evil.test/a'}})),/untrusted_source_redirect/);
  await assert.rejects(boundedRead(new Response('12345'),4),/source_too_large/);
  assert.equal(resultKind('https://www.td.gov.hk/filemanager/common/access%20maps%20of%20auction%20venue.pdf',INDEXES[0]),null);
  assert.equal(officialUrl('https://www.td.gov.hk/filemanager/common/result%20(2026).pdf'),'https://www.td.gov.hk/filemanager/common/result%20%282026%29.pdf');
});
test('calendar date changes in surrounding list text are detected even with unchanged links',async()=>{
  const {now,published}=await baseline();
  const fetcher=async(url,options)=>{
    if (INDEXES.slice(-2).includes(url)) return new Response('<html><li>12 October 2026 <a href="https://www.td.gov.hk/filemanager/tc/content_4802/auction.pdf">Handout</a></li></html>');
    return upstream()(url,options);
  };
  const result=await observe(published,{fetcher,now});assert.equal(result.calendar_changed,true);assert.equal(result.auction_changed,false);
});
// Minimized from TD's English/Chinese Coming Auction pages on 2026-10-14.
// The only action links use e-auction.td.gov.hk; there are no www.td.gov.hk PDF links.
const calendarTables = [
  '<table><tr><th>Date</th><th>Auction List</th></tr><tr><td>22 October noon to 26 October noon 2026</td><td>Please visit <a href="https://e-auction.td.gov.hk/en">E-Auction</a></td></tr></table>',
  '<table><tr><th>日期</th><th>⾞輛登記號碼拍賣名單</th></tr><tr><td>2026年10月22日中午至10月26日中午</td><td>參與網上拍賣詳情請瀏覽「<a href="https://e-auction.td.gov.hk/tc">拍牌易</a>」網頁</td></tr></table>',
];
const calendarPage = content => `<html><!-- CONTENT START -->${content}<!-- CONTENT END --></html>`;
test('linkless bilingual auction tables are observed and date changes trigger only calendar work',async()=>{
  const {now,published}=await baseline();
  const fetcher=async(url,options)=>INDEXES.slice(-2).includes(url)
    ? new Response(calendarPage(calendarTables[INDEXES.indexOf(url)-4])) : upstream()(url,options);
  const result=await observe(published,{fetcher,now});
  assert.equal(result.calendar_changed,true);assert.equal(result.auction_changed,false);
  assert.deepEqual(result.source_errors,[]);assert.deepEqual(result.updates,[]);
  const current={...published,calendar_digest:result.calendar_digest};
  assert.equal((await observe(current,{fetcher,now})).calendar_changed,false);
  const changed=async(url,options)=>url===INDEXES[4]
    ? new Response(calendarPage(calendarTables[0].replace('22 October','29 October'))) : fetcher(url,options);
  assert.equal((await observe(current,{fetcher:changed,now})).calendar_changed,true);
  const physical=calendarTables[0].replace('22 October noon to 26 October noon 2026','7 November 2026 (Sat)').replace(/<a.*?<\/a>/,'To be confirmed');
  assert.equal((await observe(published,{fetcher:async(url,options)=>url===INDEXES[4] ? new Response(calendarPage(physical)) : fetcher(url,options),now})).calendar_changed,true);
});
test('linkless calendar validation rejects missing content, dates and auction headers',async()=>{
  const {now,published}=await baseline();
  for (const html of ['<html>temporarily unavailable</html>',`<html>${calendarTables[0]}</html>`,
    calendarPage(calendarTables[0].replace('22 October noon to 26 October noon 2026','To be confirmed')),
    calendarPage(calendarTables[0].replace('22 October noon to 26 October noon 2026','99 October 2026')),
    calendarPage(calendarTables[0].replace('Auction List','Status')),
    calendarPage('<p>Coming Auction 22 October 2026</p>')]) {
    await assert.rejects(observe(published,{fetcher:async(url,options)=>url===INDEXES[4] ? new Response(html) : upstream()(url,options),now}),/calendar_index_empty/);
  }
});
test('authenticated source failures include a bounded cause and the failing official page',async()=>{
  const mf=new Miniflare(convertV4MiniflareOptions({modules:refreshModules,compatibilityDate:'2026-10-05',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'calendar-error'},r2Buckets:{STORE:'calendar-error'}}));
  const originalFetch=globalThis.fetch;
  try {
    const DB=await mf.getD1Database('DB'),STORE=await mf.getR2Bucket('STORE');await migrate(DB);
    const env={DB,STORE,CONTROL_TOKEN:'fixture-control',PUBLISH_TOKEN:'fixture-publish',MARKET_WRITE_TOKEN:'fixture-market',PRODUCTION_URL:'https://production.test'};
    globalThis.fetch=async(url,options)=>url===INDEXES[4] ? new Response(calendarPage('<p>No schedule</p>')) : upstream()(url,options);
    const request=()=>new Request('https://refresh.test/v1/claim',{method:'POST',headers:{Authorization:'Bearer fixture-publish'},body:JSON.stringify({scope:'check'})});
    const response=await worker.fetch(request(),env);
    assert.equal(response.status,503);
    assert.deepEqual(await response.json(),{error:'refresh_failed',cause:'calendar_index_empty',source_url:INDEXES[4]});
    globalThis.fetch=async()=>{throw new Error('internal diagnostic must stay private');};
    assert.deepEqual(await (await worker.fetch(request(),env)).json(),{error:'refresh_failed'});
  } finally {globalThis.fetch=originalFetch;await mf.dispose();}
});
test('discovery keeps cross-month filename variants and rotates a bounded batch',()=>{
  const candidates=discoveryCandidates({},new Date('2026-10-05T01:00:00Z'));
  assert(candidates.some(item=>decodeURIComponent(item.url).includes('24-28 September 2026')));
  assert(candidates.some(item=>decodeURIComponent(item.url).includes('E-Auction Result Handout 1-5 October 2026')));
});
test('private control and snapshot routes require authentication',async()=>{
  for(const path of ['/v1/status','/v1/market','/v1/market-contacts','/v1/ack']) {
    const response=await worker.fetch(new Request(`https://test.invalid${path}`),{CONTROL_TOKEN:'test-token'});
    assert.equal(response.status,404);
  }
  const health=await worker.fetch(new Request('https://test.invalid/health'),{DISPATCH_ENABLED:'false'});
  assert.deepEqual(await health.json(),{ok:true});
  const enabled=await worker.fetch(new Request('https://test.invalid/health',{headers:{authorization:'Bearer observer'}}),{CONTROL_TOKEN:'observer',EAUCTION_ENABLED:'true'});
  assert.equal((await enabled.json()).eauction_enabled,true);
});

test('refresh capabilities cannot substitute for one another',async()=>{
  const env = {CONTROL_TOKEN:'reader', PUBLISH_TOKEN:'publisher', MARKET_WRITE_TOKEN:'writer'};
  const send = (token,path,method='GET',overrides={}) => worker.fetch(new Request('https://test.invalid'+path,
    {method,headers:{authorization:'Bearer '+token}}),{...env,...overrides});
  for (const token of ['reader','publisher','writer','unknown']) {
    const health = await (await send(token,'/health')).json();
    if(token==='reader') assert.equal(health.service,'platehk-refresh');
    else assert.deepEqual(health,{ok:true});
    assert.equal((await send(token,'/v1/market-check','POST')).status,token==='writer'?204:404);
    if(token!=='writer') for (const path of ['/v1/market','/v1/market-contacts']) {
      assert.equal((await send(token,path,'PUT')).status,404);
    }
    if(token!=='publisher') {
      for(const path of ['/v1/claim','/v1/ack','/v1/release']) assert.equal((await send(token,path,'POST')).status,404);
      assert.equal((await send(token,'/v1/probe')).status,404);
    }
    if(token!=='reader') {
      for(const path of ['/v1/market','/v1/market-eligibility']) assert.equal((await send(token,path)).status,404);
      assert.equal((await send(token,'/v1/eauction','PUT')).status,404);
    }
  }
  for (const value of ['', 'reader', 'publisher']) {
    assert.equal((await send(value,'/v1/market-check','POST',{MARKET_WRITE_TOKEN:value})).status,404);
  }
});

test('unrelated publications retain corrections; acknowledgement, supersession and reversions clear them',()=>{
  const published={sources:{[pvrm]:{sha256:'original'}}};
  const previous={published_revision:'one',updates:[{url:pvrm,sha256:'corrected',baseline_sha256:'original'}]};
  const probe={updates:[],observed_hashes:{},auction_changed:false};
  assert.equal(combineObservation(probe,previous,published,'one').updates.length,1);
  assert.equal(combineObservation({...probe,observed_hashes:{[pvrm]:'original'}},previous,published,'one').updates.length,0);
  assert.equal(combineObservation(probe,previous,published,'two').updates.length,1);
  assert.equal(combineObservation(probe,previous,{sources:{[pvrm]:{sha256:'corrected'}}},'two').updates.length,0);
  assert.equal(combineObservation(probe,previous,{sources:{[pvrm]:{sha256:'newer'}}},'two').updates.length,0);
});

test('credential-free observation stores a fresh plan that collection reuses without another TD scan',async()=>{
  const mf=new Miniflare(convertV4MiniflareOptions({modules:refreshModules,compatibilityDate:'2026-10-05',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'observe-test'},r2Buckets:{STORE:'observe-test'}}));
  const originalFetch=globalThis.fetch;
  try {
    const DB=await mf.getD1Database('DB'),STORE=await mf.getR2Bucket('STORE');
    await migrate(DB);
    const {published}=await baseline();
    await STORE.put('published.json',JSON.stringify(published));
    const env={DB,STORE,PRODUCTION_URL:'https://production.test',CONTROL_TOKEN:'fixture-control',PUBLISH_TOKEN:'fixture-publish'};
    const result=await recordObservation(env,{fetcher:upstream()});
    assert.equal(result.outcome,'unchanged');
    globalThis.fetch=async(url)=>{
      assert.equal(url,'https://production.test/data/events.json');
      return Response.json({events:[]});
    };
    assert.equal((await claim(env)).outcome,'unchanged');
    await recordObservation(env,{fetcher:upstream({changed:true})});
    const market=await claim(env,{scope:'market',force:true});
    const receipt=await worker.fetch(new Request('https://refresh.test/v1/ack',{method:'POST',headers:{Authorization:'Bearer fixture-publish'},body:JSON.stringify({probe_id:market.probe_id,run_id:'123',commit_sha:'a'.repeat(40)})}),env);
    assert.equal(receipt.status,200);
    const decision=await claim(env);
    assert.equal(decision.run,true);assert.equal(decision.scope,'official');
    const probe=await (await STORE.get(`probes/${decision.probe_id}.json`)).json();
    assert.equal(probe.updates[0].sha256,await digest('%PDF-correction'));
    assert.equal((await DB.prepare('SELECT dispatch_count FROM refresh_control WHERE id=1').first()).dispatch_count,0);
  } finally {globalThis.fetch=originalFetch;await mf.dispose();}
});

test('retirement is recorded for operators while a fresh claim clears the incident without publication',async()=>{
  const mf=new Miniflare(convertV4MiniflareOptions({modules:refreshModules,compatibilityDate:'2026-10-05',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'retirement-test'},r2Buckets:{STORE:'retirement-test'}}));
  const originalFetch=globalThis.fetch;
  try {
    const DB=await mf.getD1Database('DB'),STORE=await mf.getR2Bucket('STORE');
    await migrate(DB);
    const {published}=await baseline();
    const retired='https://www.td.gov.hk/filemanager/tc/content_4804/tvrm_auction_result_20260912_chi.pdf';
    published.sources[retired]={kind:'physical',date:'2026-09-12',sha256:await digest(bytes),consumers:['physical']};
    const serialized=JSON.stringify(published);
    await STORE.put('published.json',serialized);
    await DB.prepare("UPDATE refresh_control SET last_outcome='source_unavailable',last_error='pdf_http_404' WHERE id=1").run();
    const env={DB,STORE,PRODUCTION_URL:'https://production.test'};
    globalThis.fetch=async(url,options)=>url==='https://production.test/data/events.json' ? Response.json({events:[]}) : url===retired ? new Response('removed',{status:404}) : upstream()(url,options);
    const result=await claim(env,{refresh:true});
    assert.equal(result.run,false);assert.equal(result.outcome,'unchanged');assert.equal(result.source_retired_count,1);
    assert.equal(result.source_error_count,0);
    const record=await (await STORE.get('observed.json')).json();
    assert.equal(record.retired_sources[0].url,retired);assert.equal(record.updates.length,0);
    assert.equal(await (await STORE.get('published.json')).text(),serialized);
    const state=await DB.prepare('SELECT last_error,pending_id,lease_until FROM refresh_control WHERE id=1').first();
    assert.deepEqual(state,{last_error:null,pending_id:null,lease_until:0});
  } finally {globalThis.fetch=originalFetch;await mf.dispose();}
});

test('D1 leases coalesce jobs, reject stale receipts, and release after acknowledgement',async()=>{
  const mf=new Miniflare(convertV4MiniflareOptions({modules:refreshModules,compatibilityDate:'2026-03-17',compatibilityFlags:['nodejs_compat'],bindings:{CONTROL_TOKEN:'fixture-control-token',PUBLISH_TOKEN:'fixture-publish',MARKET_WRITE_TOKEN:'fixture-market',DISPATCH_ENABLED:'false'},d1Databases:{DB:'refresh-test'},r2Buckets:{STORE:'refresh-test'}}));
  try {
    const db=await mf.getD1Database('DB');
    await migrate(db);
    const call=async(path,method='GET',data)=>mf.dispatchFetch(`https://refresh.test${path}`,{method,headers:{Authorization:method==='PUT'?'Bearer fixture-market':(method==='POST'?'Bearer fixture-publish':'Bearer fixture-control-token'),'Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});
    const first=await (await call('/v1/claim','POST',{scope:'market',force:true})).json();
    assert.equal(first.run,true);
    const duplicate=await (await call('/v1/claim','POST',{scope:'market',force:true})).json();
    assert.equal(duplicate.run,false);assert.equal(duplicate.outcome,'pending');
    const stale=await call('/v1/ack','POST',{probe_id:crypto.randomUUID(),run_id:'123',commit_sha:'a'.repeat(40)});
    assert.equal(stale.status,409);
    const accepted=await call('/v1/ack','POST',{probe_id:first.probe_id,run_id:'123',commit_sha:'a'.repeat(40)});
    assert.equal(accepted.status,200);
    assert.equal((await (await call('/v1/status')).json()).lease_until,0);
    assert.equal((await call('/v1/ack','POST',{probe_id:first.probe_id,run_id:'123',commit_sha:'a'.repeat(40)})).status,409);
    assert.equal((await call('/v1/market','PUT',{schema_version:1,source:'28car',coverage:{complete:false},signals:{}})).status,400);
    assert.equal((await call('/v1/market')).status,404);
    assert.equal((await call('/v1/market-contacts')).status,404);
    const observed=new Date().toISOString();
    const offers = {schema_version:1, source:'28car', scraped_at:observed, coverage:{complete:true}, fixtureLabel:'工具',
      signals:{TEST8:[{listing_id:'n100001', source_url:'https://m.28car.com/num_dsp.php?h_vid=100001',
        price_type:'fixed', asking_price_hkd:88000, first_seen_at:observed, last_seen_at:observed}]}};
    const payload = Buffer.from('\uFEFF' + JSON.stringify(offers));
    const split = payload.indexOf('工具') + 1;
    const upload = await mf.dispatchFetch('https://refresh.test/v1/market', {
      method: 'PUT',
      duplex: 'half',
      headers: { Authorization: 'Bearer fixture-market', 'Content-Type': 'application/json' },
      body: ReadableStream.from([payload.subarray(0, 1), payload.subarray(1, split), payload.subarray(split)]),
    });
    assert.equal(upload.status, 200);
    assert.equal((await call('/v1/market-contacts')).status, 404);
    const market = await call('/v1/market');
    assert.equal(market.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await market.json(), offers);
    assert.equal((await call('/v1/market','PUT',{...offers,scraped_at:'2000-01-01T00:00:00Z'})).status,400);
    assert.equal((await call('/v1/market','PUT',{
      ...offers, scraped_at: '2000-01-01T00:00:00Z', fresh_for_hours: 'invalid',
    })).status, 400);
    assert.equal((await call('/v1/market','PUT',{...offers, signals: Object.values(offers.signals)})).status, 400);
    assert.deepEqual(await (await call('/v1/market')).json(), offers);
    const contacts={schema_version:1,source:'28car',scraped_at:observed,coverage:{complete:true},contacts:{n100001:{plate:'TEST8',whatsapp_number:'85261112222',observed_at:observed}}};
    assert.equal((await call('/v1/market-contacts','PUT',contacts)).status,200);
    assert.equal((await call('/v1/market-contacts')).status,404);
    const restored=await call('/v1/market-eligibility');
    assert.equal(restored.headers.get('cache-control'),'no-store');
    const eligibility = {schema_version:1,source:'28car',scraped_at:observed,coverage:{complete:true},eligible:{n100001:'TEST8'}};
    assert.deepEqual(await restored.json(),eligibility);
    const malformed = await mf.dispatchFetch('https://refresh.test/v1/market-contacts', {
      method: 'PUT',
      headers: { Authorization: 'Bearer fixture-market', 'Content-Type': 'application/json' },
      body: 'FIXTUREPRIVATEVALUE',
    });
    assert.equal(malformed.status, 503);
    assert.deepEqual(await malformed.json(), { error: 'refresh_failed' });
    assert.deepEqual(await db.prepare('SELECT last_error FROM refresh_control WHERE id=1').first(), {
      last_error: 'invalid_json',
    });
    assert.deepEqual(await (await call('/v1/market-eligibility')).json(), eligibility);
    contacts.contacts.n100001.whatsapp_number='not-a-number';
    assert.equal((await call('/v1/market-contacts','PUT',contacts)).status,400);
    contacts.contacts={}; contacts.coverage.complete=false;
    assert.equal((await call('/v1/market-contacts','PUT',contacts)).status,400);
  } finally { await mf.dispose(); }
});

test('D1 retains correction B observed while publication A holds its lease',async()=>{
  const mf=new Miniflare(convertV4MiniflareOptions({modules:refreshModules,compatibilityDate:'2026-10-05',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'concurrent-publish'},r2Buckets:{STORE:'concurrent-publish'}}));
  const originalFetch=globalThis.fetch;
  try {
    const DB=await mf.getD1Database('DB'),STORE=await mf.getR2Bucket('STORE');await migrate(DB);
    const {published}=await baseline();await STORE.put('published.json',JSON.stringify(published));
    const env={DB,STORE,PRODUCTION_URL:'https://production.test',CONTROL_TOKEN:'fixture-control',PUBLISH_TOKEN:'fixture-publish'};
    globalThis.fetch=async(url,options)=>url==='https://production.test/data/events.json' ? Response.json({events:[]}) : upstream({changed:true,physicalChanged:true})(url,options);
    await recordObservation(env,{fetcher:upstream({changed:true})});
    const A=await claim(env);
    await recordObservation(env,{fetcher:upstream({changed:true,physicalChanged:true})});
    const ack=async(id,sources)=>worker.fetch(new Request('https://refresh.test/v1/ack',{method:'POST',headers:{Authorization:'Bearer fixture-publish'},body:JSON.stringify({probe_id:id,run_id:'123',commit_sha:'a'.repeat(40),sources})}),env);
    const sourcesA={...published.sources,[pvrm]:{...published.sources[pvrm],sha256:await digest('%PDF-correction'),consumers:['pvrm'],parsed:{pvrm:1}}};
    assert.equal((await ack(A.probe_id,sourcesA)).status,200);
    const remaining=(await DB.prepare('SELECT url,sha256 FROM refresh_pending_sources').all()).results;
    assert.deepEqual(remaining,[{url:physical,sha256:await digest('%PDF-physical-correction')}]);
    const B=await claim(env);assert.equal(B.run,true);
    const probe=await (await STORE.get(`probes/${B.probe_id}.json`)).json();
    assert.equal(probe.updates.length,1);assert.equal(probe.updates[0].url,physical);
    const sourcesB={...sourcesA,[physical]:{...published.sources[physical],sha256:await digest('%PDF-physical-correction'),consumers:['physical']}};
    assert.equal((await ack(B.probe_id,sourcesB)).status,409);
    sourcesB[physical].parsed={physical:1};assert.equal((await ack(B.probe_id,sourcesB)).status,200);
    assert.equal((await DB.prepare('SELECT COUNT(*) AS count FROM refresh_pending_sources').first()).count,0);
  } finally {globalThis.fetch=originalFetch;await mf.dispose();}
});

test('partial source failures hold publication and retain verified changes for a fresh retry',async()=>{
  const mf=new Miniflare(convertV4MiniflareOptions({modules:refreshModules,compatibilityDate:'2026-10-05',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'partial-failure'},r2Buckets:{STORE:'partial-failure'}}));
  const originalFetch=globalThis.fetch;
  try {
    const DB=await mf.getD1Database('DB'),STORE=await mf.getR2Bucket('STORE');await migrate(DB);
    const {published}=await baseline();await STORE.put('published.json',JSON.stringify(published));
    const env={DB,STORE,PRODUCTION_URL:'https://production.test'};
    const failed=async(url,options)=>url===physical && options?.method!=='HEAD' ? new Response('unavailable',{status:503}) : upstream({changed:true})(url,options);
    await recordObservation(env,{fetcher:failed});
    globalThis.fetch=async(url,options)=>url==='https://production.test/data/events.json' ? Response.json({events:[]}) : upstream({changed:true})(url,options);
    globalThis.fetch=async(url,options)=>url==='https://production.test/data/events.json' ? Response.json({events:[]}) : failed(url,options);
    const first=await claim(env,{scope:'official',force:true});assert.equal(first.run,false);assert.equal(first.outcome,'source_unavailable');
    const held=await claim(env);assert.equal(held.run,false);assert.equal(held.outcome,'source_unavailable');
    assert.equal((await DB.prepare('SELECT lease_until FROM refresh_control WHERE id=1').first()).lease_until,0);
    assert.equal((await DB.prepare('SELECT COUNT(*) AS count FROM refresh_pending_sources').first()).count,1);
    globalThis.fetch=async(url,options)=>url==='https://production.test/data/events.json' ? Response.json({events:[]}) : upstream({changed:true})(url,options);
    const recovered=await claim(env,{refresh:true});assert.equal(recovered.run,true);assert.equal(recovered.source_error_count,0);
  } finally {globalThis.fetch=originalFetch;await mf.dispose();}
});

test('pending archive corrections receive bounded priority even outside the normal rotation',async()=>{
  const {published}=await baseline();const target='https://www.td.gov.hk/filemanager/tc/content_4804/archive_00.pdf';
  for (let i=0;i<40;i++) published.sources[`https://www.td.gov.hk/filemanager/tc/content_4804/archive_${String(i).padStart(2,'0')}.pdf`]={kind:'physical',date:'2010-01-01',sha256:await digest(bytes)};
  const fetcher=async(url,options)=>url===target ? new Response('%PDF-correction') : upstream()(url,options);
  const ordinary=await observe(published,{fetcher,cursor:3});assert(!ordinary.updates.some(x=>x.url===target));
  const prioritized=await observe(published,{fetcher,cursor:3,priority:[{url:target}]});
  assert(prioritized.updates.some(x=>x.url===target));assert(prioritized.sources_observed<=16);
});
test('rotation retains failed sources until that exact source recovers or is qualified as retired',async()=>{
  const {now,published}=await baseline();
  const archive=i=>`https://www.td.gov.hk/filemanager/tc/content_4804/archive_${String(i).padStart(2,'0')}.pdf`;
  for (let i=0;i<40;i++) published.sources[archive(i)]={kind:'physical',date:'2010-01-01',sha256:await digest(bytes),consumers:['physical']};
  const priority=[35,36,37,38,39].map(i=>({url:archive(i),error:'pdf_http_503'}));
  const visited=[];
  const fetcher=async(url,options)=>{visited.push(url);return upstream()(url,options);};
  const held=await observe(published,{fetcher,now,cursor:0,priority});
  assert(!visited.includes(archive(39)));
  assert.deepEqual(held.source_errors,[priority[4]]);
  for (const status of [503,200,404,410]) {
    const retry=await observe(published,{now,cursor:1,priority:held.source_errors,fetcher:async(url,options)=>url===archive(39) ? new Response(status===200 ? bytes : 'unavailable',{status}) : upstream()(url,options)});
    assert.equal(retry.source_errors.length,status===503 ? 1 : 0);
    if ([404,410].includes(status)) assert.equal(retry.retired_sources[0].url,archive(39));
  }
});
test('discarded redirect, HTTP-error and oversized bodies release their source connection',async()=>{
  let cancelled=0;
  const response=(status,headers={})=>new Response(new ReadableStream({cancel(){cancelled++;}}),{status,headers});
  await assert.rejects(sourceFetch(pvrm,async()=>response(302,{location:'https://evil.test/'})),/untrusted_source_redirect/);
  assert.equal(cancelled,1);
  await assert.rejects(boundedRead(response(200,{'content-length':'9'}),8),/source_too_large/);
  assert.equal(cancelled,2);
  await assert.rejects(observe({}, {fetcher:async()=>response(503)}),/index_http_503/);
  assert.equal(cancelled,3);
});

test('native Workerd follows only one trusted TD redirect and leaves 304 alone', async () => {
  const config = unstable_readConfig({config: fileURLToPath(new URL('../refresh-worker/wrangler.jsonc', import.meta.url))});
  const origin = 'https://www.td.gov.hk';
  const initial = origin + '/fixture/first';
  const wrapper = {
    type: 'ESModule',
    path: fileURLToPath(new URL('../refresh-worker/src/redirect-test-fixture.mjs', import.meta.url)),
    contents: `
      import { sourceFetch } from './probe.mjs';
      export default { async fetch() {
        try { return await sourceFetch(${JSON.stringify(initial)}); }
        catch (error) { return Response.json({error: error.message}, {status: 502}); }
      }};
    `,
  };
  let calls = [];
  let nextResponse = new Map();
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: [wrapper, ...refreshModules],
    compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
    outboundService(request) {
      calls.push(request.url);
      const response = nextResponse.get(request.url);
      assert.ok(response, `unexpected outbound request: ${request.url}`);
      return response();
    },
  }));
  try {
    const second = origin + '/fixture/second';
    const redirect = (location) => new Response('redirect', {status: 302, headers: location ? {location} : {}});
    const cases = [
      {first: () => redirect('/fixture/second'), next: () => new Response('official body'),
        status: 200, body: 'official body', calls: [initial, second]},
      {first: () => redirect('/fixture/second'), next: () => redirect('/fixture/third'),
        status: 502, error: 'source_redirect_limit', calls: [initial, second]},
      {first: () => new Response(null, {status: 304}), status: 304, body: '', calls: [initial]},
      ...[undefined, 'https://[invalid', 'https://redirect.invalid/'].map(location => ({
        first: () => redirect(location), status: 502, error: 'untrusted_source_redirect', calls: [initial],
      })),
    ];
    for (const fixture of cases) {
      calls = [];
      nextResponse = new Map([[initial, fixture.first], [second, fixture.next]]);
      const response = await mf.dispatchFetch('https://refresh.test/source');
      assert.equal(response.status, fixture.status);
      if (fixture.error) assert.deepEqual(await response.json(), {error: fixture.error});
      else assert.equal(await response.text(), fixture.body);
      assert.deepEqual(calls, fixture.calls);
    }
  } finally { await mf.dispose(); }
});
test('an absent optional discovery candidate clears its previous HEAD error',async()=>{
  const {now,published}=await baseline();
  const candidate=discoveryCandidates(published.sources,now)[0];
  let heads=0;
  const result=await observe(published,{fetcher:async(url,options)=>{if(options?.method==='HEAD') heads++;return upstream()(url,options);},now,cursor:3,priority:[{url:candidate.url,error:'discovery_http_503'}]});
  assert.equal(heads,12);
  assert.deepEqual(result.source_errors,[]);
  assert(!result.updates.some(item=>item.url===candidate.url));
});
test('cached observations from a different observer version are refreshed before a claim',async()=>{
  const mf=new Miniflare(convertV4MiniflareOptions({modules:refreshModules,compatibilityDate:'2026-10-05',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'observation-version'},r2Buckets:{STORE:'observation-version'}}));
  const originalFetch=globalThis.fetch;
  try {
    const DB=await mf.getD1Database('DB'),STORE=await mf.getR2Bucket('STORE');await migrate(DB);
    const {published}=await baseline();await STORE.put('published.json',JSON.stringify(published));
    const env={DB,STORE,PRODUCTION_URL:'https://production.test',CONTROL_TOKEN:'fixture-control',PUBLISH_TOKEN:'fixture-publish'};
    await recordObservation(env,{fetcher:upstream()});
    const cached=await (await STORE.get('observed.json')).json();
    cached.observer_source_revision='older-observer';await STORE.put('observed.json',JSON.stringify(cached));
    let indexCalls=0;
    globalThis.fetch=async(url,options)=>{
      if (url==='https://production.test/data/events.json') return Response.json({events:[]});
      if (INDEXES.includes(url)) indexCalls++;
      return upstream()(url,options);
    };
    assert.equal((await claim(env)).outcome,'unchanged');assert.equal(indexCalls,6);
    const response=await worker.fetch(new Request('https://refresh.test/v1/status',{headers:{Authorization:'Bearer fixture-control'}}),env);
    const status=await response.json();
    assert.equal(status.source_observation.source_revision,status.source_revision);
    assert.equal(status.source_observation.source_error_count,0);
    assert.equal(status.last_error,null);
  } finally {globalThis.fetch=originalFetch;await mf.dispose();}
});
test('unchanged source checks remain unchanged in later months and years',async(context)=>{
  const originalFetch=globalThis.fetch;
  try {
    for (const date of ['2026-11-02T10:00:00Z','2027-01-02T10:00:00Z','2030-01-02T10:00:00Z']) {
      context.mock.timers.enable({apis:['Date'],now:Date.parse(date)});
      const mf=new Miniflare(convertV4MiniflareOptions({modules:refreshModules,compatibilityDate:'2026-10-05',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'future-month'},r2Buckets:{STORE:'future-month'}}));
      try {
        const DB=await mf.getD1Database('DB'),STORE=await mf.getR2Bucket('STORE');await migrate(DB);
        const {published}=await baseline();await STORE.put('published.json',JSON.stringify(published));
        const env={DB,STORE,PRODUCTION_URL:'https://production.test'};
        assert.equal((await recordObservation(env,{fetcher:upstream()})).outcome,'unchanged',date);
        globalThis.fetch=async(url)=>{assert.equal(url,'https://production.test/data/events.json');return Response.json({events:[]});};
        const decision=await claim(env);
        assert.equal(decision.run,false,date);assert.equal(decision.outcome,'unchanged',date);
      } finally {await mf.dispose();context.mock.timers.reset();}
    }
  } finally {globalThis.fetch=originalFetch;}
});

test('revamped TD indexes distinguish datasets and observe dates in adjacent table cells',async()=>{
  assert(INDEXES.every(url=>url.includes('/vehicle_registration_mark_n/')));
  const personal='https://www.td.gov.hk/filemanager/tc/content_5436/pvrm_result_20261003_chi.pdf';
  const traditional='https://www.td.gov.hk/filemanager/tc/content_5416/TVRMs%20Auction%20Result%20Handout%203%20Oct%202026.pdf';
  assert.equal(resultKind(traditional,INDEXES[0]),'physical');
  assert.equal(resultKind(personal,INDEXES[0]),'pvrm');
  assert.equal(resultKind('https://www.td.gov.hk/filemanager/tc/content_5438/20080223ret.pdf',`${INDEXES[0].split('/ar/')[0]}/ar/lnyar/index.html`),'pvrm');
  const makeFetcher=date=>async(url,options={})=>{
    if(options.method==='HEAD') return new Response(null,{status:404});
    if(!INDEXES.includes(url)) return new Response(bytes);
    if(url.includes('/ca/')) return new Response(`<html><!-- CONTENT START --><table><tr><td>${date}</td><td><a href="https://www.td.gov.hk/filemanager/tc/content_5419/PVRM%20Auction%20Handout%20for%2010.10.2026.Chi.pdf">Auction List (morning)</a></td></tr><tr><td>22 October noon to 26 October noon 2026</td></tr></table><!-- CONTENT END --></html>`);
    return new Response(`<html><a href="${url.includes('/ar/index')?traditional:personal}">3 October 2026</a></html>`);
  };
  const first=await observe({}, {fetcher:makeFetcher('10 October 2026'),now:new Date('2026-10-09T07:00:00Z')});
  assert(first.updates.some(x=>x.kind==='pvrm'));
  assert(first.updates.some(x=>x.kind==='physical' && x.date==='2026-10-03'));
  const second=await observe({sources:Object.fromEntries(first.updates.map(x=>[x.url,x])),index_urls:first.index_urls,index_entries:first.index_entries,calendar_digest:first.calendar_digest},{fetcher:makeFetcher('11 October 2026'),now:new Date('2026-10-09T07:00:00Z')});
  assert.equal(second.calendar_changed,true);
});

test('configured E-Auction coverage requires a fresh authenticated collection receipt',async()=>{
  const mf=new Miniflare(convertV4MiniflareOptions({modules:refreshModules,compatibilityDate:'2026-10-05',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'eauction-coverage'},r2Buckets:{STORE:'eauction-coverage'}}));
  const originalFetch=globalThis.fetch;
  try {
    const DB=await mf.getD1Database('DB'),STORE=await mf.getR2Bucket('STORE');await migrate(DB);
    const {published}=await baseline();await STORE.put('published.json',JSON.stringify(published));
    const env={DB,STORE,CONTROL_TOKEN:'fixture-control',PUBLISH_TOKEN:'fixture-publish',MARKET_WRITE_TOKEN:'fixture-market',PRODUCTION_URL:'https://production.test',EAUCTION_ENABLED:'true'};
    globalThis.fetch=async(url,options)=>url==='https://production.test/data/events.json' ? Response.json({events:[]}) : upstream()(url,options);
    const missing=await claim(env);assert.equal(missing.run,false);assert.equal(missing.outcome,'source_unavailable');
    const item={url:'https://e-auction.td.gov.hk/en/auctions/history?result=78&date=2026-11-05',id:78,kind:'eauction',date:'2026-11-05',end_date:'2026-11-09',sha256:'a'.repeat(64),content_sha256:'b'.repeat(64)};
    const put=payload=>worker.fetch(new Request('https://refresh.test/v1/eauction',{method:'PUT',headers:{Authorization:'Bearer fixture-control'},body:JSON.stringify(payload)}),env);
    assert.equal((await put({checked_at:new Date().toISOString(),sources:[{...item,url:'https://evil.test/a'}]})).status,400);
    assert.equal((await put({checked_at:new Date().toISOString(),sources:[item]})).status,200);
    const statusRequest=()=>worker.fetch(new Request('https://refresh.test/v1/status',{headers:{Authorization:'Bearer fixture-control'}}),env);
    assert.equal((await (await statusRequest()).json()).eauction_observation.unpublished_sources,1);
    const ready=await claim(env);assert.equal(ready.run,true);assert.equal(ready.scope,'official');
    const probe=await (await STORE.get(`probes/${ready.probe_id}.json`)).json();
    assert(probe.updates.some(source=>source.url===item.url && source.sha256===item.sha256 && source.content_sha256===item.content_sha256));
    const sources={...published.sources,[item.url]:{...item,consumers:['eauction'],parsed:{eauction:220}}};
    const acknowledge = sources => worker.fetch(new Request('https://refresh.test/v1/ack',{method:'POST',headers:{Authorization:'Bearer fixture-publish'},body:JSON.stringify({probe_id:ready.probe_id,run_id:'123',commit_sha:'a'.repeat(40),sources})}),env);
    const mismatch = await acknowledge({...sources, [item.url]: {...sources[item.url], content_sha256: 'c'.repeat(64)}});
    assert.equal(mismatch.status, 409);
    assert.deepEqual(await mismatch.json(), {error: 'source_hash_mismatch'});
    const ack = await acknowledge(sources);
    assert.equal(ack.status,200);assert.deepEqual(await ack.json(),{published:true});
    assert.equal((await (await statusRequest()).json()).eauction_observation.unpublished_sources,0);
    const followup=await claim(env);assert.equal(followup.run,false);assert.equal(followup.outcome,'unchanged');

  } finally {globalThis.fetch=originalFetch;await mf.dispose();}
});

async function withRefreshFaultFixture(run) {
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: refreshModules, compatibilityDate: '2026-10-05', compatibilityFlags: ['nodejs_compat'],
    d1Databases: {DB: 'refresh-fault-test'}, r2Buckets: {STORE: 'refresh-fault-test'},
  }));
  try {
    const DB = await mf.getD1Database('DB');
    const STORE = await mf.getR2Bucket('STORE');
    await migrate(DB);
    const env = {DB, STORE, CONTROL_TOKEN: 'fixture-control', PUBLISH_TOKEN:'fixture-publish', MARKET_WRITE_TOKEN:'fixture-market', PRODUCTION_URL: 'https://production.test'};
    const call = (path, payload, overrides) => worker.fetch(new Request(`https://refresh.test${path}`, {
      method: payload === undefined ? 'GET' : 'POST',
      headers: {Authorization: 'Bearer fixture-publish'},
      body: payload === undefined ? undefined : JSON.stringify(payload),
    }), {...env, ...overrides});
    const storeWith = overrides => ({
      get: STORE.get.bind(STORE), put: STORE.put.bind(STORE), delete: STORE.delete.bind(STORE), ...overrides,
    });
    await run({env, call, storeWith});
  } finally {
    await mf.dispose();
  }
}

const receiptFor = probe_id => ({probe_id, run_id: '123', commit_sha: 'a'.repeat(40)});

test('a failed probe write cannot strand a refresh lease', () => withRefreshFaultFixture(async ({call, storeWith}) => {
  const failure = await call('/v1/claim', {scope: 'market'}, {
    STORE: storeWith({async put() { throw new Error('fixture probe write failed'); }}),
  });
  assert.equal(failure.status, 503);
  const state = await (await call('/v1/status')).json();
  assert.equal(state.pending_id, null);
  assert.equal(state.lease_until, 0);

  const decision = await (await call('/v1/claim', {scope: 'market'})).json();
  assert.equal(decision.run, true);
  const probe = await (await call(`/v1/probe?id=${decision.probe_id}`)).json();
  assert.equal(probe.probe_id, decision.probe_id);
}));

test('simultaneous claims retain exactly the winning probe', () => withRefreshFaultFixture(async ({env, call, storeWith}) => {
  const gate = Promise.withResolvers();
  const timer = setTimeout(() => gate.reject(new Error('fixture expected two staged probes')), 3000);
  let stagedCount = 0;
  const STORE = storeWith({async put(...args) {
    await env.STORE.put(...args);
    if (++stagedCount === 2) gate.resolve();
    await gate.promise;
  }});
  try {
    const responses = await Promise.all([
      call('/v1/claim', {scope: 'market'}, {STORE}),
      call('/v1/claim', {scope: 'market'}, {STORE}),
    ]);
    const decisions = await Promise.all(responses.map(response => response.json()));
    const winner = decisions.find(decision => decision.run);
    assert.ok(winner);
    assert.equal(decisions.filter(decision => decision.run).length, 1);
    assert.equal(decisions.find(decision => !decision.run).outcome, 'pending');
    const {objects} = await env.STORE.list({prefix: 'probes/'});
    assert.deepEqual(objects.map(object => object.key), [`probes/${winner.probe_id}.json`]);
  } finally {
    clearTimeout(timer);
  }
}));

test('a failed acknowledgement write returns a bounded error and can be retried', () => withRefreshFaultFixture(async ({call, storeWith}) => {
  const decision = await (await call('/v1/claim', {scope: 'market'})).json();
  const receipt = receiptFor(decision.probe_id);
  const failure = await call('/v1/ack', receipt, {
    STORE: storeWith({async put() { throw new Error('fixture publication write failed'); }}),
  });
  assert.equal(failure.status, 503);
  assert.deepEqual(await failure.json(), {error: 'refresh_failed'});
  assert.equal((await (await call('/v1/status')).json()).pending_id, decision.probe_id);
  assert.equal((await call('/v1/ack', receipt)).status, 200);
  assert.equal((await (await call('/v1/status')).json()).lease_until, 0);
}));

test('an acknowledgement that expires during its R2 reads does not write publication state', () => withRefreshFaultFixture(async ({env, call, storeWith}) => {
  const decision = await (await call('/v1/claim', {scope: 'market'})).json();
  const receipt = receiptFor(decision.probe_id);
  await env.DB.prepare("UPDATE refresh_control SET last_run_id='122' WHERE id=1").run();
  await env.STORE.put('published.json', JSON.stringify({run_id: '122'}));
  const STORE = storeWith({async get(key) {
    if (key === 'published.json') {
      await env.DB.prepare('UPDATE refresh_control SET lease_until = 0 WHERE id = 1').run();
    }
    return env.STORE.get(key);
  }});
  const stale = await call('/v1/ack', receipt, {STORE});
  assert.equal(stale.status, 409);
  assert.deepEqual(await stale.json(), {error: 'stale_receipt'});
  assert.deepEqual(await (await env.STORE.get('published.json')).json(), {run_id: '122'});
}));

test('D1 publication failure rolls back correction removal and keeps the receipt retryable', () => withRefreshFaultFixture(async ({env, call}) => {
  const originalFetch = globalThis.fetch;
  const {published} = await baseline();
  await env.STORE.put('published.json', JSON.stringify(published));
  try {
    globalThis.fetch = (url, options) => url === 'https://production.test/data/events.json'
      ? Response.json({events: []}) : upstream({changed: true})(url, options);
    const decision = await (await call('/v1/claim', {scope: 'official', force: true})).json();
    assert.equal(decision.run, true);
    const receipt = {
      ...receiptFor(decision.probe_id),
      sources: {...published.sources, [pvrm]: {
        ...published.sources[pvrm], sha256: await digest('%PDF-correction'), parsed: {pvrm: 1},
      }},
    };

    await env.DB.prepare(`CREATE TRIGGER fixture_block_publication BEFORE UPDATE ON refresh_control
      WHEN NEW.last_outcome = 'published' BEGIN
        SELECT RAISE(ABORT, 'fixture publication transaction failed');
      END`).run();
    const failed = await call('/v1/ack', receipt);
    assert.equal(failed.status, 503);
    const held = await (await call('/v1/status')).json();
    assert.equal(held.pending_id, decision.probe_id);
    assert.equal(held.pending_source_count, 1);
    assert.equal(held.last_run_id, null);
    assert.equal((await call(`/v1/probe?id=${decision.probe_id}`)).status, 200);

    await env.DB.prepare('DROP TRIGGER fixture_block_publication').run();
    assert.equal((await call('/v1/ack', receipt)).status, 200);
    const committed = await (await call('/v1/status')).json();
    assert.equal(committed.pending_source_count, 0);
    assert.equal(committed.lease_until, 0);
    assert.equal(committed.last_run_id, '123');
  } finally {
    globalThis.fetch = originalFetch;
  }
}));

test('an uncertain D1 acquisition keeps its staged probe available', () => withRefreshFaultFixture(async ({env, call}) => {
  const DB = {
    prepare(sql) {
      const statement = env.DB.prepare(sql);
      if (!sql.includes("last_outcome='claimed'")) return statement;
      return {bind(...args) {
        return {async run() {
          await statement.bind(...args).run();
          throw new Error('fixture lost the acquisition response after commit');
        }};
      }};
    },
  };
  assert.equal((await call('/v1/claim', {scope: 'market'}, {DB})).status, 503);
  const active = await (await call('/v1/status')).json();
  assert.ok(active.pending_id);
  const probe = await (await call(`/v1/probe?id=${active.pending_id}`)).json();
  assert.equal(probe.probe_id, active.pending_id);
}));

test('an unchanged scan finishing after acquisition preserves the active outcome', () => withRefreshFaultFixture(async ({env, call}) => {
  const originalFetch = globalThis.fetch;
  const {published} = await baseline();
  await env.STORE.put('published.json', JSON.stringify(published));
  const calendarRequested = Promise.withResolvers();
  const calendar = Promise.withResolvers();
  try {
    globalThis.fetch = (url, options) => {
      if (url !== 'https://production.test/data/events.json') return upstream()(url, options);
      calendarRequested.resolve();
      return calendar.promise;
    };
    const scan = call('/v1/claim', {scope: 'check'});
    try {
      await calendarRequested.promise;
      const market = await (await call('/v1/claim', {scope: 'market'})).json();
      assert.equal(market.run, true);
      calendar.resolve(Response.json({events: []}));
      assert.equal((await (await scan).json()).outcome, 'unchanged');
      const active = await (await call('/v1/status')).json();
      assert.equal(active.pending_id, market.probe_id);
      assert.equal(active.last_outcome, 'claimed');
    } finally {
      calendar.resolve(Response.json({events: []}));
      await scan;
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
}));

test('a failed diagnostics write cannot mask the original controller failure', async () => {
  let calls = 0;
  const env = {
    CONTROL_TOKEN: 'fixture-control', PUBLISH_TOKEN:'fixture-publish', MARKET_WRITE_TOKEN:'fixture-market', OBSERVER_ENABLED: 'true',
    DB: {prepare() {
      calls++;
      throw new Error(calls % 2 === 1 ? 'fixture primary failure' : 'fixture diagnostics failure');
    }},
  };
  const response = await worker.fetch(new Request('https://refresh.test/v1/claim', {
    method: 'POST', headers: {Authorization: 'Bearer fixture-publish'}, body: JSON.stringify({scope: 'market'}),
  }), env);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {error: 'refresh_failed'});

  let scheduled;
  await worker.scheduled({scheduledTime: Date.now()}, env, {waitUntil(job) { scheduled = job; }});
  await assert.rejects(scheduled, /fixture primary failure/);
  assert.equal(calls, 4);
});

test('an unrelated request failure preserves claimed and dispatched phases until expiry', () => withRefreshFaultFixture(async ({env, call}) => {
  const lease = await (await call('/v1/claim', {scope: 'market'})).json();
  assert.equal(lease.run, true);

  for (const phase of ['claimed', 'dispatched', 'expired']) {
    if (phase === 'dispatched') await recordDispatch(env, lease.probe_id);
    if (phase === 'expired') await env.DB.prepare('UPDATE refresh_control SET lease_until=0 WHERE id=1').run();
    await env.DB.prepare("UPDATE refresh_control SET last_checked_at='2000-01-01T00:00:00.000Z' WHERE id=1").run();
    const before = await (await call('/v1/status')).json();
    const malformed = await worker.fetch(new Request('https://refresh.test/v1/market-contacts', {
      method: 'PUT', headers: {Authorization: 'Bearer fixture-market'}, body: '{',
    }), env);
    assert.equal(malformed.status, 503);
    assert.deepEqual(await malformed.json(), {error: 'refresh_failed'});
    const after = await (await call('/v1/status')).json();
    assert.equal(after.last_outcome, phase === 'expired' ? 'failed' : phase);
    assert.equal(after.last_error, 'invalid_json');
    assert.ok(after.last_checked_at > before.last_checked_at);
    for (const key of ['pending_id', 'pending_scope', 'lease_until', 'cursor', 'dispatch_count']) {
      assert.equal(after[key], before[key], key);
    }
  }
}));

function withScheduledDispatch(run, wrapEnv = env => env) {
  return withRefreshFaultFixture(async ({env, call}) => {
    const {published} = await baseline();
    await env.STORE.put('published.json', JSON.stringify(published));
    const originalFetch = globalThis.fetch;
    const started = Promise.withResolvers();
    const delivery = Promise.withResolvers();
    const scheduledEnv = wrapEnv({
      ...env, OBSERVER_ENABLED: 'true', DISPATCH_ENABLED: 'true',
      GITHUB_REPOSITORY: 'example/fixture', GITHUB_DISPATCH_TOKEN: 'fixture-dispatch',
    });
    let attempts = 0;
    globalThis.fetch = (url, options) => {
      if (url === 'https://api.github.com/repos/example/fixture/actions/workflows/auto-update.yml/dispatches') {
        attempts++;
        assert.equal(options.method, 'POST');
        assert.equal(options.redirect, 'manual');
        started.resolve(JSON.parse(options.body).inputs.probe_id);
        return delivery.promise;
      }
      if (url === 'https://production.test/data/events.json') return Response.json({events: []});
      return upstream({changed: true})(url, options);
    };
    let job;
    try {
      await worker.scheduled({scheduledTime: Date.now()}, scheduledEnv, {waitUntil(task) { job = task; }});
      const probeId = await Promise.race([
        started.promise,
        job.then(() => assert.fail('schedule ended before dispatch')),
      ]);
      assert.equal((await (await call('/v1/status')).json()).pending_id, probeId);
      await run({env, call, job, probeId, delivery});
      assert.equal(attempts, 1);
    } finally {
      delivery.resolve(new Response(null, {status: 503}));
      try { await job?.catch(() => {}); } finally { globalThis.fetch = originalFetch; }
    }
  });
}

for (const superseded of [false, true]) {
  test(superseded
    ? 'a stale scheduled dispatch rejection leaves its successor phase and diagnostics untouched'
    : 'a scheduled dispatch rejection retains its owned lease release outcome',
  () => withScheduledDispatch(async ({env, call, job, probeId, delivery}) => {
    let successor;
    if (superseded) {
      await env.DB.prepare('UPDATE refresh_control SET lease_until=0 WHERE id=1').run();
      successor = await (await call('/v1/claim', {scope: 'market'})).json();
      assert.equal(successor.run, true);
      assert.notEqual(successor.probe_id, probeId);
    }
    delivery.resolve(new Response(null, {status: 403}));
    await assert.rejects(job, {message: 'github_dispatch_http_403'});

    const state = await (await call('/v1/status')).json();
    assert.equal(state.dispatch_count, 0);
    assert.equal(await env.STORE.get(`probes/${probeId}.json`), null);
    if (superseded) {
      assert.equal(state.pending_id, successor.probe_id);
      assert.equal(state.last_outcome, 'claimed');
      assert.equal(state.last_error, null);
      assert.ok(await env.STORE.get(`probes/${successor.probe_id}.json`));
    } else {
      assert.equal(state.pending_id, null);
      assert.equal(state.lease_until, 0);
      assert.equal(state.last_outcome, 'dispatch_failed');
      assert.equal(state.last_error, 'github_dispatch_http_403');
    }
  }));
}

test('a lost GitHub dispatch response leaves the same probe available without retry', () => withScheduledDispatch(
  async ({job, call, probeId, delivery}) => {
    delivery.reject(new Error('fixture lost dispatch response'));
    await assert.rejects(job, {message: 'fixture lost dispatch response'});
    const state = await (await call('/v1/status')).json();
    assert.equal(state.pending_id, probeId);
    assert.equal(state.last_outcome, 'claimed');
    assert.equal(state.dispatch_count, 0);
    assert.equal((await (await call(`/v1/probe?id=${probeId}`)).json()).probe_id, probeId);
    assert.deepEqual(await (await call('/v1/claim', {scope: 'market'})).json(), {
      run: false, outcome: 'pending', probe_id: probeId,
    });
  },
));

for (const status of [200, 307, 408, 500, 502, 503, 504]) {
  test(`GitHub dispatch HTTP ${status} leaves unconfirmed acceptance with the same probe`, () => withScheduledDispatch(
    async ({job, call, probeId, delivery}) => {
      let discarded = false;
      const body = new ReadableStream({cancel() { discarded = true; }});
      delivery.resolve(new Response(body, {status}));
      await assert.rejects(job, {message: `github_dispatch_http_${status}`});
      const state = await (await call('/v1/status')).json();
      assert.equal(state.pending_id, probeId);
      assert.equal(state.last_outcome, 'claimed');
      assert.equal(state.dispatch_count, 0);
      assert.ok(state.lease_until > Math.floor(Date.now() / 1000));
      const probe = await (await call(`/v1/probe?id=${probeId}`)).json();
      assert.equal(probe.probe_id, probeId);
      assert.deepEqual(await (await call('/v1/claim', {scope: 'market'})).json(), {
        run: false, outcome: 'pending', probe_id: probeId,
      });
      assert.equal(discarded, true);
    },
  ));
}

test('a successful dispatch advances only an active phase and still counts an expired acceptance', () => withScheduledDispatch(
  async ({env, job, call, probeId, delivery}) => {
    await env.DB.prepare('UPDATE refresh_control SET lease_until=0 WHERE pending_id=?').bind(probeId).run();
    const failure = await worker.fetch(new Request('https://refresh.test/v1/market-contacts', {
      method: 'PUT', headers: {Authorization: 'Bearer fixture-market'}, body: '{',
    }), env);
    assert.equal(failure.status, 503);
    delivery.resolve(new Response(null, {status: 204}));
    await job;
    const state = await (await call('/v1/status')).json();
    assert.equal(state.pending_id, probeId);
    assert.equal(state.last_outcome, 'failed');
    assert.equal(state.last_error, 'invalid_json');
    assert.equal(state.dispatch_count, 1);
    assert.equal((await call(`/v1/probe?id=${probeId}`)).status, 409);
  },
));

test('a successful active dispatch marks its lease once and keeps its probe', () => withScheduledDispatch(
  async ({job, call, probeId, delivery}) => {
    delivery.resolve(new Response(null, {status: 204}));
    await job;
    const state = await (await call('/v1/status')).json();
    assert.equal(state.pending_id, probeId);
    assert.equal(state.last_outcome, 'dispatched');
    assert.equal(state.dispatch_count, 1);
    assert.equal((await (await call(`/v1/probe?id=${probeId}`)).json()).probe_id, probeId);
  },
));

for (const committed of [false, true]) {
  test(`a confirmed dispatch retains its probe if the D1 response is lost ${committed ? 'after' : 'before'} the marker commits`,
    () => withScheduledDispatch(async ({job, call, probeId, delivery}) => {
      delivery.resolve(new Response(null, {status: 204}));
      await assert.rejects(job, {message: 'fixture lost D1 dispatch marker'});
      const state = await (await call('/v1/status')).json();
      assert.equal(state.pending_id, probeId);
      assert.equal(state.last_outcome, committed ? 'dispatched' : 'claimed');
      assert.equal(state.dispatch_count, committed ? 1 : 0);
      const probe = await (await call(`/v1/probe?id=${probeId}`)).json();
      assert.equal(probe.probe_id, probeId);
      const sources = Object.fromEntries(probe.updates.map(item => [item.url, {
        kind: item.kind, sha256: item.sha256, content_sha256: item.content_sha256,
        parsed: {[item.kind]: 1},
      }]));
      const receipt = await call('/v1/ack', {...receiptFor(probeId), sources});
      assert.equal(receipt.status, 200);
      assert.deepEqual(await receipt.json(), {published: true});
    }, env => ({
      ...env,
      DB: {
        batch: env.DB.batch.bind(env.DB),
        prepare(sql) {
          const statement = env.DB.prepare(sql);
          if (!sql.includes('dispatch_count=dispatch_count+1')) return statement;
          return {bind(...args) {
            return {async run() {
              if (committed) await statement.bind(...args).run();
              throw new Error('fixture lost D1 dispatch marker');
            }};
          }};
        },
      },
    })));
}

const day = '2026-11-05';
const markSource = i => `https://www.td.gov.hk/filemanager/tc/content_4804/receipt-fixture-${i}.pdf`;
const oldHash = '0'.repeat(64), newHash = '1'.repeat(64), laterHash = '2'.repeat(64);
const testSource = sha256 => ({kind:'physical',date:day,sha256,parsed:{physical:1}});
const sample = (url,sha256,observed_at) => ({url,kind:'physical',date:day,sha256,observed_at});
const t0 = '2026-11-05T00:00:00.000Z', t1 = '2026-11-05T01:00:00.000Z', t2 = '2026-11-05T02:00:00.000Z';

async function startPublication(env, sources) {
  const id = crypto.randomUUID();
  await env.STORE.put('probes/'+id+'.json',JSON.stringify({scope:'official',probe_id:id,checked_at:t1,
    updates:[],index_entries:[],index_urls:Object.keys(sources)}));
  const claim = await env.DB.prepare(`UPDATE refresh_control SET pending_id=?,pending_scope='official',lease_until=unixepoch()+600
    WHERE id=1 AND pending_id IS NULL`).bind(id).run();
  assert.equal(claim.meta.changes,1);
  return {...receiptFor(id),sources};
}

async function seedLegacy(env, urls) {
  const legacy = {run_id:'122',published_at:t0,commit_sha:'b'.repeat(40),
    sources:Object.fromEntries(urls.map(url=>[url,testSource(oldHash)]))};
  await env.STORE.put('published.json',JSON.stringify(legacy));
  await env.DB.prepare('UPDATE refresh_control SET last_run_id=?,last_published_at=? WHERE id=1').bind('122',t0).run();
  return legacy;
}

for (const interruption of ['before staging','during staging','before D1 commit']) {
  test(`receipt remains authoritative on lease expiry ${interruption}`, () => withRefreshFaultFixture(async ({env,call,storeWith}) => {
    const url=markSource(1), prior=await seedLegacy(env,[url]);
    await persistObservations(env,[sample(url,newHash,t0)],prior);
    const before=await pendingSources(env);
    const payload=await startPublication(env,{[url]:testSource(newHash)});
    const expire=()=>env.DB.prepare('UPDATE refresh_control SET lease_until=0 WHERE id=1').run();
    if (interruption==='before staging') await expire();
    const STORE=storeWith({async put(key,value,options) {
      if (key.startsWith('receipts/') && JSON.parse(value)?.run_id==='123' && interruption==='during staging') await expire();
      return env.STORE.put(key,value,options);
    }});
    const DB={prepare:env.DB.prepare.bind(env.DB), async batch(statements) {
      if (interruption==='before D1 commit') await expire();
      return env.DB.batch(statements);
    }};
    assert.equal((await call('/v1/ack',payload,{DB,STORE})).status,409);
    assert.deepEqual(await readPublished(env),prior);
    assert.deepEqual(await pendingSources(env),before);
    const state=await readControl(env);
    assert.equal(state.receipt_epoch,0);
    assert.equal(state.last_run_id,'122');
    assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM refresh_receipts').first()).n,0);
    assert.equal((await env.STORE.list({prefix:'receipts/'})).objects.length,interruption==='before staging'?0:2);
  }));
}

test('two competing publications expose one receipt and retain the other correction', () => withRefreshFaultFixture(async ({env,call,storeWith}) => {
  const a=markSource(1), b=markSource(2), prior=await seedLegacy(env,[a,b]);
  await persistObservations(env,[sample(a,newHash,t0),sample(b,newHash,t0)],prior);
  const one=await startPublication(env,{...prior.sources,[a]:testSource(newHash)});
  const two={...one,run_id:'124',sources:{...prior.sources,[b]:testSource(newHash)}};
  const both=Promise.withResolvers();
  let staged=0;
  const timer=setTimeout(()=>both.reject(Error('both publications must stage')),5000);
  const STORE=storeWith({async put(key,value,options) {
    const object=await env.STORE.put(key,value,options);
    if (JSON.parse(value).run_id!=='122') {
      if (++staged===2) both.resolve();
      await both.promise;
    }
    return object;
  }});
  try {
    const results=await Promise.all([one,two].map(payload=>call('/v1/ack',payload,{STORE})));
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    const winner=results[0].status===200 ? one : two;
    const state=await (await call('/v1/status')).json();
    assert.equal(state.last_run_id,winner.run_id);
    assert.equal(state.receipt_epoch,1);
    assert.equal(state.pending_source_count,1);
    assert.deepEqual((await readPublished(env)).sources,winner.sources);
    assert.deepEqual((await pendingSources(env)).map(row=>row.url),[winner===one ? b : a]);
  } finally { clearTimeout(timer); }
}));

test('a lost D1 success response resolves by committed digest, with no second publication', () => withRefreshFaultFixture(async ({env,call}) => {
  const url=markSource(1);
  await seedLegacy(env,[url]);
  const payload=await startPublication(env,{[url]:testSource(newHash)});
  const DB={prepare:env.DB.prepare.bind(env.DB), async batch(statements) {
    await env.DB.batch(statements);
    throw Error('fixture response lost after D1 committed');
  }};
  assert.equal((await call('/v1/ack',payload,{DB})).status,200);
  assert.equal((await call('/v1/ack',payload)).status,409);
  const state=await (await call('/v1/status')).json();
  assert.equal(state.receipt_epoch,1);
  assert.equal(state.receipt_ack_digest,await digest(JSON.stringify(payload)));
  assert.equal(state.receipt_probe_id,payload.probe_id);
  assert.equal(state.lease_until,0);
}));

test('rollback retains untouched rows, newer corrections, reversions and late observations across handback', () => withRefreshFaultFixture(async ({env,call}) => {
  const [a,b,c,d,e]=[1,2,3,4,5].map(markSource);
  const legacy=await seedLegacy(env,[a,b,c,d,e]);
  await persistObservations(env,[a,b,c,e].map(url=>sample(url,newHash,t0)),legacy);
  const original=await pendingSources(env);
  const payload=await startPublication(env,Object.fromEntries([a,b,c,d,e].map(url=>[url,testSource(url===e?oldHash:newHash)])));
  assert.equal((await call('/v1/ack',payload)).status,200);
  assert.deepEqual((await pendingSources(env)).map(r=>r.url),[e]);
  // A scanner can finish after publication carrying a pre-publication baseline.
  await persistObservations(env,[sample(a,laterHash,t2),sample(b,oldHash,t2),sample(d,newHash,t2)],legacy);
  await persistObservations(env,[sample(a,newHash,t1),sample(b,newHash,t1)],legacy);
  assert.deepEqual((await pendingSources(env)).map(r=>[r.url,r.sha256,r.baseline_sha256]),
    [[a,laterHash,newHash],[b,oldHash,newHash],[e,newHash,oldHash]]);
  const state=await readControl(env);
  const sql=rollbackReceiptSql(state.receipt_epoch,state.receipt_digest,state.previous_digest);
  await env.DB.prepare("UPDATE refresh_control SET pending_id='active-fixture' WHERE id=1").run();
  assert.equal((await env.DB.prepare(sql).run()).meta.changes,0);
  await env.DB.prepare('UPDATE refresh_control SET pending_id=NULL WHERE id=1').run();
  assert.equal((await env.DB.prepare(sql+" RETURNING receipt_epoch").first()).receipt_epoch,2);
  assert.equal((await env.DB.prepare(sql).run()).meta.changes,0);
  const restored=await pendingSources(env);
  assert.deepEqual(restored.map(r=>[r.url,r.sha256,r.observed_at]),[[a,laterHash,t2],[c,newHash,t0],[d,newHash,t2],[e,newHash,t0]]);
  for (const url of [c,e]) assert.deepEqual(restored.find(r=>r.url===url),original.find(r=>r.url===url));
  assert.deepEqual(await readPublished(env),legacy);
  assert.deepEqual(await (await env.STORE.get('published.json')).json(),legacy);
  const reverse=await readControl(env);
  assert.equal(reverse.receipt_epoch,2);
  assert.equal(reverse.rollback_ready,0);
  assert.equal(reverse.last_run_id,'122');
  assert.equal(reverse.receipt_digest,await digest(JSON.stringify(legacy)));
  assert.equal((await env.DB.prepare(legacyHandbackSql(2,reverse.receipt_digest)).run()).meta.changes,1);
  assert.deepEqual(await pendingSources(env),restored);
  assert.deepEqual(await readPublished(env),legacy);
  assert.equal((await readControl(env)).receipt_suspended,1);
}));

test('reused slots reject old rollback instructions and missing immutable receipts fail closed', () => withRefreshFaultFixture(async ({env,call}) => {
  const url=markSource(1);
  await seedLegacy(env,[url]);
  for (const run_id of ['123','124','125']) {
    const payload=await startPublication(env,{[url]:testSource(newHash)});
    assert.equal((await call('/v1/ack',{...payload,run_id})).status,200);
    if (run_id==='123') {
      const first=await readControl(env);
      env.staleSql=rollbackReceiptSql(first.receipt_epoch,first.receipt_digest,first.previous_digest);
    }
  }
  assert.equal((await env.DB.prepare(env.staleSql).run()).meta.changes,0);
  const state=await readControl(env);
  await env.STORE.delete('receipts/sha256/'+state.receipt_digest+'.json');
  await assert.rejects(readPublished(env),/receipt_object_missing/);
  assert.equal((await call('/v1/status')).status,503);
}));

test('an R2 receipt larger than a D1 row still commits with bounded D1 bindings', () => withRefreshFaultFixture(async ({env,call}) => {
  const u=markSource(1);
  await seedLegacy(env,[u]);
  const payload=await startPublication(env,{[u]:{...testSource(newHash),details:'x'.repeat(1750000)}});
  const key='probes/'+payload.probe_id+'.json';
  const probe=await (await env.STORE.get(key)).json();
  await env.STORE.put(key,JSON.stringify({...probe,index_entries:['y'.repeat(400000)]}));
  assert.equal((await call('/v1/ack',payload)).status,200);
  const committed=await readPublished(env);
  assert.ok(JSON.stringify(committed).length>2097152);
  assert.equal(committed.sources[u].details.length,1750000);
}));

test('a second interrupted publication leaves the existing rollback window usable', () => withRefreshFaultFixture(async ({env,call,storeWith}) => {
  const url=markSource(1), legacy=await seedLegacy(env,[url]);
  const one=await startPublication(env,{[url]:testSource(newHash)});
  assert.equal((await call('/v1/ack',one)).status,200);
  const before=await readControl(env);
  await persistObservations(env,[sample(url,laterHash,t2)],legacy);
  const two=await startPublication(env,{[url]:testSource(laterHash)});
  const STORE=storeWith({async put(...args) {
    await env.STORE.put(...args);
    throw Error('fixture lost R2 write response');
  }});
  assert.equal((await call('/v1/ack',{...two,run_id:'124'},{STORE})).status,503);
  const after=await readControl(env);
  assert.equal(after.receipt_epoch,before.receipt_epoch);
  assert.equal(after.receipt_digest,before.receipt_digest);
  assert.equal(after.previous_digest,before.previous_digest);
  assert.equal((await pendingSources(env))[0].sha256,laterHash);
  assert.equal((await call('/v1/release',{probe_id:two.probe_id})).status,200);
  const sql=rollbackReceiptSql(before.receipt_epoch,before.receipt_digest,before.previous_digest);
  assert.equal((await env.DB.prepare(sql+' RETURNING receipt_epoch').first()).receipt_epoch,2);
  assert.deepEqual(await readPublished(env),legacy);
  assert.equal((await pendingSources(env))[0].sha256,laterHash);
}));

test('a split legacy receipt is held without activating either slot', () => withRefreshFaultFixture(async ({env,call}) => {
  const url=markSource(1), prior=await seedLegacy(env,[url]);
  const payload=await startPublication(env,prior.sources);
  await env.STORE.put('published.json',JSON.stringify({...prior,run_id:'wrong'}));
  assert.equal((await call('/v1/ack',payload)).status,503);
  const state=await readControl(env);
  assert.equal(state.receipt_epoch,0);
  assert.equal(state.last_run_id,prior.run_id);
  assert.equal((await env.STORE.list({prefix:'receipts/'})).objects.length,0);
}));
