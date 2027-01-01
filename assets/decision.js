import { trustedAuctionSource } from './auction-source.mjs';
import './auction-outcomes.js';
import { normalize, validQuery } from './search-key.mjs';
import { parseFilters, filterKeys, comparisonPlateKey as plateOf } from './auction-filters.mjs';
import { calendarEvent, calendarTiming, matchesCalendarEvent } from './auction-calendar.mjs';
import { EVENT_FEED_TIMEOUT_MS, readAuctionEventFeed } from './auction-event-feed.mjs';
import { trustedAuctionEventUrl } from './auction-event-range.mjs';
import { withRequestDeadline } from './request-deadline.mjs';
import { loadResultPage, readResultPage, readResultRows } from './auction-result-page.mjs';
import { flaggedSource, syncBudgetLinks, browseReturn, comparableSummary, money } from './buyer.mjs';
import { requestMarketSignals } from './market-request.mjs';
import { freshMarketSignalDeadline, watchMarketExpiry } from './market-freshness.mjs';
import { createShortlist } from './decision-shortlist.mjs';
const lang = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'zh';
const text = (zh,en) => lang === 'en' ? en : zh;
const track = (name,data) => window.PlateAnalytics?.track(name,data);
const make = (tag,value,className) => { const el=document.createElement(tag); if(value!=null)el.textContent=value;if(className)el.className=className;return el; };
const add = (parent,...children) => { parent.append(...children);return parent; };
const notice = value => {const el=document.querySelector('#decisionNotice');if(el)el.textContent=value;};
const detailHref = plate => `/plate.html?q=${encodeURIComponent(plate)}&lang=${lang}`;
function link(label,href) { const a=make('a',label);a.href=href;return a; }
function sourceUrl(row) {
  const source = trustedAuctionSource(row.pdf_url) || trustedAuctionSource(row.source_url);
  return source && new URL(source, 'https://plate.hk/').href;
}
const priceOf = row => window.PlateAuctionOutcomes.format(row, lang);
const datasetName = key => ({pvrm:'PVRM',tvrm_physical:text('TVRM 實體拍賣','TVRM physical'),tvrm_eauction:text('拍牌易','E-auction'),tvrm_legacy:'TVRM 1973–2006'})[key] || key;
const shortlist = createShortlist();
let comparisonRequest = null;
function resetShortlistComparison() {
  comparisonRequest?.abort();
  comparisonRequest = null;
  document.querySelector('#shortlistComparison')?.replaceChildren();
}
function refreshSaveButtons() {
  const saved = shortlist.getSaved();
  for (const button of document.querySelectorAll('[data-save-plate]')) {
    const has = saved.includes(button.dataset.savePlate);
    button.textContent = has ? text('移除收藏', 'Remove saved') : text('收藏車牌', 'Save plate');
    button.setAttribute('aria-pressed', String(has));
  }
}
const shortlistButtons = () => [...document.querySelectorAll('#shortlistItems [data-save-plate]')];

