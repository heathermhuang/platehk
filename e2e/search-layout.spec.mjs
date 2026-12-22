import {once} from 'node:events';
import {createServer,request as httpRequest} from 'node:http';
import {request as httpsRequest} from 'node:https';
import {test,expect} from './fixtures.mjs';

test('partial search is the default and exact mode survives URLs, language changes and reset',async({page})=>{
  for(const lang of ['en','zh']){
    await page.goto(`/?lang=${lang}&q=AA88`);
    await expect(page.locator('#matchMode')).toHaveValue('contains');
    await expect.poll(()=>page.locator('#rows tr[data-plate]').count()).toBeGreaterThan(1);
    await expect(page.locator('#rows tr[data-plate="AA88"]')).toHaveCount(1);
    await page.locator('#matchMode').selectOption('exact');
    await expect(page).toHaveURL(/mode=exact/);
    await expect(page.locator('#rows tr[data-plate]')).toHaveCount(1);
    await page.reload();
    await expect(page.locator('#matchMode')).toHaveValue('exact');
    await page.locator(lang==='en'?'#langZh':'#langEn').click();
    await expect(page.locator('#matchMode')).toHaveValue('exact');
    await expect(page).toHaveURL(/mode=exact/);
    await page.locator('#reset').click();
    await expect(page.locator('#matchMode')).toHaveValue('contains');
    await expect(page.locator('#q')).toHaveValue('');
  }
});

test('record sort headings follow reset and survive a dataset change', async ({page}) => {
  await page.goto('/?lang=en');
  const filters = page.locator('.record-filters');
  if (!(await filters.evaluate(element => element.open))) await filters.locator('summary').click();
  const sort = page.locator('#sort');
  const amount = page.locator('#thPrice');
  const date = page.locator('#thDate');
  await sort.selectOption('date_desc');
  await expect(date).toHaveAttribute('aria-sort', 'descending');
  await page.locator('#reset').click();
  await expect(sort).toHaveValue('amount_desc');
  await expect(amount).toHaveAttribute('aria-sort', 'descending');
  await expect(date).toHaveAttribute('aria-sort', 'none');
  await expect(page.locator('#filterScope')).toContainText('Highest amount');

  let release;
  await page.route(url => url.pathname === '/api/issues' && url.searchParams.get('dataset') === 'pvrm', async route => {
    await new Promise(resolve => { release = resolve; });
    await route.continue();
  });
  await page.locator('#dataset').selectOption('pvrm');
  await expect.poll(() => Boolean(release)).toBe(true);
  const heading = amount.locator('button');
  const original = await heading.elementHandle();
  const visible = await heading.isVisible();
  if (visible) await heading.focus();
  release();
  await expect(page).toHaveURL(/d=pvrm/);
  await expect(amount).toHaveAttribute('aria-sort', 'descending');
  expect(await heading.evaluate((button, previous) => button === previous, original)).toBe(true);
  if (visible) await expect(heading).toBeFocused();
});

test('a bookmarked sort reaches the first result request and survives translation', async ({page}) => {
  const firstResult = page.waitForRequest(request => new URL(request.url()).pathname === '/api/results');
  await page.goto('/?lang=en&sort=date_desc');
  expect(new URL((await firstResult).url()).searchParams.get('sort')).toBe('date_desc');
  await expect(page.locator('#sort')).toHaveValue('date_desc');
  await expect(page.locator('#thDate')).toHaveAttribute('aria-sort', 'descending');
  await expect(page.locator('#filterScope')).toContainText('Newest first');
  await page.locator('#langZh').click();
  await expect(page).toHaveURL(/\?lang=zh&sort=date_desc$/);
  await expect(page.locator('#sort')).toHaveValue('date_desc');
  await expect(page.locator('#thDate')).toHaveAttribute('aria-sort', 'descending');
  await expect(page.locator('#filterScope')).toContainText('最新日期');
});

