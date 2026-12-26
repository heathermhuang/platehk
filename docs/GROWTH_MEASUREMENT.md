# Search growth and repeat use

Review Hong Kong Web-search acquisition, useful lookup outcomes, and repeat use
as separate measurements. Traffic and source correctness alone do not establish
that Plate.hk is the preferred source.

## Three operating measures

| Measure | Definition | Source and action |
| --- | --- | --- |
| Hong Kong organic acquisition | Clicks, impressions and CTR for equally long consecutive periods, filtered to Hong Kong and Web search | Search Console; inspect query position and intent before changing a landing page |
| Lookup outcomes | `lookup_success / lookup_complete` for any result, and `lookup_exact_match / lookup_complete` for an exact mark, with no-result rate and errors alongside them | GA4 events; split by action, dataset and match mode before identifying difficult lookups |
| Returning Hong Kong users | Returning users divided by total users for the same reporting period and country | GA4 country report; assess whether useful features encourage repeat visits |

Returning-user share is not seven-day or thirty-day cohort retention. Use GA4's
same-age retention cohorts for those questions. Do not add new and returning
users together: a person can belong to both groups during a reporting period.

## Event contract

| Event | Meaning |
| --- | --- |
| `lookup_complete` | A valid, nonempty first-page lookup returned a visible result or an empty answer and remained settled for 1.5 seconds, or was committed with Enter or leaving the input; a plate-history navigation is immediate |
| `lookup_success` | That lookup returned at least one record; this does not prove satisfaction, accuracy or availability |
| `lookup_exact_match` | A settled lookup displayed at least one record matching the full normalized mark; this does not prove satisfaction, accuracy or availability |
| `lookup_no_result` | That lookup returned no records; this is distinct from a request failure |
| `lookup_error` | A valid first-page lookup could not be loaded |
| `plate_detail` | A dynamic or static plate-detail page was opened |
| `shortlist_save`, `compare_view`, `calendar_save` | Existing save, comparison and calendar actions |
| `auction_result_view` | A complete verified auction-round page was opened |
| `results_feed_open`, `results_feed_copy` | Interest in the feed; actual reader subscriptions cannot be observed |

`action` separates `main_lookup`, `plate_history`, and `round_lookup`. Parameters
include the public dataset, issue, result count, exact-match flag, elapsed time,
`match_mode`, the round's `outcome_filter`, and `result_outcome` (`found` or `empty`). Unfiltered browsing, invalid input,
pagination and identical incidental re-renders are excluded from lookup outcome
counts. Intentional input changes and retries can produce new observations.
Outcome counts are not distinct users or a person-level conversion funnel.
An empty result within one round is not equivalent to an empty full-history
search. A settled query can still be an intermediate or exploratory query;
settling is an observable interaction boundary, not proof of intent.

Product events from this release carry `measurement_version=settled_v2`.
The earlier implementation counted results after short typing pauses or each
round input change. Do not compare the old aggregate lookup rate directly with
this version or interpret fewer events as a traffic loss. Keep each version and
collection period explicit; new event definitions do not backfill historical data.

The shared analytics module honors DNT, Global Privacy Control, the existing
local opt-out and the production-host restriction. Page URLs and referrers omit
query strings. Only `utm_source`, `utm_medium` and `utm_campaign` values matching
a bounded public slug are copied into GA4's campaign fields before the search
UI updates the URL; source and medium must both be valid. Query text, raw URLs,
email addresses and other URL parameters are not copied into campaign fields.
The normalized mark is used in page memory and omitted from the GA4 event.
Do not put personal data in
campaign tags or register individual plate values as custom dimensions.

## GA4 setup and verification

Use the existing Plate.hk property and web stream.

1. Verify real events in Realtime after the release. A queued browser event is
   not proof that GA4 received it.
2. Register event-scoped dimensions for `action`, `dataset`, `result_outcome`,
   `exact_match`, `match_mode`, `outcome_filter` and `measurement_version` if they
   are not already registered. Register `result_count`
   and `duration_ms` as event-scoped custom metrics if numerical breakdowns are
   needed. Keep the public plate value out of custom dimensions.
3. Use `lookup_exact_match` as the primary lookup key event. Keep
   `lookup_success` as the broader found-record measure. Neither represents a
   purchase or verified satisfaction; do not silently redefine any existing
   advertising conversion or delete historical configuration.
4. Build a Country × Event name report with Event count, and a Country report
   with Total users and Returning users. Inspect Hong Kong, mobile versus
   desktop, acquisition channels and landing pages using the same period.
5. Record reporting dates, filters, thresholding and collection start date.
   New custom definitions and outcome events are not historical backfills.
6. Verify an approved campaign link in Realtime and its source/medium in the
   acquisition report. Browser configuration or a successful deployment alone
   does not prove GA4 ingestion or explain an earlier Direct-traffic spike.

