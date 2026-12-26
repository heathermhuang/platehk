# 更新流程（維護者）

本專案是純靜態站，核心資料都在 `data/`。

## 目標
- 抓到最新 PDF
- 抓到最新官方開放/即將舉行活動，輸出 `data/events.json`
- 重新清洗並輸出 `results.slim.json`、`results.chunks.json`、排序分片、`issues/*.json`、`issues.manifest.json`
- 產出 `data/audit.json` 供 `audit.html` 檢查
- 確保 `python3 scripts/verify_data_integrity.py` 通過

## 本地審核（離線）
在不依賴網絡的情況下，從已下載的 PDF 重新清洗所有資料並生成審核報表：

```bash
./scripts/run_offline_review.sh
```

輸出：
- `data/audit.json`
- `audit.html`

## 線上更新（需要網絡）
1. PVRM（自訂車牌）
- 直接跑（會抓運輸署 index，下載新 PDF）：
```bash
python3 scripts/build_dataset.py
```
- 首頁拍賣日程（會抓運輸署中英文「拍賣取得車牌」總覽頁；PVRM 申請窗口按 1/5/9 月固定規律計算）：
```bash
python3 scripts/build_events.py
```

2. TVRM（傳統車牌：實體 / 拍牌易）
- 更新 `data/tvrm_physical/urls.all.txt`、`data/tvrm_eauction/urls.all.txt`（來源：探索腳本）
- 用 `data/*/sources.tsv` 下載缺少的 PDF 進 `data/*/pdfs/`
- 重新解析 PDF 生成資料集：
```bash
python3 scripts/parse_tvrm_pdfs.py
```

3. 審核與驗證
```bash
python3 scripts/verify_data_integrity.py
python3 scripts/build_audit_report.py
```

4. 部署後快取
若部署端使用 service worker（`sw.js`），資料更新後需要 bump cache version：
- `sw.js` 的 `CACHE_NAME`
- `index.html` 的 `./sw.js?v=...`

## Conditional cloud refresh

The isolated `platehk-refresh` Worker checks official result indexes and auction-calendar links hourly at minute 17 UTC. It hashes a bounded rotating set of recent and historical PDFs, including same-URL replacements, and rotates through the existing physical/e-auction filename-discovery patterns. Network or source-shape failures are recorded as failures, never as an unchanged check.

If TD returns HTTP 404 or 410 for a previously published PDF that is no longer linked from any current result index, the observer preserves its saved data and records the URL, published hash, HTTP status, and observation time in `observed.json` under `retired_sources`. Cron/check results expose `source_retired_count`. Retirement requires a published content hash and matching dataset consumer; missing current links, unpublished inputs, network/server errors, and invalid PDF responses still block publication. Retired URLs remain in the historical catalog and rotation so a restored or corrected PDF can be detected.

Deploy the observer with `npm run cf:refresh:deploy`. This rejects modified or stale observer inputs relative to the repository’s current `main`, embeds a fingerprint of the runtime sources/configuration/dependency manifests, and verifies that fingerprint through authenticated `/health` after deployment. Set `REFRESH_CONTROL_TOKEN` in the invoking environment. Public health reports only readiness. `Auto Update Data` checks the fingerprint before observing sources and restores current-main code if a direct or stale deployment overwrote it. Healthy checks skip dependency installation and deployment. Deployment timeouts are accepted only when the live health response proves the expected source revision is active. Use the guarded command rather than deploying the refresh Worker directly with Wrangler.

After activation, fingerprint verification makes at most six checks separated by five seconds to allow edge deployment settling. It still requires an exact live fingerprint match; persistent mismatches hold publication and report bounded health diagnostics without response bodies or credentials.

Cloudflare stores each observation without a GitHub credential. `Auto Update Data` collects the latest observation every six hours; unchanged checks skip dependency installation, parsing, commits, and deployment. Hourly observation and six-hour collection can add up to seven hours before publication, plus build time and GitHub scheduling delays. Corrections found by rotating historical checks are retained per URL in D1 until their exact hash is acknowledged; publishing a different PDF cannot clear them. Pending and failed source URLs receive bounded priority in subsequent checks. A D1 lease coalesces overlapping publication requests. The published checkpoint advances only after data verification, commit/deployment where required, and production checks. A failed or dry run releases its lease without acknowledging publication.

Three independent scopes share the publication lock:

