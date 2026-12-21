# 驗證範圍

## 1.10.2 直接核對手機上的 Salmon 憑證

- [原生測試](../tests/native/WalletChecksTest.java)檢查完整的 SHA-256 顯示格式、套件白名單及新舊憑證。另以模擬 Android 套件服務驗證確認前更換簽署者、移除套件或改動原設定時，Luma 不會儲存這次信任。
- [交易介面測試](../tests/trading-ui.cjs)涵蓋從[錢包清單](screens/salmon-detected.png)與[進階設定](screens/salmon-verification.png)觸發原生確認、取消、讀取失敗、憑證變更、各版本獨立信任及手動核對。確認過程不需剪貼簿，也不會自動啟動 MWA。已連線時只能查看設定。
- UTC 和 Asia/Taipei 各通過 441 項 Node 測試。Android Release 建置與直連資源檢查通過，lint 有 0 個錯誤、2 個既有警告。確認視窗與錢包回覆採用模擬測試，尚未在實體手機上驗收。

## 1.10.1 手機自行簽署的 Salmon Wallet

- [Android 原生測試](../tests/native/WalletChecksTest.java)核對官方版、MWA Test 和 Community 的套件名稱、各自儲存的指紋及信任來源。另以模擬的 Android 26／35 套件服務測試只安裝自行簽署的 MWA Test、多版本並存、簽章變更與 MWA 入口不符。
- [介面測試](../tests/trading-ui.cjs)驗證重新偵測、[已安裝提示](screens/salmon-detected.png)、拒絕錯誤指紋、[儲存正確憑證](screens/salmon-verification.png)後不自動連線、[測試 Devnet](screens/salmon-test.png)與主網授權分開，以及各版本的指紋互不影響。[連線測試](../tests/wallets.test.mjs)確認 Devnet 僅回傳地址，無法用於交易。
- UTC 與 Asia/Taipei 各通過 441 項 Node 測試。Android Release 建置與直連資源檢查通過。Release lint 回報 0 個錯誤、2 個既有警告。Android 系統及錢包回覆均為模擬，未在實體手機上驗證，也未使用主網資金。

## 1.10.0 Salmon Wallet Android 直連

