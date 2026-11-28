import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { normalize, validQuery } from '../assets/search-key.mjs';
import { parseFilters, filterKeys, matchesFilters, comparisonPlateKey } from '../assets/auction-filters.mjs';
import { comparableRows, traditionalPatternComparableCohort } from '../assets/auction-comparisons.mjs';
import { calendarEvent, calendarTiming, matchesCalendarEvent } from '../assets/auction-calendar.mjs';
import { plateNormForRow } from '../cloudflare-worker/src/auction-search.mjs';
import { normalizeQuery } from '../cloudflare-worker/src/plate-input.mjs';
import worker from '../cloudflare-worker/src/index.mjs';

test('full-width and spaced input share a key; invalid characters are not silently discarded',()=>{
 for(const input of ['AA88','aa 88','ＡＡ８８','\u00a0ＡＡ　８８\n'])assert.equal(normalize(input),'AA88');
 for(const input of ['Q','ＡＱ８８','AB!88','車牌',''])assert.equal(validQuery(input),false);
 assert.equal(normalize('Q'),'Q');assert.equal(normalizeQuery('Q'),''); // OCR normalization stays compatible.
 assert.equal(normalize('I LOVE U'),'1L0VEU');
 assert.equal(validQuery('A'.repeat(16)),true);
 assert.equal(validQuery('A'.repeat(17)),false);
});
test('the classic file-mode artifact has the same search rules as the ES module', () => {
  const sandbox = { window: {} };
  vm.runInNewContext(readFileSync(new URL('../assets/search-key.js', import.meta.url), 'utf8'), sandbox);
  const classic = sandbox.window.PlateSearchKey;
  for (const input of [' AA 88 ', 'Ｉ　Ｏ８８', 'AB!88', 'Q', 'A'.repeat(17), '', null]) {
    assert.equal(classic.normalize(input), normalize(input));
    assert.equal(classic.validSearchKey(classic.normalize(input)), validQuery(input));
  }
  assert.equal(classic.normalizeSearchInput('Ｉ　Ｏ'), '1 0');
});
test('the previous decision module import links to the current owners', async () => {
  const legacy = await import('../assets/decision-core.mjs');
  const current = { normalize, validQuery, parseFilters, filterKeys, matchesFilters, comparableRows, traditionalPatternComparableCohort, calendarEvent, calendarTiming };
  for (const [name, value] of Object.entries(current)) {
    assert.strictEqual(legacy[name], value);
  }
});

test('comparison keys preserve input folding while stored lookups retain historical ASCII keys', () => {
  const folded = { single_line: 'ＩＯ88', double_line: ['XX', '88'] };
  assert.equal(comparisonPlateKey(folded), '1088');
  assert.equal(plateNormForRow(folded), '88');
  const twoLine = { single_line: '', double_line: ['AB', '88'] };
  assert.equal(comparisonPlateKey(twoLine), 'AB88');
  assert.equal(plateNormForRow(twoLine), 'AB88');
  assert.throws(() => comparisonPlateKey({ double_line: 'AB88' }), TypeError);
  assert.equal(plateNormForRow({ double_line: 'AB88' }), '');
});

