# Android 建置與簽署

用 Android Studio 開啟含 `settings.gradle` 的根目錄，或從該處執行下列指令。這是單一 Android 模組，Java、畫面和資源放在 `app/src/main`。

## 開發版

使用 JDK 17 或 21、Android SDK Platform 35、Build Tools 35.0.0 及 Platform Tools。將 `ANDROID_HOME` 指向 Android SDK。Gradle Wrapper 會在首次建置時下載 Gradle 8.11.1 及 Android Gradle Plugin 8.9.3 相關套件。已隨附 App 使用的網頁資源。

```sh
./gradlew assembleDebug
```

Windows 使用 `gradlew.bat assembleDebug`。APK 位於 `build/outputs/apk/debug/Luma-debug.apk`。開發版允許除錯，請用測試資料。最低版本為 Android 8.0（API 26），目標版本為 Android 15（API 35）。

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

推送至 `main` 或 `codex/luma-android` 時，[Android Preview](.github/workflows/android-preview.yml) 會執行資料測試、Lint、APK 對齊與簽章驗證，並將 APK 和 SHA-256 校驗檔發到公開的預發行版本。手機可從 [Releases](https://github.com/togekk39/Wallet-Balance/releases) 或成功執行的 Actions 摘要直接下載。每次發行會標示分支與提交。工作流程進入預設分支後也可手動執行。

其他送往 main 的 PR 只產生保留 14 天的 Actions artifact，不會發布版本。上傳的檔案只有 APK 和校驗檔。測試版使用 `app.luma.wallet.preview`，可以與正式版並存。使用本機 Android SDK 時可執行 `.github/build-preview.sh` 重現建置。

### 測試版簽章

預設使用單次簽章。Android 無法直接覆蓋簽章不同的測試版。請先匯出 YML、另存需要的交易來源檔，再解除安裝舊的 Luma Preview。YML 不包括本機快取。

若要持續覆蓋更新，請用上面的 keytool 步驟另建專供 Preview 使用的 PKCS#12 金鑰，別名為 `luma`，私鑰密碼和金鑰庫密碼相同。在 GitHub Actions 的 repository secrets 設定下列兩項。

- `LUMA_PREVIEW_KEYSTORE_B64` 存放測試用 PKCS#12 檔的單行 Base64。
- `LUMA_PREVIEW_KEYSTORE_PASSWORD` 存放測試用金鑰庫密碼。

請勿使用正式版金鑰。只有上述兩個分支的 push 和手動執行會讀取這些值。請限制可推送的成員，勿把金鑰或密碼提交到 Git。
