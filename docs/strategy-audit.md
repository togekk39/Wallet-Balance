# 策略單稽核與實作邊界

## P3 資料與契約複核

2026-12-27 UTC 以 [PR #26](https://github.com/togekk39/Wallet-Balance/pull/26) 合併後的 `origin/main`（`ba920c060842cb115af84f6d75cb3ca90ad1299c`）為準。原始 P0 盤點與計畫保留在下方，現行 P3 行為以本節與[驗收紀錄](strategy-verification.md)為準。

### Jupiter Trigger V2

18:26 UTC 重新讀取 [Manage Orders](https://developers.jup.ag/docs/trigger/manage-orders) 與 [OpenAPI](https://developers.jup.ag/docs/openapi-spec/trigger/v2/trigger.yaml)，均回 HTTP 200。OpenAPI 3.0.0、API 2.0.0。YAML 的 SHA-256 為 `9ad0db0b6f08ff96302b7a9d63bcfa31138e3a20cc1cb0d563555e3ffa5f3cb1`。本次核對版本與 P0 相同。

| 核對項 | 官方契約與 P3 限制 |
|---|---|
| 路徑及認證 | `PATCH https://api.jup.ag/trigger/v2/orders/price/{orderId}`，同時要求 `x-api-key` 與 Bearer JWT。金鑰沿用 Android 個人設定，JWT 留在記憶體。沒有嵌入共用金鑰。自動流程不得發起登入或要求簽名。 |
| 欄位 | 必填 `orderType`，可為 single、oco、otoco。契約另列 `triggerPriceUsd`、`trailingBps`、`slippageBps`、`tpPriceUsd`、`slPriceUsd`、`tpSlippageBps`、`slSlippageBps`。既有移動單只能調整 50–9000 bps 範圍內的距離，不可與固定單互換，可能立即觸發時會被拒絕。 |
| 狀態 | `orderState` 列 pending、open、executing、filled、pending_withdraw、cancelled、expired、failed。`rawState` 是字串。P3 只接受三個狀態欄位均為 open、初始及剩餘投入都與核准值相同、無成交或提款證據的普通固定單。保護單、移動單、DCA、狀態矛盾或缺證據均阻擋。 |
| 寫入界線 | 唯一模擬請求體為 `{"orderType":"single","triggerPriceUsd":104.5}` 一類的兩欄 JSON。禁止修改滑價、期限、資金、方向、mint 或保護條件。禁止自動加款、撤單、重建。原有「委託」人工操作另行確認。 |
| 回覆與競爭 | 200 需回同一 `id`，另列 400、401、403、404。未見條件式版本寫入或伺服器冪等鍵保證。回覆只記已接收，查得同一單、同一新價及相符更新時間才確認。交付傳輸層後若逾時、遺失回應或退到背景，保留未明鎖。 |

手動授權的模擬資料會綁策略、提示來源、帳戶、鏈、資產、委託 ID、兩端 mint、原始觸發價、上下界、單次及相對原價的累計百分比、期限、預算、最多一次成交與改價冷卻。時間上限一小時，冷卻 1–60 分鐘，剩餘一分鐘內禁止改價。沿用預存上限和滑價，檢查餘額、最低收取量、20 秒內的報價及查單、60 秒內的資料同步。先查單，預檢後再查一次，確認版本與舊價一致。寫入前及排隊後複查前景、登入、策略版本與 Vault 修訂號。

**目前僅預覽。** 公開行情品質為 `reported`，實際 Jupiter client 沒有能證明該使用者、地區、資產、來源及到期保障的 `pricePermission`。此名稱是本機驗證介面，沒有假設 Jupiter 提供該端點。只有測試注入已核驗證據。官方可手動編輯、取得 swap 路由或使用者勾選同意，均不能單獨授予自動交易資格。未解決最後查單至伺服器處理間的競爭，正式啟用前仍需服務契約、產品、授權與法遵審查。

### 2026-12-28 UTC 複驗後的送出檢查

1. P1 編輯器的參考價維持 8 位有效數字。P3 現價和歷史值取供應商 JSON 解析後可還原同一數值的十進位字串，最多 18 位小數。另建固定單和模擬改價均驗證 `ratePrice` 轉回的十進位值和目標完全相同。簽署及提交前重讀行情，等價、穿價或無法核實時拒絕。
2. 模擬改價在前兩次查單後保留本機紀錄。共用限流佇列為最後一次查單和 PATCH 計入兩次額度。等待結束時先確認前景、登入、授權、Vault 修訂與同資產 Jupiter 美元報價。只接受未滿 20 秒且觀察時間不早於保存值的報價。行情更新中、身分不符或缺值都會中止。
3. 在佇列內再讀一次該委託所在的有效委託頁。要求同一 ID 唯一、更新時間相同，再核對狀態、方向、兩端 mint、金額、成交紀錄、滑價、期限、原價與授權。取回結果後再次核對現價和授權，直到交給傳輸層。委託移頁、缺失、重複、改版或部分成交都中止。有可用的查單結果且本機修訂未變時，同步對帳狀態。這項檢查無法取代伺服器端的條件式更新保證。
4. 能確定未交付傳輸層時，重新讀取最新修訂，只釋放該策略末筆仍為 `pending` 且識別鍵、授權版本與保留時間一致的紀錄。保留並行的撤權與暫停。已交付但結果未明時，重開仍須查單，不重送。

### 來源、授權與時效

| 資料 | 使用方式、時間及限制 |
|---|---|
| Nasdaq 普通股息 | 使用者選擇來源後才查 [summary](https://api.nasdaq.com/api/quote/NVDA/summary?assetclass=stocks) 與 [dividends](https://api.nasdaq.com/api/quote/NVDA/dividends?assetclass=stocks)，可對照[股息紀錄](https://www.nasdaq.com/market-activity/stocks/nvda/dividend-history)。未標 API 版本，不用金鑰。驗上市交易所、股票類別、代號、日期、近四季美元現金配息、65–115 日間隔、近兩次同額及兩處年化值等於最近一季四倍。無法核實普通配息即停。公告僅有日期，按 UTC 日初保守算年齡，整日過後才採用，實際可用時間記首次觀察。最長 115 天，受使用者較短期限限制。無法保證及時偵測停配或公司行動。 |
| 正式資料抽查 | 18:27–18:28 UTC 取上述兩個 NVDA 公開回覆，均 HTTP 200。以原始 JSON 呼叫 `dividendSnapshot`、`compute`。XNAS:NVDA 公告日 2026-11-17，年化每股 1 USD。假設殖利率 2%，結果 50 USD。未提交回覆檔或內建示例。此路徑不需要以股價倒推基本面。 |
| 其他基本面 | 抽查 Nasdaq 盈餘驚喜、財務表、預測與目標價。無法同時確認稀釋口徑、首次可得日期及 FY1／NTM，部分預測缺 asOf。只有手動固定美元試算。一般財報上限 150 天，預估與共識 31 天，表單可再縮短。手填公布時間為空，沒有虛構來源連結。 |
| 股票行情 | 沿用股票授權與 Yahoo Finance v8 chart，限定自選美股、正常交易時段及最近收盤，歷史 K 線另核交易所、幣別、代號、時區及解析度。盤中價最多 60 秒，收盤須符合美東最近完成交易日。1 分、5 分、1 小時及日線只採當時已可見欄位。查詢抽樣遇 HTTP 429，未驗實機即時報價。預定時段日曆不保證涵蓋臨時停市。 |
| 交易所識別 | Yahoo 圖表與原生串流保存供應商的交易所資訊。NMS、NGM、NCM 對應 XNAS，NYQ 對應 XNYS，PCX 對應 ARCX，ASE 對應 XASE。行情的交易所與代號都須和策略相符。舊版 v3 僅含代號的比較價在讀取時移除，保留原試算及期限。 |
| 加密資產 | 按既有 mint 綁定 CoinGecko v3 ID，使用 `market_chart/range` 原始帶時間點資料。只取截止時點以前、落差最多 5 分鐘的單一樣本。若方案只回小時資料，缺口一律 UNKNOWN。SOL 的 UTC 日線用 CryptoCompare v2 histoday，須自有金鑰。沿用原現價路由的 60 秒上限，盤中價和歷史序列不得互補。 |
| 歷史窗口 | 介面可選 1 小時至 30 天的基準效期。經過時間窗口以樣本時間加指定偏移起算，週月開盤另受週期末限制。固定日線和已完成窗口自首次選定計算效期。同一版本重抓保留原快照與期限。歷史行情欠缺獨立公布時間時記空值，觀測、首次可用和取得時間分開。 |
| 歷史來源限流 | 歷史查詢的 HTTP 429 及已知的來源冷卻期限會傳回策略層，卡片以 `rate_limit`、`retryAt` 顯示 UNKNOWN 和可重試時間。保留上次成功時間，冷卻內不重送，成功後移除重試時間。 |
| FX 與股票代幣 | 測試用 FX 最長 15 分鐘，映射 24 小時，市價 60 秒。每枚目標 = 每股目標 × USD／財報幣別 × sharesPerToken，反向 FX 先取倒數。同一拆股基礎不再調整。溢價以同時點每股市價換算值為分母。缺可稽核的映射、公司行動、價格等價性、資產或地區資格，維持不可交易。 |

使用既有原生 HTTPS 通道，WebView 沒有新增跨域請求或放寬 CORS。Nasdaq 只接受公開代號與兩種固定操作，不接受呼叫端 URL、轉址、交易憑證或背景工作者。使用者與服務間會傳送 IP 及標的。P3 前景每輪合併同一請求，每主機最多 10 次，Nasdaq 原生間隔至少一秒。遇 403／429 依來源冷卻及 Retry-After 處理。Jupiter 沿用既有共用佇列。這是本機節流設定，沒有可核實的 Nasdaq、Yahoo 公開客戶端固定配額、可用性或商用再散布承諾。正式散布前須另確認資料許可，不能把公開可讀視為授權。

### 儲存與前景邊界

沿用加密 `strategies` 槽與修訂號比對。v1／v2 讀入 v3 時保留原帳戶、預算、委託、暫停、歸檔與 P2 快取，不會新增授權。舊版夾帶授權直接拒絕。快照存 underlyingId、來源連結、幣別、單位、期間、公布／截至／可用／取得時間、版本、調整口徑、效期、品質及原始輸入。版本摘要用來辨認內容，不能證明供應商品質。保留前後值、重算原因、最後檢查與成功時間，支援更正、重編、拆股及重大事件失效。尚無自動公司行動事件流。

同一帳戶與標的共用未明鎖，單次改價鍵含策略、快照、期間、動作及訂單 ID。已提交的網路請求不保證撤回，先對帳才可繼續。無法確認時保留鎖。另建固定單以提醒 ID、UTC 週起點及固定動作識別，逐筆明確簽署，原提醒無權修改該單。只保證同一裝置現存紀錄範圍，無跨裝置唯一性保證。已掛單仍可能成交，撤單及回收沿用人工流程。沒有新增背景分析、模型、新聞來源或伺服器。

## P0 原始盤點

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
| Yahoo Finance、CryptoCompare、Kraken | P0 時僅有串流、歷史或參考報價，無交易所資料再授權證明。P3 自選美股與 SOL 歷史窗口限制見本頁開頭。 |
| xStocks、Ondo、指數與發行商資料 | 限既有映射、查詢與顯示。未提供可供新策略使用的公司行動、流通量、稀釋供給與地區資格證明。 |
| Google News、治理公告及論壇 | 僅保留原顯示用途。未確認全文商用、再散布、模型分析及可回溯資料時點。P2 僅用合成結構化事件測規則，正式畫面保持資料不足。 |

### 初始分期計畫

- P1 預計增加 strategy*.js、擴充交易頁、沿用 Jupiter 與外部錢包、在 MainActivity/Vault 接入版本化儲存。P2 增加純資料與規則模組、提醒狀態、測試及說明。真實估值與事件待 P3–P5，前景模型待 P6，進階跨鏈、草稿與回測待 P7–P9。

## 基線與驗收方式

- Node 24.22.3 執行 `node --test tests/*.test.mjs`，474 項通過。
- Java 21 搭配 Android 相容的 org.json，`ANDROID_JSON_JAR=/絕對路徑/android-json.jar tests/native/run.sh` 通過。未提供選用的 STOCK_SOCKET_CLASSPATH。
- 變更後重跑上述測試與交易、組合 Chromium 模擬，依 BUILD.md 和 CI 進行 Android 35 建置與 lint。只用離線 fixture，無主網存款、交易、提款、實機或模型效能結論。
