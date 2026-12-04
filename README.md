# Plate.hk

[![Live Plate.hk auction records search showing matches for 8889](docs/repo-cover-home.png)](https://plate.hk/?lang=zh&q=8889)

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache%202.0-111111.svg)](./LICENSE)
![Runtime: Python + Node](https://img.shields.io/badge/runtime-Python%20%2B%20Node-0f766e.svg)
![Deployment: Cloudflare Workers](https://img.shields.io/badge/deploy-Cloudflare%20Workers-f97316.svg)
![Data Source: HK TD](https://img.shields.io/badge/source-Hong%20Kong%20Transport%20Department-1d4ed8.svg)

Open-source search, audit, and publishing pipeline for Hong Kong vehicle registration mark auction results.

Plate.hk turns Transport Department source documents into a searchable static website, a public JSON API, SEO landing pages, and Cloudflare-ready deployment artifacts. The repository covers personalized marks, traditional TVRM auctions, E-Auction records, historical legacy ranges, and camera-assisted lookup. Camera search supports live preview, a locally previewed photo (up to 20 MB / 40 megapixels), and manual plate input. Selecting a photo does not upload it: AI Scan explicitly sends the selected photo after resizing, while live-camera scans send the guide-frame crop.

The current public UI uses a flat Ledger visual system: compact auction-record tables, square Hong Kong plate branding, dense generated plate pages, and separate Traditional Chinese and English legal/policy pages designed to stay calm and source-first rather than decorative.

## Live project

- Site: [https://plate.hk/](https://plate.hk/)
- Data guide and methodology: [https://plate.hk/about.html](https://plate.hk/about.html)
- API docs: [https://plate.hk/api.html](https://plate.hk/api.html)
- MCP docs: [https://plate.hk/mcp.html](https://plate.hk/mcp.html)
- Data audit: [https://plate.hk/audit.html](https://plate.hk/audit.html)
- [Public changelog](https://plate.hk/changelog.html) and [GitHub releases](https://github.com/heathermhuang/platehk/releases)
- Popular plates: [https://plate.hk/plates/](https://plate.hk/plates/)
- Featured plate directory: [https://plate.hk/plates/directory/index.html](https://plate.hk/plates/directory/index.html)

## Project docs

- Contribution guide: [CONTRIBUTING.md](./CONTRIBUTING.md)
- Architecture and ownership: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)
- Security posture: [SECURITY.md](./SECURITY.md)
- Maintainer update workflow: [UPDATE.md](./UPDATE.md)
- API implementation notes: [api/README.md](./api/README.md)
- OpenAPI spec: [api/openapi.yaml](./api/openapi.yaml)
- MCP implementation notes: [mcp/README.md](./mcp/README.md)
- Agent guide and public skill: [agent.md](./agent.md), [skill.md](./skill.md)
- SEO/AEO measurement baseline: [docs/SEO_AEO_BASELINE.md](./docs/SEO_AEO_BASELINE.md)
- Growth measurement: [docs/GROWTH_MEASUREMENT.md](./docs/GROWTH_MEASUREMENT.md)
- Verified auction rounds: [docs/AUCTION_RESULTS.md](./docs/AUCTION_RESULTS.md)
- Paid seller contact: [docs/whatsapp-contact-unlock.md](./docs/whatsapp-contact-unlock.md)

### Historical notes

The [Cloudflare migration handover](./CLOUDFLARE_WORKERS_HANDOVER.md), dated `HANDOFF_*` files in [docs/](./docs/), and the [May recovery plan](./docs/PLAN_RECOVERY_2026-05-06.md) record earlier project states. Use the architecture and maintainer guides above for current instructions.

## At a Glance

- Public-facing search experience for Hong Kong plate auction history
- Verifiable source links back to official Transport Department documents
- Paginated, source-linked historical comparison cohorts for eligible two-letter plate patterns, including marks without an exact sale; displayed percentiles are past-sale distributions, never current valuations or official mark classifications
- Static-first architecture with Cloudflare Worker APIs and prebuilt JSON shards
- Built-in audit surface for source coverage, parse quality, and release confidence
- Flat Ledger UI tuned for auction records, compact tables, generated plate pages, and share posters

## What This Repo Includes

- Searchable auction data for Hong Kong plate sales across multiple datasets
- A static frontend with issue shards, bounded search indexes, chunked result exports, and SEO pages
- Source-grounded Dataset and Breadcrumb structured data on generated plate pages
- Agent-readable citation guidance through `llms.txt`, `agent.md`, API discovery, and MCP
- A public `/api/v1` JSON surface for dataset browsing
- Camera-assisted lookup via the Cloudflare Worker runtime
- Fresh exact-plate sale signals and HK$99 access to eligible advertised seller mobile numbers
- OAuth 2.0 client-credentials discovery for protected OCR access
- OAuth Protected Resource Metadata for agent auth discovery
- MCP Server Card plus a streamable HTTP `/mcp` transport for agent tool discovery
- Bilingual Terms and Privacy pages that document analytics, OCR, APIs, share posters, local storage, and source verification boundaries
- Build scripts for ingestion, normalization, validation, and release packaging

## Data Coverage

The [verified auction results archive](https://plate.hk/auction-results/index.html)
publishes selected rounds with complete handout results, including unsold and
special-fee outcomes. The archive lists its current coverage. Its Traditional
Chinese and English Atom feeds announce newly verified rounds. Search and the
public API cover the broader indexed auction history.

- `all`: combined, deduplicated results with `dataset_key` on each record
- `pvrm`: personalized vehicle registration marks
- `tvrm_physical`: traditional plate live auctions
- `tvrm_eauction`: 拍牌易 records
- `tvrm_legacy`: historical `1973-2006` year-range records

## Quick Start

Use Python 3.12, Node.js 22 and npm to match CI.

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
npm ci
./scripts/run_local.sh 8080
```

The local launcher stages the checked-in public data. See [the contributor workflow](./CONTRIBUTING.md) for rebuilding auction data and running the full test suite.

Open [http://127.0.0.1:8080](http://127.0.0.1:8080), then stop the server with:

```bash
./scripts/stop_local.sh 8080
```

## Common Commands

| Task | Command |
| --- | --- |
| Rebuild all site assets and generated data | `./scripts/build_site.sh` |
| Run syntax checks and tests | `./scripts/check_site.sh` |
| Install Chromium and Safari/WebKit test browsers | `npx playwright install chromium webkit` |
| Run browser journeys and shared design checks | `npm run test:e2e -- --workers=1` |
| Run targeted Safari/WebKit compatibility checks | `npm run test:e2e -- --project=webkit-desktop --project=webkit-mobile --workers=1` |
| Run secrets and dependency security checks | `./scripts/check_security.sh` |
| Check generated duplicate artifacts | `python3 scripts/check_duplicate_generated_artifacts.py` |
| Initialize private SEO/AEO measurement templates | `python3 scripts/build_seo_aeo_baseline.py --init` |
| Build the private SEO/AEO scorecard | `python3 scripts/build_seo_aeo_baseline.py` |
| Refresh a bounded 28car signal slice | `python3 scripts/scrape_28car_market.py --max-pages 25` |
| Refresh all reported 28car listing pages | `python3 scripts/scrape_28car_market.py --max-pages 0` |
| Compare production freshness against local outputs | `python3 scripts/check_production_freshness.py --fail-on-drift` |
| Build Cloudflare static publish directory | `python3 scripts/build_cloudflare_public.py` |
| Start local Cloudflare Worker dev | `npm run cf:dev` |
| Check Cloudflare Worker secrets | `npm run cf:secrets:check` |
| Deploy Cloudflare Worker | `npm run cf:deploy` |
| Deploy a fresh market snapshot from CI | `npm run cf:deploy:ci` |
| Publish official data with the previous complete market snapshot | [Auto Update Data](./UPDATE.md#conditional-cloud-refresh) |
| Build release archive | `./scripts/package_release.sh` includes static pages, verified auction results and their Atom feeds. Local private market inputs stay outside the archive. |
| Fast release smoke check | `./scripts/release_ready.sh --fast` |

## Architecture

The current production shape is:

- Cloudflare Static Assets serves the frontend and prebuilt public data
- The application Worker handles `/api/*` routes and vision-assisted lookup
- The refresh Worker records official-source observations and coordinates scheduled publication
- Camera and uploaded-photo OCR use the native `AI` binding with `VISION_PROVIDER=workers_ai` and the configured Qwen vision model. Requests retain same-origin/session checks and image limits; inference has a time limit and bounded output. Photo selection stays local until AI Scan. The OpenAI adapter remains available for deployments that explicitly configure it.
- The Worker performs exact-plate lookups against a non-browsable, minimal external-sale signal asset
- Eligible sale signals link to the seller mobile checkout
- Canonical bounded indexes power search, issue shards power date browsing, and sorted result chunks back paginated result views
- SEO pages under `plates/` expose source-linked popular plate results; the directory links every selected page in plain HTML

See [Architecture](./docs/ARCHITECTURE.md) for the runtime diagram, data ownership and release boundaries.

## Frontend and Design System

The production frontend is intentionally static-first and style-light:

- `assets/ledger.css` carries the current flat Ledger visual layer across the homepage, policy pages, camera page, API/audit pages, and generated plate pages
- `assets/info-shell.js` gives About, Terms, Privacy, Changelog, Audit, API, MCP, and Popular Plates one shared header, active navigation state, one-language-at-a-time copy and links, and a grouped footer
- `assets/popular-index.js` adds filtering and staged disclosure to the Popular Plates index while leaving every plate link visible when JavaScript is unavailable
- `assets/logo.svg` and `assets/favicon.svg` use a compact yellow Hong Kong rear-plate mark with centered `PLATE / HK` text
- Search result rows are tuned as dense auction ledger records on desktop and readable cards on mobile
- `assets/index.share.js` generates branded share posters in-browser from the current row data
- `scripts/build_popular_plate_pages.py` regenerates the `plates/` SEO pages with the same Ledger styling
- The plate page generator retains a sitemap modification date when substantive HTML is unchanged; static URLs omit the optional date

## Why It Feels Professional

- Static artifacts are generated, validated, and packaged from a reproducible pipeline
- Search results are designed to be traceable back to the official published source
- Cloudflare-ready deployment keeps the runtime small while preserving a public data surface
- Audit and security workflows are documented in-repo instead of living in tribal knowledge

## Repository Guide

| Path | Purpose |
| --- | --- |
| `assets/` | Frontend JavaScript, styles, and page-specific UI logic |
| `data/` | Generated data, audit reports, search indexes, and workbook sources |
| `api/v1/` | Public static API payloads derived from generated data |
| `plates/` | Generated SEO landing pages for popular plates |
| `cloudflare-worker/` | Worker runtime for API routes and vision lookup |
| `refresh-worker/` | Source observations, refresh coordination and private publication receipts |
| `scripts/` | Build, validation, packaging, and data-update scripts |
| `config/seo-aeo-prompts.json` | Versioned bilingual search and AI-citation measurement corpus |

## Key Generated Outputs

These are the artifacts most contributors need to understand:

| Output | Purpose |
| --- | --- |
| `data/issues.manifest.json` and `data/issues/*.json` | PVRM issue shards used by the frontend |
| `data/tvrm_physical/issues.manifest.json` and `data/tvrm_physical/issues/*.json` | Physical TVRM issue shards |
| `data/tvrm_eauction/issues.manifest.json` and `data/tvrm_eauction/issues/*.json` | E-Auction issue shards |
| `data/tvrm_legacy/issues.manifest.json` and `data/tvrm_legacy/issues/*.json` | Historical year-range TVRM shards |
| `data/all.search.meta.json` | Aggregate search metadata |
| `data/all.prefix1.top200.json` | Lightweight preview index for broad “all plates” queries |
| `data/all.prefix2/`, `data/all.char1/`, and `data/all.bigram/` | Compact complete prefix and bigram indexes for fast arbitrary-plate searches |
| `data/hot_search/` | Cached results for high-frequency queries such as `88`, `8888`, and `HK` |
| `data/all.tvrm_legacy_overlap.json` | Deduplication hints for cross-dataset aggregation |
| `data/audit.json` | Audit view payload listing source coverage and parse quality |
| `data/market/28car.active.json` | Gitignored 28car signal snapshot with plate, price, listing reference and freshness |
| `api/v1/*/results.chunks.json` and `api/v1/*/results.sorted/` | Full-dataset export manifests and bounded sort indexes for paginated results |
| `api/v1/` | Static API payloads consumed by external clients and the site |

The dynamic search API returns paging metadata plus a `rows` array. Complete static exports start at `api/v1/{dataset}/results.chunks.json`; resolve each manifest `chunks[].file` under the same dataset path.

The historical workbook sources remain in-repo because they are still part of the build graph:

- `data/TVRM auction result (1973-2026).xls`
- `data/TVRM auction result (2006-2026).xlsx`

## Auction outcomes

Every published record carries `result_status`: `sold`, `assigned_special_fee`,
`unsold`, or `unknown`, plus an English `result_text`. Search, camera, plate pages,
shortlists and posters show bilingual outcome labels. An amount alone never
establishes a sale; unsold amounts are null. Comparisons use confirmed sales only.
The canonical build retains PDF amount markers and workbook dispositions, merges
verified handout outcomes by dataset/date/mark, and restores omitted unsold marks
only for those verified rounds. Older unreviewed outcomes remain explicit unknowns.
The audit page distinguishes format checks, indexed coverage and fully verified
handouts. See [the outcome contract](docs/AUCTION_OUTCOMES.md).

## Data Source and Verification

Plate.hk is built from Hong Kong Transport Department publications and bundled legacy workbook sources.

- Official source documents remain the source of truth
- Auction records come from Transport Department result PDFs and official workbook exports, not a DATA.GOV.HK vehicle-registration-mark auction dataset
- Search results link to the official source or a verified archive copy when the original URL has been retired
- If a generated record disagrees with an official handout or workbook, the official publication should prevail

## Updating Data

When new auction records are published, rebuild the generated artifacts before opening a PR:

```bash
bash scripts/build_site.sh
```

For the contributor workflow, review [CONTRIBUTING.md](./CONTRIBUTING.md).

## External sale signals and seller contact

The Worker checks exact plate matches against the private 28car snapshot. The
homepage uses same-origin batches of up to 200 exact candidates, and individual
plate pages use `GET /api/market_signal?plate=...`. The browser shows fresh
asking prices and observation times. Buyer pages omit direct links to listings.
The Worker blocks direct access to the underlying market and contact shards.

Eligible listings offer a [one-time HK$99 seller mobile unlock](./docs/whatsapp-contact-unlock.md)
through Stripe Checkout. Plate.hk shows the advertised Hong Kong mobile number
after payment verification. WhatsApp availability is unverified. The public
signal API exposes unlock eligibility and the fee. Seller numbers use a separate private
snapshot and are revealed only through the verified purchase flow.

The daily market workflow requires a fresh, complete snapshot. The official
data workflow can use the previous complete snapshot from private R2 and hides
expired offers. See the [update and expiry procedures](./UPDATE.md#marketplace-failure-and-expiry).
The [HK$199 WhatsApp introduction pilot](./services/whatsapp-introductions/README.md)
is a separate service with its own activation checks.

## Security

- Review [SECURITY.md](./SECURITY.md) before changing public endpoints, OCR flows, or deployment boundaries
- Run `python3 scripts/scan_repo_secrets.py` if you touched config, CI, or API-adjacent code
- Do not commit credentials, tokens, or local environment files
- Browser camera OCR requires a dedicated `APP_SECURITY_TOKEN_SECRET` generated from at least 32 random bytes; set it with `wrangler secret put APP_SECURITY_TOKEN_SECRET`. All three app deployment commands run `npm run cf:secrets:check`; this checks secret names only. The Worker also rejects missing or short signing secrets at runtime. Rotating this secret invalidates existing five-minute vision sessions.
- The configured `workers_ai` provider uses the `AI` binding. An OpenAI deployment additionally needs `OPENAI_API_KEY` (`wrangler secret put OPENAI_API_KEY`); its endpoint is restricted to `https://api.openai.com/v1/responses`, with redirects disabled.
- Browser OCR sends the session credential in `X-Vision-Token` so authentication precedes image-body ingestion. OAuth clients continue to use `Authorization: Bearer …`.
- Analytics retains aggregate lookup outcomes and opt-out controls but does not export raw plate values.
- Protected agent-facing OCR auth is published via `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, and `/.well-known/jwks.json`
- `/.well-known/oauth-protected-resource` describes the origin; the OCR-specific metadata is at `/.well-known/oauth-protected-resource/api/vision_plate`. Resource identifiers use the resource origin independently of `OAUTH_ISSUER`; OCR token audiences and access checks are unchanged.
- `/auth.md` documents optional anonymous agent registration, 24-hour public-read credentials, one-time transfer of revocation control at `/agent/claim`, and immediate revocation. Credentials grant only `auction:read`; OCR still requires separately approved client credentials. The `AGENT_REGISTRATIONS` SQLite-backed Durable Object binding is created by the checked-in Wrangler migration. Registrations store credential hashes, expire automatically, and have persistent per-IP and global creation limits. No personal identity is asserted or user account linked.
- `node scripts/check_agent_registration.mjs https://plate.hk` verifies registration, public search/MCP use, scope boundaries, one-time claim, and immediate revocation with one temporary registration. It revokes that registration in a `finally` block and prints only a credential-free receipt. The normal post-deploy verification runs this check before publication is acknowledged.
- `/.well-known/poppy.json` publishes Personal Agent Protocol 0.2 website-only discovery. Agents browse as ordinary signed-out visitors; the manifest advertises no session bridge, account tokens, or delegated API access.
- ARD capability discovery is published at `/.well-known/ard.json`, with `/.well-known/ai-catalog.json` as a compatibility alias, public CORS, `Link` headers, and a robots.txt `Agentmap`. Entries reference the existing MCP server, OpenAPI document, and public data skill.
- robots.txt declares `search=yes, ai-input=yes, ai-train=no` Content Signals; source attribution and upstream data terms still apply.
- DNS discovery has a bounded setup script: `python3 scripts/configure_agent_discovery_dns.py` prints the proposed records, `--check` inspects the existing zone, and `--apply` creates missing records. It never edits or deletes an existing record and refuses conflicting values. The manual `Configure Agent Discovery DNS` workflow uses the existing Cloudflare repository secret; it requires Zone Read and DNS Edit for `plate.hk`. The SVCB record advertises the existing public MCP server, with the draft's experimental `key65400` capability-card locator; the TXT record advertises ARD. DNSSEC remains a separate zone/registrar setting and is not modified by this script.
- The worker expects `OAUTH_CLIENTS_JSON`, `OAUTH_JWT_PRIVATE_JWK`, and `OAUTH_JWKS_JSON` to issue and verify bearer tokens for `/api/vision_plate`
- The worker now also serves a public MCP transport at `/mcp` with discovery at `/.well-known/mcp/server-card.json` and `/.well-known/mcp-server-card`

## License

Repository code is published under the [Apache License 2.0](./LICENSE).
The [public-data skill](./skill.md) and [issue-inspector skill](./.well-known/agent-skills/platehk-issue-inspector/SKILL.md)
declare MIT in their own metadata. The bundled [QR library](./assets/vendor/qrcode-generator.js)
carries its upstream MIT notice. See the [data guide](https://plate.hk/about.html)
for auction-source provenance and the [site terms](https://plate.hk/terms.html?lang=en)
for use of the website and its data.

## Plate decision tools

Price lookup, budget/pattern discovery, exact history and structural comparisons,
browser-local shortlists, official availability guidance and calendar reminders are
documented in [Decision tools](docs/DECISION_TOOLS.md).