test('two-line marks use one readable badge with preserved line order',async({page},info)=>{
  for(const width of [320,375,1366]){
    await page.setViewportSize({width,height:900});
    await page.goto('/?lang=en&q=JL&mode=exact');
    const row=page.locator('#rows tr[data-plate="JL"]');
    await expect(row).toHaveCount(1);
    const badge=row.locator('.col-single .plate');
    await expect(badge).toHaveCount(1);
    await expect(badge.locator('.double-plate span')).toHaveText(['J','L']);
    const lines=await badge.locator('.double-plate span').evaluateAll(nodes=>nodes.map(e=>{const r=e.getBoundingClientRect();return {y:r.y,bottom:r.bottom,x:r.x,width:r.width};}));
    expect(lines[1].y).toBeGreaterThan(lines[0].bottom);
    expect(Math.abs(lines[0].x+lines[0].width/2-lines[1].x-lines[1].width/2)).toBeLessThan(1);
    expect(await badge.evaluate(e=>e.getBoundingClientRect().width)).toBeGreaterThanOrEqual(72);
    expect(await page.evaluate(()=>innerWidth)).toBe(width);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:info.outputPath(`two-line-${width}.png`)});
  }
});

async function capturePosterQr(page) {
  await page.evaluate(() => {
    const original = window.qrcode;
    window.qrcode = (...args) => {
      const qr = original(...args);
      const addData = qr.addData.bind(qr);
      qr.addData = (value, ...options) => {
        window.capturedPosterQr = value;
        return addData(value, ...options);
      };
      return qr;
    };
  });
}

test('a blank single line keeps the double-line record identity', async ({ page }) => {
  await page.route('**/api/search?*', route => route.fulfill({ json: {
    total: 1,
    rows: [{
      single_line: '  ',
      double_line: ['AB', '88'],
      amount_hkd: 1000,
      result_status: 'sold',
      auction_date: '2026-03-28',
      dataset_key: 'pvrm',
      source_url: 'https://www.td.gov.hk/default.pdf',
      pdf_url_en: 'https://www.td.gov.hk/localized.xlsx?download=1&sheet=2',
    }],
  } }));
  await page.goto('/?lang=en&q=AB88');
  const row = page.locator('#rows tr[data-plate="AB88"]');
  await expect(row).toHaveCount(1);
  const detail = row.locator('.col-single a');
  await expect(detail).toHaveAttribute('href', '/plate.html?q=AB88&lang=en');
  await expect(detail).toHaveAttribute('aria-label', /AB 88/);
  await expect(detail.locator('.double-plate span')).toHaveText(['AB', '88']);
  const source = row.locator('.col-source a');
  await expect(source).toHaveAttribute('href', 'https://www.td.gov.hk/localized.xlsx?download=1&sheet=2');
  await expect(source).toHaveAttribute('title', 'View source file');
  await capturePosterQr(page);
  await row.locator('.row-share-btn').click();
  await expect(page.locator('#sharePreview')).toHaveAttribute('src', /^data:image\/png/);
  const expected = new URL('/?lang=en&q=AB88', page.url()).href;
  await expect.poll(() => page.evaluate(() => window.capturedPosterQr)).toBe(expected);
});

test('untrusted localized sources leave the result and share action intact', async ({ page }) => {
  await page.route('**/api/search?*', route => route.fulfill({ json: {
    total: 1,
    rows: [{ single_line: 'AB 88', amount_hkd: 1000, result_status: 'sold',
      auction_date: '2026-03-28', dataset_key: 'pvrm',
      pdf_url_en: 'https://fixture.test/localized.xlsx?download=1&sheet=2' }],
  } }));
  await page.goto('/?lang=en&q=AB88');
  const row = page.locator('#rows tr[data-plate="AB88"]');
  await expect(row.locator('.row-share-btn')).toBeVisible();
  await expect(row.locator('.col-source a')).toHaveCount(0);
});

test('editing a plate retires navigation from the previous results', async ({page}) => {
  await page.goto('/?lang=en');
  const next = page.locator('#bottomNext');
  await expect(next).toBeEnabled();
  const wasDisabledOnInput = await page.locator('#q').evaluate((input) => {
    input.value = 'JL';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return document.getElementById('bottomNext').disabled;
  });
  expect(wasDisabledOnInput).toBe(true);
  await expect(page).toHaveURL(/q=JL/);
  await expect(page.locator('#rows tr[data-plate="JL"]').first()).toBeVisible();
  await expect(page.locator('#bottomPrev')).toBeDisabled();
});