async function setSaved(plate, shouldSave) {
  const before = shortlist.getSaved();
  const focus = document.activeElement;
  const index = shortlistButtons().indexOf(focus);
  const { status, persistent } = await shortlist.setSaved(plate, shouldSave);
  const after = shortlist.getSaved();
  const preserveFocus = index >= 0 && document.activeElement === focus;
  if (before !== after) {
    renderShortlist();
    refreshSaveButtons();
    if (preserveFocus) {
      const remaining = shortlistButtons();
      (remaining.find(button => button.dataset.savePlate === plate) ||
        remaining[Math.min(index, remaining.length - 1)] ||
        document.querySelector('#shortlistItems a'))?.focus();
    }
  }
  if (status === 'full') {
    notice(text('清單最多可儲存 50 個車牌。', 'Your shortlist can hold 50 plates.'));
    return;
  }
  if (status === 'unchanged') return;

  notice(persistent
    ? text('清單已更新，只儲存在這個瀏覽器。', 'Shortlist updated in this browser only.')
    : text('瀏覽器未能儲存；清單只保留至本頁關閉。', 'Browser storage unavailable; this list lasts only while this page is open.'));
  track(shouldSave ? 'shortlist_save' : 'shortlist_remove', {plate});
  if (shouldSave) return;

  const undo = make('button', text('復原移除', 'Undo removal'));
  undo.type = 'button';
  undo.addEventListener('click', async () => {
    await setSaved(plate, true);
    shortlistButtons().find(button => button.dataset.savePlate === plate)?.focus();
  });
  document.querySelector('#decisionNotice')?.append(' ', undo);
}
function saveButton(plate) {
  const button = make('button');
  button.type = 'button';
  button.dataset.savePlate = plate;
  button.addEventListener('click', () => setSaved(plate, button.getAttribute('aria-pressed') !== 'true'));
  return button;
}
function rowCard(row,reason='') {
  const plate=plateOf(row); const card=make('article',null,'decision-result');
  const heading=make('h3');const href=/^\/plates\/[A-Z0-9]+\.html$/.test(row.detail_path||'') ? row.detail_path+`?lang=${lang}` : detailHref(plate);const plateLink=link('',href);plateLink.append(make('span',row.single_line||plate,'plate'));add(heading,plateLink);card.append(heading);
  card.append(make('p',priceOf(row)),make('p',`${(lang==='zh' && row.auction_date_label) || row.year_range || row.auction_date || text('日期未提供','Date unavailable')} · ${datasetName(row.dataset_key)}`));
  const restriction=window.PlateAuctionOutcomes.warning(row,lang);
  if(restriction) card.append(make('p',restriction,'special-notice'));
  if(reason)card.append(make('p',reason,'decision-note'));
  const actions=make('div',null,'decision-actions'); const source=sourceUrl(row);
  if(source)actions.append(link(text('核對來源','Check source'),source)); else actions.append(make('span',text('來源未連結','Source not linked')));
  actions.append(saveButton(plate));card.append(actions);return card;
}
async function getJson(path,signal) {
 return withRequestDeadline(signal, 15000, async requestSignal => {
  const response=await fetch(path,{signal:requestSignal,headers:{Accept:'application/json'}});
  if(!response.ok)throw new Error('request_failed');
  return await response.json();
 });
}
function requestError(host,retry){host.replaceChildren(make('p',text('暫時未能讀取資料，這不是零筆結果。','Unable to load data. This is not a zero-result search.')));const b=make('button',text('重試','Retry'));b.type='button';b.addEventListener('click',retry);host.append(b);}
function noHistory(host){host.append(make('p',text('沒有收錄這個號碼的拍賣紀錄，不代表號碼未被分配或正在放售。','No indexed auction record for this mark. This does not establish availability or a current sale.')),link(text('查看官方可用號碼及申請服務','Official availability and application services'),`/availability.html?lang=${lang}`));}
for(const form of document.querySelectorAll('[data-query-form]')) {
  form.querySelector('[data-form-lang]').value=lang;
  const input=form.querySelector('[name=q]');input.value=new URLSearchParams(location.search).get('q')||'';
  form.addEventListener('submit',event=>{
    const q=normalize(input.value);
    if(!validQuery(q)){event.preventDefault();document.querySelector('#queryHelp').textContent=text('請輸入有效的英文字母及數字，不接受 Q。','Enter valid letters and numbers; Q is not allowed.');return;}
    input.value=q;
  });
}
let discoveryVersion=0, discoveryController;
const filtersForm=document.querySelector('#discoveryFilters');
const DECISION_PAGE_SIZE = 24;
function discoveryFeedback(message, hasResults = false) {
 const status = document.querySelector('#discoveryStatus');
 const jump = document.querySelector('#discoveryJump');
 if (status) status.textContent = message;
 if (jump) jump.hidden = !hasResults;
}
if(filtersForm) {
 const budgetNote=make('p',null,'decision-note');
 budgetNote.id='budgetNotice';
 filtersForm.before(budgetNote);
 syncBudgetLinks(true,lang);
 const examples = document.querySelector('[data-label-en="Budget examples"]');
 if (examples) examples.setAttribute('aria-label', examples.dataset[lang === 'en' ? 'labelEn' : 'labelZh']);
 document.querySelector('#discoveryJump')?.addEventListener('click', () => {
   document.querySelector('#decisionResults')?.focus({ preventScroll: true });
 });
 const params=new URLSearchParams(location.search);
 document.querySelector('#decisionQuery').value=params.get('q')||'';
 for(const key of [...filterKeys,'dataset']){const control=filtersForm.elements.namedItem(key);if(control&&params.has(key))control.value=params.get(key);}
 const advanced=filtersForm.querySelector('details');
 if(advanced && [...advanced.querySelectorAll('[name]')].some(input=>params.get(input.name) && params.get(input.name)!=='all')) advanced.open=true;
 filtersForm.addEventListener('submit',event=>{event.preventDefault();loadDiscovery(1);});
 filtersForm.addEventListener('reset',()=>{discoveryController?.abort();discoveryVersion++;document.querySelector('#decisionResults').replaceChildren();document.querySelector('#queryHelp').textContent='';discoveryFeedback('');document.querySelector('#decisionPrev').hidden=document.querySelector('#decisionNext').hidden=true;history.replaceState({},'',`?lang=${lang}`);syncBudgetLinks(true,lang);});
 for(const button of document.querySelectorAll('[data-budget]'))button.addEventListener('click',()=>{filtersForm.elements.namedItem('max_amount').value=button.dataset.budget;loadDiscovery(1);});
 if(params.get('q')||filterKeys.some(key=>params.get(key)))loadDiscovery(Number(params.get('page')));
}
function setDiscoveryUrl(params) {
 const state = new URLSearchParams(params);
 for (const [key, value] of [...state]) if (!value) state.delete(key);
 state.delete('page_size');
 state.delete('sort');
 state.set('lang', lang);
 history.replaceState({}, '', `?${state}`);
 syncBudgetLinks(true,lang);
}

