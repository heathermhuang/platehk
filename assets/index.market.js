window.createPlateMarketFlow = function createPlateMarketFlow({
  describePlateMark,
  normalizePlate,
  validSearchKey,
  getCurrentLang,
  rowsEl,
  marketSignalEl,
  brokerModalEl,
  brokerCloseEl,
  brokerFormEl,
  brokerPlateEl,
  brokerBudgetEl,
  brokerNoteEl,
  brokerSubmitEl,
}) {
  const MAX_VISIBLE_SIGNALS = 1;
  const MISS_RETRY_MS = 30_000;
  const COPY = {
    zh: {
      kicker: "外部放售訊號",
      titleSuffix: "或可洽購",
      plateLabelText: (plate) => `車牌 ${plate}`,
      body: "此刊登暫時沒有可供解鎖的賣方手機號碼。",
      unlockBody: "一次付款，即可查看刊登的手機號碼。WhatsApp 是否可用未經核實。",
      price: "目前叫價",
      priceRange: "目前叫價範圍",
      priceContact: "部分放售須另議價格",
      observed: (date) => `28car 最後刊登紀錄：${date}（香港時間）`,
      disclaimer: "請向賣家確認是否仍然放售及能否轉名。",
      unavailable: "聯絡資料暫未提供",
      seller: "我是賣方：接收買家出價",
    },
    en: {
      kicker: "External sale signal",
      titleSuffix: "may be obtainable",
      plateLabelText: (plate) => `Plate ${plate}`,
      body: "This listing has no usable advertised seller mobile number available to unlock.",
      unlockBody: "Pay once to see the advertised number. WhatsApp availability is unverified.",
      price: "Current asking price",
      priceRange: "Current asking range",
      priceContact: "Some offers require a price enquiry",
      observed: (date) => `Last seen on 28car: ${date} HKT`,
      disclaimer: "Confirm availability and transfer eligibility with the seller.",
      unavailable: "Contact unavailable",
      seller: "I am the seller: receive buyer offers",
    },
  };

  const signalCache = new Map();
  let marketFreshness;
  let requestMarketSignals;
  let stopWatchingExpiry = () => {};
  let currentSignals = new Map();
  let currentPlateLabels = new Map();
  let lastLookupKey = "";
  let lookupSequence = 0;
  let activeLookup = null;
  let scheduled;
  const measure = (name, elapsed) => window.PlateAnalytics?.market?.(name, elapsed);
  let autoOpenHandled = false;

  function text() {
    return COPY[getCurrentLang() === "en" ? "en" : "zh"];
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function whatsappIcon() {
    return '<svg class="whatsapp-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M12.04 2a9.84 9.84 0 0 0-8.48 14.8L2 22l5.33-1.52A9.96 9.96 0 1 0 12.04 2Zm0 17.98a8.1 8.1 0 0 1-4.13-1.13l-.3-.18-3.16.9.92-3.08-.2-.31a8 8 0 1 1 6.87 3.8Zm4.45-6.03c-.24-.12-1.44-.7-1.66-.79-.22-.08-.38-.12-.54.12-.16.24-.62.79-.76.95-.14.16-.28.18-.52.06-.24-.12-1.02-.37-1.94-1.2a7.3 7.3 0 0 1-1.34-1.66c-.14-.24-.02-.37.1-.49.11-.1.24-.28.36-.42.12-.14.16-.24.24-.4.08-.16.04-.3-.02-.42-.06-.12-.54-1.3-.74-1.78-.2-.47-.4-.4-.54-.41h-.46c-.16 0-.42.06-.64.3-.22.24-.84.82-.84 2s.86 2.32.98 2.48c.12.16 1.7 2.58 4.1 3.62.58.24 1.02.39 1.37.5.58.18 1.1.16 1.51.1.46-.07 1.44-.59 1.64-1.16.2-.57.2-1.06.14-1.16-.06-.1-.22-.16-.46-.28Z"/></svg>';
  }

  function validSourceUrl(value) {
    try {
      const url = new URL(String(value || ""));
      return url.protocol === "https:" && url.hostname === "m.28car.com" ? url.toString() : "";
    } catch {
      return "";
    }
  }

  function validIntroductionNumber(signal) {
    const digits = String(signal?.introduction_whatsapp_number || "").replace(/\D/g, "");
    return signal?.introduction_enabled === true && /^\d{8,15}$/.test(digits) ? digits : "";
  }

  function formatMoney(amount) {
    return `HK$${Number(amount).toLocaleString("en-HK")}`;
  }

  function formatObserved(value) {
    const date = new Date(String(value || ""));
    if (!Number.isFinite(date.getTime())) return "";
    return new Intl.DateTimeFormat(getCurrentLang() === "en" ? "en-HK" : "zh-HK", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Hong_Kong",
    }).format(date);
  }

  function priceSummary(signal) {
    const prices = Array.isArray(signal.asking_prices_hkd)
      ? signal.asking_prices_hkd.filter((value) => Number.isSafeInteger(value) && value > 0)
      : [];
    if (!prices.length) return { label: text().price, value: text().priceContact };
    const minimum = Math.min(...prices);
    const maximum = Math.max(...prices);
    return {
      label: minimum === maximum ? text().price : text().priceRange,
      value: minimum === maximum ? formatMoney(minimum) : `${formatMoney(minimum)}–${formatMoney(maximum)}`,
    };
  }

  const viewed = new Set();
  const detach = [];
  function measureControl(control, surface, signal) {
    const stop = window.PlateAnalytics?.observeUnlock?.(control, surface,
      Date.parse(signal.fresh_until), viewed, surface + ':' + signal.plate);
    if (stop) detach.push(stop);
  }

  function clearRowActions() {
    while (detach.length) detach.pop()();
    rowsEl.querySelectorAll(".row-market-btn").forEach((button) => button.remove());
  }

  function candidatePlateEntries(query, rows) {
    const normalizedQuery = normalizePlate(query);
    if (!normalizedQuery || !Array.isArray(rows)) return [];
    const entries = validSearchKey(normalizedQuery) ? [{plate:normalizedQuery,label:normalizedQuery}] : [];
    const seen = new Set(entries.map(item=>item.plate));
    rows.forEach((row) => {
      const { key: plate, label } = describePlateMark(row);
      if (!plate || seen.has(plate)) return;
      seen.add(plate);
      entries.push({ plate, label: label || plate });
    });
    return entries;
  }

  function syncRowActions() {
    clearRowActions();
    currentSignals.forEach((signal, plate) => {
      if (!signal?.availability_detected || signal.contact_unlock_available !== true) return;
      const plateLabel = currentPlateLabels.get(plate) || plate;
      rowsEl.querySelectorAll(`tr[data-plate="${plate}"] .row-actions`).forEach((actions) => {
        const button = document.createElement("button");
        button.className = "icon-btn row-market-btn";
        button.type = "button";
        button.dataset.marketInquire = plate;
        const actionLabel = getCurrentLang() === "en" ? "Unlock seller mobile — HK$99" : "解鎖賣方手機 — HK$99";
        button.title = actionLabel;
        button.setAttribute("aria-label", `${actionLabel}: ${plateLabel}`);
        button.innerHTML = whatsappIcon();
        actions.append(button);
        measureControl(button, "row", signal);
      });
    });
  }

  let lastStatus = '';
  function showStatus(status) {
    lastStatus = status;
    const node = document.getElementById?.('offerStatus');
    if (!node) return;
    const en = getCurrentLang() === 'en';
    const messages = {
      absent: en ? 'No current 28car listing for this exact plate.' : '28car 暫未有此完整車牌的放售紀錄。',
      stale: en ? 'Listing data is unavailable or expired.' : '放售資料未能取得或已過期。',
      error: en ? 'Could not check listings. Try again.' : '未能查詢放售資料，請重試。',
    };
    node.hidden = !messages[status];
    node.textContent = messages[status] || '';
    if (!node.hidden) {
      const link = document.createElement('a');
      link.href = en ? '/listings.html?lang=en' : '/listings.html';
      link.textContent = en ? 'Browse listings' : '瀏覽放售';
      node.append(' ',link);
    }
  }
  function report(plate,status) {
    showStatus(status);
    window.PlateAnalytics?.offerOutcome?.(plate,status);
  }

  function hideSignals() {
    stopWatchingExpiry();
    currentSignals = new Map();
    marketSignalEl.hidden = true;
    marketSignalEl.innerHTML = "";
    clearRowActions();
    closeModal();
  }

  function signalMarkup(signal) {
    const copy = text();
    const plate = normalizePlate(signal.plate);
    const plateLabel = currentPlateLabels.get(plate) || plate;
    const prices = priceSummary(signal);
    const observed = formatObserved(signal.observed_at);
    const sourceUrl = validSourceUrl(signal.source_url);
    const contactPrice = signal.has_contact_price && signal.asking_prices_hkd?.length
      ? `<span class="market-contact-price">${escapeHtml(copy.priceContact)}</span>`
      : "";
    const introductionEnabled = signal.contact_unlock_available !== true && Boolean(validIntroductionNumber(signal));
    return `
      <article class="market-signal-item" data-market-plate="${escapeHtml(plate)}">
      <div class="market-signal-copy">
        <div class="market-kicker">${escapeHtml(copy.kicker)}</div>${plate !== currentQuery ? `<p class="market-relation">${escapeHtml(getCurrentLang()==="en"?`Similar plate: ${plateLabel}`:`相似車牌：${plateLabel}`)}</p>` : ""}
        <h2 class="market-title"><span class="plate" aria-label="${escapeHtml(copy.plateLabelText(plateLabel))}">${escapeHtml(plateLabel)}</span><span> ${escapeHtml(copy.titleSuffix)}</span></h2>
        ${signal.contact_unlock_available === true ? "" : `<p>${escapeHtml(copy.body)}</p>`}
        <div class="market-facts">
          <span><strong>${escapeHtml(prices.label)}:</strong> ${escapeHtml(prices.value)}</span>
          ${observed ? `<span>${escapeHtml(copy.observed(observed))}</span>` : ""}
          ${contactPrice}
        </div>
      </div>
      <div class="market-actions">
        ${signal.contact_unlock_available === true ? `<a class="market-inquire-btn" data-market-contact="${escapeHtml(plate)}" href="/contact.html?plate=${encodeURIComponent(plate)}&listing_id=${encodeURIComponent(signal.listing_id)}&lang=${getCurrentLang() === "en" ? "en" : "zh"}"><span>${getCurrentLang() === "en" ? "Unlock seller mobile — HK$99" : "解鎖賣方手機 — HK$99"}</span></a>` : ""}
        ${signal.contact_unlock_available !== true ? `<span class="market-disclaimer" role="status">${escapeHtml(copy.unavailable)}</span>` : ""}
        ${introductionEnabled && sourceUrl ? `<button class="market-seller-btn" type="button" data-market-sell="${escapeHtml(plate)}">${escapeHtml(copy.seller)}</button>` : ""}
      </div>
      <p class="market-disclaimer">${signal.contact_unlock_available === true ? escapeHtml(copy.unlockBody) + " " : ""}${escapeHtml(copy.disclaimer)}</p>
      </article>
    `;
  }

  let currentQuery = "";
  function renderSignals() {
    stopWatchingExpiry();
    let nextExpiry = Infinity;
    for (const [plate, signal] of currentSignals) {
      const deadline = marketFreshness.freshMarketSignalDeadline(signal);
      if (deadline === null) currentSignals.delete(plate);
      else nextExpiry = Math.min(nextExpiry, deadline);
    }
    if (!currentSignals.has(currentQuery) && ['eligible','listed'].includes(lastStatus)) showStatus('stale');
    if (!currentSignals.size) {
      hideSignals();
      return;
    }
    const query=currentQuery;
    const visibleSignals = Array.from(currentSignals.values()).sort((a,b)=>Number(normalizePlate(b.plate)===query)-Number(normalizePlate(a.plate)===query)).slice(0, MAX_VISIBLE_SIGNALS);
    const content = `<div class="market-signal-list">${visibleSignals.map(signalMarkup).join("")}</div>`;
    const similar = normalizePlate(visibleSignals[0].plate) !== query;
    const summary = getCurrentLang() === "en" ? "Show similar listing" : "查看相似車牌放售";
    marketSignalEl.innerHTML = similar
      ? `<details><summary>${summary} · ${escapeHtml(currentPlateLabels.get(visibleSignals[0].plate) || visibleSignals[0].plate)}</summary>${content}</details>`
      : content;
    marketSignalEl.hidden = false;
    syncRowActions();
    const primary = visibleSignals[0];
    if (primary.contact_unlock_available === true) {
      measureControl(marketSignalEl.querySelector("a[data-market-contact]"),
        normalizePlate(primary.plate) === query ? "exact" : "similar", primary);
    }
    stopWatchingExpiry = marketFreshness.watchMarketExpiry(nextExpiry, renderSignals);
  }

  function liveSignal(plate) {
    const signal = currentSignals.get(normalizePlate(plate));
    if (marketFreshness?.freshMarketSignalDeadline(signal)) return signal;
    renderSignals();
    return null;
  }

  function openModal(plate) {
    const signal = liveSignal(plate);
    if (signal?.contact_unlock_available !== true) return;
    location.assign(`/contact.html?plate=${encodeURIComponent(signal.plate)}&listing_id=${encodeURIComponent(signal.listing_id)}&lang=${getCurrentLang() === "en" ? "en" : "zh"}`);
  }

  function closeModal() {
    if (!brokerModalEl || brokerModalEl.hidden) return;
    brokerModalEl.classList.remove("open");
    brokerModalEl.hidden = true;
    brokerModalEl.setAttribute("aria-hidden", "true");
    document.body.classList.remove("broker-modal-open");
  }

  function openSellerWhatsApp(plate) {
    const signal = liveSignal(plate);
    const introductionNumber = validIntroductionNumber(signal);
    if (!signal?.availability_detected || !introductionNumber) return;
    const sourceUrl = validSourceUrl(signal.source_url);
    const introductionMessage = [
      "[PLATEHK SELL]",
      `Plate: ${normalizePlate(signal.plate)}`,
      sourceUrl ? `Source: ${sourceUrl}` : "",
    ].filter(Boolean).join("\n");
    window.open(`https://wa.me/${introductionNumber}?text=${encodeURIComponent(introductionMessage)}`, "_blank", "noopener,noreferrer");
  }

  function removeExpiredCacheEntries(now = Date.now()) {
    for (const [plate, entry] of signalCache) {
      if (entry.deadline <= now) signalCache.delete(plate);
    }
  }

  // Search results remain immediate. Wait briefly before fetching up to
  // 201 listing candidates for a query that may still be changing.
  function schedule(input) {
    clearTimeout(scheduled);
    if (!normalizePlate(input.query)) return clear();
    scheduled = setTimeout(() => update(input), 200);
  }

  function clear() {
    clearTimeout(scheduled);
    lookupSequence += 1;
    activeLookup?.abort();
    activeLookup = null;
    lastLookupKey = "";
    showStatus("");
    currentPlateLabels.clear();
    hideSignals();
  }

  async function fetchSignals(plates, sequence, signal) {
    if (!requestMarketSignals) {
      const [freshness, transport] = await Promise.all([
        import("./market-freshness.mjs"), import("./market-request.mjs"),
      ]);
      marketFreshness = freshness;
      requestMarketSignals = transport.requestMarketSignals;
    }
    if (sequence !== lookupSequence) return [];
    removeExpiredCacheEntries();
    const uncached = plates.filter((plate) => !signalCache.has(plate));
    if (uncached.length) {
      const start = Date.now();
      measure("market_requested");
      let signals;
      try {
        let firstStatus;
        signals = await requestMarketSignals(uncached, { signal, onStatus:value=>{firstStatus=value;} });
        if (firstStatus === 'stale' && uncached[0] === plates[0]) throw new Error('stale');
        measure("market_complete", Date.now() - start);
      } catch (error) {
        measure(signal.aborted ? "market_cancelled" :
          error.message === "Request timed out" ? "market_timeout" : "market_error", Date.now() - start);
        throw error;
      }
      if (sequence !== lookupSequence) return [];

      const now = Date.now();
      const byPlate = new Map();
      for (const signal of signals) {
        const deadline = marketFreshness.freshMarketSignalDeadline(signal, now);
        if (deadline !== null) byPlate.set(normalizePlate(signal.plate), { signal, deadline });
      }
      for (const plate of uncached) {
        signalCache.set(plate, byPlate.get(plate) || { signal: null, deadline: now + MISS_RETRY_MS });
      }
      removeExpiredCacheEntries(now);
    }
    return plates.map((plate) => signalCache.get(plate)?.signal ?? null);
  }

  async function update({ query, rows }) {
    currentQuery = normalizePlate(query);
    const entries = candidatePlateEntries(query, rows);
    if (!entries.length) {
      clear();
      return;
    }
    currentPlateLabels = new Map(entries.map(({ plate, label }) => [plate, label]));
    const plates = entries.map(({ plate }) => plate);
    const lookupKey = plates.join("|");
    removeExpiredCacheEntries();
    if (lastLookupKey === lookupKey && (activeLookup || plates.every(plate => signalCache.has(plate)))) {
      if (currentSignals.size) renderSignals();
      if (!activeLookup) report(currentQuery, currentSignals.get(currentQuery)?.contact_unlock_available ? 'eligible' : currentSignals.has(currentQuery) ? 'listed' : 'absent');
      return;
    }
    lastLookupKey = lookupKey;
    viewed.clear();
    const sequence = ++lookupSequence;
    activeLookup?.abort();
    const controller = new AbortController();
    activeLookup = controller;
    showStatus('');
    hideSignals();
    try {
      const results = await fetchSignals(plates, sequence, controller.signal);
      if (sequence !== lookupSequence || lastLookupKey !== lookupKey) return;
      currentSignals = new Map();
      plates.forEach((plate, index) => {
        const signal = results[index];
        if (signal) currentSignals.set(plate, signal);
      });
      const exact = currentSignals.get(currentQuery);
      report(currentQuery,exact?.contact_unlock_available ? 'eligible' : exact ? 'listed' : 'absent');
      if (!currentSignals.size) {
        hideSignals();
        return;
      }
      renderSignals();
      if (!marketSignalEl.hidden) measure("listing_shown");
      const shouldAutoOpen = !autoOpenHandled && new URLSearchParams(location.search).get("broker") === "1";
      autoOpenHandled = true;
      if (shouldAutoOpen) {
        const queryPlate = normalizePlate(query);
        const signal = currentSignals.get(queryPlate);
        if (signal?.inquiry_enabled) openModal(signal.plate);
      }
    } catch (error) {
      if (sequence === lookupSequence) {
        report(currentQuery,error.message === 'stale' ? 'stale' : 'error');
        lastLookupKey = "";
        hideSignals();
      }
    } finally {
      if (sequence === lookupSequence) activeLookup = null;
    }
  }

  marketSignalEl.addEventListener("click", (event) => {
    const contactLink = event.target.closest("[data-market-contact]");
    if (contactLink && liveSignal(contactLink.dataset.marketContact)?.contact_unlock_available !== true) {
      event.preventDefault();
    }
    const inquiryButton = event.target.closest("[data-market-inquire]");
    if (inquiryButton) openModal(inquiryButton.dataset.marketInquire);
    const sellerButton = event.target.closest("[data-market-sell]");
    if (sellerButton) openSellerWhatsApp(sellerButton.dataset.marketSell);
  });
  rowsEl.addEventListener("click", (event) => {
    const button = event.target.closest("[data-market-inquire]");
    if (button) openModal(button.dataset.marketInquire);
  });
  brokerCloseEl?.addEventListener("click", closeModal);
  brokerModalEl?.addEventListener("click", (event) => {
    if (event.target === brokerModalEl) closeModal();
  });
  brokerFormEl?.addEventListener("submit", event => event.preventDefault());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && currentSignals.size) renderSignals();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && brokerModalEl && !brokerModalEl.hidden) closeModal();
  });

  return {
    update,
    schedule,
    clear,
    applyLanguage() {
      showStatus(lastStatus);
      if (currentSignals.size) renderSignals();
    },
    closeModal,
  };
};
