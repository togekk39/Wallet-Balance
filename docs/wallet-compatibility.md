# Luma 1.7.1 錢包相容性與測試報告

一般使用者請先看[連線及主網交易說明](trading.md)。這次在 PR #2 的 `codex/walletconnect-trading` 分支更新。**尚未在 Samsung Galaxy A55、Android 17、OneKey App 或實體硬體錢包驗收。** 測試沒有執行主網成交、存提、撤單或使用真實資金。

## OneKey 能力表

| 路徑 | 官方實作與可查證範圍 | Luma 行為 |
| --- | --- | --- |
| Android App | 已從 [OneKey 6.8.0 官方 Release](https://github.com/OneKeyHQ/app-monorepo/releases/tag/v6.8.0) 下載 APK，用 `aapt2` 核對 `so.onekey.app.wallet`、`onekey-wallet`、`wc`，用 `apksigner verify --print-certs` 核對簽署憑證。 | 先驗證 Android App Link 的網域關聯或官方 APK 憑證，且只交給指定套件。未安裝時提供不帶配對碼的官方下載頁。無法核實的安裝來源會被阻擋。 |
| WalletConnect Solana | [6.8.0 的 namespace 和方法表](https://github.com/OneKeyHQ/app-monorepo/blob/v6.8.0/packages/shared/src/walletConnect/constant.ts) 與[開發分支快照](https://github.com/OneKeyHQ/app-monorepo/blob/795f91214d613b6dcba9e77245a46b6876f79ee8/packages/shared/src/walletConnect/constant.ts) 均未啟用 `solana`。沒有可確認的 OneKey WC 主網 chain ID、四種簽署方法或回傳格式。 | 已做安全啟動與能力協商。使用 OneKey App 管理硬體帳戶同樣受限。即使成功啟動或收到其他鏈授權，仍不能當作已連上 Solana。 |
| WalletConnect Osmosis | 同一份表未啟用 `cosmos`，無 `cosmos:osmosis-1` Direct 授權的證據。 | 不列為 Osmosis 專用錢包。 |
| 注入式 Solana provider | [偵測](https://github.com/OneKeyHQ/docs/blob/e0c478d44297c73dfbf1fc888d15c94fc3bf9e9b/connect-to-software/webapp-connect-onekey/solana/detecting-the-provider.md)及[傳送交易](https://github.com/OneKeyHQ/docs/blob/e0c478d44297c73dfbf1fc888d15c94fc3bf9e9b/connect-to-software/webapp-connect-onekey/solana/sending-a-transaction.md) 文件針對會注入 `window.$onekey.solana` 的環境。 | Luma WebView 僅載入內建前端。未依賴 provider，也未放寬跨站、頁框、檔案或明文網路權限。 |
| MWA | [Android Manifest](https://github.com/OneKeyHQ/app-monorepo/blob/795f91214d613b6dcba9e77245a46b6876f79ee8/apps/mobile/android/app/src/main/AndroidManifest.xml) 及發行 APK 中未見 `solana-wallet` 本機協定宣告。 | 僅列出手機確實能處理 MWA Intent 的錢包。無法確認 OneKey 支援 MWA。 |
| 硬體與 AirGap | [OneKey Solana QR 實作](https://github.com/OneKeyHQ/app-monorepo/blob/795f91214d613b6dcba9e77245a46b6876f79ee8/packages/kit-bg/src/vaults/impls/sol/KeyringQr.ts) 使用 [Keystone Solana SDK](https://github.com/OneKeyHQ/app-monorepo/blob/795f91214d613b6dcba9e77245a46b6876f79ee8/packages/qr-wallet-sdk/src/chains/AirGapSolSDK.ts)。[Hardware SDK](https://github.com/OneKeyHQ/docs/blob/e0c478d44297c73dfbf1fc888d15c94fc3bf9e9b/connect-to-hardware/hardware-sdk/api-reference/solana/solsigntransaction.md) 可直接與相容裝置通訊，另需裝置通道與權限。 | 本版選擇 AirGap。以 Solana 公開地址、XFP 及路徑組成 `sol-sign-request`，先驗證隨機挑戰，再依每次確認簽署序列化訊息。回傳單張 `sol-signature` 必須符合 UUID 和 Ed25519 簽章。沒有新增 USB 或藍牙控制。硬體型號、韌體、訊息簽署與實際掃描速度仍待驗收。 |

發行 APK 的憑證 SHA-256 為 `f5cc38b706a5c1d6f094785dfdf58e093ce3314e35a7f35b2a79c1050c07e384`。這是 OneKey 的憑證。Google Play 或未來換簽版本若無可驗證的網域關聯且憑證不同，Luma 會拒絕開啟配對。維護者須從官方來源重新查證後才能更新。

本次環境無法直接讀取部分開發者網站，改以官方原始碼、發行 APK 及文件儲存庫交叉核對。另可查閱 [OneKey 行動連結](https://developer.onekey.so/en/connect-to-software/mobile-deeplinks/)、[Solana AirGap](https://developer.onekey.so/en/air-gap/solana/)、[硬體支援](https://developer.onekey.so/en/hardware-sdk/concepts/chain-support/) 及 [Android 路由程式](https://github.com/OneKeyHQ/app-monorepo/blob/795f91214d613b6dcba9e77245a46b6876f79ee8/packages/kit/src/routes/config/deeplink/index.ts)。WalletConnect Pay 的專屬付款邏輯無法證明一般 dApp 的 Solana RPC 相容。

## 實作範圍與限制

### Solana

依 [Reown Solana RPC](https://github.com/reown-com/reown-docs/blob/856aef694f56f60d3bbe9adc553a91ed11554c4f/advanced/multichain/rpc-reference/solana-rpc.mdx) 核對 WalletConnect 主網 `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`。下表說明通用協定，尚未取得 OneKey 的實機回應。

| 方法 | 使用方式 |
| --- | --- |
| `solana_signTransaction` | 必要。送出 Base64 交易，接受 Base58 簽名或包含已簽署交易的回應。驗證原始訊息、簽署位置和 Ed25519，再把該帳戶簽章放回原交易，保留其他簽名。 |
| `solana_signMessage` | 選用。傳送公鑰及 Base58 訊息，驗證 Base58 簽名。沒有這項授權仍可使用相容市價及固定限價。Trigger V2 與 DCA V2 的登入需要它。 |
| `solana_signAllTransactions` | 本版一次只核對一筆。批次簽署無法單獨滿足需求。 |
| `solana_signAndSendTransaction` | 錢包會直接廣播，結果為交易 ID。Luma 不請求這個方法，避免與 Jupiter `/execute` 重複送出。 |

[Solana Mobile Wallet Adapter](https://github.com/solana-mobile/mobile-wallet-adapter/tree/6dd6f876ca97b6a7b0c56f064c0c3b85ced9c3fd/android) 採用原生 Java SDK 2.1.1，與目前編譯 SDK 35 相容。MWA 2.0 使用 `solana:mainnet`，舊協定指定 `mainnet-beta`。每次簽署重新授權，限制同一 Android 套件並核對公鑰和版本。MWA 新協定的 `signTransactions` 是選用功能，僅提供 sign-and-send 的錢包會停止。沒有持續開啟的 MWA 帳戶事件通道，因此外部切換帳戶會在下一次重新授權時偵測。WalletConnect 帳戶或網路事件則立即使舊報價和待簽署交易無效。

[Jupiter 額度](https://developers.jup.ag/portal/rate-limits) 與 [HTTP 狀態](https://developers.jup.ag/portal/responses) 按主額度及 Swap 執行額度分開節流。代幣搜尋快取 60 秒，無 taker 試算 3.5 秒。登入、簽署、撤單、交易和個人資料不共用快取。不會在背景輪詢。金庫風險及退回流程詳見[委託說明](trading.md)。

Legacy、v0、SPL、Token-2022、xStocks 及 Ondo 使用同一套原始代幣數量與 mint 檢查。市價單在簽署前執行 `simulateTransaction`，檢查支付、最低收款、網路費、額外扣款和代幣權限。節點若缺少餘額快照或巢狀指令，會拒絕簽署。模擬不能保證最終成交或涵蓋所有程式行為，仍需在錢包核對。20 秒市價時限可能不足以完成硬體 QR 往返，逾時需重新預覽。

### Osmosis

優先使用已安裝的 Keplr。依 [Keplr WC Client 0.13.41](https://www.npmjs.com/package/@keplr-wallet/wc-client/v/0.13.41) 和 [Cosmos Kit Keplr Mobile 2.17.2](https://www.npmjs.com/package/@cosmos-kit/keplr-mobile/v/2.17.2)，指定 `com.chainapsis.keplr` 與 `keplrwallet://wcV2`，協商 `keplr_getKey` 和 `keplr_signDirect`。其他錢包採用 [Reown Cosmos RPC](https://github.com/reown-com/reown-docs/blob/856aef694f56f60d3bbe9adc553a91ed11554c4f/advanced/multichain/rpc-reference/cosmos-rpc.mdx) 的 `cosmos_getAccounts`、`cosmos_signDirect`。兩條路徑皆需有效 WalletConnect 專案 ID。MWA 限 Solana。

只接受 `cosmos:osmosis-1` 或指定 IBC 來源主網的相符地址。核對公鑰衍生的 Bech32 地址、鏈 ID、帳號、原始 protobuf 內容、費用及 secp256k1 簽章。跨鏈存入另檢查收款錢包仍有效。市價、限價、撤單、領款及存提款共用原有的預覽與簽署流程。若錢包改寫費用或 Memo，請停止並重新預覽。

**Cosmostation Android 1.10.52 暫不列為支援。** 官方[確認畫面](https://github.com/cosmostation/cosmostation-android/blob/v1.10.52/app/src/main/java/wannabit/io/cosmostaion/ui/main/dapp/PopUpCosmosSignFragment.kt) 使用 `doc.auth_info_bytes` 等欄位，[WC 簽署回呼](https://github.com/cosmostation/cosmostation-android/blob/v1.10.52/app/src/main/java/wannabit/io/cosmostaion/ui/main/dapp/DappActivity.kt) 另讀 `signDoc.authInfoBytes` 等欄位及十六進位資料。無法確認兩者始終相同，因此未採用雙份交易內容的變通做法，也不自動降級為 Amino。

## 驗收紀錄

| 項目 | 結果 | 邊界 |
| --- | --- | --- |
| `node --test tests/*.test.mjs` | 268 項通過 | 包含本次新增的 12 項。使用本機簽章向量和模擬服務，沒有主網廣播。 |
| `tests/native/run.sh` | 通過 | 空白設定、預設值、自訂覆寫、恢復預設、白名單、單次編碼、Retry-After、同步與公開資料測試。測試資料不會寫入 APK。 |
| `tests/trading-ui.cjs` | Chromium 模擬通過 | 實際打包的 WC SDK 搭配本機中繼替身。缺少 OneKey、啟動、切換視窗返回、QR 請求與取消、無 ID 的 MWA、帳戶切換、雙語、三種外觀和兩鏈交易流程。 |
| `tests/ui.cjs`、`tests/languages.cjs` | Chromium 回歸通過 | YML 匯入匯出、持倉、歷史、成本、同步狀態、離線、語言切換和窄螢幕。未在持有舊資料的 Android 手機上覆蓋安裝。 |
| `tests/signing.py`、`tests/beta-plan.py` | 通過 | 固定簽章測試向量、分支多提交和版號配置。實際下載的 Beta 由發行流程另行核對前版。 |
| `npm ci --ignore-scripts`、`npm run bundle`、`npm audit --omit=dev` | 通過 | 選定瀏覽器相容層並固定已修補的 uuid。重建輸出相同，稽核時已知弱點為 0。 |
| Android Debug、Release、`lintRelease` | 本機建置通過 | CI 另外核對 `wc_project` 是否符合實際 Repository Variable。實際有無 ID 請以每版 Release 說明為準。 |
| Galaxy A55、Android 17、OneKey App 與硬體、Keplr、MWA、相機 | **未實機驗收** | 需要實機檢查安裝保留資料、主網空帳戶授權與拒絕、離開再返回、硬體掃描、簽章格式及簽署時限。實機驗證不得自行動用資金。 |

在有實際專案 ID 的建置上，應先核對 Release 說明，再於乾淨安裝及舊版空字串設定兩種情況檢查「進階設定 → WalletConnect」顯示內建服務。以空錢包試連，切換帳戶、拒絕或取消，確認舊預覽無法送出。Android 若終止 Luma 程序，應要求重新配對。實際 Reown 授權與真實上鏈交易均未列為通過。

## 本次修改檔案

| 範圍 | 檔案 |
| --- | --- |
| CI 與 Android 建置 | `.github/workflows/android-preview.yml`、`.github/check-project.py`、`.github/publish-beta.sh`、`build.gradle`、`gradle.properties`、`app/src/main/AndroidManifest.xml` |
| `app/src/main/java/app/luma/wallet/` | `MainActivity.java`、`Trading.java`、`WalletLinks.java`、`MobileWallet.java`、`SignatureScan.java` |
| `app/src/main/assets/` | `app.js`、`trading.js`、`trading.css`、`trade-view.js`、`trade-core.js`、`wallet-session.js`、`solana-wallets.js`、`jupiter.js`、`osmosis-trade.js`、`vendor/airgap.js`、`vendor/LICENSE-trading.txt` |
| `trading/` | `package.json`、`package-lock.json`、`build.mjs`、`airgap.js`、`airgap-shim.js`、`base58check.js` |
| 測試 | `tests/wallets.test.mjs`、`tests/native/TradingTest.java`、`tests/trading-ui.cjs` |
| 文件及模擬截圖 | `README.md`、`BUILD.md`、`docs/trading.md`、`docs/verification.md`、`docs/wallet-compatibility.md`、`docs/screens/wallet-sheet.png`、`docs/screens/osmosis-sheet.png` |
