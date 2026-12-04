# Contributing

Thanks for contributing to Plate.hk.

## Scope

- Search and data products for Hong Kong vehicle registration mark auctions
- Static site assets, public API payloads, and data-generation scripts
- Source-of-truth data comes from Transport Department publications and bundled legacy workbooks

## Local setup

Follow the [Quick Start](./README.md#quick-start) to install the locked dependencies
and start the local site. For the full validation suite, also install the
introduction service's test dependencies:

```bash
npm ci --prefix services/whatsapp-introductions
```

## Common workflows

Rebuild the site and generated artifacts:

```bash
./scripts/build_site.sh
```

Run the validation suite:

```bash
./scripts/check_site.sh
```

Run the tracked-secret and dependency audit:

```bash
./scripts/check_security.sh
```

## Data updates

When new auction records are published, regenerate the derived artifacts before opening a PR:

```bash
bash scripts/build_site.sh
```

When changing search-key rules or a shell page's script or stylesheet references,
regenerate the checked-in browser assets with `python3 scripts/browser_assets.py`.
Deployment staging builds its own inventory from the versioned HTML.

## Pull requests

- Keep changes scoped and explain whether they affect generated data, frontend behavior, or both.
- Add a dated entry in `assets/changelog-releases.mjs` for public changes. Give it a stable ID, English and Traditional Chinese copy, and the related PR number or numbers. Use the Hong Kong calendar date. For internal changes covered by the check, give a reason in the PR description as `Changelog: no public impact - reason`.
- Include the official source URL or document reference when adding or correcting auction data.
- Call out any intentional schema, cache, or service-worker changes.
- Do not commit secrets, credentials, or local config files.

## GitHub releases

After verifying production, publish a GitHub Release for a user-facing milestone with a dated tag and the deployed source commit. Link the relevant public changelog entries. Routine generated data refreshes appear in the site’s audit status.

## Security

- Review [SECURITY.md](./SECURITY.md) before changing public endpoints or OCR flows.
- Use placeholder values in examples.
- Run `python3 scripts/scan_repo_secrets.py` before shipping if you touched config, CI, or API code.
