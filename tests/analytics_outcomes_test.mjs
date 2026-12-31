import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const code=readFileSync(new URL('../assets/analytics.js',import.meta.url),'utf8');
function analytics({host='plate.hk',dnt='0',gpc=false,optOut=false,search='',path='/',webdriver=false}={}) {
  const handlers={},scripts=[],aeoEvents=[];
  let now=0,nextTimer=0;const timers=new Map();
  const context={location:{hostname:host,origin:`https://${host}`,pathname:path,search},navigator:{doNotTrack:dnt,globalPrivacyControl:gpc,webdriver},localStorage:{getItem:()=>optOut?'off':null},
    document:{referrer:'https://example.test/from?private=secret',head:{appendChild(script){scripts.push(script);}},createElement:()=>({dataset:{}}),addEventListener(name,fn){(handlers[name]??=[]).push(fn);}},URL,URLSearchParams,Date,Set,
    setTimeout(fn,delay){const id=++nextTimer;timers.set(id,{fn,at:now+delay});return id;},clearTimeout(id){timers.delete(id);}};
  context.window=context;vm.runInNewContext(code,context);
  const advance=ms=>{const end=now+ms;for(;;){const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];if(!next||next[1].at>end)break;timers.delete(next[0]);now=next[1].at;next[1].fn();}now=end;};
  const aeoScript=()=>scripts.find(script=>script.src==='https://aeo.io/script.js');
  const loadAeo=()=>{context.umami={track:name=>aeoEvents.push(name)};aeoScript().onload();};
  return {aeoScript,aeoEvents,loadAeo,cleanAeo:context.plateAeoBeforeSend,api:context.PlateAnalytics,events:()=>Array.from(context.dataLayer||[]).filter(item=>item[0]==='event'),config:()=>Array.from(context.dataLayer||[]).find(item=>item[0]==='config')?.[2],handlers,advance};
}
const lookup={plate:'AA88',result_count:2,exact_match:true,action:'main_lookup',dataset:'all',page_number:1};

test('only valid first-page outcomes enter the lookup denominator',()=>{
  const a=analytics();
  for(const changed of [{plate:''},{plate:'Q'},{page_number:2},{result_count:-1},{result_count:undefined},{result_count:1.5}])assert.equal(a.api.lookup({...lookup,...changed}),false);
  assert.equal(a.api.lookup(lookup),true);
  a.advance(1500);
  assert.deepEqual(a.events().map(event=>event[1]),['page_view','lookup_complete','lookup_success','lookup_exact_match']);
  assert.equal(a.api.lookup(lookup),false);
  assert.equal(a.events().length,4);
  assert.equal(a.api.lookup({...lookup,plate:'AB1234',result_count:0,exact_match:false}),true);
  a.advance(1500);
  assert.equal(a.events().at(-1)[1],'lookup_no_result');
  assert.equal(a.events().at(-1)[2].result_outcome,'empty');
});

test('failures remain errors and a recovery can produce a new visible outcome',()=>{
  const a=analytics();a.api.lookup(lookup);a.advance(1500);
  assert.equal(a.api.lookupError({...lookup,error_kind:'request_failed'}),true);
  assert.equal(a.events().at(-1)[1],'lookup_error');
  assert.equal(a.api.lookup(lookup),true);
  a.advance(1500);
  assert.equal(a.events().at(-1)[1],'lookup_exact_match');
  assert.equal(a.api.lookupError({...lookup,page_number:2}),false);
});

test('intentional input can reset consecutive-render suppression',()=>{
  const a=analytics();a.api.lookup(lookup);a.advance(1500);
  for(const handler of a.handlers.input)handler({target:{matches:()=>true}});
  assert.equal(a.api.lookup(lookup),true);
  a.advance(1500);
});

test('outcome and feed events retain privacy and opt-out boundaries',()=>{
  for(const options of [{host:'localhost'},{dnt:'1'},{gpc:true},{optOut:true}]) {
    const a=analytics(options);a.api.lookup(lookup);a.api.lookupError(lookup);a.api.track('results_feed_copy',{action:'en'});assert.equal(a.events().length,0);
  }
  const a=analytics();a.api.lookup({...lookup,phone:'private',email:'private',issue:'2026-09-12'});a.advance(1500);
  const event=a.events().at(-1)[2];assert.equal(event.phone,undefined);assert.equal(event.email,undefined);assert.equal(event.issue,'2026-09-12');assert.equal(event.page_location,'https://plate.hk/');
  assert.equal(a.events()[0][2].page_referrer,'https://example.test/from');
});

