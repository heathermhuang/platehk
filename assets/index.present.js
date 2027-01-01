window.createPlateIndexSourceResolver = function createPlateIndexSourceResolver(getCurrentLang) {
  function describe(href) {
    const url = window.PlateAuctionSource.trustedAuctionSource(href) || "";
    const filename = url.split(/[?#]/, 1)[0];
    return { href: url, kind: /\.xlsx?$/i.test(filename) ? "workbook" : "pdf" };
  }

  function normalizePdfHref(href) {
    if (typeof href === "string" && (href.startsWith("./data/tvrm_physical/pdfs/") || href.startsWith("data/tvrm_physical/pdfs/"))) {
      return `https://www.td.gov.hk/filemanager/common/${href.split("/").pop()}`;
    }
    return href;
  }

  function forRow(row) {
    if (!row) return describe("#");
    if (row.source_type === "td_handout" && row.pdf_url) return describe(row.pdf_url);
    const lang = getCurrentLang();
    const localized = lang === "zh"
      ? row.pdf_url_zh || row.source_url
      : lang === "en" ? row.pdf_url_en || row.source_url_en : "";
    const href = localized || normalizePdfHref(row.pdf_url) || row.source_url_en || row.source_url || "#";
    return describe(href);
  }

  function forIssue(meta) {
    return describe(normalizePdfHref(meta?.archived_pdf_url || meta?.source_url || meta?.pdf_url));
  }

  return { forRow, forIssue };
};

window.createPlateIndexPresenters = function createPlateIndexPresenters({
  t,
  escapeHtml,
  describePlateMark,
  auctionMetaKeyForRow,
  isLnyMeta,
  resolveDisplayDateLabel,
  datasetLabelForKey,
  issueLabelForDate,
  issueHrefForRow,
  sourceLinks,
  renderSearchHistory,
  searchNoteEl,
  searchAssistEl,
  resultsTableEl,
  bottomPrevEl,
  bottomNextEl,
  bottomInfoEl,
  pageSize,
  sortEl,
  resultSort,
  getCurrentLang,
  getCurrentDataset,
  getAuctionMeta,
}) {
  const headers = ["thSingle", "thDouble", "thPrice", "thDate", "thCategory", "thPdf"].map(key => {
    const cell = resultsTableEl.querySelector(`#${key}`);
    const option = resultSort.options.find(({ heading }) => heading === key);
    if (!option || location.protocol === "file:") return { key, cell };

    const { value, alternate } = option;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "record-sort";
    const label = document.createTextNode("");
    const direction = document.createElement("span");
    direction.setAttribute("aria-hidden", "true");
    button.append(label, direction);
    button.addEventListener("click", () => {
      sortEl.value = sortEl.value === value ? (alternate ?? value) : value;
      sortEl.dispatchEvent(new Event("change", { bubbles: true }));
    });
    cell.replaceChildren(button);
    return { key, cell, label, direction, group: value.split("_")[0] };
  });

  function syncResultHeadings() {
    const [sortGroup, order] = sortEl.value.split("_");
    for (const { key, cell, label, direction, group } of headers) {
      if (!label) {
        cell.textContent = t(key);
        continue;
      }
      const selected = group === sortGroup;
      const ascending = order === "asc";
      label.data = t(key);
      cell.setAttribute("aria-sort", selected ? (ascending ? "ascending" : "descending") : "none");
      direction.hidden = !selected;
      direction.textContent = selected ? (ascending ? "↑" : "↓") : "";
    }
  }

  const paginationButtons = [
    { button: bottomPrevEl, arrow: "←", label: "prevPage", direction: "canGoPrevious" },
    { button: bottomNextEl, arrow: "→", label: "nextPage", direction: "canGoNext" },
  ];

  function renderPagination(pagination) {
    for (const { button, arrow, label, direction } of paginationButtons) {
      const text = t(label);
      button.disabled = !pagination[direction];
      if (location.protocol === "file:") {
        button.textContent = text;
      } else {
        button.textContent = arrow;
        button.title = text;
        button.setAttribute("aria-label", text);
      }
    }
    const { page, totalPages } = pagination;
    bottomInfoEl.textContent = totalPages === null ? "" : t("bottomAll")(page, totalPages, pageSize);
  }

  function formatLastUpdated(dateObj) {
    if (!dateObj || Number.isNaN(dateObj.getTime())) return "";
    if (getCurrentLang() === "zh") {
      return `${dateObj.getFullYear()}年${dateObj.getMonth() + 1}月${dateObj.getDate()}日`;
    }
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${dateObj.getDate()} ${monthNames[dateObj.getMonth()]} ${dateObj.getFullYear()}`;
  }

  function formatPrice(row) {
    const outcomes = window.PlateAuctionOutcomes;
    return `<span class="price-value">${escapeHtml(outcomes.amount(row))}</span> <span class="badge">${escapeHtml(outcomes.label(row, getCurrentLang()))}</span>`;
  }

  function formatPriceText(row) {
    return window.PlateAuctionOutcomes.format(row, getCurrentLang());
  }

  function formatDoubleLine(lines) {
    if (!lines.length) return `<span class="plate-na">(n/a)</span>`;
    return `<div class="plate double"><div class="double-plate">${lines.map((x) => `<span>${escapeHtml(x)}</span>`).join("")}</div></div>`;
  }

  function formatSingleLine(v) {
    if (!v) return `<span class="plate-na">(n/a)</span>`;
    return `<div class="plate">${escapeHtml(v)}</div>`;
  }

  function formatAuctionDate(row) {
    const meta = getAuctionMeta(auctionMetaKeyForRow(row));
    const base = resolveDisplayDateLabel({
      label: (meta && meta.auction_date_label) || (row && row.auction_date_label) || "",
      auctionDate: row && row.auction_date,
      datePrecision: (row && row.date_precision) || (meta && meta.date_precision) || "",
      datasetKey: row && row.dataset_key ? row.dataset_key : getCurrentDataset(),
    });
    const decorated = (meta && meta.is_lny) || isLnyMeta(row) ? `${base} 🧧` : base;
    return decorated;
  }

  function formatRowCategory(row) {
    const key = row && row.dataset_key ? row.dataset_key : getCurrentDataset();
    return datasetLabelForKey(key);
  }

  function renderDateCell(row) {
    const issueHref = issueHrefForRow(row);
    return `
      <div class="cell-stack">
        <a class="issue-jump-link cell-main" href="${issueHref}">${escapeHtml(formatAuctionDate(row))}</a>
      </div>
    `;
  }

  function renderCategoryCell(row) {
    return `
      <div class="cell-stack">
        <span class="category-pill">${escapeHtml(formatRowCategory(row))}</span>
      </div>
    `;
  }

  function renderResultRow(row, index) {
    const { singleLine, doubleLines, key, label } = describePlateMark(row);
    const doublePlate = formatDoubleLine(doubleLines);
    const plateLayout = doubleLines.length > 1 ? doublePlate : formatSingleLine(singleLine || doubleLines[0]);
    const lang = getCurrentLang();
    const detailPath = /^\/plates\/[A-Z0-9]+\.html$/.test(row.detail_path || "")
      ? row.detail_path
      : `/plate.html?q=${encodeURIComponent(key)}`;
    const detailHref = `${detailPath}${detailPath.includes("?") ? "&" : "?"}lang=${lang}`;
    const source = sourceLinks.forRow(row);
    const linkText = t(source.kind === "workbook" ? "viewSource" : "viewPdf");
    const sourceLabel = lang === "zh" ? "來源" : "Source";
    const plateLabel = escapeHtml(label);
    const warning = window.PlateAuctionOutcomes.warning(row, lang);
    const shareLabel = `${escapeHtml(t("share"))} ${plateLabel}`;
    return `
      <tr data-plate="${escapeHtml(key)}" data-row-index="${index}">
        <td class="col-single" data-label="${escapeHtml(t("thSingle"))}">
          <a href="${escapeHtml(detailHref)}" aria-label="${escapeHtml(t("plateDetails"))}: ${plateLabel}">${plateLayout}</a>
          ${warning ? `<small class="special-notice">${escapeHtml(warning)}</small>` : ""}
        </td>
        <td class="col-double" data-label="${escapeHtml(t("thDouble"))}">${doublePlate}</td>
        <td class="col-price" data-label="${escapeHtml(t("thPrice"))}">${formatPrice(row)}</td>
        <td class="col-date" data-label="${escapeHtml(t("thDate"))}">${renderDateCell(row)}</td>
        <td class="col-category" data-label="${escapeHtml(t("thCategory"))}">${renderCategoryCell(row)}</td>
        <td class="col-source" data-label="${escapeHtml(t("thPdf"))}">
          <div class="row-actions">
            ${source.href ? `<a class="icon-btn" href="${escapeHtml(source.href)}" target="_blank" rel="noopener" title="${escapeHtml(linkText)}" aria-label="${sourceLabel} · ${plateLabel} · ${escapeHtml(linkText)}"><img class="action-icon-img" src="./assets/action-icon.svg" alt="" aria-hidden="true" /><span class="source-label">${sourceLabel}</span></a>` : ""}
            <button class="icon-btn row-share-btn" type="button" title="${shareLabel}" aria-label="${shareLabel}"><img class="action-icon-img" src="./assets/action-share-icon.svg" alt="" aria-hidden="true" /></button>
          </div>
        </td>
      </tr>
    `;
  }

  function renderSearchAssist({ totalCount = 0, selectedIssue = "", q = "" } = {}) {
    let note = "";
    if (!q) {
      note = selectedIssue
        ? t("searchNoteIssue")(issueLabelForDate(selectedIssue))
        : getCurrentDataset() === "all"
          ? t("searchNoteAllEmpty")
          : t("searchNoteDatasetEmpty");
    } else if (q.length <= 2 && getCurrentDataset() === "all") {
      note = t("searchNoteShort");
    } else {
      note = t("searchNoteQuery")(totalCount.toLocaleString());
    }
    searchNoteEl.textContent = note;
    const hasHistory = renderSearchHistory();
    searchAssistEl.hidden = !note && !hasHistory;
  }

  return {
    formatLastUpdated,
    formatPriceText,
    formatAuctionDate,
    renderResultRow,
    renderSearchAssist,
    renderPagination,
    syncResultHeadings,
  };
};
