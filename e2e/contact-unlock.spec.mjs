import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require=createRequire(import.meta.url);
test.use({serviceWorkers:'block'});
async function checkAccessibility(page) {
  await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')});
  const issues=await page.evaluate(async()=> (await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}})).violations.map(item=>({id:item.id,nodes:item.nodes.map(node=>node.target)})));
  expect(issues).toEqual([]);
}
const signal = { availability_detected: true, fresh_until: new Date(Date.now() + 60_000).toISOString(), plate: 'TEST8', listing_id: 'n100001', source_url: 'https://m.28car.com/num_dsp.php?h_vid=50000001', contact_unlock_available: true };
const preview = {available:true,price_hkd:99,plate:'TEST8',listing_id:'n100001',asking_price_hkd:88000,observed_at:new Date().toISOString(),source_url:signal.source_url};
const contact = { ...preview, plate: 'TEST8', listing_id: 'n100001', whatsapp_number: '85261112222', whatsapp_url: 'https://wa.me/85261112222' };
async function sources(page) { await page.route('**/api/market_signal?*', route => route.fulfill({ json: signal })); }
for (const eligible of [false,true]) {
  test(`search and plate pages use ${eligible ? 'paid unlock' : 'contact unavailable'} without a free buyer route`,async({page},testInfo)=>{
    // CI has no private market snapshot, so use an actual generated market page.
    await page.route('**/plates/0J.html?lang=en',route=>route.fulfill({contentType:'text/html',body:readFileSync(new URL('../plates/0J.html',import.meta.url),'utf8')}));
    const item={...signal,plate:'88',inquiry_enabled:true,contact_unlock_available:eligible,asking_prices_hkd:[88000]};
    await page.route('**/api/market_signal?*',route=>{
      const params=new URL(route.request().url()).searchParams;
      return route.fulfill({json:params.has('plates') ? {signals:[item]} : {...item,plate:params.get('plate')}});
    });
    for (const url of ['/?lang=en&q=88','/plates/0J.html?lang=en']) {
      await page.goto(url);
      const card=url.startsWith('/?') ? page.locator('#marketSignal') : page.locator('[data-market-card]');
      await expect(card).toBeVisible();
      await expect(card.locator('a[href*="broker="]')).toHaveCount(0);
      await expect(page.locator('#brokerForm')).toHaveCount(0);
      if (eligible) {
        const plate=url.startsWith('/?') ? '88' : '0J';
        await expect(card.getByRole('link',{name:'Unlock seller mobile — HK$99'})).toHaveAttribute('href',`/contact.html?plate=${plate}&listing_id=n100001&lang=en`);
      } else {
        await expect(card).toContainText('Contact unavailable');
        await expect(card.getByRole('button',{name:/buyer offer/i})).toHaveCount(0);
        await expect(card.locator('a[href*="wa.me"]')).toHaveCount(0);
      }
      await card.screenshot({path:testInfo.outputPath(`${eligible?'paid':'unavailable'}-${url.startsWith('/?')?'search':'plate'}.png`)});
    }
    if (!eligible) {
      await page.goto('/?lang=en&q=88&broker=1');
      await expect(page.locator('#marketSignal')).toContainText('Contact unavailable');
      await expect(page.locator('#brokerModal')).toHaveCount(0);
      await expect(page).toHaveURL(/broker=1/);
    }
  });
}
test('a static placeholder stays hidden without a fresh exact signal',async({page})=>{
  await page.route('**/api/market_signal?*',route=>route.fulfill({json:{availability_detected:false,plate:'0J'}}));
  await page.goto('/plates/0J.html?lang=en');
  await expect(page.locator('[data-market-card]')).toHaveCount(1);
  await expect(page.locator('[data-market-card]')).toBeHidden();
  await expect(page.locator('[data-market-card] a')).toHaveCount(0);
});