test('campaign attribution retains only bounded public source, medium and campaign slugs',()=>{
  const a=analytics({search:'?utm_source=threads&utm_medium=social&utm_campaign=auction-sep&q=AA88&email=private%40example.test&utm_term=private'});
  const config=a.config();
  assert.equal(config.campaign_source,'threads');
  assert.equal(config.campaign_medium,'social');
  assert.equal(config.campaign_name,'auction-sep');
  assert.equal(config.campaign_term,undefined);
  assert.equal(config.page_location,'https://plate.hk/');
  for(const search of ['?utm_source=private%40example.test&utm_medium=email','?utm_source=https%3A%2F%2Fexample.test&utm_medium=social','?utm_source=1234567890&utm_medium=email','?utm_source=threads&utm_medium=social&utm_campaign='+ 'x'.repeat(61)]) {
    const config=analytics({search}).config();
    assert.equal(config.campaign_name,undefined);
    if(!search.includes('utm_source=threads'))assert.equal(config.campaign_source,undefined);
  }
});

test('typing replaces a pending result and emits only the settled visible query',()=>{
  const a=analytics();a.api.lookup({...lookup,plate:'A',exact_match:false});a.advance(500);
  for(const fn of a.handlers.input)fn({target:{matches:()=>true}});
  a.api.lookup(lookup);a.advance(1499);
  assert.deepEqual(a.events().map(event=>event[1]),['page_view']);
  a.advance(1);
  assert.equal(a.events().filter(event=>event[1]==='lookup_complete').length,1);
  assert.equal(a.events().at(-1)[2].plate,undefined);
  assert.equal(a.events().at(-1)[2].measurement_version,'settled_v2');
});

test('a new input cancels the old visible outcome before a replacement request resolves',()=>{
  const a=analytics();a.api.lookup(lookup);
  for(const fn of a.handlers.input)fn({target:{matches:()=>true}});
  a.advance(3000);
  assert.deepEqual(a.events().map(event=>event[1]),['page_view']);
});

test('Enter or leaving the input commits a visible pending result without a duplicate',()=>{
  for(const name of ['keydown','focusout']) {
    const a=analytics();a.api.lookup(lookup);
    assert.deepEqual(a.events().map(event=>event[1]),['page_view']);
    for(const fn of a.handlers[name]||[])fn({key:'Enter',target:{matches:()=>true}});
    assert.equal(a.events().filter(event=>event[1]==='lookup_complete').length,1);
    a.advance(3000);
    assert.equal(a.events().filter(event=>event[1]==='lookup_complete').length,1);
  }
});

test('positive partial matches remain distinct from exact plate matches',()=>{
  const a=analytics();a.api.lookup({...lookup,exact_match:false,match_mode:'contains'});a.advance(1500);
  assert.equal(a.events().some(event=>event[1]==='lookup_success'),true);
  assert.equal(a.events().some(event=>event[1]==='lookup_exact_match'),false);
  assert.equal(a.events().at(-1)[2].match_mode,'contains');
});

test('history navigation is immediate and lookup errors cancel a pending success',()=>{
  const a=analytics();a.api.lookup({...lookup,action:'plate_history'});
  assert.equal(a.events().at(-1)[1],'lookup_exact_match');
  const b=analytics();b.api.lookup(lookup);b.api.lookupError({...lookup,error_kind:'request_failed'});b.advance(3000);
  assert.equal(b.events().some(event=>event[1]==='lookup_success'),false);
});