test('price, shape, pattern and precise date filters exclude missing and coarse values',()=>{
 const f=parseFilters(new URLSearchParams('prefix=AA&suffix=88&digits=4&pattern=palindrome&max_amount=50000&from=2020-01-01'));
 const row={single_line:'AA 8888',amount_hkd:20000,auction_date:'2026-01-01',date_precision:'day'};
 assert.ok(matchesFilters(row,f));
 for(const changes of [{amount_hkd:null},{amount_hkd:60000},{year_range:'2020-2026'},{single_line:'BB8888'},{single_line:'AA1888'},{auction_date:'2010-01-01'}])assert.equal(matchesFilters({...row,...changes},f),false);
 for(const raw of ['max_amount=-1','min_amount=20&max_amount=10','digits=99','pattern=unknown','from=2026-02-30','prefix=Q'])assert.throws(()=>parseFilters(new URLSearchParams(raw)));
});
const meta={schema_version:1,row_metadata:[['pvrm','pvrm::2026-01-03','2026-01-03','2026-01-03','day',null,false,'https://www.td.gov.hk/example.pdf',null,null,null,null]],result_states:[['sold','sold']],char_counts:{8:126,A:126},bigram_counts:{AA:1,A8:126,88:126}};
const rows=[ [0,'AA88',null,150000,0], ...Array.from({length:125},(_,i)=>[0,`A88${String(i).padStart(3,'0')}`,null,100000-i,0]) ];
const env={ASSETS:{async fetch(request){const p=new URL(request.url).pathname;if(p.endsWith('/search-index/meta.json'))return Response.json(meta);if(p.endsWith('/bigram/AA.json'))return Response.json({rows:rows.slice(0,1)});if(p.includes('/search-index/'))return Response.json({rows});if(p.includes('overlap'))return Response.json({keys:[],exact_keys:[]});return new Response('not found',{status:404});}}};
let ip=1;async function api(query){const req=new Request('https://decision-tests.invalid/api/search?'+query,{headers:{'cf-connecting-ip':`192.0.2.${ip++}`}});return worker.fetch(req,env,{waitUntil(){}});}
test('Worker applies filters to complete candidate set before pagination',async()=>{
 const response=await api('dataset=all&q=88&max_amount=99880&page_size=2&page=2');assert.equal(response.status,200);
 const data=await response.json();assert.equal(data.total,5);assert.equal(data.rows.length,2);assert.equal(data.rows[0].amount_hkd,99878);
});
test('Worker exact mode and full-width query preserve exact results; Q gives an explicit 400',async()=>{
 const response=await api('dataset=all&q='+encodeURIComponent('ＡＡ８８')+'&mode=exact');const data=await response.json();assert.equal(response.status,200);assert.equal(data.total,1);assert.equal(data.rows[0].single_line,'AA88');
 assert.equal((await api('dataset=all&q=Q')).status,400);
 assert.equal((await api('dataset=all&q=88&min_amount=10&max_amount=1')).status,400);
});
test('comparables stay in the same dataset and shape, exclude null and duplicate plate observations',()=>{
 const target={single_line:'AA88',dataset_key:'tvrm_physical'};
 const candidate={single_line:'BB88',result_status:'sold',dataset_key:'tvrm_physical',amount_hkd:20000,auction_date:'2025-01-01'};
 const out=comparableRows(target,[candidate,{...candidate,auction_date:'2026-01-01'},{...candidate,single_line:'CC88',dataset_key:'pvrm'},{...candidate,single_line:'B888'},{...candidate,single_line:'DD88',amount_hkd:null},{...candidate,single_line:'EE88',year_range:'1990-1999'},{...candidate,single_line:'FF88',result_status:'assigned_special_fee'},{...candidate,single_line:'GG88',result_status:'unknown'},{...candidate,single_line:'HH88',result_status:undefined}],'88');
 assert.equal(out.length,1);assert.equal(out[0].auction_date,'2026-01-01');assert.equal(out[0].match_text,'88');
});
test('traditional-pattern comparison uses complete number, prefix tier and distinct recent sales',()=>{
 const candidate=(plate,price,date,changes={})=>({single_line:plate,dataset_key:'tvrm_eauction',amount_hkd:price,auction_date:date,result_status:'sold',pdf_url:'https://www.td.gov.hk/result.pdf',...changes});
 const rows=[
  candidate('RX168',43000,'2026-08-20'),candidate('RX168',39000,'2025-08-20'),
  candidate('ZV168',44000,'2026-08-06'),candidate('XY168',51000,'2026-06-25'),
  candidate('YC168',60000,'2026-04-16'),candidate('ZK168',49000,'2026-03-26'),
  candidate('ZX168',99000,'2025-12-04'),candidate('AB168',25000,'2020-01-01'),
  candidate('AA168',155000,'2026-01-01'),candidate('HK168',300000,'2026-01-01'),
  candidate('AH168',18000,'2026-01-01'),candidate('TT168',null,'2026-01-01'),
  candidate('GG168',5000,'2026-01-01',{result_status:'unsold'}),
  candidate('FG168',20000,'2026-01-01',{dataset_key:'pvrm'}),
  candidate('NJ168',30000,'2026-01-01',{year_range:'2020-2026'}),
 ];
 const out=traditionalPatternComparableCohort('AH168',rows,8,'2026-09-25');
 assert.equal(out.sample_size,6);
 assert.equal(out.window,'recent_three_years');
 assert.equal(out.statistics.median,50000);
 assert.deepEqual(out.rows.map(row=>row.single_line),['RX168','ZV168','XY168','YC168','ZK168','ZX168']);
 const secondPage=traditionalPatternComparableCohort('AH168',rows,3,'2026-09-25',3);
 assert.deepEqual(secondPage.rows.map(row=>row.single_line),['YC168','ZK168','ZX168']);
 assert.deepEqual(secondPage.statistics,out.statistics);
 const sparse=traditionalPatternComparableCohort('AH168',rows.slice(0,5),8,'2026-09-25');
 assert.equal(sparse.sample_size,4);
 assert.equal(sparse.statistics,null);
 const expanded=traditionalPatternComparableCohort('AH168',[...rows.slice(0,5),candidate('AB168',25000,'2020-01-01'),candidate('CD168',27000,'2019-01-01')],8,'2026-09-25');
 assert.equal(expanded.window,'all_exact_dates');
 assert.equal(expanded.sample_size,6);
 assert.equal(traditionalPatternComparableCohort('HK168',rows),null);
});
test('a personalized allocation does not fall through into a traditional-pattern comparison',async()=>{
 const localMeta={...meta,result_states:[['assigned_special_fee','Special-fee allocation (no bidder)']]};
 const allocationEnv={ASSETS:{async fetch(request){
  const path=new URL(request.url).pathname;
  if(path.endsWith('/search-index/meta.json'))return Response.json(localMeta);
  if(path.includes('/search-index/'))return Response.json({rows:[[0,'AA88',null,5000,0]]});
  if(path.includes('overlap'))return Response.json({keys:[],exact_keys:[]});
  return new Response('not found',{status:404});
 }}};
 const response=await worker.fetch(new Request('https://allocation-tests.invalid/api/comparables?q=AA88'),allocationEnv,{waitUntil(){}});
 assert.equal(response.status,200);
 const payload=await response.json();
 assert.equal(payload.reason,'no_confirmed_sale_history');
 assert.deepEqual(payload.rows,[]);
});
test('comparison revision covers ordered sales beyond the requested page', async () => {
 const plates = ['AB168', 'AC168', 'AD168', 'AE168', 'AF168', 'AG168'];
 const snapshot = async (host, lastSource, page, pageSize = 2) => {
  const indexMeta = {
   schema_version: 1,
   row_metadata: plates.map((_, i) => {
    const date = `2026-05-0${plates.length - i}`;
    return ['tvrm_eauction', `tvrm_eauction::${date}`, date, date, 'day', null, false,
     i === plates.length - 1 ? lastSource : 'https://www.td.gov.hk/results.pdf', null, null, null, null];
   }),
   result_states: [['sold', 'Sold']],
   bigram_counts: { 16: plates.length, 68: plates.length },
  };
  const indexRows = plates.map((plate, i) => [i, plate, null, (i + 1) * 10000, 0]);
  const env = { ASSETS: { async fetch(request) {
   const path = new URL(request.url).pathname;
   if (path.endsWith('/search-index/meta.json')) return Response.json(indexMeta);
   if (path.endsWith('/search-index/bigram/16.json')) return Response.json({ rows: indexRows });
   if (path.endsWith('/data/all.tvrm_legacy_overlap.json')) return Response.json({ keys: [], exact_keys: [] });
   return new Response(null, { status: 404 });
  } } };
  const request = new Request(`https://${host}.invalid/api/comparables?q=AH168&page=${page}&page_size=${pageSize}`);
  const response = await worker.fetch(request, env, { waitUntil() {} });
  assert.equal(response.status, 200);
  return response.json();
 };
 const source = 'https://www.td.gov.hk/results.pdf';
 const { cohort_revision: revision, ...firstPage } = await snapshot('comparison-before', source, 1);
 assert.match(revision, /^[0-9a-f]{64}$/);
 const laterPage = await snapshot('comparison-before', source, 2, 3);
 assert.equal(laterPage.cohort_revision, revision);
 assert.notDeepEqual(laterPage.rows, firstPage.rows);
 const { cohort_revision: changedRevision, ...changedFirstPage } = await snapshot(
  'comparison-after', 'https://www.td.gov.hk/results-corrected.pdf', 1,
 );
 assert.deepEqual(changedFirstPage, firstPage);
 assert.notEqual(changedRevision, revision);
});
test('calendar downloads use UTC, stable UID, escaped text, UTF-8 folding and one-day reminder',()=>{
 const event={id:'eauction-2026-09-17',start_at:'2026-09-17T12:00:00+08:00',end_at:'2026-09-21T12:00:00+08:00'};
 const ics=calendarEvent(event,'拍賣'.repeat(50)+'\nInjected, text','https://www.td.gov.hk/',new Date('2026-09-15T00:00:00Z'));
 assert.ok(ics.includes('DTSTART:20260917T040000Z'));assert.ok(ics.includes('TRIGGER:-P1D'));assert.ok(ics.includes('UID:eauction-2026-09-17@plate.hk'));
 assert.ok(ics.split('\r\n').every(line=>Buffer.byteLength(line,'utf8')<=75));assert.ok(!ics.includes('\nInjected'));
 assert.throws(()=>calendarEvent({...event,end_at:event.start_at},'Auction','https://www.td.gov.hk/'));
});

