// Generated from assets/auction-tools.mjs by scripts/browser_assets.py.
(() => {
  "use strict";
  function auctionTool(definition, path, params) {
    return {
      definition,
      url(base, args) {
        const url = new URL(path, base);
        for (const [key, value] of Object.entries(params?.(args) ?? {})) {
          if (value === undefined || value === null || value === "") continue;
          url.searchParams.set(key, String(value));
        }
        return url;
      },
    };
  }

  function createAuctionTools(datasetKeys, childDatasetKeys) {
    return [
      auctionTool({
        name: "platehk_list_datasets",
        description: "List the public Plate.hk datasets and machine-readable API entrypoints.",
        inputSchema: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
      }, "/api/v1/index.json"),
      auctionTool({
        name: "platehk_search",
        description: "Search Hong Kong plate auction history across Plate.hk public datasets.",
        inputSchema: {
          type: "object",
          properties: {
            dataset: {
              type: "string",
              enum: datasetKeys,
              description: "Dataset to search. Use all for the aggregate public view.",
            },
            q: {
              type: "string",
              description: "Plate query such as 88, HK1, or L1BERTY.",
            },
            issue: {
              type: "string",
              description: "Optional auction date filter in YYYY-MM-DD format.",
            },
            sort: {
              type: "string",
              enum: ["amount_desc", "amount_asc", "date_desc", "plate_asc"],
              description: "Sort order for results.",
            },
            mode: {
              type: "string",
              enum: ["", "exact_prefix"],
              description: "Optional search mode.",
            },
            page: {
              type: "integer",
              minimum: 1,
              description: "1-based page number.",
            },
            page_size: {
              type: "integer",
              minimum: 1,
              maximum: 200,
              description: "Number of rows to return.",
            },
          },
          required: ["q"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
      }, "/api/search", (args) => ({
        dataset: args.dataset || "all",
        q: args.q,
        issue: args.issue || "",
        sort: args.sort || "amount_desc",
        mode: args.mode || "",
        page: args.page || 1,
        page_size: args.page_size || 20,
      })),
      auctionTool({
        name: "platehk_list_issues",
        description: "List auction issues for a Plate.hk dataset.",
        inputSchema: {
          type: "object",
          properties: {
            dataset: {
              type: "string",
              enum: childDatasetKeys,
            },
          },
          required: ["dataset"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
      }, "/api/issues", (args) => ({ dataset: args.dataset })),
      auctionTool({
        name: "platehk_get_issue",
        description: "Fetch the full row set for a specific auction issue.",
        inputSchema: {
          type: "object",
          properties: {
            dataset: {
              type: "string",
              enum: childDatasetKeys,
            },
            auction_date: {
              type: "string",
              description: "Auction date in YYYY-MM-DD format.",
            },
          },
          required: ["dataset", "auction_date"],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
      }, "/api/issue", (args) => ({
        dataset: args?.dataset,
        auction_date: args?.auction_date,
      })),
    ];
  }

  async function readAuctionToolResponse(response) {
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const message = payload && payload.error ? String(payload.error) : `request_failed_${response.status}`;
      throw new Error(message);
    }
    return payload;
  }
  window.PlateAuctionTools = Object.freeze({createAuctionTools, readAuctionToolResponse});
})();
