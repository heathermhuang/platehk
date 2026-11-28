// Generated from assets/auction-result-page.mjs by scripts/browser_assets.py.
(() => {
  "use strict";
  function readResultRows(payload) {
    const rows = payload?.rows;
    if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== "object" || Array.isArray(row))) {
      throw new Error("Invalid result rows");
    }
    return rows;
  }

  function readResultPage(payload, fallbackTotal) {
    const rows = readResultRows(payload);
    const total = Number(payload.total ?? fallbackTotal);
    if (!Number.isSafeInteger(total) || total < rows.length) throw new Error("Invalid result total");
    return { rows, total };
  }

  function lastResultPage(total, pageSize) {
    return Math.max(1, Math.ceil(total / pageSize));
  }

  async function loadResultPage(read, { page, pageSize, fallbackTotal = 0, signal }) {
    page = Number.isSafeInteger(page) && page > 0 ? page : 1;
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    for (let attempt = 0; attempt < 2; attempt++) {
      const payload = await read(page);
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const result = readResultPage(payload, fallbackTotal);
      const totalPages = lastResultPage(result.total, pageSize);
      if (result.total === 0) return { ...result, page: 1, totalPages };
      if (page <= totalPages) {
        if (result.rows.length) return { ...result, page, totalPages };
        break;
      }
      page = totalPages;
    }
    throw new Error("Result page no longer available");
  }
  window.PlateAuctionResultPage = Object.freeze({readResultRows, readResultPage, lastResultPage, loadResultPage});
})();