test('pagination switches language while replacement results are pending', async ({page}) => {
  let holdResults = false;
  let releaseResults;
  const held = new Promise(resolve => { releaseResults = resolve; });
  await page.route('**/api/issues?*', route => route.fulfill({json: {total_rows: 201, issues: []}}));
  await page.route('**/api/results?*', async route => {
    if (holdResults) await held;
    await route.fulfill({json: {total: 201, rows: [{single_line: 'AA88'}]}});
  });
  await page.goto('/?lang=en');
  const previous = page.locator('#bottomPrev');
  const next = page.locator('#bottomNext');
  const info = page.locator('#bottomInfo');
  await expect(next).toBeEnabled();
  await expect(info).toHaveText('Page 1 / 2 (200 per page)');

  holdResults = true;
  try {
    await page.locator('#langZh').click();
    await expect(previous).toBeDisabled();
    await expect(next).toBeDisabled();
    await expect(previous).toHaveAccessibleName('上一頁');
    await expect(next).toHaveAccessibleName('下一頁');
    await expect(next).toHaveText('→');
    await expect(info).toHaveText('第 1 / 2 頁（每頁 200 筆）');
  } finally {
    releaseResults();
  }
  await expect(next).toBeEnabled();
  await next.click();
  await expect(info).toHaveText('第 2 / 2 頁（每頁 200 筆）');
  await expect(previous).toBeEnabled();
  await expect(next).toBeDisabled();
});

test('switching language with a pending edit searches the new plate once on page one', async ({page}) => {
  const pages = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/search' && url.searchParams.get('q') === 'JL') {
      pages.push(url.searchParams.get('page'));
    }
  });
  await page.clock.install({ time: new Date() });
  await page.goto('/?lang=en');
  await page.locator('#bottomNext').click();
  await expect(page.locator('#status')).toContainText('Page 2');

  await page.locator('#q').evaluate((input) => {
    input.value = 'JL';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('langZh').click();
  });
  await expect(page).toHaveURL(/lang=zh.*q=JL/);
  await expect(page.locator('#rows tr[data-plate="JL"]').first()).toBeVisible();
  await page.clock.fastForward(500);
  expect(pages).toEqual(['1']);
});

test('search stays usable when browser preference storage is unavailable', async ({page}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('fixture storage denied', 'SecurityError'); },
    });
  });
  await page.goto('/?lang=en&q=JL');
  await expect(page.locator('#rows tr[data-plate="JL"]').first()).toBeVisible();
  await expect(page.locator('[data-history-query="JL"]')).toHaveCount(1);
});

test('recent queries synchronize between tabs and a shared clear stays clear', async ({page}) => {
  const other = await page.context().newPage();
  try {
    await page.goto('/?lang=en&q=AA88');
    await expect(page.locator('[data-history-query="AA88"]')).toHaveCount(1);
    await other.goto('/?lang=en&q=JL');
    await expect(other.locator('[data-history-query="JL"]')).toHaveCount(1);
    await expect(page.locator('[data-history-query="JL"]')).toHaveCount(1);

    await page.locator('[data-history-clear]').evaluate(button => button.click());
    await expect(other.locator('[data-history-query]')).toHaveCount(0);
    await other.locator('#q').fill('88');
    await expect(other.locator('[data-history-query="88"]')).toHaveCount(1);
    await expect(page.locator('[data-history-query="88"]')).toHaveCount(1);
    await expect(other.locator('[data-history-query="JL"], [data-history-query="AA88"]')).toHaveCount(0);
  } finally {
    await other.close();
  }
});

test('the selected issue shows zero visible results and the filtered page count', async ({page}) => {
  await page.route('**/api/search?*', route => route.fulfill({ json: { total: 0, rows: [] } }));
  await page.goto('/?lang=en&d=pvrm&issue=2026-03-28&q=ZZZZZZZZ');
  const issue = page.locator('#issuePanel');
  const metric = label => issue.locator('.fact').filter({ hasText: label }).locator('.v');
  await expect(issue).toBeVisible();
  await expect(metric('Visible now')).toHaveText('0');
  await expect(metric('Current page')).toHaveText('1 / 1');
  await expect(metric('Rows in issue')).toHaveText('227');
  await expect(page.locator('#issueTotal strong')).toHaveText(/^HK\$/);
  const proceeds = await page.locator('#issueTotal strong').textContent();
  await expect(metric('Issue total')).toHaveText(proceeds);
  const pendingLabel = await page.locator('#q').evaluate(input => {
    input.value = 'OTHER';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const visible = [...document.querySelectorAll('#issuePanel .fact')]
      .find(fact => fact.querySelector('.k').textContent === 'Visible now');
    return visible.querySelector('.v').textContent;
  });
  expect(pendingLabel).toBe('-');
});

