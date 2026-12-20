# Luma 1.10.0 Android 錢包相容性

「交易 → Solana → 連結錢包 → Salmon Wallet」會在同一支手機使用 [Solana Mobile Wallet Adapter（MWA）](https://docs.solanamobile.com/) 請求授權。交易介面、組合、試算與簽署確認都從 Luma 開始。操作與資金風險請看[主網交易說明](trading.md#第一次連線)。

## 可以使用的範圍

| 錢包與網路 | 支援範圍 |
| --- | --- |
| Salmon Wallet Android 1.4.0 · Solana | 使用 MWA 直接授權 `solana:mainnet` 帳戶。要求錢包簽署單筆交易並回傳。Jupiter Trigger V2 及 DCA V2 的登入另需簽署訊息。 |
| Gem Wallet Android · Solana | 保留安裝與 MWA 連線能力偵測。已查核的版本沒有 MWA 入口，無法由 Luma 取得交易簽章。 |
| Osmosis 和 IBC | 目前沒有可用的 Cosmos Direct 簽署錢包。可查行情、試算及追蹤 Osmosis 掛單。Solana 的授權不適用於這些網路。 |

## 安裝來源與簽署憑證

Android 11 以上若由 [Google Play](https://play.google.com/store/apps/details?id=io.salmonwallet.app) 或系統內建的 Solana dApp Store 發起並完成安裝，Luma 可自動驗證來源。Android 8 至 10、自行安裝 APK 或系統無法確認來源時，需要先設定 Salmon 的簽署憑證指紋。

1. 從獨立可信的發行管道確認 Salmon 的 **Android 簽署憑證 SHA-256**。若有已驗證來源的發行檔，可用 [apksigner 查詢](../BUILD.md#android-直連)。請勿填入 APK 檔案本身的 SHA-256，或直接信任待驗證檔案所顯示的指紋。
2. 中斷錢包連線後，開啟「交易 → 進階設定 → Salmon Wallet → 簽署憑證 SHA-256」，輸入 64 位十六進位指紋，點「核對並儲存憑證」。Luma 會先比對手機上 Salmon 的簽署憑證，相符才會儲存。
3. 指紋保存在本機。設定期間即使從商店安裝，也必須符合該指紋。若比對失敗，先向可信來源確認簽署者。點「移除指定憑證」後會恢復自動檢查。

## 官方來源

- **Salmon Wallet**　官方[技術報告](https://github.com/Salmon-HQ/salmon-wallet-frontend/blob/22c5a0b9311d31cc8f2f57f6ccd553f5d03f87a1/docs/SOLANA_FOUNDATION_MILESTONE_1.md#seeker-mobile-wallet-adapter)列出行動版 1.4.0 加入 Android MWA。該版本的[套件設定](https://github.com/Salmon-HQ/salmon-wallet-frontend/blob/ce8a031f5f5d931d2dac36c2d680eb3bfc050b45/apps/mobile/app.json#L3-L30)指定 `io.salmonwallet.app`。[Android 入口](https://github.com/Salmon-HQ/salmon-wallet-frontend/blob/ce8a031f5f5d931d2dac36c2d680eb3bfc050b45/apps/mobile/plugins/withMobileWalletAdapter.js#L20-L55)註冊 `solana-wallet:`。[MWA 設定](https://github.com/Salmon-HQ/salmon-wallet-frontend/blob/ce8a031f5f5d931d2dac36c2d680eb3bfc050b45/apps/mobile/src/mwa/useMwaSession.ts#L13-L22)宣告支援 `legacy`、版本 0 交易及 `solana:signTransactions`。請以手機實際安裝版本和授權結果為準。
- **Gem Wallet** 查驗 [1.3.100 官方 APK](https://github.com/gemwalletcom/gem-android/releases/tag/1.3.100) 和 [1.3.105](https://github.com/gemwalletcom/gem-android/releases/tag/1.3.105) 的 [Manifest](https://github.com/gemwalletcom/gem-android/blob/eed4e2e1d58b412719ff661a7a89b345bdd25fca/app/src/main/AndroidManifest.xml)、[MainViewModel](https://github.com/gemwalletcom/gem-android/blob/eed4e2e1d58b412719ff661a7a89b345bdd25fca/app/src/main/kotlin/com/gemwallet/android/MainViewModel.kt) 及[深層連結解析器](https://github.com/gemwalletcom/core/blob/8a173f8d5fa048732163fb88acaafb2af4292ab9/crates/primitives/src/deeplink.rs)。`wc:` 會發起 WalletConnect 配對，`gem:` 的資產等連結未提供簽署 API。這版不呼叫兩者。

## 連線及簽署檢查

1. Android 先透過 [WalletLinks](../app/src/main/java/app/luma/wallet/WalletLinks.java) 檢查選定錢包的安裝狀態與 MWA 入口。自動檢查 Salmon 安裝來源時，系統記錄的發起者和安裝者必須一致，並通過 [Google Play 簽署憑證](https://github.com/android/security-certification-resources/blob/eee385193932465889188ca2e681bcedc8a2fc8f/uraniborg/scripts/python/package_whitelists.py#L123-L124)或 Solana dApp Store 系統應用程式檢查。只有指定的錢包能接收本機授權請求。未安裝、無法驗證或缺少 MWA 時停止，仍可使用公開地址和試算功能。
2. [MobileWallet](../app/src/main/java/app/luma/wallet/MobileWallet.java) 以本機連線請求授權，核對帳戶與交易版本。授權資料只用在本次連線。重新授權時若帳戶或錢包不同，必須重新連線並預覽。
3. [錢包介面](../app/src/main/assets/wallet-session.js)每次只要求簽署一筆交易或一則訊息。[Jupiter 模組](../app/src/main/assets/jupiter.js)在送出前核對回傳訊息與 Ed25519 簽章。拒簽、失效或逾時會中止當前操作。先前已送出的交易不會撤回。
4. Salmon 也會用 [Digital Asset Links](https://github.com/Salmon-HQ/salmon-wallet-frontend/blob/ce8a031f5f5d931d2dac36c2d680eb3bfc050b45/apps/mobile/src/mwa/MwaRequest.tsx#L220-L277) 檢查發出連線的應用程式。Luma 宣告的來源是 `https://togekk39.github.io`。若顯示「Unverified app claiming to be」，表示 Salmon 未能驗證請求方身分。請核對 Luma 的安裝來源及剛才發起的操作。來源、網路、地址、費用或權限有疑問時請拒絕。

## 實機驗收步驟

[自動測試](../BUILD.md#交易介面測試)使用模擬原生回覆及報價。尚未在實體 Android 手機驗收以下流程，也未使用主網資金下單。

1. 安裝 [Salmon Wallet](https://play.google.com/store/apps/details?id=io.salmonwallet.app) 與對應的 Luma Beta，記錄兩者版本。先用空帳戶。確認 Solana 的錢包清單顯示「在手機直接授權 · MWA」，點選後只有 Salmon 收到請求。
2. 拒絕第一次授權，確認 Luma 沒有連線。再次連線，核對主網、完整地址和錢包名稱。測試取消、鎖定、切換帳戶、撤回信任及重新啟動 Luma。
3. 用安全的測試資料檢查登入訊息和交易預覽，核對代幣的 mint、扣款、收款、權限及費用。僅做連線驗收時，在簽署前取消，不要存入金庫或送出交易。
4. 切換至 Osmosis，確認能試算且不會要求 Salmon 授權或簽署。切回 Solana，確認帳戶與複製出的地址相符。
