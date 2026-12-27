# Plate.hk My Garage

The member Worker targets `my.plate.hk`. This checkout runs the synthetic pilot on loopback with temporary local D1 and R2 resources. The apex build publishes its existing public directories and excludes the member service directory.

## Run locally

Install the repository's development dependencies, then run:

```sh
node services/member/local.mjs
```

Open the printed loopback URL. Use `alice@example.test` or `bob@example.test` to request a sign-in link. Open the account's JSON file in the printed test inbox directory and follow its URL in the same browser. Open another browser profile and request a fresh link to see the same account's data. The test inbox exists locally and the launcher removes it on normal shutdown. Server state is temporary.

The shortlist bridge can be exercised from the local URL with `?lang=en#shortlist=AB1234,HK88`. The app shows the list and waits for the signed-in member's approval. The public plate links supply only a public mark and language. The guest shortlist itself stays in apex browser storage.

Run `node --test tests/member_worker_test.mjs` for the D1, R2 and Worker integration tests. Set `PLATEHK_MEMBER_BROWSER` to a local Chromium executable path to include the desktop and narrow-screen browser flow. The optional browser test uses an English desktop session and a Traditional Chinese mobile viewport. It exercises local image preview and masking with a fictional PNG.

## Claim states

A draft lasts seven days. Members explicitly generate or replace a 24-hour code. A replacement invalidates the previous generation and starts with empty evidence slots. Assigned vehicles require separate registration and vehicle images. Retained marks require the certificate only. Unassigned auction purchases require a receipt and memorandum. Representatives also provide written authorisation. The claim record retains display spacing and a separate comparison key, and refuses ambiguous I, O or Q input.

The member can preview, crop and mask before upload. The browser exports PNG and the Worker validates the PNG, strips ancillary chunks and stores it in private R2. Submission records the consent notice, freezes the active generation and returns a private receipt. A retry with the original version and request key returns that receipt. An assigned synthetic reviewer can open a pending case, inspect the frozen images and record a private reviewed, declined or clarification outcome. A synthetic reviewer can take an unassigned case. Review and delivery simulations use `reviewer@example.test` and the test inbox.

The scheduled handler and local runner check reminder eligibility and purge inaccessible evidence. Reminder delivery uses a deduplication key that the delivery adapter must honour across retries. Reviewer assignment, sign-in delivery and storage all use sandbox resources.

## Before a real pilot

Production sign-in delivery, staff MFA and assignment administration, the final bilingual collection notice, lifecycle and backup deletion verification, and staged runtime configuration require separate qualification. Identity appointments and marketplace approvals use fictional staff outcomes in this build. The local runner keeps synthetic testing on loopback.

## Synthetic seller-to-buyer walkthrough

1. As a member, submit an assigned-vehicle claim with sample registration and vehicle images.
2. Sign in as `reviewer@example.test` to take and complete the document review.
3. Return as the member and consent to an independent identity and registration check. The seller sees who arranges the appointment and the deadline. Sign in as `identity@example.test` to inspect the test contact action and record the fictional appointment outcome. A representative also needs a separately confirmed, expiring mandate from an existing verified holder.
4. Request a vehicle-inclusive listing. Sign in as `seller-review@example.test` to review the saved asking price, registration class, seller authority and approved transaction path. Return as the seller and review the exact public preview before confirming publication. Changing the price of an unpublished listing sends it back to listing review.
5. Open Marketplace as a guest, then sign in as `buyer@example.test` to submit a private enquiry. The seller can respond in My Garage. No contact details are included in the public offer.
6. Report a dispute privately. A reviewer can freeze the mark and a second reviewer can resolve it after checking fresh evidence. A freeze stops existing offers. A new publication requires a new eligibility decision and seller approval. Document and identity declines can be appealed independently.

The synthetic transaction policy supports vehicles with the registration included and a documented ordinary or personalised path. Standalone, special, retained and unassigned marks do not enter that publication path. No payments, escrow, title transfer or public gallery use the evidence.

The public Plate.hk Worker exposes a no-store `/api/member-offers?mark=...` projection. It uses an optional `MEMBER_MARKET` Worker service binding and omits offers on errors or when the binding is absent. The service worker excludes this route from caching.

Production requires a provisioned member Worker and resources, approved email delivery and reviewer MFA, reviewer assignments, approved live transaction paths and a retention/restore test. The deployment template defaults to disabled. Production has public account registration. Claim uploads and opt-in AI checks require the exact signed-in account named by the private `CLAIM_PILOT_EMAIL` secret. Public enquiries are available for published vehicle-inclusive offers. Only the enrolled pilot account may prepare or publish an offer, and the claim must have current authority.

## Deployment controls

The [Worker configuration template](wrangler.example.jsonc) starts with every public capability disabled. The production configuration uses `my.plate.hk` for members and the separately protected `review.plate.hk` hostname for staff. Use separate databases, R2 buckets, sending allowlists and secrets for each environment. Set `PRIVATE_SECRET` in the Worker secret store before enabling membership. Keep all evidence buckets private. The apex Worker service binding exposes the public projection only.

