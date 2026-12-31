import { test, expect } from './fixtures.mjs';
import { readFile } from 'node:fs/promises';

test('featured directory serves crawlable links to the selected plate pages', async ({ page }) => {
  await page.goto('/plates/directory/index.html');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('精選車牌');
  const manifest = JSON.parse(await readFile(new URL('../data/popular_plates_manifest.json', import.meta.url)));
  await expect(page.locator('.directory-list a')).toHaveCount(manifest.length);
  await expect(page.locator('.directory-list a[href="/plates/HK68.html?lang=zh"]')).toHaveCount(1);
  await page.getByRole('link', { name: '88', exact: true }).click();
  await expect(page).toHaveURL(/\/plates\/88\.html/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('88');
});

test('English answer pages keep an English canonical and rendered language', async ({ page }) => {
  for (const path of ['', 'prices.html', 'discover.html', 'auctions.html', 'availability.html', 'about.html']) {
    const response = await page.goto(`/${path}?lang=en`);
    const canonical = `${new URL(page.url()).origin}/${path}?lang=en`;
    expect(await response.text()).toContain(`<link rel="canonical" href="${canonical}">`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', canonical);
    expect(await page.locator('meta[name="description"]').getAttribute('content')).toMatch(/^(Search |Look |Explore |Check |Find |Sources,)/);
  }
});

test('a plate without an exact sale can show qualified historical comparisons', async ({ page, request }) => {
  const response = await request.get('/api/comparables?q=AH168');
  expect(response.ok()).toBe(true);
  const cohort = await response.json();
  expect(cohort.cohort).toBe('traditional_pattern_same_number_prefix_tier');
  expect(cohort.cohort_revision).toMatch(/^[0-9a-f]{64}$/);
  expect(cohort.total_history).toBe(0);
  expect(cohort.sample_size).toBeGreaterThanOrEqual(5);
  expect(cohort.statistics.median).toBeGreaterThan(0);
  for (const row of cohort.rows) {
    expect(row.single_line.replace(/\s/g, '')).toMatch(/^[A-Z]{2}168$/);
    expect(row.single_line.replace(/\s/g, '')).not.toBe('AH168');
    expect(row.pdf_url || row.source_url).toBeTruthy();
  }
  await page.goto('/plate.html?q=AH168&lang=en');
  await expect(page.locator('#plateHistory')).toContainText('No indexed auction record');
  await expect(page.locator('#plateComparables')).toContainText('distinct comparable plates');
  await expect(page.locator('#plateComparables')).toContainText('Median');
  await expect(page.locator('#plateComparables article.decision-result').first()).toContainText('168');
  const candidateSource = new URL(cohort.rows[0].pdf_url || cohort.rows[0].source_url, 'https://plate.hk/').href;
  await expect(page.locator('#plateComparables article.decision-result').first().getByRole('link', { name: 'Check source' })).toHaveAttribute('href', candidateSource);
  if (cohort.sample_size > cohort.rows.length) {
    const nextPage = await request.get('/api/comparables?q=AH168&page=2&page_size=8');
    expect(nextPage.ok()).toBe(true);
    expect((await nextPage.json()).cohort_revision).toBe(cohort.cohort_revision);
    await page.getByRole('button', { name: /Show more comparable sales/ }).click();
    await expect(page.locator('#plateComparables article.decision-result')).toHaveCount(Math.min(16, cohort.sample_size));
  }
});

test('comparison pagination rejects changed metadata and overlapping plates', async ({ page }) => {
  const samples = ['AB','AC','AD','AE','AF','AG','AZ','AX','AY','AU'].map(prefix => ({
    single_line: prefix + '168', dataset_key: 'tvrm_physical', auction_date: '2026-10-03',
    amount_hkd: 50000, result_status: 'sold', pdf_url: 'https://www.td.gov.hk/results.pdf',
  }));
  const cohort = {
    query: 'AH168', cohort: 'traditional_pattern_same_number_prefix_tier', sample_size: 10,
    window: 'recent_three_years', date_from: '2026-10-03', date_to: '2026-10-03',
    statistics: { p25: 50000, median: 50000, p75: 50000 }, page_size: 8,
  };
  const secondPage = [
    { ...cohort, sample_size: 11, rows: samples.slice(8) },
    { ...cohort, rows: [samples[0], samples[9]] },
    { ...cohort, rows: samples.slice(8) },
  ];
  await page.route('**/api/comparables?*', route => {
    const next = new URL(route.request().url()).searchParams.get('page') === '2';
    return route.fulfill({ json: next
      ? { ...secondPage.shift(), page: 2 }
      : { ...cohort, page: 1, rows: samples.slice(0, 8) } });
  });
  await page.goto('/plate.html?q=AH168&lang=en');
  const panel = page.locator('#plateComparables');
  const rows = panel.locator('article');
  for (let attempt = 0; attempt < 2; attempt++) {
    await panel.getByRole('button', { name: /Show more comparable sales/ }).click();
    const reload = panel.getByRole('button', { name: /Reload comparison/ });
    await expect(reload).toBeVisible();
    await expect(rows).toHaveCount(8);
    await reload.click();
  }
  await panel.getByRole('button', { name: /Show more comparable sales/ }).click();
  await expect(rows).toHaveCount(10);
  expect(secondPage).toHaveLength(0);
});

test('comparison pagination rejects a changed or missing revision with identical summaries', async ({ page }) => {
  const rows = ['AB','AC','AD','AE','AF','AG','AZ','AX','AY'].map(prefix => ({
    single_line: prefix + '168', dataset_key: 'tvrm_physical', auction_date: '2026-10-03',
    amount_hkd: 50000, result_status: 'sold', pdf_url: 'https://www.td.gov.hk/results.pdf',
  }));
  const cohort = {
    query: 'AH168', cohort: 'traditional_pattern_same_number_prefix_tier', sample_size: rows.length,
    window: 'recent_three_years', date_from: '2026-10-03', date_to: '2026-10-03',
    statistics: { p25: 50000, median: 50000, p75: 50000 }, page_size: 8,
  };
  const revision = 'a'.repeat(64);
  const pageTwoRevisions = ['b'.repeat(64), undefined, revision];
  await page.route('**/api/comparables?*', route => {
    const next = new URL(route.request().url()).searchParams.get('page') === '2';
    return route.fulfill({ json: next
      ? { ...cohort, page: 2, rows: rows.slice(8), cohort_revision: pageTwoRevisions.shift() }
      : { ...cohort, page: 1, rows: rows.slice(0, 8), cohort_revision: revision } });
  });
  await page.goto('/plate.html?q=AH168&lang=en');
  const panel = page.locator('#plateComparables');
  const cards = panel.locator('article');
  for (let attempt = 0; attempt < 2; attempt++) {
    await panel.getByRole('button', { name: /Show more comparable sales/ }).click();
    const reload = panel.getByRole('button', { name: /Reload comparison/ });
    await expect(reload).toBeVisible();
    await expect(cards).toHaveCount(8);
    await reload.click();
  }
  await panel.getByRole('button', { name: /Show more comparable sales/ }).click();
  await expect(cards).toHaveCount(rows.length);
  expect(pageTwoRevisions).toHaveLength(0);
});

test('main lookup normalizes full-width input and separates invalid, empty and failed searches', async ({ page }) => {
  await page.goto('/?lang=en&q=AA88');
  await expect(page.locator('#rows tr[data-plate="AA88"]')).toHaveCount(1);
  const q=page.locator('#q');
  await q.fill('Q');
  await expect(q).toHaveValue('Q');
  await expect(page.getByRole('alert')).toContainText('Q is not allowed');
  await expect(page.locator('#rows tr[data-plate]')).toHaveCount(0);
  await q.fill('ＡＡ８８');
  await expect(q).toHaveValue('AA88');
  await expect(page.locator('#rows tr[data-plate="AA88"]')).toHaveCount(1);
  await q.fill('AB1234');
  await expect(page.locator('#rows')).toContainText('No auction record does not mean');
  await expect(page.locator('#rows').getByRole('link',{name:'Official availability and applications',exact:true})).toBeVisible();
  await page.route('**/api/search?**',route=>route.fulfill({status:503,contentType:'application/json',body:'{"error":"unavailable"}'}));
  await q.fill('AA88');
  await expect(page.getByRole('alert')).toContainText('This is not a zero-result search');
  await expect(page.getByRole('button',{name:'Retry search'})).toBeVisible();
});

test('decision history retries a stalled body and rejects an inconsistent result page', async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window);
    let attempts = 0;
    window.fetch = (url, init) => {
      if (new URL(url, location.href).pathname !== '/api/search') return fetch(url, init);
      if (++attempts === 1) {
        window.historyFixtureSignal = init?.signal;
        return Promise.resolve({ ok: true, json: () => new Promise(() => {}) });
      }
      if (attempts === 2) {
        return Promise.resolve(Response.json({ total: 0, rows: [{ single_line: 'AA88' }] }));
      }
      return fetch(url, init);
    };
  });
  await page.goto('/plate.html?q=AA88&lang=en');
  const history = page.locator('#plateHistory');
  await expect(history).toContainText('Loading history');
  await page.clock.fastForward(15001);
  await expect(history.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.historyFixtureSignal?.aborted)).toBe(true);
  await history.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(history.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  await expect(history.locator('article')).toHaveCount(0);
  await history.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(history.locator('h2')).toContainText('AA88');
});