test('the fallback application window remains open in the final Hong Kong minute', async ({page}) => {
  await page.clock.install({ time: new Date('2026-05-31T23:59:30+08:00') });
  await page.route('**/data/events.json', route => route.fulfill({ status: 503, json: { error: 'unavailable' } }));
  await page.goto('/?lang=en');
  await page.locator('.ux-secondary > summary').click();
  const agenda = page.locator('.auction-agenda');
  await expect(agenda.locator('.agenda-status')).toHaveText('Typical application window');
  await expect(agenda.locator('.agenda-date')).toContainText('May');
});

test('a failed issue can be retried in place', async ({page}) => {
  let issueRequests = 0;
  await page.route(url => url.pathname === '/api/issue'
    && url.searchParams.get('auction_date') === '2026-03-28', async route => {
    if (++issueRequests === 1) {
      await route.fulfill({ status: 503, json: { error: 'results_index_unavailable' } });
    } else {
      await route.continue();
    }
  });
  await page.goto('/?lang=en&d=pvrm&issue=2026-03-28');
  const rows = page.locator('#rows');
  await expect(rows.getByRole('alert')).toContainText('Search is temporarily unavailable');
  await expect(rows.locator('tr[data-plate]')).toHaveCount(0);
  await rows.getByRole('button', { name: 'Retry search' }).click();
  await expect.poll(() => rows.locator('tr[data-plate]').count()).toBeGreaterThan(0);
  await expect(rows.getByRole('alert')).toHaveCount(0);
  expect(issueRequests).toBe(2);
});

test('a fresh sale signal is visible above the search heading and auction table',async({page},info)=>{
  const now=new Date();
  await page.clock.install({time:now});
  const expiry=new Date(now.getTime()+60_000).toISOString();
  await page.setViewportSize({width:375,height:900});
  await page.route('**/api/market_signal?*',async route=>{
    const plates=new URL(route.request().url()).searchParams.get('plates')?.split(',')||[];
    await route.fulfill({json:{signals:plates.includes('AA88')?[{plate:'AA88',availability_detected:true,source:'28car',offer_count:1,asking_prices_hkd:[888000],has_contact_price:false,observed_at:now.toISOString(),fresh_until:expiry,source_url:'https://m.28car.com/num_dsp.php?h_vid=50000001&h_f_do=1',inquiry_enabled:false}]:[]}});
  });
  await page.goto('/?lang=en&q=AA88');
  const signal=page.locator('#marketSignal');
  await expect(signal).toBeVisible();
  await expect(signal).toContainText('Current asking price');
  const position=await page.evaluate(()=>{const signal=document.querySelector('#marketSignal'),heading=document.querySelector('.results-meta-wrap'),table=document.querySelector('#resultsTableWrap');return {first:signal.parentElement.firstElementChild===signal,headingAfter:!!(signal.compareDocumentPosition(heading)&Node.DOCUMENT_POSITION_FOLLOWING),tableAfter:!!(signal.compareDocumentPosition(table)&Node.DOCUMENT_POSITION_FOLLOWING),bottom:signal.getBoundingClientRect().bottom,headingTop:heading.getBoundingClientRect().top};});
  expect(position.first&&position.headingAfter&&position.tableAfter).toBe(true);
  expect(position.bottom).toBeLessThanOrEqual(position.headingTop);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath('sale-signal-first.png')});
  const hiddenOnEdit = await page.locator('#q').evaluate(input => {
    input.value = 'OTHER';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return document.querySelector('#marketSignal').hidden;
  });
  expect(hiddenOnEdit).toBe(true);
  await page.locator('#q').fill('AA88');
  await expect(signal).toBeVisible();
  await page.clock.fastForward(61_000);
  await expect(signal).toBeHidden();
  await expect(page.locator('#rows tr[data-plate]')).not.toHaveCount(0);
});

