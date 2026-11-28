# Architecture governance

## Progress

| Batch | Result | Compatibility evidence |
| --- | --- | --- |
| Aggregate auction and search builders | One historical search key, one dated overlap policy, and one search-index command implementation. Removed the old short-exact implementation path and unused cache paths. | Rebuilt both versions from the same published inputs. All 1,196 compared aggregate, input-row, and search JSON files matched byte for byte. The builder fixture also covers an actual dated duplicate, a same-price historical resale, and equivalent double-line and single-line marks. |
| Verified auction handouts | One registry loader serves evidence consumers directly. Each bilingual archive build reads the registry once. CI rejects imports from data builders into the archive renderer. | Compared 1,613 archive, aggregate, audit, SEO and sitemap outputs byte for byte. Tests cover invalid source evidence, known dispositions, pages, feed entries and sitemap dates. |
| TVRM parser dependency direction | The physical word fallback and shared text/proceeds rules now have one owner. Python CI checks for cycles. Parser dependency sets drive cache versions, receipts and both workflow cache keys. | Both entry points produced byte-identical output for 16 official PDFs, including Lunar New Year forms, a physical fallback, and all four archived platform rounds. The test corpus contains 1,718 incrementally parsed source rows. |
| Public Worker data access | Auction row/issue identity and asset-backed dataset reads live in `auction-data.mjs`. JSON and text asset reads share one adapter. | Worker regression fixtures cover bounded paging, budget scans, missing indexes, freshness, market signal output, SEO, and cache bypass. The two Miniflare suites use the same file inventory. |
| JavaScript import enforcement | CI parses the native ES module imports and checks cycles and asset, auction, and shared comparison boundaries. | The current graph passes. Injecting a reverse dependency produces both a cycle failure and a boundary failure. |
| Browser search lifecycle | Removed the uncalled shard scanner and its state. The homepage owns match mode, including in bundled-file usage. | The packaged file returned 99 partial matches after selecting exact for `88` before the fix. Chromium and WebKit desktop and mobile now return the exact row, honor selected issue and handle zero-result pagination. |
| Worker search rules | Stored-row matching and ranking now share one match classification, with pure module enforcement. | 15 staged API requests returned identical JSON, statuses and asset paths before and after. Fixtures exercise two-line, exact, prefix, substring, coarse-date, null-amount, and curated bucket behavior. |
| Generated output sequence | Local build, cron and event-only repair share the output script. The local source build no longer duplicates the successful TVRM builder's legacy rebuild. | Behavioral traces verify local, incremental, full recovery, event-only, and observer-qualified routes with failure short-circuiting. |
| Aggregate preset producer | The aggregate builder serializes the ranked preset once and writes the same bytes to both published paths. Removed the follow-up copy command and migrated contributor documentation. | A scratch rebuild from all four source datasets reproduced both current presets byte for byte. Build fixtures enforce equality and verify the downstream execution order. |
| Market route and snapshot boundary | The market route owns public offer projection; a lower-level module owns the snapshot paths and freshness window. Checkout owns contact qualification and price. | 12 route cases matched HTTP status, response body, headers and asset reads before and after. Existing checkout and public market tests passed. |
| Public API dispatch | Auction, OCR, OAuth and market handlers own their endpoint-specific logic. The API entry point dispatches and translates errors, and dataset validation and fallback enumeration share one registry. | 24 staged auction requests matched status, body, headers and asset access exactly. All 30 vision and security cases passed before and after including bounded requests, auth and Miniflare. |
| Worker HTTP, plate input and credentials | Retired the shared library. HTTP transport owns request/response rules, rate limits, response caching and error identity. Vision credentials, the OpenAI adapter and plate input normalization have independent owners. | The 36 auction and market comparisons still match status, headers, body and asset access. Import checks protect the new dependency boundaries. |
| Refresh transport and market storage | Isolated private market snapshot routing and R2 storage from observation and leases. The source probe, controller routes and CLI use one bounded transport reader. | 17 before/after requests matched bodies, headers, statuses and storage calls. Miniflare tests cover offer and contact round trips and preservation after invalid submissions. |
| Publish generation ownership | The asset builder writes a private tree and switches the default pointer only after success. Deploy, Wrangler dev, Playwright and local listeners each consume one generation. | Five tests cover overlapping writers, failure retention, pinned reads after retirement, exit status and signal cleanup. |
| Auction index ownership | Complete index decoding, bounded browse scans, historical overlap and local cache selection are owned by the index reader. HTTP and comparisons share the same candidate reader. | All 28 staged comparisons matched status, headers, body and asset paths. Regression fixtures cover exhausted hot buckets, production fail-closed behavior and malformed browse shards. |
| Observer receipt qualification | The planner uses one owner for revision identity, receipt time bounds and pending publication evidence. Recovery keeps its stricter clock check and still requires a newer observation. | 112 before/after planner outputs matched. Numeric revisions now fail closed at the required-source check, matching the controller wire format. |
| Refresh state ownership | The controller now delegates source observation, claim and acknowledgement decisions, and D1/R2 storage. Lease rows and private control keys have one storage owner. | All 52 refresh, CLI and E-Auction regression tests passed before and after the split. A dependency check keeps storage below observation and publication. |
| Refresh lease and receipt failure recovery | A probe is stored before D1 can expose its lease. Publication checks the lease after R2 reads and commits D1 receipt metadata, correction removal and release in one batch. | The pre-fix failures reproduced locally; 59 tests passed after the change, including 7 new fault and interleaving cases. |
| Refresh source-error diagnostics | Worker and workflow CLI share the same allowlisted source-error projection. A failed D1 diagnostic write leaves the bounded HTTP failure and the original scheduled exception intact. | 60 refresh-related tests passed, including the reproduced double-failure case and the existing CLI retry and URL-redaction tests. |
| Refresh workflow probe handoff | The CLI verifies and stores a probe before authorizing a build, releases an owned lease on failed handoff, and gives workflow cleanup a separate ownership handle. Pending leases from other jobs stay ineligible. | New CLI fixtures cover failed read, failed release, pending decisions, and retrying the same dispatched probe. Both workflow cleanup steps consume the owned handle. |
| Search input rule ownership | HTTP search, HTTP comparables and browser decision tools share input normalization and validation in `decision-core.mjs`. Stored-row lookup and OCR compatibility retain their own contracts. | The two old text normalizers matched for each Unicode code point and 28 staged HTTP requests preserved status, headers, body and asset reads after consolidation. |
| Offline shell asset ownership | Published and checked-in precaches derive exact URLs from shell markup and static module edges. Runtime assets and older page aliases are explicit, and changes to the service-worker policy affect the staged cache name. | Fixtures cover nested imports, versioning, cache invalidation and missing assets. Staging preserved all 4,241 published paths and all 86 existing precache URLs, adding the three omitted versioned assets. Only the intended search module and service-worker bytes changed. |
| Worker required secret configuration | The deployment checker reads the pinned Wrangler configuration as the authority and lists secrets for that exact config. The text fallback uses the same required names. | The six preflight tests include a custom JSONC fixture and an independent working-directory CLI check. |
| Classic homepage search rules | The homepage, decision pages and Worker share a pure search-key owner. The compiler emits the standalone classic script needed by direct-file lookup and validates it alongside the preload inventory. | Complete Unicode scalar comparison and two-line input fixtures preserve the old browser and ES module behavior. The market candidate test uses the same key validator. |
| Homepage dataset and request ownership | The homepage data flow owns the active manifest, issue metadata and per-selection row cache. Superseded manifest, issue and filter requests cannot update the next selection. The issue presenter owns the validity of its computed total. | Reproduced a late manifest overwriting the new count and a shared-date response replacing the new rows. Seven deterministic tests cover those races, debounce cancellation, issue totals, freshness, metadata precedence and retry behavior. |
| Local and CI Node test discovery | `npm test` and `scripts/check_site.sh` use `npm run test:node` to discover the root Node suite. The independent service keeps its adapter-specific tests in its own package. | All 16 files previously invoked by the site check are included, plus the homepage market test. The shared command passed 158 tests. |
| Auction build dataset layout | The Python pipeline uses one ordered registry for child and aggregate dataset keys and source directories. Aggregate ranking derives its tie-break order from that registry. CI compares the generated API catalog with the Worker's public list. | Scratch builds matched 4,394 derivative and input files byte for byte, including aggregate, static API, audit and popular pages. Independently staged trees matched all 4,243 published paths and file hashes. |
| Homepage bootstrap and WebMCP dataset choices | Static homepage configuration loads without DOM access. The homepage owns its DOM and view state inside its bootstrap. The dataset menu, switcher cards, child dataset count and three WebMCP tool schemas use the same ordered homepage configuration. | A Node test loads the config and registers the tools without a DOM, then compares their dataset choices with the generated catalog. The browser regression checks that homepage state stays private after direct-file search loads. |
| Public MCP and WebMCP tools | One module owns the four tool schemas, API paths, query defaults and response decoding. HTTP JSON-RPC and browser registration keep their own request transport and error envelopes. The browser uses a generated classic artifact compatible with the homepage. | Contract tests exercise both adapters through registration and calls, including defaults, unrecognized tools and non-JSON replies. Four browser configurations exercised registration with a stubbed Model Context API and searched real local auction data. |
| Local Worker startup ownership | The launcher uses one start path and polls the root URL within a bounded startup window. It owns cleanup of the launched process, pinned assets and PID until readiness. Auto mode retains the first runtime's diagnostics during fallback. | The old launcher failed with a five-second delayed listener and left it running. A four-second delay is now in the workflow regression. Separate local checks proved cleanup on HTTP 503 and interruption, and log retention during fallback. |
| Cross-runtime dataset registry | The Python registry supplies the Worker and classic-browser keys, dataset choices, audit filter, API guide and OpenAPI enums. Endpoint annotations preserve child-only and aggregate scope. | Compared 4,245 existing publish paths. All 3,339 auction data files matched byte for byte. The OpenAPI diff contains nine scope comments. Two generated registry files were added. All 20 selected browser checks and the pinned Wrangler dry run passed. |
| Decision tool boundaries | Discovery filters, historical comparison cohorts and calendar output have separate owners. Browser and Worker import the modules they use. Comparison and display share the same row key. The discovery form takes its ordered keys from the auction registry. | All 25 staged API snapshots matched status, headers, body and asset reads. Fifty timing and ICS output cases matched the baseline. Six checked-in decision pages matched apart from the entry script version. An offline browser test imports the previous module URL and every transitive dependency. |
| Public result export | One owner writes local and bounded result manifests and projects the catalog used by published assets and freshness checks. The bounded export keeps its sort indexes. The old flat-file catalog pointer is translated consistently by both consumers. | All 1,589 local and 4,250 published paths matched the baseline byte for byte. The freshness CLI matched the staged events and API catalog over local HTTP. Fixtures verify chunk bounds, sort order and older catalog projection. |
| Freshness evidence qualification | The public probe and repair planner share the target list and status reducer. A planner decision needs each target exactly once and a consistent summary. | A real probe fixture previously returned events drift and a catalog timeout. The planner incorrectly required an events-only deploy. The mixed receipt now takes the existing retry path. |
| Workflow publication verification | The scheduled update and repair jobs use one publication verifier. Explicit verification success permits acknowledgement even when a repair needed no new deployment. | A no-change repair could previously skip the probes and still acknowledge. Fixtures cover freshness and market failures, bounded retries and the acknowledgement gate. |
| Publication handoff identity | Both workflows pass the selected lease ID to PDF ingestion, catalog construction and acknowledgement. The local official catalog is atomically written with its lease and workflow run ID. | A replaced probe previously reached `/v1/ack`. CLI fixtures reject the wrong probe, scope and catalog run before sending a request. Matching acknowledgements retain the controller's existing request shape. |
| E-Auction digest qualification | Observation, both result parsers and publication evidence share one PDF text reader. PDF application checks both hashes before replacing an input, and the catalog repeats the comparison against the parsed files. | A matching byte hash with the wrong text digest used to pass local qualification and fail at acknowledgement. The fixtures now stop both local paths on that mismatch. |
| Parser input and receipt identity | The cache hashes the input once for identity and passes a private copy of those bytes to the parser on a miss. Builders inject a receipt observer for warm and cold results. Catalog validation matches the receipt to the current input. | Replacing the file during either parsing or cache lookup now produces only a failure record. A later replacement also fails the catalog check when the probe had no listed changes. |
| Full TVRM recovery provenance | Archive recovery supplies its own PDF parse receipts and atomically replaces only the TVRM evidence. The update reapplies the shared workbook merge before rebuilding downstream outputs. | Fixtures cover final-producer selection, incomplete recovery, mixed receipts and a file replacement after recovery. |
| Auction summary counts after outcome enrichment | Final issue rows supply the manifest and any single summary for the issue. The public API and audit consume that updated summary. | The three corrected physical rounds each have 220 entries. The regression rejects stale counts and preserves individual source summaries when several share a date. |
| Update report evidence | The notification formatter consumes explicit deployment and verification outcomes. A historical replay reads both sides of its delta from Git revisions. | A market-only success previously reported that no deploy was needed. Tests preserve the real deploy outcome alongside zero generated changes and bind the replay to its commit data. |
| Generated asset copy | Local API export and release staging share a clone-or-stream copy. A completed sibling file replaces the destination in one rename. Staging and full release archives exclude unfinished copies. | Reproduced a partial overwrite in the old exporter. Tests preserve the previous file after a timeout or interrupted transfer, verify a successful retry, and keep in-progress files out of staging. |
| Compact search index contract | A dedicated Python writer owns the compact field layout, shard names and bounds. The Worker imports the generated contract. Publishing rejects capacity overflow. Budget searches reject repeated shard paths and unreadable rows before returning results. | All 4,250 staged files and 25 valid or historically rejected HTTP cases matched the baseline. Fixtures cover duplicate paths, excessive shard count and size, a corrupt later row, and preservation of an existing index on writer overflow. |
| Request-scoped legacy overlap | One dataset predicate serves complete search, budget browse and the local prefix fallback. A budget request uses a single overlap lookup across all its shards. | A transient missing overlap asset previously caused a mixed scan. The endpoint regression confirms consistent results for the first request and applies the recovered overlap table on the next request. All 25 baseline HTTP snapshots still match. |
| Browser generation inputs | Publishing passes its server-only market root to the browser compiler. Cache generations hash public files and service-worker policy. The build rejects a server-only path in authored precache lists. | A private fixture previously changed the browser fingerprint. Fixtures now preserve the cache generation across private changes and rotate it on a public-data change. All 4,250 paths in the public-only baseline publish matched byte for byte. |
| Browser cache namespace | Service-worker activation retires earlier Plate.hk caches. Offline lookups read only the active Plate.hk cache. The compiler stamps a version into the worker and the worker owns the cache prefix. | The browser proxy confirms unrelated caches survive activation and cannot serve a Plate.hk request. Current offline assets and legacy module imports still load. Only `sw.js` changed among the 4,250 staged paths. |
| Runtime cache write lifetime | The Service Worker derives the live response and background write from one network request. The fetch event owns the write promise separately from response delivery. | A delayed Cache API write remains pending after the live response is read. Cache failures preserve live responses, and real browsers replay a dynamically populated resource offline. |
| JSON cache admission | Precache and runtime writes apply the same success and media-type rule. JSON paths and historical data directories require a JSON response type. | The previous worker cached temporary HTML at a JSON address, replacing known-good auction data. Both install and runtime fixtures now retain the prior JSON. |
| Network-only market signals | Service Worker sends live market-signal requests directly to the network. The cache version retires previously stored responses while preserving historical browse and shell fallback. | Four Chromium and WebKit desktop and mobile checks blocked the network with a market signal seeded into the active cache. The response was never replayed. The same runs loaded public shell assets and legacy modules offline. |
| Browser market-signal expiry | The homepage, generated detail page and checkout context use one browser rule for the Worker-provided expiry. Cards and actions are removed at expiry, and the homepage retries a miss after 30 seconds. Superseded results cannot repopulate its cache. | All 42 selected browser cases passed, including timed card removal, checkout and offline historical records. The staged comparison matched 841 HTML documents apart from market script versions, and 3,339 data files byte for byte. |
| Aggregate market lifetime | The Worker derives the lifetime of a market signal from the earliest expiry of its active offers. The primary listing still supplies its own observation timestamp. | Single and batch endpoint fixtures retain the primary listing and both active prices, exclude an expired third offer, and report the earlier active expiry. |
| Search pagination ownership | The homepage data flow owns the selected page, page bounds, navigation controls and request cancellation. Issue rendering reads that page. Editing or fetching disables controls from the prior result set. | Reproduced enabled navigation after invalidating the old query. New tests cover repeated clicks during a request, empty results, and a shrinking positive result set. Only the six expected homepage and service-worker files differ across 4,251 staged paths. |
| Immediate filter refresh | Homepage state sends immediate filter and locale changes through one URL-and-query transition. A language change flushes a pending plate edit on page one and clears its timer. A language-only change keeps the selected page. | The old state flow first searched without a page reset and later searched again. The regression test records the requests and URL updates in the corrected transition. |
| Homepage preference ownership | The preference module owns recent queries and per-dataset intro settings. Search and manifest loading no longer depend on storage. History updates start from the latest persisted list and synchronize when another tab changes it. | The old initializer rejected when storage access failed. Tests now cover unavailable storage, failed writes, legacy history entries, and clearing across two tabs. All 20 selected browser cases passed. Only five intended paths differed among 4,252 staged files. |
| Homepage JSON request lifecycle | The data flow owns event feed state, asset JSON and API response reading. Deadlines cover headers and body. Query, manifest and event requests have a 15-second budget. Issue reads retain their 12-second budget and abort the underlying request. | The baseline cleared the asset deadline at headers. Tests confirm stalled bodies time out, late data cannot repaint, event errors stay empty, and a subsequent valid feed is accepted. |
| Committed issue result metrics | The homepage data flow publishes the selected dataset and issue, query, result count and page bounds in one committed snapshot. Pending and invalid results clear the snapshot. The issue panel reads it alongside the whole-issue manifest count. | The baseline rendered 425 visible records and three pages for a fixture with zero matches. Chromium and WebKit now show zero matches and one page for a 227-record issue and clear the metrics immediately on input. |
| Issue proceeds ownership | The issue view resolves published or computed proceeds once and shares the resulting amount with the caption and metric. A pending calculation can publish only into its original dataset and issue. | The baseline calculated the fallback twice. Tests verify one calculation, published zero, malformed amounts, and a late completion after switching datasets on the same issue date. |
| Result-row plate identity | The row presenter owns table markup, and the table, market lookup and poster share one plate-mark resolver. Row actions resolve the record index on the table row. | A blank single-line compatibility fixture now connects the visible double-line mark to its detail query. All 218,432 current route keys matched. The complete check passed 278 Python tests, 179 Node tests and 26 browser cases. Only eight intended paths differed across 4,252 staged files. |
| Packaged-file poster export | The poster owns its share URL and uses the canonical public origin from a local file, with the same normalized plate key. The file-mode header uses existing title text so the canvas can export a PNG. Hosted posters retain their current origin and logo when available. | Chromium confirmed a canvas SecurityError and both engines produced a file QR URL on the baseline. The corrected browser tests verify a public QR target and PNG in all four configurations. The final check passed 179 Node and 34 targeted frontend Python tests. |
| Resolved source labels | A common resolver selects the localized or fallback result source and the issue source. It classifies the selected URL before each view renders its label. | All 436,864 current language-and-record destinations matched. The resolver corrected 43,184 English labels for destinations ending in PDF. Unit and browser fixtures also cover a localized workbook URL with query parameters. |
| Classic homepage bootstrap preflight | The shell compiler validates required classic scripts and their provider order. Parser-blocking and deferred scripts are checked in execution order. Async, inert and duplicated bootstrap providers fail before the publish tree is activated. | The baseline accepted an entry before its configuration. Negative fixtures now cover missing, late, async, module, inert and duplicate providers. The current raw and staged homepage pass the preflight. |
| Offline module closure | Offline JavaScript modules must resolve to same-origin files under the static assets tree. Missing authored runtime files and unsupported module edges fail the build with a consumer-path diagnostic. | Fixtures cover an out-of-tree import, a remote import, a bare package name, a missing nested module and a missing runtime asset. The current precache has 18 page entries, 41 shell asset entries and 42 declared runtime entries. |
| Shared TVRM header dates | Incremental builds and archive recovery use one Chinese and English header-date parser. The caller retains its document-open failure policy. The parser closes the document after probing at most three pages. | Compared both entrypoint results on all 1,072 local archived TVRM PDFs. They matched both baselines. Fixtures verify Chinese whitespace, English order, the page limit and open versus page-read failure. |
| Shared E-Auction PDF extraction | The shared TVRM PDF module owns online PDF text, date ranges and result rows. Legacy recovery reuses the document text for its date and paid rows. Verified platform rounds use the incremental validation path. | All 155 incremental PDF snapshots matched. Full recovery produced the same 44 JSON files covering 7,848 rows and 40 issues. Fixtures cover date-range layout, unsold rows and repeat evidence. |
| Shared physical TVRM table extraction | The shared reader owns the table layout and amount grammar. Archive recovery and incremental builds retain different row qualification and fallback rules. | All 917 incremental PDF snapshots matched. Full recovery produced the same 327 JSON files covering 54,402 rows and 323 issues. Fixtures cover sparse cells, unsold cell boundaries, reconciliation and a failed table page. |
| Verified E-Auction document boundary | Incremental and archive entry points call the verified document parser directly. Archive recovery gives it the text it already read and reuses the reconciled total. | Both entry points matched their prior output on all 155 archived online documents, including four verified platform rounds. Tests cover date and total failures and detect a repeated archive text scan. |
| Physical archive parser boundary | The shared PDF module owns document lifetime, traditional-handout qualification and the physical text fallback. The recovery entry point routes mixed Lunar New Year sources and builds the dataset. | Replayed 917 PDFs. All 914 dated per-file row snapshots and 327 recovery files matched. Tests cover header reuse, unreadable pages, partial table recovery and reverse proceeds scans. |
| Incremental physical proceeds | The table and word reconciliation returns its proceeds alongside the chosen rows. The incremental document publishes that same value. | All 16 official sample results and recovery artifacts matched the baseline. A fixture verifies that a reconciled word fallback and the published total use one proceeds scan. |
| TVRM source inventories | Refresh, incremental builds, archive recovery, audit and staging share one TSV reader. Refresh and incremental builds share local filename preference. | The refresh catalog (745 entries), staged platform PDFs (four files) and audit lookup (528 references) matched their baselines. Fixtures cover existing and missing files, placeholder dates, and additional legacy columns. |
| Public platform source identity | The local file selected by refresh also supplies the staged PDF for that official round. Staging rejects conflicting round URLs before writing an archive copy. | A fixture reproduced the old overwrite by a later placeholder record. The staged file now matches the refreshed input, and the four checked-in platform PDFs match their prior bytes. |
| Release archive publication | Archive packaging and asset copies share the same atomic output path. The shell command delegates to the packager. | A missing member leaves the previous archive intact, and a successful retry replaces it while preserving its file mode. The 50-member smoke and 9,320-member full tar streams match their baselines after decompression. |
| Full archive page coverage | The full packager includes the existing verified archive tree, including Chinese and English feeds. CI compares the packaged sitemap against the packaged page paths. | The previous archive omitted every one of its sitemap's 20 verified auction pages. The full-archive fixture checks all sitemap pages and both feeds. |
| Release test output ownership | Smoke archive assertions read exact member names from a per-test temporary file. The readiness test cleans up the unique archive it produced. | Four parallel smoke and readiness checks left the existing release directory entries unchanged. |
| Private market input boundary | The Python build and verification tools, refresh CLI, and release packager share one local market path contract. The release archive excludes the private input directory. | A disposable checkout reproduced the old inclusion of private inputs. Tests now check the signal and contact paths and exercise a local restore/store round trip and archive exclusion. |
| Portable release members | Staging and archive packaging share the local metadata exclusions. The archive writer also suppresses native AppleDouble generation. | On macOS, 25 smoke members and 4,660 full members matched the original paths, contents and archive attributes. The respective 25 and 4,660 metadata entries were removed. |
| Exact release input paths | The archive walk applies exact dataset exclusions and omits the configured output path before tracking file inodes. The cross-platform writer owns ordering and compression. | Rebuilding a full archive below `data/` omits the previous destination and keeps a hard-linked input whose path ends in the same suffix. |
| Local publish readiness | The publisher owns the local ready-file contract and checks it under its lock. The launcher asks it to prepare the default tree before starting a pinned runtime. | Two simultaneous commands against a partial default tree built one complete generation. Fixtures verify validation before replacement and warm reuse. |
| Default release filenames | A generated archive name includes the release profile and a per-run suffix. Explicit destinations keep their replacement contract. | Under a fixed clock, full and smoke requests and repeated smoke requests use distinct outputs. A named output still resolves to the requested path. |
| Browser cold-start verification | The browser test verifies the community page served by the fresh Worker. The publish contract checks the source document bytes at the build layer. | With the default publish link absent, the former test raised ENOENT after a successful page load. Chromium desktop and mobile passed against only the fresh consumer. |
| Local port ownership | Launch and stop share per-port state and an exclusive startup lock. Stop verifies the recorded launcher and its port before signaling it. | Two simultaneous starts formerly reported success. The same reproduction now starts one healthy listener and rejects the other start. A fixture verifies that an unrelated listener and stale recorded PID survive a stop request. |
| Market snapshot wire contract | One JSON contract owns the schema marker, field lists and freshness bounds. Python tooling and the two Workers consume it through checked language projections. | Three staged files for a valid snapshot and its companion matched their prior bytes. The refresh Worker rejects malformed windows and list-shaped signals. Advertised contact lookup rejects a malformed companion window. |
| Refresh controller identity | The controller URL and repository used by local tooling come from one configuration. Refresh and E-Auction clients import that configuration independently of the deploy command. | The Git and health checks use the shared values, and the existing token destination guard still holds. Controller configuration participates in observer source provenance. |
| Observer upload configuration | The deployment tool captures the upload configuration from the same byte snapshot used for the revision hash and retains it beside the frozen bundle. | A fixture changes the working-tree configuration after the final source check. Upload still uses the verified bytes. An unbundled local Wrangler dry run kept the refresh bindings. |
| Local private refresh handoff | The refresh and source collection commands publish complete handoff files through one atomic private writer. | A simulated interrupted write leaves the previous JSON intact, removes the staging file and permits a successful retry. Existing CLI fixtures still cover probe and market handoffs. |
| Result export reader contract | The Python writer defines the manifest schema, file layout and sorted indexes consumed by the Worker. The reader verifies contiguous coverage and the requested chunk counts before returning rows. | All 62 requests against real staged datasets matched the baseline, including asset reads. Missing and short chunks and manifest gaps now return `results_index_unavailable`. The historical flat export fixture still passes. |
| Results route dispatch | Aggregate and child results share the preset, issue and sorted-export entry point. Sorted pages obtain totals from their own manifest. | The same 62 requests matched headers, statuses and bodies. Cold sorted-page fixtures confirm the route skips the unrelated issue manifest. |
| Auction artifact cache identity | Derived auction maps and small exports reuse the decoded asset identity. The flat reader uses the static asset cache directly. | Two different page URLs now reuse the same derived objects and read each source artifact once. Across the staged result replay, 62 responses match and the aggregate date route skips its unused auction catalog. |
| Compact search candidate integrity | Candidate shard directories come from the generated compact index contract. Query and browse paths share the decoder and reject partial rows. | All 25 search and comparables replays match the baseline, including asset reads. A short candidate shard or unreadable row returns `search_index_unavailable`. |
| Date-ordered issue results | When an issue file is absent from the manifest, the reader derives its path from the same issue identity as direct lookups. Fetched issue rows must match a declared count. | With a missing newer issue, the old pager served an older row on page one. The fixture now returns the results-index error, and the historical no-count fixture and all 62 healthy requests still pass. |
| Auction issue identity | The dataset contract owns compound auction keys and issue filenames. Aggregate and compact builders, Telegram summaries, and the Worker use this authority. | A scratch rebuild matched all 787 aggregate outputs byte for byte. The 40 issue API responses matched, and all 1,562 manifest entries use the declared identity and path. |
| Browser issue identity | The homepage uses the dataset contract for navigation, metadata and static issue recovery. Entries without a file name derive their path from a valid issue key. | Three fixtures reproduce the old missing metadata and empty legacy loads. The corrected browser keeps same-day datasets distinct and preserves the explicitly selected legacy issue. |
| Issue detail integrity | The issue list and detail share one metadata projection. Direct issue reads use the same manifest-backed row reader as date pagination. | The old direct issue route returned 200 with no rows for a missing shard. The fixture now returns the results-index error, and all 40 baseline issue responses match. |
| Browser issue load failures | The session caches the issue request and records rows only on success. The result view receives a failure state, and the proceeds view can display its unavailable state. | A rejected issue previously rendered empty success. The fixture now asserts the error, preserves request deduplication, and verifies a new dataset selection can retry. The issue deadline still aborts its transport. |
| Browser request cancellation | The request deadline settles when the owning selection aborts, and leaves genuine server errors visible. | An ignored transport no longer holds the old timer after cancellation. A 503 whose message contains “abort” reaches the error view. Late response fixtures still protect the latest selection. |
| Browser connectivity state | The browser uses current connectivity to classify a failed hosted request. Successful Service Worker responses and packaged-file lookups retain their normal data paths. | Fixtures cover a cached response while offline, an uncached failure, reconnect, and a disconnected packaged-file search. A browser proxy breaks the upstream connection and verifies the warmed search still renders. |
| Market lookup batch contract | The browser request helper and Worker share the per-request plate limit. The homepage can request the query plus every row on a full page. | A full-page fixture previously sent 201 plates in one request. Two batches of 200 and 1 now retain the last result's live signal. |
| Market result ownership | Invalidating a homepage result clears its market actions and aborts the pending lookup. The current row labels own the presentation even when an identical request is already in flight. | Stale lookups cannot commit after clearing or supersession, even when a transport ignores the abort. A relabelled row uses its current display text without another request. |
| Shared browser request deadline | A generated classic projection and the ES module share the same deadline implementation. Market batch reads use it through response-body completion. | A stalled market lookup now aborts after 12 seconds and releases the same query for retry. Existing event-feed, issue, search and cancellation fixtures still pass. |
| Agenda and calendar event ranges | The homepage and calendar export share one parser for ordered event ranges. The Classic and ES module readers preserve their presentation policies. | A synthetic backwards window is omitted from the homepage agenda, and calendar validation continues to reject invalid ranges. |
| Recurring auction schedule | The Python event rules own application months, Hong Kong time and the estimated-event marker. They generate both browser projections. | Browser and generator agree across 672 timestamp boundary cases. The browser retains the current application window through the final recorded second. |
| Event feed publication | The event generator propagates source processing failures and atomically replaces complete feeds. Successful builds can repair older truncated JSON. | A parsing exception previously replaced a five-event feed with one forecast. The failure now preserves the previous bytes. A valid empty timetable still produces the recurring registration window, and identical feeds retain their timestamp. |
| Bilingual timetable identity | Online timetable rows pair by the parsed Hong Kong start and end times across all matching tables. Unmatched captions use the generated Chinese range. | A reordered source fixture previously reused the second auction caption three times. Both matching captions and the fallback now identify the correct windows. |
| Published event window integrity | The generator rejects authoritative windows whose end does not follow their start. The fallback agenda uses the shared recurring window when the event feed is unavailable. | The producer fixture rejects a reversed online auction, and the browser fixture checks the final Hong Kong minute with a failed feed request. |
| Shared event feed reader | Homepage and calendar download share event envelope validation and a deadline through JSON body completion. | The homepage error and stale-body fixtures still pass. A browser fixture verifies that a stalled calendar feed releases the download button and reports a failed read. |
| Calendar download freshness | The agenda keeps its network-first event cache. Calendar export marks its feed request for network-only delivery. | Chromium reported a no-store request as reload inside the Service Worker. The explicit export marker allows the proxy to verify an agenda cache hit and reject the download on the same failed upstream. |
| Official event link policy | The browser's event link set derives from the Python source hosts and retains the historical Transport Department hostname. The agenda and calendar export share the URL check. | The formatter accepts the official GovHK URL and rejects unrelated origins, insecure transport and nonstandard ports. The homepage fixture omits an untrusted event link. |
| Calendar snapshot consistency | Download compares the displayed event with the latest feed by identifier, type, timing and estimated status. | The browser fixture changes the time under the same identifier and verifies that the page asks the reader to reload before creating a file. |
| Decision result reads | Homepage, discovery, plate history and comparison views share row validation. Decision requests use the browser deadline through response-body completion. | The history fixture retries after a stalled body and sends an inconsistent result page to the error state before exercising a healthy read. |
| Shortlist comparison ownership | The current comparison owns an abort signal. Selection edits, removals and cross-tab storage clears invalidate it and clear its rendered results. | The two-tab fixture clears the local shortlist while comparison reads are pending, then checks that the request aborts and the emptied view stays empty. |
| Shortlist persistence | The storage module owns normalization, the 50-plate limit, memory fallback and read-modify-write. UI controls issue an explicit save or remove operation. | A stale tab previously discarded another tab's saved plate. The fixture checks that removal and undo preserve the other tab's addition. |
| Comparable page consistency | Subsequent comparable pages must agree with the displayed sample metadata and add distinct plates. The view offers to reload a changed comparison. | The fixture rejects changed totals and overlapping plates, retains the first page, then appends a healthy second page. |
| Comparable cohort revisions | The Worker fingerprints the complete ordered sample before slicing it. The browser requires matching revisions between pages and retains metadata and overlap checks for two legacy responses. | An updated source link outside page 1 changes the revision with every other first-page field identical. Browser fixtures reject changed and missing revisions and append a matching page. |
| Discovery request ownership | The submitted filter snapshot drives result paging, retry and the URL. Applying the form or choosing a budget captures new criteria. | The browser replay edits a fragment and budget during paging and after a 503. Next, retry and previous reuse the submitted values. Applying the draft starts page 1 under the new values. |
| Public JSON response cache | Removed unused Cache API calls from six routes and the separate in-memory response cache in the Node development server. The HTTP module still sets the cache policy for JSON responses. | Miniflare missed a `no-store` write and stored a cacheable control. Thirty-six staged requests matched status, headers, body and asset reads. The MCP and WebMCP fixture now runs the same actual API handlers. |
| Static Worker asset retention | Retention is explicit and bounded per asset binding. Shared metadata and active sorted chunks use one budget. Dated issues, bulk exports, search candidates, and market snapshots are read for the current request. | The complete staged replay matched 116 response hashes and reduced heap retained after the issue sweep from 43.2 MB to 2.7 MB and after the sorted sweep from 118.3 MB to 9.6 MB. Workerd fetched the issue manifest once and the dated shard twice across two identical result requests. |
| OCR runtime configuration | One Worker path resolves defaults and normalizes timer values for both providers. Wrangler selects Workers AI and the Node launcher forwards overrides. The OpenAI adapter owns key handling and the canonical outbound destination. | Fifteen direct API cases and paired Node launcher runs cover production selection, model and timeout overrides, auth order and rejected destinations. Fractional native timeouts use integer milliseconds. Non-finite and overflowing values use the default. Workerd selects the default Qwen model with the checked-in Wrangler bindings and a stub. |
| OCR provider failures | The OpenAI adapter decodes both Responses API text shapes and translates transport, timeout and malformed envelope failures into the existing OCR 502 contract. Both adapters identify the provider in their failure diagnostics. | Seven before/after cases preserve four public responses and turn three uncaught failures into sanitized 502 responses. The Node launcher returns 502, then succeeds on a second client request. Each client request invokes OpenAI once. |
| OCR disconnect propagation | The Node HTTP adapter translates a premature response close into a Worker request signal. Wrangler enables incoming request signals on its existing compatibility date. Both OCR adapters combine the request signal with their own deadlines. | Real local Node disconnects and direct Workerd TCP resets interrupt each simulated provider exactly once. Before the change, neither provider received a signal with checked-in configuration. The OpenAI adapter also skips pre-cancelled calls and stops reading an aborted response body. |
| Local Worker request bodies | The Node launcher passes the incoming Web Stream to the shared Worker. Auth and size limits stay with the endpoint. An incomplete request receives the Worker response before the launcher closes its connection. | A loopback test leaves three uploads open. Invalid OCR auth immediately returns 403. Oversized advertised and chunked MCP uploads both return 413. A valid chunked MCP call still returns the tool list and preserves its UTF-8 request ID. |
| Local Worker response bodies | The Node launcher streams Worker responses with backpressure and cancels the source when the client disconnects. HEAD suppresses and cancels a supplied body. A broken source closes the partial response and logs the error. | Five paired reads of a 14,840,187-byte staged issue file matched body SHA-256 and all response headers apart from the clock-dependent Date field. Median time to first byte fell from 19.0 ms to 2.7 ms. Median ArrayBuffer bytes retained after GC, while the client was paused, fell from 14.84 MB to 0.26 MB. |
| Public Worker body limits | The HTTP reader owns byte counts, stream cancellation and reader locks. Contact JSON uses the shared text reader and Stripe verification uses the shared raw-byte reader. Contact keeps its endpoint-specific error responses. | Eleven before/after cases matched status, body and cache headers. Both contact endpoints now cancel an oversized declared body before the first pull. Local Workerd validates split UTF-8 signed bytes, rejects a one-byte change, and rejects signed invalid UTF-8 at parsing. |
| Bounded reads across Workers | Both Workers and the Refresh CLI share the transport reader in `lib/bounded-body.mjs`. Public, Refresh and E-Auction translate only the size error into their existing error vocabulary. Refresh provenance includes the shared source file. | Thirty-two before/after cases matched all public observations and valid body bytes. Refresh readers now release locks, and a failed cancellation preserves the E-Auction size error. Non-decimal lengths are ignored and the actual stream remains bounded. |
| Refresh text decoding | Refresh JSON, TD index HTML, and E-Auction history and script bodies use the common bounded text decoder. PDF and Flight download inputs keep their original byte readers and limits. | A synthetic 32 MiB Workerd input with 24,000 signals reduced the sum of pre-parse V8 heap and backing-storage deltas from 104.8 to 81.8 MiB. The authenticated R2 replay stored identical bytes and left that snapshot intact after invalid JSON. |
| Refresh JSON errors | The Refresh HTTP reader maps JSON syntax errors to `invalid_json` before they reach logs, D1 or CLI diagnostics. Its limit and transport errors retain their existing identities. | Local Workerd still returns `503 refresh_failed` for a malformed authorized contact upload. Logs and D1 contain only the stable code, and the previous local R2 snapshot remains readable. |
| Refresh lease outcomes | Source checks and unrelated failures share the guarded idle-outcome update. Only a scoped release records a scheduled dispatch failure for its lease. | Local D1 preserves both active phases on an unrelated 503 and records generic failed status after expiry. A rejected dispatch retains its `dispatch_failed` outcome. The same failure arriving after another claim leaves the successor’s phase and diagnostics intact. |
| Refresh dispatch acceptance | Returned non-204 responses and missing configuration use the scoped release. A lost HTTP response or a post-204 D1 failure leaves the probe available to the original job. Success advances the phase only while the same lease is active. | Seven simulated dispatch cases cover success, expiry, rejection, lease replacement, a transport reset and marker failures on both sides of commit. Both marker-failure fixtures publish through the original probe. |
| Refresh dispatch HTTP outcomes | A client rejection other than HTTP 408 releases only its lease. Timeout, server and unexpected responses leave the original probe available until acknowledgement, explicit release or expiry. The request does not follow redirects. | HTTP 408, 502, 503 and 504 reproduced premature release. The new fixtures cover those statuses, HTTP 500, an unexpected 200 and a redirect. Each keeps the original live probe, discards the response body and makes one request. |
| Workerd redirect handling | OpenAI OCR uses manual redirect mode and rejects redirects at the configured Responses endpoint. TD observation validates and follows at most one redirect with the same mode. | Native local Workerd now reaches OpenAI on an ordinary request, returns 502 for a redirect with one outbound request, and retrieves TD content after one trusted hop. A second redirect, missing or invalid location, and HTTP 304 are covered. |
| Stripe REST destination | The contact Worker uses manual redirects for authenticated Stripe REST requests. Non-success bodies are discarded before each existing endpoint maps the provider failure. | Native local Workerd covers 307 and 503 for checkout, reveal and signed webhook. Each case observes only the configured Stripe API calls and retains its existing 503 response code, error body and private cache policy. |
| Featured plate rendering | Static authoring and Cloudflare staging call the same featured page writer. Dataset statistics flow into About explicitly. Static authoring removes stale pages from its persistent output tree. | The authoring replay matched 806 files and their paths. Cloudflare staging matched all 4,261 files. |
| Featured market cards | The static renderer emits an empty, hidden marker for the exact-plate API. The unused private snapshot reader and its cache were removed. | The marker fixture fails on file reads. The architecture check keeps the private snapshot dependency outside the renderer. |
| Decision page staging | The Cloudflare builder imports the decision page generator directly. The generator owns all six paths and the static copy allowlist excludes them. | The six authored files and all 4,261 staged files matched the prior paths and bytes. The architecture check enforces disjoint output paths. |
| Featured route indexes | The featured page writer generates the route manifest and sitemap for the same output tree as the pages. Staging omits both paths from its copy allowlists. | The build architecture check enforces a single writer. The staged-build test resolves featured paths and checks their sitemap dates. |
| Verified auction sitemap evidence | The archive writer returns the URLs and dates from the verified rounds it generated. Both site entry points pass the result to the sitemap renderer. | A registry-change fixture now observes a single read and verifies that every archive sitemap URL has a generated page. |
| Shared primary navigation | The information shell owns routes, labels, the current link and menu dismissal on the homepage, camera and information pages. Homepage and camera language controls update the existing links. | The old homepage replaced its current link, and the camera navigation name stayed Chinese after switching to English. The browser regressions cover link identity, both language names, menu dismissal and archive bookmarks. |
| Direct-file agenda | The homepage data flow selects the recurring application estimate directly for downloaded HTML. Hosted requests retain the bounded event feed and its offline cache policy. | The old WebKit file view reported a denied event-file read. Both engines now show the May fallback and exact plate `88` without a feed request or script error. |
| Homepage sort headings | The result presenter owns heading labels and keeps each button mounted. The state flow handles selection and reset through the same sort change event. | The old reset selected amount order while leaving date `aria-sort` active. Browser tests now cover the reset indicator, compact filter summary and focus after the dataset response. |
| Homepage sort configuration | The browser config owns valid sort modes, the default, labels and heading actions. Initialization selects the bookmarked mode as it first builds the select. | The old homepage sent `amount_desc` after opening `sort=date_desc`. The regression checks the first request, sort state and translated summary. |
| Localized homepage pagination | The data flow publishes the committed page and navigation permissions. The presenter renders the summary, button labels and enabled state from that snapshot. | The old disabled controls kept their English names while replacement results were pending. The regression checks immediate translation and re-enabled navigation after the response. |
| Browser result page bounds | The shared result loader validates totals and allows one corrected fetch for a missing page. Homepage search, discovery and exact history use it and keep their own request snapshots. | The old discovery bookmark displayed page 9 and a zero-match message with 25 results. Tests cover first correction, a count that shrinks again and a cancelled response. |
| Shortlist browser verification | The auction outcome journey waits for the shortlist UI to confirm the persisted write before leaving the source page. | In a mobile Chromium probe, a second tab held the Web Lock. Immediate navigation discarded the queued write. Waiting for the existing confirmation preserved the plate across navigation. |
| Workerd module fixtures | Both test fixtures derive their module closure from the entrypoint's static imports and re-exports. Observer provenance asserts that the Refresh closure is covered by deployment source paths. The same parser serves standalone Node tests. | The discovered lists match the old 30 public and 11 Refresh modules exactly. The fixture test follows a transitive re-export, deduplicates a shared module and skips unreachable files. |
| Event identifier integrity | The producer rejects different windows with the same event identifier. Export requires exactly one matching event. | A synthetic source returned two December closings under one identifier. Generation now fails before replacing the last complete feed. |
| File-mode manifest ownership | Static issue and result reads use the manifest already loaded by the selected dataset session. A new selection loads its own manifest. | Both file-mode fixtures previously requested the same manifest again. The next requests now target the issue shard and result preset directly. |
| Browser result payloads | The page and issue readers share row-envelope validation. Search and result pagination validate the reported total and use zero when the endpoint returns it. | A zero-row reply now disables forward navigation even if the older manifest counted rows. A malformed success reply reaches the existing error view. |
| Explicit issue retry | The existing retry action asks the session to replace a failed issue request. Pending and successful requests retain normal deduplication. | The unit fixture retries the same issue in place. The browser fixture returns one 503, uses the actual retry button and verifies a second request restores the issue results. |
| Offline issue search adapter | The static issue and search branches share the same dataset-bound loader inside the browser fallback. | The first identity migration left the search branch on the old argument order. The regression fixture now exercises an exact query scoped to one of two same-day datasets. |
| Site and release syntax checks | The fast release and full site checks share Python and shell source discovery. The full check also discovers JavaScript sources in the browser, workers, scripts and WhatsApp service. | The former fast release packaged a checkout with an invalid newly added Python script. The shared check rejects it before packaging. Fixtures also cover new shell and browser files. The full check discovered 60 Python, 14 shell and 83 JavaScript sources. |

