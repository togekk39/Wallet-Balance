# 驗證範圍

## 邏輯與資料相容性

使用 Node.js 22.12 以上，在專案根目錄執行以下指令。

```sh
node --test tests/*.test.mjs
```

本次 114 項通過。包含原 CLI 範本的重複投資組合、註解和擴充欄位、二次匯入、資產配置回推、報價快取、成本優先順序、失敗續讀、去重與七條鏈的模擬節點回應。另以模擬節點測試連續 9 次限流、155 秒等待、213 筆明細分批完成、暫停與重複分頁防護。另測同一筆明細連續收到 15 次 HTTP 或 JSON 限流，確認依序輪過主節點與兩個核准的備援共五圈後成功，整個過程只計入一筆明細。已檢查只查餘額時也會持續輪替、所有節點限流時自動回到主節點、手動暫停可中止倒數，以及已核對與待查的交易筆數。另用 Solana 公開系統程式地址呼叫主網 getBalance、getSignaturesForAddress 和 getTransaction，三項均收到有效回覆。沒有使用任何個人錢包進行實測。

已實際下載 GitHub 公共 Solana 節點目錄。以模擬節點測試名單篩選、快取及內建清單、主網驗證、429 切換、個別 `getTransaction` RPC 錯誤時繼續其他分頁、補查一次及後續接續。開發網路限制了新備援網域的連線，未能實測它們的可用性。

以模擬回應重現主節點回覆 429、第一個備援的 `getSignaturesForAddress` 回覆 RPC 錯誤，再由下一個通過主網驗證的備援取得同一頁。逐一比對完整的請求內容、分頁游標、餘額及交易明細查詢次數。另測連續 20 次失敗後成功、暫停後續查、所有節點拒絕存取、格式錯誤的回應和舊版授權範圍。Chromium 驗證清單失敗時的節點切換、倒數與暫停，Android 通知的續查文案已由原生測試驗證。

CoinGecko 實測涵蓋 SOL 與範例的五種股票代幣美元和新台幣報價，以及 NVDAx 日、月和年走勢。CryptoCompare 匿名請求曾收到 401，CoinGecko 有速率限制。上述服務實測使用開發環境的 HTTP 用戶端。其他鏈及 Android 裝置的對外連線未逐一實測。

## 介面

```sh
npm install --no-save --no-package-lock playwright@1.62.1
npx playwright install chromium
node tests/ui.cjs
```

已有 Chromium 時可改用 `CHROMIUM=/path/to/chromium node tests/ui.cjs`。本次使用無頭 Chromium，測試程式直接載入 APK 使用的網頁資源，以記憶體替代原生橋接，攔截所有網路請求。已驗證 320 與 400 像素寬度、示範帳戶、拖曳圖表、搜尋、匯入原版設定及範例資料、編輯與匯出、投資組合表單、關閉再開啟的本機狀態、啟用前不連線、連續兩次同步只查一次已知交易明細。另以觸控事件測試短距離下拉、圖表橫向拖曳和下拉更新公開報價，檢查淺色、深色與 OLED 背景、偏好保存、恢復同步提示及更改節點、地址或追蹤代幣時重新確認。批次同步測試同時模擬 Solana 限流、Ethereum 成功和 Arbitrum 拒絕查詢，驗證倒數、暫停、再試時略過已完成的鏈，以及無效地址不發出請求。這些檢查沒有操作實際手機的檔案選擇器或系統列。

## 原生網路與封裝

使用 JDK 17 或以上，提供測試用的 Android JSON 實作。

```sh
curl -fsSL https://repo.maven.apache.org/maven2/com/vaadin/external/google/android-json/0.0.20131108.vaadin1/android-json-0.0.20131108.vaadin1.jar -o ../android-json.jar
ANDROID_JSON_JAR="$PWD/../android-json.jar" ./tests/native/run.sh
./gradlew lintRelease
```

