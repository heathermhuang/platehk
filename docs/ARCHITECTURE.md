# Plate.hk architecture

This map starts from GitHub main at `0b265a2`. It covers maintained runtime and
build code. Public JSON, audit reports, feeds, and plate HTML are generated
products with separate compatibility contracts.

```mermaid
flowchart LR
  TD["Transport Department PDFs, workbooks and E-Auction"] --> Intake["Source adapters and verified inputs"]
  Intake --> Dataset["Per-dataset builders"]
  Registry["Verified auction handout registry"] --> DatasetAll["Outcome enrichment and combined dataset"]
  Dataset --> DatasetAll
  DatasetAll --> Derivatives["Search indexes, presets, API, pages and audit"]
  Registry --> Derivatives
  Derivatives --> Assets["Cloudflare publish staging"]
  Assets --> Edge["Public Worker and static assets"]
  Edge --> Browser["Browser, service worker and WebMCP"]
  Edge --> Agents["HTTP API, OAuth and remote MCP clients"]
  TD --> Observer["Refresh Worker"]
  Observer --> Publication["GitHub update and release jobs"]
  Publication --> Intake
  Publication --> Assets
  Market["28car source"] --> MarketBuild["Private signal builder and staging"]
  MarketBuild --> Edge
  Browser --> Introductions["Optional WhatsApp introduction service"]
  Introductions --> Providers["WhatsApp and Stripe"]
```

## Runtime and build boundaries

| Boundary | Entry points | Ownership and dependencies |
| --- | --- | --- |
| Source intake | `scripts/build_site.sh`, `scripts/cron_update.sh`, `scripts/eauction_source.mjs` | TD sources, source URL policy in `trusted_sources.py`, parser-specific raw layouts, and local PDF parse cache. `tvrm_pdf_content.py` owns the shared traditional PDF extraction rules, and `auction_parser_versions.py` describes the dependency sets used in cache versions and publication receipts. |
| Auction data | `scripts/build_dataset.py`, `scripts/build_tvrm_dataset.py`, `scripts/build_tvrm_legacy_dataset.py`, `scripts/build_all_dataset.py` | Per-dataset rows and provenance. `auction_outcomes.py` enriches indexed rows from retained evidence and verified handouts. The combined dataset owns all-dataset materialization and same-issue consolidation. |
| Derived data | `scripts/build_site_outputs.sh`, `scripts/build_all_search_index.py`, `scripts/build_hot_search_cache.py`, `scripts/build_public_api.py`, `scripts/build_popular_plate_pages.py` | The shared output runner is used by the local build, scheduled refresh and event-only repair. It reads the current source datasets. Search indexes and hot caches differ in coverage, ranking stage, and supported paging. `auction_search.py` owns their shared historical search key, amount tie-breaks, and curated queries. `legacy_auction_overlap.py` owns the dated overlap policy. |
| Release and static serving | `scripts/build_cloudflare_public.py`, `wrangler.jsonc`, `cloudflare-worker/src/index.mjs` | Build allowlisted assets and keep protected files out of public delivery. `asset_copy.py` performs atomic file replacement for API export and staging. `publish_assets.py` switches the default asset pointer only after a successful build and anchors each managed consumer to one generation. The local launcher owns process cleanup until its pinned server passes the readiness check. `compact_search_index.py` builds the runtime-only search shards and generates the Worker contract for their layout and bounds. `public_result_exports.py` owns flat and bounded result manifests and the catalog projection used by the freshness check. The Worker owns routing, discovery and protection of private asset paths. Response handling is shared through `http.mjs`. `static-assets.mjs` reads and decodes the asset binding for both JSON and text. |
| Public HTTP, agent and vision | `api/openapi.yaml`, `cloudflare-worker/src/api.mjs`, `cloudflare-worker/src/mcp.mjs`, `cloudflare-worker/src/agent-registration.mjs` | The API entry point delegates to `auction-api.mjs`, `vision-api.mjs`, `oauth-api.mjs` and the market handler. MCP delegates data reads to the same dispatcher. `auction-tools.mjs` supplies the shared MCP and WebMCP schemas, API queries and response decoding. Market signaling delegates to `market-signal.mjs`; `market-snapshot.mjs` owns reads and freshness windows shared with checkout. `auction-data.mjs` validates dataset IDs and owns access to manifests, issue shards and result chunks. `auction-search.mjs` owns stored-row search keys, matching tiers and Worker search ordering. `auction-index.mjs` decodes complete and historical index generations and applies scan bounds and overlap policy. Registration is backed by a Durable Object. `http.mjs` owns shared Web API transport, quotas and error translation. `vision-auth.mjs` owns first-party vision sessions and configured OAuth credentials; OpenAI transport and plate input normalization remain separate. |
| Browser views | `index.html`, `assets/index.js`, `assets/index.*.js`, `assets/decision.js`, `assets/camera.js` | The homepage assembles classic factories with static configuration and private DOM state. `ledger.css` is the core design layer, `info-shell.js` supplies shared navigation, and `auction-outcomes.js` supplies bilingual dispositions. `auction-filters.mjs` supplies discovery and row keys. `auction-comparisons.mjs` owns the historical cohorts, `auction-calendar.mjs` owns calendar exports, and `decision-core.mjs` retains the old import path for cached pages. `search-key.mjs` owns search keys and produces a classic artifact for direct-file homepage execution. |
| Refresh and publication | `refresh-worker/src/index.mjs`, `scripts/refresh_control.mjs`, `.github/workflows/auto-update.yml`, `.github/workflows/auto-heal.yml` | Observer reads source surfaces, records publication evidence, and manages refresh claims. `observation.mjs` reconciles source evidence, `publication.mjs` makes lease and acknowledgement decisions, `control-store.mjs` owns leases and probes, and `receipt-store.mjs` owns the committed receipt and both correction queues. `observer_receipts.py` qualifies status evidence for the auto-heal planner. Workflows hold deployment and repository permissions. The CLI owns local probe handoff and passes an explicit owned-lease identifier to workflow cleanup. Preserve independent E-Auction source coverage, fail-closed qualification, and the existing public snapshot on unverified input. |
| Market and introductions | `scripts/scrape_28car_market.py`, `cloudflare-worker/src/contact-unlock.mjs`, `services/whatsapp-introductions/src/server.mjs` | A private exact-plate signal snapshot supports bounded public responses. Paid contact unlock and buyer-confirmed introductions have different consent, payment and state contracts. Introductions own their encrypted workflow store and the OpenWA and Stripe adapters. |

