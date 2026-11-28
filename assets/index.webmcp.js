(function () {
  const mc = typeof navigator !== "undefined" ? navigator.modelContext : null;
  if (!mc || typeof mc.registerTool !== "function") return;
  const { DATASET_KEYS, CHILD_DATASETS } = window.PlateAuctionDatasets;

  async function fetchJson(url) {
    const response = await fetch(url.href, {
      method: "GET",
      headers: { Accept: "application/json" },
      credentials: "same-origin",
    });
    return window.PlateAuctionTools.readAuctionToolResponse(response);
  }

  const tools = window.PlateAuctionTools.createAuctionTools(DATASET_KEYS, CHILD_DATASETS);
  for (const tool of tools) {
    mc.registerTool({
      ...tool.definition,
      execute: async (input) => fetchJson(tool.url(window.location.origin, input)),
    });
  }
})();
