import {flaggedSource,listingReturn,syncBudgetLinks} from './buyer.mjs';
import {watchMarketExpiry} from './market-freshness.mjs';

const en = document.documentElement.dataset.locale === 'en';
const lang = en ? 'en' : 'zh';
const byId = id => document.getElementById(id);
const form = byId('filters'), notice = byId('notice'), offers = byId('offers');
const prev = byId('prev'), next = byId('next');
const date = new Intl.DateTimeFormat(en?'en-HK':'zh-HK',{timeZone:'Asia/Hong_Kong',dateStyle:'medium',timeStyle:'short'});
let controller, cancelExpiry, stops=[];
const viewed = new Set();
function add(parent, tag, text, className='') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  parent.append(node);
  return node;
}
function render(item) {
  const article = add(offers,'article','','decision-result');
  const header = add(article,'header','');
  add(header,'h2',item.mark);
  add(header,'strong',item.price ? 'HK$'+item.price.toLocaleString('en-HK') : en?'Price on request':'價格面議');
  const source = item.member ? (en?'My Garage · Vehicle included · Reviewed':'My Garage · 連車放售 · 已審核') : (en?'28car · Last seen':'28car · 最後刊登');
  add(article,'p',source+' '+date.format(item.seen)+' HKT','market-observed');
  add(article,'p',(en?'Shown until ':'顯示至 ')+date.format(item.expires)+' HKT','market-observed');
  const warning = flaggedSource(item.mark,lang);
  if (warning) add(article,'a',warning.label,'special-notice').href=warning.url;
  const filters = listingReturn(new URLSearchParams(location.search),lang);
  const actions = add(article,'div','','decision-actions');
  if (item.member) {
    const enquiry = add(actions,'a',en?'Private enquiry':'私下查詢','whatsapp-action');
    enquiry.href = 'https://my.plate.hk/?lang='+lang+'&offer='+encodeURIComponent(item.member);
    enquiry.addEventListener('click',event => {
      if (!event.defaultPrevented && item.expires > Date.now()) window.PlateAnalytics?.market?.('enquiry_member_click');
    });
  } else if (item.eligible) {
    const link = add(actions,'a',en?'Unlock seller mobile · HK$99':'解鎖賣方手機 · HK$99','whatsapp-action');
    link.href = '/contact.html?'+new URLSearchParams({plate:item.mark,listing_id:item.listing,lang,back:filters});
    const stop = window.PlateAnalytics?.observeUnlock(link,'browse',item.expires,viewed,item.listing);
    if (stop) stops.push(stop);
  } else add(actions,'span',en?'Mobile unavailable':'未有可解鎖手機號碼');
  add(actions,'a',en?'Auction history':'拍賣紀錄').href = '/plate.html?'+new URLSearchParams({
    q:item.mark,lang,back:filters,
    ...(item.member ? {member:item.member} : {listing_id:item.listing || 'unavailable'})
  });
}
async function load(focus=false) {
  syncBudgetLinks(false,lang);
  byId('main-content').querySelector('[aria-current="page"][href^="/listings"]').href=location.pathname+location.search;
  controller?.abort();
  controller = new AbortController();
  const {signal} = controller;
  cancelExpiry?.();
  stops.forEach(stop=>stop());
  stops=[];
  const params = new URLSearchParams(location.search);
  for (const name of ['budget','prefix','pattern']) form.elements[name].value=params.get(name) || (name==='pattern'?'any':'');
  for (const key of [...params.keys()]) {
    if (!['budget','prefix','pattern','page'].includes(key)) params.delete(key);
  }
  prev.hidden=next.hidden=true;
  offers.replaceChildren();
  notice.textContent=en?'Checking listings…':'正在查詢放售…';
  if (focus) notice.focus();
  const active=controller;
  const timer=setTimeout(()=>active.abort(),12000);
  try {
    const response=await fetch('/api/listings?'+params,{cache:'no-store',signal});
    if (!response.ok) throw Error();
    const data=await response.json();
    if (signal.aborted) return;
    const items=data.items.filter(o=>o.expires>Date.now());
    const pages=Math.ceil(data.total/data.size);
    const status=items.length ? (en?data.total+' listings · Page '+data.page+' of '+pages:data.total+' 則放售 · 第 '+data.page+' / '+pages+' 頁')
      : (en?'No matches on this page. Try clearing the filters.':'此頁沒有符合的放售，可重設篩選。');
    const missing=[];
    if (!data.fresh) missing.push(en?'28car data unavailable or expired.':'28car 資料已過期或未能載入。');
    if (!data.memberAvailable) missing.push(en?'My Garage unavailable.':'未能載入 My Garage。');
    notice.textContent=[...missing,items.length || !missing.length?status:''].join(' ');
    items.forEach(render);
    prev.hidden=data.page<=1;
    next.hidden=data.page>=pages;
    if (items.length) cancelExpiry=watchMarketExpiry(Math.min(...items.map(o=>o.expires)),()=>load());
  } catch {
    if (active===controller) {
      notice.textContent=en?'Could not load listings. ':'未能載入放售。';
      add(notice,'button',en?'Retry':'重試').onclick=()=>load(true);
    }
  } finally {clearTimeout(timer);}
}
function go(page,params=new URLSearchParams(location.search)) {
  params.set('lang',lang);
  params.set('page',page);
  history.pushState(null,'','?'+params);
  load(true);
}
form.onsubmit=event=>{event.preventDefault(); go(1,new URLSearchParams(new FormData(form)));};
form.onreset=event=>{event.preventDefault(); go(1,new URLSearchParams());};
const current=()=>Number(new URLSearchParams(location.search).get('page') || 1);
prev.onclick=()=>go(current()-1);
next.onclick=()=>go(current()+1);
window.addEventListener('popstate',()=>load());
window.addEventListener('pageshow',event=>{if (event.persisted) load();});
load();
