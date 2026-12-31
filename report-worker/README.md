# Weekly Plate.hk search report

This independent Worker has a scheduled handler only. It has no URL, public bucket, browser session, binding to the auction updater or access to the website's private datasets. The report runs at 01:00 UTC on Mondays (09:00 Hong Kong time). The website refresh workflow does not deploy this Worker.

## Reporting contract

Use a dedicated offline authorization issued for this Worker. Store its client ID, client secret and refresh token as a single JSON Worker secret named `GOOGLE_OAUTH` with fields `client_id`, `client_secret` and `refresh_token`. Use encrypted secret provisioning over stdin. Never put any credentials into the config, command arguments or logs.

The owner's Google permission is account-wide. At runtime the only allowed calls are Google's token refresh, identity verification, a GET for the Plate.hk domain and a read-only Search Analytics query on that exact property. Redirects are disabled. Email is restricted to the approved owner in the binding and checked against the verified Google email. The OAuth scopes are OpenID, email and webmasters.readonly.

Both comparisons end on the latest common finalized date, in Search Console's Pacific time. Totals are requested directly for web, generative AI within web, Hong Kong and mobile. The email omits free-form search parameters. The private snapshot includes returned page URLs and metrics. No Insights-only topic share is inferred. Delete obsolete reports under the operator's retention policy.

## Deployment and checks

Run from the repository root with the authorized recipient set in `REPORT_RECIPIENT` on the deployment host. Generated configs live in ignored storage. Confirm Email Sending is enabled for the sending domain, the recipient is verified and the private R2 bucket exists before deployment.

```sh
node --test tests/search_reports_test.mjs
node report-worker/config.mjs idle
npx wrangler deploy --config .tmp/search-reports/wrangler.jsonc --dry-run
```

1. Deploy `idle` for initial setup, with no triggers. Provision the secret, then verify its name without printing its contents.
2. Generate and deploy `verify` once. A temporary three-minute trigger can run only within the 30-minute verification window. Keep this config unchanged through verification. Check the dated data against the independent baseline and inspect the receipt and actual mailbox. Regenerating the verification config creates another proof run.
3. Generate and deploy `weekly` after verification. Check the Monday-only schedule before retiring the previous scheduler. Use `idle` to stop the Worker if rollback is necessary.

Each mode uses the same deploy command without `--dry-run`. Workers in verification mode reject weekly events, and the weekly Worker ignores delayed verification events. Reports and mail receipts use separate verification and production paths. A production report lives under `reports/<end-date>/`, with a weekly completion marker keyed by scheduled date. Treat a sending receipt without acceptance as unresolved. Check the actual mailbox and provider before considering any recovery. Never resend automatically after an ambiguous outcome.