## Release qualification, November 28, 2026

The starting main was `0b265a2`. The architecture RC reproduces the tree of
`c717238` in one reviewable commit. A fresh publish from main contained
4,242 assets. The architecture stage contained 4,262. It removed the unused
search worker and added 21 assets. Of 862 changed files, 802 were featured
pages and 20 were auction archive pages. All 28 baseline API cases kept their
HTTP status. The comparison response added its cohort revision. A scoped
search changed its internal asset reads while preserving its response.

The January stage preserves 218,432 aggregate rows and 781 issues. All 220
plate, amount and outcome tuples agree with the previous workbook shard.
Eight January static paths (source files and API copies, old and canonical)
resolve to four byte-identical pairs. The three corrected physical summaries
for August 22, September 5 and September 12 each report 220 rows.

## Verification checkpoints

- A full incremental release rehearsal reached 451 physical PDFs, then stopped
  while writing the filename inventory. The writer still called a removed
  ranking helper. It now passes retained and newly observed filenames through
  the same selector used before parsing. A builder regression with a missing
  alias and a retained January handout exercises the complete write and
  verifies the resulting 220-row issue. The full replay retained all 218,432
  record identities, amounts and outcomes. The archive summary now also
  retains the TD handout source type and PDF format after a refresh.

- The first hosted architecture run exposed a missing import in the analytics
  fixture and two shortlist journeys that navigated before save confirmation.
  All ten affected browser cases passed after the test changes. A later
  WebKit run traced a local server exit to Node 22's async-iterable response
  conversion closing a cancelled file stream twice. The local asset binding
  now returns a web stream directly. Six transport tests and nine repeated
  WebKit navigation, archive and precache cases passed, with the listener
  healthy after the final request.