- `official`: apply observer-verified PDF bytes, reuse the content/parser-version cache, rebuild derived auction data, extend the verified archive, and refresh calendar outputs.
- `events`: update calendar and affected published pages without re-parsing auction history.
- `market`: complete daily privacy-minimized 28car crawl and deployment, without rebuilding official auction datasets or creating daily generated-data commits.

`Refresh Market Signals` runs daily at 08:40 HKT. `Auto Update Data` collects at 02:47, 08:47, 14:47, and 20:47 HKT, asking the observer for a plan before installing dependencies. `Auto Heal Data` retains its daily inexpensive production-parity audit and failure-triggered repair path.

### Storage and credentials

`refresh-worker/wrangler.jsonc` declares the isolated D1 database and private R2 bucket. R2 holds the published source catalog, pending probes, and the last complete private market snapshot; it has no public bucket access. Every control/snapshot route requires a capability-specific credential. Never reuse credentials between roles.

Worker secrets:

- `CONTROL_TOKEN` / `REFRESH_CONTROL_TOKEN` permits detailed health, status, observation ingestion, market signals and eligibility reads. It cannot publish or upload seller data.
- `PUBLISH_TOKEN` / `REFRESH_PUBLISH_TOKEN` permits claim, probe, release, acknowledgement and status readback.
- `MARKET_WRITE_TOKEN` / `REFRESH_MARKET_WRITE_TOKEN` permits only snapshot uploads and an empty writer readiness check. No bearer credential reads seller numbers.
- Provision the two new Worker secrets and their matching Actions secrets before the first controller deploy. Use independent 32-byte random values via stdin. Verify each pair with a release workflow. Roll back clients and controller together if necessary. Never overwrite an existing role when adding another.
- Optional `GITHUB_DISPATCH_TOKEN`: only for an explicitly configured immediate-dispatch mode, using a fine-grained GitHub token restricted to `heathermhuang/platehk`, Actions write permission. Scheduled collection does not need it. Keep `DISPATCH_ENABLED=false` for the default credential-free collection mode.

Repository variable: `REFRESH_CONTROL_URL`. Existing `CLOUDFLARE_API_TOKEN` still owns production deployment. No LLM is used by normal checking, refreshing, or deterministic repair.

For a new observer only, bootstrap the observation credential through stdin. The following command does not provision publisher or writer access:

```bash
python scripts/configure_refresh_control.py
```

The installer stores control credentials only under gitignored `.private/`, sends Worker secrets through Wrangler stdin, and configures the matching GitHub secret/variable. It deliberately does not reuse the machine's broad GitHub CLI token.

### Bootstrap, verification, and cutover

1. Deploy the observer with `OBSERVER_ENABLED=false` and `DISPATCH_ENABLED=false`, apply its D1 migration, and configure the control channel.
2. Merge the verified workflows and run `Refresh Market Signals` once to seed private R2 storage.
3. Run `Auto Update Data` with `scope=official`, `force=true`, `mode=incremental`, and deployment enabled. This validates the source catalog and warms the cache.
4. Run a second forced official refresh to verify cache reuse, then run `scope=check` to verify the no-change path skips dependency installation, parsing, commits, and deployment.
5. Deploy the tracked `OBSERVER_ENABLED=true`, `DISPATCH_ENABLED=false` configuration, and verify an actual hourly scheduled observation and its D1 outcome. GitHub collects its pending work without exporting a GitHub credential to Cloudflare.

```bash
npx wrangler d1 migrations apply platehk-refresh --remote --config refresh-worker/wrangler.jsonc
npm run cf:refresh:deploy
node scripts/refresh_control.mjs status
```

For a code release with unchanged data, manually use `force=true`; a normal unchanged check does not deploy code. `deploy=false` performs validation without committing, deploying, or advancing the published checkpoint. `mode=full` bypasses cached parsing and retains the explicit historical repair path.

PDF cache identity includes source bytes, parser/context inputs, helper code, Python runtime, and installed PDF-library versions. Corrupt entries and failed parsing are not accepted. Validated entries are restored/saved by Actions; they contain only public official auction data.

`run_cached_builder.py` writes probe/run-bound receipts for the results actually consumed by the current build, including cache hits. Publication requires a qualified result from every consuming dataset for each changed URL; shared Lunar New Year handouts need both PVRM and physical receipts. Zero-row changed sources are held for source review, and a previously nonempty source cannot disappear through an empty cache result. Receipt instrumentation leaves the existing parsing-cache identity unchanged.

