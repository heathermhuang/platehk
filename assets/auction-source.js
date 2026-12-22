// Generated from assets/auction-source.mjs by scripts/browser_assets.py.
(() => {
  "use strict";
  const sourceHosts = new Set(['plate.hk', 'www.plate.hk', 'td.gov.hk', 'www.td.gov.hk', 'e-auction.td.gov.hk']);

  // Preserve archive paths for the offline site and the public dataset contract.
  function trustedAuctionSource(value) {
    if (typeof value !== 'string' || !value || /[\\\u0000-\u001f\u007f]/.test(value)) return null;
    const raw = value.trim();
    const local = /^(?:\.\/|\/)?(?:data|auction-sources)\//.test(raw);
    if (!local && !/^https:\/\/[^/]/i.test(raw)) return null;
    try {
      const url = new URL(raw, 'https://plate.hk/');
      if (url.protocol !== 'https:' || url.username || url.password || url.port || !sourceHosts.has(url.hostname)) return null;
      if (local && !/^\/(?:data|auction-sources)\//.test(url.pathname)) return null;
      return raw;
    } catch {
      return null;
    }
  }
  window.PlateAuctionSource = Object.freeze({trustedAuctionSource});
})();