- After waiting for shortlist persistence at the public UI, all 14 selected
  auction result and outcome checks passed on Chromium desktop and mobile.

- Replayed 917 physical and 155 E-Auction archive PDFs through workbook
  merge, outcome enrichment, aggregation and API export. The intermediate
  build lacked 438 existing unsold keys. The final outputs retained all
  32,862 distinct existing PDF keys across the two datasets and all existing
  workbook keys. All 438 rows matched the official outcome, PDF URL and page.
  The child and combined API shards and their summaries each report 220
  entries for the three rounds. The full site check passed 338 Python and
  245 Node tests.

- Full TVRM recovery passed 245 Node and 337 Python tests, plus the focused
  date-hint precedence regression. A cold and warm replay validated all
  1,072 archive PDF receipts and retained every existing workbook record
  by date, mark and amount. The verified archive matched 367 of 371 raw
  recovery files byte for byte. The four changed physical files reflect
  the recovered 2011 Lunar New Year issue and its indexes.

- PDF parse identity passed 245 Node and 333 Python tests. Direct, cold and
  warm runs returned the same payloads for 15 real PVRM, physical and online
  auction PDFs. A real PVRM build preserved the original audit path on both
  runs. Injected replacements failed closed during parsing, warm lookup and
  catalog validation. All 4,262 staged paths and 3,344 API, data and evidence
  assets matched.

