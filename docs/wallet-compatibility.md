# Luma 1.7.6 直連與測試報告

**本版已移除 Reown 和 WalletConnect。** 無須設定 Project ID。APK 與 OneKey 瀏覽器網頁是獨立的執行環境，不傳送配對碼、不互相轉交簽署權限。

## 可以使用的範圍

| 環境 | Solana | Osmosis 與 IBC |
| --- | --- | --- |
| Luma APK → OneKey 或 Gem Wallet | 已實作指定套件的本機 MWA 授權與簽署。兩款已核對的錢包都未宣告這個入口，因此目前仍無法直連。 | 兩款錢包都未查到可由外部 Android App 直接呼叫的 Direct 簽署。 |
| OneKey 內建瀏覽器 → Luma 靜態交易頁 | 使用 OneKey 註冊的 Wallet Standard，要求主網帳戶與純交易簽署。需要登入才另查訊息簽署。 | 使用 OneKey 的 `$onekey.cosmos`。每個主網分別授權，僅接受經驗證的 secp256k1 Direct。 |
| Gem Wallet Android | 未查到可供 Luma 直接呼叫的交易簽署入口。 | 未確認支援。 |

在 OneKey 內建瀏覽器開啟 [GitHub Pages 交易頁](https://togekk39.github.io/Wallet-Balance/)，選擇主網、連結 OneKey 並選擇熱錢包帳戶。簽署前核對帳戶、操作、金額、費用及權限。請參閱[使用步驟與交易風險](trading.md)。

## 1.7.6 從 Luma 切回 OneKey

「交易 → OneKey ↗」只會啟動經驗證的 OneKey。若已安裝的 OneKey 能處理固定的 HTTPS 交易頁網址，Luma 便把它交給該套件。否則只啟動錢包。兩條路徑都不夾帶帳戶、訂單或授權請求，不會轉到其他瀏覽器，也不讀寫剪貼簿。

OneKey Android 6.8.0 的 [Android 入口](https://github.com/OneKeyHQ/app-monorepo/blob/v6.8.0/apps/mobile/android/app/src/main/AndroidManifest.xml#L99-L145)和[連結處理程式](https://github.com/OneKeyHQ/app-monorepo/blob/v6.8.0/packages/kit/src/routes/config/deeplink/index.ts#L820-L869)未提供由外部 App 指定 Luma 網址的功能。原分頁是否恢復取決於 OneKey。建議先在交易頁點右下角「⋯」，從[選單](https://github.com/OneKeyHQ/app-monorepo/blob/v6.8.0/packages/kit/src/views/Discovery/components/MobileBrowser/useMobileBrowserOptions.tsx#L188-L277)加入書籤或釘選分頁。「複製網址並開啟 OneKey」會複製公開網址。自 1.9.3 起，網址片段帶有 App 的外觀值，詳見[單向更新外觀](trading.md#設定-onekey-交易頁外觀)。

- **已模擬**　Chromium 驗證 320px 寬的中英文介面、保留輸入金額、普通開啟不寫入剪貼簿、首次複製、拒絕複製、未安裝和無法驗證。另在本機以模擬 Android API 執行 `WalletLinks.java`，12 種情境涵蓋直接開頁、改用錢包啟動器、拒絕其他套件和非空參數。直接開頁僅在模擬支援該網址的版本中測試。
- **實機待驗收**　以空帳戶在 OneKey 加入書籤，保持分頁開啟並切到 Luma，點「交易 → OneKey ↗」查看是否返回該頁。關閉分頁、鎖定及完全結束 OneKey 後各試一次，確認仍可從書籤開啟。切回 Luma 檢查未誤顯示已連線。
- **[相對 Beta 1079 的檔案清單](https://github.com/togekk39/Wallet-Balance/compare/814d0a8e73c4d5bd6cdad2c0a217ae5a54fa7cbb...codex/walletconnect-trading)**　更新 Android 啟動流程、交易頁快捷鍵和首次設定、網頁書籤提示、版本、測試、畫面及發布說明。維護者沿用原有簽署與 Pages 設定。

## 官方實作與限制

- **OneKey Android** 核對 [6.8.0 發行版](https://github.com/OneKeyHQ/app-monorepo/releases/tag/v6.8.0)、[Android Manifest](https://github.com/OneKeyHQ/app-monorepo/blob/cddd2a11bbfd1408da314472da2890491b136e1e/apps/mobile/android/app/src/main/AndroidManifest.xml) 和[連結處理](https://github.com/OneKeyHQ/app-monorepo/blob/cddd2a11bbfd1408da314472da2890491b136e1e/packages/kit/src/routes/config/deeplink/index.ts)。未找到直接授權及簽署用的 Android URI。一般瀏覽器政策[預設限制本機位址](https://github.com/OneKeyHQ/app-monorepo/blob/cddd2a11bbfd1408da314472da2890491b136e1e/packages/kit/src/views/WebView/utils/dappWebViewNavigationPolicy.ts)。Luma 不要求開發者模式，不架設本機 HTTP 服務。
- **OneKey 瀏覽器** [偵測說明](https://developer.onekey.so/en/connect-to-software/provider/solana/detecting-the-provider/)、[注入程式](https://github.com/OneKeyHQ/cross-inpage-provider/blob/48cb30261efea5c654ab75d99a44e8ed6e65eda6/packages/providers/inpage-providers-hub/src/injectWeb3Provider.ts)及 [Wallet Standard 實作](https://github.com/OneKeyHQ/cross-inpage-provider/blob/48cb30261efea5c654ab75d99a44e8ed6e65eda6/packages/providers/onekey-solana-provider/src/wallet-standard/wallet.ts)。只在頂層 HTTPS 頁面偵測 OneKey 介面。確認 `solana:mainnet`、公鑰、地址與交易方法。只用 `solana:signTransaction` 取回簽署位元組，經 Jupiter 送出前核對原始訊息與 Ed25519 簽章。拒絕先行廣播替代方案。訊息簽章只用於相應登入流程。
- **OneKey Cosmos** [網頁介面](https://github.com/OneKeyHQ/cross-inpage-provider/blob/48cb30261efea5c654ab75d99a44e8ed6e65eda6/packages/providers/onekey-cosmos-provider/src/OnekeyCosmosProvider.ts)和 [App 端處理](https://github.com/OneKeyHQ/app-monorepo/blob/cddd2a11bbfd1408da314472da2890491b136e1e/packages/kit-bg/src/providers/ProviderApiCosmos.ts)。原始碼的 `_getKeyFromAccount` 回傳 `secp251k1` 拼法。對此拼法及 `secp256k1` 都必須驗證壓縮曲線點，重算 Bech32 地址並核對來源鏈。拒絕標示為硬體的帳戶。簽署前後重新取得公鑰，並核對整份 SignDoc、費用與簽章。個別鏈仍取決於該版本實際授權。
- **Gem Wallet** 查驗 [1.3.100 官方 APK](https://github.com/gemwalletcom/gem-android/releases/tag/1.3.100) 和 [1.3.105](https://github.com/gemwalletcom/gem-android/releases/tag/1.3.105) 的 [Manifest](https://github.com/gemwalletcom/gem-android/blob/eed4e2e1d58b412719ff661a7a89b345bdd25fca/app/src/main/AndroidManifest.xml)、[MainViewModel](https://github.com/gemwalletcom/gem-android/blob/eed4e2e1d58b412719ff661a7a89b345bdd25fca/app/src/main/kotlin/com/gemwallet/android/MainViewModel.kt) 及[深層連結解析器](https://github.com/gemwalletcom/core/blob/8a173f8d5fa048732163fb88acaafb2af4292ab9/crates/primitives/src/deeplink.rs)。`wc:` 會發起 WalletConnect 配對，`gem:` 的資產等連結未提供簽署 API。這版不呼叫兩者。
- **Android 驗證** 只接受 `so.onekey.app.wallet`、`com.gemwallet.android`。每次開啟授權前重新核對 Android 已驗證網域或[已核對的 APK 憑證](../app/src/main/java/app/luma/wallet/WalletLinks.java)，確認指定套件能接收 [Solana MWA](https://docs.solanamobile.com/) 的本機請求。商店若使用不同簽署金鑰且無法驗證網域，會停止。Luma 不讀取私鑰。錢包未揭露的帳戶類型無法由 App 獨立證明。

## 1.7.5 修正 OneKey 內建瀏覽器的 Solana 偵測

[OneKey 6.8.0](https://github.com/OneKeyHQ/app-monorepo/blob/d2c11eade8bf7d588c801e41126950c5c2601b3c/package.json) 使用 `@onekeyfe/cross-inpage-provider-injected` 2.2.79。[官方注入程式](https://github.com/OneKeyHQ/cross-inpage-provider/blob/dc72e2f31c8603559be9d07db0b0c42b7c1315f5/packages/providers/inpage-providers-hub/src/injectWeb3Provider.ts) 會同時註冊名為 OneKey 的 Solana 和 Aptos 錢包。舊版要求名稱唯一，在發出授權請求前就顯示「Signing unavailable on this network」。

新版先核對主網、授權、事件和純交易簽署方法，再要求符合條件的 OneKey 只有一個。若有 `onekey:` 欄位，會和 `window.$onekey.solana` 核對。兩個符合的 Solana 介面、來源衝突、測試網或只有簽署並送出的介面都會停止。開啟清單後才註冊的介面會更新清單，必須再次由使用者點選才能送出請求。

在 Chromium 使用官方注入程式重現舊版錯誤。修正後確認授權請求送往 Solana，拒絕後仍未連線，再次核准後驗證模擬的交易與登入訊息簽章。另驗證 Osmosis Direct。手機的帳戶選擇、核准和簽署回覆由測試程式模擬，尚待實機驗收。[查看重現方式](../BUILD.md#onekey-靜態交易頁)。

[相對 Beta 1077 的檔案差異](https://github.com/togekk39/Wallet-Balance/compare/9dd4a6e8d2fede19f05abb80ede458db277b2d49...814d0a8e73c4d5bd6cdad2c0a217ae5a54fa7cbb) 涵蓋瀏覽器偵測、交易介面、版本、CI、測試、畫面和說明。

## 驗證結果

| 測項 | 結果 |
| --- | --- |
| 邏輯 | `node --test tests/*.test.mjs` 共 275 項通過，含 40 項交易和錢包測試。驗證拒簽、逾時、取消、錯誤鏈、帳戶改變、v0、惡意回覆、簽章及防重送。 |
| 介面與模擬 | `tests/trading-ui.cjs` 在攔截網路的 Chromium 測試中英文版、兩款錢包偵測、原生 MWA 模擬和 OneKey 網頁。模擬 Solana 市價、驗證訊息、改單、Osmosis 限價、撤單防護、部分成交與存提款。`tests/ui.cjs`、`tests/languages.cjs` 及原生測試通過。 |
| 公開唯讀查詢 | Jupiter SOL/USDC、SQS OSMO/USDC.n 與 Osmosis 節點資訊回應成功。檢查 Solana RPC、Jupiter execute 和 Osmosis simulate 的 CORS 預檢回應。未向這些端點送出已簽署交易。實際網站來源和額度仍可能受限。 |
| 打包 | Debug、未簽署 Release 與網頁打包成功。`lintRelease` 0 錯誤，2 項可升級提示涉及 Android Gradle 外掛及 MWA。Debug 簽章、簽署回歸、Beta 版號及無中繼檢查通過。npm 正式依賴稽核未報漏洞。 |
| 網頁發布 | 以專案子路徑模擬 HTTPS 載入，測試網址複製、剪貼簿拒絕、載入完整性及錢包授權。`tests/pages.py` 使用本機 Git 和模擬的 Pages API 驗證順序、重跑、拒收多餘檔案和偵測舊頁面。實際部署由 [CI](../.github/workflows/android-preview.yml) 比對公開檔案。 |
| 未驗收 | Galaxy A55 / Android 17 覆蓋安裝、真實 OneKey 瀏覽器授權、錢包拒簽和交易模擬、各股票代幣與 Cosmos 來源鏈。未用真實資金，未執行主網成交或轉帳。 |

## 1.7.4 交易頁與自動部署

相對於 [Beta 1073](https://github.com/togekk39/Wallet-Balance/commit/649176f234054cd55b3216818c78ea92b1142ee9)，[GitHub 比較頁](https://github.com/togekk39/Wallet-Balance/compare/649176f234054cd55b3216818c78ea92b1142ee9...9dd4a6e8d2fede19f05abb80ede458db277b2d49) 列出完整檔案差異。

- 自動發布與測試使用 `.github/workflows/android-preview.yml`、`.github/publish-pages.py`、`.github/publish-beta.sh`、`tests/pages.py`、`tests/trading-ui.cjs`。
- 網頁打包與測試依賴在 `trading/web/build.mjs`、`trading/package.json`、`trading/package-lock.json`。
- Android 更新 `build.gradle` 與 `app/src/main/assets/` 下的 `app.js`、`trade-view.js`、`trading.js`、`trading.css`。
- 同步更新 `README.md`、`BUILD.md`、`docs/trading.md`、本報告及 `docs/screens/onekey-link.png`。

## 1.7.3 移除中繼服務的檔案清單

相對於 [Beta 1071](https://github.com/togekk39/Wallet-Balance/commit/c86311e61f86346c23abe59c6edea5f57cf81f1b) 共 41 個檔案。A 為新增，M 為修改，D 為移除。

```text
A  .github/check-direct.py
D  .github/check-project.py
M  .github/publish-beta.sh
M  .github/workflows/android-preview.yml
M  app/src/main/assets/app.js
M  app/src/main/assets/index.html
M  app/src/main/assets/trade-core.js
M  app/src/main/assets/trade-view.js
M  app/src/main/assets/trading.js
M  app/src/main/assets/vendor/LICENSE-trading.txt
D  app/src/main/assets/vendor/walletconnect.js
M  app/src/main/assets/wallet-session.js
M  app/src/main/java/app/luma/wallet/MainActivity.java
A  app/src/main/java/app/luma/wallet/MobileWallet.java
M  app/src/main/java/app/luma/wallet/Trading.java
M  app/src/main/java/app/luma/wallet/WalletLinks.java
M  build.gradle
M  BUILD.md
A  docs/screens/onekey-osmo.png
A  docs/screens/onekey-web.png
M  docs/screens/osmosis-sheet.png
M  docs/screens/wallet-sheet.png
M  docs/trading.md
M  docs/verification.md
M  docs/wallet-compatibility.md
A  gradle.properties
M  README.md
M  tests/native/TradingTest.java
M  tests/trading-ui.cjs
M  tests/trading.test.mjs
M  tests/wallets.test.mjs
M  trading/build.mjs
M  trading/package-lock.json
M  trading/package.json
D  trading/walletconnect.js
A  trading/web/api.mjs
A  trading/web/build.mjs
A  trading/web/desk.js
A  trading/web/index.html
A  trading/web/onekey.mjs
A  trading/web/surface.css
```
