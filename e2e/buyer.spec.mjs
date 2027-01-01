import { test, expect } from '@playwright/test';
test.use({serviceWorkers:'block'});

function offer(plate, price=18000) {
  return {plate, availability_detected:true, contact_unlock_available:true,
    asking_prices_hkd:[price], listing_id:'n100001', observed_at:new Date().toISOString(),
    fresh_until:new Date(Date.now()+120000).toISOString(), source_url:'https://m.28car.com/num_dsp.php?h_vid=50000001'};
}

test('the exact auction and its warning precede a collapsed suggestion',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.route('**/api/market_signal?*',route=>route.fulfill({json:{signals:[offer('BE148',33800)]}}));
  await page.goto('/?lang=en&q=BE1&mode=contains');
  await expect(page.locator('#marketSignal')).toContainText('BE 148');
  const answer=page.locator('#exactAnswer');
  await expect(answer).toContainText('HK$420,000');
  await expect(answer).toContainText('non-transferable');
  await expect(answer).toBeInViewport({ratio:1});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=390)).toBe(true);
  const paid=page.locator('#marketSignal a[data-market-contact]');
  await expect(paid).toBeHidden();
  await page.locator('#marketSignal summary').click();
  await expect(paid).toBeVisible();
  expect((await paid.boundingBox()).y).toBeGreaterThan((await answer.boundingBox()).y);
  await page.locator('#matchMode').selectOption('exact');
  await expect(page.locator('#marketSignal')).toBeHidden();
  await expect(page.locator('#rows tr[data-plate="BE1"]')).toHaveCount(2);
  await expect(page.locator('#rows tr[data-plate="BE1"]').last()).not.toContainText('non-transferable');
});

test('round hash clears sticky header on load and later pages', async({page})=>{
  for (const root of ['en/','']){
    await page.goto('/auction-results/'+root+'tvrm_physical-2026-12-19.html#mark-BE1');
    for(const mark of ['BE1','YK7']){
      if(mark!=='BE1') await page.evaluate(()=>location.hash='mark-YK7');
      const row=page.locator('#mark-'+mark);
      await expect(row).toBeVisible();
      await expect.poll(()=>row.evaluate(el=>{
        const r=el.getBoundingClientRect(),h=el.closest('table').querySelector('thead th').getBoundingClientRect();
        return r.top>=h.bottom-1 && r.bottom<=innerHeight+1 && el.contains(document.elementFromPoint(r.x+12,r.y+r.height/2));
      }),{timeout:3000}).toBe(true);
    }
  }
});

test('budget handoff uses submitted values and the selected seller survives a return trip',async({page})=>{
  await page.route('**/api/listings?*',route=>route.fulfill({json:{fresh:true,memberAvailable:true,page:1,total:1,size:20,
    items:[{mark:'AB1110',price:18000,seen:Date.now(),expires:Date.now()+60000,eligible:true,listing:'n100001'}]}}));
  await page.route('**/api/market_signal?*',route=>route.fulfill({json:offer('AB1110')}));
  await page.goto('/listings.html?lang=en&budget=20000&prefix=AB&pattern=triple');
  await page.getByLabel('Prefix').fill('CD');
  await expect(page.locator('#budgetNotice')).toContainText('number pattern');
  await page.locator('[data-history-budget]').click();
  await expect(page).toHaveURL(/max_amount=20000&prefix=AB/);
  await expect(page.locator('[name=prefix]')).toHaveValue('AB');
  await expect(page.locator('.lookup-shortcuts a[href^="/listings"]')).toHaveAttribute('href',/budget=20000&prefix=AB/);
  await page.goBack();
  await page.locator('#offers a[href^="/plate.html"]').first().click();
  await expect(page.locator('#latestSummary')).toContainText('HK$7,000');
  await expect(page.locator('#askingSummary')).toContainText('HK$18,000');
  await expect(page.locator('#comparableSummary')).toContainText('Median HK$4,000');
  await expect(page.locator('[data-market-card] .whatsapp-action')).toHaveAttribute('href',/listing_id=n100001/);
  await page.getByText('Back to listings',{exact:true}).click();
  await expect(page.getByLabel('Number pattern')).toHaveValue('triple');
  await page.goto('/plate.html?lang=en&q=AB1110&listing_id=n1234');
  await expect(page.locator('#askingSummary')).toContainText('Selected listing unavailable');
  await expect(page.locator('[data-market-card] .whatsapp-action')).toHaveCount(0);
});

test('comparison keeps two asking prices, independent history and partial failures',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('platehk.shortlist.v1','["AB1110","AB2220","AB3330","AB4440","AB5550"]'));
  await page.route('**/api/market_signal?*',route=>route.fulfill({json:{signals:[offer('AB1110'),offer('AB2220')]}}));
  await page.route('**/api/comparables?q=AB2220',route=>route.fulfill({status:503}));
  await page.goto('/shortlist.html?lang=en');
  const boxes=page.getByRole('checkbox');
  for(const i of [0,1,2,3]) await boxes.nth(i).check();
  await boxes.nth(4).click();
  await expect(boxes.nth(4)).not.toBeChecked();
  await boxes.nth(2).uncheck();
  await boxes.nth(3).uncheck();
  await page.locator('#compareSelected').click();
  const rows=page.locator('#shortlistComparison tbody tr');
  await expect(rows.nth(0)).toContainText('HK$7,000');
  await expect(rows.nth(1)).toContainText('HK$4,000');
  await expect(rows.nth(0)).toContainText('Median HK$4,000');
  await expect(rows.nth(1)).toContainText('Data unavailable');
  for(const i of [0,1]) await expect(rows.nth(i)).toContainText('HK$18,000');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('unsold event keeps its own label and links an earlier confirmed sale',async({page})=>{
  await page.route('**/api/search?*',route=>{
    const second=new URL(route.request().url()).searchParams.get('page')==='2';
    const row={single_line:'AB 1110',dataset_key:'tvrm_physical',auction_date:second?'2014-10-26':'2026-12-19',
      result_status:second?'sold':'unsold',amount_hkd:second?7000:null};
    return route.fulfill({json:{total:25,rows:Array(second?1:24).fill(row)}});
  });
  await page.goto('/plate.html?lang=en&q=AB1110');
  await expect(page.locator('#latestSummary')).toContainText('Unsold');
  await expect(page.locator('#latestSummary .previous-sale')).toContainText('HK$7,000');
});