An incomplete source check gets one fresh bounded retry before dependencies are installed. Persistent failures produce `SOURCE_OBSERVATION_UNAVAILABLE`; unqualified extraction produces `SOURCE_PARSE_UNVERIFIED`. Auto Heal routes both to its existing human-attention path, without reparsing history or starting LLM repair.

### Receipt authority cutover and rollback

Migration `0003_receipt_authority.sql` is additive. Until the first successful
acknowledgement, the controller reads the legacy R2 receipt and D1 queue.
The first guarded publication anchors the old body and stages the new body
under `receipts/sha256/`. D1 selects the visible digest and correction queue.
The legacy R2 object stays at the cutover baseline. Use authenticated
`/v1/status` or the operator inspector for current publication evidence.
Only the active and preceding generations have recoverable correction queues.
Keep immutable objects, including orphaned stages, pending a retention decision.

**Cutover.** With owner approval, verify a quiet publication window, record the
serving observer version, and compare legacy D1 and R2 run IDs and publication
times. Apply the reviewed migration before merging or deploying the observer.
The normal release verifies schema readiness before replacing the serving
Worker. Use a normal verified publication to activate the pointer. Check that
the receipt digest resolves, the run and commit match the workflow, the lease
is released, and the next observation reports the expected pending count.

```sh
npx wrangler d1 migrations list DB --remote --config refresh-worker/wrangler.jsonc
npx wrangler d1 migrations apply DB --remote --config refresh-worker/wrangler.jsonc
node scripts/refresh_receipt_admin.mjs inspect
```

**Receipt rollback.** Coordinate public site/data rollback separately when
the public artifact also needs restoration. Inspect the current epoch and
digests, stop publication dispatches for the recovery window, and use the
reviewed identities below. The command verifies both R2 bodies before its D1
compare-and-swap and rereads D1 after an ambiguous response. Reinspect before
any retry. A later publication invalidates an earlier rollback instruction.
Newer source observations, including reversions, remain represented in the
restored queue. No public HTTP rollback endpoint is exposed.

```sh
node scripts/refresh_receipt_admin.mjs inspect
node scripts/refresh_receipt_admin.mjs rollback EPOCH CURRENT_DIGEST PREVIOUS_DIGEST
node scripts/refresh_receipt_admin.mjs inspect
```

**Return to the old Worker after first cutover.** Drain writers and run the
receipt rollback first. When the active digest agrees with the frozen legacy
body, handback switches reads to that body and suspends pointer-aware claims.
D1's legacy queue already includes intervening observations. Verify the run,
pending rows and idle lease, restore the recorded legacy Worker version, and
align the desired deployment revision before resuming workflows. A digest
mismatch holds handback. For later publications use the pointer-aware Worker
for receipt rollback. Returning to an older binary with a different legacy
body requires a separately coordinated offline export and cutover.

```sh
node scripts/refresh_receipt_admin.mjs handback EPOCH CURRENT_DIGEST
```

To re-enable pointer-aware claims after a deliberate handback, drain the old
writer and verify the legacy D1/R2 run IDs, times and pending queue again.
Clear `receipt_suspended` only for the inspected idle epoch with a null
receipt slot. Repeat the normal cutover and readback. For a rehearsal, prefix
the inspector's arguments with `--local PERSIST_DIRECTORY` to use isolated
Wrangler storage.

### Marketplace failure and expiry

Official-data releases restore the previous complete private R2 snapshot instead of crawling 28car. They may reuse an expired complete snapshot through `cf:deploy:official`, while the existing API freshness rules continue to hide expired offers. Future timestamps, partial coverage, non-allowlisted fields, and direct access to internal shards remain rejected. Daily market releases still require a fresh complete snapshot through `cf:deploy:ci`.

The source observer cannot acknowledge a PDF correction unless the actual parsed-input catalog contains its expected content hash. Missing observed result PDFs stop publication. Repeated checks update operational D1 timestamps, not the dataset's content timestamp.

## 自動修復（Auto Heal）

`.github/workflows/auto-heal.yml` 是 `Auto Update Data` 的保護層，不是另一個每日更新器。正常情況由 Cloudflare source observer 按來源變更觸發 `Auto Update Data`；`Auto Heal Data` 只在以下情況介入：

- `Auto Update Data` 失敗
- 每日 10:15 HKT 的 production freshness audit 發現 live JSON 與 `main` 生成輸出不一致
- 維護者手動 dispatch repair mode

手動演練 deterministic repair 時，使用 `dry_run=true`。Dry run 會執行 repair command、`scripts/check_site.sh`、staged-diff 檢查及 evidence artifact，但不會 commit、push 或部署。