test('budget discovery shows only qualifying complete-set results and fits the viewport', async ({ page }) => {
  await page.goto('/discover.html?q=88&prefix=AA&max_amount=20000&lang=en');
  await expect(page.locator('#decisionResults h2')).toContainText('historical records');
  const cards=page.locator('.decision-result');
  expect(await cards.count()).toBeGreaterThan(0);
  for(const card of await cards.all()) {
    expect((await card.locator('h3').innerText()).replace(/\s/g,'')).toMatch(/^AA/);
    const price=Number((await card.locator('p').first().innerText()).replace(/[^\d]/g,''));
    expect(price).toBeLessThanOrEqual(20000);
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('discovery pagination and retry use the submitted filters while the form is edited', async ({ page }) => {
  const requests = [];
  let firstPageTwo = true;
  await page.route('**/api/search?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const query = params.get('q');
    const pageNumber = params.get('page');
    requests.push([query, params.get('max_amount'), pageNumber]);
    if (pageNumber === '2' && firstPageTwo) {
      firstPageTwo = false;
      return route.fulfill({ status: 503 });
    }
    return route.fulfill({ json: { total: 50, rows: [{
      single_line: 'AA' + query, amount_hkd: 5000, result_status: 'sold', dataset_key: 'tvrm_physical',
    }] } });
  });
  await page.goto('/discover.html?q=88&max_amount=50000&lang=en');
  const results = page.locator('#decisionResults');
  const fragment = page.locator('#decisionQuery');
  const budget = page.locator('[name=max_amount]');
  await expect(results.locator('h2')).toContainText('page 1');
  await fragment.fill('22');
  await budget.fill('10000');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const retry = results.getByRole('button', { name: 'Retry', exact: true });
  await expect(retry).toBeVisible();
  expect(requests.at(-1)).toEqual(['88', '50000', '2']);
  await fragment.fill('33');
  await budget.fill('20000');
  await retry.click();
  await expect(results.locator('h2')).toContainText('page 2');
  await expect(results.getByRole('link', { name: 'AA88' })).toBeVisible();
  await page.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect(results.locator('h2')).toContainText('page 1');
  expect(new URL(page.url()).searchParams.get('q')).toBe('88');
  await expect(fragment).toHaveValue('33');
  await expect(budget).toHaveValue('20000');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(results.getByRole('link', { name: 'AA33' })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('q')).toBe('33');
  expect(requests).toEqual([
    ['88', '50000', '1'], ['88', '50000', '2'], ['88', '50000', '2'],
    ['88', '50000', '1'], ['33', '20000', '1'],
  ]);
});

test('shortlist survives navigation and compares two exact histories', async ({ page }) => {
  for(const plate of ['AA88','DB']) {
    await page.goto(`/plate.html?q=${plate}&lang=en`);
    await expect(page.locator('#plateHistory h2')).toContainText(plate);
    await page.locator('#plateHistory button[data-save-plate]').first().click();
    await expect(page.locator('#decisionNotice')).toContainText('Shortlist updated');
  }
  await page.goto('/shortlist.html?lang=en');
  await page.getByRole('checkbox',{name:'Compare AA88',exact:true}).check();
  await page.getByRole('checkbox',{name:'Compare DB',exact:true}).check();
  await page.getByRole('button',{name:/Compare selected/}).click();
  await expect(page.locator('#shortlistComparison tbody tr')).toHaveCount(2);
  await expect(page.locator('#shortlistComparison')).toContainText('HK$1,150,000');
  await expect(page.locator('#shortlistComparison')).toContainText('HK$115,000');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('clearing a shortlist in another tab cancels its pending comparison', async ({ page, context }) => {
  await page.addInitScript(() => {
    if (location.pathname !== '/shortlist.html') return;
    localStorage.setItem('platehk.shortlist.v1', JSON.stringify(['AA88']));
    const fetch = window.fetch.bind(window);
    window.fetch = (url, init) => {
      if (new URL(url, location.href).pathname !== '/api/search') return fetch(url, init);
      window.shortlistFixtureSignal = init?.signal;
      return new Promise(() => {});
    };
  });
  await page.goto('/shortlist.html?lang=en');
  await page.getByRole('checkbox', { name: 'Compare AA88', exact: true }).check();
  await page.getByRole('button', { name: /Compare selected/ }).click();
  const comparison = page.locator('#shortlistComparison');
  await expect(comparison).toContainText('Loading comparison');
  const other = await context.newPage();
  try {
    await other.goto('/prices.html?lang=en');
    await other.evaluate(() => localStorage.clear());
    await expect(page.locator('#shortlistItems')).toContainText('No saved plates yet');
    await expect(comparison).toBeEmpty();
    expect(await page.evaluate(() => window.shortlistFixtureSignal?.aborted)).toBe(true);
  } finally {
    await other.close();
  }
});

test('the calendar distinguishes upcoming and open rounds and downloads the right alarm', async ({ page, request }) => {
  const { events } = await (await request.get('/data/events.json')).json();
  const round = events.find(event => event.type === 'tvrm_eauction');
  const start = Date.parse(round.start_at);
  const end = Date.parse(round.end_at);
  for (const [now, stage, label, trigger] of [
    [start - 2 * 86400000, 'Upcoming', 'Add to calendar', 'TRIGGER:-P1D'],
    [start + 3600000, 'Open now', 'Add closing reminder',
      'TRIGGER;VALUE=DATE-TIME:' + new Date(end - 3600000).toISOString().replace(/[-:]/g, '').replace('.000Z', 'Z')],
  ]) {
    await page.clock.setFixedTime(now);
    await page.goto('/auctions.html?lang=en');
    const button = page.locator(`[data-calendar="${round.id}"]`);
    const card = button.locator('..');
    await expect(card.locator('.calendar-event-state')).toContainText(stage);
    await expect(button).toHaveAccessibleName(label);
    const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
    expect(download.suggestedFilename()).toBe('platehk-auction.ics');
    const contents = await readFile(await download.path(), 'utf8');
    expect(contents).toContain('BEGIN:VEVENT\r\n');
    expect(contents).toContain(trigger);
    expect(contents).toContain('@plate.hk');
    await expect(page.locator('#calendarStatus')).toContainText('does not update automatically');
  }
});

test('calendar download releases the retry button after a stalled event body', async ({ page, request }) => {
  const { events } = await (await request.get('/data/events.json')).json();
  const round = events.find(event => event.type === 'tvrm_eauction');
  await page.clock.install({ time: new Date(Date.parse(round.start_at) - 2 * 86400000) });
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.fetch = (url, init) => {
      if (new URL(url, location.href).pathname !== '/data/events.json') return original(url, init);
      window.calendarFixtureSignal = init?.signal;
      return Promise.resolve({ ok: true, json: () => new Promise(() => {}) });
    };
  });
  await page.goto('/auctions.html?lang=en');
  const button = page.locator(`[data-calendar="${round.id}"]`);
  await button.click();
  await expect(button).toBeDisabled();
  await page.clock.fastForward(15001);
  await expect(button).toBeEnabled();
  await expect(page.locator('#calendarStatus')).toContainText('failed to load');
  expect(await page.evaluate(() => window.calendarFixtureSignal?.aborted)).toBe(true);
});

test('calendar download detects a changed schedule with the same event identifier', async ({ page, request }) => {
  const { events } = await (await request.get('/data/events.json')).json();
  const round = events.find(event => event.type === 'tvrm_eauction');
  await page.clock.setFixedTime(Date.parse(round.start_at) - 2 * 86400000);
  const changed = { ...round, end_at: new Date(Date.parse(round.end_at) + 3600000).toISOString() };
  let served = [changed];
  await page.route('**/data/events.json', route => route.fulfill({ json: { events: served } }));
  let downloads = 0;
  page.on('download', () => { downloads += 1; });
  for (const events of [[changed], [round, changed]]) {
    served = events;
    await page.goto('/auctions.html?lang=en');
    const button = page.locator(`[data-calendar="${round.id}"]`);
    await button.click();
    await expect(page.locator('#calendarStatus')).toContainText('schedule may have changed');
    await expect(button).toBeEnabled();
    expect(downloads).toBe(0);
  }
});

test('price guidance connects camera, popular marks, sources and personalized results', async ({ page }) => {
  await page.goto('/camera.html?lang=en');
  const help = page.locator('.camera-guide');
  await expect(help.getByRole('heading')).toHaveText('How can I check a plate price from a photo?');
  await page.locator('#langZh').click();
  await expect(help.getByRole('heading')).toHaveText('怎樣用照片查車牌價錢？');
  await page.locator('#langEn').click();
  // A visitor can follow the server-rendered link before info-locale.js runs.
  await page.route('**/assets/info-locale.js*', route => {
    if (new URL(route.request().frame().url()).pathname === '/prices.html') return route.abort();
    return route.fallback();
  });
  await help.getByRole('link', { name: 'Check historical prices' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  const priceSchema = await page.locator('script[type="application/ld+json"]').first().evaluate(el => JSON.parse(el.textContent));
  expect(priceSchema.url).toBe(new URL('/prices.html?lang=en', page.url()).href);
  await expect(page.getByRole('heading', { name: 'Which amounts count as sale prices?' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Check personalized plate auction results' })).toHaveAttribute('href', '/auction-results/en/personalized.html');
  await page.getByRole('link', { name: 'Browse popular plates' }).click();
  await expect(page).toHaveURL(/\/plates\/index\.html\?lang=en$/);
  await page.locator('.ux-sort select').selectOption('price');
  const amounts = await page.locator('[data-popular-card]').evaluateAll(cards => cards.map(c => Number(c.dataset.saleHkd)));
  expect(amounts).toEqual([...amounts].sort((a, b) => b - a));
  await page.locator('#popularQuery').fill('88');
  await page.locator('[data-popular-card]').filter({ has: page.locator('.plate', { hasText: /^88$/ }) }).click();
  await page.getByText('What was the latest recorded outcome?', { exact: true }).click();
  const answer = page.locator('.answer-item').filter({ hasText: 'What was the latest recorded outcome?' });
  await expect(answer).toContainText('Auction sale');
  await expect(answer.getByRole('link')).toBeVisible();
});
