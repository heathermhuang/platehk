import {test, expect} from './fixtures.mjs';
import axe from 'axe-core';

test('long bilingual titles and camera controls remain usable on narrow and short screens', async ({page}, info) => {
  test.setTimeout(120_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  for (const [width,height] of [[320,568],[390,640],[768,1024]]) {
    await page.setViewportSize({width,height});
    for (const lang of ['zh','en']) for (const path of ['/','/prices.html','/availability.html','/plates/directory/index.html','/camera.html']) {
      await page.goto(`${path}?lang=${lang}`);
      const heading = page.locator('h1:visible');
      await expect(heading).toHaveCount(1);
      const box = await heading.boundingBox();
      expect(box.x + box.width, `${path} ${lang}`).toBeLessThanOrEqual(width + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} ${lang}`).toBe(true);
      if (path === '/camera.html') {
        const header = await page.locator('.topbar').boundingBox();
        expect(header.x).toBeGreaterThanOrEqual(15);
        expect(header.x + header.width).toBeLessThanOrEqual(width - 15);
        await page.locator('#manualInput').fill('AA88');
        await page.locator('#manualSearchBtn').scrollIntoViewIfNeeded();
        await expect(page.locator('#manualSearchBtn')).toBeInViewport();
        await expect(page.locator('#manualSearchBtn')).toBeEnabled();
      }
    }
  }
  await page.screenshot({path:info.outputPath('camera-compatible.png')});
  expect(errors).toEqual([]);
});

test('overflowing API examples can be reached and scrolled using the keyboard', async ({page}) => {
  await page.setViewportSize({width:320,height:812});
  await page.goto('/api.html?lang=en');
  const example = page.locator('.ux-setup pre').first();
  await page.getByRole('button',{name:'Copy request',exact:true}).focus();
  await page.keyboard.press('Tab');
  await expect(example).toBeFocused();
  expect(await example.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => example.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
});

test('discovery repairs an old bookmark using the submitted filters', async ({page}) => {
  const requests = [];
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/search?*', async route => {
    const params = new URL(route.request().url()).searchParams;
    const number = params.get('page');
    requests.push([number, params.get('q'), params.get('max_amount')]);
    if (number === '9') await held;
    await route.fulfill({json: {total: 25, rows: number === '2' ? [{single_line: 'AA88'}] : []}});
  });
  await page.goto('/discover.html?lang=en&q=88&max_amount=20000&page=9');
  const fragment = page.locator('#decisionQuery');
  try {
    await expect.poll(() => requests.length).toBe(1);
    await fragment.fill('99');
  } finally {
    release();
  }
  const results = page.locator('#decisionResults');
  await expect(results.getByRole('heading', {level: 2})).toHaveText('25 historical records · page 2');
  await expect(results.getByRole('link', {name: 'AA88'})).toBeVisible();
  await expect(fragment).toHaveValue('99');
  expect(new URL(page.url()).searchParams.get('page')).toBe('2');
  expect(requests).toEqual([['9', '88', '20000'], ['2', '88', '20000']]);
  await expect(page.locator('#decisionPrev')).toBeVisible();
  await expect(page.locator('#decisionNext')).toBeHidden();
});

test('discovery stops correcting when its results shrink again and allows a retry', async ({page}) => {
  const requests = [];
  await page.route('**/api/search?*', route => {
    const number = new URL(route.request().url()).searchParams.get('page');
    requests.push(number);
    return route.fulfill({json: {
      total: number === '9' ? 25 : 1,
      rows: number === '1' ? [{single_line: 'AA88'}] : [],
    }});
  });
  await page.goto('/discover.html?lang=en&q=88&page=9');
  const results = page.locator('#decisionResults');
  const retry = results.getByRole('button', {name: 'Retry'});
  await expect(retry).toBeVisible();
  await expect(results).not.toContainText('No historical records match');
  expect(requests).toEqual(['9', '2']);
  await retry.click();
  await expect(results.getByRole('heading', {level: 2})).toHaveText('1 historical record · page 1');
  await expect(results.getByRole('link', {name: 'AA88'})).toBeVisible();
  expect(requests).toEqual(['9', '2', '2', '1']);
  expect(new URL(page.url()).searchParams.get('page')).toBe('1');
});

test('exact history recovers when the displayed next page has disappeared', async ({page}) => {
  const requests = [];
  await page.route('**/api/search?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const number = params.get('page');
    requests.push([number, params.get('mode'), params.get('q')]);
    return route.fulfill({json: {
      total: requests.length === 1 ? 25 : 1,
      rows: number === '1' ? [{single_line: 'AA88'}] : [],
    }});
  });
  await page.route('**/api/comparables?*', route => route.fulfill({json: {rows: []}}));
  await page.goto('/plate.html?lang=en&q=AA88');
  const history = page.locator('#plateHistory');
  const next = history.getByRole('button', {name: 'Next'});
  await next.click();
  await expect(history.getByRole('heading', {level: 2})).toHaveText('AA88 · 1 historical record');
  await expect(history.getByRole('link', {name: 'AA88'})).toBeVisible();
  await expect(next).toHaveCount(0);
  expect(requests).toEqual([['1', 'exact', 'AA88'], ['2', 'exact', 'AA88'], ['1', 'exact', 'AA88']]);
});

test('a shortlist edit preserves another tab’s change before the storage event is handled', async ({page, context}) => {
  const key = 'platehk.shortlist.v1';
  await page.addInitScript(key => {
    addEventListener('storage', event => {
      if (event.key === key) event.stopImmediatePropagation();
    }, true);
  }, key);
  const other = await context.newPage();
  try {
    await other.goto('/prices.html?lang=en');
    await other.evaluate(key => localStorage.setItem(key, JSON.stringify(['AA88'])), key);
    await page.goto('/shortlist.html?lang=en');
    const remove = page.locator('button[data-save-plate="AA88"]');
    await expect(remove).toHaveText('Remove saved');
    await other.evaluate(key => localStorage.setItem(key, JSON.stringify(['AA88', 'DB'])), key);
    await expect(page.locator('button[data-save-plate="DB"]')).toHaveCount(0);
    await remove.click();
    await expect(page.getByRole('checkbox', {name: 'Compare DB', exact: true})).toBeVisible();
    await expect(page.getByRole('checkbox', {name: 'Compare AA88', exact: true})).toHaveCount(0);
    expect(await other.evaluate(key => JSON.parse(localStorage.getItem(key)), key)).toEqual(['DB']);
    await page.getByRole('button', {name: 'Undo removal'}).click();
    await expect(page.getByRole('checkbox', {name: 'Compare AA88', exact: true})).toBeVisible();
    expect(await other.evaluate(key => JSON.parse(localStorage.getItem(key)), key)).toEqual(['DB', 'AA88']);
  } finally {
    await other.close();
  }
});

test('shortlist comparisons preserve readable row headers and source links', async ({page}) => {
  await page.setViewportSize({width:375,height:812});
  for (const plate of ['AA88','DB']) {
    await page.goto(`/plate.html?q=${plate}&lang=en`);
    await page.locator('#plateHistory button[data-save-plate]').first().click();
    await expect(page.locator('#decisionNotice')).toContainText('Shortlist updated in this browser only.');
  }
  await page.goto('/shortlist.html?lang=en');
  for (const plate of ['AA88','DB']) await page.getByRole('checkbox',{name:`Compare ${plate}`,exact:true}).check();
  await page.getByRole('button',{name:/Compare selected/}).click();
  await expect(page.locator('#shortlistComparison tbody tr')).toHaveCount(2);
  await expect(page.locator('#shortlistComparison tbody tr').first().getByRole('link',{name:'Check source',exact:true})).toBeVisible();
  expect(await page.evaluate(() => innerWidth)).toBe(375);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.addScriptTag({content:axe.source});
  const contrast = await page.evaluate(async () => (await window.axe.run(document, {runOnly:['color-contrast']})).violations.map(issue=>({id:issue.id,targets:issue.nodes.map(node=>node.target)})));
  expect(contrast).toEqual([]);
  const source = page.locator('#shortlistComparison tbody tr').last().getByRole('link',{name:'Check source',exact:true});
  await source.focus();
  await expect(source).toBeInViewport();
  // Mobile cards keep every field visible without horizontal scrolling.
  const box=await source.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(375);
  await expect(page.locator('#shortlistComparison tbody tr').first()).toHaveCSS('display','block');
});