- E-Auction digest qualification passed 245 Node and 328 Python tests.
  All 155 archived PDFs preserved their extracted text and digest through
  path and byte input. Local fixtures uphold the prior PDF and reject the
  catalog on a content mismatch. The controlled acknowledgement still
  returns `409 source_hash_mismatch`, then accepts the matching catalog.
  All 4,262 staged paths and 3,344 API, data and evidence assets matched.

- Publication handoff identity passed 245 Node and 324 Python tests.
  The old CLI sent an acknowledgement for a substituted probe. The new
  CLI stopped before HTTP on mismatched IDs, scopes or catalog runs.
  The parser fixture also retained the previous catalog when its receipts
  belonged to an earlier workflow run.

- Update report evidence passed 321 Python and 243 Node tests. The replay
  built an actual historical report from update commit `0b265a2` and its
  parent. Its verified deployment label and checkout verification label
  follow their own inputs. All 4,262 staged paths remain, with 3,344
  API, data and source-evidence assets byte-identical.

- The publication acknowledgement gate passed all 25 workflow tests,
  plus the auto-heal planner and cloud escalation tests. A stubbed run
  reproduced a failed freshness check followed by a failed market check
  and then success. A separate run exhausted its bound and failed. Both
  workflow files parsed as YAML and now require a successful verify step.

- Freshness qualification passed 317 Python and 243 Node tests. A local
  HTTP read of the staged files produced a complete current receipt and
  a no-op plan. The mixed drift and error fixture, incomplete summaries,
  and malformed receipt files produced a retry plan with no deploy request.

- Release fixture isolation passed all 23 workflow tests. A separate run
  launched four smoke and readiness cases in parallel. The before and after
  directory inventories matched all 92 existing release entries.

- JSON cache admission passed 243 Node and 313 Python tests. Both old
  cache fixtures replaced valid JSON with HTML before the change. Four
  Chromium and WebKit browser projects now replay the previous JSON after
  an online HTML response and a subsequent network failure. All 4,262
  staged paths remain, and 3,344 API, data and evidence files match byte
  for byte.

- Runtime cache write lifetime passed 241 Node tests, 313 Python tests and
  four browser cases. The deterministic fixture failed on the old worker
  because the fetch event had no lifetime promise for the write. The browser
  proxy replayed the exact bytes of an auction resource cached at runtime.

- Browser result page bounds passed all 239 Node and 313 Python tests.
  The previous bookmark test rendered page 9. The fixed version passed 30
  browser cases across desktop and mobile Chromium and WebKit, including
  exact history, a second shrink and preservation of the draft filter.
  The 4,262 staged paths and all 3,344 API, data and evidence files matched
  the previous stage's paths and contract file contents.

- Full archive coverage passed the 313-test Python suite. The unpacked
  comparison preserved all 4,670 original members, including their contents
  and attributes. It added 20 verified result pages, two Atom feeds and
  their two directories. All 835 unique sitemap paths resolve in the archive.

- Shortlist persistence passed 16 Playwright cases, 236 Node tests and
  312 Python tests. In both engines a native Web Lock held a second
  editor until the first tab saved its change. The stale-tab regression
  failed before the fix and now preserves the other tab's plate on removal
  and undo. The release stage added one browser module to 4,261 existing
  paths, with 3,344 API, data and source-evidence assets byte-identical.

- Homepage pagination passed 17 Playwright regressions across Chromium and
  WebKit on desktop and mobile, with one desktop-only skip. The prior
  staged version failed on the untranslated accessible button name. Both
  engines retained the downloaded page's text buttons. The site check
  passed all 234 Node and 312 Python tests. There were 4,261 staged paths
  and 3,344 byte-identical API, data and source-evidence assets.

- Homepage sort configuration passed 17 Playwright checks across both
  engines and device sizes, with one configured desktop-only skip. The full
  site check passed 234 Node and 312 Python tests. Both direct-file browsers
  preserved the bookmarked order. The asset compiler rejected a fixture that
  ran the summary before its configuration.
  All 4,261 staged paths remained and 835 secondary pages differed only
  in script stamps. Auction data and API assets matched byte for byte.

