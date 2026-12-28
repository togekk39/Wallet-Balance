# Android 建置與簽署

用 Android Studio 開啟含 `settings.gradle` 的根目錄，或從該處執行下列指令。這是單一 Android 模組，Java、畫面和資源放在 `app/src/main`。

## 開發版

使用 JDK 17 或 21、Android SDK Platform 35、Build Tools 35.0.0 及 Platform Tools。將 `ANDROID_HOME` 指向 Android SDK。Gradle Wrapper 會在首次建置時下載 Gradle 8.11.1 及 Android Gradle Plugin 8.9.3 相關套件。APK 會打包 App 使用的本機前端資源。

```sh
./gradlew assembleDebug
```

Windows 使用 `gradlew.bat assembleDebug`。APK 位於 `build/outputs/apk/debug/Luma-debug.apk`。開發版允許除錯，請用測試資料。最低版本為 Android 8.0（API 26），目標版本為 Android 15（API 35）。

## 交易設定與前端相依套件

### Android 直連

1.7.3 移除 Reown 依賴、Relay 網路權限與 Project ID 的建置、輸入及讀取流程。無須新增 GitHub Actions 變數。舊版已儲存的 ID 會被忽略。還原預設不會清除追蹤地址、持倉或歷史。簽署用的 `LUMA_BETA_SIGNING_SEED` 繼續使用原本的 Secret。

APK 的 WebView 禁止直接外連。Solana 的原生連線由 Android 開啟已驗證的指定套件，僅在該套件確實能處理 MWA 本機授權時啟用。Salmon Wallet Android 1.4.0 使用 Solana Mobile Wallet Adapter（MWA）。Gem Wallet 保留偵測，已查核的版本未提供 MWA 入口。兩者都需要驗證授權結果，開啟錢包後不能直接視為已連線。`python3 .github/check-direct.py build/outputs/apk/release/Luma-release-unsigned.apk` 會檢查封裝結果，CI 也核對簽署後的版本。