async function loadDiscovery(requestedPage, submittedFilters = new FormData(filtersForm)) {
 const host=document.querySelector('#decisionResults');
 const params = new URLSearchParams(submittedFilters);
 const q = normalize(params.get('q'));
 params.set('q', q);
 params.set('dataset', params.get('dataset') || 'all');
 params.set('page_size', String(DECISION_PAGE_SIZE));
 params.set('sort', 'date_desc');
 const version=++discoveryVersion;discoveryController?.abort();host.replaceChildren();document.querySelector('#decisionPrev').hidden=document.querySelector('#decisionNext').hidden=true;
 const help = document.querySelector('#queryHelp');
 help.textContent = '';
 discoveryFeedback('');
 if(q&&!validQuery(q)){
  const message = text('請核對車牌片段；不接受 Q。','Check the plate fragment; Q is not allowed.');
  help.textContent = message;
  discoveryFeedback(message);
  return;
 }
 try{parseFilters(params);}catch{
  const message=text('請核對價錢、日期、字首及尾數範圍。','Check the price, date, prefix and suffix filters.');
  host.replaceChildren(make('p',message));
  discoveryFeedback(message);
  return;
 }
 if(!q&&!filterKeys.some(key=>params.get(key))){
  const message=text('輸入預算、選擇模式，或輸入車牌片段。','Set a budget, choose a pattern, or enter a plate fragment.');
  help.textContent = message;
  discoveryFeedback(message);
  return;
 }
 const controller = new AbortController();
 discoveryController = controller;
 const started=performance.now();
 const loading = text('搜尋歷史紀錄中…','Searching historical records…');
 discoveryFeedback(loading);
 host.replaceChildren(make('p', loading));
 let retryPage = requestedPage;
 try{
  const result = await loadResultPage(page => {
   retryPage = page;
   params.set('page', String(page));
   setDiscoveryUrl(params);
   return getJson(`/api/search?${params}`, controller.signal);
  }, {page: requestedPage, pageSize: DECISION_PAGE_SIZE, signal: controller.signal});
  if(version!==discoveryVersion)return;
  const { page, totalPages } = result;
  if (page !== retryPage) {
   params.set('page', String(page));
   setDiscoveryUrl(params);
  }
  const count = result.total.toLocaleString(lang === 'en' ? 'en-HK' : 'zh-HK');
  const maximum = params.get('max_amount');
  const amount = maximum === '' || maximum === null ? '' : 'HK$' + Number(maximum).toLocaleString('en-HK');
  const resultLabel = text(`${count} 筆歷史紀錄`, `${count} historical record${result.total === 1 ? '' : 's'}`);
  discoveryFeedback(amount ? text(`${resultLabel} · 最高 ${amount}`, `${resultLabel} up to ${amount}`) : resultLabel, true);
  host.replaceChildren(make('h2', text(`${resultLabel} · 第 ${page} 頁`, `${resultLabel} · page ${page}`)));
  const applied=[...params].filter(([key,value])=>value&&(filterKeys.includes(key)||key==='q')).map(([key,value])=>`${text(({q:'片段',max_amount:'最高價',min_amount:'最低價',prefix:'字首',suffix:'尾數',digits:'數字個數',pattern:'模式',from:'日期由',to:'日期至'})[key],({q:'Fragment',max_amount:'Maximum HKD',min_amount:'Minimum HKD',prefix:'Prefix',suffix:'Suffix',digits:'Digits',pattern:'Pattern',from:'From',to:'To'})[key])}: ${value}`);
  host.append(make('p',applied.join(' · '),'decision-note'));
  if(!result.rows.length)host.append(make('p',text('沒有歷史紀錄符合目前篩選。請擴大預算或清除篩選；結果不代表現時可用狀態。','No historical records match these filters. Widen the budget or reset filters; results do not establish current availability.')));
  const list=make('div',null,'decision-results');result.rows.forEach(row=>list.append(rowCard(row)));host.append(list);refreshSaveButtons();
  const prev = document.querySelector('#decisionPrev'), next = document.querySelector('#decisionNext');
  prev.textContent = text('上一頁', 'Previous');
  next.textContent = text('下一頁', 'Next');
  prev.hidden = page <= 1;
  next.hidden = page >= totalPages;
  prev.onclick = () => loadDiscovery(page - 1, params);
  next.onclick = () => loadDiscovery(page + 1, params);
  track('discovery_search',{plate:q,action:params.get('pattern')||'any_pattern',result_count:result.total,duration_ms:performance.now()-started,dataset:params.get('dataset'),page_number:page});
 }catch(error){
  if(error.name==='AbortError'||version!==discoveryVersion)return;
  discoveryFeedback(text('未能讀取歷史紀錄，請重試。','Could not load historical records. Try again.'), true);
  requestError(host, () => loadDiscovery(retryPage, params));
  track('search_error',{error_kind:'discovery_failed'});
 }finally{
  if (discoveryController === controller) discoveryController = null;
 }
}
const pending = text('讀取中…','Loading…');
const unavailable = text('資料暫時未能讀取','Data unavailable');
function writeOutcome(host,row) {
  host.replaceChildren();
  if (!row) {
    host.textContent=text('沒有收錄紀錄','No indexed record');
    return;
  }
  host.append(make('strong',priceOf(row)),make('span',row.year_range || row.auction_date));
  const warning=window.PlateAuctionOutcomes.warning(row,lang);
  if(warning && !host.closest('.buyer-summary')) host.append(make('span',warning,'special-notice'));
  const source=sourceUrl(row);
  if(source) host.append(link(text('核對來源','Check source'),source));
}

