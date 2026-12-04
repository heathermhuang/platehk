# Cloudflare Workers migration handover

> Historical handover. Use [Architecture](./docs/ARCHITECTURE.md) for current
> runtime and component ownership, [Maintainer updates](./UPDATE.md) for
> production deployment, and [Security](./SECURITY.md) for access controls.

This project now has a full Cloudflare Workers runtime for the public site:
- static frontend files are served from Workers Assets
- `/api/*` dynamic routes are served by the Worker
- public data is served from `api/v1/*` static assets
- search uses canonical bounded indexes; results use issue shards and sorted dataset chunks
- OCR runs server-side through Workers AI or the configured OpenAI adapter
- protected OCR now also has OAuth 2.0 discovery and token issuance for machine clients
- worker now exposes a minimal streamable HTTP MCP endpoint at `/mcp`

The old hosted runtime is no longer part of the repository.

## What is already prepared

- Worker router:
  - `cloudflare-worker/src/index.mjs`
  - `cloudflare-worker/src/api.mjs`
  - `cloudflare-worker/src/auction-api.mjs`, `market-signal.mjs`, `vision-api.mjs`, and `oauth-api.mjs` own endpoint handling
  - `cloudflare-worker/src/http.mjs` owns shared HTTP transport
  - `cloudflare-worker/src/vision-auth.mjs` owns OCR credential issuance, verification, and discovery
- Wrangler config:
  - `wrangler.jsonc`
- Cloudflare publish build:
  - `scripts/build_cloudflare_public.py`
- Local env example:
  - `cloudflare-worker/.dev.vars.example`

## Runtime architecture

- Cloudflare Workers Static Assets serve the public frontend and static data.
- Worker handles dynamic API routes under `/api/*`.
- Search is built from canonical bounded indexes. Results use presets for the first amount-ranked pages, issue shards for date order, and sorted result chunks for other paginated sorts.
- OCR uses Workers AI or the configured OpenAI Responses adapter from the Worker.
- Machine clients can discover auth at `/.well-known/oauth-authorization-server` and obtain bearer tokens from `/api/oauth/token`.
- OAuth Protected Resource Metadata is published at `/.well-known/oauth-protected-resource`.
- MCP discovery is published at `/.well-known/mcp/server-card.json` and `/.well-known/mcp-server-card`.

## Public assets staged for Cloudflare

`python3 scripts/build_cloudflare_public.py` builds:
- root HTML pages
- `assets/`
- `data/`
- `plates/`
- `mcp/`
- `api/v1/`
- `api/openapi.yaml`
- `robots.txt`, `sitemap.xml`, `llms.txt`, `sw.js`

The default output at `.tmp/cloudflare-public` points to the latest successful
build. A failed build leaves that generation available. Managed deploy and
Playwright commands use a private build for the lifetime of the process.
`scripts/run_local.sh` pins the latest successful build so a rebuild does not
change the assets behind a running server.

For a manual check against the last complete build, pin it while Wrangler reads
it:

```bash
python3 scripts/build_cloudflare_public.py --reuse -- npx wrangler deploy --dry-run
```

## Worker env and bindings

Required for browser OCR:
- `APP_SECURITY_TOKEN_SECRET` (generate from at least 32 random bytes; no fallback key)

Required only for the OpenAI provider:
- `OPENAI_API_KEY` (native Workers AI uses the `AI` binding)

Wrangler selects `workers_ai` for this deployment. The Worker supplies the
default models. Use `CLOUDFLARE_VISION_MODEL` to override the native model or
`OPENAI_VISION_MODEL` to override the OpenAI model. The Node launcher passes
environment overrides through to the Worker.

`OPENAI_TIMEOUT_SECONDS` is the shared OCR timeout setting for both providers.
The default is 20 seconds and the minimum is five seconds. Workers AI caps
each attempt at 20 seconds and the total retry window at 30 seconds.
The legacy `OPENAI_BASE_URL` setting accepts equivalent spellings of
`https://api.openai.com/v1`. The adapter sends every OpenAI request to
`https://api.openai.com/v1/responses` with redirects disabled.

Optional OAuth configuration:
- `OAUTH_CLIENTS_JSON`
- `OAUTH_JWT_PRIVATE_JWK`
- `OAUTH_JWKS_JSON`

Set and verify the required camera OCR secret before deployment:

```bash
wrangler secret put APP_SECURITY_TOKEN_SECRET
npm run cf:secrets:check
```

## Commands

Install:

```bash
npm install
```

Build public assets:

```bash
npm run build:cloudflare:assets
```

Local dev:

```bash
npm run cf:dev
```

Deploy:

```bash
npm run cf:deploy
```

`npm run cf:deploy` builds the public assets, verifies required Worker secrets, then deploys.

## Migration-era follow-up notes

1. Replace isolate-local rate limiting with a Cloudflare-native control:
   - Rate Limiting binding
   - Durable Object
   - or another centralized counter
2. Keep Worker-specific QA coverage for the remaining protected and issue-detail routes:
   - `/api/issue`
   - `/api/vision_session`
   - `/api/vision_plate`
3. Validate Service Worker behavior under the new host and asset origin.
4. Keep public API docs and OpenAPI examples aligned to the clean Worker routes.

## Migration-era risk notes

- The Worker runtime is designed to preserve the current API contract first.
- The biggest remaining migration risk is operational parity around:
  - search ranking
  - canonical search-index and sorted-result-index availability
  - cache behavior
  - OCR token/session enforcement

The secrets check verifies names, not values or incident history. Runtime signing
fails closed without a dedicated secret of at least 32 bytes. Public JWKS output
uses an RSA public-field allowlist. Inspect prior deployed JWKS configuration and
rotate OAuth keys if private RSA components were ever exposed. The repair PR does
not establish that production credentials were safe before release.
