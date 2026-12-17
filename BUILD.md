# Android 建置與簽署

用 Android Studio 開啟含 `settings.gradle` 的根目錄，或從該處執行下列指令。這是單一 Android 模組，Java、畫面和資源放在 `app/src/main`。

## 開發版

使用 JDK 17 或 21、Android SDK Platform 35、Build Tools 35.0.0 及 Platform Tools。將 `ANDROID_HOME` 指向 Android SDK。Gradle Wrapper 會在首次建置時下載 Gradle 8.11.1 及 Android Gradle Plugin 8.9.3 相關套件。已隨附 App 使用的網頁資源。

```sh
./gradlew assembleDebug
```

Windows 使用 `gradlew.bat assembleDebug`。APK 位於 `build/outputs/apk/debug/Luma-debug.apk`。開發版允許除錯，請用測試資料。最低版本為 Android 8.0（API 26），目標版本為 Android 15（API 35）。

## 交易設定與前端相依套件

### Android 直連

1.7.3 移除 Reown 依賴、Relay 網路權限與 Project ID 的建置、輸入及讀取流程。無須新增 GitHub Actions 變數。舊版已儲存的 ID 會被忽略，更新交易設定時只會保存 Jupiter 金鑰。還原預設不會清除追蹤地址、持倉或歷史。簽署用的 `LUMA_BETA_SIGNING_SEED` 繼續使用原本的 Secret。

APK 的 WebView 禁止直接外連。Solana 的原生連線由 Android 開啟已驗證的指定套件，僅在該套件確實能處理 MWA 本機授權時啟用。兩款錢包已查核的版本目前均未提供此入口。已安裝或可啟動錢包無法證明有交易權限。`python3 .github/check-direct.py build/outputs/apk/release/Luma-release-unsigned.apk` 會檢查封裝結果，CI 也核對簽署後的版本。

Jupiter 使用允許免金鑰的 API，無內建伺服器金鑰。個人選填的 API key 由 Android 加密保存，只送到 `api.jup.ag`。請勿把它、助記詞、私鑰或 PIN 放入 Gradle、APK 或版本庫。詳見[交易與風險](docs/trading.md)。

### 依賴與重建

Android 使用 SDK 35、Solana Mobile Wallet Adapter 2.1.1 與 Java 函式庫 desugaring。更新錢包名單前請先核對官方 APK、簽署憑證、網域和必要授權，詳見[相容性報告](docs/wallet-compatibility.md)。

一般 Gradle 建置會直接使用已提交的前端檔案。要重建交易模組的瀏覽器套件，使用 Node.js 24 與 npm，從專案根目錄執行以下指令。

```sh
cd trading
npm ci --ignore-scripts
npm run bundle
npm run web
npm audit --omit=dev
cd ..
git diff -- app/src/main/assets/vendor
```

`trading/package-lock.json` 鎖定依賴版本。更新 `protocol.js` 時請一起提交 `LICENSE-trading.txt`。模擬網頁測試需先建置靜態交易頁，再從根目錄執行 `NODE_PATH="$PWD/trading/node_modules" CHROMIUM="$(command -v google-chrome)" node tests/trading-ui.cjs`，或將 `CHROMIUM` 指向本機 Chromium。詳見[驗證範圍](docs/verification.md)。

### OneKey 靜態交易頁

公開入口為 [https://togekk39.github.io/Wallet-Balance/](https://togekk39.github.io/Wallet-Balance/)。在此儲存庫的 **Settings → Pages** 保留「Deploy from a branch」、`gh-pages`、`/ (root)` 和 HTTPS。部署沿用 GitHub Actions 短期權杖，不用新增 Secret、PAT、Project ID 或自建伺服器。

1. [Android Preview](.github/workflows/android-preview.yml) 的 `web` 工作依提交分別執行邏輯測試、`npm run web` 及攔截網路的交易介面測試。共用 UI、錢包介面及授權條款打包在 `build/onekey/`。通過後保留 `Luma-OneKey-<commit>` 成品 30 天。重建相同的版本標記可在 `trading/` 執行 `LUMA_WEB_REVISION=$(git rev-parse HEAD) npm run web`。
2. 只有原始儲存庫的 `codex/walletconnect-trading` 與包含此工作流程的 `main` 可發布。一般推送的多筆提交按第一父系順序逐一部署。手動執行只建置當次選定的分支頂端，PR 事件與分支副本無權部署。限制發布分支的寫入權限，勿把 API 金鑰或測試帳戶加入網頁。
3. `pages` 工作與 Android 簽署分開，僅要求 `contents: write` 與 `pages: write`。[發布腳本](.github/publish-pages.py) 核對來源提交後，只將 `index.html`、`desk.js`、`desk.css`、`LICENSES.txt` 和空白 `.nojekyll` 推到 `gh-pages`，等待 GitHub 自動建置。若 15 秒後仍未排入該版本或建置失敗，才呼叫 Pages API 補送一次。請勿直接修改發布分支。
4. HTML 以 SHA-384 鎖定腳本和樣式。每次部署後，CI 核對 Pages 建置的提交，再比對公開網址的四個檔案。若比對逾時或失敗，請先查看 Pages 的部署紀錄，再重跑失敗工作。重跑舊提交會略過已有較新後代的版本。可執行 `python3 -B tests/pages.py` 驗證發布順序、重跑、檔案白名單與遠端內容比對。

Android 的「OneKey ↗」沿用既有錢包身分驗證，不需申請額外權限或建立新的 App Link。交易頁網址固定在 `WalletLinks.java` 和 `trade-view.js`。若變更 Pages 網址，請同步更新兩處、發布檢查、測試及文件。只在 OneKey 本身可處理該 HTTPS 網址時才傳入網址。OneKey Android 6.8.0 會改用一般啟動方式，能否回到原分頁由錢包決定。[測試與實機驗收步驟](docs/wallet-compatibility.md#176-從-luma-切回-onekey)。

使用者在 OneKey 內建瀏覽器核對網址後直接授權。頁面拒絕 HTTP、檔案網址與內嵌框架。瀏覽器的授權和本機 App 各自獨立。網站不讀取 Android 金庫、YML 或自訂 API key。公開 API 的 CORS、地區或流量限制仍適用。

CI 也會以 OneKey 6.8.0 採用的官方 WebView 注入程式驗證 Solana 與 Aptos 同名註冊、拒絕後重試、交易和訊息簽署，以及 Osmosis Direct。測試先核對套件的 SHA-512，再從封存檔讀取腳本。原生回覆和交易 API 都由測試程式模擬。官方注入程式只用於測試，不隨網頁或 APK 發布。完成上方網頁建置後，可在根目錄執行以下指令。

```sh
testdir="$(mktemp -d)"
npm pack --silent --ignore-scripts --pack-destination "$testdir" @onekeyfe/cross-inpage-provider-injected@2.2.79
ONEKEY_TEST_ARCHIVE="$testdir/onekeyfe-cross-inpage-provider-injected-2.2.79.tgz" \
  NODE_PATH="$PWD/trading/node_modules" CHROMIUM="$(command -v google-chrome)" node tests/trading-ui.cjs
```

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
