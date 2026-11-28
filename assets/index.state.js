window.createPlateIndexStateFlow = function createPlateIndexStateFlow({
  resultSort,
  normalizePlate,
  normalizePlateInput,
  qEl,
  matchModeEl,
  datasetEl,
  issueEl,
  sortEl,
  langZhEl,
  langEnEl,
  resetEl,
  searchHistoryEl,
  getCurrentLang,
  setCurrentLang,
  getCurrentDataset,
  cancelActiveFilterRequest,
  onError,
}) {
  const { defaultValue: defaultSort, options: sortOptions } = resultSort;
  let searchDebounceTimer = null;

  function clearSearchDebounce() {
    if (searchDebounceTimer === null) return;
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = null;
  }

  function buildStateSearch({ dataset, issue, q, sort, lang } = {}) {
    const params = new URLSearchParams();
    const nextLang = lang || getCurrentLang();
    const nextDataset = dataset || getCurrentDataset() || "all";
    const nextIssue = issue != null ? issue : (issueEl.value || "");
    const nextQuery = q != null ? normalizePlate(q) : normalizePlate(qEl.value);
    const nextSort = sort || sortEl.value || defaultSort;
    if (nextLang === "zh" || nextLang === "en") params.set("lang", nextLang);
    if (nextDataset && nextDataset !== "all") params.set("d", nextDataset);
    if (nextIssue) params.set("issue", nextIssue);
    if (nextQuery) { params.set("q", nextQuery); params.set("mode", matchModeEl.value === "exact" ? "exact" : "contains"); }
    if (nextSort !== defaultSort) params.set("sort", nextSort);
    return params.toString();
  }

  function updateUrlState(nextState = {}) {
    if (location.protocol === "file:") return;
    const search = buildStateSearch(nextState);
    const next = search ? `${location.pathname}?${search}` : location.pathname;
    history.replaceState({}, "", next);
  }

  function parseInitialState() {
    const params = new URLSearchParams(location.search);
    const lang = params.get("lang");
    const [dataset, issue] = window.PlateAuctionDatasets.canonicalIssue(params.get("d") || "all", params.get("issue") || "");
    const q = normalizePlate(params.get("q") || "");
    const sort = params.get("sort");
    return {
      lang: lang === "en" || lang === "zh" ? lang : "",
      dataset,
      issue,
      q,
      mode: params.get("mode") === "exact" ? "exact" : "contains",
      sort: sortOptions.some(({ value }) => value === sort) ? sort : defaultSort,
    };
  }

  function runFilterRefresh(applyFilters, { resetPage = true, nextUrlState } = {}) {
    clearSearchDebounce();
    updateUrlState(nextUrlState);
    return applyFilters({ resetPage }).catch((err) => {
      onError(err);
    });
  }

  function bindControlEvents({
    applyFilters,
    switchDataset,
    applyLanguage,
    syncResultHeadings,
    clearSearchHistory,
    renderSearchAssist,
    getRenderedTotalCount,
  }) {
    searchHistoryEl.addEventListener("click", (ev) => {
      const clearBtn = ev.target.closest("[data-history-clear]");
      if (clearBtn) {
        ev.preventDefault();
        clearSearchHistory();
        renderSearchAssist({
          totalCount: getRenderedTotalCount(),
          selectedIssue: issueEl.value || "",
          q: normalizePlate(qEl.value),
        });
        return;
      }
      const historyBtn = ev.target.closest("[data-history-query]");
      if (!historyBtn) return;
      ev.preventDefault();
      qEl.value = historyBtn.getAttribute("data-history-query") || "";
      runFilterRefresh(applyFilters);
    });

    qEl.addEventListener("input", () => {
      const normalized = normalizePlateInput(qEl.value);
      if (normalized !== qEl.value) qEl.value = normalized;
      clearSearchDebounce();
      cancelActiveFilterRequest();
      searchDebounceTimer = setTimeout(() => {
        searchDebounceTimer = null;
        runFilterRefresh(applyFilters);
      }, 250);
    });

    for (const control of [matchModeEl, issueEl]) {
      control.addEventListener("change", () => runFilterRefresh(applyFilters));
    }
    sortEl.addEventListener("change", () => {
      syncResultHeadings();
      runFilterRefresh(applyFilters);
    });

    datasetEl.addEventListener("change", () => {
      clearSearchDebounce();
      switchDataset(datasetEl.value).catch((err) => {
        onError(err);
      });
    });

    function setLang(newLang) {
      if (newLang !== "en" && newLang !== "zh") return;
      if (getCurrentLang() === newLang) return;
      const resetPage = searchDebounceTimer !== null;
      setCurrentLang(newLang);
      applyLanguage();
      runFilterRefresh(applyFilters, { resetPage, nextUrlState: { lang: newLang } });
    }

    langZhEl.addEventListener("click", () => setLang("zh"));
    langEnEl.addEventListener("click", () => setLang("en"));

    resetEl.addEventListener("click", () => {
      qEl.value = "";
      matchModeEl.value = "contains";
      issueEl.value = "";
      sortEl.value = defaultSort;
      sortEl.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  return {
    clearSearchDebounce,
    buildStateSearch,
    updateUrlState,
    parseInitialState,
    bindControlEvents,
  };
};