test('AEO measures only page sections and settled exact-match events with privacy controls',()=>{
  for(const options of [{host:'localhost'},{dnt:'1'},{gpc:true},{optOut:true}]) {
    assert.equal(analytics(options).aeoScript(),undefined);
  }
  const a=analytics({path:'/plates/AA88',search:'?q=private',webdriver:true});
  assert.equal(a.aeoScript().dataset.domains,'plate.hk,www.plate.hk');
  const raw={website:'public-website-id',hostname:'plate.hk',title:'AA88',
    url:'https://plate.hk/plates/AA88?q=private#secret',referrer:'https://chatgpt.com/c/private?token=secret',
    id:'private-id',data:{plate:'AA88'}};
  const cleaned=a.cleanAeo('event',raw);
  assert.equal(cleaned.url,'https://plate.hk/plates');
  assert.equal(cleaned.referrer,'https://chatgpt.com/');
  assert.equal(cleaned.tag,'aeo_operator_qualification');
  assert.doesNotMatch(JSON.stringify(cleaned),/AA88|secret|private/);
  assert.equal(a.cleanAeo('identify',raw),null);
  assert.equal(a.cleanAeo('event',{...raw,name:'search_complete'}),null);
  a.api.lookup(lookup);
  a.advance(1500);
  a.loadAeo();
  assert.deepEqual(a.aeoEvents,['lookup_exact_match']);
  a.api.lookup({...lookup,plate:'AB1234',exact_match:false});
  a.advance(1500);
  assert.deepEqual(a.aeoEvents,['lookup_exact_match']);
});

test('seller measurements are bounded, private and respect analytics controls',()=>{
  const contact={path:'/contact.html',search:'?session_id=cs_test_private&plate=PRIVATE&listing_id=n123'};
  const a=analytics(contact);
  a.api.market('market_complete', 65000);
  a.api.market('contact_revealed', {session_id:'cs_test_private',phone:'private'});
  a.api.market('cs_test_private');
  assert.deepEqual(a.events().map(item=>item[1]),['page_view','market_complete','contact_revealed']);
  assert.equal(a.events()[1][2].duration_ms,60000);
  assert.deepEqual(Object.keys(a.events()[2][2]),['page_location']);
  assert.equal(a.events()[2][2].page_location,'https://plate.hk/contact.html');
  for (const event of ['enquiry_member_click', 'enquiry_whatsapp_click']) {
    a.api.market(event, {listing_id:'private', phone:'private', text:'private'});
    assert.equal(a.events().at(-1)[1],event);
    assert.deepEqual({...a.events().at(-1)[2]},{page_location:'https://plate.hk/contact.html'});
  }
  for (const settings of [{dnt:'1'},{gpc:true},{optOut:true},{host:'localhost'}]) {
    const disabled=analytics({...contact,...settings});
    disabled.api.market('payment_verified');
    disabled.api.market('enquiry_whatsapp_click');
    disabled.api.market('enquiry_member_click');
    assert.equal(disabled.events().length,0);
  }
});

test('activation establishes one eligible view and expired or prevented clicks are ignored',()=>{
  const a=analytics();
  const listeners={};
  const control={isConnected:true,addEventListener(k,fn){listeners[k]=fn;},removeEventListener(k){delete listeners[k];}};
  const stop=a.api.observeUnlock(control,'exact',Date.now()+60000);
  listeners.click({defaultPrevented:true});
  assert.equal(a.events().length,1);
  listeners.click({defaultPrevented:false});
  listeners.click({defaultPrevented:false});
  assert.deepEqual(a.events().map(x=>x[1]),['page_view','unlock_exact_view','unlock_exact_click','unlock_exact_click']);
  stop();
  assert.equal(listeners.click,undefined);
  a.api.observeUnlock(control,'detail',Date.now()-1);
  listeners.click({defaultPrevented:false});
  assert.equal(a.events().length,4);
  for (const opt of [{gpc:true},{dnt:'1'},{optOut:true},{host:'localhost'}]) {
    const anon=analytics(opt);
    assert.equal(anon.api.offerGroup(),null);
    anon.api.market('objection_price');
    assert.equal(anon.events().length,0);
  }
  a.api.market('objection_trust',{phone:'12345'});
  a.api.market('objection_secret');
  assert.equal(a.events().at(-1)[1],'objection_trust');
  assert.deepEqual(Object.keys(a.events().at(-1)[2]),['page_location']);
});

test('exact settled supply outcomes join once without sending a mark or counting QA',()=>{
  for (const options of [{},{webdriver:true},{optOut:true},{search:'?utm_campaign=ops_qa'}]) {
    const a=analytics(options);
    a.api.lookup({...lookup,match_mode:'exact'});
    a.api.offerOutcome('AA88','eligible');
    a.advance(1500);
    a.api.offerOutcome('AA88','listed');
    const counts=a.events().filter(e=>e[1].startsWith('demand_'));
    assert.equal(counts.length,Object.keys(options).length ? 0 : 1);
    assert.ok(!JSON.stringify(counts).includes('AA88'));
  }
});