- Homepage sort headings passed nine Playwright checks across both engines,
  including hosted agenda fallback and sorting with nearby pagination.
  The desktop-only column test was skipped on mobile as configured.
  Downloaded pages kept the plain headings and usable sort select. The
  full site check passed all 234 Node and 312 Python tests.

- Direct-file agenda passed 31 homepage data tests. Local Chromium and
  WebKit exercised the last minute of the May application estimate and
  an exact plate lookup from the downloaded page.

- Shared primary navigation passed 12 Playwright checks across Chromium
  and WebKit on desktop and mobile, plus 233 Node and 312 Python tests.
  The comparison retained all 4,261 staged paths. Apart from the homepage
  and camera, 835 HTML changes contained only script version references.
  Both engines still returned only plate `88` in an exact direct-file
  lookup.

- Verified auction sitemap evidence passed the full site check with 233 Node
  tests and 312 Python tests. The authoring replay matched 828 paths and
  files, including the bilingual archive and feeds. All 4,261 Cloudflare
  staged files also matched their pre-refactor bytes and paths.

- Featured route indexes passed 19 focused Python tests. The stale-copy
  replay now resolves every generated featured and verified auction route
  with its sitemap date. All 806 authored and 4,261 staged files matched
  their prior bytes and paths with the current checked-in data.

- Decision page staging passed all 8 build architecture tests and 3 site
  build sequence tests. The combined site check through this batch passed
  233 Node tests and 310 Python tests.

- Featured market cards passed 62 focused Python tests and the fast site
  check. All 806 authored files matched their previous bytes and paths.

- Featured plate rendering passed 233 Node tests and 308 Python tests.
  The authoring replay preserved existing structured dates, removed the
  stale ordinary page fixture and retained the space-named fixture.

- Stripe REST redirect handling passed 233 Node tests, 308 Python tests
  and a local Wrangler bundle. All 4,261 public staged files matched
  their prior bytes. The original contact fixture asserts manual mode
  for every Stripe REST call.

- Native Workerd rejects the Fetch `error` redirect mode before sending a
  request. Before the fix, normal mock OpenAI OCR returned 502 with zero
  outbound calls and the trusted TD hop failed after the initial request.
  Manual redirect handling passes both native fetch regressions with
  exact target counts. Moving Wrangler's import into its runtime fixture
  keeps its Node deprecation warning out of the OCR diagnostic assertions.
  All 232 Node tests, 308 Python tests and both local Wrangler bundles
  passed. All 4,261 public staged files matched their prior bytes.

- Refresh HTTP dispatch outcomes passed 230 Node tests, 308 Python tests
  and the local Refresh Wrangler bundle. The fixture provider sent one
  POST per case and a later claim stayed pending for every ambiguous status.

- Refresh dispatch acceptance passed all 223 Node tests, the local Refresh
  Wrangler bundle and a byte comparison of all 4,261 staged public files.
  The 308 Python tests passed in the preceding outcome-ownership batch.
  Before/after fixtures show that a lost dispatch response and D1 errors
  before and after the dispatch marker preserve the original probe and
  leave committed counters intact.

- Refresh outcome ownership passed 308 Python tests, 218 Node tests and the
  local Refresh Wrangler bundle. Real Workerd requests covered both active
  phases. D1 fixtures also covered expiry, a failed owned dispatch, and a
  delayed failure after a second acquisition.

- Refresh JSON error diagnostics passed all 215 Node tests and the local
  Refresh Wrangler bundle. Workerd, D1 and R2 fixtures verified the stable
  diagnostic, the unchanged 503 response and the original stored snapshot.

- Refresh text decoding passed 308 Python tests, 215 Node tests, all six
  E-Auction source fixtures and the local Refresh Wrangler bundle. All
  4,261 staged public files matched byte for byte. A padded 32 MiB market
  snapshot containing 24,000 synthetic signals produced the same R2
  SHA-256 through both implementations. Workerd wall-time medians for the
  parser fixture were 193.3 and 167.4 ms in the first order, and 147.0 and
  145.1 ms in reverse order. The memory decision uses the two measured
  V8 components immediately before JSON parsing.

- Entry-derived Workerd fixtures passed 214 Node tests and all 65 standalone
  Refresh tests. Six standalone Node and Workerd socket cases passed without
  supplying the VM module flag on the test command line.

- Bounded reads across Workers passed 308 Python tests and 212 Node tests,
  both local Wrangler bundles, and an exact comparison of all 4,261 staged
  public files. The 32-case transport replay matched all 16 public cases.
  Eleven Refresh cases changed in the expected lock, malformed header or
  cancellation behavior. The observer provenance fixture detects both a
  missing shared reader and a change to its bytes.

- The shared public body reader passed 308 Python tests, 209 Node tests,
  20 mock contact browser cases and the local Wrangler bundle. The new
  regression tests cover early and in-stream overruns, reader release
  when cancellation itself fails, and an exact-limit signed UTF-8 body
  split within a multibyte character.

- Local response streaming passed 308 Python tests, 209 Node tests and
  18 selected browser cases. A gated response exposes its first chunk before
  release, a paused client leaves a 32 MiB synthetic producer unfinished,
  and a real socket close cancels the producer. The fixtures also check
  HEAD body cancellation and closure of a failed partial response.

- Local request streaming passed 206 Node tests, 34 Python frontend
  contracts, 22 Python workflow tests and eight camera browser cases.
  Its real socket regressions also rechecked both providers' disconnect
  behavior through Node and Workerd.

- OCR disconnect propagation passed 308 Python tests, 205 Node tests and
  26 browser cases. Local Node closes and direct Workerd TCP resets reached
  both provider stubs. The finite before/after run also showed that the
  compatibility flag alone reaches Workers AI while the OpenAI adapter
  needs explicit request-signal forwarding. The 15 configuration and
  seven failure replays matched the previous checkpoint exactly.

- OCR failure handling passed 308 Python tests, 202 Node tests and eight
  camera browser cases. The 15 earlier configuration replays remained
  identical. The local bundle and YAML response definitions passed.
  The only staged changes were the OCR specification and its derived
  service-worker version.

- OCR configuration passed 308 Python tests, 200 Node tests and 26 selected
  browser cases. The direct fixture confirmed ten unchanged observations
  and five planned URL or timer changes. Node launcher defaults and explicit
  overrides matched before and after. The local Wrangler bundle passed and
  all 4,261 staged assets matched byte for byte.

- The retained-asset policy matched 36 staged API status, header and body
  fixtures, 116 additional response body hashes, and all 4,261 staged
  asset hashes. All 308 Python, 198 Node and 38 selected browser cases passed,
  along with the local Wrangler bundle.

- Public JSON cache removal matched all 36 staged API replays and all 4,261
  staged asset hashes. The full site check passed 308 Python and 198 Node tests.
  The local Wrangler bundle and all 38 selected Chromium and WebKit cases passed.

- Discovery request ownership passed 44 focused Python cases and all 24
  selected browser cases across Chromium and WebKit. Across 4,261 staged
  assets, eight expected paths changed and 800 plate pages changed only
  their decision-script version.

- Comparison revision replay matched 25 staged API statuses, headers, existing
  response fields and asset reads. Three traditional-pattern responses gained a
  revision, and both pages for AH168 reported the same value. Across 4,261 staged
  assets, ten expected paths changed and 800 plate pages changed only their
  decision-script version. The full site check passed 308 Python and 198 Node
  tests. All 20 selected browser cases passed across Chromium and WebKit.

- Market and agenda browser coverage passed 18 cases across Chromium and
  WebKit, with two desktop calendar cases skipped on mobile. The artifact
  comparison checked 4,257 staged assets and found exactly 12 expected
  changes, including the five new shared projections and transport files.

- Browser failure handling passed 302 Python tests, 195 Node tests and
  18 Chromium and WebKit desktop/mobile cases. The warmed-cache browser
  fixture verifies a blocked upstream request before checking its unique
  rendered result. Five expected homepage and precache files changed
  among 4,252 staged assets.

- The staged integrity check matched ranges and counts for all 160 exported
  result shards. The 1,120 single-character and bigram candidate shards
  matched their declared counts and referenced valid metadata rows.

- The physical parser and source inventory changes passed 298 Python
  tests and 180 Node tests. All 4,252 staged files matched the prior
  build. Inventory and archive checks matched 745 catalog entries,
  528 references, and 371 recovery JSON files across both datasets.

- After the TVRM PDF and site-check changes, the full suite passed 289 Python
  tests and 180 Node tests. All 4,252 staged files matched the earlier build.
  The combined replay matched both incremental baselines across 1,072 PDFs
  and all 371 recovery JSON files, covering 62,250 result rows.

- The foundational refactors passed the Python suite (258 tests), Node
  regressions, asset staging, and secret and duplicate-artifact checks. The
  additional ES module guard passed independently on CI's Node 22.22.2 and
  failed on an injected reverse dependency.
- The 26 selected Playwright regressions passed across desktop and mobile
  Chromium and WebKit. They exercise auction outcomes and the archive on
  Chromium and search layout on both browser engines.
- An additional whole-archive recovery comparison at the TVRM extraction
  checkpoint matched 371 JSON outputs across 1,072 archived PDFs, including
  62,250 result rows. The final parser split was checked against the 16-PDF
  corpus described above.
- The search and build changes passed the local site check (260 Python tests
  plus Node regressions and generated-asset verification). The module guard
  also passed on CI's Node 22.22.2.
  The 44 selected local Playwright tests passed across Chromium and WebKit
  desktop and mobile configurations, including all four direct-file cases.

- The Worker split, refresh transport and preset changes passed the full local
  site check under CI's Node 22.22.2, including 260 Python tests and the Node
  suites. The 110 selected Chromium and WebKit regressions passed across
  desktop and mobile. Wrangler built both Workers in local dry runs.

- Asset publication and auction-index changes passed the complete local site
  check, including 265 Python tests and the Node suites. The 36 selected
  Chromium and WebKit regressions passed while a separate site check rebuilt
  the default generation. No consumer directories remained after exit.
  The pinned Wrangler dry run passed. All 4,241 published assets matched the
  previous paths and content fingerprint. The later observer-receipt change
  passed 35 targeted tests.

- The refresh controller and handoff changes passed the complete local site
  check under Node 22.22.2, including 267 Python tests and all Node suites.
  The Wrangler refresh bundle dry run passed. An independent Miniflare fixture
  matched all 15 HTTP and publication observations across the baseline and
  the current controller on the established market lease/acknowledgement path.

- The search and browser asset changes passed full local site verification.
  Thirty browser page regressions passed. In a separate run, all four
  Chromium and WebKit desktop/mobile configurations served a precached
  deferred script after a local proxy terminated its upstream connection.

- The final local site run passed 272 Python tests and the Node suites.
  Wrangler dry-run packaging succeeded against the pinned final assets.

- The homepage passed the local site check with 272 Python tests and the Node
  suites. All 34 selected Playwright tests passed, including the direct-file
  input check and the service-worker network-failure case on Chromium and
  WebKit desktop and mobile.

- The final bootstrap checkpoint passed 272 Python tests and 160 Node tests.
  The broader browser selection passed 51 tests with one desktop-only case
  skipped on mobile. All eight browser cases in the final direct-file and
  offline-cache recheck passed.

- The shared tool contract passed 164 Node tests and 14 selected browser
  checks. The browser checks included direct files, offline caching and MCP
  discovery. Two Python launcher checks failed during concurrent staging,
  then all three launcher tests passed in isolation. The startup race
  became a separate repair batch.

- After the local launcher repair, the complete site check passed all 272
  Python and 164 Node tests. ShellCheck passed for the changed launcher.

- The registry change passed the complete site check with 273 Python tests
  and 164 Node tests. Chromium and WebKit verified the browser registry on
  desktop and mobile, including WebMCP, direct-file search and offline assets.

- The decision module split passed 273 Python tests, 166 Node tests and
  38 browser checks. Ten focused browser cases passed again after the final
  changes. Wrangler's dry run confirmed that the Worker bundle includes
  discovery and cohort code and leaves out the browser calendar and legacy
  import module.

- The finalized result export and asset copy batches passed 275 Python
  tests and 166 Node tests. The fresh local and staged build comparisons
  matched all 1,589 and 4,250 baseline paths respectively. The local HTTP
  freshness check passed against the final staged output.

- The compact index batch passed 276 Python tests and 166 Node tests. The
  final overlap change passed all 166 Node tests again, matched the 25 staged
  HTTP snapshots and passed a local Wrangler bundle dry run.

- Both browser cache batches passed the full site check with 278 Python
  tests and 166 Node tests. Eight Chromium and WebKit desktop and mobile
  checks covered namespace cleanup, network failure and direct-file search.

- The market browser expiry batch passed 278 Python tests, 166 Node
  tests and 42 selected Chromium and WebKit browser cases.

- Pagination passed the complete site check with 278 Python tests and 169
  Node tests. The browser run passed 45 cases, with the desktop-only column
  navigation case skipped on Chromium mobile.

- The immediate-refresh batch passed all 170 Node tests, 34 targeted
  frontend Python tests, and 20 Chromium and WebKit browser checks. Only
  the same six intended files differed across 4,251 staged paths.

- Preferences passed 278 Python tests, 172 Node tests and 20 browser
  cases. The final request-lifecycle batch passed 175 Node tests, 34
  targeted frontend Python tests and 26 browser cases. Two desktop
  calendar cases were skipped as designed on Chromium mobile. The final
  publish still differed in only five intended paths.

