# Luma 1.10.2 Android 錢包相容性

「交易 → Solana → 連結錢包 → Salmon Wallet」會在同一支手機使用 [Solana Mobile Wallet Adapter（MWA）](https://docs.solanamobile.com/) 請求授權。交易介面、組合、試算與簽署確認都從 Luma 開始。操作與資金風險請看[主網交易說明](trading.md#第一次連線)。

## 可以使用的範圍

| 錢包與網路 | 支援範圍 |
| --- | --- |
| Salmon Wallet Android 1.4.0 · Solana | 使用 MWA 直接授權 `solana:mainnet` 帳戶。要求錢包簽署單筆交易並回傳。Jupiter Trigger V2 及 DCA V2 的登入另需簽署訊息。 |
| Salmon Wallet · MWA Test | 非官方測試版。可單獨測試 Devnet 連線。只用全新空帳戶，勿匯入現有助記詞或核准主網交易。 |
| Salmon Wallet · Community | 非官方社群版。須有 MWA 入口，且需自行核對這個套件的簽署憑證。 |
| Gem Wallet Android · Solana | 保留安裝與 MWA 連線能力偵測。已查核的版本沒有 MWA 入口，無法由 Luma 取得交易簽章。 |
| Osmosis 和 IBC | 目前沒有可用的 Cosmos Direct 簽署錢包。可查行情、試算及追蹤 Osmosis 掛單。Solana 的授權不適用於這些網路。 |

## 手機離線簽署的 MWA Test

1. 在 Luma 開啟「交易 → Solana → 連結錢包」，選 [Salmon Wallet · MWA Test](screens/salmon-detected.png)。若剛安裝，點「重新偵測錢包」。Luma 和 Salmon 要安裝在同一個 Android 使用者或工作設定檔下。
2. 若顯示「已安裝 · 核對簽署憑證」，點選後 Luma 會在 Android 確認視窗顯示套件名稱和完整的**簽署憑證 SHA-256**。確認套件是 `io.github.togekk39.salmonwallet.mwatest`，指紋與當初簽署工具裡的金鑰憑證一致，再按「確認信任」。不用複製、貼上或上傳檔案。按「取消」會保留原設定。
3. 再次選擇 MWA Test。先在 Salmon 切到 Devnet，使用全新無資產的帳戶，然後在 Luma 按[測試 Devnet 連線](screens/salmon-test.png)。確認來源及網路後授權。Luma 只顯示公開地址，測試結束即捨棄授權權杖，不會要求訊息或交易簽章。錢包內的信任紀錄可在 Salmon 移除。
4. 「連結 Solana 主網帳戶」是獨立的主網操作，不屬於 Devnet 測試。這個開發版本保留了主網能力，請遵循[測試版安全說明](https://github.com/togekk39/salmon-wallet-android-build/blob/5eb852df16c3dd4316aa1b3692b441bc78739e55/docs/MWA-SAFETY.md)，勿用實際資金操作。

### 三個套件如何區分

| Android 套件 | 來源與驗證 |
| --- | --- |
| `io.salmonwallet.app` | 官方版，依下方安裝來源或指定憑證驗證。 |
| `io.github.togekk39.salmonwallet.mwatest` | [CI 的 MWA 測試版](https://github.com/togekk39/salmon-wallet-android-build/blob/0ba424df9d774e8a4a5f60ee60939e229fae8638/state.json)。使用[專案指定的更新憑證](https://github.com/togekk39/salmon-wallet-android-build/blob/5eb852df16c3dd4316aa1b3692b441bc78739e55/config/mwa-signer.json)時自動核對。另產生金鑰時，需比對那把金鑰的公開憑證。 |
| `io.github.togekk39.salmonwallet` | [社群建置](https://github.com/togekk39/salmon-wallet-android-build/blob/5eb852df16c3dd4316aa1b3692b441bc78739e55/config/upstream.json)，需指定此套件的簽署憑證。 |

多個版本可並存。每個套件各自保存指定的指紋，只會開啟你選定且通過核對的版本。若更換簽署金鑰或簽章不符，先確認原因，切勿直接解除安裝或清除錢包資料。儲存憑證只確認簽署者，無法保證 APK 內容安全。

## 安裝來源與簽署憑證

官方版在 Android 11 以上若由 [Google Play](https://play.google.com/store/apps/details?id=io.salmonwallet.app) 或系統內建的 Solana dApp Store 發起並完成安裝，Luma 可自動驗證來源。Android 8 至 10、自行安裝官方 APK 或系統無法確認來源時，需要先設定該版本的簽署憑證指紋。

1. 選擇尚待核對的 Salmon 版本時，Luma 會在 Android 原生視窗顯示該套件的簽署憑證指紋。亦可先中斷錢包連線，在「交易 → 進階設定」選擇對應版本，按[讀取並核對憑證](screens/salmon-verification.png)。尚未確認的指紋只在手機原生視窗中顯示。
2. 核對簽署工具或可信發行管道提供的憑證指紋。顯示的 64 個十六進位字元分成四行，分組和大小寫不影響比對。也可對已驗證來源的發行檔用 [apksigner 查詢](../BUILD.md#android-直連)。請勿使用 APK 或 ZIP 的檔案雜湊。單從手機讀取憑證無法證明安裝來源可靠。
3. 核對無誤再按「確認信任」。若與先前信任的憑證不同，視窗會並列新舊指紋。只有確定更換簽署金鑰才按「取代並信任」。Luma 會在你確認時重新檢查已安裝的套件、憑證和原設定，任何一項變更都會中止儲存。儲存不會觸發錢包授權或簽署。
4. 指紋只保存在本機，適用於同一套件使用相同金鑰簽署的後續更新。進階設定可查看已信任的指紋，或按「移除指定憑證」恢復預設驗證。若偏好自行輸入，可展開「手動核對指紋」並輸入可信來源的 SHA-256，可含冒號或空格。請勿輸入私鑰、助記詞或密碼。

## 官方來源

- **Salmon Wallet**　官方[技術報告](https://github.com/Salmon-HQ/salmon-wallet-frontend/blob/22c5a0b9311d31cc8f2f57f6ccd553f5d03f87a1/docs/SOLANA_FOUNDATION_MILESTONE_1.md#seeker-mobile-wallet-adapter)列出行動版 1.4.0 加入 Android MWA。該版本的[套件設定](https://github.com/Salmon-HQ/salmon-wallet-frontend/blob/ce8a031f5f5d931d2dac36c2d680eb3bfc050b45/apps/mobile/app.json#L3-L30)指定 `io.salmonwallet.app`。[Android 入口](https://github.com/Salmon-HQ/salmon-wallet-frontend/blob/ce8a031f5f5d931d2dac36c2d680eb3bfc050b45/apps/mobile/plugins/withMobileWalletAdapter.js#L20-L55)註冊 `solana-wallet:`。[MWA 設定](https://github.com/Salmon-HQ/salmon-wallet-frontend/blob/ce8a031f5f5d931d2dac36c2d680eb3bfc050b45/apps/mobile/src/mwa/useMwaSession.ts#L13-L22)宣告支援 `legacy`、版本 0 交易及 `solana:signTransactions`。請以手機實際安裝版本和授權結果為準。
- **Gem Wallet** 查驗 [1.3.100 官方 APK](https://github.com/gemwalletcom/gem-android/releases/tag/1.3.100) 和 [1.3.105](https://github.com/gemwalletcom/gem-android/releases/tag/1.3.105) 的 [Manifest](https://github.com/gemwalletcom/gem-android/blob/eed4e2e1d58b412719ff661a7a89b345bdd25fca/app/src/main/AndroidManifest.xml)、[MainViewModel](https://github.com/gemwalletcom/gem-android/blob/eed4e2e1d58b412719ff661a7a89b345bdd25fca/app/src/main/kotlin/com/gemwallet/android/MainViewModel.kt) 及[深層連結解析器](https://github.com/gemwalletcom/core/blob/8a173f8d5fa048732163fb88acaafb2af4292ab9/crates/primitives/src/deeplink.rs)。`wc:` 會發起 WalletConnect 配對，`gem:` 的資產等連結未提供簽署 API。這版不呼叫兩者。

## 連線及簽署檢查

1. Android 先透過 [WalletLinks](../app/src/main/java/app/luma/wallet/WalletLinks.java) 檢查選定錢包的安裝狀態與 MWA 入口。自動檢查 Salmon 安裝來源時，系統記錄的發起者和安裝者必須一致，並通過 [Google Play 簽署憑證](https://github.com/android/security-certification-resources/blob/eee385193932465889188ca2e681bcedc8a2fc8f/uraniborg/scripts/python/package_whitelists.py#L123-L124)或 Solana dApp Store 系統應用程式檢查。只有指定的錢包能接收本機授權請求。未安裝、無法驗證或缺少 MWA 時停止，仍可使用公開地址和試算功能。
2. [MobileWallet](../app/src/main/java/app/luma/wallet/MobileWallet.java) 以本機連線請求授權，核對帳戶與交易版本。授權資料只用在本次連線。重新授權時若帳戶或錢包不同，必須重新連線並預覽。
3. [錢包介面](../app/src/main/assets/wallet-session.js)每次只要求簽署一筆交易或一則訊息。[Jupiter 模組](../app/src/main/assets/jupiter.js)在送出前核對回傳訊息與 Ed25519 簽章。拒簽、失效或逾時會中止當前操作。先前已送出的交易不會撤回。
4. Salmon 也會用 [Digital Asset Links](https://github.com/Salmon-HQ/salmon-wallet-frontend/blob/ce8a031f5f5d931d2dac36c2d680eb3bfc050b45/apps/mobile/src/mwa/MwaRequest.tsx#L220-L277) 檢查發出連線的應用程式。Luma 宣告的來源是 `https://togekk39.github.io`。若顯示「Unverified app claiming to be」，表示 Salmon 未能驗證請求方身分。請核對 Luma 的安裝來源及剛才發起的操作。來源、網路、地址、費用或權限有疑問時請拒絕。
5. [JupiterZ 固定價手動核對](trading.md#jupiterz-有固定報價模擬卻失敗)只適用於能核實報價商股票代幣餘額不足的直接交易。保留原報價或確認風險都不會叫出錢包。只有再按「以本筆固定價請求錢包簽署」並通過最後核對，才會發出本筆請求。錢包仍可能拒絕簽署，交易也可能失敗。

## 實機驗收步驟

[自動測試](../BUILD.md#交易介面測試)使用模擬原生回覆及報價。尚未在實體 Android 手機驗收以下流程，也未使用主網資金下單。

1. 安裝 [Salmon Wallet](https://play.google.com/store/apps/details?id=io.salmonwallet.app) 與對應的 Luma Beta，記錄兩者版本。先用空帳戶。確認 Solana 的錢包清單顯示「在手機直接授權 · MWA」，點選後只有 Salmon 收到請求。
2. 拒絕第一次授權，確認 Luma 沒有連線。再次連線，核對主網、完整地址和錢包名稱。測試取消、鎖定、切換帳戶、撤回信任及重新啟動 Luma。
3. 用安全的測試資料檢查登入訊息和交易預覽，核對代幣的 mint、扣款、收款、權限及費用。僅做連線驗收時，在簽署前取消，不要存入金庫或送出交易。
4. 切換至 Osmosis，確認能試算且不會要求 Salmon 授權或簽署。切回 Solana，確認帳戶與複製出的地址相符。
