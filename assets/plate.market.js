(() => {
  const card = document.querySelector("[data-market-card][data-plate]");
  if (!card) return;
  const plate = String(card.dataset.plate || "").replace(/[^A-Z0-9]/g, "");
  if (!plate) return;
  const lang = new URLSearchParams(location.search).get("lang") === "en" ? "en" : "zh";
  const t = lang === "en" ? {
    priceRequest: "Price on request",
    kicker: "External sale signal",
    obtainable: "may be obtainable",
    plateLabel: "Plate",
    asking: "Current asking price: ",
    body: "This listing has no usable advertised seller mobile number available to unlock.",
    unlockBody: "Pay HK$99 to unlock this listing’s advertised seller mobile number. WhatsApp availability is unverified. Seller replies, availability and transferability are not guaranteed.",
    unavailable: "Contact unavailable",
    seller: "I am the seller: receive buyer offers",
  } : {
    priceRequest: "價格另議",
    kicker: "外部放售訊號",
    obtainable: "或可洽購",
    plateLabel: "車牌",
    asking: "目前叫價：",
    body: "此刊登暫時沒有可供解鎖的賣方手機號碼。",
    unlockBody: "付款 HK$99 解鎖此刊登列明的賣方手機號碼。WhatsApp 是否可用未經核實。賣方回覆、可買到或可轉名均無保證。",
    unavailable: "聯絡資料暫未提供",
    seller: "我是賣方：接收買家出價",
  };

  const node = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  };
  const validSourceUrl = (value) => {
    try {
      const url = new URL(String(value || ""));
      return url.protocol === "https:" && url.hostname === "m.28car.com" ? url : null;
    } catch {
      return null;
    }
  };
  const money = (amount) => `HK$${Number(amount).toLocaleString("en-HK")}`;
  const whatsappIcon = () => {
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("class", "whatsapp-icon");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("viewBox", "0 0 24 24");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M12.04 2a9.84 9.84 0 0 0-8.48 14.8L2 22l5.33-1.52A9.96 9.96 0 1 0 12.04 2Zm0 17.98a8.1 8.1 0 0 1-4.13-1.13l-.3-.18-3.16.9.92-3.08-.2-.31a8 8 0 1 1 6.87 3.8Zm4.45-6.03c-.24-.12-1.44-.7-1.66-.79-.22-.08-.38-.12-.54.12-.16.24-.62.79-.76.95-.14.16-.28.18-.52.06-.24-.12-1.02-.37-1.94-1.2a7.3 7.3 0 0 1-1.34-1.66c-.14-.24-.02-.37.1-.49.11-.1.24-.28.36-.42.12-.14.16-.24.24-.4.08-.16.04-.3-.02-.42-.06-.12-.54-1.3-.74-1.78-.2-.47-.4-.4-.54-.41h-.46c-.16 0-.42.06-.64.3-.22.24-.84.82-.84 2s.86 2.32.98 2.48c.12.16 1.7 2.58 4.1 3.62.58.24 1.02.39 1.37.5.58.18 1.1.16 1.51.1.46-.07 1.44-.59 1.64-1.16.2-.57.2-1.06.14-1.16-.06-.1-.22-.16-.46-.28Z");
    icon.append(path);
    return icon;
  };

  const params = new URLSearchParams(location.search);
  const selected = params.get('listing_id');
  const endpoint = new URL('/api/market_signal',location.href);
  endpoint.searchParams.set('plate',plate);
  const report = message => {
    const status = document.getElementById('askingSummary');
    if (status) status.textContent = message;
  };
  const gone = lang==='en' ? 'Selected listing unavailable. Return to listings.' : '所選放售已失效，請返回放售頁。';
  if (selected !== null) {
    if (!/^n[0-9]{1,32}$/.test(selected)) { report(gone); return; }
    endpoint.searchParams.set('listing_id',selected);
  }
  Promise.all([
    fetch(endpoint, { cache: "no-store" }),
    import("./market-freshness.mjs"),
  ])
    .then(async ([response, { freshMarketSignalDeadline, watchMarketExpiry }]) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const signal = await response.json();
      const deadline = freshMarketSignalDeadline(signal);
      const sourceUrl = validSourceUrl(signal?.source_url);
      if (selected && signal.listing_id!==selected) { report(gone); return; }
      if (!signal.availability_detected) {
        report(lang==='en'?'No current asking price found':'暫無現時叫價');
        return;
      }
      if (deadline === null || signal.plate !== plate || !sourceUrl) throw new Error('unavailable');
      const prices = Array.isArray(signal.asking_prices_hkd)
        ? signal.asking_prices_hkd.filter((value) => Number.isSafeInteger(value) && value > 0).sort((a, b) => a - b)
        : [];
      const price = prices.length
        ? (prices[0] === prices.at(-1) ? money(prices[0]) : `${money(prices[0])}–${money(prices.at(-1))}`)
        : t.priceRequest;

      report(price);
      const copy = node("div");
      copy.append(node("div", "market-kicker", t.kicker));
      const title = node("h2", "market-title");
      const plateBadge = node("span", "plate", plate);
      plateBadge.setAttribute("aria-label", `${t.plateLabel} ${plate}`);
      title.append(plateBadge, document.createTextNode(" "), node("span", "", t.obtainable));
      copy.append(title);
      const priceLine = node("div", "market-price", t.asking);
      priceLine.append(node("strong", "", price));
      copy.append(priceLine);
      const explanation = node("p", "market-explanation", signal.contact_unlock_available === true ? t.unlockBody : t.body);
      if (!card.closest(".decision-main")) copy.append(explanation);

      const actions = node("div", "market-actions");
      if (signal.contact_unlock_available === true) {
        const unlock = node("a", "btn primary whatsapp-action", lang === "en" ? "Unlock seller mobile — HK$99" : "解鎖賣方手機 — HK$99");
        unlock.href = `/contact.html?plate=${encodeURIComponent(plate)}&listing_id=${encodeURIComponent(signal.listing_id)}&lang=${lang}`;
        const back=params.get('back');
        if (back?.startsWith('/listings.html?')) unlock.href += '&back='+encodeURIComponent(back);
        actions.append(unlock);
      }
      if (signal.contact_unlock_available !== true) {
        const unavailable=node('span','market-disclaimer',t.unavailable);
        unavailable.setAttribute('role','status');
        actions.append(unavailable);
      }
      if (signal.introduction_enabled === true && signal.contact_unlock_available !== true) {
        const number = String(signal.introduction_whatsapp_number || "").replace(/\D/g, "");
        if (/^\d{8,15}$/.test(number)) {
          const seller = node("a", "btn", t.seller);
          const message = [
            "[PLATEHK SELL]",
            `Plate: ${plate}`,
            `Source: ${sourceUrl.toString()}`,
          ].join("\n");
          seller.href = `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
          seller.target = "_blank";
          seller.rel = "noopener noreferrer";
          actions.append(seller);
        }
      }


      const observed = new Date(signal.observed_at);
      if (Number.isFinite(observed.getTime())) {
        const when = new Intl.DateTimeFormat(lang === "en" ? "en-HK" : "zh-HK", {
          dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Hong_Kong"
        }).format(observed);
        document.getElementById("askingSummary")?.append(node("small","market-observed", "28car · "+when+" HKT"));
        copy.append(node("p", "market-observed", lang === "en"
          ? `Last seen on 28car: ${when} HKT` : `28car 最後刊登紀錄：${when}（香港時間）`));
      }
      let detach;
      function expire() {
        report(lang==='en'?'Listing expired':'放售已過期');
        detach?.();
        card.hidden = true;
        card.replaceChildren();
      }
      function dismissIfExpired(event) {
        if (freshMarketSignalDeadline(signal) !== null) return;
        event.preventDefault();
        expire();
      }
      card.replaceChildren(copy, actions);
      if (card.closest(".decision-main")) card.append(explanation);
      card.hidden = false;
      window.PlateAnalytics?.market?.("listing_shown");
      card.addEventListener("click", dismissIfExpired);
      detach = window.PlateAnalytics?.observeUnlock?.(card.querySelector(".whatsapp-action"), "detail", deadline);
      document.addEventListener("visibilitychange", dismissIfExpired);
      watchMarketExpiry(deadline, expire);
    })
    .catch(() => report(lang==='en'?'Listing data unavailable':'暫時未能讀取放售資料'));
})();
