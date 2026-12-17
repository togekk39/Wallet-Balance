# Android 建置與簽署

用 Android Studio 開啟含 `settings.gradle` 的根目錄，或從該處執行下列指令。這是單一 Android 模組，Java、畫面和資源放在 `app/src/main`。

## 開發版

使用 JDK 17 或 21、Android SDK Platform 35、Build Tools 35.0.0 及 Platform Tools。將 `ANDROID_HOME` 指向 Android SDK。Gradle Wrapper 會在首次建置時下載 Gradle 8.11.1 及 Android Gradle Plugin 8.9.3 相關套件。已隨附 App 使用的網頁資源。

```sh
./gradlew assembleDebug
```

Windows 使用 `gradlew.bat assembleDebug`。APK 位於 `build/outputs/apk/debug/Luma-debug.apk`。開發版允許除錯，請用測試資料。最低版本為 Android 8.0（API 26），目標版本為 Android 15（API 35）。

## 交易設定與前端相依套件

### 維護者只需設定一次

1. 使用 Luma 自己的 [Reown Dashboard](https://dashboard.reown.com/) 專案。到 [GitHub → Settings → Secrets and variables → Actions → Variables](https://github.com/togekk39/Wallet-Balance/settings/variables/actions) 新增 **Repository variable** `LUMA_WC_PROJECT_ID`，內容為專案的 32 位小寫十六進位公開 ID。請勿使用其他專案或範例 ID。此值會出現在 APK 內。Beta 簽署用的 `LUMA_BETA_SIGNING_SEED` 必須繼續留在 Secrets。
2. 依 [Reown Relay Allowlist](https://github.com/reown-com/reown-docs/blob/856aef694f56f60d3bbe9adc553a91ed11554c4f/cloud/relay.mdx#allowlist) 設定精確來源 `https://appassets.androidplatform.net`。JavaScript SDK 由 WebView 發起連線。使用 scheme 時需精確相符，留空會開放所有來源，設定可能需要約 15 分鐘生效。Android App 共用此網域，無法單靠它驗證 Luma 身分。請核對下載來源、套件名稱及簽章，監控專案用量和異常請求，避免使用萬用字元。
3. 下一次推送至支援分支後，`android-preview.yml` 會把 `vars.LUMA_WC_PROJECT_ID` 傳給真正執行 Gradle 的矩陣建置工作。對已發布提交，修改 Variable 不會回寫舊 APK，可到 [Android Preview](https://github.com/togekk39/Wallet-Balance/actions/workflows/android-preview.yml) 選擇分支 `codex/walletconnect-trading` 並執行 Run workflow，或在該分支下一次推送時自動建置。建置會以 `aapt2` 比對 APK 的 `string/wc_project` 與輸入值，發行說明另外檢查簽好的 APK。這只能驗證封裝結果，Reown 專案有效性和主網授權仍需用空錢包實測。

Beta 和一般 Release 都從 `defaultConfig` 取值。自行建置正式版時，先在執行 Gradle 的環境匯出同名變數，再呼叫 `./gradlew assembleRelease` 或 `sign-release.sh`。GitHub Variables 只會傳給有明確對應的 Actions 步驟。在相同環境執行 `python3 .github/check-project.py build/outputs/apk/release/Luma-release-unsigned.apk --verify-build` 可檢查結果。空值允許建置，會標示 WalletConnect 尚未設定，非空且格式有誤則建置失敗。

Luma 依序使用非空的自訂 ID、內建 ID，最後才是未設定。舊版儲存的空字串會自動回到內建值。未設定時仍能追蹤與試算，無法配對。一般使用者不需要註冊 Reown 或取得金鑰。選擇「交易 → 右上角進階設定 → 自訂連線服務 → 恢復預設設定」會同時移除自訂 ID 及個人 Jupiter 金鑰，不會清除 YML、持倉、成本與歷史。

Jupiter 使用允許免金鑰的 API，無內建伺服器金鑰。個人選填的 API key 由 Android 加密保存，只送到 `api.jup.ag`。請勿把它、助記詞、私鑰或 PIN 放入 Gradle、APK 或版本庫。詳見[交易與風險](docs/trading.md)。

### 依賴與重建

Android 使用 SDK 35。只允許已驗證的 Gem Wallet 和 OneKey 套件接收 WalletConnect 配對。請用官方發行的 APK 與 `apksigner verify --print-certs` 核對簽署者，更新時保留套件、憑證或 Android 網域驗證與簽署能力檢查。詳見[相容性報告](docs/wallet-compatibility.md)。

一般 Gradle 建置會直接使用已提交的前端檔案。要重建交易模組的瀏覽器套件，使用 Node.js 24 與 npm，從專案根目錄執行以下指令。

```sh
cd trading
npm ci --ignore-scripts
npm run bundle
npm audit --omit=dev
cd ..
git diff -- app/src/main/assets/vendor
```

`trading/package-lock.json` 鎖定版本。`build.mjs` 產生 `protocol.js`、`walletconnect.js` 及 `LICENSE-trading.txt`。更新時請一起提交並核對授權條款，尤其是 Reown 的 WalletConnect Community License。簽署與鏈上交易測試請見[驗證範圍](docs/verification.md)。

## 自行簽署發行版

在 Android Studio 選擇 **Build → Generate Signed Bundle / APK → APK**，或在 macOS、Linux 的 Bash 執行下列步驟。請把簽署金鑰及密碼留在專案外，另行安全備份。範例會在目前專案的上層目錄建立私有資料夾，第一次產生金鑰後請勿重新建立。

```bash
umask 077
mkdir ../luma-signing &&
openssl rand -hex 32 > ../luma-signing/password
keytool -genkeypair -storetype PKCS12 -alias luma -keyalg RSA -keysize 3072 \
  -validity 10000 -keystore ../luma-signing/luma.p12 \
  -storepass:file ../luma-signing/password
```

每次簽署時使用相同的金鑰。腳本會執行 `assembleRelease`、`apksigner sign`、`zipalign -c` 和 `apksigner verify`。輸出為 `build/outputs/apk/release/Luma.apk`。

```bash
export LUMA_KEYSTORE="$PWD/../luma-signing/luma.p12"
export LUMA_PASSWORD_FILE="$PWD/../luma-signing/password"
./sign-release.sh
```

Android 會拒絕使用不同簽章的同名 App 覆蓋安裝。原始碼不包含任何簽署金鑰。如果打算長期自行更新，請從第一次安裝起使用自己的金鑰。切換簽章需先匯出設定，再解除安裝。解除安裝會刪除 App 私有資料和快取。

## GitHub Actions

### 手機首次設定

僅限儲存庫管理者。先在 Termux 執行 `pkg install -y curl`，再執行以下指令。可先查看 [設定腳本](scripts/setup-beta.sh) 的內容。

```sh
curl -fsSL https://raw.githubusercontent.com/togekk39/Wallet-Balance/codex/luma-android/scripts/setup-beta.sh -o "$HOME/setup-beta.sh" && bash "$HOME/setup-beta.sh"
```

依提示用手機瀏覽器登入 GitHub。腳本透過 GitHub CLI 設定這個儲存庫的 `LUMA_BETA_SIGNING_SEED`，並重新執行該分支最近一次推送的 Android Preview 工作流程。已有同名 Secret 時不會取代它。

首次產生的 256 位元隨機值存於 Termux 私有目錄 `~/.luma-beta/signing-seed`，只有本機使用者可讀寫。請另行備份到密碼管理器。解除安裝 Termux 會移除本機副本，GitHub 也無法讀回已存的 Secret。這個值可用來簽署更新，請像保護私鑰一樣保護它。請勿使用錢包私鑰、助記詞或帳號密碼。

也可以在 GitHub 的 Actions repository secrets 手動新增同名 Secret，使用密碼管理器產生並安全保存至少 32 個隨機英數字元，再重新執行所有工作。兩種設定方式擇一即可。

### 建置與覆蓋更新

[Android Preview](.github/workflows/android-preview.yml) 會在推送至 `main`、`codex/luma-android` 或 `codex/walletconnect-trading` 時自動測試、建置及簽署。通過更新檢查後，GitHub [Releases](https://github.com/togekk39/Wallet-Balance/releases) 會新增預發行版，含 `Luma-beta.apk` 和 SHA-256 校驗檔。開發分支和主分支共用 Luma Beta 的套件與簽章。已有 Beta 時，直接安裝新版即可沿用裝置上的資料。

只有這三個分支的推送及手動執行可以使用簽署步驟。請限制寫入權限。PR 事件不簽署，已由推送觸發的同儲存庫分支會略過重複的 PR 建置。若未設定 Secret，工作流程會顯示警告並略過發布，請勿安裝未簽署的檔案。

推送依序排隊。一次推送包含多筆提交時，按第一父系順序逐筆測試、建置，並依序發布通過的版本。合併提交只建置合併後的結果。新建分支、改寫歷史或手動執行時只建置最後一筆。GitHub Actions 的矩陣上限是每次 256 筆，佇列最多等待 100 次執行。可用 `python3 tests/beta-plan.py` 驗證批次順序及版號分配。

Luma Beta 的套件名稱固定為 `app.luma.wallet.beta`。每批起始版號取「工作流程序號加 1000」與「前一版 Beta APK 的版本代碼加 1」中較大者，後續提交逐筆加 1。簽署工作與 Gradle 建置分開執行。`.github/beta-key.py` 用固定的 scrypt 參數及 P-256 金鑰產生相同的自簽憑證，使用 RFC 6979 確保憑證位元組一致。暫存私鑰會在簽署後清除。`tests/signing.py` 驗證公開測試向量。發布前會核對新舊 APK 的套件名稱、簽署憑證及版本代碼。若憑證改變，請恢復原始 Secret。

舊的 `app.luma.wallet.preview` 採用已銷毀的單次簽署金鑰。Beta 可與 Preview 並存。第一次轉移請先匯出 YML，再於 Beta 匯入並重新同步。交易、價格快取、本機手動餘額與偏好不在 YML 內，請保留舊版直到確認資料完整。

## 語言與圖示包

`packs/` 存放分開下載的資料，目錄位於 APK 資源樹外。更新資料包時先提交資料，再執行 `python3 scripts/index-packs.py` 將該提交與每個檔案的 SHA-256 寫入 `app/src/main/assets/packs.json`，並提交索引。發布後需保留該提交的公開讀取權限。變更英文詞條時，同步更新所有語言包的鍵。圖示索引與內建圖示位於 `vendor/marks.js`。

`node --test tests/*.test.mjs` 檢查各語言詞條、檔案大小、雜湊、命名與圖檔格式。另可使用與 UI 測試相同的 Playwright 環境執行 `node tests/languages.cjs`，驗證語言下載確認及圖示延遲載入。交易頁另用 `node tests/trading-ui.cjs` 測試。