- Committed issue metrics passed 278 Python tests, 177 Node tests and 15
  browser cases. The final proceeds batch passed 178 Node tests, 34 targeted
  Python tests and 15 browser cases. Each browser run skipped the
  desktop-only navigation test on Chromium mobile. The final staged diff
  was limited to the six expected UI and Service Worker paths.

- Result-row identity passed 278 Python tests, 179 Node tests and 26
  browser cases. The bundled-file poster passed 14 focused browser cases.
  The final source-label batch passed 180 Node tests, 34 frontend Python
  tests and 16 browser cases. Across 4,252 staged paths, the final diff
  contains nine intended UI and Service Worker files.

- The classic bootstrap preflight passed 280 Python tests and 180 Node
  tests. Removing the offline data provider from the current homepage raised
  a build error. All 4,252 valid staged files remained byte-for-byte equal to
  the baseline.

- Offline module closure passed the full site check with 282 Python tests
  and 180 Node tests. The valid staged tree still matched all 4,252 baseline
  paths byte for byte.

- Shared TVRM date extraction passed 284 Python tests and 180 Node tests.
  Both caller snapshots match all 1,072 archived PDFs. The final staged
  build matched all 4,252 previous files byte for byte.

## Decisions

### Aggregate search keys and overlap evidence

The historical key preserves the existing handling of blanks, I/O/Q and
double-line marks. The shared Python module keeps that behavior across the
combined catalog, search index and hot cache. The complete edge index and
market/SEO normalizers use distinct input and matching contracts. Audit consumer
parity before unifying any of those.

Confirmed modern overlaps require an exact date for the legacy row. The lookup
accepts both physical and E-Auction rows as evidence. The build still emits the
compatibility fields `keys` and `legacy_overlap_keys`, with empty and zero values,
respectively. Existing browser/Worker/SEO readers also support older snapshots.
The source registry and raw legacy workbook builders have distinct evidence
rules and were not changed by this decision.

The public build instructions and scripts all invoke
`scripts/build_all_search_index.py`. Keeping it as a forwarding script would
leave the misleading old implementation name attached to a builder that writes
short-exact, prefix, character, and bigram indexes. The current entry point now
contains the implementation.

### Auction build dataset layout

`scripts/auction_datasets.py` owns the Python build order and maps PVRM to
the data root and each other dataset to its named subdirectory. The aggregate
builder, outcome enrichment, legacy overlap reader, popular pages, audit,
static API export, integrity check and publish stage use this inventory.
The tests cover PVRM's source/API path difference and compare the public catalog
with the Worker's accepted dataset list.

### Verified handout ownership

The registry loader in `verified_auction_rounds.py` validates the same source
identity, dates, hash, pages, marks, dispositions and proceeds for all consumers.
The archive renderer receives one validated snapshot per archive build, keeping
bilingual pages, related links and Atom feeds consistent with each other.
Outcome enrichment, audit reporting, and the PDF verifier use the loader
directly. The PDF verifier still extracts records independently of the public
renderer and compares those records against the registry.

The Python architecture test prevents data consumers from importing the archive
renderer and keeps auction evidence modules free of adapter dependencies.

### Shared TVRM parsing and cache identity

Both entry points share physical word, table, and PDF content readers in
`tvrm_pdf_content.py`. `tvrm_eauction_pdf.py` combines the shared content
readers with official source identity and platform reconciliation. Recovery
can import this document parser directly. The import check prevents it from
depending on the incremental builder.

`auction_parser_versions.py` provides the version for each parser and derives the
workflow cache key from the same versions. Changing the shared TVRM PDF rules
changes the TVRM cache identity and leaves the PVRM dependency set independent.
The key format changes on first rollout, so the prior CI cache is expected to
miss. Receipt validation still requires current-run evidence.

The Python architecture check now enforces acyclic static imports across
top-level `scripts/*.py`. It includes imports inside functions.

### Public Worker data access

`static-assets.mjs` is the lower-level adapter for the Cloudflare asset binding.
It owns absolute asset URLs, decoding and optional retention. Each binding
can retain up to 64 entries under an 8 MiB source-byte budget. The adapter
evicts the least recently used entries and keys the decoded value by URL
and response format. Source bytes keep admission deterministic. Actual
JavaScript heap use depends on the parsed data.

