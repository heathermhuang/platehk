import {test, expect} from './fixtures.mjs';

test('search, exact history, discovery, shortlist and camera retain special-fee outcomes', async ({page, request}) => {
  const response = await request.get('/api/search?dataset=all&q=1ZURU1&mode=exact');
  expect(response.ok()).toBe(true);
  const result = await response.json();
  expect(result.rows.find(row => row.auction_date === '2026-09-12')).toMatchObject({amount_hkd:5000,result_status:'assigned_special_fee'});
  const fee = 'Special-fee allocation (no bidder)';
  await page.addInitScript(() => {
    window.posterLabels=[];
    const fillText=CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText=function(text,...args){window.posterLabels.push(String(text));return fillText.call(this,text,...args);};
  });
  await page.goto('/?q=1ZURU1&mode=exact&lang=en');
  await expect(page.locator('#rows tr[data-plate]').first()).toContainText(fee);
  await page.locator('#rows .row-share-btn').first().click();
  await expect(page.locator('#sharePreview')).toHaveAttribute('src',/^data:image\/png/);
  expect(await page.evaluate(()=>window.posterLabels)).toContain(fee);
  await page.locator('#shareClose').click();
  await page.goto('/plate.html?q=1ZURU1&lang=en');
  await expect(page.locator('#plateHistory')).toContainText(fee);
  await page.locator('#plateHistory [data-save-plate]').first().click();
  await expect(page.locator('#decisionNotice')).toContainText('Shortlist updated in this browser only.');
  await page.goto('/shortlist.html?lang=en');
  await page.getByRole('checkbox',{name:'Compare 1ZURU1',exact:true}).check();
  await page.getByRole('button',{name:/Compare selected/}).click();
  await expect(page.locator('#shortlistComparison')).toContainText(fee);
  await page.goto('/discover.html?q=1ZURU1&lang=en');
  await expect(page.locator('#decisionResults')).toContainText(fee);
  await page.goto('/camera.html?lang=en');
  await page.locator('#manualInput').fill('1ZURU1');
  await page.locator('#manualSearchBtn').click();
  await expect(page.locator('#results')).toContainText(fee);
});

test('an unsold mark has no sale amount and remains searchable outside the curated archive', async ({page, request}) => {
  const response=await request.get('/api/search?dataset=all&q=9549&mode=exact');
  const result=await response.json();
  expect(result.rows.find(row=>row.auction_date==='2026-09-12')).toMatchObject({amount_hkd:null,result_status:'unsold'});
  await page.goto('/plate.html?q=9549&lang=en');
  // English history can use the ISO date when a localized label is unavailable.
  const unsold=page.locator('#plateHistory article').filter({hasText:'Unsold (U/S)'});
  await expect(unsold.first()).toContainText('—');
  await expect(unsold.first()).not.toContainText('HK$0');
});

test('confirmed comparisons exclude allocations and unknowns, with old evidence warnings before statistics', async ({page, request}) => {
  const response=await request.get('/api/comparables?q=AA88');
  expect(response.ok()).toBe(true);
  const result=await response.json();
  expect(result.rows.length).toBeGreaterThan(0);
  expect(result.rows.every(row=>row.result_status==='sold')).toBe(true);
  await page.goto('/plate.html?q=AA88&lang=en');
  await expect(page.locator('.comparison-age-warning')).toContainText('Only older historical samples');
  const warning=await page.locator('.comparison-age-warning').boundingBox();
  if(result.statistics){
    const stats=await page.locator('.comparison-stats').boundingBox();
    expect(warning.y).toBeLessThan(stats.y);
  }else{
    await expect(page.locator('.comparison-stats')).toHaveCount(0);
    await expect(page.locator('#plateComparables')).toContainText('Fewer than five qualifying plates');
  }
});