Google's [event parameter guidance](https://support.google.com/analytics/answer/13675006)
explains the difference between sending parameters and reporting them.

## Reproducible private scorecard

Export two **single-period** Search Console CSV ZIPs for consecutive complete
28-day windows. Use identical filters: property `plate.hk`, Search type `Web`,
Country `Hong Kong`. The export must include `Chart.csv` and `Filters.csv`;
`Queries.csv` and `Pages.csv` supply the optional opportunity breakdowns.
Enable all four performance metrics before exporting the query breakdown.

Export the GA4 reports above as English CSV. The event export must have
`Country`, `Event name`, and `Event count`; the user export must have `Country`,
`Total users`, and `Returning users`. Use one row per country/event and one row
per country respectively. Record the GA4 date selection explicitly.
For the new lookup definition, include `Measurement version` in the event
export and pass `--ga4-measurement-version settled_v2`. The scorecard rejects
mixed versions and keeps an absent exact-match measure unavailable. A report
whose version dimension has not yet been registered cannot prove that scope.

Keep all exports and results in the gitignored `.private/` directory:

```sh
python3 scripts/build_traffic_scorecard.py \
  --gsc-current .private/gsc-current.zip \
  --gsc-previous .private/gsc-previous.zip \
  --ga4-events .private/ga4-events.csv \
  --ga4-users .private/ga4-users.csv \
  --ga4-start YYYY-MM-DD --ga4-end YYYY-MM-DD \
  --output .private/traffic-scorecard.json
```

The script recomputes CTR and impression-weighted position from daily chart
rows, checks comparison windows/scopes, preserves all exported filters, and
keeps unavailable measurements explicit. It never sums distinct users across
countries. It rejects contradictory outcome counts. The new outcome events
must have been collected for the selected period before comparing them.