- `MEMBER_MODE=production` enables the configured hosts. Enrolment begins with `MEMBER_EMAIL_ALLOWLIST`. Extending it to any address requires `PUBLIC_MEMBER_ENROLMENT=true`.
- Cloudflare Email Service can deliver sign-in links with the restricted `EMAIL` binding. Verify the sending domain and make sure the deployment's plan allows the target recipients. With native Email Sending, an opted-in reminder is attempted once per generation. A `MAILER` binding can instead retry reminders when its delivery service supports deduplication.
- Protect the entire staff hostname with a Cloudflare Access browser application and an MFA-enforcing identity provider policy. Configure its fixed issuer, application audience and staff role allowlists. The Worker verifies signed assertions against that audience and matches the Access email to the member session. Serving requests without a valid assertion, or from the public hostname, cannot grant staff privileges.
- Set approved reviewer email allowlists privately in the member Worker's settings. Use comma-separated addresses in `STAFF_DOCUMENT_EMAILS`, `STAFF_IDENTITY_EMAILS`, and `STAFF_LISTING_EMAILS` for the pilot review stages. Keep the identity reviewer distinct from the document reviewer for the same claim. Give reviewers only their assigned roles and require the corresponding Cloudflare Access grants. The production config keeps these and `STAFF_DISPUTE_EMAILS` outside Git and preserves them during deploys.
- Enable `CLAIMS_INTAKE` after confirming the bilingual collection notice and setting its URL and version. The deployed member notice is at `/privacy.html`. Validate private bucket reads, deletion deadlines and restoration before collecting real evidence.
- Enable `MARKET_WORKFLOW` for qualified internal review. Set `MARKET_PUBLIC` and the apex `MEMBER_MARKET` service binding only after the real transaction paths and public projection have been reviewed. Turning off publication blocks new public reads and enquiries. Sign-out, withdrawal and cleanup remain available.