test('bundled file search honors match mode, issue, and empty pagination', async ({page}) => {
  const file = new URL('../index.html', import.meta.url);
  file.search = 'lang=en&q=88';
  await page.goto(file.href);
  const results = page.locator('#rows tr[data-plate]');
  await expect.poll(() => results.count()).toBeGreaterThan(1);

  await page.locator('#matchMode').selectOption('exact');
  await expect(results).toHaveCount(1);
  await expect(results).toHaveAttribute('data-plate', '88');
  await capturePosterQr(page);
  await results.locator('.row-share-btn').click();
  await expect(page.locator('#sharePreview')).toHaveAttribute('src', /^data:image\/png/);
  await expect.poll(() => page.evaluate(() => window.capturedPosterQr)).toBe('https://plate.hk/?lang=en&q=88');

  file.search = 'lang=en&q=%EF%BC%98%EF%BC%98&mode=exact&issue=tvrm_physical%3A%3A2025-02-16';
  await page.goto(file.href);
  await expect(page.locator('#matchMode')).toHaveValue('exact');
  await expect(results).toHaveCount(1);
  await expect(results).toHaveAttribute('data-plate', '88');

  file.search = 'lang=en&q=88&mode=exact&issue=pvrm%3A%3A2026-03-28';
  await page.goto(file.href);
  await expect(page.locator('#issue')).toHaveValue('pvrm::2026-03-28');
  await expect(results).toHaveCount(0);
  await expect(page.locator('#bottomNext')).toBeDisabled();

  const options = await page.locator('#dataset option').evaluateAll((nodes) => nodes.map((node) => node.value));
  const cards = await page.locator('[data-dataset-switch]').evaluateAll((nodes) => nodes.map((node) => node.dataset.datasetSwitch));
  expect(cards).toEqual(options);
  expect(new Set(options).size).toBe(5);
  await expect(page.evaluate('typeof currentLang')).resolves.toBe('undefined');
  await expect(page.evaluate('typeof applyFilters')).resolves.toBe('undefined');
  await page.locator('#q').fill('Ｉ　Ｏ８８');
  await expect(page.locator('#q')).toHaveValue('1 088');

  file.search = 'lang=en&d=tvrm_physical&issue=2026-01-08&q=ZZ9888&mode=exact';
  await page.goto(file.href);
  await expect(page.locator('#dataset')).toHaveValue('tvrm_eauction');
  await expect(page.locator('#issue')).toHaveValue('2026-01-08');
  await expect(results).toHaveCount(1);
  await expect(results).toContainText('120,000');

  file.search = 'lang=en&q=AAAAAAAAAAAAAAAA';
  await page.goto(file.href);
  await expect(results).toHaveCount(0);
  await expect(page.locator('#bottomNext')).toBeDisabled();
});

test('the homepage registers the public auction tools and searches through WebMCP', async ({page, request}) => {
  await page.addInitScript(() => {
    const tools = [];
    Object.defineProperty(navigator, "modelContext", {
      value: { registerTool: (tool) => tools.push(tool) },
    });
    globalThis.registeredAuctionTools = tools;
  });

  const cardResponse = await request.get('/.well-known/mcp/server-card.json');
  await expect(cardResponse).toBeOK();
  const card = await cardResponse.json();
  await page.goto('/?lang=en');

  const result = await page.evaluate(async () => {
    const tools = globalThis.registeredAuctionTools;
    const search = tools.find((tool) => tool.name === "platehk_search");
    return {
      definitions: tools.map(({ execute, ...definition }) => definition),
      rows: (await search.execute({ q: "AA88" })).rows,
    };
  });

  expect(result.definitions).toEqual(card.capabilities.tools);
  expect(result.rows.some((row) => row.single_line === "AA 88" || row.single_line === "AA88")).toBe(true);
});