function priceSummary(query, before) {
  const summary=make('section',null,'buyer-summary');
  summary.setAttribute('aria-label',text('價錢概覽','Price summary'));
  const grid=make('dl');
  for(const [id,title] of [
    ['latestSummary',text('最近拍賣結果','Latest auction outcome')],
    ['askingSummary',text('目前叫價','Current asking price')],
    ['comparableSummary',text('相似車牌成交','Comparable sales')]
  ]) {
    const value=make('dd',pending);
    value.id=id;
    grid.append(add(make('div'),make('dt',title),value));
  }
  summary.append(grid);
  const warning=flaggedSource(query,lang);
  if (warning) summary.append(link(warning.label,warning.url));
  const params=new URLSearchParams(location.search);
  const back=browseReturn(params,lang);
  if(back) summary.append(link(text('返回放售','Back to listings'),back));
  before.before(summary);
}

// Keep the latest outcome even when an earlier event is the last confirmed sale.
async function includePreviousSale(host, query, first, signal) {
  if(!first.rows.length || first.rows[0].result_status==='sold') return;
  const extra=make('div',null,'previous-sale');
  host.append(extra);
  try {
    let result=first;
    for(let page=1; ;page++) {
      const sale=result.rows.find(row=>row.result_status==='sold' && row.amount_hkd>0);
      if(sale) {
        extra.append(make('small',text('最近成交','Last confirmed sale')));
        writeOutcome(addTo(extra,'div'),sale);
        return;
      }
      const expected=Math.min(DECISION_PAGE_SIZE, first.total-(page-1)*DECISION_PAGE_SIZE);
      if(result.rows.length!==expected) throw new Error('Incomplete history page');
      if(page*DECISION_PAGE_SIZE>=first.total) {
        extra.textContent=text('未有已核實成交','No confirmed sale in these records');
        return;
      }
      result=readResultPage(await getJson('/api/search?'+new URLSearchParams({
        dataset:'all',q:query,mode:'exact',sort:'date_desc',page_size:DECISION_PAGE_SIZE,page:page+1
      }),signal));
      if(result.total!==first.total || !result.rows.length || result.rows.some(row=>plateOf(row)!==query)) throw Error();
    }
  } catch {
    if(!signal?.aborted) extra.textContent=text('較早成交資料未能讀取','Earlier sale data unavailable');
  }
}
function addTo(host,tag) {
  const el=make(tag);
  host.append(el);
  return el;
}

