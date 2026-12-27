# 策略單與前景提醒驗收紀錄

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
| 2.1 限交易時段 | P3 F/M | strategy-view.js、U | 尚未到期，現有 stock-session.js 無法限制第三方掛單。 |
| 2.1 滑價 | P1 N | 編譯、風控 K3、K5、J | 通過價格單檢查，DCA 由 Jupiter 決定。 |
| 2.2 固定停利或停損 | P1 N | 編譯 K2、J | 通過 single。 |
| 2.2 移動賣出 | P1 N | 編譯 K2 | 通過 inputMint、below。 |
| 2.2 移動買入 | P1 N | 編譯 K2 | 通過 outputMint、above。 |
| 2.2 分段停利 | P1 C | 編譯 K3、K5、U | 通過階梯預算，實際成交未測。 |
| 2.2 分段停損 | P1 C | 編譯 K3、K5、U | 通過獨立下跌門檻與上限。 |
| 2.2 OCO | P1 N | 編譯 K2、J | 通過賣出方向與價序。 |
| 2.2 OTOCO | P1 N | 編譯 K2、J | 通過父單與固定子單欄位，未測實際啟用。 |
| 2.2 依真實進場成本退出 | P3 F/M | 無 | 尚未到期，需實際成交記錄。 |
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
| 2.3 動態 DCA | P3 M | 無 | 尚未到期，沒有自動改額或撤單重建。 |
| 2.3 多資產固定 DCA | P1 C | basket-orders.js B、W | 通過既有組合路徑。 |
| 2.3 無限補款 | P1 X | 編譯 K2、K3 | 不適用，拒絕額外欄位及無限預算。 |
| 2.3 VWAP | P1 X | 無 | 不適用，無成交量下單引擎。 |
| 2.3 一次性網格 | P1 C | strategy-view.js、U | 通過未支援提示。單向階梯可用，未開放雙向一次性網格。 |
| 2.3 循環網格 | P1 X | 編譯 K3 | 不適用，拒絕 repeat。 |
| 2.4 今開、昨收、週月開盤 | P1 C | 編譯 K1、U | 通過 UTC 週月。美股休市時以最近收盤價試算。以今開、昨收為指定基準送單仍未支援。 |
| 2.4 週跌幅 | P1 C | 編譯 K1、U | 通過固定週初；滾動七日待 P3。 |
| 2.4 歷史高低點 | P1 C | strategy-view.js、U | 通過未支援提示。未取得可信的歷史區間極值。 |
| 2.4 滾動報酬 | P3 F | 無 | 尚未到期，需歷史快照。 |
| 2.4 週期重設 | P3 F | 編譯 K1 | 尚未到期，現有週月單到期即止。 |
| 2.4 連續日及收盤事件 | P7 M | 無 | 尚未到期。 |
| 2.4 盤中高低點反轉 | P1 N／P7 F | 編譯 K2 | 通過建單後移動水位，固定盤中窗口尚未到期。 |
| 2.4 每週限制次數 | P1 C／P3 F | 風控 K5、K10 | 通過每張固定週單一次提交，無週期重建。 |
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
| 2.6 Trailing P/E（TTM） | P3 C/F | 無 | 尚未到期，需 P3 財務口徑與有效期。 |
| 2.6 Forward P/E | P3 C/F | 無 | 尚未到期，需 P3 財務口徑與有效期。 |
| 2.6 P/S | P3 C/F | 無 | 尚未到期，需 P3 財務口徑與有效期。 |
| 2.6 P/B | P3 C/F | 無 | 尚未到期，需 P3 財務口徑與有效期。 |
| 2.6 P/FCF | P3 C/F | 無 | 尚未到期，需 P3 財務口徑與有效期。 |
| 2.6 股息殖利率 | P3 C/F | 無 | 尚未到期，需 P3 財務口徑與有效期。 |
| 2.6 PEG | P3 C/F | 無 | 尚未到期，需 P3 財務口徑與有效期。 |
| 2.6 EV/EBITDA | P3 C/F | 無 | 尚未到期，需 P3 財務口徑與有效期。 |
| 2.6 目標股權市值 | P3 C/F | 無 | 尚未到期，需 P3 財務口徑與有效期。 |
| 2.6 分析師共識目標價折價幅度 | P4 C/F | 無 | 尚未到期，需共識或結構化事件。 |
| 2.6 DCF 內在價值折價／安全邊際 | P3 C/F | 無 | 尚未到期，需 P3 財務口徑與有效期。 |
| 2.6 低於歷史平均／中位數本益比 | P3 C/F | 無 | 尚未到期，需 P3 財務口徑與有效期。 |
| 2.6 低於產業平均估值 | P3 C/F | 無 | 尚未到期，需 P3 財務口徑與有效期。 |
| 2.6 低於特定競爭對手的即時估值 | P3 F/M | 無 | 尚未到期，需 P3 財務口徑與有效期。 |
| 2.6 市場共識目標價變化 | P4 F/M | 無 | 尚未到期，需共識或結構化事件。 |
| 2.6 營收年增率、利潤率、FCF 轉正、EPS 上修、財報優於預期 | P4 M | 無 | 尚未到期，需共識或結構化事件。 |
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
| 14.1 valuation.discount | P2 M | S6、S12 | 通過折價判斷，正式估值待 P3。 |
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
| 18.1 100 美元基準、週月與交易日 | P1 | strategy.js K1、U | 通過 95／110 及 UTC 期末，拒絕錯誤交易日曆，滾動待 P3。 |
| 18.2 連動、移動、到期、部分成交、跳期、查單、撤單、退款、401 與無路由 | P1 | jupiter.js、狀態 K2、K3、K6、K7、K10–K14、J、J1–J3 | 通過模擬，未測真實撮合、跳期及提款。 |
| 18.3 最小單位、費用、滑價、預算及保密 | P1 | 風控 K3、K5、K9–K11、K15、W | 通過整數上限、交易核對與已知憑證排除。 |
| 18.4 前景與重啟 | P1–P2 | strategy-store.js K8、K10、S11、W | 通過中止、重入與防重。實體 Android 切換未測。 |
| 18.5 離線、多分頁、拒簽、切換、過期及暫停 | P1 | strategy-execution.js K5、K7–K10、K13、K15、W | 通過，模擬版本競爭與網路中斷。 |
| 18.6 估值與更新授權 | P3 | strategy-analysis.js S7、jupiter.js J | 尚未到期。已驗證無效 EPS 與手動更新，動態 PATCH 未開發。 |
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

## 後續依賴

下一階段 P3 需要已授權、可回溯的財報、價格、股數和公司行動資料，可靠的 underlying 與 token 換算，以及正式帳戶的 Trigger V2 權限、資產資格與費用核對。先補足資料與安全界線，再處理滾動基準、估值及有限更新授權。未啟動 P3–P9。
