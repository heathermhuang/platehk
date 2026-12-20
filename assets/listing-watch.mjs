import {normalize, validSearchKey} from './search-key.mjs';
import {requestMarketSignals} from './market-request.mjs';
import {freshMarketSignalDeadline, watchMarketExpiry} from './market-freshness.mjs';

const KEY = 'platehk.watches.v1';
const LIMIT = 20;
const text = (zh,en) => document.documentElement.lang === 'en' ? en : zh;
const measure = name => window.PlateAnalytics?.market?.(name);
const element = (tag, label) => {
  const node = document.createElement(tag);
  if (label) node.textContent = label;
  return node;
};

function read() {
  const rows = JSON.parse(localStorage.getItem(KEY) || '[]');
  if (!Array.isArray(rows)) throw new Error('Invalid searches');
  return rows.filter(row => typeof row?.plate === 'string' && validSearchKey(row.plate)
    && typeof row.filters === 'string' && row.filters.length < 300).slice(0,LIMIT);
}

async function update(change) {
  const apply = () => {
    const rows = read();
    change(rows);
    if (rows.length) localStorage.setItem(KEY, JSON.stringify(rows));
    else localStorage.removeItem(KEY);
  };
  return navigator.locks ? navigator.locks.request(KEY,apply) : apply();
}

// Store only the listing identity and asking prices. A daily timestamp update
// alone does not justify notifying someone about the same offer again.
export function observation(signal) {
  if (!freshMarketSignalDeadline(signal) || !/^n\d+$/.test(signal.listing_id)) return '';
  const prices = (signal.asking_prices_hkd || []).filter(n => Number.isSafeInteger(n) && n > 0);
  // A secondary listing may change without changing the primary or price range.
  const versions = Array.isArray(signal.offer_versions) ? signal.offer_versions : [];
  return [versions.join(',') || signal.listing_id,...prices.sort((a,b) => a-b)].join('/');
}