test('installed precache matches the rendered shell and serves a deferred asset on network failure',async({page,baseURL})=>{
  // Use a broken upstream connection so even engines whose offline emulation
  // stops before the service worker exercise its network-failure fallback.
  const upstreamBase=new URL(baseURL);
  const deniedPaths=new Set();
  const deniedRequests=new Set();
  const htmlPaths=new Set();
  const proxy=createServer((request,response)=>{
    const target=new URL(request.url,upstreamBase);
    if(target.origin!==upstreamBase.origin){
      response.writeHead(404).end();
      return;
    }
    if(deniedPaths.has(target.pathname)){
      deniedRequests.add(target.pathname);
      request.socket.destroy();
      return;
    }
    if(htmlPaths.has(target.pathname)){
      response.writeHead(200, {'content-type': 'text/html'}).end('<p>Temporary HTML</p>');
      return;
    }
    const connect=target.protocol==='https:'?httpsRequest:httpRequest;
    const upstream=connect(target,{method:request.method,headers:{...request.headers,host:target.host}},remote=>{
      response.writeHead(remote.statusCode,remote.headers);
      remote.pipe(response);
    });
    upstream.on('error',()=>response.destroy());
    request.pipe(upstream);
  });
  proxy.listen(0,'127.0.0.1');
  await once(proxy,'listening');
  try {
    await page.goto(`http://127.0.0.1:${proxy.address().port}/`);
    await page.evaluate(async()=>{
      await caches.open('pvrm-static-previous-fixture');
      const independent = await caches.open('independent-component');
      await independent.put('/independent-fixture', new Response('independent fixture'));
      await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
    });
    await expect.poll(()=>page.evaluate(()=>Boolean(navigator.serviceWorker.controller))).toBe(true);
    const cacheKeys=await page.evaluate(()=>caches.keys());
    expect(cacheKeys).toContain('independent-component');
    expect(cacheKeys).not.toContain('pvrm-static-previous-fixture');

    const runtimePath = '/data/auctions.json';
    const runtimeRequest = runtimePath + '?fixture=runtime-fill';
    const live = await page.evaluate(async url => (await fetch(url, {cache: 'no-store'})).text(), runtimeRequest);
    expect(JSON.parse(live)).toBeTruthy();
    await expect.poll(() => page.evaluate(async url => {
      const name = (await caches.keys()).find(key => key.startsWith('pvrm-static-'));
      return Boolean(await (await caches.open(name)).match(url));
    }, runtimeRequest)).toBe(true);
    htmlPaths.add(runtimePath);
    const temporary = await page.evaluate(async url => (await fetch(url, {cache: 'no-store'})).text(), runtimeRequest);
    expect(temporary).toBe('<p>Temporary HTML</p>');
    htmlPaths.delete(runtimePath);
    deniedPaths.add(runtimePath);
    const replay = await page.evaluate(async url => (await fetch(url, {cache: 'no-store'})).text(), runtimeRequest);
    expect(replay).toBe(live);
    expect(deniedRequests.has(runtimePath)).toBe(true);
    deniedPaths.delete(runtimePath);

    deniedPaths.add('/independent-fixture');
    const unrelatedCacheWasUsed=await page.evaluate(async()=>{
      try {
        await fetch('/independent-fixture',{cache:'no-store'});
        return true;
      } catch {
        return false;
      }
    });
    expect(unrelatedCacheWasUsed).toBe(false);
    expect(deniedRequests.has('/independent-fixture')).toBe(true);

    const searchPath = '/api/search';
    const searchRequest = searchPath + '?dataset=all&q=CACHE99&sort=amount_desc&page=1&page_size=200';
    await page.evaluate(async url => {
      const name = (await caches.keys()).find(key => key.startsWith('pvrm-static-'));
      await (await caches.open(name)).put(url, new Response(JSON.stringify({
        total: 1, rows: [{ single_line: 'CACHE99', dataset_key: 'pvrm', amount_hkd: 1000 }],
      }), { headers: { 'content-type': 'application/json' } }));
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    }, searchRequest);
    deniedPaths.add(searchPath);
    const cachedRow = page.locator('#rows tr[data-plate="CACHE99"]');
    await expect(cachedRow).toHaveCount(0);
    await page.locator('#q').fill('CACHE99');
    await expect.poll(() => deniedRequests.has(searchPath)).toBe(true);
    await expect(cachedRow).toHaveCount(1);
    await page.evaluate(() => { delete navigator.onLine; });

    const marketPath='/api/market_signal';
    const marketRequest=marketPath+'?plate=AB88';
    await page.evaluate(async url=>{
      const name=(await caches.keys()).find(key=>key.startsWith('pvrm-static-'));
      const cache=await caches.open(name);
      await cache.put(url,new Response(JSON.stringify({availability_detected:true}),{
        headers:{'content-type':'application/json','cache-control':'no-store'},
      }));
    },marketRequest);
    deniedPaths.add(marketPath);
    const marketWasReplayed=await page.evaluate(async url=>{
      try {
        await fetch(url,{cache:'no-store'});
        return true;
      } catch {
        return false;
      }
    },marketRequest);
    expect(marketWasReplayed).toBe(false);
    expect(deniedRequests.has(marketPath)).toBe(true);

    const feedPath = '/api/listing-feed';
    deniedPaths.add(feedPath);
    const replayed = await page.evaluate(async path => {
      const cache = (await caches.keys()).find(key=>key.startsWith('pvrm-static-'));
      const url = path + '?plate=AA88';
      await (await caches.open(cache)).put(url,new Response('<feed/>'));
      return fetch(url).then(()=>true,()=>false);
    },feedPath);
    expect(replayed).toBe(false);
    expect(deniedRequests.has(feedPath)).toBe(true);

    const dependencies=await page.evaluate(()=>Array.from(
      document.querySelectorAll('script[src],link[rel="stylesheet"]'),
      element=>element.src||element.href
    ).filter(url=>url.startsWith(location.origin + '/assets/')));
    const report=await page.evaluate(async urls=>{
      const cache=(await caches.keys()).find(name=>name.startsWith('pvrm-static-'));
      const entries=(await (await caches.open(cache)).keys()).map(request=>request.url);
      return {
        missing:urls.filter(url=>!entries.includes(url)),
        module:entries.find(url=>new URL(url).pathname==='/assets/decision-core.mjs'),
      };
    },dependencies);
    expect(report.missing).toEqual([]);
    expect(report.module).toBeTruthy();

    const growth=dependencies.find(url=>new URL(url).pathname==='/assets/growth.js');
    expect(growth).toBeTruthy();
    const growthPath=new URL(growth).pathname;
    deniedPaths.add(growthPath);
    expect(await page.evaluate(async url=>(await fetch(url,{cache:'no-store'})).ok,growth)).toBe(true);
    expect(deniedRequests.has(growthPath)).toBe(true);

    // Saved searches already import search-key.mjs on the homepage. Use a
    // fresh document so a warm module registry cannot mask an offline miss.
    htmlPaths.add('/offline-module-probe.html');
    await page.goto(new URL('/offline-module-probe.html',page.url()).href);
    await expect.poll(()=>page.evaluate(()=>Boolean(navigator.serviceWorker.controller))).toBe(true);
    const legacyModulePaths=[
      '/assets/decision-core.mjs',
      '/assets/auction-calendar.mjs',
      '/assets/auction-comparisons.mjs',
      '/assets/auction-filters.mjs',
      '/assets/search-key.mjs',
    ];
    for(const path of legacyModulePaths)deniedPaths.add(path);
    const legacyExports=await page.evaluate(async url=>{
      const legacy=await import(url);
      return {
        normalized:legacy.normalize('ＡＡ ８８'),
        maxAmount:legacy.parseFilters(new URLSearchParams('max_amount=50')).max_amount,
        calendar:typeof legacy.calendarEvent,
        comparable:typeof legacy.comparableRows,
      };
    },report.module);
    expect(legacyExports).toEqual({normalized:'AA88',maxAmount:50,calendar:'function',comparable:'function'});
    for(const path of legacyModulePaths)expect(deniedRequests.has(path)).toBe(true);

    const eventPath = '/data/events.json';
    const eventFeed = await page.evaluate(async path => {
      const response = await fetch(path);
      const payload = await response.json();
      const name = (await caches.keys()).find(key => key.startsWith('pvrm-static-'));
      await (await caches.open(name)).put(path, new Response(JSON.stringify(payload), {
        headers: { 'content-type': 'application/json' },
      }));
      return payload;
    }, eventPath);
    const round = eventFeed.events.find(event => event.type === 'tvrm_eauction');
    deniedPaths.add(eventPath);
    const cachedFeed = await page.evaluate(async path => (await fetch(path, { cache: 'no-store' })).json(), eventPath);
    expect(cachedFeed.events.some(event => event.id === round.id)).toBe(true);
    expect(deniedRequests.has(eventPath)).toBe(true);

    await page.clock.setFixedTime(Date.parse(round.start_at) - 2 * 86400000);
    await page.goto(`http://127.0.0.1:${proxy.address().port}/auctions.html?lang=en`);
    let downloads = 0;
    page.on('download', () => { downloads += 1; });
    deniedRequests.delete(eventPath);
    await page.locator(`[data-calendar="${round.id}"]`).click();
    await expect(page.locator('#calendarStatus')).toContainText('failed to load');
    expect(downloads).toBe(0);
    expect(deniedRequests.has(eventPath)).toBe(true);
  } finally {
    proxy.closeAllConnections();
    await new Promise(resolve=>proxy.close(resolve));
  }
});
