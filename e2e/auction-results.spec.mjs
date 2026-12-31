import { test, expect } from './fixtures.mjs';

test('auction tool leads to complete result tables and exact historical search', async ({ page }) => {
  await page.goto('/auctions.html?lang=en');
  await page.getByRole('link', { name: 'Auction results archive', exact: true }).click();
  await expect(page).toHaveURL(/\/auction-results\/en\/index\.html$/);
  await page.getByRole('link', { name: 'Traditional physical auction results: 12 September 2026', exact: true }).click();
  await expect(page.locator('tbody tr')).toHaveCount(220);
  await expect(page.locator('tr[data-status="unsold"]')).toHaveCount(163);
  await expect(page.locator('#mark-9549')).toContainText('Unsold (U/S)');
  await expect(page.locator('#mark-1314')).toContainText('HK$310,000');
  const source = new URL(await page.locator('#mark-1314').getByRole('link', { name: 'Official PDF p. 1' }).getAttribute('href'), page.url());
  expect(source.origin).toBe(new URL(page.url()).origin);
  expect(source.pathname).toMatch(/^\/auction-sources\/td\/[a-f0-9]{64}\.pdf$/);
  expect(source.hash).toBe('#page=1');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('#mark-1314').getByRole('link', { name: 'Search record' }).click();
  await expect(page.locator('#rows tr[data-plate="1314"]')).toHaveCount(1);
  await expect(page.locator('#rows')).toContainText('310,000');
});

test('native language links preserve the round and complete online dispositions', async ({ page }) => {
  await page.goto('/auction-results/tvrm_eauction-2026-09-17.html');
  await page.getByRole('link', { name: 'English', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('main > p time').first()).toContainText('17 September 2026 to 21 September 2026');
  await expect(page.locator('tr[data-status="special_fee"]')).toHaveCount(4);
  await expect(page.locator('#mark-JN6224')).toContainText('Special-fee allocation (no bidder)');
  await page.getByRole('link', { name: '繁體中文', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-HK');
  await expect(page.locator('#mark-JN6224')).toContainText('特別費用分配');
});

test('English answers and all result rows remain available without JavaScript', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`${baseURL}/auction-results/en/pvrm-2026-09-12.html`);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('tbody tr')).toHaveCount(100);
  await expect(page.locator('tr[data-status="special_fee"]')).toHaveCount(23);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Personalized marks results');
  await expect(page.locator('.auction-summary')).toContainText('77 auction sales');
  await page.getByRole('link', { name: '繁體中文', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-HK');
  await context.close();
});

for (const en of [false, true]) {
  for (const [slug, dataset, mark, amount] of [
    ['eauction', 'tvrm_eauction', 'ZZ 6888', '121,000'],
    ['traditional', 'tvrm_physical', 'BE 1', '420,000'],
    ['personalized', 'pvrm', 'HALL0', '100,000'],
  ]) {
    test(`verified ${slug} lookup retains dataset and language (${en ? 'en' : 'zh'})`, async ({ page }) => {
      const route = '/auction-results/' + (en ? 'en/' : '') + slug + '.html';
      await page.goto(en ? '/?lang=en' : '/');
      await page.locator(`.verified-results a[href="${route}"]`).click();
      await expect(page.locator('html')).toHaveAttribute('lang', en ? 'en' : 'zh-HK');
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new URL(route, page.url()).href);
      await expect(page.locator('.auction-rounds article').first()).toBeVisible();
      await expect(page.locator('.ux-browser select')).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.locator('#mark').fill(mark);
      await page.locator('form[action="/search"] button').click();
      await expect(page.locator('#dataset')).toHaveValue(dataset);
      await expect(page.locator('tbody')).toContainText(amount);
      await page.locator('form[action="/search"] button').click();
      await expect(page.locator('#dataset')).toHaveValue(dataset);
      await expect(page.locator('tbody')).toContainText(amount);
    });
  }
}

test('auction reports, applications and prefix sources are accessible in both languages', async ({page}) => {
  for (const lang of ['zh', 'en']) {
    const root = '/auction-results/' + (lang === 'en' ? 'en/' : '');
    await page.goto(root + 'index.html');
    const month = page.locator('#reports a').filter({ hasText: /^\d{4}-\d{2}$/ }).first();
    await month.click();
    await expect(page.locator('main > .auction-metrics dd')).toHaveCount(4);
    await expect(page.locator('main .auction-top a[href*="#mark-"]').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.goto(root+'personalized.html#application');
    await expect(page.locator('#application')).toContainText('HK$5,000');
    await page.goto('/prices.html?lang='+lang);
    await page.locator('main a[href$="/hk-xx.html"]:visible').click();
    await expect(page.locator('html')).toHaveAttribute('lang', lang === 'en' ? 'en' : 'zh-HK');
    await expect(page.locator('#sample-HK')).toBeVisible();
    await expect(page.locator('#sample-XX')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});