test('HK$99 checkout explains the purchase without an external listing link and opens Stripe', async ({page},testInfo) => {
  await sources(page);
  await page.route('**/api/contact/availability', route => { expect(route.request().method()).toBe('POST'); return route.fulfill({ json: preview }); });
  let submitted;
  await page.route('**/api/contact/checkout', route => { submitted = route.request().postDataJSON(); return route.fulfill({json:{checkout_url:'https://checkout.stripe.com/c/pay/fixture'}}); });
  await page.route('https://checkout.stripe.com/**', route => route.fulfill({body:'Test checkout destination'}));
  await page.goto('/contact.html?plate=TEST8&listing_id=n100001&lang=en');
  await expect(page.getByRole('heading',{name:'Get the seller’s mobile number'})).toBeVisible();
  await expect(page.locator('#description')).toContainText('WhatsApp availability is unverified');
  await expect(page.getByRole('button',{name:'Continue to payment — HK$99'})).toBeVisible();
  await expect(page.getByText('Seller’s asking price: HK$88,000')).toBeVisible();
  await expect(page.getByText('One-time payment · No account needed · Not the plate price')).toBeVisible();
  await expect(page.locator('#payment-note')).toContainText('enter your own email and WhatsApp number');
  await expect(page.locator('#phone')).toBeHidden();
  await checkAccessibility(page);
  await page.screenshot({path:testInfo.outputPath('contact-ready.png'),fullPage:true});
  await page.getByText('What to know before paying',{exact:true}).click();
  await expect(page.getByText('The original listing is free to view',{exact:false})).toBeVisible();
  await expect(page.locator('a[href*="28car.com"]')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button',{name:'Continue to payment — HK$99'}).click();
  await expect(page).toHaveURL('https://checkout.stripe.com/c/pay/fixture');
  expect(submitted).toEqual({plate:'TEST8',listing_id:'n100001',lang:'en'});
});
test('paid return reveals contact and restores it without charging again', async ({page},testInfo) => {
  let reveals = 0;
  await page.route('**/api/contact/reveal', route => { reveals++; return route.fulfill({json:contact}); });
  await page.route('**/api/contact/checkout', () => { throw new Error('Purchased contact must not trigger checkout'); });
  await page.goto('/contact.html?session_id=cs_test_fixture&lang=en');
  await expect(page.getByText('Payment confirmed · Contact unlocked')).toBeVisible();
  await expect(page.getByRole('link',{name:'Try WhatsApp'})).toHaveAttribute('href', `${contact.whatsapp_url}?text=${encodeURIComponent('Hi, I’m interested in plate TEST8. Is it still available?')}`);
  await expect(page).not.toHaveURL(/session_id/);
  await expect(page.getByRole('button',{name:'Continue to payment — HK$99'})).toBeHidden();
  await expect(page.locator('#phone')).toHaveValue('+852 6111 2222');
  await expect(page.locator('#phone-label')).toHaveText('Seller’s mobile number');
  await expect(page.locator('a[href*="28car.com"]')).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'Your seller contact is ready'})).toBeVisible();
  await checkAccessibility(page);
  await page.screenshot({path:testInfo.outputPath('contact-paid.png'),fullPage:true});
  await page.reload();
  await expect(page.getByText('Payment confirmed · Contact unlocked')).toBeVisible();
  expect(reveals).toBe(2);
});
test('unknown contact never offers payment', async ({page}) => {
  await sources(page);
  await page.route('**/api/contact/availability', route => route.fulfill({status:404,json:{error:'contact_unavailable'}}));
  await page.goto('/contact.html?plate=TEST8&listing_id=n100001&lang=en');
  await expect(page.getByText('We can’t offer this unlock right now.',{exact:false})).toBeVisible();
  await expect(page.getByRole('button',{name:'Continue to payment — HK$99'})).toBeHidden();
});
test('payment pending allows retry and never exposes a number', async ({page}) => {
  let attempts = 0;
  await page.route('**/api/contact/reveal', route => { attempts++; return route.fulfill(attempts === 1 ? {status:409,json:{error:'payment_pending'}} : {json:contact}); });
  await page.goto('/contact.html?session_id=cs_test_fixture&lang=en');
  await expect(page.getByText('Payment isn’t confirmed yet.',{exact:false})).toBeVisible();
  await expect(page.getByRole('link',{name:'Try WhatsApp'})).toBeHidden();
  await page.getByRole('button',{name:'Check again'}).click();
  await expect(page.getByText('Payment confirmed · Contact unlocked')).toBeVisible();
});