test('Chinese labels, coverage scope and narrow-screen records remain readable', async ({page}) => {
  await page.setViewportSize({width:320,height:812});
  await page.goto('/?q=1ZURU1&mode=exact&lang=zh');
  await expect(page.locator('#rows tr[data-plate]').first()).toContainText('特別費用分配（無人競投）');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.goto('/audit.html?lang=en');
  await expect(page.locator('#outcomeCoverage')).toContainText('not a live source-check status');
  await expect(page.locator('#outcomeCoverage tbody tr')).toHaveCount(4);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('January E-Auction issue and search retain legacy links and the archived handout', async ({request, page}) => {
  const day = '2026-01-08';
  const archive = `https://plate.hk/auction-sources/eauction/${day}.pdf`;
  for (const [dataset, id] of [
    ['tvrm_physical', day], ['tvrm_eauction', day],
    ['all', `tvrm_physical::${day}`], ['all', `tvrm_eauction::${day}`],
  ]) {
    const issue = await request.get('/api/issue', {params: {dataset, auction_date: id}});
    expect(issue.ok()).toBe(true);
    const {rows, issue: metadata} = await issue.json();
    expect(metadata.archived_pdf_url).toBe(archive);
    expect(metadata.total_sale_proceeds_hkd).toBe(1550000);
    expect(rows).toHaveLength(220);
    expect(new Set(rows.map(row => row.single_line)).size).toBe(220);
    expect(rows.filter(row => row.result_status === 'assigned_special_fee')).toHaveLength(5);
    expect(rows.filter(row => row.result_status === 'sold')).toHaveLength(215);
    expect(rows.every(row => row.dataset_key === 'tvrm_eauction' && row.pdf_url === archive)).toBe(true);
    const search = await request.get('/api/search', {params: {dataset, issue: id, q: 'MY5399', mode: 'exact'}});
    expect((await search.json()).rows).toMatchObject([{dataset_key:'tvrm_eauction', result_status:'assigned_special_fee'}]);
  }
  const pdf = await request.get(new URL(archive).pathname);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');
  await page.goto('/?q=MY5399&mode=exact&lang=zh');
  await expect(page.locator(`#rows a[href="${archive}"]`).first()).toBeVisible();
});

test('December physical results include unsold marks on both pages without a zero sale', async ({page, request}) => {
  const params = {dataset:'tvrm_physical', issue:'2026-12-05'};
  const search = async extra => (await request.get('/api/search', {params:{...params, ...extra}})).json();
  const match = await search({q:'WM38', mode:'exact'});
  expect(match.rows).toMatchObject([{amount_hkd:null, result_status:'unsold'}]);
  const {rows} = await (await request.get('/api/issue?dataset=tvrm_physical&auction_date=2026-12-05')).json();
  await page.goto('/?d=tvrm_physical&lang=en');
  await expect(page.locator('#dataset')).toHaveValue('tvrm_physical');
  if (!await page.locator('.record-filters').evaluate(el => el.open)) {
    await page.locator('.record-filters summary').click();
  }
  await page.locator('#issue').selectOption('2026-12-05');
  const visibleRows = page.locator('#rows tr[data-plate]');
  await expect(visibleRows).toHaveCount(200);
  await page.locator('#bottomNext').click();
  await expect(visibleRows).toHaveCount(20);
  await expect(visibleRows.first()).toContainText('Unsold (U/S)');
  expect(rows).toHaveLength(220);
  expect(new Set(rows.map(row => row.single_line)).size).toBe(220);
  expect(rows.filter(row => row.result_status === 'unsold' && row.amount_hkd === null)).toHaveLength(139);
  expect(rows.filter(row => row.result_status === 'sold').reduce((sum,row) => sum + row.amount_hkd,0)).toBe(1880000);
  await page.goto('/?d=tvrm_physical&q=WM38&mode=exact&lang=en');
  const row = page.locator('#rows tr[data-plate="WM38"]').first();
  await expect(row).toContainText('Unsold (U/S)');
  await expect(row).not.toContainText('HK$0');
  for (const icon of ['favicon.ico','apple-touch-icon.png','apple-touch-icon-precomposed.png']) {
    const response = await request.get('/' + icon);
    expect(response.headers()['content-type']).toMatch(/^image\//);
  }
});