模擬連線執行 53 項節點傳輸檢查（含 HTTP 429、秒數與日期形式的 Retry-After）和 11 項公開報價網址驗證。另驗證單鏈及七鏈通知的計數、分頁、限流倒數、暫停和隱私欄位。測試目錄的 MainActivity 只提供限長文字讀取方法。實際 App 由 Android Gradle Plugin 建置。Lint 未報告問題，zipalign、apksigner 的 v2 與 v3 檢查均通過。APK 宣告 `INTERNET`、`FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_DATA_SYNC` 及 `POST_NOTIFICATIONS`。檔案透過系統選擇器授權。

Android 12 軟體模擬器已成功安裝 APK 並完成覆蓋安裝。以相同的 Vault.java 獨立測試 Android Keystore，確認繁中資料讀寫、兩個儲存區隔離、重複儲存產生不同密文、竄改後拒讀和清除。未使用實體手機。

另從原始碼 ZIP 解壓並離線建置，逐檔比對 APK 中的 DEX、Manifest、資源與前端檔案，內容一致。再以 Chromium 載入解壓後的畫面，將檔案橋接替換為記憶體、網路橋接替換為開發機 HTTPS 用戶端，查詢 Solana 公開系統程式的餘額和 CoinGecko SOL 報價，成功顯示包含 370 個取樣點的歷史行情。這項檢查有實際行情資料，未使用 Android 的網路堆疊。

介面另驗證組合名稱中的 HTML 只以文字顯示，以及新增 Solana 地址後仍保留既有地址的交易紀錄和同步進度。

## 區間切換與背景同步

- Chromium 測試把同步程式和錢包畫面分開載入。模擬限流、一鍵同步時重開畫面、從通知暫停、通知未授權、畫面關閉後完成重試，並確認沒有多送查詢。另驗證單鏈與全部鏈的進度條、處理 42 筆交易時遇到 429 輪回主節點、重開畫面後明細進度繼續增加。測試使用記憶體橋接與模擬節點。
- 在交易同步時收合、展開、按返回鍵和點通知，驗證沿用同一輪同步。驗證搜尋焦點、切換圖表與幣別、下拉更新、瀏覽組合、阻止衝突的編輯、收合時查看結果與保留外觀視窗。另在 Android 12 模擬器以測試 App 執行相同的 Vault 程式碼，確認變更行情開關和幣別後，後續交易存檔仍保留這兩項設定，其他欄位不能經此介面改寫。
- 另以開發機下載 CoinGecko 的 SOL 及 NVDAx 一日與一年美元走勢，提供給 Chromium 的本機橋接。確認總覽、兩個單一標的和股票組合在切換期間時，日期、曲線和高低價均變動。重新開啟快取區間未再下載相同資料。測試持有數量為虛構值。
- Android 12 模擬器使用測試用工作程式取代無法啟動的 WebView，搭配實際 `SyncService` 驗證畫面銷毀後保留前景服務、收合與展開通知、七條鏈各自的進度條、429 倒數、通知暫停動作和作業結束後移除服務。完整 Android WebView、Android 13 以上通知授權和廠牌省電限制尚待實機確認。

## Android 模擬器的限制

測試環境無 KVM，使用軟體模擬的 x86_64 Android 12。系統 WebView 91 在啟動渲染程序時失敗，獨立的測試頁面也出現相同情形。已確認 App 可以顯示原生錯誤提示和重試選項。更新為相同官方簽章的 WebView 113 後仍在這個模擬環境觀察到渲染程序失敗。APK 的安裝、原生加密測試和 Chromium 介面測試無法取代 Android 實機操作驗證。建議首次使用先確認能看見示範圖表，再以範例檔測試。

## Beta 覆蓋安裝

在 Android 12 模擬器先安裝舊版 Luma Preview，再用同一個隨機測試值分別簽署版本代碼 1001、1002 的 Luma Beta。兩個 App 可同時安裝。使用 `adb install -r` 更新至 1002 成功，套件 UID 與首次安裝時間不變。測試未使用個人錢包資料。另以不同簽章與較低版本代碼測試發布檢查，兩者均遭拒絕。