async function loadHistory(plate,host,requestedPage=1){
 const started=performance.now();
 let retryPage = requestedPage;
 host.replaceChildren(make('p',text('讀取紀錄中…','Loading history…')));
 try{
  const params=new URLSearchParams({dataset:'all',q:plate,mode:'exact',sort:'date_desc',page_size:String(DECISION_PAGE_SIZE)});
  const result = await loadResultPage(page => {
   retryPage = page;
   params.set('page', String(page));
   return getJson(`/api/search?${params}`);
  }, {page: requestedPage, pageSize: DECISION_PAGE_SIZE});
  const { page, totalPages } = result;
  if(page===1 && document.getElementById('latestSummary')) {
    const panel=document.getElementById('latestSummary');
    writeOutcome(panel,result.rows[0]);
    includePreviousSale(panel,plate,result);
  }
  host.replaceChildren(make('h2',text(`${plate} · ${result.total} 筆歷史紀錄`,`${plate} · ${result.total} historical record${result.total===1?'':'s'}`)));
  if(!result.rows.length)noHistory(host);
  const list=make('div',null,'decision-results');result.rows.forEach(row=>list.append(rowCard(row)));host.append(list);
  const nav=make('div',null,'decision-actions');for(const [n,label] of [[page-1,text('上一頁','Previous')],[page+1,text('下一頁','Next')]]){if(n<1||n>totalPages)continue;const b=make('button',label);b.addEventListener('click',()=>loadHistory(plate,host,n));nav.append(b);}host.append(nav);refreshSaveButtons();
  window.PlateAnalytics?.lookup?.({plate, result_count:Number(result.total), exact_match:result.rows.length>0, dataset:'all', action:'plate_history', page_number:page, duration_ms:performance.now()-started});
 }catch{
  if(requestedPage===1 && document.getElementById('latestSummary')) document.getElementById('latestSummary').textContent=unavailable;
  window.PlateAnalytics?.lookupError?.({plate,dataset:'all',action:'plate_history',page_number:retryPage,error_kind:'history_failed'});requestError(host,()=>loadHistory(plate,host,retryPage));}
}
async function loadComparables(plate,host) {
 host.replaceChildren(make('h2',text('相似歷史成交','Comparable historical sales')));
 const content=make('div');host.append(content);
 try{const result=await getJson(`/api/comparables?q=${encodeURIComponent(plate)}`);
  const rows=readResultRows(result);
  const summary=document.getElementById('comparableSummary');
  if(summary) summary.textContent=comparableSummary(result,lang);
  const traditionalPattern=result.cohort==='traditional_pattern_same_number_prefix_tier';
  content.append(make('p',traditionalPattern
    ? text('只比較完整相同數字、同字首級別的兩字母傳統形式車牌；每個其他車牌只取最近一次有價成交。這是結構比較，不代表官方分類、現時估價或放售證明。','Only two-letter traditional-pattern marks with the same full number and prefix tier are compared, using each other plate’s latest priced sale. This structural comparison is not an official classification, current valuation or listing.')
    : text('按相同資料集、字母／數字結構及號碼片段選取，按日期排序。並非估價、可轉讓性判斷或放售證明。','Selected by source dataset, letter/digit structure and a shared fragment, ordered by date. Not a valuation, transferability judgment or evidence of a current listing.')));
  if(traditionalPattern&&result.sample_size){
   if(result.window!=='recent_three_years')content.prepend(make('p',text('只有較早的歷史樣本。以下數字不代表現時價格；請先核對成交日期。','Only older historical samples are available. These figures do not establish today’s price; check the sale dates first.'),'comparison-age-warning'));
   content.append(make('p',text(`${result.sample_size} 個獨立比較車牌 · ${result.date_from} 至 ${result.date_to} · ${result.window==='recent_three_years'?'近三年':'較早歷史樣本，並非現時估價'}`,`${result.sample_size} distinct comparable plates · ${result.date_from} to ${result.date_to} · ${result.window==='recent_three_years'?'last three years':'older historical sample, not a current valuation'}`),'comparison-window'));
   if(result.statistics){const stats=make('div',null,'comparison-stats');for(const [key,zh,en] of [['p25','較低四分位','Lower quartile'],['median','中位數','Median'],['p75','較高四分位','Upper quartile']]){const card=make('div');card.append(make('strong',text(zh,en)),make('p','HK$'+Number(result.statistics[key]).toLocaleString('en-HK')));stats.append(card);}content.append(stats);content.append(make('p',text('四分位標示樣本中較低及較高的 25% 分界；中位數把成交價分成兩半。','Quartiles mark the lower and upper 25% boundaries; the median divides the sample into two halves.'),'decision-note'));}
   else content.append(make('p',text('樣本不足五個，只列出個別成交，不提供價格區間。','Fewer than five qualifying plates; individual sales are shown without a price range.')));
  }
  if(!rows.length)content.append(make('p',text('沒有足夠相似的有價成交紀錄；不提供價格區間。','No sufficiently similar priced records found; no price range is offered.')));
  const list=make('div',null,'decision-results');
  const appendRows = rows => {
   const fragment = document.createDocumentFragment();
   for (const row of rows) fragment.append(rowCard(row, traditionalPattern
    ? text('完整數字及字首級別相同；每個車牌只取最近一次有價成交。','Same complete number and prefix tier; latest priced sale per plate.')
    : text(`相同資料集及字數結構；包含「${row.match_text}」。每個車牌取最近一筆有價紀錄。`,`Same dataset and letter/digit shape; contains “${row.match_text}”. Latest priced record per plate.`)));
   list.append(fragment);
   refreshSaveButtons();
  };
  content.append(list);appendRows(rows);
  if(traditionalPattern&&result.sample_size>rows.length){
   const seen = new Set(rows.map(plateOf));
   const pageSize = result.page_size ?? 8;
   let shown=rows.length,page=1,needsReload=false;
   const more=make('button');more.type='button';more.textContent=text(`顯示更多比較成交（${shown}/${result.sample_size}）`,`Show more comparable sales (${shown}/${result.sample_size})`);
   more.addEventListener('click', async () => {
    if (needsReload) {
      await loadComparables(plate, host);
      return;
    }
    more.disabled = true;
    try {
      const next = await getJson(`/api/comparables?q=${encodeURIComponent(plate)}&page=${page + 1}&page_size=${pageSize}`);
      const nextRows = readResultRows(next);
      const nextPlates = new Set(nextRows.map(plateOf));
      const revision = result.cohort_revision;
      const sameRevision = next.cohort_revision === revision
        && (revision === undefined || (typeof revision === 'string' && /^[0-9a-f]{64}$/.test(revision)));
      const sameSample = ['query', 'cohort', 'sample_size', 'window', 'date_from', 'date_to']
        .every(key => next[key] === result[key])
        && Boolean(next.statistics) === Boolean(result.statistics)
        && ['p25', 'median', 'p75'].every(key => next.statistics?.[key] === result.statistics?.[key]);
      if (!sameRevision || !sameSample || next.page !== page + 1 || next.page_size !== pageSize
          || nextRows.length !== Math.min(pageSize, result.sample_size - shown)
          || nextPlates.size !== nextRows.length || nextPlates.has('')
          || [...nextPlates].some(key => seen.has(key))) {
        needsReload = true;
        more.textContent = text('比較資料已更新，請重新載入。','Comparison changed. Reload comparison.');
        return;
      }
      appendRows(nextRows);
      for (const key of nextPlates) seen.add(key);
      page += 1;
      shown += nextRows.length;
      if(shown>=result.sample_size)more.remove();else more.textContent=text(`顯示更多比較成交（${shown}/${result.sample_size}）`,`Show more comparable sales (${shown}/${result.sample_size})`);
    } catch {
      more.textContent = text('未能載入更多成交，請重試。','Could not load more sales. Try again.');
    } finally {
      more.disabled = false;
    }
   });
   content.append(more);
  }
 }catch{
   const summary=document.getElementById('comparableSummary');
   if(summary) summary.textContent=unavailable;
   requestError(content,()=>loadComparables(plate,host));
 }
}
if (['plate', 'shortlist'].includes(document.body.dataset.decisionPage)) {
  const watch = make('div');
  watch.id = 'listingWatch';
  watch.hidden = true;
  document.querySelector('#plateHistory, #shortlistItems')?.before(watch);
  import('./listing-watch.mjs');
}
const staticDetail=document.querySelector('[data-plate-detail]');
const query=normalize(staticDetail?.dataset.plateDetail || new URLSearchParams(location.search).get('q'));
if((staticDetail||document.body.dataset.decisionPage==='plate')&&validQuery(query)) {
 if(document.body.dataset.decisionPage==='plate'){const heading=document.querySelector(`main h1[data-lang-only=${lang}]`);if(heading)heading.textContent=`${query} · ${text('歷史拍賣紀錄','Auction history')}`;}
 const historyHost=document.querySelector('#plateHistory');
 if(historyHost) {
   priceSummary(query,document.getElementById('listingWatch') || historyHost);
   loadHistory(query,historyHost);
   const offer = make('section',null,'market-card');
   offer.dataset.marketCard = '';
   offer.dataset.plate = query;
   offer.hidden = true;
   historyHost.before(offer);
   const member=new URLSearchParams(location.search).get('member');
   const price=document.getElementById('askingSummary');
   if(member!==null) {
     price.textContent=text('連車放售 · ','Vehicle included · ');
     if (/^[a-f0-9-]{36}$/.test(member)) price.append(link(text('私下查詢','Private enquiry'),
       'https://my.plate.hk/?'+new URLSearchParams({lang,offer:member})));
   } else import('./plate.market.js').catch(() => {offer.remove();price.textContent=unavailable;});
 }
 const host=staticDetail || document.querySelector('#plateComparables');
 if(host){const controls=make('div',null,'decision-actions');if(!historyHost)controls.append(saveButton(query));controls.append(link(text('我的清單及比較','My shortlist and comparison'),`/shortlist.html?lang=${lang}`));const heroActions=staticDetail?document.querySelector("main .hero .actions"):null;if(heroActions)heroActions.append(controls);else host.before(controls);loadComparables(query,host);refreshSaveButtons();}
 track('plate_detail',{plate:query});
}
function renderShortlist(){
 const host=document.querySelector('#shortlistItems');if(!host)return;
 const saved=shortlist.getSaved();
 const selected=new Set([...host.querySelectorAll('input:checked')].map(el=>el.value));host.replaceChildren();
 if(!saved.length){const action=link(text('開始找車牌','Find a plate'),`/discover.html?lang=${lang}`);action.className='btn primary';host.append(make('p',text('比較清單暫時未有車牌。查看歷史成交後按「收藏車牌」，再選 1 至 4 個作比較。','No saved plates yet for comparison. Open a historical result, choose Save plate, then select one to four to compare.')),action);}
 for(const plate of saved){const item=make('div',null,'decision-actions');const label=make('label');const input=make('input');input.type='checkbox';input.value=plate;input.checked=selected.has(plate);input.setAttribute('aria-label',text(`比較 ${plate}`,`Compare ${plate}`));add(label,input,document.createTextNode(' '+plate));add(item,label,link(text('查看紀錄','View history'),detailHref(plate)),saveButton(plate));host.append(item);}
 const compare=document.querySelector('#compareSelected');
 const updateSelection=()=>{resetShortlistComparison();const count=host.querySelectorAll('input:checked').length;if(compare){compare.disabled=count===0||count>4;compare.textContent=text(`比較所選（${count}/4）`,`Compare selected (${count}/4)`);}};
 for(const checkbox of host.querySelectorAll('input'))checkbox.addEventListener('change',()=>{if(host.querySelectorAll('input:checked').length>4){checkbox.checked=false;notice(text('最多選 4 個車牌。','Select up to four plates.'));}updateSelection();});
 updateSelection();
 if(saved.length){const exportButton=make('button',text('匯出清單','Export shortlist'));exportButton.type='button';exportButton.addEventListener('click',()=>{const url=URL.createObjectURL(new Blob([saved.join('\n')+'\n'],{type:'text/plain;charset=utf-8'}));const a=link('',url);a.download='platehk-shortlist.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});host.append(exportButton);}
}
renderShortlist();
refreshSaveButtons();
document.querySelector('#compareSelected')?.addEventListener('click',async()=>{
 const plates=[...document.querySelectorAll('#shortlistItems input:checked')].map(el=>el.value);const host=document.querySelector('#shortlistComparison');
 resetShortlistComparison();
 if(!plates.length||plates.length>4){host.replaceChildren(make('p',text('請選 1 至 4 個車牌。','Select one to four plates.')));return;}
 const request = new AbortController();
 comparisonRequest = request;
 const loading=make('p',text('讀取比較中…','Loading comparison…'));
 const table=make('table',null,'comparison-table buyer-comparison');
 const labels=[text('車牌','Plate'),text('最近拍賣結果','Latest auction outcome'),
   text('目前叫價','Current asking price'),text('相似車牌成交','Comparable sales')];
 const header=addTo(addTo(table,'thead'),'tr');
 for(const label of labels) {
   const th=make('th',label);
   th.scope='col';
   header.append(th);
 }
 const tbody=addTo(table,'tbody');
 const cells=plates.map(plate=>{
   const row=addTo(tbody,'tr');
   const mark=addTo(row,'th');
   mark.scope='row';
   mark.append(link(plate,detailHref(plate)));
   const values=labels.slice(1).map(label=>{
     const td=addTo(row,'td');
     td.dataset.label=label;
     td.textContent=pending;
     return td;
   });
   return {plate, history:values[0],ask:values[1],comparables:values[2]};
 });
 host.replaceChildren(make('h2',text('叫價與歷史拍賣結果','Asking prices and historical auction results')),loading,table);
 track('compare_view',{result_count:plates.length});
 const signal=request.signal;
 // One no-store batch. A missing response for a mark is never a zero price.
 const market=requestMarketSignals(plates,{signal}).then(offers=>{
   if(signal.aborted) return;
   for(const {plate,ask} of cells) {
     const offer=offers.find(o=>o.plate===plate);
     const expires=freshMarketSignalDeadline(offer);
     if(!offer || !expires) {
       ask.textContent=offer ? text('已過期','Expired') : text('未有可核對的叫價','No verified asking data');
       continue;
     }
     const prices=(offer.asking_prices_hkd||[]).filter(n=>Number.isSafeInteger(n)&&n>0);
     ask.textContent=prices.length ? [...new Set([Math.min(...prices),Math.max(...prices)])].map(money).join('–') : text('面議','Price on request');
     const seen=new Date(offer.observed_at);
     if(Number.isFinite(seen.getTime())) ask.append(make('small','28car · '+seen.toLocaleString(lang==='en'?'en-HK':'zh-HK',{timeZone:'Asia/Hong_Kong',dateStyle:'medium',timeStyle:'short'})+' HKT'));
     const stop=watchMarketExpiry(expires,()=>{ask.textContent=text('已過期','Expired');});
     signal.addEventListener('abort',stop,{once:true});
   }
 }).catch(()=>{if(!signal.aborted) for(const {ask} of cells) ask.textContent=unavailable;});
 async function readColumn({plate,history,comparables}) {
   try {
     const params=new URLSearchParams({dataset:'all',q:plate,mode:'exact',sort:'date_desc',page_size:DECISION_PAGE_SIZE,page:1});
     const result=readResultPage(await getJson('/api/search?'+params,signal),0);
     if(signal.aborted) return;
     writeOutcome(history,result.rows[0]);
     if(result.rows.length) history.append(make('small',datasetName(result.rows[0].dataset_key)));
     const flagged=flaggedSource(plate,lang);
     if(flagged && !result.rows[0]?.special_mark) history.append(link(flagged.label,flagged.url));
     await includePreviousSale(history,plate,result,signal);
   } catch { if(!signal.aborted) history.textContent=unavailable; }
   if(signal.aborted) return;
   try {
     const result=await getJson('/api/comparables?q='+encodeURIComponent(plate),signal);
     if(!signal.aborted) comparables.textContent=comparableSummary(result,lang);
   } catch { if(!signal.aborted) comparables.textContent=unavailable; }
 }
 const queue=cells.slice();
 async function next() {
   while(queue.length && !signal.aborted) await readColumn(queue.shift());
 }
 await Promise.all([market,next(),next()]);
 loading.remove();

});
addEventListener('storage', event => {
 if (shortlist.syncStorageEvent(event)) {
  renderShortlist();
  refreshSaveButtons();
 }
});
function updateCalendarCard(button, event, stamp = new Date()) {
 const card = button.closest('[data-calendar-start]');
 const timing = calendarTiming(event, stamp);
 button.hidden = timing.state === 'ended';
 if (!card) return timing;
 const state = card.querySelector('.calendar-event-state');
 const reminder = card.querySelector('.calendar-reminder');
 const states = {
  open: text('現正進行', 'Open now'),
  upcoming: text('即將舉行', 'Upcoming'),
  scheduled: text('本日場次', 'Scheduled session'),
  expected: text('預計窗口', 'Expected window'),
  ended: text('已結束', 'Ended'),
 };
 state.hidden = false;
 state.textContent = states[timing.state];
 card.dataset.calendarState = timing.state;
 if (timing.state === 'open') {
  const close = new Intl.DateTimeFormat(lang === 'en' ? 'en-HK' : 'zh-HK', {
   dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Hong_Kong',
  }).format(new Date(event.end_at));
  state.textContent += text(` · ${close} 截止（香港時間）`, ` · Closes ${close} HKT`);
 }
 const hasClosingReminder = timing.state === 'open' && timing.reminderAt !== null;
 const label = button.querySelector(`[data-lang-only=${lang}]`);
 if (label) label.textContent = hasClosingReminder
  ? text('加入截止提醒', 'Add closing reminder')
  : text('加入日曆', 'Add to calendar');
 reminder.hidden = timing.state === 'ended';
 reminder.textContent = hasClosingReminder
  ? text('截止前一小時提醒。', 'Reminder one hour before closing.')
  : timing.reminderAt
   ? text('日曆所列時間前一天提醒。', 'Reminder one day before the calendar entry.')
   : text('日曆檔案不含提醒。', 'Calendar file without a reminder.');
 return timing;
}

for(const button of document.querySelectorAll('[data-calendar]')) {
 const card = button.closest('[data-calendar-start]');
 const snapshot = card ? {
  start_at: card.dataset.calendarStart,
  end_at: card.dataset.calendarEnd,
  type: card.dataset.calendarType,
  estimated: card.dataset.calendarEstimated === 'true',
 } : null;
 if (snapshot) updateCalendarCard(button, snapshot);
 button.addEventListener('click',async()=>{
 button.disabled=true;const status=document.querySelector('#calendarStatus');
 try{const data=await withRequestDeadline(null, EVENT_FEED_TIMEOUT_MS, signal => readAuctionEventFeed('/data/events.json', { signal, networkOnly: true }));
 const matches=data.events.filter(item=>item?.id===button.dataset.calendar);
 const event=matches[0];
 if(matches.length!==1 || (snapshot && !matchesCalendarEvent(snapshot,event)))throw new Error('event_changed');
 const source=trustedAuctionEventUrl(event[`action_url_${lang}`]||event[`source_url_${lang}`]);
 if(!source)throw new Error('invalid_source');
 const title=button.closest('section').querySelector(`[data-lang-only=${lang}]`)?.textContent||'Plate.hk auction';
 const stamp=new Date();
 const timing=updateCalendarCard(button,event,stamp);
 if(timing.state==='ended'){
  status.textContent=text('活動已結束。請查閱官方詳情。','This event has ended. Check the official details.');
  return;
 }
 const blob=new Blob([calendarEvent(event,title,source,stamp)],{type:'text/calendar;charset=utf-8'});const url=URL.createObjectURL(blob);const a=link('',url);a.download='platehk-auction.ics';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
 status.textContent=timing.reminderAt
  ? text('日曆已下載。請在日曆程式確認提醒；此檔案不會自動更新。','Calendar downloaded. Confirm the reminder in your calendar app; this file does not update automatically.')
  : text('日曆已下載，未設定提醒；此檔案不會自動更新。','Calendar downloaded without a reminder; this file does not update automatically.');
 track('calendar_save',{action:event.type});
 }catch{status.textContent=text('日程可能已更新或未能讀取，請重新載入並核對官方頁面。','The schedule may have changed or failed to load. Reload and check the official page.');}finally{button.disabled=false;}
 });
}