修復決策由 `scripts/auto_heal_update.py` 讀取 `.github/autoheal/rules.json` 產生 `logs/autoheal/plan.json`：

```bash
python scripts/auto_heal_update.py classify \
  --log-file logs/autoheal/failed.log \
  --freshness-json logs/autoheal/freshness.json \
  --output logs/autoheal/plan.json
```

目前自動修復只允許 deterministic actions：

- `run_events_repair`：只有 `data/events.json` drift 時，跑 `scripts/build_events.py` 加上公開 API / audit 重建
- `run_incremental_update`：生成輸出或 `api/v1/index.json` drift 時，跑 `MODE=incremental bash scripts/cron_update.sh`
- `run_full_update`：TVRM issue count 縮水等歷史資料保護觸發時，跑 `MODE=full bash scripts/cron_update.sh`
- `retry_auto_update`：網絡、上游暫時錯誤或 runner 環境錯誤時，重試 deterministic updater

以下情況不會自動改 code 或部署：

- Cloudflare / GitHub secrets、權限、token 缺失：`alert_human`
- unittest / pytest / Node 測試失敗：`verification_failure`，以 `escalate_llm_repair` 產生 reviewed patch，不因測試輸出的模擬網絡錯誤而盲目重跑；明確的 `listen EPERM` 仍用既有 environment retry
- 一般 Python exception：`unclassified_python_failure`，不把所有 traceback 都當成 parser/source shape 證據
- shell syntax 或明確 parser/source shape 錯誤：`escalate_llm_repair`

當 classification 是 `alert_human` 或 `escalate_llm_repair`，workflow 會建立或更新 GitHub Issue，並上傳 `autoheal-evidence-<run_id>` artifact，內容包含 failed log、freshness JSON、repair plan 及 issue metadata。

### Cloud LLM repair

`.github/workflows/cloud-llm-repair.yml` 的自動路徑只會在 `Auto Heal Data` 失敗後讀取 evidence artifact；只有 plan 同時是 `status=escalate` 及 `action=escalate_llm_repair` 才會在 GitHub-hosted runner 啟動固定 commit 的 `openai/codex-action`。一般成功、production drift、可重試網絡錯誤及 credentials/permissions blocker 都不會啟動 LLM。手動 connection check 及下述隔離演練是明確選擇的例外。

Cloud LLM 權限分成三個 jobs：

1. `generate_patch` 只有 repository read permission，在 `drop-sudo` + workspace permission profile 下生成 patch artifact
2. `validate_patch` 不取得 OpenAI key，套用 patch 後執行 secret scan 及完整 `scripts/check_site.sh`
3. `open_draft_pr` 只在 validation 成功後取得 repository write permission，建立 `codex/autoheal-*` branch 和 draft PR；不會 auto-merge

Cloud LLM 使用 `gpt-5.6-sol`，並需要以下 GitHub Actions repository secrets：

- `OPENAI_API_KEY`：custom provider 的 API key；請使用獨立、受限及有 budget cap 的 key
- `OPENAI_RESPONSES_API_ENDPOINT`：完整 HTTPS Responses API endpoint，例如 provider 給你的 base URL 是 `https://llm.example.com/v1`，這裡應填 `https://llm.example.com/v1/responses`

Custom provider 必須真正支援 OpenAI-compatible Responses API 及 `gpt-5.6-sol` model slug；只有 `/chat/completions` 的 provider 不能用於這個 workflow。這兩個 secrets 只供 failure-triggered `Cloud LLM Repair` 使用，不會供每日 updater 使用，也不要重用 Cloudflare Worker 的 production key。

本機 credential template 是 `.private/platehk-ops.env`。`.private/` 已被 Git ignore；不要把內容貼入 chat。填寫後執行：

```bash
chmod 600 .private/platehk-ops.env
python3 scripts/configure_github_ops_secrets.py
```

installer 不會在 command line 或輸出顯示 secret value；它只會把已填的欄位透過 `gh secret set` 的 stdin 寫入 `heathermhuang/platehk`。可以分兩次執行：第一次設定 OpenAI endpoint/key 與 replacement Telegram token；完成 Telegram chat discovery 後填入 chat ID，再執行一次。

Workflow push 到 GitHub 後，可在 Actions 手動執行 `Cloud LLM Repair`。預設 `mode=connection` 只會啟動 `Test custom LLM connection`：使用 read-only permission profile 呼叫一次 `gpt-5.6-sol`，不會讀取 failure evidence、修改 repository、開 PR 或部署。日常自動路徑仍然只會在 Auto Heal 明確產生 `escalate_llm_repair` 後使用 LLM。