`scripts/auction_datasets.py` owns dataset IDs, order and source directories.
The generated registry serves the Worker, browser pages and MCP tool schemas.
OpenAPI derives its inline dataset enums from the registry and endpoint scope.
CI checks the generated files and their agreement with the static API catalog.

The browser cache fingerprint uses the public staged files and service-worker
policy. The publish assembler supplies the server-only market asset boundary. The service worker limits cache retirement and offline reads to its own namespace. Live market responses bypass that cache. The Worker publishes the earliest active-offer expiry, which the browser uses to retire availability and actions.

Homepage preferences own the existing local storage keys and an in-memory fallback. The search data flow owns the requested page, committed page and navigation permissions. The result presenter renders translated pagination from that state, including during a pending request. Issue views read the selected page during their own rendering. The data flow validates the event feed, publishes committed issue result metrics and owns request deadlines through JSON body consumption. The issue view supplies the proceeds amount for the header and issue panel.

`auction-result-page.mjs` validates numbered result pages and shares the
single correction rule across the homepage, discovery and exact history.
Each owner retains its own submitted request and rendering state.

The row presenter owns table markup and uses the same plate description as
the homepage market flow and poster. A shared homepage source resolver
supplies the selected URL and file type to the row and issue views. The
poster supplies a public QR target when opened from a bundled file.

The browser asset compiler validates classic homepage dependencies against
script execution order when preparing the offline shell. It checks static module closure and the existence of declared runtime files.

The TVRM content parser owns header-date extraction for both incremental
builds and archive recovery. Each caller selects its document-open error policy.

## State and data ownership