The default read leaves the decoded value with the request. Dated issue
shards, bulk and old local result files, search candidates and market
snapshots use this default. Stable manifests, bounded presets and catalog
text opt in. Sorted result reads also opt in. One repeated aggregate page
took about 16.5 ms locally with request-only decoding and under 1 ms with
bounded reuse. Cloudflare separately serves the selected version's static
files through its asset cache. [Cloudflare Static Assets](https://developers.cloudflare.com/workers/static-assets/)

`auction-data.mjs` owns row projection, issue identity and paged reads.
The auction-date map follows the decoded metadata object's lifetime.
The old derived cache of complete result arrays has been removed.
HTTP cache headers and access checks belong to the transport and
authorization modules.

Consolidating raw reads directly into the auction module would make discovery
and market handlers depend on auction storage. Keeping the adapter below the
auction readers makes those callers independent of each other. Miniflare
tests resolve the public and Refresh module closures from their entrypoints.
The observer provenance test verifies that each static Refresh dependency
is covered by the deploy source manifest.

### Worker transport and credentials

`api.mjs` binds route names to handlers and translates their shared errors.
`http.mjs` owns request parsing, response shaping, the isolate rate-limit
state and the JSON cache policy. Handlers generate their `no-store` responses
on each request. The static asset adapter retains its decoded-file reuse.
The local Node server invokes the same handlers. [Cloudflare Cache API reference](https://developers.cloudflare.com/workers/runtime-apis/cache/)

`plate-input.mjs` owns input normalization.
It keeps the whole-string search policy distinct from compatibility lookup
cleanup. `vision-auth.mjs` owns credential configuration, metadata, signing
and verification for both OCR credential types. Agent registration has its
own registration lifecycle and stable metadata extension. `vision-openai.mjs`
owns optional OpenAI configuration, credentials and outbound transport.
`vision-api.mjs` selects the provider and reads the shared OCR timeout.
Its integer timeout is safe for the Node launcher and Workers runtimes.
Workers AI keeps its existing attempt and total limits. The OpenAI adapter
validates the legacy base override at inference time and always sends to the
canonical Responses endpoint. [Node timer behavior](https://nodejs.org/api/timers.html#settimeoutcallback-delay-args)

The OpenAI adapter also projects provider responses onto OCR text. It
classifies failures using a fixed diagnostic reason and an upstream HTTP
status when available. The route parses the OCR text through the existing
plate result parser. Native inference retains its bounded retry policy.
Workerd accepts manual redirect mode. The OpenAI adapter discards all
non-success response bodies and rejects the response before issuing any
other request. TD source observation shares one request policy across its
initial request and its one allowed trusted redirect.
[Workers Request options](https://developers.cloudflare.com/workers/runtime-apis/request/#properties)

The request signal owns client cancellation. In Node it comes from the
HTTP response lifecycle. In Workerd it comes from the explicit
`enable_request_signal` flag. Both inference paths forward that signal.
The Node and direct Workerd socket fixtures test provider cancellation
without sending an image to a remote service. [Cloudflare compatibility flags](https://developers.cloudflare.com/workers/configuration/compatibility-flags/#enable-requestsignal-for-incoming-requests)

The local Node launcher converts incoming bodies into Web Streams. The
Worker decides when to read and when to stop. Cancelling the iterator keeps
the response socket alive for the rejection, and the launcher marks a
response to an incomplete request with `Connection: close`. [Node stream iterator documentation](https://nodejs.org/api/stream.html#readableiteratoroptions)

The local launcher transfers the response with Node's stream pipeline.
The socket controls backpressure and request cancellation closes the
response source. HEAD retains the response status and headers and
releases any supplied body. [Node stream pipeline documentation](https://nodejs.org/api/stream.html#streampipelinesource-transforms-destination-options)

The runtime-neutral reader owns the declared size check, counts actual
bytes and releases the reader lock on success as well as failure.
Only decimal Content-Length fields are used for early rejection. The
public Worker translates the neutral size error to HTTP 413. Callers
choose text or raw bytes. [HTTP content length](https://www.rfc-editor.org/rfc/rfc9110.html#name-content-length)

Contact JSON retains its endpoint errors and 2,048-byte limit. The Stripe
webhook retains its 65,536-byte limit, verifies the original bytes and
then strictly decodes UTF-8 to parse the event. [Stripe signature verification](https://docs.stripe.com/webhooks/signature)

The Stripe REST adapter sends authenticated calls to its configured API
origin with manual redirect mode. Non-success responses are discarded
and routed through the checkout, reveal or webhook failure mapping.
[Workers redirect handling](https://developers.cloudflare.com/workers/runtime-apis/request/#properties)

### Refresh transport and snapshot storage

The Refresh Worker controller authenticates commands and coordinates observation
and leases. Its bounded transport reader serves source reads, JSON commands and
the workflow CLI. The market store owns the private R2 keys, snapshot validation
and non-cacheable responses. Market offers and contacts retain their distinct
validation policies and R2 objects. Observer revision hashing already includes
the complete Worker source directory, including the extracted modules.
The CLI target and canonical repository come from
`config/refresh-controller.json`, which also participates in provenance.
The upload consumes the locally packed module and the Wrangler
configuration captured by the source fingerprint.
The Node workflow clients write private probe, market and E-Auction
handoffs through the same atomic writer. The temporary file is prepared
beside the destination before the rename.

### Refresh lease and acknowledgement consistency

A claim stores its immutable probe before acquiring the D1 lease for that probe.
A known lost acquisition removes only its own staged probe. An ambiguous D1
response retains the probe because the lease may already exist. An unchanged
concurrent scan or unrelated request failure preserves an active lease phase.
The generic failure still records the diagnostic and check time. GitHub
client errors other than 408 use the scoped release, as does a missing token. It
preserves the release outcome and leaves a successor untouched. GitHub's
configured dispatch protocol acknowledges acceptance with HTTP 204. Its
public API documentation does not guarantee that a server error precludes
acceptance. Refresh retains the original lease for timeouts, server errors,
unexpected statuses and D1 marker failures. The job can acknowledge or
release the lease while it remains valid. When the same ID is still pending, a late
204 counts once and leaves the inactive outcome intact. Preserving the lease
can defer another dispatch until expiry when GitHub actually declined it.
[GitHub workflow dispatch](https://docs.github.com/en/rest/actions/workflows?apiVersion=2022-11-28#create-a-workflow-dispatch-event) · [HTTP idempotency and retry rules](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2)

For acknowledgements, the
lease is checked after the R2 reads. The D1 batch clears matching corrections
and records and releases the same lease, with rollback on D1 failure. A known
expired acknowledgement is rejected, and a failed write leaves the current
receipt retryable while its lease remains valid.

#### Published receipt authority

A local Miniflare replay expired an official lease during the
`published.json` write. The acknowledgement returned HTTP 409. D1 kept
run 122 while the R2 receipt exposed run 123 and its new source checksum.
Observation and status both read that R2 receipt today.

| Option | Consequence |
| --- | --- |
| Commit the complete receipt in D1 | One batch can check the lease, update the published baseline and clear acknowledged corrections together. The measured catalog fits in the 2,000,000-byte string or row limit. The current acknowledgement request limit is 2,097,152 bytes, and the stored receipt also includes index metadata from the probe. A single-row design needs a size contract or a partitioned representation. [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) · [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) |
| Stage an immutable receipt in R2 and commit its pointer in D1 | R2 holds the receipt. The guarded D1 batch controls visibility while keeping the existing acknowledgement size contract. An expired writer can leave an unreferenced draft. Cleanup must protect the referenced target, including after an ambiguous D1 response. Previous receipt objects can supply rollback data. [R2 consistency](https://developers.cloudflare.com/r2/reference/consistency/) |
| Conditionally overwrite the existing R2 object | An ETag guard can detect a competing R2 write. The lease remains in a separate transaction, so expiry during the write still reproduces the split state. [R2 conditional writes](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/#conditional-operations) |

The local catalog read through `scripts/refresh_sources.py` contains 745
sources and 171,766 compact JSON bytes. Filling every current consumer
with a maximum safe-integer parser count gives 200,361 catalog bytes.
Adding publication metadata, the catalog URL list and date-label index
entries gives 354,511 bytes with one entry per source and 782,736 with six
entries per source. Those two figures use synthetic index coverage and
empty context fields. Live index text and catalog growth can increase the
receipt size.

A disposable Miniflare rehearsal staged conditional, content-addressed
R2 objects and guarded the D1 pointer update and matched-correction
deletion in one batch. Expiry before the batch left run 122 visible and
both corrections pending. Two acknowledgements for the same lease
yielded one winner and retained the loser's correction. After a simulated
lost response to a committed batch, D1 readback identified run 123 and its
remaining correction, with the previous R2 object still readable.

Choose the published authority and migration before changing the live
layout. The transition should preserve reads from the last committed
receipt and keep pending corrections through a failed acknowledgement.
Acceptance should cover a lease expiring before, during and after the
receipt write, concurrent acknowledgements, an ambiguous D1 response,
and rollback after the first commit under the new layout. Rollback needs
to restore publication visibility and reconcile corrections already
cleared by the commit. The previous-object readback demonstrates only
receipt availability.

### Static module dependency checks

The JavaScript check uses Node's ES module parser to inspect imports and
re-exports without running production code. It follows relative static imports
throughout the production ES module roots. Classic browser globals and dynamic
imports need their own contract checks. The Python build check covers static
imports in both module and function bodies.

### Search capabilities and data generations

The homepage no longer calls the previous browser shard scanner. Its progress
view, caches and deduplication path were removed. The saved HTML still reads its
bundled top-1,000 rows per dataset in file mode. Query and issue filters operate
on that sample, and the match control is usable directly from the markup.
Browser state owns it without relying on the visual enhancement scripts.

The staged complete index and the curated local cache cover different serving
paths. With query `88` the staged Worker returns 14,175 partial results and
139 exact-or-prefix results. Under the same partial query, the local hot-cache
fallback also reports 14,175 but places higher amounts like `1888` ahead of
prefix rows such as `8822`. The bundled aggregate snapshot contains 99 partial
matches for this query. The shared Worker matcher retains the tiered complete
index order and existing curated bucket ordering. In Chromium, the homepage
renders the same 200 marks returned on the first complete-index page but
reorders them by amount within its exact/non-exact groups. This puts `1888`
ahead of `8822` in the rendered page. A product decision about coverage and
ranking is needed before changing the established order or moving callers
between generations.

A scratch replay with the current result corpus moved `BB1` into the
leading 240 featured seeds. Both cache builders ran against each version.
The changed inputs added `all.prefix2/BB.json` and hot-cache files for
`BB` and `BB1`. The `DG` bigram and hot-cache files disappeared. The
Worker cache reader reported 312 matches for `DG` before the change. It
then returned no cached bucket, which selects the uncached path in the
local API. The `BB` hot-cache bucket reported a total of 2,457.
Changing the generation order requires deciding when public cache paths
can expire and which coverage the local fallback should retain.

### Asset publication and consumer lifetime

The builder has an explicit output directory for each run. The default path
`.tmp/cloudflare-public` stays compatible and is switched with a symlink rename.
A lock coordinates the switch, one-time migration from a plain directory, and
hard-link pins for readers that reuse a completed build. Managed deploy and
foreground dev/test commands build in an isolated temporary directory and
consume that path directly. Local listeners pin the latest published tree and
can outlive a subsequent rebuild. Use the pinning entry point when starting a
multi-file check concurrently with a possible rebuild.

Local startup uses `--ensure` before pinning. The publisher serializes this
check and any missing-tree build under the same lock. The candidate must
contain the homepage, API catalog and aggregate issue manifest before it
can replace the default tree. Explicit publishes still build off-lock.
The browser suite validates the pages of its own running Worker. The
byte-level contract for unchanged source pages belongs to the publish check.

### Auction index readers

`auction-index.mjs` owns the compact asset schema, legacy overlap filters,
scan limits and local hot/prefix fallback precedence. The auction API retains
HTTP validation and response shape, including the historical hot-cache
payload without a match-mode field. The filtered browse reader continues
to require a bounded, disjoint chunk set and rejects the entire scan if any
chunk is missing or malformed.

### Homepage selection and requests

The homepage data flow replaces its dataset session on each selection. It
aborts the prior session and publishes manifest changes only for the active
session. Issue requests coalesce and cache rows within that session. A failed
issue read remains empty until a new selection, matching the existing retry
policy. Browser consumers use issue and auction metadata getters. Keeping
separate lookups preserves the first manifest row for navigation and the merged
Lunar New Year indication for display.

A separate filter controller guards rendering during changes to query, issue
or dataset. The issue presenter guards pending computed proceeds when the
selection changes or a published amount is displayed. Bootstrap starts the
event feed in parallel and does not wait for it before filtering the active
dataset. The direct-file and HTTP entry points use the same selection rules.

### Homepage bootstrap and WebMCP

`index.config.js` provides static translations and dataset titles. Its ordered
dataset keys also drive the filter menu and the exposed WebMCP schemas. The
homepage bootstrap owns DOM references, view state and assembly of the feature
factories. WebMCP registers tools separately and calls the public HTTP API.
The classic script setup supports direct-file lookup.

### Primary navigation ownership

`info-shell.js` owns the hosted navigation routes, translations and More
menu interactions. Information pages mount it in their shell. The homepage
and camera declare their own topbar mount and active route. Their state
owners continue to set language in place, and the shell updates the mounted
links. Direct-file use keeps the authored homepage shortcuts.

### Public auction tool contracts

`assets/auction-tools.mjs` owns definitions and API requests for all four
public auction tools. MCP uses the definitions for both discovery and
`tools/list`. Browser WebMCP registers the same tools through the generated
classic artifact. It uses same-origin credentials for its API requests.
The Worker keeps its caller identity forwarding and JSON-RPC result envelope.
Both decode JSON payloads and upstream errors through the shared module.

### Cross-runtime dataset registry

`scripts/auction_datasets.py` owns dataset identity, ordering and source
directories. The build emits an ES module for the Worker and a classic
script for direct-file browsers. Both artifacts have freshness checks.
Homepage titles and audit labels are presentation data keyed by the
registry. WebMCP and Worker MCP use the registry for tool parameters.
OpenAPI keeps inline enums generated for each endpoint's declared scope.
The registry also owns the compound auction key and its issue-file layout.
The Python builders and both JavaScript projections share the same separators.
Browser metadata and static recovery resolve the same issue identity.
Historical rows without a compound key can derive it from dataset and date.
Manifest-backed issue reads validate the declared row count and the row
shape. The issue list and detail share label, date, source and proceeds fields.

### Decision tool modules

`auction-filters.mjs` owns discovery parameter parsing and row eligibility.
`auction-comparisons.mjs` owns historical cohorts and their ordering.
`auction-calendar.mjs` owns the browser calendar schedule and ICS output.
The discovery form's dataset options come from the same registry as the
Worker and homepage. Bilingual option labels belong to the page generator.

The comparison endpoint computes the revision from the full projected cohort,
including source and detail links. The revision identifies the sample version
across page sizes. Browser continuation matches it before adding any rows.

Discovery submits a snapshot of the filter form. Next, previous and retry
clone that request and select a page. The URL and results describe the same
submitted criteria while the form stays editable.
`auction-result-page.mjs` owns numbered result-page bounds for discovery,
exact history and homepage searches. A positive total can correct an
out-of-range request once. If the corrected page also disappears, the user
can retry with the same submitted filters. A true zero total settles on page
one without another request. An aborted search cannot issue a correction.

`decision-shortlist.mjs` owns `platehk.shortlist.v1`. Each mutation rereads the
current list and changes the requested plate. A named Web Lock sequences
writers in the same origin when the browser grants it. With no lock, the
mutation still starts from the latest completed storage write. Unavailable
storage keeps this tab's edits in memory. Storage events reread the current
value and refresh the UI only when it changes. The comparison controller
continues to own request cancellation.

`decision-core.mjs` retains the previous public exports through re-exports
for cached pages. The service-worker generator follows static imports
from those retained module URLs as well as the current shell. Stored-row
lookup continues to use the historical ASCII key. Comparisons and browser
display retain their input-folding rules.

### Browser asset inventory

`sw.js` defines the offline shell pages and exceptions for runtime data and
historical asset URLs. `browser_assets.py` derives versioned scripts and styles
from those pages, using the same native JavaScript import reader as the
architecture test for ES-module descendants. Content generation updates the
checked-in inventory, and deploy staging regenerates it after version stamping.
The published cache identifier includes the service-worker policy and the
published asset bytes. The explicit runtime list does not admit contact or
agent pages into the shell.

### Local Worker startup

`run_local.sh` uses the same pinned asset consumer for the Node shim and
Wrangler. Each attempt has a 15-second readiness window. Failure or
interruption terminates the starting process and releases that consumer's
asset pin. Auto mode cleans up the failed attempt before starting the Node
shim, and keeps both attempts in one log.
Start and stop acquire the same per-port lock. The start command holds it
through readiness and closes the lock descriptor in the runtime child.
Stop verifies the recorded launcher command and port before sending a
signal. An unrelated listener yields an ownership diagnostic.

### Public result export

`public_result_exports.py` owns chunk metadata, staged result sorting, and
result links in the catalog. The local API build references its flat file
through one chunk. Deploy staging writes bounded chunks and sort indexes.
The freshness CLI applies the same catalog projection as staging, including
legacy result links and the omission of an oversized aggregate plate list.
`freshness_evidence.py` owns the compared paths and receipt status. The
repair planner validates complete target evidence before using it for an
events-only repair or declaring production current. An unreadable supplied
receipt takes the deterministic retry path.

Both update workflows acknowledge only after the publication verification
step succeeds. `verify_published_update.sh` owns probe order and waits
between attempts. Scheduled update allows five attempts and includes the
agent registration check in its verification step. Auto-heal allows six
attempts, including when reusing already-published outputs.

The selected workflow lease identifies the local input handoff. The
official source catalog records its probe and workflow run alongside the
qualified source records. The acknowledgement client checks both identities
and sends the source map in the existing controller receipt.

`eauction_pdf.py` owns text extraction for E-Auction fingerprinting and
both result parsers. Intake checks the observed digest against the exact
buffer to be written. The catalog validates the digest from the parsed
file before deployment. The reader is part of the TVRM parser cache key.

The update report receives the actual deployment and verification outcomes.
Its historical replay reads the recorded update commit and its parent from
Git objects. The replay labels the checkout freshness probe separately from
that historical delta.
The Worker reads the generated export contract. It checks the requested
chunk plan and rejects incomplete chunks before reporting a successful page.
Both result route variants use the same dispatch. The aggregate preset keeps
its stored public row shape, and child rows use auction metadata enrichment.
Decoded artifact identity owns the cache for auction maps and small exports.
Paging and filter parameters do not multiply the derived data retained.

### Generated asset copies

`asset_copy.py` owns byte copies for local API export and release staging.
It clones into a private sibling directory when available and streams bytes
through the same directory as a fallback. The completed copy replaces the
destination. The existing clone timeout message drives auto-heal diagnostics.
The staging copier and full archive command use the same temporary-directory prefix to exclude unfinished copies.

### Release archive publication

`package_release.py` owns the full and smoke manifest entries. The tar
stream and gzip compression finish before the shared atomic output path
replaces the requested archive. The CLI reports the output path only after
publication and retains the previous archive's permissions on replacement.
The full archive includes the verified results tree that supplies its
sitemap links and bilingual feeds. The smoke archive remains a sample.
Staging and archives share the Finder and AppleDouble file exclusions.
The archive writer omits an existing destination by exact input path before
adding entries. This preserves similarly named members and valid hard links.
Default names combine a timestamp, profile and per-run suffix so callers
can retain the returned output independently when packaging concurrently.

### Private market inputs

`market_snapshot_files.json` defines the default snapshot and companion
suffix for the Python tools and refresh CLI. The packager excludes the
directory containing those inputs. Deploy staging reads the snapshots
through its existing validation and writes the qualified server-only shards.

`config/market-snapshot.json` defines the wire fields and freshness bounds.
The site check verifies the generated Worker module, and both files are
part of observer source provenance. Refresh storage, release staging,
and the public exact-match and contact endpoints apply their existing
freshness roles using those bounds.

### Compact search index contract

`compact_search_index.py` loads the tracked child result exports and writes
the complete staged index. It generates the Worker contract for schema version,
compact field offsets, candidate directories, and browse shard paths and limits. The current budget scan
supports up to 64 shards of 12,000 rows per shard. The writer checks capacity
before replacing the index directory. The Worker checks the manifest before
reading shards. Candidate queries compare the selected shard with its declared
row count and share the browse decoder. Both return the existing index-unavailable
response for incomplete data. CI detects drift in the generated contract.

### Request-scoped legacy overlap

A browse scan reads the existing legacy overlap table once after decoding
its first valid shard. Every shard uses that request's dataset predicate.
A missing overlap asset retains the existing empty-table fallback for the
whole request. A later request can pick up a recovered table. Text search
and the local prefix cache use the same predicate for dataset and overlap
selection.

### Browser generation inputs

The observer release identity tracks Worker source. The browser cache identity
tracks public staged files and service-worker policy. The publish assembler
passes its server-only market root to the browser compiler, so private snapshots
stay outside HTML stamping, precache lists and the browser fingerprint.

### Browser cache namespace

The service worker combines its Plate.hk prefix with a raw or generated
version. Activation removes older caches within that prefix. A network
failure reads from the active cache. The historical-data JSON check is
shared by precache and network-first fetches. JSON media types are required
for JSON URLs and historical data directories. An unexpected network response
still reaches the live caller and leaves the previous offline entry intact.
Each runtime cache update is attached to the fetch event lifetime. Network
response delivery and cache errors remain independent of the write.

### Market signal lifetime

Staging and live lookup own private snapshot reads. The featured page renderer
emits an empty, hidden marker for browser exact-plate lookup.

Live market signals bypass the Service Worker cache. Browser consumers use
`market-freshness.mjs` to enforce the Worker-provided `fresh_until` before
showing current availability or actions. The homepage keeps positive entries
only through that deadline and retries unavailable entries after 30 seconds.
The market transport shares its batch bound with the Worker and uses the
browser request deadline. Selection changes stop the previous transport
and clear its actions before the next result set commits.
The Worker sets the aggregate deadline from the earliest active offer and presents the primary listing's own observation time. Checkout uses its server-side eligibility and payment checks.

### Homepage sort heading ownership

`index.present.js` renders result headings and updates their sort buttons
without replacing the controls. `index.state.js` handles sort selection and
reset through one change event. That event also updates the compact filter
summary. Hosted dataset refreshes retain button focus. Downloaded HTML
keeps its plain headings and the sort select.

`index.config.js` declares the four modes, default mode, control labels and
heading actions. The state flow validates bookmarks against those options.
The bootstrap applies the chosen mode while building the select, and the
browser summary waits for configuration before starting.

### Search pagination ownership

`index.data.js` owns the requested page, last displayed page and whether
navigation is available. While a request is obsolete or pending it retires
navigation and retains the displayed count. `index.present.js` renders the
buttons and summary from that snapshot, and can translate it while results
are pending. Hosted controls show arrows with accessible names. Downloaded
copies keep text buttons. A smaller positive result set can trigger one
corrected page request, and empty results settle on page one. Issue views
read the selected page and can reset it for a newly selected issue.

### Immediate filter refresh

`index.state.js` owns the plate entry timer and serializes the URL before
dispatching an immediate filter refresh. Changing language during an edit
consumes the pending query on page one. A locale change for settled records
requests the same page. The issue view uses the state flow's URL methods
when opening and sharing a record set.

### Homepage preferences

`index.preferences.js` owns the existing local storage keys for recent
queries and dataset introductions. It retains usable values in memory when
storage operations fail. Ordinary sequential history mutations read the
latest persisted list, and storage events synchronize the visible history.
The data flow uses the selected dataset directly for its requests.

### Homepage request and event ownership

The homepage data flow owns event feed validation and the deadline for API
and bundled-file requests through response-body consumption. At a deadline,
it aborts the transport and settles the application request. An unsuccessful
event response leaves the agenda empty. The home view renders the feed
after the bootstrap confirms the aggregate dataset is still selected.
The same deadline settles on selection cancellation. Hosted lookups allow
the Service Worker to return a cached response before classifying a
failed network request. Only validated result envelopes update pagination.

### Issue result metrics

The issue panel keeps the published whole-issue count and reads matching
records and page bounds from the last committed search result. Its scope
includes the selected dataset, issue and normalized query. Invalidating
the request clears those result metrics, so pending and failed lookups
cannot borrow the manifest count or a prior page.

### Issue proceeds ownership

`index.issue.js` owns the issue view and proceeds calculation. The caption
and issue metrics share one amount. Published proceeds retain priority.
When rows need loading, the view rejects a completed calculation if the
dataset or issue changed. Malformed numeric values leave proceeds unavailable.

### Result-row plate identity

The row presenter owns the result table markup. The shared plate resolver
preserves the record's display lines and derives its route key for the table,
market lookup and poster. A blank single line falls back to the available
double-line mark. Issue and share actions resolve their target through the
same rendered row index.

### Source link labels

The homepage source resolver owns the localized row URL and the normalized
issue URL. It derives the file type from the selected path before any query
or fragment. The table and issue caption use that type for their own labels.

### Homepage bootstrap dependencies

The browser asset compiler validates the homepage's declared classic providers
before compiling its offline inventory. Deferred providers must finish before
their consumers. The same check covers the checked-in file entry and the staged
homepage.

### Offline module closure

The module scanner follows native static imports. Every member of the
offline graph resolves to a JavaScript file under the same-origin assets
tree. The compiler reports the importing module when an edge cannot be
staged. Authored same-origin runtime assets are checked separately,
including lazy module entrypoints listed in the service worker.

### TVRM header dates

`tvrm_pdf_content.py` owns the shared date grammar and the three-page
header scan. The incremental builder tolerates a document-open
failure and can keep its existing source-date fallback. Archive recovery
reports the document-open error. Page-read errors remain visible to both.

### E-Auction PDF extraction

The shared PDF reader owns the online result row grammar, deduplication and
date-range formatting. Legacy recovery uses a fully specified Chinese range
as its fallback when a file has no date, and publishes paid rows. The
incremental parser accepts abbreviated Chinese and English ranges and retains
unsold and raw amount evidence. Verified platform recovery delegates to its
existing date and proceeds reconciler.

### PDF parse identity

`PdfParseCache` owns the PDF bytes, their hash and the cache lookup. A miss
parses a private snapshot using the original filename. On verified builds,
the cache checks that the source still matches and delivers the same hash
with both a warm result and a new result. The builder passes that outcome
to the receipt writer. The PVRM output step supplies its original audit
path. Catalog validation checks observed parser receipts against current
source bytes, including receipts for unchanged sources.

### Physical TVRM table extraction

The shared table reader owns PDF table traversal, mark cells, amount tokens
and source page numbers. Incremental builds allow a blank prefix or number
and switch to word-based results only when they reconcile. Archive recovery
uses the table after the positional and text parsers return no results.
It requires both mark cells and retains rows already extracted if a later
page fails. The Python import check keeps both entry points on the shared
reader.

### Physical archive parser boundary

`tvrm_pdf_content.py` opens and closes PDFium documents for header dates,
physical recovery and proceeds. Physical recovery uses the
traditional header both to qualify the source and as the first page of a
text fallback. Its positional, text and table precedence is explicit.
Mixed Lunar New Year sources keep their separate routing in the recovery
entry point.

Among the 917 archived physical PDFs, 603 yielded positional rows, 115
yielded legacy text rows and 38 used the mixed Lunar New Year parser.
The classifier rejected 12 personalized handouts and seven without
extractable first-page text. Three files had no usable auction date. The
table fallback ran for 139 files and yielded zero rows in this corpus.
Keep its supported table-only layout and partial-read behavior until
the historical import coverage is decided.

When an official update selects archive recovery, recovery becomes the
final TVRM parse producer. It uses the shared snapshot cache and replaces
only the superseded TVRM receipts. Catalog validation checks archive file
hashes and rejects mixed producers. The update reapplies the existing
exact-date workbook merge before aggregate and public output generation.
For date-less physical files, verified recovery can use a unique date from
the preceding TVRM metadata for the same URL. Native PDF and filename
dates still take precedence. Standalone archive parsing retains its
original date selection.

### Verified outcomes and issue summary counts

The physical archive parser indexes priced rows. Verified handout enrichment
restores explicitly unsold rows for already-indexed issues after the workbook
merge. Each restored row keeps the official result URL, page and null amount.
The final issue rows determine the manifest and the single auction summary, when
one exists. If several source summaries share a date, each retains its own
document count. The integrity check compares a single summary to its shard using
the date in child datasets and the auction key in the aggregate dataset.

### January 2026 recovery classification

A per-dataset replay moved 220 records dated 2026-01-08 from physical TVRM to
E-Auction. The current physical rows come from the exact-date workbook.
The recovered rows came from a cached PDF with no source inventory entry.
Its filename uses 2025. The document header explicitly gives 8–12 January
2026 and identifies the round as E-Auction. All 220 plate and amount pairs
match the workbook rows exactly. The PDF reconciles to HK$1,550,000 with
215 sales and five special-fee allocations. [Transport Department result handout](https://www.td.gov.hk/filemanager/tc/content_4804/E-Auction%20Result%20Handout%208-12%20January%202025.Chin.pdf)

The original TD URL returned HTTP 404 on November 28, 2026. Both source
inventories bind it to the retained handout. Both parsers check the header and
proceeds and preserve the fee markers. Rows expose the original publication
in `source_url` and the retained PDF in `pdf_url`. Issue summaries also
expose the archive as `archived_pdf_url`.

The static API and downloadable release promise JSON files. A server redirect
cannot resolve a file opened from an extracted release. The two former physical
paths therefore contain byte-identical JSON aliases of the canonical E-Auction
child and aggregate shards. Only canonical issues enter manifests, indexes and
totals. Dynamic issue and scoped search requests accept either key and return
the canonical identity. Homepage bookmarks normalize both old keys. The dated
offline snapshot keeps its original date and 1,000-row sample per dataset.
Its January manifest moves with the round and the E-Auction preset uses the
existing amount/date/mark order. The unrelated historical Lunar New Year keys remain
outside this correction.

### TVRM source inventories

`tvrm_source_inventory.py` owns the column parsing and local filename order
for a source URL. Existing files precede absent files, and dated names
precede placeholder dates within each group. Refresh requires an existing
file. An incremental build can retain the name of a missing file for its
normal input handling. The audit and recovery readers retain their
historical handling of additional TSV columns.

When staging a verified platform round, the public archive uses the same
filename preference as refresh. Several local names may reference one
official URL. Conflicting official URLs for a public round ID stop staging.

### Generated output orchestration

`scripts/build_site_outputs.sh` is the execution order after source intake.
Local mode also renders checked-in decision pages. Official refresh
rebuilds auction derivatives. Event-only repair rebuilds the event feed,
public pages, API catalog and audit from the existing auction data. Source
observation, parser receipts, full recovery and deploy authorization remain
with their existing entry points.

`build_popular_plate_pages.py` owns the featured page, directory, index
and About render sequence. It compares plate content with the authored
previous page for the structured modification date. The same output tree
receives the manifest and sitemap. Cloudflare staging invokes that writer
for its private generation. Static authoring removes stale ordinary pages
from its persistent tree after rendering. Search index and hot-cache
builders use the checked-in manifest to choose cache candidates.

`build_auction_result_pages.py` reads the verified registry once per output
tree. It renders the bilingual archive and feeds, then returns the archive
URLs and dates consumed by the sitemap. This preserves a single selection
when the registry changes during the build.

`build_decision_pages.py` owns the six decision page paths for both entry
points. Cloudflare staging runs the renderer and copies the remaining
allowlisted root files separately.

### Syntax check ownership

`scripts/check_site.sh` discovers top-level Python and shell scripts.
Its full mode also checks authored browser, Worker, service and tool
JavaScript files. Fast release readiness uses the same Python and shell
discovery before packaging and keeps its generated-duplicate check.

## Improvement queue

| Queue item | Disposition for this release | Acceptance for a later change |
| --- | --- | --- |
| January 2026 issue | Publish the retained PDF and static JSON aliases for the old keys. | Verify the old and new child and aggregate paths, 220 marks, fee markers, proceeds and a single canonical manifest entry. |
| Historical physical imports | Retain both text and table fallbacks. | Replay the 115 text-dependent archives and the supported table-only and partial-read fixtures against any replacement. |
| Staging and check entry points | Keep generation pinning across build, browser and Wrangler commands. | Compare a fresh public tree and run the pinned Worker after interrupted and overlapping builds. |
| Featured search seeds | Retain the existing order and URLs. | The prior two-build replay added three cache paths and removed two. Compare both path sets and query coverage before changing the order. |
| Stored-row keys | Retain legacy full-width I/O behavior. | Establish the supported snapshot window and compare current rows and the historical fixture. |
| Search coverage and ranking | Preserve complete, local curated and bundled-file modes. | Compare ordered rows, totals and pagination on each supported path, including out-of-cache queries. |
| D1/R2 receipts | Keep the deployed layout for this release. Prefer immutable R2 receipts with a lease-guarded D1 pointer for a separate migration. | See the rollback and expiry gates below. |
| Browser state | Keep save confirmation as the persistence boundary. A held Web Lock plus immediate navigation can discard an unconfirmed save. | Before offering immediate-navigation durability, test two tabs, navigation or close while blocked, restart, removal ordering and a storage write failure. Confirmed saves must survive reload. |
| Logs and configuration | Keep the current required-secret names, provider diagnostics and bounded responses. | Exercise configured, missing and timed-out provider cases when changing an adapter. |
| Test/build enforcement | Keep current discovery and lazy entry points. | Check generated classic scripts and module closure, then load every affected entry point offline. |
| Public exports | Retain flat and chunked export contracts and all 33 published prefix shards (6,118,399 bytes). | Establish external and offline reader coverage and a retention window before removing a path. |
| Service, storage and payment | Keep existing bindings, outbox, checkout, price and consent contracts. | Rehearse reader compatibility, replay, restoration and explicit owner approval for a migration. |

### Publication receipt rollout decision

The current candidate reproduced the visibility split in a disposable
two-store fixture when an ordinary lease expired between writes. D1 retained
run 122 while the mutable R2 receipt showed 123. Production D1 and R2 both
reported run 46089994983 before this release, with zero pending corrections
and no active lease. This snapshot cannot exclude a later race.

In the proposed layout a repeated stage returned the same immutable key.
Expiry before D1 commit preserved the previous receipt and both corrections.
Competing writers produced one winner. Following a lost success response,
readback identified the committed pointer and remaining correction. A local
first-commit rollback checked the expected pointer and idle lease, restored
the previous pointer and the exact cleared correction, retained the other
correction, and made a repeated rollback a no-op.

The rehearsal used synthetic journals. A live migration needs durable capture
of the exact cleared correction rows in the same D1 transaction, protection
for newer observations during restoration, compatibility with the legacy
reader during rollback, and a deployment/reversion drill. Keep the old layout
until those gates and owner approval are satisfied. If D1 and R2 diverge
during release verification, hold acknowledgement retries and reconcile the
specific run and outstanding corrections before proceeding.