test('cancelled checkout keeps the plate context and offers a calm retry',async({page},testInfo)=>{
  await page.route('**/api/contact/availability',route=>route.fulfill({json:preview}));
  await page.goto('/contact.html?plate=TEST8&listing_id=n100001&cancelled=1&lang=en');
  await expect(page.getByText('Checkout cancelled. Continue whenever you’re ready.')).toBeVisible();
  await expect(page.getByRole('button',{name:'Continue to payment — HK$99'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Back to search'})).toHaveAttribute('href','/?q=TEST8&lang=en');
  await page.screenshot({path:testInfo.outputPath('contact-cancelled.png'),fullPage:true});
});
test('an inaccessible purchase gives direct help without another payment button',async({page})=>{
  await page.route('**/api/contact/reveal',route=>route.fulfill({status:403,json:{error:'original_browser_required'}}));
  await page.goto('/contact.html?session_id=cs_test_fixture&lang=en');
  await expect(page.getByText('Open this page in the browser you used to pay.',{exact:false})).toBeVisible();
  await expect(page.getByRole('link',{name:'Need help with payment or this contact?'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Continue to payment — HK$99'})).toBeHidden();
  await expect(page.locator('#phone')).toBeHidden();
});
test('Chinese contact screen works at 320px and 200 percent text size',async({page})=>{
  await page.setViewportSize({width:320,height:800});
  await page.route('**/api/contact/availability',route=>route.fulfill({json:preview}));
  await page.goto('/contact.html?plate=TEST8&listing_id=n100001');
  await expect(page.getByRole('button',{name:'繼續付款 — HK$99'})).toBeVisible();
  await expect(page.getByText('賣家叫價：HK$88,000')).toBeVisible();
  await expect(page.locator('#payment-note')).toContainText('你自己的電郵及 WhatsApp 號碼');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.addStyleTag({content:'html {font-size:200% !important}'});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('clipboard failure selects the number for a manual copy',async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:()=>Promise.reject(new Error('Permission denied'))}}));
  await page.route('**/api/contact/reveal',route=>route.fulfill({json:contact}));
  await page.goto('/contact.html?session_id=cs_test_fixture&lang=en');
  await expect(page.getByRole('button',{name:'Copy number'})).toBeVisible();
  await page.getByRole('button',{name:'Copy number'}).click();
  await expect(page.locator('#copy-status')).toHaveText('The number is selected. Use your device’s Copy action.');
  expect(await page.locator('#phone').evaluate(input=>input.selectionStart===0 && input.selectionEnd===input.value.length)).toBe(true);
});
test('pending payment automatically rechecks only three times',async({page})=>{
  let checks=0;
  await page.route('**/api/contact/reveal',route=>{checks++;return route.fulfill({status:409,json:{error:'payment_pending'}});});
  await page.goto('/contact.html?session_id=cs_test_fixture&lang=en');
  await expect.poll(()=>checks,{timeout:9000}).toBe(3);
  await page.waitForTimeout(3500);
  expect(checks).toBe(3);
  await expect(page.getByRole('button',{name:'Check again'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Continue to payment — HK$99'})).toBeHidden();
});

test('blocked local storage preserves the paid return URL instead of offering another purchase',async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(window,'localStorage',{configurable:true,get(){throw new Error('Storage blocked');}}));
  let checks=0;
  await page.route('**/api/contact/reveal',route=>{checks++;return route.fulfill({json:contact});});
  await page.goto('/contact.html?session_id=cs_test_fixture&lang=en');
  await expect(page.getByRole('heading',{name:'Your seller contact is ready'})).toBeVisible();
  await expect(page).toHaveURL(/session_id=cs_test_fixture/);
  await page.reload();
  await expect(page.getByRole('heading',{name:'Your seller contact is ready'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Continue to payment — HK$99'})).toBeHidden();
  expect(checks).toBe(2);
});

for (const lang of ['en','zh']) {
  test(`expired unpaid checkout returns to its listing without retrying or charging (${lang})`,async({page})=>{
    await page.route('**/api/contact/reveal',route=>route.fulfill({status:410,json:{error:'payment_expired',plate:'TEST8',listing_id:'n100001'}}));
    await page.route('**/api/contact/availability',route=>route.fulfill({json:preview}));
    await page.route('**/api/contact/checkout',()=>{throw new Error('An expired return must not start another payment');});
    await page.goto(`/contact.html?session_id=cs_test_fixture&lang=${lang}`);
    await expect(page.getByRole('heading',{name:lang==='en'?'Checkout expired':'付款頁已逾時',exact:true})).toBeVisible();
    await expect(page.locator('#pay')).toBeHidden();
    await expect(page.locator('#retry')).toBeHidden();
    await expect(page.locator('#phone')).toBeHidden();
    const back=page.getByRole('link',{name:lang==='en'?'Return to listing':'返回刊登',exact:true});
    await expect(back).toHaveAttribute('href',`/contact.html?plate=TEST8&listing_id=n100001&lang=${lang}`);
    await back.click();
    await expect(page.locator('#pay')).toBeVisible();
    await expect(page.locator('#plate')).toHaveText('TEST8');
    await expect(page.locator('a[href*="28car.com"]')).toHaveCount(0);
  });
  test(`refunded purchase gives a definitive status without another payment or contact (${lang})`,async({page})=>{
    await page.route('**/api/contact/reveal',route=>route.fulfill({status:403,json:{error:'purchase_refunded',plate:'TEST8',listing_id:'n100001'}}));
    await page.route('**/api/contact/checkout',()=>{throw new Error('A refunded purchase must not charge again');});
    await page.goto(`/contact.html?session_id=cs_test_fixture&lang=${lang}`);
    await expect(page.getByRole('heading',{name:lang==='en'?'A refund was recorded':'付款已有退款紀錄',exact:true})).toBeVisible();
    for(const id of ['pay','retry','phone','whatsapp','copy']) await expect(page.locator(`#${id}`)).toBeHidden();
    await expect(page.locator('#plate')).toHaveText('TEST8');
    await expect(page.locator('#help')).toBeVisible();
    await checkAccessibility(page);
  });
}

async function captureStages(page) {
  await page.addInitScript(() => {
    window.stages = [];
    document.addEventListener('readystatechange', () => {
      if (document.readyState !== 'interactive') return;
      let api;
      Object.defineProperty(window, 'PlateAnalytics', {
        configurable: true, get: () => api,
        set(value) { api = {...value, market: name => window.stages.push(name)}; },
      });
    });
  });
}

test('returning to a pending purchase verifies once and reopening never promises another sale', async ({page}) => {
  await captureStages(page);
  let checks = 0;
  await page.route('**/api/contact/reveal', route => route.fulfill(++checks === 1
    ? {status:409,json:{error:'payment_pending'}} : {json:contact}));
  await page.goto('/contact.html?session_id=cs_test_fixture&lang=en');
  await expect(page.locator('.contact-card')).toHaveAttribute('data-state','pending');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('#phone')).toBeVisible();
  expect(await page.evaluate(() => window.stages)).toEqual(['contact_pending','payment_verified','contact_revealed']);
  await page.reload();
  await expect(page.locator('#phone')).toBeVisible();
  expect(await page.evaluate(() => window.stages)).toEqual(['contact_reopened']);
  expect(checks).toBe(3);
});

test('a restored checkout prompt rechecks the purchase instead of charging again', async ({page}) => {
  await captureStages(page);
  await page.route('**/api/contact/availability', route => route.fulfill({json:preview}));
  await page.route('**/api/contact/reveal', route => route.fulfill({json:contact}));
  let checkouts = 0;
  await page.route('**/api/contact/checkout', route => {
    checkouts++;
    return route.fulfill({status:503,json:{error:'contact_unlock_unavailable'}});
  });
  await page.goto('/contact.html?plate=TEST8&listing_id=n100001&lang=en');
  await page.locator('#pay').click();
  await expect(page.locator('#pay')).toBeEnabled();
  expect(await page.evaluate(() => window.stages)).toEqual(['contact_open','contact_ready','checkout_start','checkout_error']);
  await page.evaluate(() => {
    localStorage.setItem('platehk-contact-purchase:TEST8:n100001','cs_test_fixture');
    document.querySelector('#pay').disabled = true;
    window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}));
  });
  await expect(page.locator('#phone')).toBeVisible();
  await expect(page.locator('#pay')).toBeHidden();
  expect(checkouts).toBe(1);
});