function install(root) {
  const input = document.querySelector('#q');
  const history = document.body.dataset.decisionPage === 'plate';
  const bar = element('div');
  const save = element('button');
  const list = element('details');
  const summary = element('summary');
  const content = element('div');
  const notice = element('span');
  notice.setAttribute('role','status');
  list.append(summary,content);
  bar.append(save,list);
  root.append(bar,notice);
  let current = '';
  let generation = 0;
  let lastCheck = 0;
  let failed = false;
  let stopExpiry = () => {};
  const unavailable = () => {
    root.hidden = false;
    notice.textContent = text('請允許瀏覽器儲存資料以使用追蹤功能。','Allow site storage to save searches.');
  };
  function selected() {
    const plate = normalize(input?.value || (history ? new URLSearchParams(location.search).get('q') : ''));
    if (!validSearchKey(plate)) return null;
    const filters = new URLSearchParams({mode:input ? document.querySelector('#matchMode').value : 'exact'});
    if (input) for (const [key,id] of [['d','dataset'],['issue','issue'],['sort','sort']]) {
      const value = document.getElementById(id).value;
      if (value) filters.set(key,value);
    }
    return {plate,filters:filters.toString()};
  }

  function render() {
    const choice = selected();
    let rows;
    try { rows = read(); } catch { rows = []; }
    const saved = choice && rows.some(row => row.plate === choice.plate && row.filters === choice.filters);
    root.hidden = !choice && !rows.length;
    save.hidden = !choice;
    save.disabled = Boolean(saved);
    const editing = rows.some(row => row.plate === choice?.plate);
    save.textContent = saved ? text('已儲存','Saved') : editing ? text('更新搜尋','Update search') : text('儲存搜尋','Save search');
    list.hidden = !rows.length;
    stopExpiry();
    const now = Date.now();
    const deadlines = rows.map(row => row.until).filter(value => Number.isFinite(value) && value > now);
    if (deadlines.length) stopExpiry = watchMarketExpiry(Math.min(...deadlines),render);
    const alerts = rows.filter(row => row.changed && row.until > Date.now()).length;
    summary.textContent = text(`已存搜尋 (${rows.length})`,`Saved searches (${rows.length})`);
    if (alerts) summary.append(element('strong',text(`${alerts} 項放售更新`,`${alerts} listing update${alerts === 1 ? '' : 's'}`)));
    content.replaceChildren();
    if (!rows.length) return;
    content.append(element('p',text(
      '只儲存在這個瀏覽器。再次開啟時，會檢查完全相同車牌的新放售及叫價變動。複製連結到閱讀器可訂閱該車牌的 Atom 動態。',
      'Saved in this browser. We check exact plates for new listings and price changes when you return. Paste a feed link into an Atom reader for updates away from the site.')));
    for (const row of rows) {
      const item = element('div');
      const filters = new URLSearchParams(row.filters);
      const link = element('a',row.plate);
      const params = new URLSearchParams({lang:text('zh','en'),q:row.plate});
      for (const key of ['mode','d','issue','sort']) if (filters.has(key)) params.set(key,filters.get(key));
      link.href = '/?' + params;
      const fresh = row.until > Date.now();
      const changed = fresh && row.changed;
      const note = changed ? text('放售有更新','Listing updated')
        : failed ? text('暫未能檢查','Check unavailable')
        : fresh ? text('有放售紀錄','Listing found')
        : row.seen === '' ? text('暫無放售紀錄','No current listing') : text('待檢查','Check pending');
      const price = Number(String(row.seen || '').split('/')[1]);
      const amount = fresh && Number.isSafeInteger(price) && price > 0 ? ' · HK$' + price.toLocaleString('en-HK') : '';
      link.append(element(changed ? 'strong':'span',note + amount));
      link.addEventListener('click',async event => {
        measure(changed ? 'watch_alert_open' : 'search_resumed');
        if (!changed) return;
        const follow = !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
        if (follow) event.preventDefault();
        await update(latest => {
          const target = latest.find(r => r.plate === row.plate && r.seen === row.seen);
          if (target) target.changed = false;
        }).catch(unavailable);
        if (follow) location.assign(link.href);
        else render();
      });
      const feed = element('button',text('複製動態連結','Copy feed'));
      feed.type = 'button';
      feed.setAttribute('aria-label',feed.textContent+' '+row.plate);
      feed.onclick = async () => {
        const href = location.origin + '/api/listing-feed?plate=' + row.plate;
        try {
          await navigator.clipboard.writeText(href);
          notice.textContent = text('已複製 Atom 連結。','Atom feed copied.');
          measure('watch_feed_copy');
        } catch { notice.textContent = href; }
      };
      const remove = element('button',text('移除','Remove'));
      remove.type = 'button';
      remove.setAttribute('aria-label',remove.textContent+' '+row.plate);
      remove.onclick = async () => {
        try {
          await update(latest => {
            const i = latest.findIndex(r => r.plate === row.plate);
            if (i >= 0) latest.splice(i,1);
          });
          notice.textContent = '';
          render();
          (list.hidden ? save : summary).focus();
          measure('search_removed');
        } catch { unavailable(); }
      };
      item.append(link,feed,remove);
      content.append(item);
    }
    const refresh = element('button',text('重新檢查放售','Check listings'));
    refresh.type = 'button';
    refresh.onclick = () => check(true);
    content.append(refresh);
  }

  async function check(force = false) {
    let rows;
    try { rows = read(); } catch { return; }
    if (!rows.length || (!force && Date.now() - lastCheck < 60000)) return;
    const started = Date.now();
    lastCheck = started;
    const seq = ++generation;
    const marks = rows.map(row => row.plate);
    try {
      const signals = await requestMarketSignals(marks,{});
      if (seq !== generation) return;
      const offers = new Map(signals.map(signal => [signal.plate,signal]));
      await update(latest => {
        for (const row of latest) {
          if (!marks.includes(row.plate) || row.checked > started) continue;
          const signal = offers.get(row.plate);
          const next = observation(signal);
          row.changed = Boolean(next && row.seen !== undefined && (row.changed || next !== row.seen));
          row.seen = next;
          row.until = freshMarketSignalDeadline(signal) || 0;
          row.checked = started;
        }
      });
      failed = false;
    } catch { if (seq !== generation) return; failed = true; }
    if (seq !== generation) return;
    render();
    if (force) notice.textContent = failed ? text('暫未能檢查，請稍後再試。','Could not check. Try again later.')
      : text('已檢查放售紀錄。','Listings checked.');
  }

  save.type = 'button';
  save.onclick = async () => {
    const choice = selected();
    if (!choice) return;
    let full = false;
    try {
      await update(rows => {
        const existing = rows.find(r => r.plate === choice.plate);
        if (existing) existing.filters = choice.filters;
        else if (rows.length < LIMIT) rows.push(choice);
        else full = true;
      });
    } catch { unavailable(); return; }
    if (full) { notice.textContent = text('最多可儲存 20 個搜尋。','You can save up to 20 plates. Remove one to add another.'); return; }
    measure('search_saved');
    list.open = true;
    render();
    summary.focus();
    check(true);
  };

  const sync = () => {
    const next = JSON.stringify(selected());
    if (next !== current) { current = next; notice.textContent = ''; render(); }
  };
  if (input) {
    input.addEventListener('input',sync);
    new MutationObserver(sync).observe(document.querySelector('#status'),{childList:true,subtree:true});
  }
  new MutationObserver(render).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  window.addEventListener('storage', event => { if (event.key === KEY || event.key === null) render(); });
  window.addEventListener('pageshow', event => { if (event.persisted) { render(); check(); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); check(); } });
  render();
  check();
}

if (typeof document !== 'undefined' && location.protocol !== 'file:') {
  const root = document.getElementById('listingWatch');
  if (root) install(root);
}
