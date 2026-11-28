/* Homepage composition: existing search/data logic remains the source of state. */
(() => {
  const { I18N, resultSort } = window.PLATE_INDEX_CONFIG;
  const controls = document.querySelector('.controls');
  const filters = document.querySelector('.record-filters');
  const actions = document.querySelector('.control-actions');
  const filterScope = document.querySelector('#filterScope');
  const filterDescription = () => {
    if (!filterScope) return;
    const english = document.documentElement.lang === 'en';
    const dataset = document.querySelector('#dataset')?.selectedOptions[0]?.textContent;
    const issue = document.querySelector('#issue')?.value ? (english ? 'Selected round' : '已選期數') : '';
    const mode = document.querySelector('#sort')?.value;
    const option = resultSort.options.find(({ value }) => value === mode);
    const sort = option && I18N[english ? 'en' : 'zh'][option.summary];
    filterScope.textContent = [dataset, issue, sort].filter(Boolean).join(' · ');
  };
  const small = matchMedia('(max-width: 760px)');
  if (filters && actions && controls) {
    const filterLayout = () => {
      filters.open = !small.matches;
      if (small.matches) controls.insertBefore(actions, filters);
      else controls.append(actions);
    };
    filterLayout();
    small.addEventListener('change', filterLayout);
  }
  for (const select of document.querySelectorAll('.controls select')) {
    const title = () => {
      select.title = select.selectedOptions[0]?.textContent || '';
      filterDescription();
    };
    select.addEventListener('change', title);
    new MutationObserver(title).observe(select, { childList: true, subtree: true });
    title();
  }

  function updateRecordLabels() {
    const english = document.documentElement.lang === 'en';
    document.querySelector('.record-pane')?.setAttribute('aria-label', english ? 'Auction records' : '拍賣紀錄');
    document.querySelector('#resultsTableWrap')?.setAttribute('aria-label', english ? 'Plate auction records' : '車牌拍賣紀錄');
    filterDescription();
  }
  updateRecordLabels();
  new MutationObserver(updateRecordLabels).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });

})();
