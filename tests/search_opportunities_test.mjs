import assert from "node:assert/strict";
import test from "node:test";
import {landingPages,review} from "../report-worker/opportunities.mjs";
import {summarize,conversions} from "../report-worker/conversions.mjs";

test("search opportunities restrict terms and compare only the same page",async()=>{
  const sample=(term,page,clicks,impressions)=>({keys:[term,page],clicks,impressions,position:4});
  const pairs=await landingPages(async()=>[
    sample("拍牌易","https://plate.hk/",2,300),
    sample("拍牌易","https://plate.hk/auction-results/eauction.html",12,180),
    sample("private","https://plate.hk/",10,150),
    sample("車牌拍賣","https://plate.hk/?q=sensitive",7,200),
    sample("自訂車牌","https://example.org/",10,500)
  ],{start:"2026-12-01",end:"2026-12-28"});
  assert.equal(pairs.length,2);
  const [match]=review(pairs,[pairs[1]]);
  assert.equal(match.change,null);
  assert.equal(match.reason,"low CTR");
  assert.equal(match.page,"/");
  assert.equal(review([{...pairs[0],clicks:18,ctr:.06}],[{...pairs[0],clicks:27}])[0].reason,"clicks down");
  await assert.rejects(landingPages(async()=>Array(1000).fill({}),{}),/Incomplete/);
});

const event=(source,medium,key,n)=>({dimensionValues:[source,medium,key].map(value=>({value})),metricValues:[{value:String(n)}]});
test("only aggregate event counts survive, assistant referrals stay separate",()=>{
  const result=summarize([event("google","organic","lookup_success",15), event("bing","organic","lookup_success",2),
      event("chatgpt.com","referral","contact_open",1), event("other","direct","contact_revealed",3)]);
  assert.deepEqual(result,{organic:{lookup_success:17},assistants:{contact_open:1}});
  assert.throws(()=>summarize([event("google","organic","test_unknown",1)]));
});

test("the optional Viewer uses only the fixed read-only property and checks both periods",async()=>{
  const key=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
  const private_key=Buffer.from(await crypto.subtle.exportKey("pkcs8",key.privateKey)).toString("base64");
  const env={GA4_VIEWER:JSON.stringify({client_email:"platehk-analytics@fixture.iam.gserviceaccount.com",private_key})};
  const data={current:{start:"2026-12-02",end:"2026-12-29"},previous:{start:"2026-11-04",end:"2026-12-01"}};
  const starts=[];
  const fake=async(_,url,options)=>{
    if (url==="https://oauth2.googleapis.com/token"){
      const [header,claims,sig]=options.body.get("assertion").split(".");
      assert.equal(JSON.parse(Buffer.from(claims,"base64url")).scope,"https://www.googleapis.com/auth/analytics.readonly");
      assert.ok(await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key.publicKey,Buffer.from(sig,"base64url"),Buffer.from(header+"."+claims)));
      return {access_token:"fixture"};
    }
    assert.equal(url,"https://analyticsdata.googleapis.com/v1beta/properties/524225496:runReport");
    starts.push(JSON.parse(options.body).dateRanges[0].startDate);
    return {rowCount:1,metadata:{timeZone:"Asia/Hong_Kong"},rows:[event("google","organic","shortlist_save",3)]};
  };
  assert.equal(await conversions({},data,fake),undefined);
  const result=await conversions(env,data,fake);
  assert.deepEqual(starts,["2026-12-02","2026-11-04"]);
  assert.equal(result.current.organic.shortlist_save,3);
});