Search Console [exports](https://support.google.com/webmasters/answer/12919797)
can be truncated and can encode unavailable UI values as zero. Anonymous
queries are included in unfiltered chart totals but omitted from query tables;
see [query limitations](https://support.google.com/webmasters/answer/17011259).
Use chart totals rather than summing exported queries.

## Archive, feed and source guardrails

The verified archive starts with each dataset's first reviewed handout.
Official refreshes add new rounds when their complete handouts reconcile with
the indexed marks, amounts, dispositions and official proceeds. Both languages
use the same verified source pages and PDF hash. Mixed or mismatched handouts
require review before publication.

The Atom feeds are `/auction-results/feed.xml` and
`/auction-results/en/feed.xml`. Entry IDs are the canonical round URLs; update
dates come from the recorded verification dates, never the daily build clock.
Readers manage subscriptions. Calendar downloads are separate reminders and
do not automatically refresh.

## Evidence required for a preferred-source claim

Maintain a fixed set of result/price queries and compare Hong Kong visibility
with relevant alternatives over repeated complete periods. Pair that with
repeat use and a representative first-choice study of buyers and collectors.
Record the sample, questions, alternatives and observation dates. Rankings,
feed clicks, deployments and correct source tables cannot alone establish
market share, preference or AI citation uptake.

Raw plate values remain in local lookup state for rendering and consecutive-query
deduplication; they are not sent as GA4 event parameters. The page location and
referrer omit query strings and fragments. This change does not delete historical
GA4 data or establish the property's retention settings.

## Listing and contact funnel

In GA4, compare distinct users at each step in a closed funnel. Use a separate
open funnel for visitors who land directly on a listing or contact page.

1. Start with `lookup_complete` or `plate_detail`.
2. `listing_shown` counts a rendered listing panel, including similar marks
   and offers without a phone. A panel can represent more than one listing.
3. `contact_open` starts the listing check. `contact_ready` means the HK$99
   button is available. `contact_unavailable` includes failed checks.
4. `checkout_start` counts payment button presses. `checkout_redirect` records
   receipt of a Stripe destination before navigation. `checkout_error` and
   `checkout_cancel` identify failed starts and cancellation returns.
5. `payment_verified` records a browser return after the Worker verified a paid
   session. `contact_revealed` follows display of the number. `contact_reopened`
   records a successful read through the saved purchase in that browser.
   Replaying a return URL can repeat events. Buyers who do not return can be
   absent. Reconcile unique paid sessions and refunds in Stripe using the
   seller_whatsapp_unlock purpose, with contact_fulfillment_version as the
   fulfillment marker. Never put Stripe identifiers or contact data in GA4.

Review `contact_pending`, `contact_expired`, `contact_refunded`,
`contact_browser_required`, `contact_rejected` and `contact_error` separately.
Exclude the PlateHK-agent-registration-verification user agent from edge
counts of buyer activity. Its release check deliberately expects HTTP 403
on the reveal endpoint. Separate Cloudflare-AI-Search-External traffic from
interactive comparison lookups. User agents are descriptive only.

For main search, each uncached listing lookup emits `market_requested` and
one of `market_complete`, `market_cancelled`, `market_timeout` or `market_error`
if the page remains open. One lookup may require multiple HTTP batches.
Compare timeouts plus errors to completed, timed-out and errored lookups.
Report superseded requests separately. Register duration_ms as an event-scoped
custom metric to inspect timings. Opt-outs and page exits limit coverage.

The daily coverage job checks the last completed forced market publication,
then the production index, two historical outcomes and comparable sales.
The publication workflow also checks a fresh exact listing against its
private snapshot. An overdue job fails before the normal 72-hour expiry.

## Eligible offers and the HK$99 wording test

Use the deployment time as the start of the new series. Exclude tagged QA
sessions. Compare Hong Kong mobile and desktop separately. Keep the existing
listing_shown event for continuity. It counts panel renders, including listings
that do not have an eligible phone.

- unlock_exact_view and unlock_exact_click cover the exact main search offer.
  unlock_similar_view and unlock_similar_click cover a different suggested
  plate. unlock_detail_view and unlock_detail_click cover exact history and
  static plate pages. unlock_row_view and unlock_row_click cover row buttons.
  A view requires at least half the eligible control in view in a visible tab,
  or an activation. Repainting the same result does not add another view.
  Count distinct users per step and avoid adding surfaces together.
- Build a closed funnel per surface from its view to click, contact_ready,
  checkout_start, checkout_redirect, payment_verified and contact_revealed.
  Separate reopened contacts. Compare completed payments against Stripe.
- With analytics and browser storage available, the ready screen assigns a
  browser at random to the base or support message with equal probability.
  The support message explains reopening and refund review. Both charge
  HK$99. Paid returns, saved purchases and cancellation returns stay out.
  Compare unique users with offer_base_pay after offer_base_view and
  offer_support_pay after offer_support_view. Count checkout errors separately.
  Review confidence intervals and paid completion before choosing wording.
  Low volumes can leave the result inconclusive.
- The optional single-choice responses are objection_price, objection_available,
  objection_trust, objection_browsing and objection_checkout. They reflect
  volunteered reasons, not all visitors who leave. A respondent may later pay.
- search_saved, search_resumed, watch_alert_open, search_removed and
  watch_feed_copy measure activity with saved searches. Feed copies do not
  confirm subscriptions. Compare returning users and repeat lookup activity
  over equal periods. The saved search itself stays out of the event payload.

## Exact lookup coverage

Use the Hong Kong report for the same complete days and release. The intent
proxy is a settled first page, all datasets, exact mode, no round filter.
The browser joins the exact plate to its 28car result in memory. It sends
only one bounded outcome name for each completed pair. A similar offer
cannot count for the exact plate.

- Use demand_eligible, demand_listed (fresh but no eligible contact) and
  demand_absent as the known denominator. Divide the first by this sum for
  contact coverage and the first two combined by this sum for offer coverage.
  Counts are weighted by lookup frequency. Distinct marks cannot be recovered
  from these events. A page closed before resolution may have no outcome.
- Report demand_stale (expired or unavailable snapshot) and demand_error
  (lookup transport or processing error) separately. Check lookup_error for
  auction failures. Never count unavailable data as zero supply.
- lookup_history_empty and lookup_partial_empty split empty all-history exact
  and partial searches. lookup_invalid counts rejected inputs during editing,
  including corrections. Keep it outside the settled denominator.
- unlock_browse_view and unlock_browse_click are a separate surface. Exclude
  operator campaigns, tagged QA, automation, and release checks. Browser
  filtering cannot identify all automated traffic. Confirm payments separately.

## Offer sources

The browse index is generated from the same complete 28car snapshot and
validated matching contact companion as exact lookup. It contains no phone
numbers. Each page returns at most 20 rows after filtering. For one mark, prefer
the cheapest eligible offer inside the budget, otherwise the cheapest advertised
offer. Prices by enquiry are excluded when a budget is set. The checkout
revalidates the exact listing. Observations expire even if the refresh fails.

My Garage supplies the latest 50 currently published, consented vehicle offers
via the member service's public projection. A withdrawal, freeze, expired
authority or expired offer removes it on the next read. The member service
checks again before accepting an enquiry. An offer including a vehicle is
shown separately from an external plate advertisement. Incremental inventory
counts only marks absent from the external set. Private enquiries never use
the paid mobile unlock.

[Carousell Hong Kong terms](https://support.carousell.com/hc/en-us/articles/33729467581849--Hong-Kong-Terms-of-Service)
restrict automated collection. Only onboard a partner after documented feed
rights, permitted fields and use, seller consent, update and takedown support,
and an expiry policy are confirmed. Compare fresh unique marks with existing
inventory before release. [Transport Department auction results](https://www.td.gov.hk/en/public_services/vehicle_registration_mark_n/index.html)
describe auction activity and cannot establish a current seller offer.
