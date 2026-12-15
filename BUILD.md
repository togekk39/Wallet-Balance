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
