import { verifiedMarks } from './verified-marks.mjs';
import { normalize, validSearchKey } from './search-key.mjs';

export function flaggedSource(plate, lang) {
  const date = verifiedMarks[plate];
  if (typeof date !== 'string') return null;
  const en = lang === 'en';
  return {
    url: '/auction-results/' + (en ? 'en/' : '') + 'tvrm_physical-' + date + '.html#mark-' + plate,
    label: en ? 'The ' + date + ' handout marks this registration as non-transferable.'
      : date + ' 拍賣結果註明此號碼不得轉讓。'
  };
}

// Only carry filters with identical meaning. In particular a repeated group
// anywhere in a listing is different from repeating every digit at auction.
export function budgetLink(params, toListings, lang) {
  const target = new URLSearchParams({lang, page:'1'});
  const from = toListings ? 'max_amount' : 'budget';
  const amount = params.get(from);
  const prefix = params.get('prefix')?.toUpperCase();
  const omitted = [];
  if (amount && /^[1-9]\d{0,8}$/.test(amount)) target.set(toListings ? 'budget' : 'max_amount',amount);
  else if (amount) omitted.push(from);
  if (prefix && prefix.length <= 8 && validSearchKey(prefix) && normalize(prefix) === prefix) target.set('prefix',prefix);
  else if (prefix) omitted.push('prefix');
  if (params.get('pattern') && params.get('pattern') !== 'any') omitted.push('pattern');
  for (const name of ['min_amount','q','suffix','digits','from','to']) if (params.get(name)) omitted.push(name);
  if (params.get('dataset') && params.get('dataset')!=='all') omitted.push('dataset');
  return {href:(toListings ? '/listings.html?' : '/discover.html?')+target, omitted};
}

export function listingReturn(params, lang) {
  const target = new URLSearchParams({lang});
  const rules = {budget:/^[1-9]\d{0,8}$/,page:/^[1-9]\d{0,4}$/,prefix:/^[A-Z0-9]{1,8}$/i,pattern:/^(any|double|triple|mirror|short)$/};
  for (const [key,rule] of Object.entries(rules)) {
    const value = params.get(key);
    if (value && rule.test(value)) target.set(key,value);
  }
  return '/listings.html?' + target;
}

export function browseReturn(params,lang) {
  const back=params.get('back');
  if (!back?.startsWith('/listings.html?')) return '';
  return listingReturn(new URLSearchParams(back.slice(back.indexOf('?')+1)),lang);
}

export function syncBudgetLinks(toListings,lang) {
  const {href,omitted} = budgetLink(new URLSearchParams(location.search),toListings,lang);
  const selector = toListings ? '.lookup-shortcuts a[href^="/listings.html"]' : '[data-history-budget]';
  const links = document.querySelectorAll(selector);
  for (const link of links) link.href = href;
  const note = document.querySelector('#budgetNotice');
  if (!note) return;
  const labels = {
    max_amount:['最高金額','maximum amount'],budget:['預算','budget'],prefix:['字首','prefix'],
    pattern:['號碼模式','number pattern'],min_amount:['最低金額','minimum amount'],q:['片段','fragment'],
    suffix:['尾數','suffix'],digits:['位數','digits'],from:['開始日期','start date'],to:['結束日期','end date'],dataset:['資料集','dataset']
  };
  const names = omitted.map(k=>labels[k][lang==='en'?1:0]);
  note.hidden = !names.length;
  note.textContent = lang==='en' ? 'Filters used only in this view: '+names.join(', ') : '只適用於此頁的條件：'+names.join('、');
}

export const money = n => 'HK$'+n.toLocaleString('en-HK');
export function comparableSummary(result, lang) {
  const en = lang==='en';
  if(result?.cohort!=='traditional_pattern_same_number_prefix_tier' || !result.sample_size)
    return en ? 'No qualifying sample' : '未有合適樣本';
  const count=result.sample_size;
  const stats=result.statistics;
  if(count<5 || !stats || ![stats.p25,stats.median,stats.p75].every(Number.isFinite))
    return en ? 'No range · '+count+' comparable plates' : '未有價格區間 · '+count+' 個車牌';
  const age=result.window==='recent_three_years' ? '' : (en ? 'Older sample · ' : '較早樣本 · ');
  const dates=[result.date_from,result.date_to].map(date=>String(date).replaceAll('-', '‑'));
  return age+(en?'Median ':'中位數 ')+money(stats.median)+' · '+(en?'Middle 50% ':'中間 50% ')+
    money(stats.p25)+'–'+money(stats.p75)+' · '+count+(en?' plates':' 個車牌')+' · '+dates.join(' – ');
}
