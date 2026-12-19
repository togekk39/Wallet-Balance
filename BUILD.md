# Android 建置與簽署

用 Android Studio 開啟含 `settings.gradle` 的根目錄，或從該處執行下列指令。這是單一 Android 模組，Java、畫面和資源放在 `app/src/main`。

## 開發版

使用 JDK 17 或 21、Android SDK Platform 35、Build Tools 35.0.0 及 Platform Tools。將 `ANDROID_HOME` 指向 Android SDK。Gradle Wrapper 會在首次建置時下載 Gradle 8.11.1 及 Android Gradle Plugin 8.9.3 相關套件。已隨附 App 使用的網頁資源。

```sh
./gradlew assembleDebug
```

Windows 使用 `gradlew.bat assembleDebug`。APK 位於 `build/outputs/apk/debug/Luma-debug.apk`。開發版允許除錯，請用測試資料。最低版本為 Android 8.0（API 26），目標版本為 Android 15（API 35）。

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

主分支和各 PR 的 Beta 共用套件名稱、簽章和版本序號。安裝前，請確認下載摘要中的 Beta 代碼高於手機「錢包」底部所示的版本代碼。切換分支時，若目標 APK 較舊，請對該 PR 推送新提交來觸發新建置。重新執行原工作流程會沿用同一個 `GITHUB_RUN_NUMBER`，無法解決降版問題。請勿解除安裝或清除資料。

- 推送至 `main`、`codex/luma-android` 或在這兩個分支手動執行時，簽署後還會比對上一版 APK，通過後發布到 [Releases](https://github.com/togekk39/Wallet-Balance/releases)。
- 同一儲存庫對 `main` 的 PR 使用相同簽章，只提供 Actions 下載。請將儲存庫寫入權限限於可信任的維護者。簽署工作使用 PR 目標分支的腳本與相依套件清單。`codex/luma-android` 已在推送時建置，PR 不重複執行。
- 外部 fork 的 PR、Dependabot 的 PR 及其他分支的手動建置只執行測試、編譯與 lint，不提供 APK。

Gradle 建置與簽署在不同的執行器上進行。簽署工作結束後會清除暫存的 `beta-signing-input`。上傳 `signed-beta` 前會檢查套件名稱、版本代碼及 [Beta 1108](https://github.com/togekk39/Wallet-Balance/releases/tag/android-beta-50148075394-1) 的憑證 SHA-256 指紋。若 Secret 缺失或驗證失敗，工作流程會失敗。修復後請重新執行所有工作，以便重新產生簽署所需的檔案。

Luma Beta 的套件名稱固定為 `app.luma.wallet.beta`，版本代碼取工作流程序號加 1000。請保留工作流程的序號延續性。`.github/beta-key.py` 用固定的 scrypt 參數及 P-256 金鑰產生相同的自簽憑證，使用 RFC 6979 確保憑證位元組一致。暫存私鑰會在簽署後清除。`tests/signing.py` 驗證公開測試向量。

舊的 `app.luma.wallet.preview` 採用已銷毀的單次簽署金鑰。Beta 可與 Preview 並存。第一次轉移請先匯出 YML，再於 Beta 匯入並重新同步。交易、價格快取、本機手動餘額與偏好不在 YML 內，請保留舊版直到確認資料完整。

## 語言與圖示包

`packs/` 存放分開下載的資料，目錄位於 APK 資源樹外。更新資料包時先提交資料，再執行 `python3 scripts/index-packs.py` 將該提交與每個檔案的 SHA-256 寫入 `app/src/main/assets/packs.json`，並提交索引。發布後需保留該提交的公開讀取權限。變更英文詞條時，同步更新所有語言包的鍵。圖示索引與內建圖示位於 `vendor/marks.js`。

`node --test tests/*.test.mjs` 檢查各語言詞條、檔案大小、雜湊、命名與圖檔格式。另可使用與 UI 測試相同的 Playwright 環境執行 `node tests/languages.cjs`，驗證四個分頁、語言下載確認及圖示延遲載入。

## 更新股票代幣地址

下載 [Jupiter 已驗證清單](https://api.jup.ag/tokens/v2/tag?query=verified) 後，執行 `node scripts/index-stock-tokens.mjs <本機 JSON 路徑>` 產生 `app/src/main/assets/stock-mints.json`。發行商的權限地址和代號規則在產生腳本中。發布前檢查新增、移除及更換的 mint，執行 `node --test tests/stock-tokens.test.mjs` 及 `tests/native/run.sh`（設定 `ANDROID_JSON_JAR` 指向 Android 相容的 org.json JAR）。App 只會查詢已收錄的地址，執行時的搜尋結果不能加入新地址。