`mode=repair_drill` 會把刻意有錯的 `tests/fixtures/autoheal_drill/candidate.py` 送進相同 classifier、Codex generation、獨立 validation 及 draft PR jobs：

```bash
gh workflow run cloud-llm-repair.yml --ref main -f mode=repair_drill
```

演練先證明 fixture 失敗及 classification 是 `verification_failure`，再讓模型修復。Validation 只接受該 fixture 的單一文字修改，拒絕 production paths、額外檔案、rename 及 file-mode 變更；除了 fixture contract，仍須通過 secret scan 及完整 `scripts/check_site.sh`。Publisher 只建立以該 run ID 命名的隔離 base/head branches，驗證 PR 是 draft 且未 merged 後關閉，並保存 `autoheal-drill-receipt-<run_id>` artifact 14 天。不更動 `main`、不部署、不送 production incident Telegram 通知。故意有錯的 fixture 不供 production 使用，也不是一般 unittest discovery 的測試。

Cloud repair jobs 固定使用 Ubuntu 24.04、已驗證的 Codex action commit 及 CLI `0.167.0`。變更 runner、action、CLI、model 或 provider 設定後，執行這個演練；只有完整 repair-to-PR 流程成功才視為 repair lane 已驗證。演練需手動執行，不新增定期模型呼叫。

自動開 PR 需要 repository 的 **Allow GitHub Actions to create and approve pull requests** 設定。GitHub 把 create 和 approve 綁在同一個 switch；須由 owner 明確授權，預設 token permissions 仍保持 read-only，只有通過 validation 的 publisher job 要求 PR write。Workflow 不 approve 或 merge。若只重跑失敗的 publisher job，演練會重用同一 commit / PR，不重新呼叫模型，也不重複開 PR。

LLM 只應在 `escalate_llm_repair` 後作為 PR 修復助手使用：根據失敗 logs、fixture 和相關 parser code 建 draft PR，並附 regression test。不要讓 LLM 直接每日更新資料、直接 push parser patch 到 `main`、auto-merge，或繞過 `scripts/check_site.sh` / production freshness check。

### Telegram issue notifications

Auto-heal repair issue、cloud LLM draft PR 結果，以及之後的人手 issue/comment activity 可以送到 Telegram。設定以下 GitHub Actions repository secrets：

- `TELEGRAM_BOT_TOKEN`：由 BotFather 建立的 bot token
- `TELEGRAM_CHAT_ID`：接收通知的 private chat、group 或 channel ID
- `TELEGRAM_MESSAGE_THREAD_ID`：可選；forum group 的 topic ID

不要把 bot token 貼入 issue、chat、workflow input 或 logs。如果 token 曾經顯示在這些地方，先在 BotFather revoke/regenerate，然後把 replacement token 直接寫入 GitHub secret。

初次設定次序：

1. 先在 `.private/platehk-ops.env` 填入 replacement `TELEGRAM_BOT_TOKEN`，再執行 `python3 scripts/configure_github_ops_secrets.py`
2. 在目標 private chat 對 bot 送出 `/start`，或在目標 group 送出一個 bot 可見訊息
3. 手動執行 `Auto-heal Issue Telegram`，選擇 `discover`；在 workflow summary 複製正確 chat ID
4. 把該 ID 寫入本機 template 的 `TELEGRAM_CHAT_ID`；如有需要再加 `TELEGRAM_MESSAGE_THREAD_ID`，然後重新執行 installer
5. 再手動執行同一 workflow，選擇 `test` 驗證送達

`.github/workflows/auto-heal.yml` 直接送出首次 repair issue 通知，因為 `GITHUB_TOKEN` 建立的 issue 不會再觸發另一個 workflow；`.github/workflows/issue-telegram.yml` 負責之後由人手產生的 issue/comment activity；Cloud LLM workflow 會直接通知 draft PR 成功或失敗。Telegram 目前是 notification + GitHub deep-link，不接受 privileged repair/deploy commands。

## Cloudflare Worker 部署
本專案目前只維護 Cloudflare Worker + Static Assets runtime。資料更新後：

1. 重新生成網站與公開 API：

```bash
./scripts/build_site.sh
```

2. 建立 Cloudflare 靜態資產輸出：

```bash
npm run build:cloudflare:assets
```

3. 確認必要 Worker secret 已設定，然後部署：

```bash
npm run cf:secrets:check
npm run cf:deploy
```