test('calendar exports use the event source policy', () => {
  const event = { id: 'example', type: 'pvrm_physical', start_at: '2026-12-03T00:00:00+08:00', end_at: '2026-12-03T23:59:59+08:00' };
  const stamp = new Date('2026-11-30T00:00:00Z');
  const source = 'https://www.gov.hk/en/residents/';
  assert.match(calendarEvent(event, 'Auction', source, stamp), /URL:https:\/\/www\.gov\.hk\/en\/residents\//);
  for (const unsafe of ['https://untrusted.example/', 'http://www.td.gov.hk/', 'https://www.td.gov.hk:8443/']) {
    assert.throws(() => calendarEvent(event, 'Auction', unsafe, stamp), /Invalid event source/);
  }
});

test('calendar snapshot matching compares instants and forecast status', () => {
  const rendered = { type: 'pvrm_registration', start_at: '2026-12-03T12:00:00+08:00', end_at: '2026-12-04T12:00:00+08:00', estimated: true };
  const current = { type: 'pvrm_registration', start_at: '2026-12-03T04:00:00Z', end_at: '2026-12-04T04:00:00Z', meta: { source: 'computed_recurring_window_from_td_main_page' } };
  assert.equal(matchesCalendarEvent(rendered, current), true);
  assert.equal(matchesCalendarEvent(rendered, { ...current, meta: {} }), false);
  assert.equal(matchesCalendarEvent(rendered, { ...current, end_at: '2026-12-04T05:00:00Z' }), false);
});
test('calendar alarms respect the remaining time and expected windows', () => {
 const event = {id:'ordinary-auction', type:'tvrm_eauction', start_at:'2026-11-19T12:00:00+08:00', end_at:'2026-11-23T12:00:00+08:00'};
 const active = new Date('2026-11-22T07:37:00Z');
 const late = new Date('2026-11-23T03:01:00Z');
 assert.deepEqual(calendarTiming(event, active), {state:'open', reminderAt:Date.parse('2026-11-23T03:00:00Z')});
 assert.match(calendarEvent(event, 'Auction', 'https://www.td.gov.hk/', active), /TRIGGER;VALUE=DATE-TIME:20261123T030000Z/);
 assert.doesNotMatch(calendarEvent(event, 'Auction', 'https://www.td.gov.hk/', late), /VALARM/);
 assert.deepEqual(calendarTiming(event, new Date(event.end_at)), {state:'ended'});
 const physical = {...event, type:'tvrm_physical'};
 assert.deepEqual(calendarTiming(physical, active), {state:'scheduled', reminderAt:null});
 assert.doesNotMatch(calendarEvent(physical, 'Physical auction', 'https://www.td.gov.hk/', active), /VALARM/);
 const expected = {...event, meta:{source:'computed_recurring_window_from_td_main_page'}};
 assert.deepEqual(calendarTiming(expected, active), {state:'expected'});
 assert.doesNotMatch(calendarEvent(expected, 'Application window', 'https://www.td.gov.hk/', active), /VALARM/);
});

test('analytics honors non-production/DNT and only emits allowlisted parameters',()=>{
 const code=readFileSync(new URL('../assets/analytics.js',import.meta.url),'utf8');
 const run=(hostname,dnt)=>{const context={location:{hostname,origin:`https://${hostname}`,pathname:'/'},navigator:{doNotTrack:dnt},localStorage:{getItem:()=>null},document:{referrer:'https://example.test/?private=secret',head:{appendChild(){}},createElement:()=>({dataset:{}}),addEventListener(){}},URL,URLSearchParams,Date,Set};context.window=context;vm.runInNewContext(code,context);return context;};
 for(const c of [run('localhost','0'),run('plate.hk','1')]){c.PlateAnalytics.track('search_complete',{result_count:2});assert.equal(c.dataLayer,undefined);}
 const c=run('plate.hk','0');c.PlateAnalytics.track('search_complete',{result_count:5,phone:'private',message:'private',plate:'AA88'});
 const event=c.dataLayer.at(-1);assert.equal(event[1],'search_complete');assert.equal(event[2].result_count,5);assert.equal(event[2].phone,undefined);assert.equal(event[2].message,undefined);assert.equal(c.dataLayer[2][2].page_location,'https://plate.hk/');
});
