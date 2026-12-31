# Weekly Plate.hk search report

This independent Worker has a scheduled handler only. It has no URL, public bucket, browser session, binding to the auction updater or access to the website's private datasets. The report runs at 01:00 UTC on Mondays (09:00 Hong Kong time). The website refresh workflow does not deploy this Worker.

## Reporting contract

Use a dedicated offline authorization issued for this Worker. Store its client ID, client secret and refresh token as a single JSON Worker secret named `GOOGLE_OAUTH` with fields `client_id`, `client_secret` and `refresh_token`. Use encrypted secret provisioning over stdin. Never put any credentials into the config, command arguments or logs.

The owner's Google permission is account-wide. At runtime the only allowed calls are Google's token refresh, identity verification, a GET for the Plate.hk domain and a read-only Search Analytics query on that exact property. Redirects are disabled. Email is restricted to the approved owner in the binding and checked against the verified Google email. The OAuth scopes are OpenID, email and webmasters.readonly.

Both comparisons end on the latest common finalized date, in Search Console's Pacific time. Totals are requested directly for web, generative AI within web, Hong Kong and mobile. The email omits free-form search parameters. The private snapshot includes returned page URLs and metrics. No Insights-only topic share is inferred. Delete obsolete reports under the operator's retention policy.

## AI landing-page topics

The email and the private snapshot’s `aiTopics` field group the existing AI page rows by URL path. Each page belongs to exactly one topic. Both languages use the same mapping. General lookup, directory, camera, prices and comparisons, mark histories, personalized results, E-Auction, other auction pages, availability, listings and a residual group exhaust the reported pages. An individual mark stays in plate histories regardless of its spelling. Search terms and query parameters do not select a topic.

Each period uses the sum of returned **page** impressions as its denominator. A Google result can show several pages, so this total can exceed property impressions. Topic CTR uses summed clicks divided by summed impressions. Share and CTR deltas are in percentage points. Comparisons cover the two consecutive 28-day windows even though the report runs weekly. A topic absent from either window has no delta. The versioned aggregate has no search terms or URLs. Google Insights query groups and their impression-share bands remain separate, with `groups` left null.

## Deployment and checks

Run from the repository root with the authorized recipient set in `REPORT_RECIPIENT` on the deployment host. Generated configs live in ignored storage. Confirm Email Sending is enabled for the sending domain, the recipient is verified and the private R2 bucket exists before deployment.

```sh
node --test tests/search_reports_test.mjs tests/search_topics_test.mjs
node report-worker/config.mjs idle
npx wrangler deploy --config .tmp/search-reports/wrangler.jsonc --dry-run
```

1. Deploy `idle` for initial setup, with no triggers. Provision the secret, then verify its name without printing its contents.
2. Generate and deploy `verify` once. A temporary three-minute trigger can run only within the 30-minute verification window. Keep this config unchanged through verification. Check the dated data against the independent baseline and inspect the receipt and actual mailbox. Regenerating the verification config creates another proof run.
3. Generate and deploy `weekly` after verification. Check the Monday-only schedule before retiring the previous scheduler. Use `idle` to stop the Worker if rollback is necessary.

Each mode uses the same deploy command without `--dry-run`. Workers in verification mode reject weekly events, and the weekly Worker ignores delayed verification events. Reports and mail receipts use separate verification and production paths. A production report lives under `reports/<end-date>/`, with a weekly completion marker keyed by scheduled date. Treat a sending receipt without acceptance as unresolved. Check the actual mailbox and provider before considering any recovery. Never resend automatically after an ambiguous outcome.

## Landing pages and acquisition

The Worker requests two additional web reports restricted to the fixed public terms in `opportunities.mjs`. It keeps one leading page per term by impressions, strips non-language variants from consideration and compares clicks only for the same pair. Query and page rows do not add up to property totals. Thresholds are review prompts. Sparse data or an API error is reported as unavailable. No Google AI query breakdown is requested. Traditional physical auctions and monthly or annual reports have their own URL categories.

The optional `GA4_VIEWER` binding must stay absent until separately authorized. It uses a dedicated platehk-analytics service account with Viewer access on Plate.hk only. Provision encrypted credentials via stdin. The only Analytics destination is the fixed Plate.hk Data API report with read-only scope. The private snapshot keeps counts by acquisition channel and event, with no GA client IDs, landing URLs or raw referrers. Hong Kong GA calendar dates and Pacific Search Console dates are not identical time intervals. Event counts measure activity and can repeat within a visit. Contact opens and reveals do not establish a completed enquiry. Missing events are not imputed. A failure of the optional source leaves the core report available.