References [Cloudflare Email Service send bindings](https://developers.cloudflare.com/email-service/configuration/send-bindings/) and [Cloudflare Access JWT validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/).

### Release the member Worker

Use the reviewed main revision after the exact PR's Security workflow passes. Confirm the serving version and the member and review custom domains before changing it. Run the member tests, tracked secret scan, and a Wrangler dry run for `services/member/wrangler.production.jsonc`. Check the production database with `wrangler d1 migrations list platehk-member --remote --config services/member/wrangler.production.jsonc`. Apply approved pending migrations before deploying code that needs them. Migration 0009 creates the private lifecycle alert queue and triggers. Migration 0010 adds a private alert when the seller requests an identity appointment. The alert contains no email address. Only the authorized identity reviewer can use the seller's sign-in address to arrange the appointment.

From the reviewed checkout, run `npx wrangler deploy --config services/member/wrangler.production.jsonc`. Verify the new serving version, reviewer Access boundary, guest feature flags, cron, private queue receipts and public marketplace projection. Give any synthetic queue check a QA label and remove its row after confirming delivery. Record the previous Worker version for rollback. The separate apex deploy owns the public marketplace and HK$99 seller-contact endpoint.

For a genuine pilot, the enrolled seller submits the 24-hour photo challenge. An assigned reviewer records the document result, a different authorized reviewer records the independent holder check, and an authorized listing reviewer confirms the vehicle-inclusive transaction path. The seller then gives explicit publication consent in My Garage. Verify the private listing alert and read back the public offer on My Garage and Plate.hk.

A prior supervised TD observation still requires listing review. An independently approved claim for the same holder and mark can supersede earlier verification when no current listing or representative mandate depends on it.

## Staff-free verification

The automated evidence checks validate the upload format, remove ancillary PNG metadata, check that each required private object still exists at submission and reject the same sanitized photo bytes in separate evidence slots. A keyed comparison is scoped to one claim and code generation. It provides no public status and grants no listing authority. Legacy evidence rows without a tag retain access and submission behavior, subject to the object readback check.

An automated verified listing needs two independent inputs that can be bound to the same member and claim:

- **Identity.** The [Digital Policy Office iAM Smart programme](https://www.digitalpolicy.gov.hk/en/our_work/data_governance/common_data_platforms/iam_smart/organisations/) provides organisation APIs for authentication, signing and form filling. [Cyberport's Sandbox](https://iamsmart.cyberport.hk/faq/) offers an integrated test environment. Qualify the minimum issuer-verified attributes available for an owner match before requesting any personal fields.
- **Current registration and scope.** The Transport Department describes a [Certificate of Particulars of Vehicle](https://www.td.gov.hk/en/public_services/licences_and_permits/rovaiocovp/index.html) and [electronic issuance](https://www.td.gov.hk/filemanager/en/publication/td318_guidance_notes_202401_eng.pdf#page=3). Confirm whether an owner-consented, machine-verifiable original is available, including its issuer signature, effective date, requested use and freshness. The [vehicle licence QR enquiry](https://vehiclelicence2.td.gov.hk/evlweb/faq?lang=en) checks licence expiry. It does not supply a registered-holder assertion to Plate.hk.

Questions for the official providers are whether the identity service can return a minimum verified owner-match attribute, and whether the Transport Department offers an authorised way to receive or validate original, current registration evidence and its allowed use. Provider onboarding and any consent or use terms need qualification. The existing email session and AI photo analysis are insufficient to assert holder authority.

### Candidate proof without a Transport Department API

Test the original electronic vehicle certificate first. Check on the seller's device whether the original has an intact issuer signature covering the registration fields. An application signature demonstrates who submitted the application. Plate.hk needs provenance for the certificate issued in response. Once the issuer and permitted use are qualified, bind the exact mark and dated registration record to a verified member identity, a claim-specific challenge and a short validity period.

If the certificate has no usable signature, [TLSNotary's selective-disclosure approach](https://tlsnotary.org/docs/protocol/verification/) is a candidate for verifying the response from the seller's own [Transport Department e-Licensing session](https://elicensingportal2.td.gov.hk/elpweb/faq?lang=en). The seller would sign in with the department and present a fresh attestation over selected fields from the authenticated vehicle record. A preliminary anonymous check reached the public FAQ over TLS 1.2 and HTTP/1.1. Compatibility with the authenticated request, operator permission, and the fields available after login remain unverified.

For the first proof-of-concept, use a fictional vehicle portal. Require a pinned issuer or verifier, the authenticated account's registration relationship, the exact mark, and a fresh single-use claim challenge. Check that a public licence lookup, a replayed transcript, the wrong mark and a different holder relationship all fail eligibility. Record the result and its expiry. AI can flag unclear evidence and explain why a check failed. Publication requires affirmative proof of the verified member's current authority and an eligible vehicle-inclusive offer.

### AI document check

An owner can explicitly consent to an AI check of the immutable submission. The separate member Worker sends each redacted photo to [Qwen 3.8 on Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/models/qwen3.8-27b/). It asks for the visible document type, mark and handwritten code without supplying the expected answers. PlateHK compares the transcriptions literally and keeps only per-photo match, different or unclear results. The check has bounded inference time, a retry limit and a single active reservation per claim. It cannot change the claim state or grant authority to list.

`AI_DOCUMENT_CHECK` defaults to false in the example configuration. Production enables it only for the enrolled pilot account. The model smoke check uses generated fictional evidence. Qualify real document accuracy, especially handwritten codes and ambiguous glyphs, before enabling the opt-in for real evidence.

### Automated authority and listing

`AUTOMATED_AUTHORITY` defaults to false. The member Worker needs a private Cloudflare Service Binding named `AUTHORITY_VERIFIER` before the automated option can appear. The verifier must be independently qualified to match a consenting member with the current holder of the exact registration mark and to confirm the vehicle-inclusive transaction path. The synthetic integration tests exercise the contract.

A live holder draft can be verified directly by the authority source without photos. With the member's consent, Plate.hk sends the opaque verification reference, member and claim identifiers, any submission receipt, evidence generation, exact mark and offer type to the private verifier. The verifier must check them against the previously authorized proof session and its underlying records. It returns an assertion ID and bound claims, the verified role, registration class, identity and current-registration match, confirmed transaction path, verification time and expiry. The service receives no photos, identity-card numbers or browser credentials from the member Worker.

The member Worker checks the bindings, freshness and supported offer type. A transaction records the qualified assertion and holding. A competing holder, frozen dispute, expired proof or mismatched field prevents the transition. A seller with current authority may prepare a listing, review it and give explicit publication consent. Buyer enquiries use the existing private inbox. Marketplace access and public publication still have separate deployment controls.

For a supervised pilot check, the operator can record a match observed in the owner's signed-in Transport Department vehicle list. The authority record distinguishes this source from an issuer reference and expires after the pilot verification period. The registration check uses the exact draft and its current account, and the vehicle-inclusive route checks the mark against the department's [schedule of non-transferable marks](https://www.td.gov.hk/en/public_services/vehicle_registration_mark_n/otvrmba/aanfa/s/index.html). No listing is public until the seller explicitly publishes it.

### Guided verification sign-in

Set `AUTHORITY_VERIFIER_ORIGIN` to the approved verifier's HTTPS origin when configuring its private binding. The seller starts a short-lived verification attempt in My Garage and continues on the verifier's approved page. The service's `/start` method must reuse the same attempt reference on retries, present the provider's supported consent flow and return the same reference and an HTTPS sign-in URL on the configured origin. Plate.hk retains the attempt reference and expiry. The returning browser automatically checks the existing result. A lost browser response leaves the same attempt available to check or resume. No reference is copied between tabs, and Plate.hk receives neither government login credentials nor session cookies.

The provider's `/verify` response may give a pending status or the bound verified assertion described above. Before activating the integration, qualify the provider's authority to receive current registered-holder evidence for Plate.hk and its source linking that evidence to the signing user. Hosted sign-in remains unavailable while the verifier and origin are unset.
