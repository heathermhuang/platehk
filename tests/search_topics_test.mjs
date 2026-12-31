import assert from "node:assert/strict";
import test from "node:test";
import {topicFor, compareTopics} from "../report-worker/topics.mjs";
import {message} from "../report-worker/message.mjs";

const root = "https://plate.hk";
test("classify the landing page without guessing a query or a mark's auction type", () => {
  const paths = {
    lookup: ["/", "/index.html?lang=en", "/search?q=HK68", "/?d=pvrm&q=ZZ"],
    prices: ["/prices.html?lang=en", "/discover.html?max_amount=5000", "/plates/compare/en/8899-8800-8888.html"],
    directory: ["/plates/index.html", "/plates/", "/plates/directory/index.html"],
    histories: ["/plates/W.html", "/plates/8888.html", "/plates/HK68.html?lang=zh", "/plate.html?q=W"],
    online: ["/auction-results/eauction.html", "/auction-results/en/tvrm_eauction-2026-12-17.html", "/auction-sources/eauction/83.pdf"],
    personalized: ["/auction-results/en/personalized.html", "/auction-results/pvrm-2026-12-19.html"],
    traditional: ["/auction-results/tvrm_physical-2026-12-19.html", "/auction-results/en/traditional.html"],
    reports: ["/auction-results/en/report-2026.html", "/auction-results/report-2026-12.html"],
    auctions: ["/auction-results/index.html", "/auction-results/en/index.html", "/auctions.html", "/auction-sources/td/handout.pdf"],
    availability: ["/availability.html", "/availability?lang=en"],
    camera: ["/camera.html"],
    listings: ["/listings.html"],
    other: ["/api.html", "/anything?path=/prices.html", "/privacy.html"]
  };
  for (const [key, urls] of Object.entries(paths)) {
    for (const path of urls) assert.equal(topicFor(root+path), key, path);
  }
  assert.equal(topicFor("http://www.plate.hk/prices.html"),"prices");
  assert.equal(topicFor("https://another.plate.hk/"),"other");
});

function period(pairs) {
  const pages = Object.fromEntries(pairs.map(([path,clicks,impressions]) =>
    [root+path, {clicks,impressions,ctr:impressions ? clicks/impressions : 0}]));
  const total={clicks:4,impressions:80,ctr:0.05};
  return {generativeAi:{pages,total},web:{pages,total},start:"2026-12-02",end:"2026-12-29"};
}

test("page totals, weighted CTR and changes use independent denominators", () => {
  const current=period([["/prices.html",1,10],["/prices.html?lang=en",3,90],["/availability.html",0,100]]);
  const previous=period([["/prices.html",5,75],["/availability.html",0,25]]);
  const report=compareTopics({current,previous});
  assert.deepEqual(report.current,{clicks:4,impressions:200,pages:3});
  assert.deepEqual(report.previous,{clicks:5,impressions:100,pages:2});
  const prices=report.rows.find(row=>row.id==="prices");
  assert.deepEqual(prices.current,{clicks:4,impressions:100,ctr:0.04,pages:2,share:0.5});
  assert.equal(prices.previous.share,0.75);
  assert.equal(prices.change.sharePoints,-25);
  assert.equal(prices.change.clicks,-1);
  assert.equal(prices.change.impressions,25);
  assert.equal(report.rows.find(row=>row.id==="availability").current.ctr,0);
  const email=message({current,previous,groups:null});
  assert.match(email.text,/100 \(\+25\) \| 50.00% \(-25.00 pp\) \| 4 \(-1\) \| 4.00%/);
  assert.match(email.html,/Prices &amp; comparisons/);
  assert.match(email.html,/query-group impression share is separate/);
  assert.doesNotMatch(JSON.stringify(report),/plate\.hk|lang=en/);
});

test("absent topics are not converted to zero, including missing previous or current rows", () => {
  const current=period([["/camera.html",1,10],["/prices.html",1,20],["/about.html",0,0]]);
  const previous=period([["/listings.html",1,35],["/prices.html",1,40]]);
  const data={current,previous};
  const {rows}=compareTopics(data);
  assert.equal(rows.find(r=>r.id==="listings").current,null);
  assert.equal(rows.find(r=>r.id==="camera").previous,null);
  assert.equal(rows.find(r=>r.id==="other").current.ctr,null);
  assert.equal(rows.filter(r=>r.change).length,1);
  const {text,html}=message(data);
  for(const body of [text,html]){
    assert.match(body,/Camera search \(current only\)/);
    assert.match(body,/Listings \(prior only\)/);
    assert.match(body,/lost 20 impressions/);
    assert.doesNotMatch(body,/NaN|Infinity/);
  }
  current.generativeAi.page_limit_reached=true;
  assert.throws(()=>compareTopics(data), /Incomplete/);
  assert.throws(()=>compareTopics({current:period([]),previous}), /No AI page/);
});
