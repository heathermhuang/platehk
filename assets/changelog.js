import { releaseNotes } from "./changelog-releases.mjs";

      const I18N = {
        zh: {
          pageTitle: "更新日誌 | Plate.hk",
          title: "更新日誌",
          back: "← 返回首頁",
          updated: (date) => `最新更新：${date}`,
          releaseLinks: "GitHub 發佈記錄",
          sourceLabel: "相關變更",
          currentNote: "產品更新與每日資料同步分開顯示；下方狀態直接讀取最新審核輸出。",
          archiveLabel: (count) => `較早的更新（${count}）`,
          statusLoading: "正在讀取最新資料狀態…",
          statusError: "暫時未能讀取即時狀態；可前往資料審核頁核對。",
          statusLabels: ["資料快照", "來源列數", "可用 PDF"],
          items: [
            {date:"2026-09-29",title:"更容易找到完整拍賣結果",points:["首頁可直接選擇歷史成交價、最新拍賣結果及官方可用號碼服務，並顯示各類最新的已核對場次。","完整結果目錄擴充至九場、1,620 個號碼；保留未售出、特別費用分配及官方 PDF。","可用 RSS／Atom 閱讀器訂閱新增已核對結果，或到拍賣日程儲存日曆提醒。"]},
            {date:"2026-09-28",title:"更快到達車牌答案",points:["搜尋可選完全相同或包含片段；歷史成交與第三方放售訊號分開顯示。","找車牌可先輸入預算或號碼模式；手機導覽更精簡，長目錄及拍賣結果支援搜尋與分頁。","收藏比較顯示選取數量，移除可復原，清單可匯出；官方來源與完整歷史結果仍可核對。"]},
            {
              date: "2026-08-27",
              title: "強化 API、資料來源與車牌分類的引用指引",
              points: [
                "API 文檔新增可直接執行的搜尋回應格式、rows 欄位及完整 results.chunks manifest 路徑，避免代理猜測不存在的欄位或 URL。",
                "資料說明及代理入口明確區分 PVRM、HK／XX 字首、特殊傳統車牌及普通傳統車牌，並加入第 12、17 條及 1823 的轉移規則來源。",
                "官方工作簿 1973-2006 來源及 DATA.GOV.HK 邊界改為直接答案；首頁結構化資料亦公開 API catalog 與完整資料 manifest。"
              ]
            },
            {
              date: "2026-08-25",
              title: "所有公開頁面改為獨立中英文版本",
              points: [
                "資料說明、審核、API、MCP、更新日誌、條款、私隱、熱門車牌索引及 800 個車牌詳情頁，現在每次只顯示一種語言。",
                "共用導覽列加入繁／EN 切換，並在頁面之間保留所選語言；首頁的資料說明連結也會跟隨目前語言。",
                "拆分所有原本合併在同一標題、段落、表格欄位及市場提示內的中英文文案。"
              ]
            },
            {
              date: "2026-08-24",
              title: "統一資料頁導覽、內容狀態與熱門車牌瀏覽",
              points: [
                "資料說明、審核、API、MCP、更新日誌、條款、私隱及熱門車牌頁現共用同一 Plate.hk 導覽、內容寬度、頁尾及手機版規則。",
                "API 與更新日誌新增由審核輸出驅動的最新資料狀態，不再把會隨每日更新過期的筆數寫死在頁面文案內。",
                "熱門車牌索引新增即時篩選與分段顯示；無 JavaScript 時仍保留全部可索引連結。",
                "較早的更新改為可展開記錄，保留完整歷史，同時讓近期變更更容易掃讀。"
              ]
            },
            {
              date: "2026-08-12",
              title: "加快完整車牌搜尋並統一外部放售提示",
              points: [
                "任意車牌文字搜尋現使用精簡的前綴與 bigram 索引，一般查詢不再需要下載接近 98 MB 的完整結果分片。",
                "Production canary 顯示原本較慢的 HUANG、TEST8、1234 與 PLATE 查詢現約需 0.29 至 0.37 秒，較更新前快約 79% 至 93%。",
                "保留 TVRM legacy 子資料集內 124 筆會在 all dataset 去重的重疊記錄；例如 KL 777 在歷史資料集仍可正常搜尋，而跨資料集結果維持去重。",
                "首頁搜尋結果與生成車牌頁的外部放售提示已統一使用網站的香港車牌樣式，令相同車牌在不同入口保持一致。"
              ]
            },
            {
              date: "2026-06-30",
              title: "同步 6 月下旬拍牌易結果",
              points: [
                "補上運輸署最新拍牌易官方結果：2026年6月25日至6月29日，共 219 筆成交記錄，拍賣所得 HK$1,683,000。",
                "TVRM e-auction 期數增至 29 期，總筆數增至 5,439；跨資料集公開 API 現在共有 754 期及 212,646 筆記錄。",
                "重建跨資料集輸出、公開 API、熱門查詢快取、SEO plate 頁、audit 與 4 項日程 feed，並同步 production `data/events.json` / `api/v1/index.json` 漂移。"
              ]
            },
            {
              date: "2026-06-29",
              title: "修正 5 月拍牌易期數標籤並重新發佈資料",
              points: [
                "核對運輸署官方結果來源後，PVRM 最新仍為 2026年5月16日、TVRM 實體為 2026年6月13日、拍牌易為 2026年6月11日至6月15日，沒有新增官方結果 PDF。",
                "修正 2025年5月8日至5月12日拍牌易結果在 TVRM e-auction、all dataset、公開 API、熱門查詢快取與 SEO plate 頁中只顯示單日的期數標籤。",
                "`data/events.json` 維持 5 項日程 feed；這次重新發佈同步重建後的生成時間、搜尋輸出與 service worker 快取版本。"
              ]
            },
            {
              date: "2026-06-26",
              title: "同步 7 月拍牌易日程並修正雲端更新流程",
              points: [
                "運輸署主拍賣頁已新增下一輪拍牌易時段：2026年7月9日中午至7月13日中午，因此 `data/events.json` 已重建為 6 項日程 feed。",
                "GitHub Actions scheduled updater 現在會先提交已產生的資料更新，再檢查 Cloudflare 部署憑證，避免缺少部署 secret 時遺失官方日程更新。",
                "官方結果期數仍未變更：PVRM 最新為 2026年5月16日、TVRM 實體為 2026年6月13日、拍牌易為 2026年6月11日至6月15日。"
              ]
            },
            {
              date: "2026-06-23",
              title: "同步 7 月中傳統車牌實體拍賣日程",
              points: [
                "核對運輸署官方結果頁後，最新結果仍為 PVRM 2026年5月16日、TVRM 實體 2026年6月13日，以及拍牌易 2026年6月11日至6月15日，沒有新增官方結果期數。",
                "運輸署主拍賣頁已新增 2026年7月12日傳統車牌實體拍賣，因此 `data/events.json` 已重建為 5 項日程 feed。",
                "修正 GitHub Actions scheduled updater 的 shell 語法，避免 TVRM 更新前因 heredoc 轉義錯誤中止；這次重新部署同步 production `data/events.json` 的漂移。"
              ]
            },
            {
              date: "2026-06-17",
              title: "同步 7 月初傳統車牌實體拍賣日程",
              points: [
                "核對運輸署官方結果頁後，最新結果仍為 PVRM 2026年5月16日、TVRM 實體 2026年6月13日，以及拍牌易 2026年6月11日至6月15日，沒有新增官方結果期數。",
                "運輸署主拍賣頁已新增 2026年7月4日傳統車牌實體拍賣，因此 `data/events.json` 已重建為 4 項日程 feed。",
                "production `api/v1/index.json` 的資料集期數保持一致；這次重新部署只同步日程 feed、更新日誌與 service worker 快取版本。"
              ]
            },
            {
              date: "2026-06-16",
              title: "同步 6 月 TVRM 實體與拍牌易結果",
              points: [
                "補上運輸署最新 TVRM 實體拍賣官方結果：2026年6月13日，共 81 筆成交記錄，拍賣所得 HK$1,177,000。",
                "補上最新拍牌易官方結果：2026年6月11日至6月15日，共 220 筆成交記錄，拍賣所得 HK$1,423,000。",
                "重建跨資料集輸出、公開 API、熱門查詢快取、SEO plate 頁與 audit；`api/v1/index.json` 現在顯示 all 最新期數為 2026年6月13日，總筆數 212,366。",
                "運輸署主拍賣頁已移除已完結的 2026年6月11日至6月15日拍牌易時段，因此 `data/events.json` 已同步為 3 項日程 feed。",
                "修正 TVRM PDF 來源 URL 的英文日期解析，避免同一官方 PDF 以 `1970-01-01` placeholder 檔名重複入庫。"
              ]
            },
            {
              date: "2026-06-15",
              title: "重新發佈日程 feed，移除已完結實體拍賣",
              points: [
                "再次核對運輸署官方結果頁後，最新結果仍為 PVRM / TVRM 實體 2026年5月16日，以及拍牌易 2026年5月28日至6月1日，沒有新增官方結果期數。",
                "運輸署主拍賣頁已不再列出 2026年6月13日實體拍賣為即將舉行活動，因此 `data/events.json` 已重建為 4 項日程 feed。",
                "production `api/v1/index.json` 與本地資料一致；這次重新部署只同步事件 feed 與 service worker 快取版本。"
              ]
            },
            {
              date: "2026-06-12",
              title: "重新發佈日程 feed 以修正 production 漂移",
              points: [
                "再次核對運輸署官方來源後，最新結果仍為 PVRM / TVRM 實體 2026年5月16日，以及拍牌易 2026年5月28日至6月1日，沒有新增官方結果期數。",
                "TVRM 增量探索確認沒有比現有 manifests 更晚的新實體或拍牌易結果 PDF；這次更新只重建 `data/events.json` 以刷新生成時間與同步 live feed。",
                "production `api/v1/index.json` 已與本地資料一致；這次重新部署主要是把 `plate.hk/data/events.json` 從 2026-06-10 版本推進到最新 5 項日程 feed。"
              ]
            },
            {
              date: "2026-06-11",
              title: "修正拍牌易重複成交記錄並重新發佈",
              points: [
                "核對運輸署官方結果頁後，最新結果仍為 PVRM / TVRM 實體 2026年5月16日，以及拍牌易 2026年5月28日至6月1日，沒有新增官方結果期數。",
                "清理拍牌易資料中因中英文手冊同時入庫而重複的成交記錄，修正 2026年5月28日至6月1日等期數的筆數、總表統計與車牌摘要。",
                "重新發佈目前已在倉庫內的 6 月下旬日程 feed，確保 production `data/events.json` 也包含 2026年6月25日至6月29日拍牌易與 2026年6月27日實體拍賣。"
              ]
            },
            {
              date: "2026-06-10",
              title: "同步 6 月下旬拍賣日程",
              points: [
                "運輸署主拍賣頁已新增下一輪拍牌易時段：2026年6月25日中午至6月29日中午。",
                "同頁亦新增下一場傳統車牌實體拍賣：2026年6月27日。",
                "官方結果頁目前仍未有比 2026年5月16日 PVRM / TVRM 實體與 2026年5月28日至6月1日拍牌易更晚的新結果，因此這次只重建日程 feed 與發佈資產。"
              ]
            },
            {
              date: "2026-06-02",
              title: "同步 5 月底拍牌易結果",
              points: [
                "補上運輸署於 2026年6月1日刊出的最新拍牌易官方結果：2026年5月28日至2026年6月1日。",
                "更新 TVRM e-auction 資料分期、公開 API 索引與相關搜尋輸出，讓最新一期可被查詢與引用。",
                "重新整理首頁拍賣日程，移除已結束的 2026年5月28日至6月1日時段，只保留下一輪 2026年6月11日至6月15日拍牌易與 2026年6月13日實體拍賣。"
              ]
            },
            {
              date: "2026-05-27",
              title: "同步 6 月拍賣日程",
              points: [
                "運輸署於 2026年5月26日更新主拍賣頁後，補上新一輪拍牌易時段：2026年6月11日中午至6月15日中午。",
                "把即將舉行的傳統車牌實體拍賣加入日程：2026年6月13日。",
                "修復 event feed 對多個即將舉行拍牌易 PDF 的中英文配對，避免中文連結被後一個檔案覆蓋。"
              ]
            },
            {
              date: "2026-05-19",
              title: "同步 5 月最新拍賣資料",
              points: [
                "補上 PVRM 最新兩期官方結果：2026年5月2日及 2026年5月16日下午，並更新各期成交記錄與拍賣總額。",
                "補上拍牌易最新一期官方結果：2026年5月14日至2026年5月18日，重建相關資料分片、跨資料集輸出與公開 API。",
                "重新整理首頁拍賣日程，保留 2026年5月的 PVRM 申請窗口，並更新下一期拍牌易時段為 2026年5月28日中午至6月1日中午。",
                "同步重建 audit、熱門查詢快取、搜尋索引與 SEO plate 頁面，讓站點與資料鏡像保持一致。"
              ]
            },
            {
              date: "2026-05-12",
              title: "Ledger 視覺系統與政策頁更新",
              points: [
                "全站套用更平實的 Ledger 視覺方向，改用紙本資料庫感的字體、色彩、邊框、表格與控制元件處理。",
                "重新設計首頁標誌與分享海報，採用簡化的方形 HONG / KONG 車牌圖案，並移除舊有玻璃感裝飾。",
                "更新首頁標題為香港車牌拍賣資料庫，英文標題同步改為 HK Vehicle Registration Marks Database。",
                "擴充使用條款與私隱政策，補充 API、公平使用、快取、Google Analytics、本機儲存、相機 OCR、第三方服務及資料權利說明。"
              ]
            },
            {
              date: "2026-05-11",
              title: "拍賣日程與首頁搜尋區整理",
              points: [
                "首頁新增拍賣日程，集中顯示正在開放及即將舉行的 PVRM 登記窗口、拍牌易 E-Auction 與實體拍賣。",
                "拍牌易 E-Auction 卡片精簡為兩個操作：前往平台與 PDF 詳情，移除重複的「拍賣頁」按鈕。",
                "搜尋篩選列改為更省位的一行式桌面排版，並重新統一標題、標籤、輸入框與按鈕字級。",
                "首頁預設不再顯示「跨資料集結果」佔位區；開始搜尋或進入資料集 / 期數後，才顯示結果上下文。"
              ]
            },
            {
              date: "2026-04-18",
              title: "Agent discovery、Markdown negotiation 與 WebMCP 上線",
              points: [
                "首頁正式支援 `Accept: text/markdown`，Agent 請求現在可直接取得機器友善的 Markdown 版本，不再只能讀 HTML。",
                "新增 discovery `Link` headers、`/.well-known/api-catalog`、Agent Skills index、`agent.md` 與 `skill.md`，讓公開資料入口更容易被 AI 工具發現。",
                "新增 OAuth Protected Resource Metadata（`/.well-known/oauth-protected-resource`），讓代理可發現 `vision:ocr` 保護 API 的授權伺服器與 scope。",
                "新增 `/.well-known/mcp/server-card.json`、`/.well-known/mcp-server-card` 與真實的 `/mcp` streamable HTTP transport，讓代理不只可在瀏覽器內用 WebMCP，也能由 server card 直接發現 Plate.hk 公開工具。",
                "重新部署後，Is It Agent Ready 掃描結果由 Level 2 提升到 Level 4（Agent-Integrated）。"
              ]
            },
            {
              date: "2026-03-26",
              title: "Cloudflare Workers 全站運行打通",
              points: [
                "Cloudflare Workers runtime 已可直接提供前端與公開 API，移除舊 hosted runtime 依賴。",
                "整理 Worker 靜態資料輸出與相容路由，讓搜尋、期數與歷史資料都能在新環境正常運作。",
                "同步收掉殘留的舊回源設定，讓後續正式切換主域名更簡單。",
                "海報 QR 改為站內生成，並再收斂一輪手機版搜尋與結果排版。"
              ]
            },
            {
              date: "2026-03-24",
              title: "Cloudflare Workers 遷移腳手架與交接文件",
              points: [
                "新增 Cloudflare Workers 版路由與靜態資產發布腳手架，為後續遷移做好結構準備。",
                "整理 Claude Code handover 文件，說明現況、目標架構、環境變數與後續驗證重點。",
                "同步把 Cloudflare build 納入本地檢查流程，降低後續接手時的整合風險。"
              ]
            },
            {
              date: "2026-03-23",
              title: "安全與公開 API 保護更新",
              points: [
                "進一步加強公開搜尋與相機辨識的濫用防護，降低匿名批量請求的成本。",
                "改善健康檢查與安全事件記錄，讓異常流量與上游失敗更容易追蹤。",
                "同步優化前端錯誤提示，安全控制觸發時會以較清楚的方式告知用戶。"
              ]
            },
            {
              date: "2026-03-20",
              title: "TVRM 歷史資料與正式日期分期整理",
              points: [
                "把較新的傳統車牌正式拍賣日期資料併回日期分期，讓 2007 年後結果可按實際拍賣日瀏覽。",
                "歷史年份分段資料集收回為 1973-2006，角色更清晰，不再混入已有正式日期的記錄。",
                "同步重建資料輸出與 API，讓前端、公開資料和後台同步對齊。"
              ]
            },
            {
              date: "2026-03-18",
              title: "Vision OCR 與網站安全基礎補強",
              points: [
                "加強相機辨識與公開 API 的安全控制，降低異常來源與高頻請求對系統的影響。",
                "補上敏感檔案保護、設定樣板整理與更穩的上游連線安全。",
                "加入安全文檔、掃描與事件記錄基礎，讓後續安全維護更可持續。"
              ]
            },
            {
              date: "2026-03-16",
              title: "API-only 架構上線，並補做速度 / SEO / 安全強化",
              points: [
                "網站搜尋與期數瀏覽正式改為 API 驅動，使用體驗更一致，也減少前端一次載入大量資料的情況。",
                "同步補做速度、SEO 與安全優化，包括熱門查詢加速、搜尋引擎索引整理，以及公開 API 的保護加強。",
                "相機辨識功能也在這一階段成形，後續再逐步演進成較穩定的 AI 車牌識別流程。"
              ]
            },
            {
              date: "2026-03-14",
              title: "首頁與結果頁進入 2.0 第一階段",
              points: [
                "首頁與結果頁重新整理資訊層級，搜尋、資料集切換、期數入口與規則說明的角色更清楚。",
                "一旦開始搜尋或進入期數頁，導覽內容會自動收起，讓結果更快進入畫面。",
                "結果頁也加強了模式區分，跨資料集搜尋和單一期數瀏覽更容易理解。"
              ]
            },
            {
              date: "2026-03-13",
              title: "全站 QA 整理、期數頁強化與搜尋/審核優化",
              points: [
                "首頁預設改為跨資料集搜尋，並補上聚合去重，讓結果更直觀。",
                "期數頁與結果表的可用性一起提升，包括可點擊日期、分類欄、期數資訊面板與更穩定的深連結。",
                "資料審核頁與本地發布流程也同步整理，讓日後更新和驗證更順。"
              ]
            },
            {
              date: "2026-03-12",
              title: "回補 2010-12-19 官方 TVRM 結果 PDF",
              points: [
                "補回 2010年12月19日的官方傳統車牌拍賣結果 PDF，讓這一期重新回到資料庫中。",
                "同步回填該期成交記錄與拍賣總額，並重建相關輸出。"
              ]
            },
            {
              date: "2026-03-12",
              title: "TVRM 缺失官方 PDF 連結回補",
              points: [
                "回補多批缺失的官方 PDF 連結，讓歷史期數的來源資料更完整。",
                "也順手清理了誤入資料集的錯誤期數，讓公開資料鏡像更準確。"
              ]
            },
            {
              date: "2026-03-04",
              title: "搜尋服務穩定性修復（API 健康檢查與回退）",
              points: [
                "修復 API-first 搜尋在不同主機設定下的 API 路徑相容問題。",
                "健康檢查改為含資料庫連線檢測：若 DB 不可用，API 不再誤判為可用。",
                "當 API 異常時，前端會自動回退到本機分片搜尋，不再直接顯示 0 筆結果。"
              ]
            },
            {
              date: "2026-03-02",
              title: "TVRM 實體歷史期數回補 + 新春🧧標示修復",
              points: [
                "重建 TVRM 實體資料分片，恢復 2021 年前大量遺漏期數（issues 由 265 回升到 306）。",
                "修復 2026年3月1日新春拍賣 metadata：來源 PDF 連結恢復為 TD 官方網址，並正確標示為 🧧。",
                "補齊 8 份可用但未落地的 TVRM PDF（含 2024/2025 手冊與 2026-03-01 新春），消除 audit 的 missing/壞檔。",
                "強化資料建置邏輯：即使個別 PDF 暫時未解析出車牌，仍保留該期 metadata，避免歷史期數在前端消失。",
                "修正 audit 統計口徑：僅計入有實際 PDF URL 的檔案，避免空 URL 被誤計為缺失。",
                "修復 audit 總額缺失顯示：先從解析資料按期加總回填；僅對「當期只有拍賣清單、無成交明細」顯示不適用。",
                "更新 TVRM 自動更新腳本為增量優先，並加入保護機制：若增量結果導致歷史期數縮水，會自動觸發修復解析，避免舊期數被覆蓋刪除。",
                "已補上拍牌易最新一期（2026年2月26日至3月2日）並完成站點資料刷新。",
                "SEO 優化：補上 canonical / meta description / Open Graph / Twitter 卡片、首頁結構化資料（WebSite + SearchAction），並更新 robots 與 sitemap 到 plate.hk。",
                "頁尾新增反饋表格連結（Google Form），方便用戶提交意見。",
                "重新產生 public API 與 audit/完整性檢查，三套資料均通過驗證（目前 PDF 622 / 622 可用）。"
              ]
            },
            {
              date: "2026-03-02",
              title: "2026年3月1日新春拍賣已自動同步（Cron 流程修復）",
              points: [
                "PVRM 自動更新已抓到 2026年3月1日新春拍賣 PDF（lny_auction_result_20260301_CHI.pdf）。",
                "修復 TVRM 自動更新：cron 現在會先同步 LNY URL 到 TVRM 清單（加入 sync_lny_urls_to_tvrm_physical.py），確保新春期數不會漏掉。",
                "修復 TVRM 對 LNY 混合 PDF 的解析：會使用混合解析器抽出傳統車牌資料；2026-03-01 已寫入 34 筆 TVRM 結果。",
                "修復全日拍賣總額擷取對 HK$ 格式的相容性；2026-03-01 的總額現為 HK$29,727,000。",
                "回補早期新春混合期數（2008、2009、2010、2011）在 TVRM 被誤歸到空期/1970 的問題，現已恢復正確日期與期數。"
              ]
            },
            {
              date: "2026-03-02",
              title: "Liquid Glass 視覺更新",
              points: [
                "首頁、落地頁、審計頁、更新日誌、條款、私隱、API 與 MCP 文件升級為 liquid glass 風格。",
                "加強玻璃質感：多層漸層背景、半透明卡片、內高光、飽和度與模糊效果。",
                "保留原有資訊架構與互動邏輯，只更新視覺層。"
              ]
            },
            {
              date: "2026-02-28",
              title: "全站視覺升級（統一高級科技風）",
              points: [
                "首頁、審計頁、更新日誌、條款、私隱、API 文檔與 MCP 文件改為統一設計語言（Space Grotesk + Noto Sans HK）。",
                "整站改用玻璃卡片、柔和漸層背景、品牌一致的按鈕與邊框圓角，維持原本簡潔結構但提升專業感。",
                "Service Worker 快取版本更新為 v53，避免舊樣式被快取導致部署後未即時生效。"
              ]
            },
            {
              date: "2026-02-28",
              title: "分享海報與搜尋穩定性修復",
              points: [
                "新增結果列「來源/分享」操作：PDF icon 開原始來源、分享 icon 生成可下載海報。",
                "分享海報重做為正方形版式，強化單排/雙排車牌視覺，加入網站品牌區與 QR Code（連到 https://plate.hk）。",
                "調整海報中英標題、資料欄位與來源區排版，並優化分享 icon 清晰度與尺寸。",
                "修復高命中關鍵字搜尋（如 SU / MY / HK）可能卡住的問題：加入請求超時、壞分片跳過、型別安全排序與主線程讓出。",
                "新增 Web Worker 搜尋路徑（assets/search.worker.js），將分片掃描與排序移至背景執行，避免前端假死。"
              ]
            },
            {
              date: "2026-02-28",
              title: "搜尋體驗與快取策略更新（plate.hk）",
              points: [
                "搜尋框輸入改為即時大寫正規化，並維持 I/O 字元對應（I→1、O→0）。",
                "搜尋進行中新增可視化進度（已掃描期數 / 總期數），方便辨識資料仍在載入。",
                "搜尋結果排序加入 exact match 優先規則（例如搜尋 SU 時，SU 會優先顯示）。",
                "API 文檔改為完整部署網址（https://plate.hk/api/v1/...）。",
                "Service Worker 的資料檔快取策略改為 network-first（離線回退 cache），降低資料更新後顯示舊 JSON 的風險。"
              ]
            },
            {
              date: "2026-02-23",
              title: "TVRM 資料日期修正與 PDF 回填",
              points: [
                "修正部分舊 TVRM PDF 檔名誤導造成的期數日期錯誤，改以 PDF 內文日期為準（支援中英格式）。",
                "新增 TVRM（實體）PDF 枚舉與回填流程，補回缺漏的歷史檔案。",
                "更新資料審核報告（audit.json）與靜態 API（/api/v1/）。"
              ]
            },
            {
              date: "2026-02-15",
              title: "新增資料審核頁面與開放 API / MCP 規格",
              points: [
                "新增資料審核頁（audit.html）與 audit.json：列出所有 PDF、來源連結、期數、分類、清洗車牌數、總額與狀態。",
                "修復部分舊 PDF 的（n/a）欄位因亂碼導致被誤當成雙行內容的問題，避免污染雙行資料。",
                "新增靜態開放 API（/api/v1/...），提供 issues 分片、manifest、每期 metadata 與 top1000，並提供 OpenAPI 描述檔。",
                "新增 MCP 服務設計文件（tools 介面、快取與索引建議），方便 AI 與第三方程式存取。",
                "新增伺服器端搜尋 API（/api/search），避免搜尋時載入大量分片 JSON。",
                "新增資料同步流程：上傳新靜態 JSON 後可更新伺服器端搜尋資料，免去手動重建整包資料。",
                "修復伺服器端搜尋資料結構在長 source URL 下的唯一鍵限制問題。",
                "資料審核頁不再輸出本機絕對路徑（例如 /Users/...），避免洩露個人資訊。 ",
                "改善 audit 頁面在超長檔名下的排版，並修復中英文切換。"
              ]
            },
            {
              date: "2026-02-14",
              title: "修復傳統車牌實體拍賣「期數日期」誤判（避免被歸到今天）",
              points: [
                "修復部分舊 PDF 檔名不含 YYYYMMDD，導致系統無法判斷日期並錯誤歸到「今天」期數的問題。",
                "新增從 PDF 原始網址解析日期（支援 1-5-2011、11.12.2011 等格式），並在重建資料時清理過期的錯誤期數分片。"
              ]
            },
            {
              date: "2026-02-14",
              title: "修復 TVRM（實體）誤收錄 PVRM PDF 的問題",
              points: [
                "修復部分 /filemanager/common/ 檔名相近的「拍賣結果 handout」PDF 實際為自訂車牌（PVRM）結果，卻被誤收錄到傳統車牌（TVRM）資料集。",
                "現在會先從 PDF 標題辨識「Traditional / 傳統」與「Personalized / 自訂」，避免不同資料集互相污染。"
              ]
            },
            {
              date: "2026-02-14",
              title: "新增農曆新年拍賣標示與解析（混合傳統/自訂）",
              points: [
                "新增對「農曆新年拍賣」混合結果 PDF 的解析：同一份 PDF 內同時包含傳統（TVRM）與自訂（PVRM）車牌。",
                "系統會按格式自動分類並分別收錄到 PVRM 與 TVRM（實體拍賣）資料集中，並在期數下拉菜單標注「（農曆新年拍賣）」。"
              ]
            },
            {
              date: "2026-02-14",
              title: "修復農曆新年拍賣資料清洗錯誤",
              points: [
                "修復把「全日拍賣所得款項 / Total sale proceeds」誤當車牌的問題（例如 2011-02-20）。",
                "修復把拍品編號與車牌合併成「19 18」等錯誤字串的問題（例如 2008-02-23 應為車牌 18）。"
              ]
            },
            {
              date: "2026-02-14",
              title: "農曆新年拍賣期數標示改為🧧",
              points: [
                "為避免期數顯示過長，將「（農曆新年拍賣）」標注改為🧧圖示。"
              ]
            },
            {
              date: "2026-02-14",
              title: "修復雙行車牌顯示空格問題",
              points: [
                "修復部分 PDF 文字抽取時把雙行車牌拆成「B A B A」等帶空格字元序列，導致網頁顯示成「BA B A」。",
                "雙行資料現統一正規化為兩行陣列（top/bottom），並移除行內多餘空格。"
              ]
            },
            {
              date: "2026-02-14",
              title: "傳統車牌實體拍賣歷史擴展至2010年",
              points: [
                "以 Wayback Machine 列舉舊版檔名並回填仍可存取的運輸署 PDF，補回早期（2010–2012）實體拍賣結果。",
                "新增支援多種舊檔名格式（例如「tvrm auction handout_YYYYMMDD」、「auction result handout DD-MM-YYYY」等），方便往後持續回填。"
              ]
            },
            {
              date: "2026-02-14",
              title: "拍牌易期數顯示優化",
              points: [
                "拍牌易期數日期範圍改為精簡格式（例如「2026年2月5-9日」，跨月則顯示「2026年3月29日-4月2日」。）。",
                "修復搜尋結果超過 200 筆時下一頁無法切換的問題。",
                "新增顯示拍賣總額：實體拍賣顯示「全日拍賣總額」、拍牌易顯示「本期拍賣總額」（取自原始 PDF）。"
              ]
            },
            {
              date: "2026-02-14",
              title: "Header 與簡介文案",
              points: [
                "語言切換移至頁面上方 header，filter 區塊只保留搜尋與篩選。",
                "filter 下方新增各資料集的簡介文字（自訂車牌 / 傳統車牌實體 / 拍牌易）。"
              ]
            },
            {
              date: "2026-02-13",
              title: "新增傳統車牌拍賣搜尋（實體 / 拍牌易網上）",
              points: [
                "新增傳統車牌（TVRM）資料集，分為實體拍賣與「拍牌易」網上拍賣兩個來源。",
                "新增資料集切換下拉選單，並沿用期數篩選、金額排序、分片載入與 PDF 驗證連結。",
                "修復因同日中英文 PDF 同時存在導致結果重複顯示的問題（同一期自動去重並選用優先 PDF）。"
              ]
            },
            {
              date: "2026-02-13",
              title: "分片載入與首頁性能優化",
              points: [
                "新增按期數分片資料（issues.manifest + issues/*.json）。",
                "首頁預設金額排序改為先顯示預計算 top1000，再背景完成完整排序。",
                "加入搜尋 debounce（250ms）與下一頁分片預載。",
                "加入資料完整性驗證腳本，確保未來更新一致性。"
              ]
            },
            {
              date: "2026-02-12",
              title: "資料準確性修復",
              points: [
                "修復 2009-03-21 反向金額編碼解析問題。",
                "修復 2026-01-17 個別車牌（例如 0T0）金額錯配問題。",
                "全庫金額缺失降為 0。"
              ]
            },
            {
              date: "2026-02-12",
              title: "功能與界面更新",
              points: [
                "新增中英切換、官方來源連結、最後更新日期、聲明。",
                "新增條款與私隱政策獨立頁（按語言進入對應版本）。",
                "新增車牌風格 logo / favicon，並優化 footer 資訊結構。",
                "新增全日拍賣所得款項顯示（按期數）。"
              ]
            },
            {
              date: "2026-02-11",
              title: "網站上線初版",
              points: [
                "完成運輸署歷史拍賣 PDF 抓取、解析與可搜尋網站。",
                "支援單行/雙行查詢、成交金額、原始 PDF 驗證連結。"
              ]
            }
          ]
        },
        en: {
          pageTitle: "Changelog | Plate.hk",
          title: "Changelog",
          back: "← Back to Home",
          updated: (date) => `Latest product update: ${date}`,
          releaseLinks: "GitHub Releases",
          sourceLabel: "Related changes",
          currentNote: "Product releases and daily data refreshes are shown separately. The status below reads the latest audit output directly.",
          archiveLabel: (count) => `Earlier updates (${count})`,
          statusLoading: "Loading the latest data status…",
          statusError: "Live status is temporarily unavailable. Use the Data Audit page to verify the current snapshot.",
          statusLabels: ["Data snapshot", "Source rows", "Valid PDFs"],
          items: [
            {date:"2026-09-29",title:"Find complete auction results more easily",points:["Homepage links distinguish historical prices, latest results and official availability, with the latest verified round for each auction type.","The complete-results archive now covers nine rounds and 1,620 marks, preserving unsold outcomes, special-fee allocations and official PDFs.","Follow newly verified results in an RSS or Atom reader, or save upcoming-auction reminders from the calendar."]},
            {date:"2026-09-28",title:"Reach the plate answer sooner",points:["Choose exact or contains matching, with historical results separated from third-party sale signals.","Start discovery with a budget or pattern; mobile navigation is shorter, and long directories and auction tables have search and paging.","Comparison shows the selection count, removals offer Undo, and shortlists can be exported. Official sources and complete historical results remain available."]},
            {
              date: "2026-08-27",
              title: "Strengthened citation guidance for the API, sources, and mark classification",
              points: [
                "API docs now show the executable search-response shape, the rows field, and exact results.chunks manifest flow so agents do not invent fields or URLs.",
                "The data guide and agent surfaces now distinguish PVRMs, HK/XX-prefix marks, special traditional marks, and ordinary traditional marks, with regulation 12, regulation 17, and 1823 transfer sources.",
                "The 1973-2006 official-workbook provenance and DATA.GOV.HK boundary are direct answers; homepage structured data also exposes the API catalog and complete-data manifest."
              ]
            },
            {
              date: "2026-08-25",
              title: "Separated Chinese and English across every public page",
              points: [
                "The data guide, audit, API, MCP, changelog, terms, privacy, popular-plate index, and all 800 generated plate detail pages now show one language at a time.",
                "The shared navigation now includes a Traditional Chinese/English switch and preserves the selected language across pages; the homepage Data Guide link follows the current locale as well.",
                "Headings, paragraphs, table labels, and market notices that previously merged Chinese and English have been split into locale-specific copy."
              ]
            },
            {
              date: "2026-08-24",
              title: "Unified information-page navigation, freshness, and popular-plate browsing",
              points: [
                "The data guide, audit, API, MCP, changelog, terms, privacy, and popular-plate pages now share one Plate.hk navigation system, reading width, footer, and mobile behavior.",
                "API docs and the changelog now show freshness from the generated audit output instead of hard-coding counts that go stale after the next daily refresh.",
                "The popular-plate index now supports instant filtering and staged disclosure while preserving every crawlable link when JavaScript is unavailable.",
                "Older releases are grouped in an expandable archive, preserving the full history while keeping recent changes easy to scan."
              ]
            },
            {
              date: "2026-08-12",
              title: "Faster complete plate search and unified sale-signal styling",
              points: [
                "Arbitrary plate-text searches now use compact prefix and bigram indexes, so normal queries no longer need to download nearly 98 MB of complete result chunks.",
                "Production canaries put previously slower HUANG, TEST8, 1234, and PLATE searches at roughly 0.29 to 0.37 seconds, about 79% to 93% faster than before.",
                "TVRM legacy searches retain 124 overlap rows that are intentionally deduplicated from the all-dataset view; for example, KL 777 remains searchable in the historical dataset while aggregate results stay deduplicated.",
                "External sale signals on homepage results and generated plate pages now use the same Hong Kong plate styling, keeping each mark visually consistent across entry points."
              ]
            },
            {
              date: "2026-06-30",
              title: "Synced late-June E-Auction results",
              points: [
                "Added the latest official E-Auction result for 25-29 June 2026, with 219 sale rows and HK$1,683,000 in proceeds.",
                "TVRM e-auction now has 29 issues and 5,439 rows; the combined public API now has 754 issues and 212,646 rows.",
                "Rebuilt the combined dataset, public API, hot-search cache, SEO plate pages, audit output, and 4-event feed, then resynced drifted production `data/events.json` / `api/v1/index.json`."
              ]
            },
            {
              date: "2026-06-26",
              title: "Synced the July E-Auction calendar and fixed cloud update flow",
              points: [
                "The Transport Department auction overview now lists the next E-Auction window from 9 July noon to 13 July noon 2026, so `data/events.json` was rebuilt as a 6-event feed.",
                "The GitHub Actions scheduled updater now commits generated data before checking Cloudflare deploy credentials, so missing deploy secrets no longer discard official calendar updates.",
                "Official result issues are unchanged: latest PVRM remains 16 May 2026, TVRM physical remains 13 June 2026, and E-Auction remains 11-15 June 2026."
              ]
            },
            {
              date: "2026-06-23",
              title: "Synced the mid-July TVRM physical auction calendar",
              points: [
                "After checking the official Transport Department result pages, the latest result issues remain PVRM 16 May 2026, TVRM physical 13 June 2026, and E-Auction 11-15 June 2026, with no newer official result release yet.",
                "The Transport Department auction overview now lists a 12 July 2026 traditional physical auction, so `data/events.json` was rebuilt as a 5-event feed.",
                "Fixed the GitHub Actions scheduled updater shell syntax so TVRM refreshes no longer stop before dataset rebuilds; this redeploy syncs the drifted production `data/events.json`."
              ]
            },
            {
              date: "2026-06-17",
              title: "Synced the early-July TVRM physical auction calendar",
              points: [
                "After checking the official Transport Department result pages, the latest result issues remain PVRM 16 May 2026, TVRM physical 13 June 2026, and E-Auction 11-15 June 2026, with no newer official result release yet.",
                "The Transport Department auction overview now lists a 4 July 2026 traditional physical auction, so `data/events.json` was rebuilt as a 4-event feed.",
                "Production `api/v1/index.json` remains aligned with the dataset manifests; this redeploy only syncs the event feed, changelog, and service worker cache version."
              ]
            },
            {
              date: "2026-06-16",
              title: "Synced June TVRM physical and E-Auction results",
              points: [
                "Added the latest official TVRM physical auction result for 13 June 2026, with 81 sale rows and HK$1,177,000 in proceeds.",
                "Added the latest official E-Auction result for 11-15 June 2026, with 220 sale rows and HK$1,423,000 in proceeds.",
                "Rebuilt the combined dataset, public API, hot-search cache, SEO plate pages, and audit output; `api/v1/index.json` now reports all latest issue 13 June 2026 and 212,366 total rows.",
                "The Transport Department auction overview no longer lists the ended 11-15 June 2026 E-Auction window, so `data/events.json` now has 3 events.",
                "Fixed English-date parsing for TVRM PDF source URLs so the same official PDF is not reintroduced under a `1970-01-01` placeholder filename."
              ]
            },
            {
              date: "2026-06-15",
              title: "Republished the event feed after the physical auction ended",
              points: [
                "After rechecking the official Transport Department result pages, the latest result issues are still 16 May 2026 for PVRM / physical TVRM and 28 May to 1 June 2026 for E-Auction, with no newer official result release yet.",
                "The Transport Department auction overview no longer lists the 13 June 2026 physical auction as upcoming, so `data/events.json` was rebuilt as a 4-event feed.",
                "Production `api/v1/index.json` already matched local data; this redeploy only syncs the event feed and service worker cache version."
              ]
            },
            {
              date: "2026-06-12",
              title: "Republished the event feed to clear production drift",
              points: [
                "After rechecking the official Transport Department sources, the latest result issues are still 16 May 2026 for PVRM / physical TVRM and 28 May to 1 June 2026 for E-Auction, with no newer official result release yet.",
                "Incremental TVRM discovery confirmed there are no newer physical or E-Auction result PDFs beyond the current manifests, so this refresh only rebuilt `data/events.json` to update the generated timestamp and live feed payload.",
                "Production `api/v1/index.json` was already aligned with local data; this redeploy is mainly to move `plate.hk/data/events.json` forward from the 2026-06-10 build to the current 5-event feed."
              ]
            },
            {
              date: "2026-06-11",
              title: "Deduped E-Auction rows and republished current feeds",
              points: [
                "After checking the Transport Department result pages, the latest official result issues are still 16 May 2026 for PVRM / physical TVRM and 28 May to 1 June 2026 for E-Auction, with no newer published result set yet.",
                "Removed duplicated E-Auction sale rows that were being counted twice when both English and Chinese handouts existed for the same issue, correcting issue counts, aggregate totals, and plate summaries.",
                "Republished the already-committed late-June event feed so production `data/events.json` also includes the 25-29 June 2026 E-Auction window and the 27 June 2026 physical auction."
              ]
            },
            {
              date: "2026-05-27",
              title: "June auction calendar sync",
              points: [
                "After the Transport Department updated the main auction page on 26 May 2026, added the newly listed E-Auction window for 11 June noon through 15 June noon 2026.",
                "Added the upcoming traditional physical auction scheduled for 13 June 2026 to the event feed.",
                "Fixed event-feed matching for multiple upcoming E-Auction PDFs so the Chinese handout links no longer get overwritten by a later listing."
              ]
            },
            {
              date: "2026-05-19",
              title: "May auction data refresh",
              points: [
                "Added the latest official PVRM results for 2 May 2026 and the afternoon session of 16 May 2026, including issue pages and sale totals.",
                "Added the latest official E-Auction result for 14-18 May 2026 and rebuilt the related dated issues, aggregate outputs, and public API payloads.",
                "Refreshed the homepage auction calendar to keep the May 2026 PVRM application window and move the next E-Auction slot to 28 May noon through 1 June noon 2026.",
                "Rebuilt the audit output, hot-search caches, search indexes, and generated plate pages so the site and data mirrors stay aligned."
              ]
            },
            {
              date: "2026-05-12",
              title: "Ledger visual system and policy refresh",
              points: [
                "Applied the flatter Ledger visual direction across the site, with calmer database-like typography, color, borders, tables, and controls.",
                "Redesigned the homepage logo and share poster around a simplified square HONG / KONG plate mark, removing the old glass-style decoration.",
                "Renamed the homepage title to 香港車牌拍賣資料庫 and the English title to HK Vehicle Registration Marks Database.",
                "Expanded the Terms and Privacy Policy to cover APIs, fair use, caching, Google Analytics, local storage, camera OCR, third-party services, and data rights."
              ]
            },
            {
              date: "2026-05-11",
              title: "Auction calendar and homepage search cleanup",
              points: [
                "Added the homepage auction calendar for open and upcoming PVRM registration, E-Auction, and physical auction events.",
                "Trimmed E-Auction cards to two actions: open the platform and view the PDF handout, removing the duplicate Auction page button.",
                "Made the search/filter panel more space-efficient on desktop while bringing the title, labels, fields, and reset button back into the site's normal type scale.",
                "Removed the default homepage cross-dataset results placeholder; the results context now appears only after a search or when browsing a dataset or issue."
              ]
            },
            {
              date: "2026-04-18",
              title: "Agent discovery, Markdown negotiation, and WebMCP shipped",
              points: [
                "The homepage now supports `Accept: text/markdown`, so agents can request a machine-friendly Markdown representation instead of parsing only HTML.",
                "Added discovery `Link` headers, `/.well-known/api-catalog`, an Agent Skills index, plus `agent.md` and `skill.md` so the public data surface is easier for AI tooling to discover.",
                "Added OAuth Protected Resource Metadata at `/.well-known/oauth-protected-resource` so agents can discover the authorization server and `vision:ocr` scope for the protected OCR API.",
                "Added `/.well-known/mcp/server-card.json`, `/.well-known/mcp-server-card`, and a real `/mcp` streamable HTTP transport so agents can discover Plate.hk's public tools outside the browser WebMCP path.",
                "After redeploying, the Is It Agent Ready score moved from Level 2 to Level 4 (Agent-Integrated)."
              ]
            },
            {
              date: "2026-03-26",
              title: "Cloudflare Workers full-site runtime completed",
              points: [
                "The Cloudflare Workers runtime can now serve both the frontend and the public API without the old hosted runtime.",
                "Cleaned up the Worker data path and compatibility routes so search, issue pages, and historical data all work in the new environment.",
                "Removed the remaining fallback proxy configuration to make the future primary-domain cutover simpler."
              ]
            },
            {
              date: "2026-03-24",
              title: "Cloudflare Workers migration scaffold and handover",
              points: [
                "Added a Cloudflare Workers route and static publishing scaffold to prepare the project for migration.",
                "Prepared a Claude Code handover document covering the current state, target architecture, environment variables, and next verification steps.",
                "Wired the Cloudflare build path into local checks to reduce integration risk during the next handoff."
              ]
            },
            {
              date: "2026-03-23",
              title: "Security and public API protection update",
              points: [
                "Further tightened abuse controls around public search and camera OCR to make anonymous bulk traffic more expensive.",
                "Improved health checks and security telemetry so unusual traffic and upstream failures are easier to spot.",
                "Updated frontend error handling so security controls fail more clearly for users."
              ]
            },
            {
              date: "2026-03-20",
              title: "TVRM historical data and dated issues reorganized",
              points: [
                "Merged newer traditional VRM rows back into dated issue pages so 2007 onward results can be browsed by actual auction date.",
                "Narrowed the historical year-range dataset back to 1973-2006 so its role is clearer and it no longer overlaps with dated records.",
                "Rebuilt the related data outputs and API payloads so the frontend and public data stay aligned."
              ]
            },
            {
              date: "2026-03-18",
              title: "Vision OCR and core site security hardening",
              points: [
                "Strengthened the camera OCR path and public APIs against invalid origins, burst traffic, and unsafe request patterns.",
                "Tightened sensitive-file protection, config templates, and upstream request safety.",
                "Added the first layer of security documentation, scanning, and runtime event logging for ongoing maintenance."
              ]
            },
            {
              date: "2026-03-14",
              title: "Homepage and results page enter 2.0 phase one",
              points: [
                "Restructured the homepage and results layout so search, dataset switching, issue entry, and auction guidance each have a clearer role.",
                "Added a search-focus mode that collapses guide content once the user starts searching or enters an issue page.",
                "Made cross-dataset search and single-issue browsing easier to distinguish in the results area."
              ]
            },
            {
              date: "2026-03-13",
              title: "Site-wide QA pass, stronger issue view, and search/audit refinements",
              points: [
                "Made `All Plates` the default search scope and added cross-dataset deduplication to keep aggregate results cleaner.",
                "Improved issue-page navigation and result-table usability, including clickable dates, clearer category display, and more stable deep links.",
                "Refined the audit page and local release workflow so QA and publishing are easier to repeat."
              ]
            },
            {
              date: "2026-03-12",
              title: "Backfilled the official 2010-12-19 TVRM result PDF",
              points: [
                "Recovered the official TD result PDF for 19 Dec 2010 and restored that traditional VRM issue to the dataset.",
                "Backfilled the parsed sale rows and proceeds, then rebuilt the related public outputs."
              ]
            },
            {
              date: "2026-03-12",
              title: "TVRM official PDF URL backfill for missing issues",
              points: [
                "Recovered many missing official PDF URLs for historical TVRM issues, improving source completeness across the archive.",
                "Also removed a mistaken issue entry that turned out to be a press release date rather than a real auction result."
              ]
            },
            {
              date: "2026-03-04",
              title: "Search reliability fixes (API health check + fallback)",
              points: [
                "Fixed API-first route compatibility across different hosting/rewrite setups.",
                "Health checks now include a database connectivity probe, so API readiness is no longer over-reported.",
                "When API search fails, frontend now falls back to local shard search instead of directly showing zero results."
              ]
            },
            {
              date: "2026-03-02",
              title: "TVRM physical backfill + LNY 🧧 flag fixes",
              points: [
                "Rebuilt TVRM physical shards and restored many missing pre-2021 issues (issue count recovered from 265 to 306).",
                "Fixed 1 Mar 2026 LNY metadata: source PDF now points to the official TD URL and is correctly marked with 🧧.",
                "Backfilled 8 TVRM PDFs that were reachable but not stored locally (including 2024/2025 handouts and 2026-03-01 LNY), removing audit missing/broken entries.",
                "Strengthened dataset build behavior: even when a PDF yields zero parsed rows, its issue metadata is preserved so historical periods do not disappear in the UI.",
                "Fixed audit counting logic to include only actual non-empty PDF URLs, so empty URL placeholders are no longer counted as missing files.",
                "Fixed audit total-proceeds gaps by backfilling per-issue sums from parsed rows; only handout-only issues are now shown as N/A.",
                "Updated TVRM auto-update to incremental-first with a safety fallback: if issue counts shrink after an incremental run, a repair parse is triggered automatically to prevent historical loss.",
                "Added the latest E-Auction issue (26 Feb to 2 Mar 2026) and refreshed site data.",
                "SEO optimization: added canonical/meta description/Open Graph/Twitter tags, homepage structured data (WebSite + SearchAction), and updated robots plus sitemap to plate.hk.",
                "Added a footer feedback form link (Google Form) to collect user suggestions.",
                "Regenerated public API plus audit/integrity outputs; all three datasets pass verification (current PDF availability: 622 / 622)."
              ]
            },
            {
              date: "2026-03-02",
              title: "2026-03-01 LNY auction synced automatically (cron flow fixed)",
              points: [
                "PVRM auto-update now picks up the 1 Mar 2026 LNY PDF (lny_auction_result_20260301_CHI.pdf).",
                "Fixed TVRM auto-update flow: cron now syncs LNY URLs into TVRM inventory first (via sync_lny_urls_to_tvrm_physical.py), preventing missed LNY issues.",
                "Fixed TVRM parsing for LNY mixed PDFs by using the mixed parser path; 34 TVRM rows are now ingested for 2026-03-01.",
                "Fixed total-proceeds extraction for HK$ formatted lines; 2026-03-01 proceeds are now parsed as HK$29,727,000.",
                "Restored early LNY mixed issues (2008, 2009, 2010, 2011) that were previously mis-grouped into empty/1970 issues in TVRM."
              ]
            },
            {
              date: "2026-03-02",
              title: "Liquid glass visual refresh",
              points: [
                "Applied a liquid glass visual style across Home, Landing, Audit, Changelog, Terms, Privacy, API, and MCP pages.",
                "Strengthened glass treatment with layered gradients, translucent surfaces, inner highlights, and higher blur/saturation.",
                "Kept existing information architecture and interaction behavior unchanged."
              ]
            },
            {
              date: "2026-02-28",
              title: "Global visual refresh (premium tech style)",
              points: [
                "Unified visual system across Home, Audit, Changelog, Terms, Privacy, API Docs, and MCP Docs (Space Grotesk + Noto Sans HK).",
                "Adopted glassy cards, layered gradients, consistent controls, and cleaner spacing while keeping the original minimalist information structure.",
                "Bumped Service Worker cache version to v53 so newly deployed styling is not hidden by stale cached assets."
              ]
            },
            {
              date: "2026-02-28",
              title: "Share poster revamp and search stability fixes",
              points: [
                "Added row-level \"Source / Share\" actions: PDF icon opens source file, Share icon generates a downloadable poster.",
                "Redesigned the share poster to a square layout with stronger single/double-line plate styling, branded source block, and QR code linking to https://plate.hk.",
                "Refined poster spacing/typography for bilingual labels and improved share icon legibility/size.",
                "Fixed search freezes on high-hit queries (for example SU / MY / HK) via request timeouts, bad-shard skip logic, type-safe sorting, and cooperative yielding.",
                "Added a Web Worker search path (assets/search.worker.js) to move shard scanning/sorting off the main thread."
              ]
            },
            {
              date: "2026-02-28",
              title: "Search UX and cache strategy updates (plate.hk)",
              points: [
                "Search input now normalizes to uppercase in real time while keeping I/O mapping (I->1, O->0).",
                "Added visible search progress (scanned issues / total issues) while shards are still loading.",
                "Search results now prioritize exact plate matches first (for example, querying SU ranks SU first).",
                "API docs now show full deployed endpoints (https://plate.hk/api/v1/...).",
                "Service worker data caching switched to network-first with cache fallback to reduce stale JSON risk after data updates."
              ]
            },
            {
              date: "2026-02-23",
              title: "TVRM date corrections and PDF backfill",
              points: [
                "Fixed legacy TVRM issues where misleading filenames caused wrong issue dates; PDF content dates now take precedence (Chinese and English formats).",
                "Added TVRM (physical) PDF enumeration and backfill to recover missing historical files.",
                "Refreshed audit report (audit.json) and static API (/api/v1/)."
              ]
            },
            {
              date: "2026-02-15",
              title: "Added data audit page + public API / MCP spec",
              points: [
                "Added Data Audit page (audit.html) and audit.json to list all PDFs, source links, issues, categories, parsed counts, proceeds, and status.",
                "Fixed legacy PDF (n/a) cells being extracted as garbled text and incorrectly treated as double-line content.",
                "Added a static public API under /api/v1/... (issue shards, manifests, metadata, presets) with an OpenAPI spec.",
                "Added MCP service design document (tool surface + caching/indexing guidance) to make AI/third-party integration easier.",
                "Added a server-side search API (/api/search) to avoid loading many shards during search.",
                "Added a data sync flow so new static JSON can update server-side search data without rebuilding a full data import.",
                "Fixed a server-side search data structure issue around long source URLs in unique keys.",
                "Removed absolute local filesystem paths (e.g. /Users/...) from the audit report to avoid leaking personal info.",
                "Improved audit page layout for very long PDF filenames and fixed language switching."
              ]
            },
            {
              date: "2026-02-14",
              title: "Fixed TVRM (Physical) issue date extraction (prevented grouping into \"today\")",
              points: [
                "Fixed cases where legacy PDFs without YYYYMMDD in the filename could not be dated and were mistakenly grouped into the current date issue.",
                "Added URL-based date parsing for legacy formats (e.g. 1-5-2011, 11.12.2011) and removed stale sharded issue JSONs during rebuilds."
              ]
            },
            {
              date: "2026-02-14",
              title: "Fixed TVRM (Physical) ingesting PVRM PDFs by mistake",
              points: [
                "Fixed cases where legacy /filemanager/common/ auction result handout PDFs were actually PVRM results but got ingested into the TVRM dataset.",
                "The parser now checks the PDF header for \"Traditional\" vs \"Personalized\" (and the Chinese equivalents) to prevent cross-dataset contamination."
              ]
            },
            {
              date: "2026-02-14",
              title: "Added LNY auction parsing + issue label (mixed Traditional/Personalized)",
              points: [
                "Added parsing support for Lunar New Year mixed-result PDFs where a single PDF contains both TVRM and PVRM results.",
                "Marks are auto-classified and split into the PVRM and TVRM (Physical) datasets, and issues are labeled with \"(LNY Auction)\" in the issue selector."
              ]
            },
            {
              date: "2026-02-14",
              title: "Fixed LNY dataset cleaning errors",
              points: [
                "Fixed cases where \"Total sale proceeds\" lines were incorrectly parsed as marks (e.g. 2011-02-20).",
                "Fixed cases where item indices were merged into marks like \"19 18\" (e.g. 2008-02-23 should be mark 18)."
              ]
            },
            {
              date: "2026-02-14",
              title: "LNY issues now marked with 🧧",
              points: [
                "Replaced the long \"(LNY Auction)\" suffix with a 🧧 icon in issue labels to keep the UI compact."
              ]
            },
            {
              date: "2026-02-14",
              title: "Fixed double-line spacing artifacts",
              points: [
                "Fixed an issue where PDF text extraction sometimes split double-line marks into spaced glyph sequences (e.g. \"B A B A\"), causing the site to render \"BA B A\".",
                "Double-line data is now normalized to a strict two-line array (top/bottom) with intra-line spaces removed."
              ]
            },
            {
              date: "2026-02-14",
              title: "Expanded TVRM (Physical) history back to 2010",
              points: [
                "Used Wayback Machine to enumerate legacy filenames and backfilled still-accessible Transport Department PDFs, restoring early physical auction results (2010–2012).",
                "Added support for multiple legacy naming formats (e.g. \"tvrm auction handout_YYYYMMDD\", \"auction result handout DD-MM-YYYY\") to keep future backfills robust."
              ]
            },
            {
              date: "2026-02-14",
              title: "E-Auction issue label formatting",
              points: [
                "Shortened E-Auction date-range labels (e.g. \"5-9 Feb 2026\"; cross-month as \"29 Mar - 2 Apr 2026\").",
                "Fixed pagination when search results exceed 200 rows.",
                "Added total proceeds in the issue footer (physical: full-day proceeds; e-auction: per-period proceeds) from source PDFs."
              ]
            },
            {
              date: "2026-02-14",
              title: "Header and dataset intro copy",
              points: [
                "Moved language selector to the header; kept filters focused on search and issue/sort options.",
                "Added a short intro paragraph under the filter panel for each dataset (PVRM / TVRM physical / TVRM e-auction)."
              ]
            },
            {
              date: "2026-02-13",
              title: "Added Traditional VRM search (physical + e-auction)",
              points: [
                "Added TVRM datasets split into Physical Auction and E-Auction sources.",
                "Added dataset selector while keeping issue filtering, amount sorting, sharded loading, and source PDF links.",
                "Fixed duplicated records caused by both Chinese and English PDFs being available for the same issue (deduplicated per issue and selected a preferred source PDF)."
              ]
            },
            {
              date: "2026-02-13",
              title: "Sharded loading and first-paint performance improvements",
              points: [
                "Added per-issue shard data (issues.manifest + issues/*.json).",
                "Default amount sorting now uses precomputed top1000 for instant first paint, then completes full ranking in background.",
                "Added search debounce (250ms) and next-page shard preloading.",
                "Added data integrity verification script to keep future updates consistent."
              ]
            },
            {
              date: "2026-02-12",
              title: "Data accuracy fixes",
              points: [
                "Fixed reverse-encoded amount parsing for 2009-03-21.",
                "Fixed amount misalignment for specific plates on 2026-01-17 (e.g. 0T0).",
                "Reduced unresolved amounts to 0 across the dataset."
              ]
            },
            {
              date: "2026-02-12",
              title: "Feature and UI updates",
              points: [
                "Added bilingual UI, official source links, last-updated date, and disclaimer.",
                "Added standalone Terms and Privacy pages (language follows entry page).",
                "Added Hong Kong plate-style logo/favicon and refined footer layout.",
                "Added per-issue display of total sale proceeds."
              ]
            },
            {
              date: "2026-02-11",
              title: "Initial launch",
              points: [
                "Built a searchable site from historical Transport Department auction PDFs.",
                "Supports single/double-line plate search, amount display, and original PDF verification links."
              ]
            }
          ]
        },
      };

      const params = new URLSearchParams(location.search);
      const lang = params.get("lang") === "en" ? "en" : "zh";
      const t = I18N[lang];

      document.documentElement.lang = lang === "en" ? "en" : "zh-HK";
      document.title = t.pageTitle;
      document.getElementById("title").textContent = t.title;
      const items = [
        ...releaseNotes.map(({ id, date, prs, [lang]: translation }) => ({ id, date, prs, ...translation })),
        ...t.items
      ];
      document.getElementById("updated").textContent = t.updated(items[0].date);
      const backLink = document.getElementById("backLink");
      backLink.textContent = t.back;
      backLink.href = `./index.html?lang=${lang}`;

      const github = "https://github.com/heathermhuang/platehk";
      const entryMarkup = (item) => `
          <section class="entry"${item.id ? ` id="${item.id}"` : ""}>
            <h3>${item.date} · ${item.title}</h3>
            <ul>${item.points.map((p) => `<li>${p}</li>`).join("")}</ul>
            ${item.prs ? `<p class="meta">${t.sourceLabel} · ${item.prs.map((number) =>
              `<a href="${github}/pull/${number}">#${number}</a>`
            ).join(" · ")}</p>` : ""}
          </section>`;
      const entries = document.getElementById("entries");
      const recent = items.slice(0, 8);
      const archived = items.slice(8);
      entries.innerHTML = `
        <div class="changelog-current">
          <p>${t.currentNote} <a href="${github}/releases">${t.releaseLinks}</a></p>
          <div class="info-live-status" id="changelogStatus" aria-live="polite">
            <div><strong>${t.statusLoading}</strong></div>
          </div>
        </div>
        ${recent.map(entryMarkup).join("")}
        ${archived.length ? `<details class="changelog-archive"><summary>${t.archiveLabel(archived.length)}</summary>${archived.map(entryMarkup).join("")}</details>` : ""}`;

      if (location.hash) {
        const linkedEntry = document.getElementById(location.hash.slice(1));
        const archive = linkedEntry?.closest("details");
        if (archive) archive.open = true;
        linkedEntry?.scrollIntoView();
      }

      async function renderStatus() {
        const status = document.getElementById("changelogStatus");
        try {
          const response = await fetch("./data/audit.json", { cache: "no-store" });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const audit = await response.json();
          const summaries = Object.values(audit.summary || {});
          const sourceRows = summaries.reduce((sum, item) => sum + Number(item.rows_total || 0), 0);
          const pdfTotal = summaries.reduce((sum, item) => sum + Number(item.pdf_total || 0), 0);
          const pdfOk = summaries.reduce((sum, item) => sum + Number(item.pdf_ok || 0), 0);
          const values = [audit.generated_at || "—", sourceRows.toLocaleString("en-US"), `${pdfOk.toLocaleString("en-US")} / ${pdfTotal.toLocaleString("en-US")}`];
          status.innerHTML = t.statusLabels.map((label, index) => `<div><span>${label}</span><strong>${values[index]}</strong></div>`).join("");
        } catch {
          status.innerHTML = `<div><strong>${t.statusError}</strong></div>`;
        }
      }
      renderStatus();
