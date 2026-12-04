import {test, expect} from './fixtures.mjs';
import axe from 'axe-core';

const pages = ['/', '/prices.html', '/discover.html', '/plate.html?q=AA88',
  '/shortlist.html', '/auctions.html', '/availability.html', '/about.html',
  '/api.html', '/mcp.html', '/audit.html', '/changelog.html', '/privacy.html',
  '/terms.html', '/camera.html', '/plates/index.html', '/plates/directory/index.html',
  '/plates/88.html', '/auction-results/index.html', '/auction-results/tvrm_physical-2026-09-12.html'];
const route = (path, lang) => {
  if (path.startsWith('/auction-results/')) return lang === 'en' ? path.replace('/auction-results/', '/auction-results/en/') : path;
  return path + (path.includes('?') ? '&' : '?') + 'lang=' + lang;
};

for (const width of [320, 768, 1440]) {
  test(`shared navigation, controls and content reflow at ${width}px`, async ({page}) => {
    test.setTimeout(180_000);
    await page.setViewportSize({width, height: 900});
    for (const lang of ['zh', 'en']) for (const path of pages) {
      await page.goto(route(path, lang));
      const nav = page.locator('.info-site-header .info-nav, .topbar .ux-task-nav');
      await expect(nav).toBeVisible();
      await expect(nav.locator(':scope > a')).toHaveText(lang === 'en'
        ? ['Records', 'Verified results', 'Auctions', 'Shortlist']
        : ['拍賣紀錄', '已核對結果', '日程', '收藏']);
      await expect(page.locator('.info-site-footer')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} ${lang}`).toBe(true);
      const heights = await page.locator('.lang-toggle button, .info-lang-option, button[data-save-plate], .ux-directory-more').evaluateAll(elements => elements.filter(el => el.getClientRects().length).map(el => el.getBoundingClientRect().height));
      for (const height of heights) expect(height, `${path} ${lang}`).toBeGreaterThanOrEqual(44);
      const more = nav.locator('.site-more > summary');
      await more.click();
      const destination = nav.getByRole('link', {name: lang === 'en' ? 'Historical prices' : '查歷史成交價', exact: true});
      await expect(destination).toBeVisible();
      expect(await destination.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }), `${path}: menu is not clipped at ${width}px`).toBe(true);
      await page.keyboard.press('Escape');
      await expect(nav.locator('.site-more')).not.toHaveAttribute('open');
      await expect(more).toBeFocused();
    }
  });
}

test('page families have no serious automated accessibility violations', async ({page}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({width:375,height:812});
  for (const path of pages) {
    await page.goto(route(path, 'en'));
    await page.addScriptTag({content: axe.source});
    const issues = await page.evaluate(async () => (await window.axe.run(document, {
      runOnly: {type:'tag', values:['wcag2a', 'wcag2aa', 'wcag22aa']},
    })).violations.filter(issue => ['critical','serious'].includes(issue.impact))
      .map(issue => ({id:issue.id, targets:issue.nodes.map(node=>node.target)})));
    expect(issues, path).toEqual([]);
  }
});

test('archive language links retain the result bookmark with matching touch targets', async ({page}) => {
  await page.goto('/auction-results/tvrm_physical-2026-09-12.html#mark-1314');
  await page.getByRole('link',{name:'English',exact:true}).click();
  await expect(page).toHaveURL(/\/auction-results\/en\/tvrm_physical-2026-09-12\.html#mark-1314$/);
  await expect(page.locator('#mark-1314')).toBeVisible();
  await page.getByRole('link',{name:'繁體中文',exact:true}).click();
  await expect(page).toHaveURL(/\/auction-results\/tvrm_physical-2026-09-12\.html#mark-1314$/);
});

test('topbar navigation keeps its links and current page when language changes in place', async ({page}) => {
  for (const [path, englishLabel, currentHref] of [
    ['/', 'Primary navigation', '/?lang=en'],
    ['/camera.html', 'Primary tools', '/camera.html?lang=en'],
  ]) {
    await page.goto(`${path}?lang=zh`);
    const nav = page.locator('.topbar .ux-task-nav');
    const current = nav.locator('[aria-current="page"]');
    const initialLink = await current.elementHandle();
    const more = nav.locator('.site-more');
    await more.locator('summary').click();
    await expect(more).toHaveAttribute('open');
    await page.locator('#langEn').click();
    await expect(nav).toHaveAccessibleName(englishLabel);
    await expect(current).toHaveAttribute('href', currentHref);
    await expect(nav.getByRole('link', {name: 'Verified results'})).toHaveAttribute('href', '/auction-results/en/index.html');
    expect(await current.evaluate((link, previous) => link === previous, initialLink)).toBe(true);
    await expect(more).not.toHaveAttribute('open');
  }
});


test('changelog shows translated releases, sources and archived entries', async ({page}) => {
  for (const [lang, latestTitle, releasesLabel] of [
    ['en', 'Restored auction handouts and corrected historical results', 'GitHub Releases'],
    ['zh', '恢復拍賣結果 PDF 並修正歷史紀錄', 'GitHub 發佈記錄'],
  ]) {
    await page.goto(`/changelog.html?lang=${lang}#photo-plate-scan`);
    const latest = page.locator('#auction-pdf-archive');
    await expect(latest.getByRole('heading')).toContainText(latestTitle);
    await expect(latest.getByRole('link', {name: '#93', exact: true})).toHaveAttribute('href', 'https://github.com/heathermhuang/platehk/pull/93');
    await expect(page.getByRole('link', {name: releasesLabel, exact: true})).toHaveAttribute('href', 'https://github.com/heathermhuang/platehk/releases');
    const archive = page.locator('.changelog-archive');
    await expect(archive).toHaveAttribute('open', '');
    await expect(archive.locator('#photo-plate-scan')).toBeVisible();
    await expect(archive.getByRole('heading', {name: /^2026-09-29/})).toBeVisible();
    await expect(page.locator('#changelogStatus > div')).toHaveCount(3);
  }
});
