# 策略單與前景提醒驗收紀錄

## P3 六項缺陷複驗（2026-12-28 UTC）

**B01–B06 全數通過本機獨立複驗。** 修正前在 `0f328a0` 重現原先的六項失敗。從該版本建立乾淨副本並套用修補檔，核對 Git 檔案樹與 `7065005` 一致。上輪驗收腳本與手機腳本均逐位元比對，原斷言未改動。新增情境使用獨立測試檔。所有改價均透過模擬傳輸，正式環境仍只提供預覽。

| 項目 | 修正與重現結果 | 涉及檔案 |
|---|---|---|
| B01 現價精度 | 基準 110.000007，跌 5% 得 104.50000665，現價 104.500006 判為已達標。另測上漲、精確等價、未達標、超出可提交精度及確認前穿價。 | strategy-valuation.js、strategy-reference.js、strategy-feed.js、strategy.js、strategy-execution.js |
| B02 交易所 | XNYS:NVDA 配上 NMS 行情，保留每股 100 USD，狀態 UNKNOWN，不顯示折價或上行。另測正確市場、混合自選、串流、提前收盤及缺交易所的舊紀錄。 | equities.js、YahooTick.java、strategy-reference.js、strategy-feed.js、strategy-monitor.js、strategy-store.js |
| B03 歷史限流 | 429 回傳 `rate_limit` 與可重試時間。等待 90 秒的測試在期限內只有一次請求，期限過後恢復。另驗 120 秒與無指定期限的回覆。 | quotes.js、strategy-feed.js、strategy-monitor.js、strategy-monitor-view.js |
| B04 排隊穿價 | 從 125 跌至 99，目標 104.5，零 PATCH。等價、舊時間、非美元、缺報價、同步中及最後查單期間穿價也拒絕。 | strategy-reference.js、strategy-update.js、strategy-execution.js |
| B05 排隊部分成交 | 等待後第三次查單看到剩餘 12／25 USDC，零 PATCH。第二頁委託、時間戳未變而少一個最小單位、缺列、重複或查單失敗均驗證。 | trade-core.js、jupiter.js、strategy-execution.js、strategy-update.js |
| B06 未送出保留紀錄 | 傳輸前撤權清除本次保留，並行撤權與暫停仍在。交付後逾時仍留鎖，重啟先查單。合格對照組只改一次觸發價。 | strategy-execution.js、trade-core.js、jupiter.js |

### 複驗命令與結果

- UTC 與 Asia/Taipei 分別執行 `node --test --test-concurrency=2 tests/*.test.mjs`，各 573／573，無略過。新增 17 項，包含 `tests/strategy-valuation.test.mjs` 與 `tests/strategy-update.test.mjs` 的精度、交易所、冷卻、狀態競爭及鎖定檢查。另更新 `tests/native/YahooTickTest.java` 與 `tests/strategy-ui.cjs` 的交易所驗證及行情資料。
- 另附的驗收包使用 `P3_REPO` 指向乾淨副本。在包內分別執行 `node --test --test-reporter=spec original/independent.test.mjs` 和 `node --test --test-reporter=spec extra.test.mjs`。兩個時區各通過 19／19 和 14／14，與專案測試分開計算。
- `node original/mobile.cjs` 及 `node extra-mobile.cjs` 通過 393 px 繁中、320 px 英文。策略、發行商、組合、交易四套既有瀏覽器測試及 `tests/native/run.sh` 均通過。原生測試含選用的 StockSocket。
- `./gradlew assembleRelease lintRelease --offline --no-daemon --max-workers 2` 成功。lint 為 0 錯誤、1 項既有警告，位於 `StockSocket.java:127`。未簽署 APK 通過 `python3 .github/check-direct.py build/outputs/apk/release/Luma-release-unsigned.apk`。全部 97 個資產（含 84 個 JS）與副本一致。

未使用實機、真實登入、簽署或資金。未重新查詢正式行情或變更供應商資格。伺服器端條件式寫入保障仍待確認，詳見[送出檢查](strategy-audit.md)。未啟動 P4。

## P3 初次交付報告（2026-12-27 UTC，以下為修正前紀錄）

**部分完成。** 自選美股可儲存每股試算，股息與歷史報酬可在前景重算。14 種估值公式均有正常及拒絕測試。公開資料尚不能證明持續交易資格，正式環境不開放股票代幣策略或自動改價。有效授權下的單次價格更新只在 mock adapter 驗證。全程未送主網交易、未動用資金、未真實簽署，沒有推送或合併 main。

