(() => {
  if (window.PlateAnalytics) return;
  const allowed = new Set(['search_complete','search_error','plate_detail','shortlist_save','shortlist_remove','compare_view','official_link','calendar_save','discovery_search','lookup_complete','lookup_success','lookup_exact_match','lookup_no_result','lookup_error','auction_result_view','results_feed_open','results_feed_copy']);
  // Only event names and bounded measurements cross this boundary. Never send
  // a listing ID, mark, Stripe URL, session identifier or contact details.
  const commerce = new Set([
    'demand_eligible','demand_listed','demand_absent','demand_stale','demand_error',
    'lookup_partial_empty','lookup_history_empty','lookup_invalid','unlock_browse_view','unlock_browse_click',
    'unlock_exact_view','unlock_exact_click','unlock_similar_view','unlock_similar_click',
    'unlock_row_view','unlock_row_click','unlock_detail_view','unlock_detail_click',
    'offer_base_view','offer_base_pay','offer_support_view','offer_support_pay',
    'objection_price','objection_trust','objection_available','objection_browsing','objection_checkout',
    'search_saved','search_resumed','search_removed','watch_alert_open','watch_feed_copy',
    'market_requested','market_complete','market_cancelled','market_timeout','market_error',
    'listing_shown','contact_open','contact_ready','contact_unavailable',
    'enquiry_whatsapp_click','enquiry_member_click',
    'checkout_start','checkout_redirect','checkout_cancel','checkout_error',
    'payment_verified','contact_revealed','contact_reopened','contact_expired',
    'contact_refunded','contact_pending','contact_browser_required','contact_rejected','contact_error'
  ]);
  const production = ['plate.hk','www.plate.hk'].includes(location.hostname);
  const dnt = navigator.doNotTrack === '1' || navigator.msDoNotTrack === '1' || window.doNotTrack === '1' || navigator.globalPrivacyControl === true;
  let enabled = production && !dnt;
  try { if (localStorage.getItem('platehk.analytics') === 'off') enabled = false; } catch {}
  const cleanLocation = location.origin + location.pathname;
  const aeoGoal = 'lookup_exact_match';
  const aeoSections = new Set(['landing','camera','compare','plates','auction','auctions','results','privacy','terms','about']);
  let aeoTracker;
  let pendingAeoMatches = 0;
  function track(name, values = {}) {
    if (!enabled || !allowed.has(name)) return;
    const data = {page_location:cleanLocation,measurement_version:'settled_v2'};
    for (const key of ['result_count','duration_ms','exact_match','page_number']) {
      if (typeof values[key] === 'boolean') data[key] = values[key];
      else if (Number.isFinite(values[key])) data[key] = Math.max(0, Math.min(1e9, Math.round(values[key])));
    }
    for (const key of ['dataset','action','source_domain','error_kind','issue','result_outcome','match_mode','outcome_filter']) {
      if (/^[a-zA-Z0-9_.-]{1,60}$/.test(String(values[key] || ''))) data[key] = values[key];
    }
    window.gtag('event',name,data);
    if (name === aeoGoal) {
      if (aeoTracker) aeoTracker.track(aeoGoal);
      else pendingAeoMatches = Math.min(pendingAeoMatches + 1, 10);
    }
  }
  // Join only in page memory. GA receives one bounded outcome, never the query.
  let settled = '', supply = null;
  const automated = /^(www\.)?plate\.hk$/.test(location.hostname)
    && (navigator.webdriver || /bot|spider|crawler|headless|platehk[-_]/i.test(navigator.userAgent || ''));
  let operator = automated || /(?:^|[?&])(?:qa=|utm_(?:campaign|source)=[^&]*(?:qa|probe|smoke|deploy))/i.test(location.search);
  try {
    if (operator) sessionStorage.setItem('platehk.operator','1');
    else operator = sessionStorage.getItem('platehk.operator') === '1';
  } catch {}
  function finishDemand() {
    if (!settled || supply?.plate !== settled || operator) return;
    market('demand_' + supply.status);
    settled = '';
  }
  function offerOutcome(plate,status) {
    supply = {plate,status};
    finishDemand();
  }
  let lastLookup = '';
  let pendingLookup = null;
  let lookupTimer = null;
  function cancelPendingLookup() {
    if (lookupTimer !== null) clearTimeout(lookupTimer);
    lookupTimer = null;
    pendingLookup = null;
  }
  function flushLookup() {
    if (!pendingLookup) return;
    const {key,data} = pendingLookup;
    cancelPendingLookup();
    const selector = data.action === 'main_lookup' ? '#q' : data.action === 'round_lookup' ? '.ux-browser input' : null;
    const input = selector ? document.querySelector?.(selector) : null;
    if (input && String(input.value || '').normalize('NFKC').toUpperCase().replace(/\s/g,'').replace(/I/g,'1').replace(/O/g,'0') !== data.plate) return;
    if (lastLookup === key) return;
    lastLookup = key;
    if (data.action === 'main_lookup' && data.dataset === 'all' && !data.issue && !operator) {
      const exact = data.match_mode === 'exact';
      if (data.result_outcome === 'empty') market(exact ? 'lookup_history_empty' : 'lookup_partial_empty');
      settled = exact ? data.plate : '';
      finishDemand();
    }
    track('lookup_complete', data);
    track(data.result_outcome === 'found' ? 'lookup_success' : 'lookup_no_result', data);
    if (data.result_outcome === 'found' && data.exact_match === true) track('lookup_exact_match', data);
  }
  const validLookup = values => enabled && /^[A-HJ-NPR-Z0-9]{1,16}$/.test(values.plate || '') && (values.page_number ?? 1) === 1;
  function lookup(values = {}) {
    if (!validLookup(values) || !Number.isInteger(values.result_count) || values.result_count < 0) return false;
    const result_outcome = values.result_count > 0 ? 'found' : 'empty';
    const match_mode = ['exact','contains'].includes(values.match_mode) ? values.match_mode : values.action === 'plate_history' ? 'exact' : values.action === 'round_lookup' ? 'contains' : 'unknown';
    const data = {...values, result_outcome, match_mode};
    const key = JSON.stringify([values.action, values.plate, values.dataset, values.issue, match_mode, values.outcome_filter, values.exact_match, result_outcome]);
    if (lastLookup === key || pendingLookup?.key === key) return false;
    cancelPendingLookup();
    pendingLookup = {key,data};
    // Keep rendering immediate; only measurement waits for typing to settle.
    if (values.action === 'plate_history') flushLookup();
    else lookupTimer = setTimeout(flushLookup, 1500);
    return true;
  }
  function lookupError(values = {}) {
    if (!validLookup(values)) return false;
    cancelPendingLookup();
    lastLookup = '';
    track('lookup_error', values);
    return true;
  }
  function market(name, duration) {
    if (!enabled || !commerce.has(name) || operator) return;
    const data = {page_location:location.pathname.startsWith('/plates/') ? location.origin + '/plates/' : cleanLocation};
    if (Number.isFinite(duration)) data.duration_ms = Math.max(0, Math.min(60000, Math.round(duration)));
    try { window.gtag('event', name, data); } catch {} // Tracking must never block a purchase.
  }
  // Measure the eligible control itself, separately from the rendered panel.
  // Callers disconnect before replacing a card or result rows.
  function observeUnlock(control, surface, deadline, seen = new Set(), key = surface) {
    if (!enabled || !control || !Number.isFinite(deadline)) return () => {};
    const current = () => control.isConnected && !document.hidden && Date.now() < deadline;
    let observer;
    function impression() {
      if (!current() || seen.has(key)) return;
      seen.add(key);
      market('unlock_' + surface + '_view');
      observer?.disconnect();
    }
    function clicked(event) {
      if (event.defaultPrevented || !current()) return;
      impression();
      market('unlock_' + surface + '_click');
    }
    // A keyboard activation also establishes exposure, even before an observer callback.
    control.addEventListener('click', clicked);
    if (!seen.has(key) && typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting && entry.intersectionRatio >= 0.5)) impression();
      }, {threshold: 0.5});
      observer.observe(control);
    }
    return () => {
      observer?.disconnect();
      control.removeEventListener('click', clicked);
    };
  }

  function offerGroup() {
    if (!enabled) return null;
    try {
      const key = 'platehk.offer.v1';
      const saved = localStorage.getItem(key);
      if (saved === 'base' || saved === 'support') return saved;
      const group = Math.random() < 0.5 ? 'base' : 'support';
      localStorage.setItem(key, group);
      return localStorage.getItem(key) === group ? group : null;
    } catch { return null; }
  }
  window.PlateAnalytics = {track, lookup, lookupError, offerOutcome, market, observeUnlock, offerGroup};
  if (!enabled) return;
  window.dataLayer = window.dataLayer || [];
  window.gtag = function(){window.dataLayer.push(arguments);};
  let referrer='';
  try {const u=new URL(document.referrer);referrer=u.origin+u.pathname;} catch {}
  const campaign = {};
  const parameters = new URLSearchParams(location.search);
  for (const [parameter,field] of [['utm_source','campaign_source'],['utm_medium','campaign_medium'],['utm_campaign','campaign_name']]) {
    const value = parameters.get(parameter) || '';
    if (/^[a-z][a-z0-9_.-]{0,59}$/i.test(value)) campaign[field] = value;
  }
  // Partial/invalid tags must not create a misleading campaign attribution.
  if (!campaign.campaign_source || !campaign.campaign_medium) {
    for (const field of Object.keys(campaign)) delete campaign[field];
  }
  window.gtag('js', new Date());
  window.gtag('config','G-8N8TVEGQHM',{send_page_view:false,page_location:cleanLocation,page_referrer:referrer,allow_google_signals:false,allow_ad_personalization_signals:false,...campaign});
  window.gtag('event','page_view',{page_location:cleanLocation,page_referrer:referrer});
  const script=document.createElement('script');
  script.async=true;script.src='https://www.googletagmanager.com/gtag/js?id=G-8N8TVEGQHM';
  document.head.appendChild(script);
  window.plateAeoBeforeSend = (type, payload) => {
    if (type !== 'event' || !payload || (payload.name && payload.name !== aeoGoal)) return null;
    const {website, hostname, screen, language, name} = payload;
    const section = location.pathname.split('/')[1]?.replace(/\.html$/, '');
    const url = location.origin + (aeoSections.has(section) ? '/' + section : '/');
    let referrer;
    try {
      const source = new URL(payload.referrer);
      if (['https:','http:'].includes(source.protocol) && source.origin !== location.origin) {
        referrer = source.origin + '/';
      }
    } catch {}
    return {website, hostname, screen, language, name, url, referrer,
      tag: navigator.webdriver === true ? 'aeo_operator_qualification' : 'platehk_first_party'};
  };
  const aeoScript = document.createElement('script');
  aeoScript.async = true;
  aeoScript.src = 'https://aeo.io/script.js';
  Object.assign(aeoScript.dataset, {
    websiteId:'2d30dec6-92ea-4376-bfc3-0f464a503731',
    domains:'plate.hk,www.plate.hk',
    beforeSend:'plateAeoBeforeSend',
    doNotTrack:'true',
    excludeSearch:'true',
    excludeHash:'true',
  });
  aeoScript.onload = () => {
    if (typeof window.umami?.track !== 'function') return;
    aeoTracker = window.umami;
    for (let index = 0; index < pendingAeoMatches; index++) aeoTracker.track(aeoGoal);
    pendingAeoMatches = 0;
  };
  document.head.appendChild(aeoScript);
  document.addEventListener('input', event => {
    if (event.target.matches?.('#q,#dataset,#issue,#matchMode,.ux-browser input,.ux-browser select')) {
      cancelPendingLookup();
      settled = ''; supply = null;
      lastLookup = '';
    }
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.target.matches?.('#q,.ux-browser input')) flushLookup();
  });
  document.addEventListener('focusout', event => {
    if (event.target.matches?.('#q,.ux-browser input')) flushLookup();
  });
  document.addEventListener('click',event=>{
    const link=event.target.closest?.('a[href]');if(!link)return;
    try {const u=new URL(link.href); if (['www.td.gov.hk','www.gov.hk','www.1823.gov.hk','e-auction.td.gov.hk'].includes(u.hostname)) track('official_link',{source_domain:u.hostname});}catch{}
  });
})();