GitHub Actions 的市場更新使用 `npm run cf:deploy:ci`，需要最新且完整的市場快照。
官方拍賣資料更新使用 `npm run cf:deploy:official`，可沿用上一份完整快照；網站仍會隱藏過期訊號。
兩個命令都會先核對必要的 Worker secret。詳見[市場資料失效處理](#marketplace-failure-and-expiry)。

4. 部署後驗證：
- `/api/search?dataset=all&q=88&page=1&page_size=5&sort=amount_desc`
- `/api/issues?dataset=all`
- `/api/vision_session`
- `/api/vision_plate` 的 POST-only / token / rate-limit 行為
- 首頁搜尋、期數深連結、相機頁與 `audit.html`


## E-Auction result coverage

The public E-Auction platform publishes its latest three result handouts at
`https://e-auction.td.gov.hk/en/auctions/history`. These downloads are separate
from the TD filemanager PDF indexes. `Auto Update Data` now collects all listed
rounds before planning, using the site's public download action and normal queue.
No login, browser profile, or model is required. The action reference is read from
the current official page bundle; an unknown page/action contract stops the job.

The collector retains exact PDF bytes and SHA-256 hashes. Downloads regenerate
encrypted PDF bytes, so `eauction_pdf.py` also fingerprints the exact extracted
text consumed by the parser. Text changes trigger corrections; a different PDF
wrapper alone does not trigger a rebuild. The parser checks the PDF's round date
and reconciles every parsed amount to official total proceeds before publication.

A fresh authenticated collection receipt is required by the observer when
`EAUCTION_ENABLED=true`. Missing, invalid, or older-than-eight-hour receipts hold
publication as `SOURCE_OBSERVATION_UNAVAILABLE`, which enters the existing
operator issue/Telegram alert path. A successful unchanged PDF check cannot mask
missing platform coverage. The six-hour schedule refreshes this receipt; hourly
PDF observations reuse it without repeated platform downloads.

Canonical references such as
`https://e-auction.td.gov.hk/en/auctions/history?result=78&date=2026-11-05`
identify the round on the official result page. The platform ignores those query
parameters in its UI; users select the corresponding date to download the PDF.
Records retain this official reference in `source_url`; `pdf_url` points to an
exact archived copy at `/auction-sources/eauction/<result-id>.pdf`. These copies
are published from the verified PDF inventory, retaining the original byte hash.
The result metadata retains the official reference used by the import catalog.
This identifies the indexed source, not a claim that every historical round has
been independently verified. The website displays the latest indexed auction
date separately from its index-build date.


The independent audit invokes `auto_heal_update.py classify` with
`--require-source-coverage`. A production-current result requires a verified
observer, enabled E-Auction collection, a current-version official-source
observation within 90 minutes with exactly zero source errors, a complete
E-Auction receipt within eight hours, and verified pending-publication state.
Missing, disabled, stale, malformed or failed evidence produces an operator hold;
matching generated JSON alone cannot clear it. The observer deployment health
check also requires `eauction_enabled=true`, restoring the checked-in collector
configuration when a matching code fingerprint has a disabled binding.

The audit also compares each currently listed E-Auction content fingerprint with
the acknowledged publication catalogue. A cancelled collector with an empty
pending queue therefore cannot hide an unpublished round. Collection requests a
fresh observation after posting platform evidence, avoiding reuse of an hourly
observation that raced with that post.

## Calendar and outcome coverage

The daily read-only coverage job in Auto Heal Data runs
`python3 scripts/check_auction_coverage.py` even when the source observer reports
no change. It compares active and future online windows in both TD schedules
with the checked-in feed. An unmatched language needs review. Invalid dates,
overlapping windows and loss of the entire online schedule stop replacement.

For each dataset the complete archive begins with its first reviewed handout.
An official refresh independently verifies each new issue against its complete
result handout before it generates the result pages and feeds. Dates, page numbers,
the original source hash, amounts, unsold marks, special-fee allocations and
official proceeds reconcile with both the combined and individual indexes. The
verified archive register and generated outputs publish together.

A missing, mixed or mismatched handout stops the official refresh and reports the
round for review through the existing publication diagnostics. To resolve an
exception, review the complete handout and record the original TD reference and
byte hash. Run `python3 scripts/verify_auction_result_sources.py --pdf-dir
<directory>` with handouts named by round ID before publication. The publication
check reads back both archive indexes, both feeds, the sitemap and the newest
verification batch for each dataset. The daily coverage job remains read-only.
