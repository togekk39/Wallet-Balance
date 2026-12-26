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

[官方 GitHub OpenAPI](https://github.com/Jupiter-DevRel/docs/tree/main/openapi) 的 trigger.yaml、recurring.yaml 均為 1.0.0，只能核對 V1 的查詢、建立、取消與 execute 路徑。本環境未開放 [Trigger 開發文件](https://developers.jup.ag/docs/trigger)（CONNECT 403），api.jup.ag/trigger/v2/openapi.json 回 404。**尚未獨立核實最新 V2 契約、權限與正式服務**。以下為既有程式、測試和[交易說明](trading.md)的交集，正式發布前須以官方現行 schema 和帳戶方案再核對，特別是 token extensions、最低單額、費率、配額、退款、地區與資格限制。未找到已確認可用的 sandbox。

- V2 前綴為 /trigger/v2。auth/challenge → 外部錢包簽訊息 → auth/verify（access_refresh）。既有實作會在過期前 refresh，401 清除登入。可安全重查讀取，不能自動重送寫入。vault 或 vault/register → deposit/craft → 逐筆簽署 → orders/price 或 orders/dca。查 orders/history 或 orders/history/dca，取消及退款為 cancel 和 confirm-cancel 兩步。
- single、trailing（50–9000 bps）、OCO、OTOCO 使用美元觸發。價格單有 expiresAt。開放中的價格單才有人工作業的價格、移動距離或滑價編輯，DCA 不做 PATCH。每單或每期約 10 USD、DCA 至少 2 期、間隔 1–525600 分鐘為本機既有限制，實際仍需 Jupiter 接受。路由成功不能證明 Trigger 資格，部分成交或到期不代表退款。
- Jupiter、Solana RPC 及各鏈節點沿用原生 HTTP，無瀏覽器 CORS 依賴。trade-core.jupiterLimits 對一般請求間隔 2010 ms，已設 key 時為 1010 ms，429 遵循 Retry-After。這是客戶端節流，服務方案可能更嚴格。行情、FX、股票、指數、路徑來源與快取口徑詳 [PRICES.md](../PRICES.md)，權限與交易獨立。Google News、治理公告與論壇只沿用原顯示目的。沒有證據授權把各來源全文或即時資料商用、轉散布或用於推論，P1/P2 不擴大上述用途，不新增資料供應商或共用祕密。
- P1 預計增加 strategy*.js、擴充交易頁、沿用 Jupiter 與外部錢包、在 MainActivity/Vault 接入版本化儲存。P2 增加純資料與規則模組、提醒狀態、測試及說明。真實估值與事件待 P3–P5，前景模型待 P6，進階跨鏈、草稿與回測待 P7–P9。

## 基線與驗收方式

- Node 24.22.3 執行 `node --test tests/*.test.mjs`，474 項通過。
- Java 21 搭配 Android 相容的 org.json，`ANDROID_JSON_JAR=/絕對路徑/android-json.jar tests/native/run.sh` 通過。未提供選用的 STOCK_SOCKET_CLASSPATH。
- 變更後重跑上述測試與交易、組合 Chromium 模擬，依 BUILD.md 和 CI 進行 Android 35 建置與 lint。只用離線 fixture，無主網存款、交易、提款、實機或模型效能結論。
