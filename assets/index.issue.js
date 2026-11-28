window.createPlateIndexIssueFlow = function createPlateIndexIssueFlow({
  t,
  escapeHtml,
  normalizePlate,
  sourceLinks,
  datasetLabelForKey,
  issueLabelForDate,
  loadIssue,
  loadDataset,
  applyLanguage,
  applyFilters,
  buildIssueOptions,
  getIssueMeta,
  buildStateSearch,
  updateUrlState,
  clearSearchDebounce,
  qEl,
  datasetEl,
  issueEl,
  statusEl,
  issuePanelEl,
  issueTotalEl,
  getCurrentDataset,
  getIssueDatesDesc,
  getAuctionMeta,
  getIssueRows,
  getIssueResult,
  resetResultsPage,
}) {
  let proceedsView = null;

  function currentIssueIndex(selectedIssue) {
    return getIssueDatesDesc().indexOf(selectedIssue);
  }

  function formatProceeds(amount) {
    return amount === null ? "HK$-" : `HK$${amount.toLocaleString("en-HK")}`;
  }

  function calculateProceeds(rows) {
    let total = 0;
    let hasAmount = false;
    for (const row of rows) {
      const storedAmount = row.amount_hkd;
      if (storedAmount == null) continue;
      const amount = Number(storedAmount);
      if (!Number.isFinite(amount)) return null;
      total += amount;
      hasAmount = true;
    }
    return hasAmount && Number.isFinite(total) ? total : null;
  }

  function issueProceeds(meta, rows) {
    if (meta?.total_sale_proceeds_hkd != null) {
      const amount = Number(meta.total_sale_proceeds_hkd);
      return Number.isFinite(amount) ? { amount, kind: "published" } : { amount: null, kind: "unavailable" };
    }
    if (!rows && meta) return { amount: null, kind: "pending" };
    const amount = calculateProceeds(rows || []);
    return { amount, kind: amount === null ? "unavailable" : "computed" };
  }

  function renderProceeds(view) {
    if (!view?.meta) {
      issueTotalEl.textContent = "";
      return;
    }
    let label = t("totalProceedsLabel");
    if (view.dataset === "tvrm_physical") label = t("totalProceedsLabelPhysical");
    if (view.dataset === "tvrm_eauction") label = t("totalProceedsLabelEauction");
    if (view.dataset === "tvrm_legacy") label = t("totalProceedsLabelLegacy");
    const { amount, kind } = view.proceeds;
    if (amount === null) {
      const status = kind === "pending" ? t("totalProceedsCalculating") : t("totalProceedsUnavailable");
      issueTotalEl.textContent = `${label}：${status}`;
      return;
    }
    const { href, kind: sourceKind } = view.source;
    const linkText = t(sourceKind === "workbook" ? "fromSourceFile" : "fromPdf");
    const link = href ? ` <a href="${escapeHtml(href)}" target="_blank" rel="noopener">${escapeHtml(linkText)}</a>` : "";
    const suffix = kind === "computed" ? ` ${escapeHtml(t("totalProceedsComputed"))}` : "";
    issueTotalEl.innerHTML = `${escapeHtml(label)}：<strong>${formatProceeds(amount)}</strong>${suffix}${link}`;
  }

  function publishIssueView(view) {
    proceedsView = view;
    renderProceeds(view);
    renderIssuePanel({ selectedIssue: view?.issue || "" });
  }

  async function resolveIssueProceeds(pending) {
    const rows = await loadIssue(pending.issue).catch(() => []);
    if (proceedsView !== pending || pending.dataset !== getCurrentDataset() || pending.issue !== issueEl.value) return;
    publishIssueView({ ...pending, proceeds: issueProceeds(pending.meta, rows) });
  }

  function updateIssueView(selectedIssue = "") {
    if (!selectedIssue) {
      publishIssueView(null);
      return;
    }
    const dataset = getCurrentDataset();
    const meta = getAuctionMeta(selectedIssue);
    const view = {
      dataset, issue: selectedIssue, meta, source: sourceLinks.forIssue(meta),
      proceeds: issueProceeds(meta, getIssueRows(selectedIssue)),
    };
    publishIssueView(view);
    if (view.proceeds.kind === "pending") resolveIssueProceeds(view);
  }

  function issueSummaryText(selectedIssue, totalCount, q = "") {
    if (!selectedIssue) return "";
    const label = issueLabelForDate(selectedIssue);
    if (q) return t("issuePanelSummaryFiltered")(q, Number(totalCount || 0).toLocaleString());
    if (getCurrentDataset() === "tvrm_legacy") return t("issuePanelSummaryLegacy")(label);
    return t("issuePanelSummaryIssue")(label, datasetLabelForKey(getCurrentDataset()));
  }

  function issueViewHref(issueKey = "", datasetKey = getCurrentDataset()) {
    const search = buildStateSearch({ dataset: datasetKey, issue: issueKey || "", q: "", sort: "amount_desc" });
    return search ? `${location.pathname}?${search}` : location.pathname;
  }

  async function copyIssueLink(selectedIssue) {
    const href = new URL(issueViewHref(selectedIssue), location.href).toString();
    try {
      await navigator.clipboard.writeText(href);
      statusEl.textContent = t("issuePanelCopied");
    } catch {
      statusEl.textContent = href;
    }
  }

  function renderIssuePanel({ selectedIssue = "" } = {}) {
    if (!selectedIssue || getCurrentDataset() === "all") {
      document.body.classList.remove("issue-mode-active");
      issuePanelEl.hidden = true;
      issuePanelEl.innerHTML = "";
      return;
    }
    document.body.classList.add("issue-mode-active");
    const issueDatesDesc = getIssueDatesDesc();
    const idx = currentIssueIndex(selectedIssue);
    const prevIssue = idx >= 0 && idx + 1 < issueDatesDesc.length ? issueDatesDesc[idx + 1] : "";
    const nextIssue = idx > 0 ? issueDatesDesc[idx - 1] : "";
    const label = issueLabelForDate(selectedIssue);
    const currentDataset = getCurrentDataset();
    const q = normalizePlate(qEl.value);
    const committed = getIssueResult();
    const result = committed?.dataset === currentDataset && committed.issue === selectedIssue && committed.q === q
      ? committed
      : null;
    const rawIssueCount = Number(getIssueMeta(selectedIssue)?.count ?? result?.total ?? 0);
    const issueCount = rawIssueCount.toLocaleString();
    const visibleCount = result ? result.total.toLocaleString() : "-";
    const pageLabel = result ? `${result.page} / ${result.totalPages}` : "-";
    const currentView = proceedsView?.dataset === currentDataset && proceedsView.issue === selectedIssue
      ? proceedsView
      : null;
    const source = currentView?.source ?? sourceLinks.forIssue(getAuctionMeta(selectedIssue));
    const proceeds = currentView?.proceeds.amount ?? null;
    const badges = [
      currentDataset === "tvrm_legacy" ? t("issuePanelBadgeLegacy") : t("issuePanelBadgeIssue"),
      q ? t("issuePanelBadgeFiltered") : "",
    ].filter(Boolean);
    issuePanelEl.hidden = false;
    issuePanelEl.innerHTML = `
      <div class="issue-panel-head">
        <div>
          <div class="issue-kicker">${escapeHtml(t("issuePanelKicker"))}</div>
          <div class="issue-title">${escapeHtml(label)}</div>
          <div class="issue-subtitle">${escapeHtml(datasetLabelForKey(currentDataset))}</div>
          <div class="issue-summary">${escapeHtml(issueSummaryText(selectedIssue, result?.total ?? 0, result ? q : ""))}</div>
          <div class="issue-badges">
            ${badges.map((badge) => `<span class="badge">${escapeHtml(badge)}</span>`).join("")}
          </div>
        </div>
        <div class="issue-actions">
          ${source.href ? `<a class="issue-link-btn" href="${escapeHtml(source.href)}" target="_blank" rel="noopener">${escapeHtml(t("issuePanelSource"))}</a>` : ""}
          <button class="issue-link-btn" type="button" id="copyIssueLinkBtn">${escapeHtml(t("issuePanelShare"))}</button>
          <a class="issue-link-btn secondary" href="${issueViewHref("", currentDataset)}" id="issueBackLink">${escapeHtml(t("issuePanelBack"))}</a>
        </div>
      </div>
      <div class="issue-metrics">
        <div class="fact"><div class="k">${escapeHtml(t("issuePanelRows"))}</div><div class="v">${escapeHtml(issueCount)}</div></div>
        <div class="fact"><div class="k">${escapeHtml(t("issuePanelVisible"))}</div><div class="v">${escapeHtml(visibleCount)}</div></div>
        <div class="fact"><div class="k">${escapeHtml(t("issuePanelPage"))}</div><div class="v">${escapeHtml(pageLabel)}</div></div>
        <div class="fact"><div class="k">${escapeHtml(t("issuePanelDataset"))}</div><div class="v">${escapeHtml(datasetLabelForKey(currentDataset))}</div></div>
        <div class="fact"><div class="k">${escapeHtml(t("issuePanelTotal"))}</div><div class="v">${escapeHtml(formatProceeds(proceeds))}</div></div>
      </div>
      <div class="issue-nav">
        <div class="issue-nav-group">
          ${prevIssue ? `<a class="issue-link-btn secondary" href="${issueViewHref(prevIssue, currentDataset)}" data-issue-nav="${escapeHtml(prevIssue)}">${escapeHtml(t("issuePanelPrev"))}</a>` : ""}
          ${nextIssue ? `<a class="issue-link-btn secondary" href="${issueViewHref(nextIssue, currentDataset)}" data-issue-nav="${escapeHtml(nextIssue)}">${escapeHtml(t("issuePanelNext"))}</a>` : ""}
        </div>
      </div>
    `;
    const copyBtn = document.getElementById("copyIssueLinkBtn");
    if (copyBtn) {
      copyBtn.addEventListener("click", () => {
        copyIssueLink(selectedIssue).catch(() => {});
      });
    }
  }

  function issueTargetForRow(row) {
    const datasetKey = row && row.dataset_key ? row.dataset_key : getCurrentDataset();
    const issueKey = row && row.auction_date ? String(row.auction_date) : "";
    if (!datasetKey || datasetKey === "all" || !issueKey) return null;
    return { datasetKey, issueKey };
  }

  function issueHrefForRow(row) {
    const target = issueTargetForRow(row);
    if (!target) return "#";
    const search = buildStateSearch({
      dataset: target.datasetKey,
      issue: target.issueKey,
      q: "",
    });
    return search ? `${location.pathname}?${search}` : location.pathname;
  }

  async function openIssueByKey(datasetKey, issueKey) {
    if (!datasetKey || !issueKey) return;
    clearSearchDebounce();
    qEl.value = "";
    resetResultsPage();
    statusEl.textContent = t("loading");
    if (getCurrentDataset() !== datasetKey) {
      datasetEl.value = datasetKey;
      if (!(await loadDataset(datasetKey))) return;
      applyLanguage();
    } else {
      buildIssueOptions();
    }
    issueEl.value = issueKey;
    updateIssueView(issueKey);
    updateUrlState({ dataset: datasetKey, issue: issueKey, q: "" });
    await applyFilters({ resetPage: true });
  }

  async function openIssueFromRow(row) {
    const target = issueTargetForRow(row);
    if (!target) return;
    await openIssueByKey(target.datasetKey, target.issueKey);
  }

  async function switchDataset(datasetKey, { preserveQuery = true } = {}) {
    clearSearchDebounce();
    statusEl.textContent = t("loading");
    datasetEl.value = datasetKey;
    if (!(await loadDataset(datasetKey))) return;
    applyLanguage();
    if (!preserveQuery) qEl.value = "";
    updateUrlState({ dataset: datasetKey, issue: "", q: preserveQuery ? normalizePlate(qEl.value) : "" });
    await applyFilters({ resetPage: true });
  }

  async function clearIssueSelection({ preserveQuery = true } = {}) {
    clearSearchDebounce();
    if (!preserveQuery) qEl.value = "";
    issueEl.value = "";
    resetResultsPage();
    updateIssueView("");
    updateUrlState({ issue: "", q: preserveQuery ? normalizePlate(qEl.value) : "" });
    await applyFilters({ resetPage: true });
  }

  return {
    issueSummaryText,
    renderIssuePanel,
    updateIssueView,
    issueTargetForRow,
    issueHrefForRow,
    openIssueByKey,
    openIssueFromRow,
    switchDataset,
    clearIssueSelection,
  };
};
