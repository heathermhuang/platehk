      const I18N = {
        zh: {
          pageTitle: "資料審核 | Plate.hk",
          title: "資料審核",
          sub: "PDF 下載與清洗狀態總覽",
          back: "返回",
          datasetLabel: "資料集",
          statusLabel: "狀態",
          queryLabel: "期數／檔案",
          queryPlaceholder: "搜尋期數、PDF 名稱或本地檔案",
          problemsOnlyLabel: "只看問題",
          thDataset: "分類",
          thIssue: "期數",
          thPdf: "PDF",
          thOk: "狀態",
          thRows: "車牌數",
          thTotal: "總額",
          thErr: "錯誤",
          ok: "OK",
          missing: "缺少/損壞",
          statusAll: "全部狀態",
          statusOkOnly: "只看正常",
          statusProblemOnly: "只看問題",
          statusMissingTotal: "總額缺失",
          statusLny: "只看農曆新年",
          generatedAt: (d) => `最後更新：${d}`,
          dsAll: "全部",
          dsPvrm: "自訂車牌 PVRM",
          dsTvPhysical: "傳統車牌 TVRM (實體)",
          dsTvEA: "傳統車牌 TVRM (拍牌易)",
          dsTvLegacy: "傳統車牌 TVRM (1973-2006 年)",
          statPdfTotal: "PDF 總數",
          statPdfOk: "PDF 可用",
          statIssues: "期數",
          statRows: "來源資料列（未去重）",
          statProblemFiles: "問題項目",
          qaNullAmount: "未解析金額",
          qaPlateViolations: "格式違規",
          qaIssueErrors: "期數錯誤",
          qaLegacyOverlap: "Legacy 重疊",
          summaryFmt: (shown, total, problems) => `目前顯示 ${shown} / ${total} 個項目，其中 ${problems} 個帶有 QA 問題。`,
          totalNaHandout: "不適用（當期僅拍賣清單）",
          totalMissing: "未能從資料計算",
          loadError: "未能載入審核資料。請重新整理，或稍後再試。",
        },
        en: {
          pageTitle: "Data Audit | Plate.hk",
          title: "Data Audit",
          sub: "Overview of PDF downloads and parsing status",
          back: "Back",
          datasetLabel: "Dataset",
          statusLabel: "Status",
          queryLabel: "Issue / File",
          queryPlaceholder: "Search issue, PDF title, or local file",
          problemsOnlyLabel: "Problems only",
          thDataset: "Category",
          thIssue: "Issue",
          thPdf: "PDF",
          thOk: "Status",
          thRows: "Plates",
          thTotal: "Total Proceeds",
          thErr: "Error",
          ok: "OK",
          missing: "Missing/Corrupt",
          statusAll: "All statuses",
          statusOkOnly: "Healthy only",
          statusProblemOnly: "Problems only",
          statusMissingTotal: "Missing totals",
          statusLny: "LNY only",
          generatedAt: (d) => `Last updated: ${d}`,
          dsAll: "All",
          dsPvrm: "Personalized PVRM",
          dsTvPhysical: "Traditional TVRM (Physical)",
          dsTvEA: "Traditional TVRM (E-Auction)",
          dsTvLegacy: "Traditional TVRM (1973-2006 Historical Ranges)",
          statPdfTotal: "Total PDFs",
          statPdfOk: "Valid PDFs",
          statIssues: "Issues",
          statRows: "Raw source rows",
          statProblemFiles: "Problem rows",
          qaNullAmount: "Unparsed amounts",
          qaPlateViolations: "Format violations",
          qaIssueErrors: "Issue errors",
          qaLegacyOverlap: "Legacy overlaps",
          summaryFmt: (shown, total, problems) => `Showing ${shown} / ${total} items. ${problems} currently have QA problems.`,
          totalNaHandout: "N/A (handout-only issue)",
          totalMissing: "Unavailable",
          loadError: "The audit data could not be loaded. Refresh the page or try again later.",
        },
      };

      let lang = "zh";
      let REPORT = null;
      let auditPage = 1;
      function t(k) {
        return I18N[lang][k];
      }
      function dsLabel(key) {
        if (key === "pvrm") return t("dsPvrm");
        if (key === "tvrm_physical") return t("dsTvPhysical");
        if (key === "tvrm_eauction") return t("dsTvEA");
        if (key === "tvrm_legacy") return t("dsTvLegacy");
        return key;
      }
      function money(v, row) {
        if (v == null) {
          if (Number(row?.issue_rows || 0) === 0) return t("totalNaHandout");
          return t("totalMissing");
        }
        return "HK$" + Number(v).toLocaleString("en-US");
      }
      function esc(s) {
        return String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
      }

      function applyLang() {
        document.documentElement.lang = lang === "zh" ? "zh-HK" : "en";
        document.title = t("pageTitle");
        document.getElementById("title").textContent = t("title");
        document.getElementById("sub").textContent = t("sub");
        document.getElementById("backLink").textContent = t("back");
        document.getElementById("datasetLabel").textContent = t("datasetLabel");
        document.getElementById("thDataset").textContent = t("thDataset");
        document.getElementById("thIssue").textContent = t("thIssue");
        document.getElementById("thPdf").textContent = t("thPdf");
        document.getElementById("thOk").textContent = t("thOk");
        document.getElementById("thRows").textContent = t("thRows");
        document.getElementById("thTotal").textContent = t("thTotal");
        document.getElementById("thErr").textContent = t("thErr");
      }

      function setLang(next) {
        lang = next === "en" ? "en" : "zh";
        const u = new URL(location.href);
        u.searchParams.set("lang", lang);
        history.replaceState(null, "", u.toString());
        applyLang();
      }

      function buildDatasetOptions() {
        const sel = document.getElementById("datasetSel");
        const keep = sel.value || "";
        sel.innerHTML = "";
        const optAll = document.createElement("option");
        optAll.value = "";
        optAll.textContent = t("dsAll");
        sel.appendChild(optAll);
        for (const k of window.PlateAuctionDatasets.CHILD_DATASETS) {
          const o = document.createElement("option");
          o.value = k;
          o.textContent = dsLabel(k);
          sel.appendChild(o);
        }
        sel.value = keep;
      }

      function buildStatusOptions() {
        const sel = document.getElementById("statusSel");
        const keep = sel.value || "";
        const opts = [
          ["", t("statusAll")],
          ["ok", t("statusOkOnly")],
          ["problem", t("statusProblemOnly")],
          ["missing_total", t("statusMissingTotal")],
          ["lny", t("statusLny")],
        ];
        sel.innerHTML = opts.map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join("");
        sel.value = keep;
      }

      function rowHasProblem(row) {
        return !row.pdf_ok || !!row.error || (row.total_proceeds_hkd == null && Number(row.issue_rows || 0) > 0) || Number(row.amount_missing || 0) > 0;
      }

      function filterRows(report) {
        const dataset = document.getElementById("datasetSel").value || "";
        const status = document.getElementById("statusSel").value || "";
        const q = String(document.getElementById("issueQuery").value || "").trim().toLowerCase();
        const problemsOnly = document.getElementById("problemsOnly").checked;
        return (report.files || []).filter((row) => {
          if (dataset && row.dataset !== dataset) return false;
          if (problemsOnly && !rowHasProblem(row)) return false;
          if (status === "ok" && rowHasProblem(row)) return false;
          if (status === "problem" && !rowHasProblem(row)) return false;
          if (status === "missing_total" && !(row.total_proceeds_hkd == null && Number(row.issue_rows || 0) > 0)) return false;
          if (status === "lny" && !row.is_lny) return false;
          if (q) {
            const hay = [row.issue_label, row.issue_date, row.pdf_title, row.local_name, row.local_path].join(" ").toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
      }

      function renderValidation(report, selectedDataset, rows, scopeTotal) {
        const keys = selectedDataset ? [selectedDataset] : Object.keys(report.validation || {});
        let nullAmounts = 0;
        let plateViolations = 0;
        let issueErrors = 0;
        let legacyOverlap = 0;
        for (const key of keys) {
          const item = (report.validation || {})[key] || {};
          nullAmounts += Number(item.null_amount_rows || 0);
          plateViolations += Number(item.plate_format_violations || 0) + Number(item.pvrm_len_violations || 0) + Number(item.double_line_mismatch || 0);
          issueErrors += Number(item.issues_with_errors || 0);
          legacyOverlap += Number(item.overlap_rows_hidden_in_all || 0);
        }
        document.getElementById("validationStats").innerHTML = [
          { k: t("qaNullAmount"), v: nullAmounts },
          { k: t("qaPlateViolations"), v: plateViolations },
          { k: t("qaIssueErrors"), v: issueErrors },
          { k: t("qaLegacyOverlap"), v: legacyOverlap },
        ]
          .map((x) => `<div class="stat"><div class="k">${esc(x.k)}</div><div class="v">${esc(String(x.v))}</div></div>`)
          .join("");
        const problems = rows.filter(rowHasProblem).length;
        document.getElementById("auditSummary").textContent = t("summaryFmt")(rows.length, scopeTotal, problems);
      }

      function render(report) {
        const selected = document.getElementById("datasetSel").value || "";
        const scopeRows = (report.files || []).filter((row) => !selected || row.dataset === selected);
        const rows = filterRows(report);
        auditPage=Math.min(auditPage,Math.max(1,Math.ceil(rows.length/40)));

        const sumKeys = selected ? [selected] : Object.keys(report.summary || {});
        let pdfTotal = 0, pdfOk = 0, issues = 0, plates = 0;
        for (const k of sumKeys) {
          const s = (report.summary || {})[k];
          if (!s) continue;
          pdfTotal += Number(s.pdf_total || 0);
          pdfOk += Number(s.pdf_ok || 0);
          issues += Number(s.issues_total || 0);
          plates += Number(s.rows_total || 0);
        }
        const problems = rows.filter(rowHasProblem).length;

        let coverage=document.querySelector('#outcomeCoverage');
        if(!coverage){coverage=document.createElement('section');coverage.id='outcomeCoverage';document.querySelector('#stats').before(coverage);}
        const choose=(zh,en)=>lang==='en'?en:zh;
        coverage.innerHTML=`<h2>${choose('結果核實及收錄範圍','Outcome verification and coverage')}</h2>
          <p>${choose('檔案可用及格式檢查不代表每筆結果已核實。以下是建置快照，不是即時來源檢查狀態；結果未核實的金額不納入相似成交。','File availability and format checks do not verify every outcome. This is a build snapshot, not a live source-check status; unverified outcomes are excluded from comparable sales.')}</p>
          <div class="outcome-coverage-table" tabindex="0" role="region" aria-label="${choose('結果核實及收錄範圍表','Outcome coverage table')}" style="max-width:100%;overflow-x:auto"><table><thead><tr>${[choose('資料集','Dataset'),choose('最新收錄場次／區段','Latest indexed round / range'),choose('未核實結果','Unverified outcomes'),choose('完整核對場次','Complete verified rounds'),choose('最新完整核對場次','Latest complete verified round')].map(label=>`<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${Object.entries(report.outcome_coverage||{}).filter(([key])=>!selected||key===selected).map(([key,value])=>`<tr><th scope="row">${esc(dsLabel(key))}</th><td>${esc(key==='tvrm_legacy'?'1973–2006':value.latest_indexed_round||'—')}</td><td>${Number(value.outcomes?.unknown||0).toLocaleString()}</td><td>${Number(value.verified_complete_rounds||0)}</td><td>${esc(value.latest_complete_round||'—')}</td></tr>`).join('')}</tbody></table></div>
          <p><a href="/auction-results/${lang==='en'?'en/':''}index.html">${choose('查看完整核對手冊及各場結果','View complete verified handouts and outcomes')}</a></p>`;

        let health=document.querySelector('#auditHealth');
        if(!health){health=document.createElement('p');health.id='auditHealth';health.className='ux-audit-health';document.querySelector('#stats').before(health);}
        const allProblems=scopeRows.filter(rowHasProblem).length;
        health.textContent=lang==='en'?`${pdfOk}/${pdfTotal} source files available · ${allProblems} reported QA issues · ${report.generated_at||'Date unavailable'}`:`${pdfOk}/${pdfTotal} 個來源檔案可用 · ${allProblems} 個已報告 QA 問題 · ${report.generated_at||'日期未提供'}`;
        if(!document.querySelector('#auditDetails')){const details=document.createElement('details');details.id='auditDetails';const summary=document.createElement('summary');summary.textContent=lang==='en'?'Detailed audit counts':'詳細審核數字';details.append(summary);document.querySelector('#stats').before(details);details.append(document.querySelector('#stats'),document.querySelector('#validationStats'));}
        const stats = document.getElementById("stats");
        stats.innerHTML = [
          { k: t("statPdfTotal"), v: pdfTotal },
          { k: t("statPdfOk"), v: pdfOk },
          { k: t("statIssues"), v: issues },
          { k: t("statRows"), v: plates },
          { k: t("statProblemFiles"), v: problems },
        ]
          .map((x) => `<div class="stat"><div class="k">${esc(x.k)}</div><div class="v">${esc(String(x.v))}</div></div>`)
          .join("");

        document.getElementById("generatedAt").textContent = t("generatedAt")(report.generated_at || "");
        renderValidation(report, selected, rows, scopeRows.length);

        const tbody = document.getElementById("tbody");
        tbody.innerHTML = rows
          .sort((a, b) => {
            const ap = rowHasProblem(a) ? 0 : 1;
            const bp = rowHasProblem(b) ? 0 : 1;
            if (ap !== bp) return ap - bp;
            return a.issue_date < b.issue_date ? 1 : a.issue_date > b.issue_date ? -1 : 0;
          })
          .slice((auditPage-1)*40,auditPage*40)
          .map((r) => {
            const ok = r.pdf_ok ? `<span class="ok">${esc(t("ok"))}</span>` : `<span class="bad">${esc(t("missing"))}</span>`;
            const issue = esc(r.issue_label || r.issue_date || "");
            const pdfHref = window.PlateAuctionSource.trustedAuctionSource(r.pdf_url);
            const pdf = pdfHref
              ? `<a href="${esc(pdfHref)}" target="_blank" rel="noopener">${esc(r.local_name || "PDF")}</a>
                 <div class="muted pdf-meta">${esc(r.pdf_title || "")}</div>
                 <details><summary>${lang==="en"?"File details":"檔案詳情"}</summary><div class="muted pdf-meta"><code>${esc(r.local_path || "")}</code></div><span>${esc(String(r.size || 0))} bytes</span></details>`
              : `<div class="muted"><code>${esc(r.local_path || "")}</code></div>`;
            const total = money(r.total_proceeds_hkd, r);
            const err = [r.error, Number(r.amount_missing || 0) > 0 ? `amount_missing=${r.amount_missing}` : "", rowHasProblem(r) && r.total_proceeds_hkd == null && Number(r.issue_rows || 0) > 0 ? "total_missing" : ""]
              .filter(Boolean)
              .map(esc)
              .join(" | ");
            const lny = r.is_lny ? "🧧" : "";
            return `<tr class="${rowHasProblem(r) ? "row-problem" : ""}">
              <td>${esc(dsLabel(r.dataset))}</td>
              <td>${lny} ${issue}</td>
              <td class="pdf-cell">${pdf}</td>
              <td>${ok}</td>
              <td class="nowrap">${esc(String(r.issue_rows || 0))}</td>
              <td>${esc(total)}</td>
              <td class="muted">${err}</td>
            </tr>`;
          })
          .join("");
        let pager=document.querySelector('#auditPager');if(!pager){pager=document.createElement('div');pager.id='auditPager';pager.className='ux-pager';document.querySelector('.table-wrap').after(pager);}pager.replaceChildren();
        const pages=Math.max(1,Math.ceil(rows.length/40));auditPage=Math.min(auditPage,pages);
        for(const [next,label] of [[auditPage-1,lang==='en'?'Previous':'上一頁'],[auditPage+1,lang==='en'?'Next':'下一頁']]){const button=document.createElement('button');button.type='button';button.textContent=label;button.disabled=next<1||next>pages;button.onclick=()=>{auditPage=next;render(report);};pager.append(button);}
        const count=document.createElement('span');count.textContent=lang==='en'?`Page ${auditPage}/${pages} · ${rows.length} matching issues`:`第 ${auditPage}/${pages} 頁 · ${rows.length} 個期數`;pager.append(count);
        document.querySelector(".table-wrap")?.setAttribute("aria-busy", "false");
      }

      async function main() {
        const params = new URLSearchParams(location.search);
        setLang(params.get("lang") === "en" ? "en" : "zh");
        buildDatasetOptions();
        buildStatusOptions();
        document.getElementById("issueQuery").placeholder = t("queryPlaceholder");
        document.getElementById("statusLabel").textContent = t("statusLabel");
        document.getElementById("queryLabel").textContent = t("queryLabel");
        document.getElementById("problemsOnlyLabel").textContent = t("problemsOnlyLabel");

        const sel = document.getElementById("datasetSel");
        const statusSel = document.getElementById("statusSel");
        const issueQuery = document.getElementById("issueQuery");
        const problemsOnly = document.getElementById("problemsOnly");
        const rerender = () => {
          auditPage=1; if (REPORT) render(REPORT);
        };
        sel.addEventListener("change", rerender);
        statusSel.addEventListener("change", rerender);
        issueQuery.addEventListener("input", rerender);
        problemsOnly.addEventListener("change", rerender);

        document.querySelector(".table-wrap")?.setAttribute("aria-busy", "true");
        const resp = await fetch("./data/audit.json", { cache: "no-store" });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        REPORT = await resp.json();
        render(REPORT);
      }
      main().catch(() => {
        document.querySelector(".table-wrap")?.setAttribute("aria-busy", "false");
        document.getElementById("tbody").innerHTML = `<tr><td colspan="7" class="bad">${esc(t("loadError"))}</td></tr>`;
        document.getElementById("auditSummary").textContent = t("loadError");
        const retry=document.createElement('button');retry.type='button';retry.textContent=lang==='en'?'Retry':'重試';retry.onclick=()=>location.reload();document.getElementById('auditSummary').after(retry);
      });