- [原生檢查](../tests/native/WalletChecksTest.java)涵蓋指定錢包套件、安裝來源、簽署憑證指紋及 Solana 交易版本。[錢包連線](../tests/wallets.test.mjs)驗證主網、授權、帳戶變更、拒絕與逾時。
- [交易操作](../tests/trading-ui.cjs)在 Chromium 載入 APK 內的介面，以模擬 Android 和 MWA 回覆驗證[選擇錢包](screens/wallet-sheet.png)、[核對帳戶](screens/salmon-connected.png)、指定憑證、交易與訊息簽署、定期定額及再平衡。切換到 [Osmosis](screens/osmosis-sheet.png) 時不會向 Salmon 要求簽署。
- [複製收款地址](../tests/trade-address.test.mjs)模擬先連 Solana 和先連 Osmosis 兩種順序。入金頁及各帳戶按鈕都只複製畫面上的地址。切換或中斷帳戶後，舊按鈕不會寫入剪貼簿。
- UTC 與 Asia/Taipei 各通過 439 項 Node 測試。Android Release 建置、原生測試及直連資源檢查通過。Release lint 回報 0 個錯誤、2 個警告。尚未使用實體手機或主網資金驗證，詳見[實機驗收步驟](wallet-compatibility.md#實機驗收步驟)。

## 1.9.1 同股共用目標

- [持倉及編輯](../tests/issuer-tracking.cjs)用兩個組合驗證代幣與股票兩種模式。NVDAx、NVDAon 共用一個目標和一個合計占比，各自保留數量與成本資訊。涵蓋舊目標衝突、移除與重新加入、保存 YML、個別代幣編輯，以及改動一個組合時保留另一個組合的目標。
- [發行商對應](../tests/basket-assets.test.mjs)逐一比對前端與原生端的股票代號、mint 和發行商。[配置轉移](../tests/basket-ui.cjs)從 APK 的測試資料帶入 NVDAx、NVDAon，選擇買入 NVDAon。匯入配置後離線加入第三家發行商再移除其中一家。重開後檢查買入選擇和比重。[儲存測試](../tests/basket-store.test.mjs)涵蓋舊版預算轉換及無效的跨股票合併。
- [交易預覽](../tests/trading-ui.cjs)模擬 NVDAx 市值 90 USDC、NVDAon 市值 30 USDC，NVDA 和 JUP 各占目標 50%。JUP 市值 120 USDC 時不用交易，60 USDC 時[兩家各減碼 25%](screens/basket-issuer-rebalance.png)，180 USDC 時只買選定的 NVDAon。另驗證整體加碼和[定期定額](screens/basket-issuers.png)各只分配一次 NVDA 的預算。
- 完整 Node 測試在 UTC 和 Asia/Taipei 各通過 449 項。Android Release 建置完成，lint 回報 0 個錯誤、2 個警告。使用 Chromium、模擬錢包回覆和報價驗證，未在實體手機或主網下單。

## 1.9.0 組合交易

- [配置與分配](../tests/basket.test.mjs)、[儲存與匯入](../tests/basket-store.test.mjs)和[批次交易](../tests/basket-orders.test.mjs)涵蓋比重、最小單位取整、定期定額預算、錢包餘額、報價失敗和逐筆進度。完整 Node 測試於 UTC 和 Asia/Taipei 各通過 433 項。
- [跨頁操作](../tests/basket-ui.cjs)從 Android 測試橋接載入追蹤組合，離線試算，複製並貼上配置，再儲存、重新載入與移除。檢查繁中、英文及 320 像素寬度下的畫面。
- [交易操作](../tests/trading-ui.cjs)以模擬錢包和報價確認 100 USDC 分成兩筆，第一筆完成時[第二筆仍待確認](screens/basket-partial.png)。[再平衡](screens/basket-rebalance.png)先賣出估值 40 USDC 的 WBTC，賣款尚未反映時會暫停，之後最多動用最低收款 39.8 USDC 買入 JUP，保留原有 USDC。[定期定額](screens/basket-schedule.png)測試涵蓋存款待確認與缺少排程編號，兩者都不會自動重送。
- 原生端回覆均為模擬。Android Release 建置、原生測試與直連資源檢查通過，Release lint 回報 0 個錯誤、2 個警告。本次未在實體手機或主網執行交易。

## 股票代幣流動性通知（2026-12-19 UTC）

- [流動性測試](../tests/liquidity.test.mjs)核對名錄的合約格式與唯一性、跨清單去重、未持有股票、自訂代幣、共用報價批次和跨鏈同址。另測首次檢查不通知、原本沒有流動性的代幣首次可交易、恢復或重新加入不重複通知、備援價格、過期、缺少欄位、故障和區塊倒退。完整 Node 測試在 UTC 和 Asia/Taipei 各通過 371 項。
- [Chromium 操作測試](../tests/ui.cjs)以兩份自選清單模擬 Android 啟動。初次檢查已有流動性的 SPCXx 不顯示，NVDAx 與 NVDAon 在下次啟動首次可交易時出現[兩則通知](screens/liquidity-notifications.png)。另測[部分查詢失敗](screens/liquidity-partial.png)時保留有效通知、HTTP 429 限流與重試時間、三條鏈全部失敗、重啟後保留錯誤及成功後清除。也驗證了授權、已讀、明細、手動重查、停用啟動報價與刪除清單。[原生測試](../tests/native/PriceGrantTest.java)驗證通知專用及合併報價工作只能查詢授權範圍內的公開代幣。
- 透過 curl 把 Jupiter 對 NVDA、AAPL 和 SPCX 的正式回應交給 App 的報價流程。六個 Solana 上的 xStocks、Ondo 代幣都取得有效美元價格和正流動性。初次檢查和重播相同回應都產生 0 則通知。Ethereum 和 Arbitrum 使用模擬交易池。未在實體 Android 手機測試或送出交易。
- 用兩份相同的清單模擬檢查全部 1,089 個股票與 ETF 代號。每輪查詢 3,407 個不重複的鏈上合約。首輪已有流動性的合約不通知，下一輪 2,085 個合約首次符合條件，收到 2,085 則通知。全部流動性消失再恢復後沒有重複通知。

## 股票模式的五種計價幣別（2026-12-18 UTC）

以範例持倉 NVDAx、AAPLx、INTCx、ASMLx、TSLAx 測試 EUR、TIA、SOL、ATOM、OSMO。測試使用虛構的持有數量與正式行情，未連接個人錢包。

- 用 App 的 Java 行情用戶端在 JVM 查詢 Yahoo Finance 與 CoinGecko，在 393 × 852 的 Chromium 以測試橋接操作 App。相同網址重用同一輪回應。50 個 Yahoo 圖表請求和 5 個 CoinGecko 現價請求均為 HTTP 200。五種幣別、五檔股票和 1 日、1 週、1 月、3 月、1 年共 125 張股票報價圖，逐張檢查曲線、價格換算、點數、高低點與畫面寬度。另以 NVDA 操作歷史明細和縮放。
- 在專案根目錄執行 `node scripts/check-stock-charts.mjs` 可另外用正式 Yahoo API 檢查換算、走勢及 SVG。每個期間清空快取，同期間共用各股美元資料。此次 50 個請求驗證 125 張圖。當近一天沒有交易時，腳本會另外列出 `no-trades`。這項連網檢查獨立於一般測試。
- Yahoo 主站本次未出現 403。注入主站 403 後，備援站正式回傳 NVDA 和五個換算交易對的行情。另模擬兩站同時回傳 403，以實際 CoinGecko 回應驗證 25 張月線均標示「暫用代幣均價」。實際 WebSocket 收到四個加密貨幣交易對的報價，這次串流測試時美股尚未開盤。
- 以 CoinGecko 正式現價與歷史回應產生快取，再於股票模式檢查 125 張代幣均價圖和 100 張 TIA、SOL、ATOM、OSMO 持倉圖。五個 ASMLx 年線圖僅有 2026-04-14 起的資料，畫面正確提示期間不足。ASML 的 Yahoo 股價年線完整。CoinGecko 曾回覆 429，依等待時間重試後成功。
- CryptoCompare 匿名現價、歷史端點均回傳 HTTP 401 和 `API key required`。無金鑰時 App 未送出此類請求。以本機測試金鑰及模擬連線驗證授權標頭隔離、撤銷和拒絕後的冷卻。未使用有效金鑰實測付費或授權端點，亦未在 Android 實機上連網測試。
- 用同批行情驗證混合持倉的總覽。按範例設定排除 TSLAx，另四檔股票搭配 TIA、SOL、ATOM、OSMO。五種幣別和五個期間共 25 張圖都納入八項持倉，顯示總額和逐項加總相符。[休市測試](../tests/chart.test.mjs)另驗證超過四天的股價不會繼續計入歷史市值。
- [幣別與走勢測試](../tests/stock-units.test.mjs)涵蓋交易對、報價時間、跨期間切換與歷史換算。完整 Node 測試在 UTC 和 Asia/Taipei 各通過 329 項。Android Release 建置及 lint 完成，lint 回報 0 個錯誤、3 個警告。

## 自選行情

- 從一般及空白清單進入[代幣](screens/edit-token.png)或[股票](screens/edit-stock.png)編輯頁。驗證「＋」立即加入、「✓」立即移除，保留搜尋字詞和其他清單的內容。涵蓋同代號代幣、跨鏈資產與手動輸入的標的。
- 比對單筆增刪、[批次編輯](screens/edit-stock-batch.png)、清除搜尋和從詳情頁返回後的標的順序。載入下一頁後加入再移除同一檔股票，確認捲動位置不變。離開後重新點「編輯」，確認已加入的標的依最新清單順序置頂。從「顯示更多」或詳情頁仍可選擇多份清單。
- 用空白錢包及示範帳戶驗證[行情搜尋](screens/market-search.png)，涵蓋未加入標的的詳情與返回、同代號代幣、分頁、跨模式查價和[多份清單選取](screens/watch-destinations.png)。另以空白持倉從目錄找出 HYPE（`hyperliquid`）和 Costco（`COST`），以開發機 HTTPS 用戶端執行 App 查價流程，CoinGecko 與 Yahoo Finance 都回傳有效美元報價。
- 驗證搜尋結果與[詳情頁](screens/market-preview.png)的「＋」和「✓」開啟相同的[多選視窗](screens/detail-destinations.png)。每次勾選或取消勾選立即生效，移除最後一份後才恢復「＋」。模擬延遲寫入時連續點選並關閉視窗，確認變更依序保留。另模擬寫入失敗，確認勾選狀態復原並可重試。
- 驗證新增清單、批次半選、圖表縮放和個股串流。合併持倉使用股票代號，錢包代幣保留原本的鏈與代幣識別碼。
- 用模擬觸控驗證[清單內編輯](screens/watch-edit.png)，涵蓋一般捲動、長按直接拖曳、放開後拖曳把手、取消手勢、移除和返回捨棄變更。另以鍵盤 Shift+F10 進入編輯，使用方向鍵調整順序。
- [自選清單測試](../tests/watchlist.test.mjs)驗證舊清單升級、多份清單的選取及順序、跨鏈發行商去重、換股比例、未持有股票的代幣均價、缺價處理、查價範圍和走勢補查。
- [手機版操作測試](../tests/ui.cjs)在 Chromium 模擬 Android 橋接、報價與串流，涵蓋新增清單、重新命名、同名檢查、排序、確認刪除與重開後的狀態。另檢查同步期間編輯、七大指數位置與獨立授權、跨頁切換估值依據及訂閱範圍。[語言測試](../tests/languages.cjs)檢查 23 個語言與地區選項的管理清單、報價切換及編輯畫面。這些測試使用合成資料，實機連線與供應商可用性需另外驗證。

## 分鏈報價驗證（2026-12-17 UTC）

### 可重現測試

- `TZ=UTC node --test tests/*.test.mjs` 和 `TZ=Asia/Taipei node --test tests/*.test.mjs` 各通過 281 項。[25 項分鏈測試](../tests/price-router.test.mjs)使用固定回應與可控制的時鐘，涵蓋跨鏈同址、流動池選擇、缺價合批、不同幣別與資產清單並行、重複匯率請求合併、單筆報價寫入順序、限流與恢復、過期保護、股票倍率、取消與背景快取。另驗證修改 `peg` 後依基準資產重算估值與走勢，包含離線、1 比 1 掛鉤和基準缺價的情況。原有圖表、損益與股票模式仍納入測試。
- Chromium 執行 `tests/ui.cjs` 與 `tests/languages.cjs`。模擬 Android 橋接及獨立工作頁，檢查原有授權、拒絕與撤回、未知 mint 排除、選填金鑰、來源詳情、前景輪詢、背景工作與語言切換。另驗證切回 App 時只有分鏈資產也會更新報價，且不啟動鏈上同步。啟動同步新增 SPCX 持倉時，會補查股價和走勢、保留既有訂閱，並略過已查詢的 Jupiter 報價。新授權文案提供繁中、簡中及英文，其他語言先用英文。
- Android API 35 類別編譯與 `tests/native/run.sh`。新增 [PriceGrantTest](../tests/native/PriceGrantTest.java) 檢查自動與手動更新的授權範圍、進度資料、金鑰格式、跨鏈誤用、50／30／18 批次邊界、越權網址、額外欄位及取消。CI 的 Android Preview 執行 Node 測試、`assembleRelease` 和 `lintRelease`，測試不依賴線上行情。

### 正式服務抽查

以下使用開發環境的 HTTPS 請求，只帶公開資產識別碼及必要參數，未使用錢包、私人金鑰或付費方案。價格僅供核對回應格式。正式服務抽查與 CI 分開。

| 服務 | 觀察結果 |
| --- | --- |
| Jupiter | 免金鑰 `GET /price/v3?ids=…` 回 HTTP 200。WSOL、USDC 以 mint 為鍵，WSOL 取樣含 `usdPrice: 58.15082672618543`、`blockId: 482691860`、`decimals: 9`、`liquidity`、`priceChange24h` 和 `createdAt`。回應有 `x-ratelimit-current`、`-remaining`、`-reset`。依官方 [Price V3](https://github.com/jup-ag/docs/blob/1cf655b0ec0215e12a8fd24e363e2b5fc2345d91/price/index.mdx)、[OpenAPI](https://github.com/jup-ag/docs/blob/1cf655b0ec0215e12a8fd24e363e2b5fc2345d91/openapi-spec/price/v3/price.yaml) 和[限額文件](https://github.com/jup-ag/docs/blob/1cf655b0ec0215e12a8fd24e363e2b5fc2345d91/portal/rate-limits.mdx)核對每批 50 個、免金鑰每秒 0.5 次。未壓測限額。 |
| 股票代幣 | 以 CoinGecko 三個正式 ID 的 `platforms.solana` 取得公開 mint，再由 Jupiter 批次取回 SPCXx、NVDAx、NVDAon。另用 Solana 主網 `getMultipleAccounts` 比對這三個公開 mint 的顯示倍率。NVDAx 的 `usdPrice` 136.45185295634633 × 有效倍率 1.0028200945446666 等於 `usdPricePrescaled` 136.83666008247818。兩者與 `stockData.price` 135.93 含義不同。保留[精簡的真實回應](../tests/fixtures/jupiter-stock.json)，測試用顯示數量乘 `usdPrice`，並核對兩家發行商的每股均價。 |
| Osmosis SQS | `GET /tokens/prices?base=uosmo` 與多個完整 denom 的逗號批次均為 HTTP 200。OSMO、TIA、ATOM、SEI 和 Token Factory allUSDC 有值。回傳結構為「完整 base → 完整報價 denom → 十進位字串」。報價鍵為 `factory/osmo147h5x9pcj7lm0cttlaefx6sqq5vdfnmwfcqxkmjd7exqm9gc7grqhr75m0/alloyed/allUSDC`。TIA 樣本為 `"0.251869441854468421057425329811403232"`。UX／UMEE 對應的 IBC 鍵回傳 `{}`，應視為缺價。已核對 [Chain Registry](https://github.com/cosmos/chain-registry/blob/master/osmosis/assetlist.json) 的完整映射。無法區分 SQS 內部是否動用備援。 |
| CoinGecko | `GET /api/v3/simple/price` 以 `usd-coin` 及 `twd,usd` 回 HTTP 200。取樣包含 `twd: 33.1037654283976`、`usd: 0.9995943325038833`、`last_updated_at: 1797529014` 及兩種 24 小時變動。另查三個股票代幣 ID 均有美元報價。 |
| DEX Screener | 使用兩條鏈各自的正式 WETH，分別呼叫 `/tokens/v1/ethereum/{address}`、`/tokens/v1/arbitrum/{address}`。開發環境的 CONNECT 通道均回 HTTP 403，未接觸來源伺服器。兩條鏈的格式、流動池過濾和備援只通過模擬測試，仍需在可直連的網路核對正式回應。 |

另讓實際 `PriceRouter` 透過 curl 直接讀取 Jupiter、SQS 及 CoinGecko 正式回應。八個公開資產中有七個取得 TWD 價格，當輪 USD/TWD 為 33.1185。UX 回傳空物件，該次刻意未傳備援 ID，確認沒有產生零價。再以舊版 UX 的 CoinGecko ID `ux-chain` 重跑，除了匯率，只補查這個缺價 ID，HTTP 200 仍無有效價格。另查 `umee` 只收到過期資料，沒有改用相近代號補價。服務錯誤、冷卻與恢復另以固定資料驗證。

### 尚待驗證

開發環境亦阻擋 Jupiter 文件網站、DEX Screener 文件及 Osmosis 端點文件網站。Jupiter 規格另由官方文件原始碼確認。尚未在實體 Android 手機、個人 Jupiter 金鑰、實際股票拆分生效瞬間或真實斷線切網下測試。SQS 的 UX 報價可用性與 DEX Screener 兩條鏈的正式資料仍待確認。

## 1.7.3 錢包直連

1.7.3 版移除中繼服務。最新 Android 錢包支援範圍見[相容性報告](wallet-compatibility.md)，操作測試步驟見[建置說明](../BUILD.md#交易介面測試)。

[1.7.2 舊版](https://github.com/togekk39/Wallet-Balance/blob/c86311e61f86346c23abe59c6edea5f57cf81f1b/docs/wallet-compatibility.md)、[1.7.1 舊版](https://github.com/togekk39/Wallet-Balance/blob/4f3cdce9267edf10e3a4cefa640cae570c3913bd/docs/wallet-compatibility.md) 及以下歷史紀錄僅描述當時的驗收方式。新版已移除中繼連線。

## 1.7.0 交易模組（歷史紀錄）

`node --test tests/*.test.mjs` 共 256 項通過，其中 21 項為新交易測試。測試涵蓋主網和帳戶授權、拒絕變更後的訊息、代幣精度、交易對報價、限價取整、條件單、DCA、修改和取消委託、訂單簿、部分成交、IBC 與交易回報。`tests/native/run.sh` 加入固定服務路徑、方法與配對 URI 的檢查。

1.7.0 版在下方 Playwright 環境執行 `node tests/trading-ui.cjs`。測試關閉瀏覽器 DOM 儲存，攔截 WebSocket，以實際打包的 WalletConnect SDK 產生連線提案及 QR Code。接著以模擬錢包和橋接測試兩條鏈的預覽、拒絕送單、簽署回報、條件單修改、撤單前返回、領款預覽、跨鏈存款入口與中斷連線。測試不連外。另執行 `node tests/ui.cjs` 和 `node tests/languages.cjs` 做既有功能回歸測試。

本次另以公開服務查驗 Jupiter 和 SQS 報價、Token-2022 mint、Osmosis 訂單簿與指定通道，向 Jupiter 取得買賣兩方向的未簽署 V1 訂單並從 Solana RPC 讀取訊息費用。使用一次性空帳戶簽署 Jupiter 登入訊息，查詢空的委託清單後登出。沒有註冊金庫、簽署真實鏈上交易或廣播。開發版及未簽署發行版均建置成功，`lintRelease` 無問題且開發版 APK 通過 `apksigner verify`。

IBC 實測時，Osmosis 的 `channel-0`、`channel-6994`、`channel-750` 和 Celestia 的 `channel-2` 均為開放狀態，對端通道與表列資料一致。測試環境的連線代理對 Cosmos Hub 和 Noble 來源節點回覆 HTTP 403，未能從這兩條來源鏈確認可用餘額和通道。這不代表手機端也會遭拒。發行前須補驗兩條存入路徑。

### 1.7.0 發行前實機驗收清單（已停用中繼）

1. 用已設定來源的 Reown 專案驗證 Android 同機開啟、另一台裝置掃碼、拒絕配對、錢包切換及斷線。檢查重新啟動後需要重新授權。
2. 在支援的測試錢包核對 Solana 版本化交易、SPL 與 Token-2022、Jupiter 金庫及 Cosmos Direct 的實際簽署畫面。核對地區、發行商限制及服務條款。任何費用、權限或收款地址不符都應拒簽。
3. 僅在帳戶持有人明確授權的範圍內驗收主網成交、手續費、部分成交領取、訂單取消與退款、跨鏈到帳及逾時處理。這些項目不包含在自動測試中。

## 先前版本的邏輯與資料相容性

使用 Node.js 22.12 以上，在專案根目錄執行以下指令。

```sh
node --test tests/*.test.mjs
```

UTC 及 Asia/Taipei 各 296 項通過。包含原 CLI 範本的重複投資組合、註解和擴充欄位、二次匯入、資產配置回推、報價快取、成本優先順序、失敗續讀、去重與七條鏈的模擬節點回應。另以模擬節點測試連續 9 次限流、155 秒等待、213 筆明細分批完成、暫停與重複分頁防護。另測同一筆明細連續收到 15 次 HTTP 或 JSON 限流，確認依序輪過主節點與兩個核准的備援共五圈後成功，整個過程只計入一筆明細。已檢查只查餘額時也會持續輪替、所有節點限流時自動回到主節點、手動暫停可中止倒數，以及已核對與待查的交易筆數。另用 Solana 公開系統程式地址呼叫主網 getBalance、getSignaturesForAddress 和 getTransaction，三項均收到有效回覆。沒有使用任何個人錢包進行實測。

用模擬 SPCXx 驗證 3,000 筆小額交易、不同穩定幣買入、部分賣出、清倉、原始及顯示數量不同、缺少部分付款和匯率。在 Chromium 驗證手動總成本的儲存與移除、補回付款前的確認、隱藏金額、切換 USD／TWD 和單筆交易仍在等待時，已下載交易的成本可先顯示。

使用合成的 SPL 與 Token-2022 帳戶驗證節點漏列、同一帳戶重複出現、持有人不符、凍結帳戶、顯示倍率、極小餘額、舊區塊、無法核對與真正的零餘額。模擬舊快取只記錄轉出，另一次依 mint 查詢在第二個地址找回持倉。驗證遇到 429 仍可輪替，且發現一筆跨地址交易時只下載一次明細。單筆交易核對另測簽章和區塊驗證、空白資料拒寫、其他代幣不變。

已實際下載 GitHub 公共 Solana 節點目錄。以模擬節點測試名單篩選、快取及內建清單、主網驗證、429 切換、個別 `getTransaction` RPC 錯誤時繼續其他分頁、跨地址輪替補查缺少的明細，直到節點提供資料。開發網路限制了新備援網域的連線，未能實測它們的可用性。

以模擬回應重現主節點回覆 429、第一個備援的 `getSignaturesForAddress` 回覆 RPC 錯誤，再由下一個通過主網驗證的備援取得同一頁。逐一比對完整的請求內容、分頁游標、餘額及交易明細查詢次數。另測連續 20 次失敗後成功、暫停後續查、所有節點拒絕存取、格式錯誤的回應和舊版授權範圍。Chromium 驗證清單失敗時的節點切換、倒數與暫停，Android 通知的續查文案已由原生測試驗證。 另以 500 組合成資料模擬同一個分頁連續 49 次混合錯誤後才成功，核對每次查詢的分頁參數與各主機的等待期限。

CoinGecko 實測涵蓋 SOL 與範例的五種股票代幣美元和新台幣報價，以及 NVDAx 日、月和年走勢。CryptoCompare 匿名請求曾收到 401，CoinGecko 有速率限制。上述服務實測使用開發環境的 HTTP 用戶端。其他鏈及 Android 裝置的對外連線未逐一實測。

股票估值以模擬回覆驗證兩種價格來源、各發行商等權平均、跨鏈去重、不同換股比例、同一股票在不同組合的股數、排除部位、價差門檻、匯率換算、歷史行情時間對齊和過期報價。早期查詢 NVDA 曾收到 HTTP 403，後續正式行情結果見本頁開頭。

## 介面

錢包測試從示範帳戶貼上公開地址開始，確認多行貼上、重複地址檢查、Ethereum 與 Arbitrum 選鏈、節點格式、常用代幣帶入、手動成本與幣別設定。儲存後重新載入並比對匯出內容。匯入 CLI 範本後另測同一代幣分屬多組時的搜尋與修改、同步進行時的編輯限制和更新授權範圍。語言測試檢查各語系的新增地址、編輯地址、代幣及幣別視窗寬度。

```sh
npm install --no-save --no-package-lock playwright@1.62.1
npx playwright install chromium
node tests/ui.cjs
```

已有 Chromium 時可改用 `CHROMIUM=/path/to/chromium node tests/ui.cjs`。本次使用無頭 Chromium，測試程式直接載入 APK 使用的網頁資源，以記憶體替代原生橋接，攔截所有網路請求。已驗證 320 與 400 像素寬度、示範帳戶、拖曳圖表、搜尋、匯入原版設定及範例資料、編輯與匯出、投資組合表單、關閉再開啟的本機狀態、啟用前不連線、連續兩次同步只查一次已知交易明細。另以觸控事件測試短距離下拉、圖表橫向拖曳和下拉更新公開報價，檢查淺色、深色與 OLED 背景、偏好保存、恢復同步提示及更改節點、地址或追蹤代幣時重新確認。批次同步測試同時模擬 Solana 限流、Ethereum 成功和 Arbitrum 拒絕查詢，驗證倒數、暫停、再試時略過已完成的鏈，以及無效地址不發出請求。這些檢查沒有操作實際手機的檔案選擇器或系統列。

另用兩個測試地址驗證「核對持倉」不下載交易、「核對這筆交易」只查指定簽章、顯示兩個地址的比對結果且確認前不改紀錄，套用後淨變化為零且保留實際餘額。另測沒有報價時的組合數量、交易分頁仍在同步時即可查看新餘額，以及診斷摘要不保留核對簽章。

另以 320 至 400 像素寬度驗證首頁 5 項持倉、獨立的完整清單與搜尋、股票模式、估值切換、未授權前不發出股票查詢、兩家發行商價格差異 9.52% 的警示與過期股價轉回均價。Android 12 模擬器以獨立測試 App 驗證切換顯示模式和股票行情設定後，背景同步寫入新的交易檢查點仍保留設定。

### 首頁資訊與操作

- 在 Chromium 使用同一組模擬持倉和快取，分別開啟 1.5.4 的 APK 內頁面與新版總覽。400 × 860 視窗中，代幣模式的持倉清單起點從第 875 像素移至第 733 像素，股票模式從第 950 像素移至第 733 像素。內容有兩個組合，未觸發限流或偏離警示。
- 檢查 320 像素寬的股票模式在縮放後圖表頂端保持原位。平移後點「明細」，核對目前區間的最低、最高、起點及資料筆數。隱藏金額後，明細內的金額同時遮蔽。
- 使用 27 項可計價資產（其中 8 項有完整歷史）和另一項未計價持倉模擬 CoinGecko 429。確認首頁只顯示一個「缺價」按鈕，點開能查看 8 / 27、未計價提示及補價時間，關閉後沒有重設圖表或額外查詢。另測試面板開啟和收起時的自動續查、初次載入尚無圖表及離線快取。
- 首頁保留發行商偏離警示。開啟估值選單並取消股票查價授權，確認未發出股價請求。另驗證從首頁切換報價後回到代幣模式，再次選股票會保留先前選擇。

## 平移與縮放時補價

- 以 1.5.3 的圖表程式重現首次左滑後方向反轉。新版測試覆蓋在最新時間左滑、右拖回看、移回最新、放大與還原，再次右拖均向較早日期移動。在兩端反向拖動時，不需抬手或退回原本的觸控起點。另以 Chromium 模擬觸控，核對邊界提示、顯示區間及行情請求次數。

- 用 1.5.2 簽章 APK 的前端檔案、兩項合成持倉、95 天與 30 天的快取重現問題。模擬第二項收到 HTTP 429 後，從 30 天縮到 60 天只有右半段有圖，再向前移動只剩一個點。新版在同一案例的首頁和組合都能顯示 1,441 個每小時取樣，並標示只有一項持倉可計算。
- Chromium 模擬於代幣總覽和股票組合發生限流。等待中再移動，確認只查缺價標的，延遲到期後自動補齊目前範圍。另驗證第一筆報價就被限流時可恢復、離開圖表不再續查、離線操作仍能取得本機較早價格。
- 在測試機的 JVM 執行 App 的 Markets 查詢程式，讀取 CoinGecko 的 NVDAx 及 NVDAon 美元報價。每個標的 90 天各 2,161 筆，搭配合成持倉在 Chromium 驗證滑動、縮遠及進入組合，期間共兩次查詢。再移至未快取時段時各補查一次，每項回傳 2,137 筆。組合圖在同一起訖時間從 720 筆增加到 1,441 筆，往前平移後沿用快取。全程未查詢個人地址。

- 在 393 像素寬的 Chromium 手機畫面使用 CoinGecko 公開 SOL 價格，實際向右拖動並保持按住。回覆抵達前後的區間起訖毫秒值相同，畫面從 122 個取樣補到 137 個。繼續往前移動及縮遠時沿用這次的價格，全程只有一次區間查詢，錢包查詢為零。行情由測試機的 HTTPS 用戶端代替 Android 網路橋接。
- 另以 SOL 驗證 1、30 和 90 天的歷史區間，以 NVDAx 驗證一週的歷史區間。CoinGecko 超過 365 天與 CryptoCompare 的匿名查詢都收到 HTTP 401，兩年以上的資料未列入線上支援。美股和指數使用模擬回覆驗證，包含一年縮遠到兩年、股價查詢失敗保留現價，以及跨期間補載不覆蓋較新的價格。
- 原生檢查驗證限定的行情路徑、整點起始及整分鐘終止時間，拒絕倒序、超出一年、未來時段、附加參數、地址格式的代號及未授權的指數查詢。

## 跨日走勢與 Osmosis 限價單

- 在 Chromium 模擬台北時間 14 時 35 分，放入每個區間起點前 5 秒、午夜和當天最後一筆不同的報價，驗證 1 日、1 週、1 月、3 月、1 年的起訖、起算報價與漲跌。另測月底、閏年、全部期間、回到前景後保留自訂區間及還原當下時間。另測同一價格取樣區間的兩側、組合只有部分成分擁有早期價格、來源僅回傳當天及補載後重新計算。
- 使用全零測試地址查詢 Osmosis LCD 與 SQS。官方 SQS 回傳完整的空清單，另以公開訂單簿合約驗證費率查詢。非空掛單使用模擬資料。驗證買賣方向、先前已領取、不同小數位、超出訂單大小的成交量、限流重試、撤回授權、費率缺失、重複訂單及不完整回覆保留舊餘額。
- 檢查「錢包」及鏈詳情入口、批次取消勾選、單鏈重新確認、個別訂單明細、過濾、金額遮罩、離線重開和空單清除。原生傳輸測試會拒絕未授權地址、額外參數、其他主機及不同合約指令。

## Yahoo Finance WebSocket

- 在 JVM 使用 OkHttp 和本機 WebSocket 伺服器，送入模擬的 Yahoo v2 訊息。驗證 SPCX、USD/TWD 和七項指數共用連線、斷線後重訂、取消個股時指數繼續接收。另測無效訊息、商品類別、交易時段、時間與代號白名單。
- `tests/native/run.sh` 會執行報價解碼測試。將環境變數 `STOCK_SOCKET_CLASSPATH` 設為 OkHttp 4.12、Okio JVM 3.6 和 Kotlin 標準函式庫的 JAR 路徑清單，即可加跑訂閱及重連測試。
- 瀏覽器以模擬報價驗證股價、匯率分批更新，HTTP 403 時保留估值，七項指數更新時不需定時查價。另有邏輯測試涵蓋只補查缺少的代號、歷史資料晚到、切換幣別、撤回授權和單次背景工作。
- 早期測試的雲端代理在連線至 Yahoo WebSocket 前回覆 HTTP 403。上述測試無法確認 Yahoo 當下是否對每個代號提供推播。仍需在 Android 實機驗證 SPCX 和指數行情。

## 指數與鏈詳情測試

- 模擬七個指數的報價、跨期查詢、前收、延遲、休市、授權撤回與限流。320 像素 OLED 及 400 像素淺色畫面檢查搜尋、展開、手勢和下拉更新。指數圖的盤中時段可放大或往前平移。
- 測試 Cosmos 多地址和分頁資料、微量獎勵、解綁時間與 UX 借貸淨額。另測 SOL 質押帳戶去重、上期獎勵缺值、隱藏金額、ETH 手動紀錄不增加持倉。
- 以模擬新聞與提案驗證不受信任的網址不會進入按鈕，確認目的網站前不開連結，開啟指數與公告不送出錢包或資產價格請求。無任何交易簽署或實際投票。
- 公開查詢驗證 Celestia、Osmosis 的治理回應及 Sei 的 v1beta1 回應，並確認 Solana 基金會的 SGP 文件清單、Agave 發布消息與 Ethereum EIP 公開提案。測試環境對 Yahoo Finance、Google 新聞、部分論壇、UX 和投票網站的連線受限，無法保證手機上各外部服務的可用性。

## 原生網路與封裝

使用 JDK 17 或以上，提供測試用的 Android JSON 實作。

```sh
curl -fsSL https://repo.maven.apache.org/maven2/com/vaadin/external/google/android-json/0.0.20131108.vaadin1/android-json-0.0.20131108.vaadin1.jar -o ../android-json.jar
ANDROID_JSON_JAR="$PWD/../android-json.jar" ./tests/native/run.sh
./gradlew lintRelease
```

模擬連線執行 74 項節點傳輸檢查（含 HTTP 429、秒數與日期形式的 Retry-After）、55 項公開報價網址與授權檢查及 61 項公告來源與外部連結檢查。另驗證單鏈及七鏈通知的計數、分頁、限流倒數、暫停和隱私欄位。測試目錄的 MainActivity 只提供限長文字讀取方法。實際 App 由 Android Gradle Plugin 建置。Lint 未報告問題，zipalign、apksigner 的 v2 與 v3 檢查均通過。APK 宣告 `INTERNET`、`FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_DATA_SYNC` 及 `POST_NOTIFICATIONS`。檔案透過系統選擇器授權。

Android 12 軟體模擬器已成功安裝 APK 並完成覆蓋安裝。以相同的 Vault.java 獨立測試 Android Keystore，確認繁中資料讀寫、兩個儲存區隔離、重複儲存產生不同密文、竄改後拒讀和清除。未使用實體手機。

另從原始碼 ZIP 解壓並離線建置，逐檔比對 APK 中的 DEX、Manifest、資源與前端檔案，內容一致。再以 Chromium 載入解壓後的畫面，將檔案橋接替換為記憶體、網路橋接替換為開發機 HTTPS 用戶端，查詢 Solana 公開系統程式的餘額和 CoinGecko SOL 報價，成功顯示包含 370 個取樣點的歷史行情。這項檢查有實際行情資料，未使用 Android 的網路堆疊。

介面另驗證組合名稱中的 HTML 只以文字顯示，以及新增 Solana 地址後仍保留既有地址的交易紀錄和同步進度。

## 區間切換與背景同步

- 使用先前版本的待補資料結構和合成 v1 交易，驗證同一筆待補明細可補回正確的代幣淨增量，下一輪不再下載。模擬四個節點分別回覆版本不相容、缺少明細、逾時和 HTTP 429，確認輪回主節點後能以原始 JSON 補回，且 `-32602` 的舊版相容請求不影響下一個節點。未使用個人簽章或地址。

- 以 Chromium 多點觸控驗證從一日及一月走勢直接平移、縮小到更長期間、放大再移出初始日期、長按查價與雙點還原。比對自訂區間的高低點、末值及歷史清單。另驗證搜尋返回、篩選重設與窄螢幕同步按鈕。
- 模擬僅有一天快取的帳戶，以及快取兩端有價格、中段缺少資料的情況。驗證按下按鈕、向右拖曳或捏合查看較早資料時立即查價。手指還未放開時就能補上價格，繼續移動時仍保持觸控操作，快速切頁會忽略遲到的回覆。移回已快取區間及離線瀏覽沒有多發行情請求，全程未發出錢包查詢。另測股價、匯率的跨期間快取及只有部分資料的圖表。

- Chromium 測試把同步程式和錢包畫面分開載入。模擬限流、一鍵同步時重開畫面、從通知暫停、通知未授權、畫面關閉後完成重試，並確認沒有多送查詢。另驗證單鏈與全部鏈的進度條、處理 42 筆交易時遇到 429 輪回主節點、重開畫面後明細進度繼續增加。測試使用記憶體橋接與模擬節點。
- 在交易同步時收合、展開、按返回鍵和點通知，驗證沿用同一輪同步。驗證搜尋焦點、切換圖表與幣別、下拉更新、瀏覽組合、阻止衝突的編輯、收合時查看結果與保留外觀視窗。另在 Android 12 模擬器以測試 App 執行相同的 Vault 程式碼，確認變更行情開關和幣別後，後續交易存檔仍保留這兩項設定，其他欄位不能經此介面改寫。
- 另以開發機下載 CoinGecko 的 SOL 及 NVDAx 一日與一年美元走勢，提供給 Chromium 的本機橋接。確認總覽、兩個單一標的和股票組合在切換期間時，日期、曲線和高低價均變動。重新開啟快取區間未再下載相同資料。測試持有數量為虛構值。
- Android 12 模擬器使用測試用工作程式取代無法啟動的 WebView，搭配實際 `SyncService` 驗證畫面銷毀後保留前景服務、收合與展開通知、七條鏈各自的進度條、429 倒數、通知暫停動作和作業結束後移除服務。完整 Android WebView、Android 13 以上通知授權和廠牌省電限制尚待實機確認。
- Android 12 模擬器以獨立測試 App 執行相同的 `SyncService`、`Vault` 和 `SyncRecord`。用替代工作程式模擬渲染程序故障、主動結束測試程序，確認 Android 重新交付後能讀回加密紀錄、略過已完成的鏈。另呼叫時限回呼並測試手動暫停，檢查結束原因、通知和移除已結束工作授權。沒有在 Android 15 等待實際背景時限。
- Chromium 另測無法讀取本機資料、重新開啟後查看中斷原因、Android 延遲交付工作的畫面接續、缺少明細時自動補查和節點事件展開。原生單元測試確認未經核准、已暫停、已完成的工作不能恢復，通知與摘要移除敏感欄位。

## Android 模擬器的限制

測試環境無 KVM，使用軟體模擬的 x86_64 Android 12。系統 WebView 91 在啟動渲染程序時失敗，獨立的測試頁面也出現相同情形。已確認 App 可以顯示原生錯誤提示和重試選項。更新為相同官方簽章的 WebView 113 後仍在這個模擬環境觀察到渲染程序失敗。APK 的安裝、原生加密測試和 Chromium 介面測試無法取代 Android 實機操作驗證。建議首次使用先確認能看見示範圖表，再以範例檔測試。

## Beta 覆蓋安裝

在 Android 12 模擬器先安裝舊版 Luma Preview，再用同一個隨機測試值分別簽署版本代碼 1001、1002 的 Luma Beta。兩個 App 可同時安裝。使用 `adb install -r` 更新至 1002 成功，套件 UID 與首次安裝時間不變。測試未使用個人錢包資料。另以不同簽章與較低版本代碼測試發布檢查，兩者均遭拒絕。
