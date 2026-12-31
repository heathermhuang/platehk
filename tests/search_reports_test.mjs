import assert from "node:assert/strict";
import test from "node:test";
import worker, {run} from "../report-worker/index.mjs";
import {collect} from "../report-worker/google.mjs";
import {message} from "../report-worker/message.mjs";

const time=Date.parse("2027-01-04T01:00:00Z");
const weekly={cron:"0 1 * * MON",scheduledTime:time};
const user="owner@example.org";
const base="https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aplate.hk";
const scopes="openid https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/userinfo.email";
const stats={clicks:2,impressions:20,ctr:0.1};

function sample({owner=user,site="sc-domain:plate.hk",permission="siteOwner",scope=scopes,rows}={}) {
  const calls=[], sent=[], files=new Map();
  async function fetcher(url, options) {
    assert.equal(options.redirect,"error");
    if (url==="https://oauth2.googleapis.com/token") {
      assert.equal(options.body.get("grant_type"),"refresh_token");
      return Response.json({access_token:"mock",scope});
    }
    assert.equal(options.headers.Authorization,"Bearer mock");
    if (url==="https://openidconnect.googleapis.com/v1/userinfo") return Response.json({email:owner,email_verified:true});
    if (url===base) return Response.json({siteUrl:site,permissionLevel:permission});
    assert.equal(url,base+"/searchAnalytics/query");
    const req=JSON.parse(options.body);
    assert.equal(req.type,"web");
    assert.equal(req.dataState,"final");
    calls.push(req);
    const dim=req.dimensions?.[0];
    if (dim==="date") return Response.json({rows:[{keys:[req.scope?"2026-12-31":"2027-01-01"]}]});
    if (rows) return Response.json({rows:rows(req)});
    if (dim==="query") {
      assert.deepEqual(req.dimensions,["query","page"]);
      assert.equal(req.scope,undefined);
      assert.equal(req.dimensionFilterGroups[0].filters[0].operator,"includingRegex");
      return Response.json({rows:[{keys:["拍牌易","https://plate.hk/"],clicks:2,impressions:150,position:5}]});
    }
    const row={...stats};
    if (dim==="page") row.keys=["https://plate.hk/plates/88.html"];
    return Response.json({rows:[row]});
  }
  const env={
    RECIPIENT:user,
    GOOGLE_OAUTH:JSON.stringify({client_id:"fixture",client_secret:"fixture",refresh_token:"fixture"}),
    MAIL:{async send(msg){sent.push(msg);return {messageId:"sample"}}},
    REPORTS:{
      async head(k){return files.get(k)},
      async get(k){return files.get(k)},
      async put(k, value, opt){
        const condition=opt.onlyIf;
        if (condition instanceof Headers) {
          assert.equal(condition.get("If-None-Match"),"*");
          if(files.has(k))return null;
        } else if(files.get(k)?.etag!==condition.etagMatches)return null;
        const entry={etag:k+":"+value.length,size:value.length,json:async()=>JSON.parse(value),value};
        files.set(k,entry);
        return entry;
      }
    }
  };
  return {env,calls,sent,files,fetcher};
}

test("Plate.hk only, last common finalized date and 28-day windows",async()=>{
  const t=sample();
  assert.equal(worker.fetch,undefined);
  assert.equal(await run(weekly,t.env,t.fetcher),"accepted");
  assert.equal(t.calls.length,20);
  assert.equal(t.calls.filter(r=>r.scope==="generativeAi").length,9);
  const data=await t.files.get("reports/2026-12-31/google-search.json").json();
  assert.deepEqual([data.previous.start,data.previous.end,data.current.start,data.current.end],
    ["2026-11-06","2026-12-03","2026-12-04","2026-12-31"]);
  assert.equal(t.sent[0].to,user);
  assert.equal(data.groups,null);
  assert.equal(data.aiTopics.basis,"generativeAi.pages");
  assert.equal(data.aiTopics.rows[0].id,"histories");
  assert.equal(data.aiTopics.rows[0].current.share,1);
  const stored=await t.files.get("reports/2026-12-31/summary.json").json();
  for(const format of ["html","text"]){
    assert.equal(stored[format],t.sent[0][format]);
    assert.match(stored[format],/AI visibility by landing-page topic/);
    assert.match(stored[format],/Individual plates/);
    assert.match(stored[format],/拍牌易/);
    assert.match(stored[format],/low CTR/);
  }
  assert.match(t.sent[0].html,/Hong Kong/);
  assert.match(t.sent[0].text,/Mobile/);
  assert.doesNotMatch(JSON.stringify([...t.files.values()]),/fixture|Bearer/);
  assert.equal(await run(weekly,t.env,t.fetcher),"complete");
  assert.equal(t.calls.length,20);
  assert.equal(t.sent.length,1);
});
test("never email twice on concurrent delivery or an uncertain provider response",async()=>{
  const t=sample();
  await Promise.allSettled([run(weekly,t.env,t.fetcher),run(weekly,t.env,t.fetcher)]);
  assert.equal(t.sent.length,1);
  const u=sample();
  u.env.MAIL.send=async msg=>{u.sent.push(msg);throw Error("interrupted")};
  for(let i=0;i<2;i++)await assert.rejects(run(weekly,u.env,u.fetcher),/delivery/);
  assert.equal(u.sent.length,1);
  assert.equal([...u.files.keys()].some(k=>k.endsWith('complete.json')),false);
});
test("reject wrong identity, permission, site and scopes before collection",async()=>{
  for(const bad of [{owner:"other@example.org"},{permission:"siteFullUser"},{site:"sc-domain:other.hk"},{scope:scopes+" extra"}]){
    const t=sample(bad);
    await assert.rejects(collect(t.env,time,t.fetcher));
    assert.equal(t.calls.length,0);
  }
});
test("reject missing results, malformed data, off-domain pages and accidental overall fallback",async()=>{
  for(const rows of [()=>[],()=>[{...stats,ctr:0.9}],()=>[{...stats,position:1}],r=>[r.dimensions?{...stats,keys:["https://plate.hk.example.org/foo"]}:stats]]){
    const t=sample({rows});
    await assert.rejects(collect(t.env,time,t.fetcher));
  }
});
test("verification has a hard expiry, ignores production triggers and sends only one marked proof",async()=>{
  const t=sample(),event={...weekly,cron:"*/3 * * * *"};
  assert.equal(await run(event,t.env,t.fetcher),"ignored");
  t.env.VERIFY_UNTIL=new Date(time+1200000).toISOString();
  assert.equal(await run(weekly,t.env,t.fetcher),"ignored");
  assert.equal(await run(event,t.env,t.fetcher),"accepted");
  assert.equal(await run(event,t.env,t.fetcher),"complete");
  assert.equal(await run({...event,scheduledTime:time+1800000},t.env,t.fetcher),"expired");
  assert.equal(t.sent.length,1);
  assert.match(t.sent[0].subject,/Verification/);
});
test("email omits page query strings except language and handles no clicks",async()=>{
  const t=sample({rows:r=>[{clicks:0,impressions:7,ctr:0,keys:["https://plate.hk/?q=private&lang=en"]}]});
  const msg=message(await collect(t.env,time,t.fetcher));
  assert.doesNotMatch(msg.text+msg.html,/private|Infinity|NaN/);
  assert.match(msg.text,/lang=en/);
});