Android 11 以上可自動驗證經 Google Play 或系統內建 Solana dApp Store 安裝的官方 Salmon。另支援[手機自行簽署的 MWA Test 和社群版](docs/wallet-compatibility.md#手機離線簽署的-mwa-test)。安裝來源或憑證無法自動驗證時，請依[安裝來源與簽署憑證](docs/wallet-compatibility.md#安裝來源與簽署憑證)設定對應套件的指紋。若已從獨立可信來源取得同一簽署者的 Salmon 發行檔，可用下列指令取得 `Signer #1 certificate SHA-256 digest`。請勿僅以待驗證的 APK 自行建立信任。

```sh
"$ANDROID_HOME/build-tools/35.0.0/apksigner" verify --print-certs /path/to/Salmon.apk
```

Jupiter 使用允許免金鑰的 API，無內建伺服器金鑰。個人選填的 API key 由 Android 加密保存，只送到 `api.jup.ag`。請勿把它、助記詞、私鑰或 PIN 放入 Gradle、APK 或版本庫。詳見[交易與風險](docs/trading.md)。

### 依賴與重建

Android 使用 SDK 35、Solana Mobile Wallet Adapter 2.1.1 與 Java 函式庫 desugaring。更新錢包名單前請先核對官方 APK、簽署憑證、網域和必要授權，詳見[相容性報告](docs/wallet-compatibility.md)。

一般 Gradle 建置會直接使用已提交的前端檔案。要重建交易模組的本機前端套件，使用 Node.js 24 與 npm，從專案根目錄執行以下指令。

```sh
cd trading
npm ci --ignore-scripts
npm run bundle
npm audit --omit=dev
cd ..
git diff -- app/src/main/assets/vendor
```

`trading/package-lock.json` 鎖定依賴版本。更新 `protocol.js` 時請一起提交 `LICENSE-trading.txt`。一般 APK 建置與測試均不依賴公開網站。

### 交易介面測試

[Android Preview](.github/workflows/android-preview.yml) 使用 Chromium 載入 APK 內的前端檔案，模擬 Android 橋接、錢包授權和交易服務。測試攔截連線，不會啟動真實錢包或送出主網交易。在專案根目錄執行以下指令。若使用 Google Chrome，可將 `CHROMIUM` 改成該執行檔的完整路徑。

```sh
npm ci --prefix trading --ignore-scripts
export NODE_PATH="$PWD/trading/node_modules"
export CHROMIUM=/usr/bin/chromium
node --test tests/*.test.mjs
node tests/issuer-tracking.cjs
node tests/basket-ui.cjs
node tests/trading-ui.cjs
```

驗證項目見[驗證範圍](docs/verification.md)。變更 MWA 連線時，還需要在裝有 Salmon Wallet 的 Android 手機按[實機驗收步驟](docs/wallet-compatibility.md#實機驗收步驟)檢查授權與簽署畫面。

## 更新行情搜尋目錄

在儲存庫根目錄執行 `python3 scripts/index-markets.py` 可更新 `app/src/main/assets/vendor/markets.js`。腳本下載 CoinGecko 的代幣清單、用於同代號排序的市值排名，以及美國交易所的上市名錄，只保留搜尋需要的代號、名稱與識別碼。更新後執行 `node --test tests/watchlist.test.mjs` 核對識別碼和搜尋行為。一般建置直接使用已提交的目錄。

## 連線檢查計價幣別

可選用 Node.js 22 以上版本執行 `node tests/live-quotes.mjs`。這項測試會連線至 CoinGecko，逐筆核對 NVDAx 以 EUR、TIA、SOL、ATOM、OSMO 計價的現價與近一個月走勢，並檢查圖表是否缺少一段資料。只使用公開行情代號，不讀取錢包或金鑰。為配合公開 API 的請求限制，執行約需數分鐘，遇到 HTTP 429 會延後重試。一般離線測試 `node --test tests/*.test.mjs` 不會啟動這項連線檢查。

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

### 手機設定與復原簽章

本儲存庫已有固定的 Beta 簽章。日常建置沿用 GitHub Actions 的 `LUMA_BETA_SIGNING_SEED`，無需重新設定。若 Secret 遺失，只能用原始備份復原。新產生的值無法簽署相容的更新。

僅限儲存庫管理者。先在 Termux 執行 `pkg install -y curl`，再執行以下指令。可先查看 [設定腳本](scripts/setup-beta.sh) 的內容。

```sh
curl -fsSL https://raw.githubusercontent.com/togekk39/Wallet-Balance/codex/luma-android/scripts/setup-beta.sh -o "$HOME/setup-beta.sh" && bash "$HOME/setup-beta.sh"
```

依提示用手機瀏覽器登入 GitHub。腳本透過 GitHub CLI 設定這個儲存庫的 `LUMA_BETA_SIGNING_SEED`，並重新執行該分支最近一次推送的 Android Preview 工作流程。已有同名 Secret 時不會取代它。

首次產生的 256 位元隨機值存於 Termux 私有目錄 `~/.luma-beta/signing-seed`，只有本機使用者可讀寫。請另行備份到密碼管理器。解除安裝 Termux 會移除本機副本，GitHub 也無法讀回已存的 Secret。這個值可用來簽署更新，請像保護私鑰一樣保護它。請勿使用錢包私鑰、助記詞或帳號密碼。

也可以在 GitHub 的 Actions repository secrets 手動將原始備份還原到同名 Secret，再重新執行所有工作。

### 建置與覆蓋更新

[Android Preview](.github/workflows/android-preview.yml) 完成後，從工作流程摘要下載 `signed-beta`，解壓縮後即可安裝 `Luma-beta.apk`。壓縮檔內另附 `Luma-beta.apk.sha256`，保留 14 天。請只安裝信任的變更。

主分支和各 PR 的 Beta 共用套件名稱 `app.luma.wallet.beta` 和簽章。安裝前，請確認下載摘要中的 Beta 代碼高於手機「錢包」底部所示的版本代碼。切換分支時，若目標 APK 較舊，請對該 PR 推送新提交來觸發新建置。重新執行原工作流程會沿用同一個 `GITHUB_RUN_NUMBER`。請勿解除安裝或清除資料。

- 推送至 `main`、`codex/luma-android`、`codex/walletconnect-trading` 或在這三個分支手動執行時，簽署後還會比對上一版 APK，通過後發布到 [Releases](https://github.com/togekk39/Wallet-Balance/releases)。
- 同一儲存庫對 `main` 的其他 PR 使用相同簽章，只提供 Actions 下載。請將儲存庫寫入權限限於可信任的維護者。簽署工作使用 PR 目標分支的腳本與相依套件清單。`codex/luma-android` 和 `codex/walletconnect-trading` 已在推送時建置，PR 不重複執行。
- 外部 fork 的 PR、Dependabot 的 PR 及其他分支的手動建置只執行測試、編譯與 lint，不提供已簽署的 APK。

推送依序排隊。一次推送包含多筆提交時，按第一父系順序逐筆測試、建置，並依序發布通過的版本。合併提交只建置合併後的結果。新建分支、改寫歷史或手動執行時只建置最後一筆。每批起始版號取「工作流程序號加 1000」與「前一版已發布 Beta APK 的版本代碼加 1」中較大者，後續提交逐筆加 1。GitHub Actions 的矩陣上限是每次 256 筆，佇列最多等待 100 次執行。可用 `python3 tests/beta-plan.py` 驗證批次順序及版號分配。

Gradle 建置與簽署在不同的執行器上進行。簽署工作結束後會清除暫存的簽署輸入檔。上傳 `signed-beta` 前會檢查套件名稱、版本代碼及 [Beta 1108](https://github.com/togekk39/Wallet-Balance/releases/tag/android-beta-50148075394-1) 的憑證 SHA-256 指紋。若 Secret 缺失或驗證失敗，工作流程會失敗。修復後請重新執行所有工作，以便重新產生簽署所需的檔案。

`.github/beta-key.py` 用固定的 scrypt 參數及 P-256 金鑰產生相同的自簽憑證，使用 RFC 6979 確保憑證位元組一致。暫存私鑰會在簽署後清除。`tests/signing.py` 驗證公開測試向量。發布前會核對新舊 APK 的套件名稱、簽署憑證及版本代碼。若憑證改變，請恢復原始 Secret。

舊的 `app.luma.wallet.preview` 採用已銷毀的單次簽署金鑰。Beta 可與 Preview 並存。第一次轉移請先匯出 YML，再於 Beta 匯入並重新同步。交易、價格快取、本機手動餘額與偏好不在 YML 內，請保留舊版直到確認資料完整。

## 語言與圖示包

`packs/` 存放分開下載的資料，目錄位於 APK 資源樹外。更新資料包時先提交資料，再執行 `python3 scripts/index-packs.py` 將該提交與每個檔案的 SHA-256 寫入 `app/src/main/assets/packs.json`，並提交索引。發布後需保留該提交的公開讀取權限。變更英文詞條時，同步更新所有語言包的鍵。圖示索引與內建圖示位於 `vendor/marks.js`。

`node --test tests/*.test.mjs` 檢查各語言詞條、檔案大小、雜湊、命名與圖檔格式。另可使用與 UI 測試相同的 Playwright 環境執行 `node tests/languages.cjs`，驗證總覽、行情、組合、錢包、語言下載確認及圖示延遲載入。交易頁另用 `node tests/trading-ui.cjs` 測試。

## 更新股票代幣地址

投資組合搜尋與流動性通知共用 `app/src/main/assets/vendor/stock-tokens.js`。下載 [CoinGecko 平台名錄](https://api.coingecko.com/api/v3/coins/list?include_platform=true) 後，執行 `node scripts/stock-tokens.mjs <本機 JSON 路徑>`。核對變更的股票代號、發行商、鏈上地址與 CoinGecko ID，再執行 `node --test tests/basket-tokens.test.mjs tests/liquidity.test.mjs`。

下載 [Jupiter 已驗證清單](https://api.jup.ag/tokens/v2/tag?query=verified) 後，執行 `node scripts/index-stock-tokens.mjs <本機 JSON 路徑>` 產生原生端的 `app/src/main/assets/stock-mints.json` 與前端共用的 `vendor/stock-mints.js`。若只需從現有 JSON 重建前端索引，執行 `node scripts/stock-module.mjs`。發行商的權限地址和代號規則在產生腳本中。發布前檢查新增、移除及更換的 mint，執行 `node --test tests/stock-tokens.test.mjs tests/basket-assets.test.mjs` 及 `tests/native/run.sh`（設定 `ANDROID_JSON_JAR` 指向 Android 相容的 org.json JAR）。自動檢查只查詢已收錄的地址。股票尚未收錄時，前景服務只接受個股詳情觸發的手動搜尋。原生端依發行商規則篩選候選地址，再以完整 mint 查詢並驗證。手動結果只寫入路徑快取，不會改寫內建清單或交易頁的代幣資料。

無法對應美股代號的已驗證 xStocks 存在 `tokenOnly`，每筆依序為完整代號、mint 和名稱。保留 `MTX.DEx` 等代號的市場後綴。若代號與另一家美國上市公司相同，請核對標的並把 mint 列入產生腳本的 `collisions`。這些代幣可用 mint 搜尋和查價，不參與同名美股的報價或路徑檢查。
