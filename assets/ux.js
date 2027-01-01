(() => {
  const language = () => document.documentElement.lang === 'en' ? 'en' : 'zh';
  const text = (zh, en) => language() === 'en' ? en : zh;
  const make = (tag, value, className) => { const el=document.createElement(tag); if(value!=null)el.textContent=value;if(className)el.className=className;return el; };
  const href = path => {const url=new URL(path,location.origin);url.searchParams.set('lang',language());return url.pathname+url.search+url.hash;};
  const link = (label,path) => {const el=make('a',label);el.href=path;return el;};

  function lookupShortcuts() {
    const page = document.body.dataset.decisionPage;
    if (!document.body.classList.contains('data-browser') &&
        !['prices', 'plate', 'discover', 'availability'].includes(page)) return;
    const existing = document.querySelector('.search-task-links, .decision-actions[aria-label="Decision tools"], .lookup-shortcuts');
    if (!existing) return;
    const nav = make('nav', null, 'lookup-shortcuts');
    nav.setAttribute('aria-label', text('車牌查詢方式', 'Plate lookup options'));
    for (const [key, path, zh, en] of [
      ['prices', '/prices.html', '查歷史成交', 'Exact history'],
      ['listings', '/listings.html', '現時放售', 'Current listings'],
      ['discover', '/discover.html', '按預算找牌', 'Browse by budget'],
      ['availability', '/availability.html', '官方可用號碼', 'Official availability'],
    ]) {
      const anchor = link(text(zh, en), href(path));
      if (page === 'discover' && key === 'discover') anchor.textContent = text('拍賣紀錄','Auction history');
      if (page === 'discover' && key === 'listings') anchor.textContent = text('現時放售','For sale now');
      if (page === key || (key === 'prices' && page === 'plate')) {
        anchor.setAttribute('aria-current', page === 'plate' ? 'location' : 'page');
      }
      nav.append(anchor);
    }
    existing.replaceWith(nav);
  }

  lookupShortcuts();
  new MutationObserver(lookupShortcuts).observe(document.documentElement, {
    attributes: true, attributeFilter: ['lang'],
  });
  const rootQuery=document.querySelector('#q');
  if(rootQuery){
    const shelf=document.querySelector('#homeShelf');const intro=document.querySelector('#intro');const first=shelf||intro;
    if(first){const details=make('details',null,'ux-secondary');details.append(make('summary',text('日程與資料集說明','Calendar and dataset guide')));first.before(details);for(const el of [shelf,intro])if(el)details.append(el);}
    const assist=document.querySelector('#searchAssist');
    const updated=document.querySelector('#updatedAt');
    const compact=matchMedia('(max-width: 760px)');
    const extras=make('details',null,'lookup-extras');
    extras.append(make('summary'));
    const locations=[assist,updated].filter(Boolean).map(node=>[node,node.parentNode,node.nextSibling]);
    if(assist) assist.before(extras);
    const arrange=()=>{
      extras.hidden=!compact.matches;
      for(const [node,parent,next] of locations) {
        if(compact.matches) extras.append(node);
        else parent.insertBefore(node,next);
      }
    };
    arrange();
    compact.addEventListener('change',arrange);
    const translateExtras=()=>{extras.firstChild.textContent=text('最近搜尋與更新日期','Recent searches and updates');};
    translateExtras();
    new MutationObserver(translateExtras).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
    const history=document.querySelector('#searchHistory');if(history)history.addEventListener('click',event=>{if(event.target.closest('[data-history-more]'))history.classList.toggle('ux-history-expanded');});
    const copyMatch=()=>{const summary=document.querySelector('.ux-secondary > summary');if(summary)summary.textContent=text('日程與資料集說明','Calendar and dataset guide');const label=document.querySelector('.ux-match-mode');if(!label)return;label.firstChild.textContent=text('比對 ','Match ');label.querySelector('[value=exact]').textContent=text('完全相同','Exact match');label.querySelector('[value=contains]').textContent=text('部分符合','Partial match');};copyMatch();for(const button of document.querySelectorAll('#langZh,#langEn'))button.addEventListener('click',()=>setTimeout(copyMatch,0));
  }

  function tableBrowser(table) {
    const rows=[...table.tBodies[0]?.rows||[]];if(rows.length<25)return;
    const toolbar=make('div',null,'ux-browser');const label=make('label',text('在本場找車牌','Find a plate in this round'));const query=make('input');query.type='search';label.append(query);toolbar.append(label);
    const outcomes=make('label',text('本場結果','Round outcome'));const status=make('select');for(const [value,zh,en] of [['','全部','All'],['sold','拍賣售出','Sold'],['unsold','未售出','Unsold'],['fee','特別費用分配','Special-fee allocations']]){const option=make('option',text(zh,en));option.value=value;status.append(option);}outcomes.append(status);toolbar.append(outcomes);
    const wrap=table.closest('.auction-table-wrap');wrap.before(toolbar);table.classList.add('ux-browsable');
    const pager=make('div',null,'ux-pager');const previous=make('button',text('上一頁','Previous'));const next=make('button',text('下一頁','Next'));previous.type=next.type='button';const count=make('span');count.setAttribute('role','status');pager.append(previous,count,next);wrap.after(pager);
    let page=1;
    const normalized=value=>String(value||'').normalize('NFKC').toUpperCase().replace(/\s/g,'');
    const outcome=row=>/未售出|unsold|U\/S/i.test(row.cells[1]?.textContent)?'unsold':/特別費用|special/i.test(row.cells[1]?.textContent)?'fee':'sold';
    function render(){const term=normalized(query.value);const matches=rows.filter(row=>normalized(row.cells[0]?.textContent).includes(term)&&(!status.value||outcome(row)===status.value));const pages=Math.max(1,Math.ceil(matches.length/25));page=Math.min(page,pages);const visible=new Set(matches.slice((page-1)*25,page*25));for(const row of rows)row.hidden=!visible.has(row);count.textContent=text(`${matches.length} / ${rows.length} 個號碼 · 第 ${page}/${pages} 頁`,`${matches.length} of ${rows.length} marks · page ${page}/${pages}`);previous.disabled=page===1;next.disabled=page===pages;}
    for(const control of [query,status])control.addEventListener('input',()=>{page=1;render();const term=normalized(query.value);const matches=rows.filter(row=>normalized(row.cells[0]?.textContent).includes(term)&&(!status.value||outcome(row)===status.value));window.PlateAnalytics?.lookup?.({plate:term,result_count:matches.length,exact_match:matches.some(row=>normalized(row.cells[0]?.textContent).replace(/\*$/,'')===term),dataset:document.body.dataset.auctionDataset,issue:document.body.dataset.auctionStart,action:'round_lookup',page_number:1,match_mode:'contains',outcome_filter:status.value||'all'});});previous.onclick=()=>{page--;render();};next.onclick=()=>{page++;render();};render();const revealHash=()=>{let id;try{id=decodeURIComponent(location.hash.slice(1));}catch{return;}const target=rows.find(row=>row.id===id);if(!target)return;query.value='';status.value='';page=Math.floor(rows.indexOf(target)/25)+1;render();const position=()=>{
      if (target.hidden || !target.matches(':target')) return;
      const header=table.tHead.getBoundingClientRect().height;
      const available=wrap.clientHeight-header;
      const row=target.getBoundingClientRect();
      wrap.scrollTop+=row.top-wrap.getBoundingClientRect().top-header-Math.max(0,(available-row.height)/2);
      target.scrollIntoView({block:'nearest',inline:'nearest'});
    };
    requestAnimationFrame(position);
    };
    addEventListener('hashchange',revealHash);
    if(document.readyState==='complete') revealHash();
    else addEventListener('load',()=>requestAnimationFrame(revealHash),{once:true});
    if (!document.querySelector('.round-navigation')) {
      const jump = link(text('跳至完整結果', 'Jump to complete results'), '#complete-results');
      jump.className = 'ux-jump';
      document.querySelector('.auction-summary')?.after(jump);
    }
  }
  for(const table of document.querySelectorAll('.auction-table-wrap table'))tableBrowser(table);
  const rounds=document.querySelector('.auction-rounds:not([data-series])');if(rounds){const label=make('label',text('拍賣類型','Auction type'));label.className='ux-browser';const select=make('select');for(const [value,zh,en] of [['','全部已核對場次','All verified rounds'],['pvrm','自訂車牌','Personalized'],['tvrm_physical','傳統實體拍賣','Traditional physical'],['tvrm_eauction','拍牌易','Online']]){const option=make('option',text(zh,en));option.value=value;select.append(option);}label.append(select);rounds.before(label);select.onchange=()=>{for(const round of rounds.children)round.hidden=Boolean(select.value)&&!round.querySelector('a').getAttribute('href').includes('/'+select.value+'-');};}
  if(document.body.classList.contains('auction-page')&&language()==='en'){for(const anchor of document.querySelectorAll('main a[href]')){const url=new URL(anchor.href);if(!url.hash&&!anchor.closest('table')&&/CH(?:I(?:N)?)?\.pdf$/i.test(decodeURIComponent(url.pathname)))anchor.append(' (Chinese PDF)');}}
  if(location.pathname.includes('tvrm_eauction-')){const start=document.body.dataset.auctionStart,end=document.body.dataset.auctionEnd;if(start&&end&&start.slice(0,7)===end.slice(0,7)){const month=new Intl.DateTimeFormat(language()==='en'?'en-HK':'zh-HK',{month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(start+'T00:00:00Z'));document.querySelector('main h1').textContent=text(`拍牌易結果 · ${month}${Number(start.slice(8))}–${Number(end.slice(8))}日`,`Online auction results · ${Number(start.slice(8))}–${Number(end.slice(8))} ${month}`);}}

  const directory=document.querySelector('.directory-wrap');
  if(directory){
    const sections=[...directory.querySelectorAll('section')];const items=[...directory.querySelectorAll('.directory-list li')];const controls=make('div',null,'ux-browser');
    const label=make('label',text('找車牌','Find a plate'));const query=make('input');query.type='search';label.append(query);const categoryLabel=make('label',text('號碼類型','Plate category'));const category=make('select');const all=make('option',text('全部類型','All categories'));all.value='';category.append(all);for(const section of sections){const option=make('option',section.querySelector('h2').textContent);option.value=section.id;category.append(option);}categoryLabel.append(category);const count=make('span');count.setAttribute('role','status');controls.append(label,categoryLabel,count);directory.querySelector('h1').after(controls);
    const jump=make('nav',null,'ux-category-jumps');jump.setAttribute('aria-label',text('跳至類型','Jump to category'));for(const section of sections)jump.append(link(section.querySelector('h2').textContent,'#'+section.id));controls.after(jump);
    let limit=40;const more=make('button');more.type='button';const empty=make('p',null,'ux-directory-empty');directory.append(empty,more);
    const normalize=value=>String(value).normalize('NFKC').toUpperCase().replace(/\s/g,'');
    function render(){const term=normalize(query.value);const matches=items.filter(item=>normalize(item.querySelector('a').textContent).includes(term)&&(!category.value||item.closest('section').id===category.value));const visible=new Set(matches.slice(0,limit));for(const item of items)item.hidden=!visible.has(item);for(const section of sections)section.hidden=![...section.querySelectorAll('li')].some(item=>!item.hidden);count.textContent=text(`顯示 ${Math.min(limit,matches.length)} / ${matches.length} 個車牌`,`Showing ${Math.min(limit,matches.length)} of ${matches.length} plates`);empty.replaceChildren();empty.hidden=matches.length>0;if(!matches.length)empty.append(document.createTextNode(text('沒有符合的精選頁面。','No matching featured page. ')),link(text('搜尋完整歷史資料庫','Search the complete history database'),href('/?q='+encodeURIComponent(query.value))));more.hidden=limit>=matches.length;more.textContent=text('顯示更多車牌','Load more plates');}
    query.oninput=category.onchange=()=>{limit=40;render();};more.onclick=()=>{limit+=40;render();};
    for(const anchor of jump.querySelectorAll('a'))anchor.addEventListener('click',()=>{category.value=anchor.hash.slice(1);limit=40;render();});render();
  }

  const popular=document.querySelector('#popularGrid');
  if(popular){const label=make('label',text('排序','Sort'));const sort=make('select');for(const [value,zh,en] of [['notable','精選排序','Notable order'],['plate','車牌 A–Z','Plate A–Z'],['price','拍賣售出金額由高至低','Auction sales, highest first']]){const option=make('option',text(zh,en));option.value=value;sort.append(option);}label.append(sort);label.className='ux-sort';const input=document.querySelector('#popularQuery');(input?.closest('label')||input)?.after(label);const cards=[...popular.children];sort.onchange=()=>{const ordered=[...cards];if(sort.value==='plate')ordered.sort((a,b)=>a.querySelector('.plate').textContent.localeCompare(b.querySelector('.plate').textContent));if(sort.value==='price')ordered.sort((a,b)=>Number(b.dataset.saleHkd)-Number(a.dataset.saleHkd));for(const card of ordered)popular.append(card);document.querySelector('#popularQuery').dispatchEvent(new Event('input'));};}

  const staticHero=location.pathname.match(/^\/plates\/[A-Z0-9]+\.html$/)?document.querySelector('main .hero'):null;
  if(staticHero){const source=document.querySelector('main .responsive-table a[href*="td.gov.hk"]');if(source)staticHero.querySelector('.actions')?.append(link(text('核對官方來源','Check official source'),source.href));const metrics=staticHero.querySelectorAll('.metric');if(Number(metrics[1]?.querySelector('.v')?.textContent)===1)staticHero.classList.add('ux-single-record');const questions=[...document.querySelectorAll('.answer-list > div, .faq-item')];for(const item of questions){const heading=item.querySelector('h3,strong');if(!heading)continue;const details=make('details');details.append(make('summary',heading.textContent));while(heading.nextSibling)details.append(heading.nextSibling);item.replaceChildren(details);}}

  function documentContents() {
    const page=document.body.dataset.infoPage; if(!['about','api','mcp','terms','privacy','availability'].includes(page))return;
    const main=document.querySelector('main');const headings=[...main.querySelectorAll('h2')].filter(el=>el.getClientRects().length);if(headings.length<2)return;
    const details=make('details',null,'ux-contents');details.append(make('summary',text('本頁內容','On this page')));const nav=make('nav');nav.setAttribute('aria-label',text('章節導覽','Section navigation'));
    headings.forEach((heading,index)=>{heading.id||=`section-${index+1}`;if(page==='privacy'&&/相機|camera/i.test(heading.textContent))heading.id='camera-uploads';nav.append(link(heading.textContent,'#'+heading.id));});details.append(nav);main.querySelector('h1:not([hidden])')?.after(details);
    if(page==='privacy'){const note=make('p',text('快速查閱：相機影像處理、本機清單與分析資料。完整政策及資料處理詳情見以下章節。','Find camera processing, browser-local shortlist storage and analytics details below. The complete policy and processing terms remain in the following sections.'),'ux-policy-summary');details.after(note);}
    if(page==='terms'){details.after(make('p',text('快速查閱：官方資料來源、服務範圍、實驗功能及聯絡方式。以下保留完整使用條款。','Find official sources, service scope, experimental features and contact information. The complete terms remain below.'),'ux-policy-summary'));}
    if(page==='about')details.after(make('p',text('來源資料列包括重複的工作簿紀錄；「全部車牌」搜尋會移除已識別的跨資料集重疊。兩個筆數代表不同範圍，並非更新時間差異。','Raw source rows include overlapping workbook records. All Plates search removes identified cross-dataset duplicates. The two counts describe different scopes, not different refresh times.'),'ux-count-explanation'));
    for(const pre of main.querySelectorAll('pre')){const copy=make('button',text('複製範例','Copy example'));copy.type='button';copy.className='ux-copy';copy.onclick=async()=>{try{await navigator.clipboard.writeText(pre.textContent);copy.textContent=text('已複製','Copied');}catch{copy.textContent=text('請選取範例文字複製','Select the example text to copy');}};pre.before(copy);}
    if(page==='mcp'){const setup=make('section',null,'ux-setup');setup.append(make('h2',text('連接 Plate.hk','Connect to Plate.hk')),make('p',text('1. 在支援 MCP 的工具新增 HTTP 連線。2. 使用以下唯讀端點。3. 列出工具後選擇 platehk_search。公開車牌資料不需要登入。','1. Add an HTTP connection in an MCP-capable client. 2. Use the read-only endpoint below. 3. List tools and choose platehk_search. Public plate data does not require sign-in.')),make('code','https://plate.hk/mcp'));details.after(setup);}
    if(page==='api'){const setup=make('section',null,'ux-setup');setup.append(make('h2',text('先試一次完整車牌查詢','Try an exact plate lookup')));const command="curl 'https://plate.hk/api/search?dataset=all&q=AA88&mode=exact&page_size=1'";const example=make('pre',command);const copy=make('button',text('複製查詢','Copy request'));copy.type='button';copy.className='ux-copy';copy.onclick=async()=>{try{await navigator.clipboard.writeText(command);copy.textContent=text('已複製','Copied');}catch{copy.textContent=text('請選取查詢文字複製','Select the request text to copy');}};setup.append(copy,example,make('p',text('縮略歷史回應例子；成交日期不是資料更新日期。','Abbreviated historical response example; the sale date is not the data refresh date.')),make('pre',JSON.stringify({q:'AA88',total:1,rows:[{single_line:'AA 88',amount_hkd:1150000,auction_date:'2019-02-24'}]},null,2)));details.after(setup);}
    if(page==='availability')for(const anchor of main.querySelectorAll('a[href]')){const url=new URL(anchor.href);if(url.protocol==='https:'&&/^(?:www\.)?(?:td\.gov\.hk|gov\.hk|1823\.gov\.hk)$/.test(url.hostname)){anchor.classList.add('ux-official-service');anchor.append(' ↗');}}
  }
  documentContents();
  // Overflowing code examples must be reachable for keyboard scrolling.
  for (const pre of document.querySelectorAll('main pre')) {
    pre.tabIndex = 0;
    // WebKit focuses these regions but does not natively scroll them on arrows.
    pre.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          !['ArrowLeft', 'ArrowRight'].includes(event.key) || pre.scrollWidth <= pre.clientWidth) return;
      const previous = pre.scrollLeft;
      pre.scrollLeft += event.key === 'ArrowRight' ? 40 : -40;
      if (pre.scrollLeft !== previous) event.preventDefault();
    });
  }

  const priceForm=document.querySelector('body[data-decision-page="prices"] [data-query-form]');
  if (priceForm) {
    const examples = make('nav', null, 'decision-actions');
    examples.setAttribute('aria-label', text('車牌例子', 'Plate examples'));
    for (const plate of ['AA88', '1314', '88']) examples.append(link(plate, href(`/plate.html?q=${plate}`)));
    priceForm.after(examples);
  }

  for(const nav of document.querySelectorAll('.decision-actions'))for(const anchor of nav.querySelectorAll('a'))if(new URL(anchor.href).pathname===location.pathname)anchor.remove();
  for(const heading of document.querySelectorAll('.decision-event [data-lang-only]'))if(!heading.children.length)heading.textContent=heading.textContent.replace(/\s*\(\d+\s*KB\)\s*,?/gi,'');
  const calendar=document.querySelector('body[data-decision-page="auctions"] main');if(calendar){const upcoming=[...calendar.querySelectorAll('.decision-event')];const archive=calendar.querySelector('.auction-results-link');if(archive&&upcoming.length)calendar.append(archive);}

  const manual=document.querySelector('#manualInput');if(manual){const label=document.querySelector('#manualLabel')||make('label',text('修正或輸入車牌號碼','Correct or enter the plate number'));label.htmlFor='manualInput';label.className='ux-manual-label';if(!label.isConnected)manual.before(label);manual.setAttribute('aria-label',label.textContent);const privacy=link(text('影像與私隱說明','Image processing and privacy'),href('/privacy.html#camera-uploads'));privacy.className='ux-camera-privacy';manual.closest('section,article,div')?.append(privacy);}
})();
