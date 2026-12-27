# 策略單稽核與實作邊界（P0）

基準為 `https://github.com/togekk39/Wallet-Balance.git` 的本機 `origin/main` 與 `work`，同為 `e0f2aa86391c2a3462f15d303fa37a03c8094888`。初始工作樹乾淨，工作區、專案及下層沒有 AGENTS.md。這個階段只有稽核文件。以下路徑以 `app/src/main/assets` 及 `app/src/main/java/app/luma/wallet` 為準。

## 現況與差距

| 範圍 | 核對程式與測試 | 可重用能力及限制 |
|---|---|---|
| 平台與生命週期 | build.gradle、MainActivity.onResume/onPause/onStop、LocalWeb、app.js 的 trading、trading.js 的 TradingDesk | 1.10.2，Android 26–35，Java + 本機 WebView ES 模組。交易頁延遲載入，交易文案用 trade-core.t。行情與同步服務各有權限，不能充當策略排程。 |
| 交易入口 | trade-view.js、trade-controls.js、TradingDesk.prepareOrder/review/sign/load/manage、tests/trading-ui.cjs | 已有單筆、組合、委託、回報。追蹤地址與 MWA 簽署帳戶分離。Osmosis 可試算，無可用簽署連線。沒有共用條件樹或前景策略狀態機。 |
| 錢包與網路 | wallet-session.js、MobileWallet、WalletLinks、WalletChecks、Trading.endpoint/updateEndpoint/request、tests/wallets.test.mjs、tests/native/TradingTest.java | MWA 2.1.1，沒有可供新策略使用的 WalletConnect 連線。交易目的地與方法限列，JWT 僅在記憶體，選填的個人 key 由 Android 加密，只向頁面回報有無設定。 |
| Jupiter | jupiter.js 的 triggerTerms、Jupiter.authenticate/authorized/prepare/signingPlan/list/updatePlan/cancel，tests/trading.test.mjs | 已有 Swap V2、Trigger V2 價格與 DCA。核對錢包、交易內容、預存帳戶、金額、租金與網路費。缺固定基準、跨次預算、提交前持久化鎖與狀態對帳。 |
| 舊單 | exactTerms、Jupiter.list/cancel、trade-view.js 的 orderList | Trigger V1 整數指定收款與 Recurring V1 time 仍須可讀可撤。保留舊入口，不把精確收款率改成美元觸發。新增策略走 V2，舊單需使用者自行取消、確認退款後重新預覽與簽署。 |
| 組合與金額 | basket-orders.buildBatch/nextOrder、basket-store.js、basket.js、trade-core.raw/units/ticket、tests/basket*.test.mjs | 整體加碼、分筆 DCA、再平衡已有獨立確認和整數分配。組合配置不含交易授權。沿用精確最小單位，不從總覽浮點估值反推交易數量。 |
| 持倉、價格、換匯 | portfolio.js、equities.js、price-router.js、price-providers.js、quotes.js、stock-session.js、tests/{cost,equities,price-router,stock-units}.test.mjs | 有持倉估值、換股倍率、FX、歷史行情及美股預定開市時間。沒有保證完整的開盤價、公司行動和歷史交易日曆。週月快照須明訂來源及時間，不能拿圖表近似值充當開盤。 |
| 消息、事件與預期 | Bulletins、bulletins.readRSS/bulletinFeed、app.js 的 pollBulletins、tests/marketnews.test.mjs | 個股 Google News RSS 與鏈公告有選用權限、標題、URL、時間、來源。未提供獨立事件、首次可取得時間、核驗證據、情緒或財報版本。未找到結構化基本面、分析師修訂、合理價、論點、推論 runtime 或模型。 |
| 儲存與 CI | bridge.call、Vault.read/write/clear、MainActivity、.github/workflows/android-preview.yml | Keystore + AES-GCM + AtomicFile。新增獨立策略槽及版本檢查，不改 profile、持倉、行情、組合與金鑰。CI 有 Node、Chromium/MWA 模擬、Android release/lint 和 APK 檢查，沒有獨立 JS typecheck。 |

