import {test,expect} from '@playwright/test';
test('browse current offers and preserve exact paid action across filters',async({page})=>{
  await page.route('**/api/listings?*',route=>{
    const q=new URL(route.request().url()).searchParams;
    return route.fulfill({json:{fresh:true,memberAvailable:true,page:Number(q.get('page')||1),total:22,size:20,
      items:[{mark:'HK88',price:18000,seen:Date.now(),expires:Date.now()+60000,eligible:true,listing:'n100001'}]}});
  });
  await page.goto('/listings.html?lang=en');
  await page.getByLabel('Prefix').fill('HK');
  await page.getByLabel('Maximum asking price').fill('20000');
  await page.getByLabel('Number pattern').selectOption('double');
  await page.getByText('Find listings').click();
  await expect(page.locator('#offers')).toContainText('HK$18,000');
  await page.locator('#next').click();
  await expect(page).toHaveURL(/budget=20000&prefix=HK&pattern=double.*page=2/);
  await expect(page.locator('#offers .whatsapp-action')).toHaveAttribute('href',/^\/contact\.html\?plate=HK88&listing_id=n100001&lang=en&back=/);
  await expect(page.locator('#prev')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.goto('/listings.html');
  await expect(page.locator('#offers')).toContainText('解鎖賣方手機');
});

test('missing history, missing exact offer, stale inventory and service errors stay distinct',async({page})=>{
  let status='current';
  await page.route('**/api/market_signal?*', route=>status==='failure'
    ? route.fulfill({status:503,json:{error:'offline'}})
    : route.fulfill({json:{signals:[],first_status:status}}));
  await page.goto('/?lang=en&mode=exact&q=ZZZZ8765');
  await expect(page.locator('#offerStatus')).toContainText('No current 28car listing');
  await expect(page.locator('tr.empty-row')).toContainText('No auction record');
  status='stale';
  await page.locator('#q').fill('HK8788');
  await expect(page.locator('#offerStatus')).toContainText('unavailable or expired');
  status='failure';
  await page.locator('#q').fill('WM38');
  await expect(page.locator('#offerStatus')).toContainText('Could not check listings');
  await page.locator('#q').fill('Q!');
  await expect(page.locator('#offerStatus')).toBeHidden();
});
