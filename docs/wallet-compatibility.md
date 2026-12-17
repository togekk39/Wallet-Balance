# Luma 1.7.2 熱錢包相容性與測試報告

[PR #2](https://github.com/togekk39/Wallet-Balance/pull/2) 的 Android 選單只列 Gem Wallet 與 OneKey。使用者在外部 App 選擇熱錢包帳戶。Luma 可以驗證套件、授權帳戶與簽署內容，無法透過 WalletConnect 判斷私鑰的保存方式。

## 一般使用者與維護者

一般使用者在已啟用的版本點「交易 → Solana → 連結錢包 → Gem Wallet」，核對主網與帳戶後在錢包核准。每筆交易另行預覽及簽署。無需輸入 ID、註冊 Reown、複製連線碼或掃碼。

維護者需[一次設定](../BUILD.md#維護者只需設定一次) Luma 專用的 `LUMA_WC_PROJECT_ID`。CI 會將這個公開識別碼打包並檢查簽署後的 APK。請以各版 Release 說明確認有無內建。未啟用時仍可追蹤、查行情及試算。啟用服務不會新增錢包缺少的簽署方法。

## WalletConnect 能力

| Android 熱錢包 | Solana 主網 | Osmosis 與 IBC | Luma 的處理 |
| --- | --- | --- | --- |
| Gem Wallet | 官方 Android 程式碼列出 `solana_signTransaction`、`solana_signMessage`。本機已模擬這兩種回覆。 | 未列出 Cosmos。 | 服務已啟用且 App 驗證通過時直接發起 Solana 配對。 |
| OneKey 6.8.0 | 官方 WalletConnect 設定未啟用 Solana，沒有可確認的回傳格式。 | 同一份設定未啟用 Cosmos。 | 顯示限制。若安裝新版且已啟用連線，可主動嘗試重新授權。 |

- **Solana** 只接受 `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` 帳戶與純交易簽署。訊息簽署只供需要驗證身分的功能使用。Gem 發起配對時不要求事件，若收到帳戶、鏈或授權變更仍會使舊預覽失效。交易可接受簽章或完整簽署交易，須核對原始內容與 Ed25519 簽章。拒絕以批次或先行廣播取代簽署。Jupiter `/execute` 不會自動重送。
- **Osmosis** 需要 `cosmos:osmosis-1`、`cosmos_getAccounts` 與 `cosmos_signDirect`。IBC 存入還須核對來源鏈。這兩款錢包目前都無法用來下單、撤單、領取、提領或簽署 IBC。既有的交易邏輯以模擬授權回歸測試。
- **連線狀態** 只有取得未過期、主網與方法正確的授權才會顯示已連線。錢包啟動、回到前景與開啟下載頁都不算授權成功。配對只在記憶體保留。詳細風險見[交易說明](trading.md)。

## 官方證據與 Android 身分檢查

- Gem Wallet 的 [Android Manifest](https://github.com/gemwalletcom/gem-android/blob/eed4e2e1d58b412719ff661a7a89b345bdd25fca/app/src/main/AndroidManifest.xml) 和 [MainViewModel](https://github.com/gemwalletcom/gem-android/blob/eed4e2e1d58b412719ff661a7a89b345bdd25fca/app/src/main/kotlin/com/gemwallet/android/MainViewModel.kt) 接受原始 `wc:` URI。[命名空間](https://github.com/gemwalletcom/gem-android/blob/eed4e2e1d58b412719ff661a7a89b345bdd25fca/data/repositories/src/main/kotlin/com/gemwallet/android/data/repositoreis/bridge/Namespace.kt)及[授權邏輯](https://github.com/gemwalletcom/gem-android/blob/eed4e2e1d58b412719ff661a7a89b345bdd25fca/data/repositories/src/main/kotlin/com/gemwallet/android/data/repositoreis/bridge/BridgesRepository.kt)列出 Android 端方法。另核對 [Solana 請求](https://github.com/gemwalletcom/core/blob/8a173f8d5fa048732163fb88acaafb2af4292ab9/crates/gem_wallet_connect/src/request_handler/solana.rs)和[簽章回覆](https://github.com/gemwalletcom/core/blob/8a173f8d5fa048732163fb88acaafb2af4292ab9/crates/gem_wallet_connect/src/response_handler.rs)。核心程式庫支援的個別方法仍須以 Android 端實際授權為準。
- OneKey 的[官方行動連結](https://developer.onekey.so/en/connect-to-software/mobile-deeplinks/)、[6.8.0 設定](https://github.com/OneKeyHQ/app-monorepo/blob/v6.8.0/packages/shared/src/walletConnect/constant.ts)及[開發分支快照](https://github.com/OneKeyHQ/app-monorepo/blob/cddd2a11bbfd1408da314472da2890491b136e1e/packages/shared/src/walletConnect/constant.ts)分別說明啟動方式和支援鏈。Luma 優先使用已驗證的 `https://app.onekey.so/wc/connect/wc`，也支援 `onekey-wallet://wc`，僅編碼一次。OneKey 內建瀏覽器的 Solana provider 不會自動注入 Luma。
- 用 `aapt2` 與 `apksigner` 核對官方 APK。每次啟動前重新檢查指定套件、Android 12 以上的已驗證網域或下表憑證。商店版本可能採用不同憑證。兩種驗證都不通過時拒絕傳送。下載頁只接受內建網址，不含配對資料。

| 官方 APK | 套件 | 簽署憑證 SHA-256 |
| --- | --- | --- |
| [Gem Wallet 1.3.100](https://github.com/gemwalletcom/gem-android/releases/tag/1.3.100) | `com.gemwallet.android` | `b57d7024a923b36a3538e19ed2199ec1e2003b73601e9b0fd7d2affaafa1717b` |
| [OneKey 6.8.0](https://github.com/OneKeyHQ/app-monorepo/releases/tag/v6.8.0) | `so.onekey.app.wallet` | `f5cc38b706a5c1d6f094785dfdf58e093ce3314e35a7f35b2a79c1050c07e384` |

## 測試結果

| 範圍 | 本次結果 |
| --- | --- |
| 邏輯與設定 | `node --test tests/*.test.mjs` 通過 269 項。原生測試通過，涵蓋新安裝與舊版空值、自訂及恢復預設、配對 URI 格式和連結白名單。 |
| 模擬連線 | `tests/trading-ui.cjs` 使用打包的 WalletConnect SDK 和攔截的中繼檢查兩次新配對、缺 ID、未安裝、無法驗證、切回前景及中英文選單。以模擬錢包驗證拒簽、取消、逾時、錯鏈、缺方法、帳戶變更、v0 簽章、Jupiter 節流與防重送、Osmosis 下單撤單、領取及存提款。 |
| 既有介面 | `tests/ui.cjs`、`tests/languages.cjs` 通過，含 YML、持倉、成本、歷史資料、語言和外觀。 |
| Android 與打包 | Debug 和未簽署 Release 建置通過，`lintRelease` 無問題。Debug 簽章、簽署回歸測試及 Beta 版號測試通過。重新打包前端成功，正式相依套件稽核未報漏洞。 |
| 實機待驗收 | 未使用 Galaxy A55 / Android 17 驗證覆蓋安裝、真實中繼、錢包回跳或簽署。尚無法確認 Gem Wallet 對 Legacy、v0、SPL、Token-2022、xStocks、Ondo 及各種 Jupiter 訂單的實機相容性。未使用真實資金、廣播或成交。 |

實機請先以空帳戶核對安裝來源、主網、地址、拒絕與取消、逾時、重新配對、切換帳戶及中斷連線。切換 App 後請檢查待簽署內容。若授權與金額無法核實，請取消。

## 本次變更清單

相對於 [上一版](https://github.com/togekk39/Wallet-Balance/commit/4f3cdce9267edf10e3a4cefa640cae570c3913bd) 共 34 個檔案。M 表示修改，D 表示移除。只保留兩款熱錢包入口，移除 MWA、硬體 QR 掃描、Keplr 專用入口及相關相依套件。保留存入地址的顯示功能。

```text
D  app/src/main/assets/solana-wallets.js
D  app/src/main/assets/vendor/airgap.js
D  app/src/main/java/app/luma/wallet/MobileWallet.java
D  app/src/main/java/app/luma/wallet/SignatureScan.java
D  gradle.properties
D  trading/airgap-shim.js
D  trading/airgap.js
D  trading/base58check.js
M  .github/check-project.py
M  .github/publish-beta.sh
M  BUILD.md
M  README.md
M  app/src/main/AndroidManifest.xml
M  app/src/main/assets/app.js
M  app/src/main/assets/trade-view.js
M  app/src/main/assets/trading.css
M  app/src/main/assets/trading.js
M  app/src/main/assets/vendor/LICENSE-trading.txt
M  app/src/main/assets/wallet-session.js
M  app/src/main/java/app/luma/wallet/MainActivity.java
M  app/src/main/java/app/luma/wallet/Trading.java
M  app/src/main/java/app/luma/wallet/WalletLinks.java
M  build.gradle
M  docs/screens/osmosis-sheet.png
M  docs/screens/wallet-sheet.png
M  docs/trading.md
M  docs/verification.md
M  docs/wallet-compatibility.md
M  tests/native/TradingTest.java
M  tests/trading-ui.cjs
M  tests/wallets.test.mjs
M  trading/build.mjs
M  trading/package-lock.json
M  trading/package.json
```
