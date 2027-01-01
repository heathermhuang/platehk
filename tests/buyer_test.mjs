import { test } from 'node:test';
import assert from 'node:assert/strict';
import {budgetLink,browseReturn,comparableSummary,flaggedSource} from '../assets/buyer.mjs';

test('budget navigation preserves compatible scope and labels the rest',()=>{
  const history=budgetLink(new URLSearchParams('prefix=ab&budget=20000&pattern=triple&page=3'),false,'en');
  assert.deepEqual(history,{href:'/discover.html?lang=en&page=1&max_amount=20000&prefix=AB',omitted:['pattern']});
  const live=budgetLink(new URLSearchParams('max_amount=5000&prefix=HK&pattern=repeated&q=8'),true,'zh');
  assert.deepEqual(live,{href:'/listings.html?lang=zh&page=1&budget=5000&prefix=HK',omitted:['pattern','q']});
  const invalid=budgetLink(new URLSearchParams('max_amount=1000000000&prefix=I'),true,'zh');
  assert.deepEqual(invalid.omitted,['max_amount','prefix']);
  for(const back of ['//outside.invalid','/listings.html/../redirect','https://outside.invalid']) {
    assert.equal(browseReturn(new URLSearchParams({back}),'en'),'');
  }
  assert.equal(browseReturn(new URLSearchParams({back:'/listings.html?prefix=AB&pattern=triple&page=3&bad=x'}),'en'),
    '/listings.html?lang=en&page=3&prefix=AB&pattern=triple');
});

test('qualified sample and dated handout preserve interpretation',()=>{
  const sample={cohort:'traditional_pattern_same_number_prefix_tier',sample_size:4,statistics:{median:4000,p25:3000,p75:5000},date_from:'2016-01-01',date_to:'2019-12-12'};
  assert.doesNotMatch(comparableSummary(sample,'en'),/HK\$/);
  assert.match(comparableSummary({...sample,sample_size:5},'en'),/Older sample · Median HK\$4,000/);
  assert.match(flaggedSource('BE1','en').url,/tvrm_physical-2026-12-19.html#mark-BE1/);
  assert.match(flaggedSource('BE1','zh').label,/不得轉讓/);
  assert.equal(flaggedSource('UNKNOWN','zh'),null);
});