初始 `origin` 為 `https://github.com/togekk39/Wallet-Balance.git`，`work` 位於 `e0f2aa86391c2a3462f15d303fa37a03c8094888`，工作樹乾淨。工作區與專案無適用的 AGENTS.md。核對 [PR #26](https://github.com/togekk39/Wallet-Balance/pull/26) 已合併，抓取 main 後以 `ba920c060842cb115af84f6d75cb3ca90ad1299c` 建立本機 `codex/p3-dynamic-valuation`。先核對三份策略文件及實際呼叫路徑，再重跑基線。下方 P0–P2 紀錄只作歷史參照。

### 能力與限制

| 標的與條件 | 可試算及提醒 | 可提交或更新 |
|---|---|---|
| 自選美股，XNAS、XNYS、ARCX、XASE | 美元每股 14 種固定試算。手填不推送提醒。Nasdaq 正常季配股息、Yahoo 有效歷史可設前景提醒。 | 股票代幣缺可靠對應及資格。禁止綁到其他加密資產，建單和改價均為零。 |
| SOL、JUP、WBTC | 全天 UTC 的 24h、7d、30d，有效樣本才比較。SOL 可搭配個人 CryptoCompare 金鑰使用日線。 | 只限各自對 USDC 的既有策略交易範圍。可明確採用未達門檻的價格另建短效固定單，沿用原核對及逐筆簽署。無持續滾動委託或自動續期。 |
| 既有普通固定價格單 | 同資產、同方向的動態經過時間提醒可對照舊價與新價，資料或資格不足時顯示原因。 | 正式環境僅預覽。模擬具有效授權、未成交且仍有效的普通單可經 riskGuard 修改觸發價。DCA、移動、保護單、另建固定換算單均不可自動改價。 |
| 共識修訂、營收與盈餘事件 | 已驗相同來源、期間、幣別、口徑的兩個共識快照差值。沒有正式事件來源，不顯示臆測結果。 | 僅保留能力狀態。P2 情緒、錯誤定價與論點條件仍全面唯讀。 |

**資料抽查**　讀取 Nasdaq 的 NVDA summary 和 dividends 原始回覆，公告日 2026-11-17，輸入假設目標殖利率 2%，年化每股 1 USD 得 50 USD。公開資料用於試算，不以 fixture 代替供應商。Yahoo 抽查遇 429，盤中、休市及提前收盤以固定時鐘測試。未驗證所有代號可用性。詳見[資料來源、年齡及 Jupiter 契約](strategy-audit.md)。

**操作重現**　在「建立策略 → 估值」選自選美股和上市交易所，選 TTM、填有效截至日、稀釋 EPS 5、20 倍，固定試算得 100 USD。存檔、重開、刷新市價仍是 100。另存副本將 EPS 改 6 得 120。要看拒絕改價，在模擬 SOL 跌至 100 的普通單旁選同向滾動 7 日提醒，基準 110、幅度 5%，按「核對改價範圍」可見 100 → 104.5。無來源與帳戶資格時沒有授權按鈕，市價等於 104.5 時另告知可能立即成交。詳見[完整操作及手機畫面](strategies.md)。

### 實際檔案

以下 JavaScript 檔位於 `app/src/main/assets/`，Java 檔位於 `app/src/main/java/app/luma/wallet/`。

| 路徑 | 本次變更 |
|---|---|
| strategy-valuation.js、strategy-returns.js、stock-session.js | 精確分數、估值、價差、FX／股數、交易日曆、歷史取樣與收盤事件。 |
| strategy-monitor.js、strategy-feed.js、quotes.js、strategy-reference.js | 快照核對、冷卻、來源合併、歷史查詢、現價與收盤價。 |
| app.js、trading.js、strategy-desk.js、strategy-view.js、strategy-monitor-view.js | 啟動及回前景、編輯與保存、雙語預覽、暫停／恢復、改價範圍與阻擋訊息。 |
| strategy.js、strategy-store.js | 沿用 evaluate、compile、ForegroundCoordinator，資料槽 v3、版本競爭、歸檔與週期識別。 |
| strategy-update.js、strategy-execution.js、jupiter.js、trade-core.js | 有限授權、riskGuard、預存保護、更新前查單、限流後重驗與持久化鎖。 |
| MainActivity.java、Markets.java | 前景生命週期、報價權限、限定 Nasdaq 操作與 PATCH 前景檢查。 |
| tests/strategy-valuation.test.mjs、tests/strategy-update.test.mjs、tests/strategy-ui.cjs、tests/native/MarketsTest.java | 下表 V、E、U3 及原生權限測試。 |
| docs/strategies.md、docs/strategy-audit.md、docs/strategy-verification.md | 操作、來源、契約與驗收。三張 Chromium 截圖為 docs/screens/strategy-valuation.png、strategy-rolling.png、strategy-edit-blocked.png。 |

### 本次命令與結果

在專案根目錄執行。Node 24.22.3、Playwright 1.62.1、Chromium、OpenJDK 21、Android SDK 35、Build Tools 35.0.0、Gradle Wrapper 8.11.1。原生測試設定 `ANDROID_JSON_JAR` 指向 Android 相容 org.json，`STOCK_SOCKET_CLASSPATH` 含 OkHttp 4.12.0、Okio 3.6.0、Kotlin stdlib 1.9.10。

| 檢查 | 觀察結果 |
|---|---|
| 變更前 `TZ=UTC node --test tests/*.test.mjs` | 517／517 通過。 |
| 變更後 `TZ=UTC node --test tests/*.test.mjs`、`TZ=Asia/Taipei node --test tests/*.test.mjs` | 兩個時區各 556／556，無略過。涵蓋價格單、預存、查單、報價、P2 唯讀、夏令時間和 P3。 |
| `node --test tests/strategy-valuation.test.mjs tests/strategy-update.test.mjs` | V 22、E 17。初測曾發現報價使用系統時間，改為共用注入時鐘。末次修訂日期顯示、撤權及空快照阻擋後，以 UTC、Asia/Taipei 各驗 39／39。 |
| `CHROMIUM=/usr/bin/chromium node tests/strategy-ui.cjs` | U3 通過。393 px 繁中、320 px 英文，模擬 bridge、錢包與資料。驗證建立、重開、改價、資料缺漏、固定空快照拒存、刷新、暫停、獨立固定草稿、改價遭拒、無水平溢出。交易及簽署呼叫為零。繁中畫面另設定 SCREENS 匯出。 |
| `node tests/issuer-tracking.cjs`、`node tests/basket-ui.cjs`、`node tests/trading-ui.cjs` | 使用相同 Chromium，三套通過。涵蓋發行商、組合、模擬錢包、預存與取消。 |
| `tests/native/run.sh` | 通過，含 73 項 Markets URL／權限、74 項 NodeReader、錢包審核、交易白名單、生命週期和選用 StockSocket。 |
| `./gradlew assembleRelease lintRelease --no-daemon --max-workers 3` | 成功。lint 0 錯誤、2 項既有警告，分別是 build.gradle 的 AGP 版本及 StockSocket.java:127 的 scheduleAtFixedRate。Gradle 無法初始化本機使用統計，未影響產物。 |
| `python3 .github/check-direct.py build/outputs/apk/release/Luma-release-unsigned.apk` | 通過。另以 Python zipfile 比對工作樹與 APK 內全部 84 個 JS 檔，內容相同。APK 未簽署。 |

### P3 驗收矩陣

下表均為虛構測試值。V、E 使用固定時鐘，E 透過真正的 Jupiter client 加上模擬傳輸層，計算呼叫次數與檢查請求內容。

| 案例 | 證據及結果 |
|---|---|
| 20 倍、EPS 5 → 6 | V、U3 通過。固定為 100，動態核驗快照為 120，保留兩版與原因。手填只可另存，無股票單。 |
| EPS 無效 | V 通過。零、負、未來、過期、期間、單位、幣別、調整或標的不符皆停。更正、同日重編、拆股與重大事項失效不被重抓清除。 |
| 全部估值方法 | V 對 14 個公式逐一測正例與反例。涵蓋 PEG 百分點、普通股息分母、EV 橋接、歷史正樣本、產業排除、同業及共識統計口徑。 |
| 參考 100、現價 80 | V 通過。折價 20%，上行 25%。 |
| FX 與拆股 | V 通過。100 EUR × 1.1 × 0.5 與 50 EUR × 1.1 × 1 均為 55 USD。核對反向匯率、過期和時間差。 |
| 代幣溢價 | V 通過。換算市價 50、報價 55 得 10%，超限保留每股試算並阻擋交易。合格數學換算也不授予下單資格。 |
| 週初與滾動 | V、E、U3 通過。固定 95、滾動 104.50，驗跨週、交易日與 168 小時、缺口、重複與未來樣本。獨立固定單有本期預算、週識別及效期上限。 |
| 美股日曆及晚到回應 | V、U3 與 strategy-reference.test.mjs 通過。正常時段、最近收盤、假日、提前收盤、夏令時間、切換與手改不覆寫，股票零送單。 |
| 合格普通單 | E 通過。PATCH 僅一次，只帶 single 及 104.5。並行修訂競爭僅一方成功，重開後查單確認，同價與同快照不重送。 |
| 阻擋改價 | E、U3 通過。價格穿越、累計或單次超限、部分或全部成交、過期、缺認證、排隊中撤權、換帳戶、餘額不足、DCA／保護／移動單均未自動更新。 |
| 逾時與背景 | E 通過。已發送未明保留 pending，已回覆保留 acknowledged，重開先查單，證據一致後 confirmed。沒有第二次 PATCH。 |
| AND／OR 混合 | E 及 sentiment.test.mjs 通過。遍歷含未命中分支的整棵樹，編譯為 M，既有價格授權不能解鎖。建立、改價、撤單、預存和簽名均為零。 |
| 遷移及離線 | V、E 與原策略回歸通過。v1／v2 保有原設定，無新增權限。離線保留上次成功時間、數值及 UNKNOWN 原因。舊單仍能查詢、管理。 |

**未驗範圍**　沒有真實資金、主網寫入、錢包簽署、實機 Keystore、第三方撮合與退款測試。沒有已核實的財報及共識訂閱、完整公司行動歷史、合格股票代幣映射、可保證的交易失效機制或公開客戶端商用授權。資料源、地區資格和法遵需在正式上線前另行確認。未啟動 P4。

## P0–P2 歷史驗收

本次範圍為 P0–P2。基線為 `origin/main` 的 `e0f2aa86391c2a3462f15d303fa37a03c8094888`。在 [Draft PR #26](https://github.com/togekk39/Wallet-Balance/pull/26) 的 `codex/luma-strategy-p0-p2` 分支修訂 `39bc5b1`，本機 `work` 的程式與測試提交為 `2a9f932939a3b6f4be8cac468dc6c6a92d9f33e6`。另以獨立提交更新說明與畫面。

**本輪離線反例均已通過。** [現況稽核](strategy-audit.md)列出 Jupiter V2 官方契約、授權要求和未核實事項。未進行真實交易、正式帳戶驗證、沙盒或實機測試。未啟用新資料來源、模型、自架服務或背景分析。

## 提交與技術決策

| 提交 | 實際變更 |
|---|---|
| P0 `c2b73d0` | docs/strategy-audit.md，生產程式未變。 |
| P1 `6cb804e` | strategy.js、strategy-store.js、strategy-execution.js、strategy-desk.js、strategy-view.js。沿用 trading.js、trade-core.js、trade-view.js、trading.css、jupiter.js、wallet-session.js 的交易確認流程。MainActivity.java、Vault.java 提供前景通知與加密版本控制。新增 tests/strategy.test.mjs、tests/strategy-ui.cjs，擴充 tests/trading-ui.cjs 與 .github/workflows/android-preview.yml。 |
| P2 `932d083` | sentiment.js、strategy-analysis.js、strategy-alerts.js 接入同一套 strategy.js、strategy-store.js、strategy-view.js、trading.css。測試在 tests/sentiment.test.mjs 及 tests/strategy-ui.cjs。未改 Jupiter adapter。 |
| P1 驗收補充 `64e2f0e` | strategy.js、strategy-view.js、tests/strategy.test.mjs、tests/strategy-ui.cjs 支援固定百分比區間與首期時限。 |
| 分批與 V2 修訂 `a8f8206` | 在原交易流程核對資金、條件、報價及名額。order-history.js 正規化狀態及事件。補上簽署前失敗復原、鏈上查證及唯讀歸檔。 |
| 情緒修訂 `2a9f932` | 依通道和版本管理快取與游標。撤回影響現行比較，重大事件檢查涵蓋時間，依有佐證的來源決定權重。 |
| 固定參考價 | strategy-reference.js 透過既有行情授權讀取美元快照。自選美股依 stock-session.js 的美東交易時段與最近收盤時間試算，未擴充可送單範圍。 |
| 使用與驗收文件 | README.md、docs/strategies.md、本紀錄及 docs/screens/strategy-*.png。 |

交易策略以精確整數字串儲存投入上限，BigInt 計算。每個固定計畫的整個有效期共用一次預算，階數或 DCA 期數固定，未授予重複扣款、續期、補款或動態更新權限。每筆送出前，重新檢查錢包、查單時間、剩餘預算、路由、餘額及有效期。策略識別碼、階次、同一裝置的 Vault 修訂號及簽署前的持久化保留紀錄共同防重。草稿清除、裝置遺失或跨裝置無法提供全球冪等保證。結果不明時不自動解鎖，查單頁數有限，詳見[使用指南](strategies.md)。

既有 profile、prices、baskets、舊版委託均不移轉。新增 strategies 槽。P1 的 v1 交易紀錄經驗證後以 v2 讀取，保留帳戶、預算、每階訂單 ID、確認時間、暫停狀態和修訂號，新增空的分析快取。舊版不接受情緒欄位。資料無法驗證時拒絕覆寫。API key、JWT 和簽署內容均不屬於策略 schema。

## 重現方式與結果

從 repo 根目錄執行。Node 24.22.3、OpenJDK 21、Android SDK 35、Build Tools 35.0.0、Gradle Wrapper 8.11.1、Playwright 與 Chromium。Android 原生測試需將 ANDROID_JSON_JAR 指向 Android 相容 org.json，本次也以 Gradle 解析的 OkHttp 4.12.0、Okio 3.6.0、Kotlin stdlib 2.1.0 設定 STOCK_SOCKET_CLASSPATH。瀏覽器請設定 CHROMIUM 指向安裝的執行檔。專案沒有獨立 JS 型別檢查腳本。表中為本機測試，未簽發或發布。

| 命令 | 結果與證據 |
|---|---|
| `TZ=UTC node --test tests/*.test.mjs` | 通過 517，失敗 0，跳過 0。修改前 474，P1 初次驗收 484。 |
| `TZ=Asia/Taipei node --test tests/*.test.mjs` | 通過 517，失敗 0，跳過 0。 |
| `node --test tests/strategy.test.mjs tests/sentiment.test.mjs` | 以下 K、S 測試共 33 項，亦收錄在完整套件內。 |
| `node --test tests/strategy-reference.test.mjs` | 7 項通過，涵蓋美元現價、來源與時間、失效報價、開盤與收盤、夏令時間、假日、提前收盤及查價取消。 |
| `tests/native/run.sh` | 通過，含交易白名單、權限、簽署者、同步、生命週期與選用 StockSocket。使用 Android 測試替身，未在實機測試 Keystore。 |
| `python3 tests/beta-plan.py` | 2 項通過。 |
| `node tests/issuer-tracking.cjs`、`node tests/basket-ui.cjs` | 通過，涵蓋發行商、持倉配置、跨頁及儲存。 |
| `node tests/trading-ui.cjs` | 通過。代號 W，模擬 MWA 和 Jupiter，確認重開後暫停狀態、主動登入 1 次、確認預存簽署 1 次、送單 1 次。 |
| `node tests/strategy-ui.cjs` | 通過。代號 U，393 px 繁中、320 px 英文，核對預填價格、手動覆寫、跨標的遲到回應、收盤試算、範本、超額阻擋、區間、草稿、能力提示、部分成交、唯讀歸檔及情緒資料不足，零交易或錢包請求。可設 SCREENS 取得[畫面](strategies.md)。 |
| `node tests/languages.cjs` | 通過，既有 23 種語言切換與離線重載。交易介面沿用繁中與英文 fallback，未新增其他翻譯。 |
| `./gradlew assembleRelease lintRelease --offline --no-daemon --max-workers=4` | 通過，未簽署 release。lint 有 0 錯誤、2 項警告，分別為既有 AGP 版本及 StockSocket 的 scheduleAtFixedRate。 |
| `python3 .github/check-direct.py build/outputs/apk/release/Luma-release-unsigned.apk` | 通過，APK 仍禁止 WebView 直接連線及錢包 relay。 |
| `git diff --check` | 通過。 |

## 原驗收反例複驗

以未修改的獨立驗收程式重跑，另將反例整理成下列專案測試。只使用固定資料、本機簽署替身及模擬 RPC。官方文件可讀取，未呼叫正式交易服務。

| 範圍 | 結果 | 專案重現 |
|---|---|---|
| 風控及情緒邊界 | 26/26 通過。正常分批可繼續，前階預存或觸發價不符時停止。報價過時或費用變動不會簽署。 | K5、K10–K15、S14–S18 |
| 預存與簽署 | 10/10 通過。一般案例人工確認一次，延遲餘額 21 秒和簽署前改費均為零簽署、零 POST。 | K10、K15、J3、W |
| Trigger V2 | 模擬 60 次交換，涵蓋 16/18 個操作。請求與回應結構符合 2.0.0 版 OpenAPI。未使用 logout-all 和依 ID 取得 DCA 歷史。 | J、J1–J3、[官方查核](strategy-audit.md) |
| 狀態和名額 | 26/26 組狀態、10/10 組建立及名額、3/3 組分批對帳通過。部分成交、跳期和退款事件能在策略與委託頁辨識。 | K11–K14、J3、U |
| 證據邊界 | 仍須確認帳戶、地區、各 mint、代幣擴充例外、費用、實際成交及退款。未取得商用或轉散布許可的資料不引入分析。 | [資料授權邊界](strategy-audit.md#其他來源的使用邊界) |

## 分析品質與權限

事件時間以 UTC 毫秒表示。取 7 或 30 個連續 24 小時，左閉右開，限當時已發布、可取得且在分析時已讀到的資料。新聞、官方、分析師評論、社群與產業各自計算。先以標的、通道、事件編號、原始刊載編號、內容雜湊及更正連結合併，採最新修訂，保留原始發布時間。撤回、未查證、價格重述、混合方向及警告標記不能直接計分。每批上限 256 筆，保留窗口最多 90 日。各通道獨立維護快取與游標，失敗通道不前進。版本變更時只由新版觀測重建比較基準。舊快照不回填後來才發布的事實，現行比較會排除已知撤回或被新修訂取代的證據。事件、游標、快照與提醒紀錄共用一次已驗證寫入。

方法 `relevance-decay-v2` 從有引用證據的來源依層級選主來源，同級依來源 ID 排序。採來源權重 3／2／1（官方、授權媒體、社群），重要度 3／2／1，直接相關 1、間接 0.5，較近半窗 1、較早半窗 0.5。每個獨立事件只計一次，最高權重 9。正、平、負方向分別為 1、0、−1，分數等於 50 乘以「1 加上方向的加權平均」。獨立樣本至少 2，涵蓋率至少 80%，刷新未滿 24 小時，窗口要完整且無未解衝突。社群另要求足夠的不同來源。兩個相鄰等長窗口的模型、來源、方法及門檻都要一致，才比較差值或越界。這些都是測試規則，未經績效校準。

S11 對交易 adapter 及錢包設置監測。自動分析、資料撤回、重入、重新啟動與寫入失敗過程中，**建立 0、PATCH 0、撤單 0、預存 0、簽署 0**。W 的簽署來自另一條由使用者明確操作的模擬交易路徑。分析程式不提供交易草稿。沒有合法真實情緒來源時，正式介面只呈現資料不足。

## 測試索引

K 與 S 分別對應 `tests/strategy.test.mjs`、`tests/sentiment.test.mjs`，均由上方 Node 命令執行。J、J1–J3 為 `tests/trading.test.mjs` 的 Jupiter V2、V2 craft、V2 edits、分頁與兩步提款測試，B 為 `tests/basket-orders.test.mjs` 的固定 DCA 預算測試。U、W 對應上方瀏覽器命令。表內通過限於列出的程式和測試範圍。

| 代號 | 測試名稱 |
|---|---|
| K1 | fixed USD snapshot and return on cost preserve exact percentage and UTC period expiry |
| K2 | native single, OCO, OTOCO, trailing directions, time and conditional DCA preserve parameters |
| K3 | ladder uses bounded atomic inputs and rejects unsupported actions, mints and hidden fields |
| K4 | three valued AND/OR preserve all children, cannot compile a partial strategy |
| K5 | pre-deposit guard binds explicit consent, current account, full budget, fresh quote and synced order |
| K6 | partial fills, missed DCA rounds, cancellation and withdrawal stay distinct |
| K7 | Jupiter 401 refreshes a history read once and never replays a write |
| K8 | foreground work coalesces, is invalidated on pause and can resume without replay |
| K9 | encrypted store contract is strict and stale pages cannot overwrite an approval |
| K10 | review rechecks route, refuses concurrent writes, handles rejection, and persists timeout before restart |
| S1 | independent scores, exact weights, neutral vs silence, 7 and 30 UTC days |
| S2 | identity, claim kind and quality exclude rumors, price narratives, warnings, unsupported language and future facts |
| S3 | source and content aliases count once, contradictions, spam and retractions invalidate evidence |
| S4 | versioned schema rejects URLs, HTML, unauthorized excerpts, invented numbers and injected capabilities |
| S5 | adjacent windows support delta, crossing and hysteresis, block incompatible or interrupted methods |
| S6 | point-in-time candidate distinguishes 20% discount from 25% upside and market stress, never implies a trade |
| S7 | material risk wins over optimism, bad assumptions or a fresh announcement never justify undervaluation |
| S8 | thesis invalidation requires an explicit breached rule, same period and verified evidence |
| S9 | all analysis branches force M, even a skipped OR, with independent hard gaps and no authorization inheritance |
| S10 | v1 migration keeps order IDs, paused state, approvals and budgets without enabling analysis |
| S11 | cursor and alert commit together, restart deduplicates, withdrawal invalidates, no adapter writes or signatures |
| S12 | compound evidence fixtures require verified fields and use the entire alert tree |
| S13 | multi-window snapshots stay separate, cooldown survives a reversal and incomplete coverage cannot advance the cursor |
| K11 | each preceding ladder order must agree with approved input, pair, trigger and limits |
| K12 | status refresh pages through history and persists only validated lifecycle evidence |
| K13 | manual recovery needs finality and one matching successful deposit. Missing evidence never retries |
| K14 | provider state covers the V2 price and DCA lifecycle without confusing cancellation and refund |
| K15 | slow balance and an expired quote both stop before a wallet request |
| S14 | changing source version discards stale observations before computing a crossing |
| S15 | a later withdrawal invalidates a comparison without inserting future facts in historical scores |
| S16 | a failed social window keeps its cursor and cannot suppress a news-only notification |
| S17 | a newly calculated score cannot cover a material event after its window end |
| S18 | primary evidence is chosen by cited source tier regardless of reference order |
| J1 | Trigger requires a configured personal API key before a login continuation |
| J2 | Trigger mint checks flag transfer hooks and transfer fees independently of scaled amounts |
| J3 | DCA checks the whole wallet at review and again before signing. A fee change is provably unsigned |

## 第 2 節條件與能力

N 為 Jupiter 原生，C 為固定換算，F 為前景更新，M 為前景提醒，X 為不支援。未到期列的方式是規格目標，程式沒有可提交的委託。下表的「編譯」指 strategy.js 的 createStrategy、compile 與 jupiter.js 的 triggerTerms。「狀態」指 strategy-store.js 的 reconcile、order-history.js 的 providerState 及 trade-view.js。「風控」指 strategy-execution.js 的 riskGuard 與 prepareStrategy。每筆皆有各自的金庫核對和人工授權，M 不會產生委託。

| 章節與項目 | 階段／方式 | 程式與測試 | 結果及邊界 |
|---|---|---|---|
| 2.1 限價買賣 | P1 N | 編譯 K2、J | 通過美元觸發。V1 精確比率另保留。 |
| 2.1 突破買、跌破賣 | P1 N | 編譯 K2 | 通過雙向條件。 |
| 2.1 定價加減碼 | P1 N | 編譯 K2、風控 K5 | 通過固定輸入。 |
| 2.1 設定價漲跌幅 | P1 C | 編譯 K1、strategy-reference.test.mjs、U、W | 通過美元現價預填、手動改價、固定快照與美股收盤試算。 |
| 2.1 成本報酬 | P1 C | 編譯 K1 | 通過手動平均成本，未自動匹配批次。 |
| 2.1 目標損益金額 | P1 C | strategy-view.js、U | 通過未支援提示。缺指定部位變動與費用證據。 |
| 2.1 保本價 | P1 C | strategy-view.js、U | 通過未支援提示。缺可驗證的總費用。 |
| 2.1 目標市值 | P1 C | strategy-view.js、U | 通過未支援提示。缺明確流通量來源。 |
| 2.1 FDV | P1 C | strategy-view.js、U | 通過未支援提示。缺稀釋供給口徑。 |
| 2.1 到期、退回資金 | P1 N | 編譯、狀態 K1、K6、J | 通過本機到期及模擬狀態，鏈上退款未測。 |
| 2.1 指定時刻一次交易 | P1 M | strategy-view.js、U | 通過未支援提示。無定時執行入口。 |
| 2.1 限交易時段 | P3 F/M | stock-session.js、V | 前景比較按正常時段，無法限制第三方已掛單。 |
| 2.1 滑價 | P1 N | 編譯、風控 K3、K5、J | 通過價格單檢查，DCA 由 Jupiter 決定。 |
| 2.2 固定停利或停損 | P1 N | 編譯 K2、J | 通過 single。 |
| 2.2 移動賣出 | P1 N | 編譯 K2 | 通過 inputMint、below。 |
| 2.2 移動買入 | P1 N | 編譯 K2 | 通過 outputMint、above。 |
| 2.2 分段停利 | P1 C | 編譯 K3、K5、U | 通過階梯預算，實際成交未測。 |
| 2.2 分段停損 | P1 C | 編譯 K3、K5、U | 通過獨立下跌門檻與上限。 |
| 2.2 OCO | P1 N | 編譯 K2、J | 通過賣出方向與價序。 |
| 2.2 OTOCO | P1 N | 編譯 K2、J | 通過父單與固定子單欄位，未測實際啟用。 |
| 2.2 依真實進場成本退出 | X | 無 | 需可核實的實際成交記錄，本次未開放。 |
| 2.2 移動與連動組合 | P1 X | 編譯 K2、K3 | 不適用，trailing 僅 single。 |
| 2.2 單輪進出 | P1 N | 編譯 K2、J | 通過 OTOCO 參數。 |
| 2.2 多輪反手 | P1 X | 編譯 K3 | 不適用，未允許自動反手。 |
| 2.3 固定買入 | P1 N | 編譯 K2、J、W | 通過有限期數和總額。 |
| 2.3 固定賣出 | P1 N | 編譯 K2、J | 通過固定輸入架構，恆定美元賣出額未支援。 |
| 2.3 雙邊價格 DCA | P1 N | 編譯 K2 | 通過 price_conditional。 |
| 2.3 只有上限 | P1 N | 編譯 K2 | 通過。 |
| 2.3 只有下限 | P1 N | 編譯 K2 | 通過。 |
| 2.3 固定百分比 DCA | P1 C | 編譯 K2、U | 通過，100 美元的 −5% 與 10% 產生 95、110。 |
| 2.3 區間外跳期 | P1 N | 狀態 K6、K14、J3 | 通過跳期回報與累計期數的模擬，真實排程未測。 |
| 2.3 固定階梯 | P1 C | 編譯、風控 K3、K5、U | 通過 2–8 筆同向分批。 |
| 2.3 金字塔 | P1 C | 編譯 K3、U | 通過自訂各階數量，不重複加倍。 |
| 2.3 等額分時 | P1 N | 編譯 K2 | 通過固定 DCA 期數及間隔，沒有 TWAP 成交保證。 |
| 2.3 動態 DCA | X | E | 不改 DCA 金額，不撤單重建。 |
| 2.3 多資產固定 DCA | P1 C | basket-orders.js B、W | 通過既有組合路徑。 |
| 2.3 無限補款 | P1 X | 編譯 K2、K3 | 不適用，拒絕額外欄位及無限預算。 |
| 2.3 VWAP | P1 X | 無 | 不適用，無成交量下單引擎。 |
| 2.3 一次性網格 | P1 C | strategy-view.js、U | 通過未支援提示。單向階梯可用，未開放雙向一次性網格。 |
| 2.3 循環網格 | P1 X | 編譯 K3 | 不適用，拒絕 repeat。 |
| 2.4 今開、昨收、週月開盤 | P3 F/M、另建 C | strategy-returns.js、V、E、U3 | 美股與 SOL 有完整資料時才計算，SOL 日線須個人金鑰。 |
| 2.4 週跌幅 | P3 F/M、另建 C | strategy-returns.js、V、E、U3 | 固定週初與滾動 168 小時分開，另建單需簽署。 |
| 2.4 歷史高低點 | P3 F/M、另建 C | strategy-returns.js、V、E、U3 | 僅固定已完成的 N 日極值，缺任一資料即停。 |
| 2.4 滾動報酬 | P3 F/M、另建 C | strategy-returns.js、V、E、U3 | 24／168／720 小時與美股 N 交易日，缺口不補。 |
| 2.4 週期重設 | P3 F/M | strategy-returns.js、V、E、U3 | 前景重算進入新週期，舊固定單到期即止。 |
| 2.4 連續日及收盤事件 | P3 F/M | strategy-returns.js、V、E、U3 | 逐一核對收盤序列，僅提醒。 |
| 2.4 盤中高低點反轉 | P3 F/M | strategy-returns.js、V、E、U3 | 美股正常時段完整分鐘線只供提醒。P1 原生移動單從建單後計。 |
| 2.4 每週限制次數 | P3 F/M、另建 C | strategy-returns.js、V、E、U3 | 同提醒每個 UTC 週限一次獨立固定草稿或單，需明確確認及簽署。 |
| 2.5 指定支撐／壓力位突破 | P7 C | 無 | 尚未到期，需可核驗的技術資料。 |
| 2.5 Fibonacci 回撤價位 | P7 C | 無 | 尚未到期，需可核驗的技術資料。 |
| 2.5 ATR 固定停損距離 | P7 C | 無 | 尚未到期，需可核驗的技術資料。 |
| 2.5 動態 ATR 停損／波動調整 | P7 F | 無 | 尚未到期，需可核驗的技術資料。 |
| 2.5 SMA／MA、EMA 突破或跌破 | P7 F/M | 無 | 尚未到期，需可核驗的技術資料。 |
| 2.5 布林通道上下軌 | P7 F/M | 無 | 尚未到期，需可核驗的技術資料。 |
| 2.5 RSI 超買／超賣 | P7 M | 無 | 尚未到期，需可核驗的技術資料。 |
| 2.5 MACD 交叉 | P7 M | 無 | 尚未到期，需可核驗的技術資料。 |
| 2.5 黃金／死亡交叉 | P7 M | 無 | 尚未到期，需可核驗的技術資料。 |
| 2.5 成交量突破 | P7 M | 無 | 尚未到期，需可核驗的技術資料。 |
| 2.5 K 線型態 | P7 M | 無 | 尚未到期，需可核驗的技術資料。 |
| 2.5 多指標組合 AND／OR | P7 M | 無 | 尚未到期，需可核驗的技術資料。 |
| 2.5 跨資產相關、配對交易、跨交易所套利、跨鏈套利 | P7 X | 無 | 不適用，不實作自動套利。 |
| 2.6 Trailing P/E（TTM） | P3 M | strategy-valuation.js、V | 每股試算通過。正 TTM 稀釋 EPS，已驗固定及模擬更新。 |
| 2.6 Forward P/E | P3 M | strategy-valuation.js、V | 每股試算通過。FY1、NTM 正預估 EPS 分開。 |
| 2.6 P/S | P3 M | strategy-valuation.js、V | 每股試算通過。正每股營收乘倍數。 |
| 2.6 P/B | P3 M | strategy-valuation.js、V | 每股試算通過。最近一季正每股淨值。 |
| 2.6 P/FCF | P3 M | strategy-valuation.js、V | 每股試算通過。正每股自由現金流，拒負值。 |
| 2.6 股息殖利率 | P3 F/M | strategy-feed.js、V、U3 | Nasdaq 正常季配股息與手填試算。停配、特別股息、過期或無法核實時停止。 |
| 2.6 PEG | P3 M | strategy-valuation.js、V | 每股試算通過。驗成長率來源、期間及百分點。 |
| 2.6 EV/EBITDA | P3 M | strategy-valuation.js、V | 每股試算通過。同期間橋接到普通股價值後除稀釋股數。 |
| 2.6 目標股權市值 | P3 M | strategy-valuation.js、V | 每股試算通過。只使用公司股數。 |
| 2.6 分析師共識目標價折價幅度 | P3 M | strategy-valuation.js、V | 每股試算通過。12M 均值、中位數、高低值明確。 |
| 2.6 DCF 內在價值折價／安全邊際 | P3 M | strategy-valuation.js、V | 每股試算通過。保存模型假設及使用者提供的內在價值。 |
| 2.6 低於歷史平均／中位數本益比 | P3 M | strategy-valuation.js、V | 每股試算通過。正樣本、年數與統計口徑。 |
| 2.6 低於產業平均估值 | P3 M | strategy-valuation.js、V | 每股試算通過。限同口徑 P/E，保留產業、成員、異常值規則。 |
| 2.6 低於特定競爭對手的即時估值 | P3 M | strategy-valuation.js、V | 每股試算通過。手填同業 TTM EPS、近期報價與時間，無跨資產原生單。 |
| 2.6 市場共識目標價變化 | P3／P4 M | consensusChange、V | 同口徑前後值比較通過，缺已授權的正式修訂來源。 |
| 2.6 營收年增率、利潤率、FCF 轉正、EPS 上修、財報優於預期 | P4 M | strategy-view.js | 明示事件來源未支援，不換算為固定價格。 |
| 2.7 指定券商／分析師上修或下修目標價 | P4 M | 無 | 尚未到期，缺同口徑修訂資料。 |
| 2.7 七天內 N 家獨立券商上修／下修目標價 | P4 M | 無 | 尚未到期，缺同口徑修訂資料。 |
| 2.7 同一分析師新舊目標價變化超過 X% | P4 M | 無 | 尚未到期，缺同口徑修訂資料。 |
| 2.7 一段期間的平均修正幅度超過 X% | P4 M | 無 | 尚未到期，缺同口徑修訂資料。 |
| 2.7 共識平均／中位數目標價上修／下修 X% | P4 M | 無 | 尚未到期，缺同口徑修訂資料。 |
| 2.7 目前股價相對共識目標價折價超過 X% | P4 C/F | 無 | 尚未到期，缺同口徑修訂資料。 |
| 2.7 升評／降評、買進／持有／賣出評級變動 | P4 M | 無 | 尚未到期，缺同口徑修訂資料。 |
| 2.7 多家機構調升／調降評級 | P4 M | 無 | 尚未到期，缺同口徑修訂資料。 |
| 2.7 分析師上修／下修 EPS、營收或盈利預測 | P4 M | 無 | 尚未到期，缺同口徑修訂資料。 |
| 2.7 目標價上修且股價仍低於新的估值門檻 | P4 M | 無 | 尚未到期，缺同口徑修訂資料。 |
| 2.7 新目標價自動變成已授權限價單的基準 | P4 F | 無 | 尚未到期，缺同口徑修訂資料。 |
| 2.8 財報對共識、利潤率與現金流 | P4 M | 無 | 尚未到期，需有授權且可核對的事件。 |
| 2.8 財測、訂單、產品、產能與客戶 | P4 M | 無 | 尚未到期，需有授權且可核對的事件。 |
| 2.8 回購、股息、拆股、稀釋與併購 | P4 M | 無 | 尚未到期，需有授權且可核對的事件。 |
| 2.8 監管、政策、供需與事故 | P4 M | 無 | 尚未到期，需有授權且可核對的事件。 |
| 2.8 新聞方向與公司公告 | P2 M | sentiment.js S1–S5、S9 | 通過固定事件規則，真實資料待 P4–P6。 |
| 2.8 來源數、時窗、閾值與 AND/OR | P2 M | sentiment.js S1–S5、S9 | 通過固定事件規則，真實資料待 P4–P6。 |
| 2.8 多機構修訂和折價複合條件 | P4 M | 無 | 尚未到期，需有授權且可核對的事件。 |
| 2.8 事件來源與 AI 證據 | P6 M | 無 | 尚未到期，需有授權且可核對的事件。 |
| 2.9 多資產分配固定 DCA 金額 | P1 C | basket-orders.js B、W | 通過逐筆確認。 |
| 2.9 單一持倉價格／估值加碼 | P7 C/F | 無 | 尚未到期，需組合及鏈別資料。 |
| 2.9 股票、產業或整個 Pie 七日漲跌達 X% | P7 M | 無 | 尚未到期，需組合及鏈別資料。 |
| 2.9 配置偏離目標權重 X% 時再平衡 | P7 M | 無 | 尚未到期，需組合及鏈別資料。 |
| 2.9 定期再平衡、優先買入低權重資產 | P7 M | 無 | 尚未到期，需組合及鏈別資料。 |
| 2.9 根據波動率或風險上限調整權重 | P7 M | 無 | 尚未到期，需組合及鏈別資料。 |
| 2.9 投資組合整體停利／停損 | P7 M | 無 | 尚未到期，需組合及鏈別資料。 |
| 2.9 跨鏈資產再平衡 | P7 M/X | 無 | 尚未到期，需組合及鏈別資料。 |
| 2.9 價格區間及預算上限的多資產策略 | P7 C/M | 無 | 尚未到期，需組合及鏈別資料。 |
| 2.9 以非美元貨幣設定報酬／目標 | P7 C/F | 無 | 尚未到期，需組合及鏈別資料。 |

## 第 14 節提醒與複合策略

判斷程式為 sentiment.js 的 manualResult、strategy-analysis.js 的 structuredResult、strategy.js 的 evaluate／compile 及 strategy-alerts.js 的 reviewAlert。以下通過限於 P2 固定資料規則。欄位仍未接入正式資料，模板沒有可送單按鈕。

| 章節與條件 | 階段／方式 | 測試 | 結果與證據 |
|---|---|---|---|
| 14.1 sentiment.score | P2 M | S1、S2 | 通過，缺資料保留 null。 |
| 14.1 sentiment.delta | P2 M | S5 | 通過同口徑差值。 |
| 14.1 sentiment.crossing | P2 M | S5、S13 | 通過連續雙窗、遲滯及冷卻。 |
| 14.1 sentiment.disagreement | P2 M | S5 | 通過雙通道缺漏檢查。 |
| 14.1 sentiment.event | P2 M | S3、S5 | 通過獨立事件數與時效。 |
| 14.1 analyst.revision | P2 M | S12 | 通過結構化前後證據介面，P4 才會取得真實資料。 |
| 14.1 fundamental.trend | P2 M | S7、S12 | 通過已驗證方向，缺資料不推論穩定。 |
| 14.1 valuation.discount | P2／P3 M | S6、S12、V | 驗證折價率及上行差幅的分母，手填不作交易依據。 |
| 14.1 market.relative_return | P2 M | S12 | 通過指定基準與期間檢查。 |
| 14.1 market.stress | P2 M | S6、S12 | 通過獨立壓力欄位。 |
| 14.1 mispricing.signal | P2 M | S6、S9 | 通過候選標籤，沒有預測機率。 |
| 14.1 thesis.status | P2 M | S8、S9 | 通過已核驗論點條件。 |
| 14.1 token.premium | P2 M | S6、S12 | 通過 token mapping、倍率與溢折價檢查。 |
| 14.2 潛在低估觀察 | P2／P8 M | S6、S12 | 通過純規則，模板 UI 尚未到期。 |
| 14.2 恐慌轉折 | P2／P8 M | S5、S13 | 通過越界與冷卻規則。 |
| 14.2 基本面惡化 | P2／P8 M | S7、S8 | 通過論點失效警示。 |
| 14.2 過度樂觀 | P2／P8 M | S7 | 通過風險優先順序。 |
| 14.2 加碼草稿 | P8 M | S9、S11 | 尚未到期，已驗證目前不產生草稿。 |
| 14.2 減碼草稿 | P8 M | S9、S11 | 尚未到期，已驗證目前不產生草稿。 |
| 14.2 代幣市場異常 | P2／P8 M | S6 | 通過公司與代幣獨立風險檢查。 |
| 14.3 情緒不得下放至原生單 | P2 M | S9、S11 | 通過，OR 的任一分析葉節點都會阻止編譯。 |
| 14.3 另行建立原生單 | P1 N/C | U、W | 通過獨立確認，無持續情緒約束。 |
| 14.3 未核實鏈與交易對 | P1 X | K3、W | 通過拒絕編譯及既有 Osmosis 連線隔離。 |

## 第 18、19 節安全與品質案例

每列的代號可回查上面的測試名稱與命令。K 對應編譯、風控與策略儲存，S 對應事件、分析與規則，U、W 對應 WebView 操作。跨階段列另外說明未測部分。

| 項目 | 階段 | 程式與案例 | 結果與界限 |
|---|---|---|---|
| 18.1 100 美元基準、週月與交易日 | P1／P3 | K1、V、U3 | 已驗 UTC 期末、美東交易日、固定 95 與滾動 104.50。 |
| 18.2 連動、移動、到期、部分成交、跳期、查單、撤單、退款、401 與無路由 | P1 | jupiter.js、狀態 K2、K3、K6、K7、K10–K14、J、J1–J3 | 通過模擬，未測真實撮合、跳期及提款。 |
| 18.3 最小單位、費用、滑價、預算及保密 | P1 | 風控 K3、K5、K9–K11、K15、W | 通過整數上限、交易核對與已知憑證排除。 |
| 18.4 前景與重啟 | P1–P2 | strategy-store.js K8、K10、S11、W | 通過中止、重入與防重。實體 Android 切換未測。 |
| 18.5 離線、多分頁、拒簽、切換、過期及暫停 | P1 | strategy-execution.js K5、K7–K10、K13、K15、W | 通過，模擬版本競爭與網路中斷。 |
| 18.6 估值與更新授權 | P3 | V、E、U3 | 通過試算及模擬價格更新，實際股票訂單及自動更新未開放。 |
| 18.7 事件新舊值、衝突、注入與過時 | P2／P4／P6 | sentiment.js S2–S5、S12 | 通過結構資料檢查，未驗證模型理解或券商真實事件。 |
| 18.8 模型安裝、記憶體與停止 | P6 | strategy-store.js K8 | 尚未到期。無推論 runtime，僅驗證通用取消。 |
| 18.9 UNKNOWN、模擬隔離、跨鏈及回測 | P2／P7／P9 | strategy.js K4、S9、S11 | 通過三值邏輯及交易隔離，跨鏈及回測尚未到期。 |
| 19.1 正負等權 | P2 | aggregate S1 | 通過，50。 |
| 19.2 兩件負面 | P2 | aggregate S1 | 通過，0。 |
| 19.3 無新聞或未驗證 | P2 | aggregate S1、S2、U | 通過，未知。 |
| 19.4 十篇轉載 | P2 | aggregate S3 | 通過，只計一件。 |
| 19.5 更正、衝突、舊聞與社群 | P2 | mergeEvents S3、S11 | 通過，撤回使舊提醒失效。 |
| 19.6 同代號、競爭者、反諷、否認及傳聞 | P2／P6 | aggregate S2 | 通過已標註欄位的排除。原文理解尚未到期。 |
| 19.7 營收實績及共識 | P2 | validateEvent S4 | 通過，20 與 30 分欄。 |
| 19.8 恐慌與折價 | P2 | detectMispricing S6 | 通過，候選與普跌可並存。 |
| 19.9 惡化優先 | P2 | detectMispricing S7 | 通過，不列為低估。 |
| 19.10 負 EPS、舊資料與虛構合理價 | P2 | detectMispricing S7 | 通過，未知。 |
| 19.11 狂熱且盈利惡化 | P2 | detectMispricing S7 | 通過，顯示風險。 |
| 19.12 100 與 80 的分母 | P2 | detectMispricing S6 | 通過，折價 20%、上行差 25%。 |
| 19.13 比率或流動性異常 | P2 | hardGaps S6 | 通過，代幣風險獨立。 |
| 19.14 社群缺漏 | P2 | manualResult S1、S5 | 通過，不影響新聞。 |
| 19.15 方法或資料變更 | P2 | compareWindows、analyze S5、S14–S15 | 通過，越界回傳未知。 |
| 19.16 OR 外部硬條件 | P2 | reviewAlert S9 | 通過，命中仍無草稿。 |
| 19.17 純情緒 | P2 | reviewAlert S11 | 通過，只有提醒。 |
| 19.18 既有更新授權 | P2 | compile、reviewAlert S9、S11 | 通過，交易與簽署呼叫全為零。 |
| 19.19 交易前來源失效 | P8 | S12 | 尚未到期。到期證據回傳未知，未實作人工草稿送出。 |
| 19.20 惡意文本或數字 | P2／P6 | validateEvent S4、S11 | 通過拒絕多餘欄位、危險 URL 和未引用數值，模型防注入未測。 |
| 19.21 背景、取消、低記憶體 | P1／P6 | ForegroundCoordinator K8、S11 | 通過通用中止，未測模型與實機低記憶體。 |
| 19.22 重入、同步失敗與游標 | P2 | refreshAnalysis S11、S13、S16 | 通過，寫入失敗與窗口不完整不推進游標。 |
| 19.23 schema 遷移 | P2 | decodeStore S10 | 通過，舊單與預算保留。 |
| 19.24 投資論點缺漏與違反 | P2 | evaluateThesis S8 | 通過，只有明訂且已核驗的條件能判為失效。 |
| 19 額外檢查 | P1／P2／P6 | J、K2、K5、S2、S4、S7 | 通過最小額、費用檢查、資料新鮮度、重大公告失效與結構證據檢查。未測模型輸出與實際供應商權限。 |

## P4 相依項（尚未啟動）

- 取得可保存歷史版本與首次可用時間的正式共識、財報及事件資料授權，核對配額、可用地區及公開客戶端條款。
- 統一公司、機構、分析師、期間及幣別識別，保留修訂前後值、來源連結、撤回、更正、去重及增量游標。資料不足時維持 UNKNOWN。
- 若未來要擴大交易能力，另須核實發行人、公司行動、股數與 FX 映射、交易對資格、到期保障、費用及產品與法律審查。現有提醒不繼承任何交易權限。