| State | Authority | Derived state or readers |
| --- | --- | --- |
| Auction rows, dates, provenance and outcomes | Official results, workbook and PDF evidence, plus handouts in `config/auction_result_pages.json`, validated by `verified_auction_rounds.py` | Per-dataset manifests and issue shards, combined rows, search indexes, public API and generated pages. |
| Final issue counts | Outcome-enriched issue rows for child datasets, and visible issue rows for the aggregate | Issue manifests, single auction summaries, public API and audit. Integrity checks reject mismatches against issue shards. |
| Cross-dataset overlap evidence | Matching dated traditional results, evaluated by `legacy_auction_overlap.py` | `data/all.tvrm_legacy_overlap.json` attests to the build policy. Old snapshot readers still accept its historical coarse-key field. |
| Source and release state | D1 owns the active receipt digest, rollback generation, leases and pending corrections. R2 holds immutable receipt bodies, observations and separately validated market snapshots | CLI receipts, GitHub workflow outputs, published artifact hashes, and independent freshness checks. |
| Local publication handoff | Workflow lease outputs identify the local probe. The official source catalog carries the same probe ID and the current workflow run ID. | PDF preparation, catalog construction and acknowledgement use the selected lease. The acknowledgement client projects the catalog into the controller's existing source map. |
| Source parser evidence | `PdfParseCache` owns the byte snapshot and cache identity. A builder supplies its receipt observer explicitly. | Cold parses consume the snapshot, warm results retain the same identity, and the catalog checks that received hash against the current input. |
| TVRM recovery output | Archive repair becomes the final TVRM parser and replaces the incremental TVRM receipts when it completes. | Catalog verification checks the recovery inputs. Workbook enrichment follows the selected recovery output before public aggregation. |
| Publication verification and reports | `freshness_evidence.py` qualifies public file checks, and `verify_published_update.sh` sequences public file and market checks before workflow acknowledgement. | Update reports consume the deployment and verification outcomes. Historical reports read the selected commit and its parent for the data delta and label the checkout verification independently. |
| Hosted primary navigation | `info-shell.js` owns destinations, labels and the More menu. Each topbar declares its active page. | The homepage and camera keep their own locale controls. The information shell supplies both language routes for verified auction pages. |
| Homepage result ordering | `index.config.js` declares the supported browser modes, default and header actions. `index.state.js` owns URL parsing and reset. | The sort select, result presenter and filter summary read the same configuration. The first result request uses the mode selected during initialization. |
| Saved plates | `decision-shortlist.mjs` owns the browser's saved list, storage key and mutation order. | Search results, plate detail and shortlist controls send explicit save or remove actions. A list change invalidates any in-flight comparison. |
| Browser session and preferences | URL and homepage module state for the current search, browser storage for saved preferences and shortlist | The homepage data flow owns the active dataset manifest, issue metadata, issue cache and filter request. Views use its read interface. The homepage state flow initializes match mode from the URL for HTTP and direct-file use. The homepage and WebMCP share dataset choices through static configuration. WebMCP queries the public HTTP API. The service worker owns the versioned browser asset cache. Its shell dependencies come from markup and JavaScript module imports during asset generation. |
| Public API and auth | Worker route contracts, configured credentials, and registration Durable Object | HTTP caching and in-isolate quota counters are ephemeral. Signed vision sessions, OAuth tokens, and paid contact grants keep distinct validation and lifetime rules. |
| Market signals and payments | Source snapshot for sale signals, payment provider for payment facts, introductions service for consent and workflow transitions | Public exact-match outputs, checkout/grant metadata, encrypted workflow outbox and idempotent actions. |
| Analysis and telemetry | Browser event/outcome contracts and configured measurement sinks | AEO and traffic scorecards. Operator/test receipts are separate from user adoption. |

## Change surfaces

- Use `scripts/build_site.sh` for the maintained local build sequence,
  `scripts/check_site.sh` for Python and Node contracts. It shares `npm run test:node` with `npm test`. See `playwright.config.mjs`
  for the browser matrix. The Security workflow runs both main verification
  surfaces with installed dependencies. The site check enforces static import direction
  across Python builders and production ES modules.
- Prefer the existing source, runtime, or persisted-data owner when changing a
  rule. Preserve the shape and paths of public exports and offline data unless a
  separately reviewed migration covers their consumers.
- The [governance log](ARCHITECTURE_GOVERNANCE.md) tracks duplications, exceptions,
  decisions, and evidence still needed for each migration.