## API 與資料授權

### Jupiter 官方契約

2026-12-26 UTC 讀取 [Trigger 文件](https://developers.jup.ag/docs/trigger)及 [OpenAPI 3.0.0 原檔](https://developers.jup.ag/docs/openapi-spec/trigger/v2/trigger.yaml)。Trigger API 版本為 2.0.0，原檔 SHA-256 為 `9ad0db0b6f08ff96302b7a9d63bcfa31138e3a20cc1cb0d563555e3ffa5f3cb1`，兩次下載相同。此服務仍為 [beta](https://developers.jup.ag/docs/trigger/best-practices)，變更版本需再驗證。[舊版 GitHub OpenAPI](https://github.com/Jupiter-DevRel/docs/tree/main/openapi) 的 trigger.yaml、recurring.yaml 僅用於 V1 相容性。

`api.jup.ag/trigger/v2` 的 18 個操作均要求 `x-api-key`。以使用者自有金鑰為限，TradingDesk.auth 在登入訊息前檢查設定，Trading.request 也拒絕缺少金鑰的 V2 請求。Android 加密保留此設定。V1、Recurring V1 與市價功能各循原有檢查。[一般限流](https://developers.jup.ag/docs/portal/rate-limits)的 Keyless 與 Free 是每 60 秒 30、60 次，按組織共用滾動額度。Swap execute 另計。trade-core.jupiterLimits 分流，一般間隔 2010／1010 毫秒，遇 429 等待 Retry-After。正式方案和地區資格仍須逐帳戶確認。

| 操作與官方說明 | 欄位及限制 | 本版核對 |
|---|---|---|
| [登入](https://developers.jup.ag/docs/trigger/authentication) | POST auth 下的 challenge、verify、refresh、logout、logout-all。挑戰 5 分鐘，選 access_refresh，access 有效 15 分鐘，refresh 輪替，未使用 30 天或最長 90 天失效。 | 外部錢包簽署訊息，JWT 只留記憶體。到期前更新，歷史查詢 401 可更新後重試一次，寫入不重放。登出單一工作階段。沒有使用 logout-all。憑證過期不會停止已建立委託。 |
| [金庫](https://developers.jup.ag/docs/trigger/deposit) | GET vault，404 後 GET vault/register，POST deposit/craft。核對交易對、userAddress、最小單位 amount。價格單需 orderSubType，DCA 省略。 | 每錢包一座 Privy 託管金庫。核對金庫、收款代幣帳戶、精度和金額。缺可驗證的 inputTokenAccount 時拒簽，OTOCO 另需 outputTokenAccount。建立時帶單次 depositRequestId、depositSignedTx、userPubkey。無收益型預存。 |
| [價格單](https://developers.jup.ag/docs/trigger/create-order) | POST orders/price。至少 10 USD，expiresAt 用未來 UTC 毫秒。single 固定 triggerPriceUsd 與 trailingBps 互斥，移動距離 50–9000 bps，below 對 inputMint，above 對 outputMint。 | OCO、OTOCO 均核對 TP 高於 SL，OTOCO 待父單成交才啟用子單。使用者自訂滑價限 1–500 bps，比官方 0–10000 bps 保守。觸發價不保證成交價或實收量。 |
| [價格單修改](https://developers.jup.ag/docs/trigger/manage-orders) | PATCH orders/price/{orderId}。只限 open，按類型傳價格、移動距離、TP／SL 或滑價。 | 手動核對，不能改方向、金額、期限、mint 或互換固定與移動，立即觸發的移動距離可被拒。禁止情緒模組更新。 |
| [定期定額](https://developers.jup.ag/docs/trigger/dca) | POST orders/dca。每錢包同時 10 張，含 depositing、active、executing、withdrawing。每期目前 10 USD，容差 0.20 USD，至少 2 期，60–31536000 秒。 | 建單及簽署前各查名額。time_based 或 price_conditional，後者用非穩定幣腿作 triggerMint。首期可延後最多 30 天，餘數併末期。本機最多 100000 期。無原地編輯。 |
| [價格查單](https://developers.jup.ag/docs/trigger/order-history)與 [DCA 查單](https://developers.jup.ag/docs/trigger/dca-history) | GET orders/history、orders/history/dca，可依 state 分頁。價單採 orderState、rawState，DCA 採 state、displayState。 | 核對目前及歷史委託、部分成交、跳期及提款事件。DCA 跳期保留完成期數，下次時間順延。keeper 決定當期滑價並支付每次成交的網路及優先費，swap 費反映在輸出，V2 無 integrator fee。未使用 GET orders/history/dca/{id}。 |
| [取消及提款](https://developers.jup.ag/docs/trigger/dca-cancel) | 價格單與 DCA 各使用 POST orders/{類型}/cancel/{id}，外部錢包簽署後 POST orders/{類型}/confirm-cancel/{id}。 | 價格單到期退款失敗可留在 pending_withdraw。DCA 可由 withdrawing 續辦，只退未執行部分。確認回覆不保證最終入帳。遇逾時或無法確認的拒單，保存可用的交易識別碼，先查單與鏈上結果，禁止盲目重送。 |

Token-2022 含 transfer-fee、transfer-hook 時，官方只允許核可的例外。此版沒有可核實的例外名冊，偵測到這些擴充時停止預存。策略範圍限 SOL、JUP、WBTC 各對 USDC。可取得市價路由無法證明單一 mint 的 Trigger 資格。未使用正式帳戶、沙盒或真實資金，未核實個別地區、實際撮合及退款到帳。

### 其他來源的使用邊界

既有來源經原生 HTTP 或原生串流存取，WebView 不直接跨域讀取。原先的用途、快取、報價時間和批量見 [PRICES.md](../PRICES.md)。以下區分技術存取與商業授權，所有缺少合約佐證的來源都不開放新推論、全文留存或外部再散布。

| 來源 | 本期使用、限制及授權證據 |
|---|---|
| Jupiter Price、Swap、Solana RPC | 依原設定提供報價、餘額、精度與簽署前查驗。以本次請求開始時間和供應商期限的較早上限約束報價，最長 20 秒。金鑰和 RPC 存取無法證明行情再授權。 |
| DEX Screener、Osmosis SQS、CoinGecko | 原有鏈別行情與換算，分鏈、分批及顯示時點沿用原邏輯。不替代 Trigger 交易前查價。方案費率和商用轉散布權未核實。 |
| Yahoo Finance、CryptoCompare、Kraken | 既有串流、歷史或參考報價，沿用使用者設定與時效提示。沒有經核實的交易所資料再授權，停用正式估值與滾動基準。 |
| xStocks、Ondo、指數與發行商資料 | 限既有映射、查詢與顯示。未提供可供新策略使用的公司行動、流通量、稀釋供給與地區資格證明。 |
| Google News、治理公告及論壇 | 僅保留原顯示用途。未確認全文商用、再散布、模型分析及可回溯資料時點。P2 僅用合成結構化事件測規則，正式畫面保持資料不足。 |

### 初始分期計畫

- P1 預計增加 strategy*.js、擴充交易頁、沿用 Jupiter 與外部錢包、在 MainActivity/Vault 接入版本化儲存。P2 增加純資料與規則模組、提醒狀態、測試及說明。真實估值與事件待 P3–P5，前景模型待 P6，進階跨鏈、草稿與回測待 P7–P9。

## 基線與驗收方式

- Node 24.22.3 執行 `node --test tests/*.test.mjs`，474 項通過。
- Java 21 搭配 Android 相容的 org.json，`ANDROID_JSON_JAR=/絕對路徑/android-json.jar tests/native/run.sh` 通過。未提供選用的 STOCK_SOCKET_CLASSPATH。
- 變更後重跑上述測試與交易、組合 Chromium 模擬，依 BUILD.md 和 CI 進行 Android 35 建置與 lint。只用離線 fixture，無主網存款、交易、提款、實機或模型效能結論。
