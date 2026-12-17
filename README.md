# Luma ｜ Android 錢包、交易與投資組合

Luma 沿用 wallet-balance 0.9.0 的 YML 結構。用公開地址即可查詢餘額、股票代幣交易歷史、行情和投資組合。另可從「交易」連結外部錢包，操作 Solana 和 Osmosis 主網。Luma 不保管你的錢包私鑰。

<p>
  <img src="docs/screens/home.png" width="30%" alt="示範帳戶的總覽">
  <img src="docs/screens/home-stock-dark.png" width="30%" alt="深色股票模式，依代幣均價估值">
  <img src="docs/screens/home-details.png" width="30%" alt="總覽走勢明細、區間高低點與起點報價">
</p>

以上是以 Chromium 手機視窗擷取的實際前端，使用模擬帳戶和測試報價。畫面中的價格只供展示，測試資料不會寫入你的錢包。

## 交易

交易不再使用 Reown 或 WalletConnect。一般使用者與維護者都不用設定 Project ID。Luma 不要求助記詞、私鑰或錢包密碼。

- **Android APK** 的「連結錢包」只檢查已驗證的 OneKey 和 Gem Wallet。已核對的版本都沒有提供 Solana Mobile Wallet Adapter（MWA）或外部 App 可用的 Cosmos Direct 介面。這些版本可查行情、追蹤及試算，無法在 APK 中直連簽署。
- **快速切回 OneKey** 在 OneKey 內建瀏覽器開啟 [Luma 交易頁](https://togekk39.github.io/Wallet-Balance/)，點右下角「⋯」加入書籤或釘選分頁。下次在 Luma 點「交易 → OneKey ↗」。OneKey Android 6.8.0 只允許切回錢包，若未恢復原分頁，從書籤開啟即可。首次可用「連結錢包 → OneKey → 複製網址並開啟 OneKey」。
- **OneKey 內建瀏覽器** 在交易頁選擇主網，再按「連結錢包 → OneKey」。若舊版在 Solana 顯示無法簽署，請[重新載入更新版](https://togekk39.github.io/Wallet-Balance/?v=1.7.6)。網頁使用 Solana Wallet Standard 或 Osmosis Direct，授權留在網頁。請先用空帳戶測試。已通過模擬測試，尚未實機驗收。
- **Gem Wallet** 目前沒有可驗證的免中繼外部簽署入口。開啟錢包或輸入追蹤地址都不會顯示已連線。詳見[官方資料與相容性測試](docs/wallet-compatibility.md)。

<p>
  <img src="docs/screens/onekey-shortcut.png" width="30%" alt="交易頁右上方的 OneKey 快捷鍵">
  <img src="docs/screens/onekey-link.png" width="30%" alt="首次開啟及加入書籤的說明">
  <img src="docs/screens/onekey-solana.png" width="30%" alt="OneKey 瀏覽器偵測到 Solana 主網簽署介面">
</p>

[GitHub Pages 自動部署](BUILD.md#onekey-靜態交易頁)使用通過測試的交易頁。請確認網址是 `https://togekk39.github.io/Wallet-Balance/`，並逐筆核對錢包要求的權限和簽署內容。

同一張委託單可以切換 Solana 和 Osmosis。先選交易對及買賣方向，再輸入支付金額。市價可以先試算。預覽會顯示實際簽署帳戶、金額、費用和有效時間。從「委託」查單、撤單和確認交易回報。

<p>
  <img src="docs/screens/trade-market.png" width="30%" alt="Solana 股票代幣市價買入">
  <img src="docs/screens/trade-limit.png" width="30%" alt="Osmosis 深色限價委託">
  <img src="docs/screens/trade-orders.png" width="30%" alt="Osmosis 部分成交與領取">
</p>

畫面使用模擬錢包與報價。使用本分支前請閱讀[連線與主網交易說明](docs/trading.md)。Jupiter V2 美元觸發和定期定額會把全額預算存進 Privy 託管金庫。Osmosis 的同鏈提領及 ATOM、TIA 和 USDC.n 的 IBC 轉帳需要相應主網的簽署權限。

## 在手機下載測試版

開啟 [GitHub Releases](https://github.com/togekk39/Wallet-Balance/releases)，選擇需要的 Luma Beta 版本，點「下載 Luma Beta APK」。Android 8.0 以上可以直接安裝，請先更新 Android System WebView。交易分支的自動建置沿用原本的 Luma Beta。已有 Beta 時，請直接安裝較新版的 `Luma-beta.apk`，不要先解除安裝。獨立的 `Luma-dev.apk` 使用不同的套件與簽章，無法沿用 Beta 的資料。請先用示範資料測試。

**升級**：已有 Luma Beta 時，直接安裝版本代碼更高的 Beta 即可。若使用舊的 Luma Preview，請保留舊版，匯出 YML 後在 Beta 匯入。兩個 App 可並存，本機快取不共用。請重新同步或匯入交易來源檔。首次發布請參閱 [手機設定簽章](BUILD.md#github-actions)。

## 語言與資產圖示

- 在「錢包 → 語言 / Language」可跟隨系統或手動選擇 23 個語言及地區選項。內建繁中與英文。其餘語言首次使用需選取並確認下載，下載後可離線切換。系統語言缺少對應的本機語言包時先使用英文。選取成功會立即更新畫面並停留在錢包頁，重新啟動後保留選擇。下載失敗時保留原本語言，可直接重試。計價幣別獨立設定。部分文字經機器翻譯，授權、刪除等敏感操作可能使用英文。
- 「錢包 → 資產圖示」預設開啟「按需下載」。從舊版升級時仍會保留手動關閉的選擇。圖示接近畫面時才讀取對應圖示包，已快取的圖示可離線使用。同一股票的代幣共用公司標誌，角標 x 或 on 分別代表 xStocks 或 Ondo。合併股票不顯示角標。缺圖時顯示簡稱。辨識代幣仍應核對合約或 mint，圖示無法證明真偽。
- 下載來源為 GitHub 的 raw.githubusercontent.com。對方可看到 IP 與所選語言或圖示包編號，可能推知瀏覽的資產群組。請求不包含錢包、金額、交易或搜尋字詞。App 只接受固定版本、SHA-256 符合的純資料包，驗證後保存在私有免備份目錄。關閉圖示下載仍可使用本機圖示。這些公開檔案與外觀偏好獨立於錢包資料。

## 啟動時同步全部鏈

預設開啟。第一次啟動時，總覽會顯示一次行內提醒。點「設定」可直接關閉，也可以隨時在「錢包 → 同步與行情」或總覽右上角的[「更新資料」](docs/screens/launch-settings.png)切換。

從桌面新啟動 App 時，已記住授權的鏈會在背景同步。進度會顯示在底部進度列及已允許的通知中，點擊才會展開。啟動時不會彈出確認頁或要求通知權限。若某條鏈尚未授權或範圍已變更，會先略過該鏈，其他鏈照常同步。若要加入自動同步，請手動同步並勾選「下次同步這些鏈時不再提示」。

從其他 App 切回、變更語言或點通知時不會新增同步。關閉開關後，現有同步仍會繼續，下一次啟動時需手動同步。此偏好只存在裝置上，與 YML、行情和圖示下載設定分開。

## 開始使用

點「錢包」右上角的外觀按鈕，可切換淺色、深色或 OLED 純黑。外觀偏好只存於裝置，更換 YML 仍會保留。

1. 在 Android 8.0 以上的裝置安裝 `Luma-beta.apk`，並將 Android System WebView 或 Chrome 更新至裝置可用的最新版。此版介面使用隨 APK 提供的 HTML、CSS 和 JavaScript，需要支援 ES 模組和 BigInt 的現代 WebView，建議使用可取得的最新穩定版。
2. 點總覽右上角的「匯入 YML」選擇原本的 `.yml` 或 `.yaml`，或在「錢包」手動建立。只需要公開地址。請勿輸入助記詞或私鑰。原始檔不會被覆寫，日後變更保存在 App 內。
3. 在「錢包」確認各鏈的公開地址及 HTTPS 節點。Solana 股票代幣請勾選「查詢 SPL 代幣與股票交易」。Ethereum 和 Arbitrum 需要自行指定節點。若沒有可選節點，請檢查每個地址格式，原 CLI 範本的示意地址不能直接查詢。
4. 在「總覽」或「錢包」點「同步全部鏈」，一次確認各鏈的節點與地址。若只要更新一條鏈，點獨立的「單鏈同步」選擇區塊鏈。可勾選「不再提示」。點「縮小，繼續使用」或按返回鍵，即可在同步時瀏覽其他頁面和更新價格。點導覽列上方的進度列可展開。編輯與匯入錢包資料前請先暫停。允許通知後，收合時可查看目前鏈的進度，展開可查看各鏈的進度條或暫停。Solana 遇到限流或暫時性失敗時會循環切換可用節點，缺少的交易明細會持續補查。在「錢包 → 最近同步紀錄」查看最後進度、中斷原因與各鏈的「節點事件」。
5. 點「公開行情」開啟價格查詢，或匯入本機報價。在總覽、行情、組合及個別標的頁面頂端下拉，看到「放開更新價格」時放手即可重新查價。此操作不會查詢錢包地址。若只匯入 YML，尚未取得餘額與報價的欄位會顯示「—」。匯入的 YML 本身沒有完整持倉和歷史價格。
6. 在「組合」新增組合、修改目標比重或加入成分。既有代幣可從選單加入。新代幣要填入 Solana Mint、代號和 CoinGecko ID。原始設定中的其他選項可在「錢包 → 編輯原始 YML」調整。
7. 在「總覽」點眼睛圖示隱藏金額，或點幣別切換計價方式。點圖表期間右側的[「明細」](docs/screens/home-details.png)，可查看區間高低點、起點報價、估算方式與歷史市值。點資產可切換「價格／市值／數量」，在圖上長按再拖曳查看當時數字。點「歷史價格」或「歷史市值」可查看所選期間的時間與數值。「組合」可查看各組市值、成本、估計損益和目標配置。市值增減包含資金流入和流出。
8. 從「錢包 → 匯出 YML」選取手機儲存空間。未修改時預設原文匯出。調整結構後空白和註解位置可能變動。若其他 YAML 工具拒絕重複的 `portfolio` 欄位，可選擇合併為清單。匯出檔只包含 CLI 設定，沒有交易或價格快取。

## 平移、縮放與查價

總覽、組合、幣價、股票與指數詳情的期間都從目前時間往前算。例如下午 2 點 35 分選「1 日」，起點是前一天的下午 2 點 35 分。「1 月」、「3 月」、「1 年」按手機當地日曆回推，遇到沒有同一天的月份就取該月底。「全部」顯示最早可用取樣到現在。時間軸兩端標示起訖日期與時間，在總覽的「明細」或其他頁面的圖表下方可核對漲跌計算採用的實際報價。[查看跨午夜的範例](docs/screens/rolling-day.png) · [查看日曆月的範例](docs/screens/calendar-month.png)

折線會跟著手指移動。**往右拖看較早的價格，往左拖看較新的價格。** 在最新時間再往左拖，會顯示[已到最新](docs/screens/latest-edge.png)。此時直接往右拖即可往前回看。[查看右拖補價](docs/screens/swipe-history.png) · [查看縮遠後的走勢](docs/screens/wider-history.png)

| 想做什麼 | 手勢或按鈕 |
| --- | --- |
| 移動區間 | 直接拖曳折線。若使用日期兩側的箭頭，按「←」查看較早的日期，按「→」查看較新的日期 |
| 縮放時間軸 | 雙指張開或點「＋」放大，雙指捏合或點「－」縮小 |
| 查看某一刻的數值 | 長按折線圖，再左右拖曳 |
| 還原 | 自訂區間時點兩下圖表或點「還原」，回到原先選的期間。點其他期間可直接切換 |

總覽與組合會依畫面內的日期重新選取有足夠報價的持倉。在總覽，點[幣別旁的「缺價」或「限流」](docs/screens/home-quote-badge.png)可開啟[報價狀態](docs/screens/home-quote-status.png)，查看走勢涵蓋的資產數、持倉是否全數計價，以及自動補價時間。面板收起時仍會自動補價，所有提醒解除後按鈕會消失。組合詳情仍在圖表下方顯示 [429 限流提示](docs/screens/limited-group.png)。到指定時間後，App 會為目前畫面[補上缺少的報價](docs/screens/resumed-group.png)。

「區間末值」是畫面內最後一筆取樣。漲跌、高低點及歷史清單都依目前可見區間更新。開啟公開行情後，縮放或平移時就會檢查畫面中缺少的價格並開始查詢。手指還在圖上時，收到的價格會直接補畫在原有時間軸上。連續移動時會優先處理最後看到的區間。離線時可瀏覽已存入本機的資料。瀏覽圖表不會觸發錢包同步。

## 查看持倉與切換估值

[首頁](docs/screens/home-personal.png)依市值顯示前 5 項持倉。還沒有匯入或同步餘額時，會先列出追蹤資產。點「持有資產 → 查看全部」可搜尋和排序。勾選「只看持有中」會隱藏數量為零或待核對的項目。首頁的放大鏡可直接搜尋代號、公司或區塊鏈。從詳情返回清單時會保留搜尋詞和捲動位置。

在「組合」點圓環旁的標的即可查看明細，點「其他」可查看完整分布。打開個別組合，藍條表示目前比重，直線標記表示目標比重。總覽、全部持有資產、投資組合和各組合詳情共用顯示選項。

- **代幣模式**逐一顯示各發行商的代幣、數量和價格。
- **股票模式**將同一標的合併為等值股數。總覽選「股票」後，再點「股票 · 均價」或「股票 · 股價」可[切換估值依據](docs/screens/home-pricing.png)。其他頁面仍可直接點「股票報價」或「代幣均價」。點股票可以對照各家報價、換股比例和原有代幣明細。預設「代幣均價」會取每家有效報價的算術平均，同一發行商跨鏈只算一次。
- **股票報價**需另行開啟。休市或行情延遲時沿用最近有效股價，顯示狀態與報價時間。缺少有效股價或匯率時會標示「暫用代幣均價」，點「錯誤詳情」可查看原因。發行商價差或相對股價的偏離達 3% 時會[顯示警示](docs/screens/holdings.png)。[查看股價與持倉](docs/screens/stock-reference.png)。詳見[報價條件](PRICES.md#股票模式的報價)與[等值股數](docs/portfolio.md#股票模式)。

## 有市值，成本或未實現損益卻是「—」

在 Solana 股票代幣頁面，點「我的持倉 → [成本明細](docs/screens/spcx-cost.png)」。先看哪些持倉能從交易推算成本。若標示「未找到對應付款」，點「查看這筆交易 → 核對這筆交易」。查到遺漏的穩定幣支出後，可以在「查看交易比對」確認金額，再選「[補回付款紀錄](docs/screens/spcx-payment.png)」。若付款與入帳分屬不同筆交易，也能在成本明細設定目前持倉總成本。[成本計算與限制](docs/portfolio.md#成本的優先順序)

若確認該筆入帳不需計入成本及損益，在「交易紀錄」點這筆入帳，選「[不計入成本與損益](docs/screens/exclude-confirm.png) → 確認更新」。持有量與市值不變，這筆入帳不再觸發未核對警示。標記只存於本機，可在同一筆交易撤銷。[查看計算範例](docs/portfolio.md#排除一筆入帳的成本與損益)

## 有交易紀錄，持有數量卻是零

1. 在「錢包 → Solana」確認已設定持有代幣的公開地址，並啟用 SPL 查詢。點「錢包 → 核對 Solana 持倉 → 開始核對」。這次只查餘額，會保留已下載的交易。組合頁在缺少報價時仍會顯示數量。
2. 若交易看起來不符，打開股票代幣詳情，點該筆「數量減少 → 核對這筆交易 → 開始核對」。完成後點「查看交易比對」，可按地址對照本機和鏈上的增減。只有選「採用鏈上紀錄」並確認才會更新這一筆。持有數量另由餘額查詢取得。
3. 轉帳也會造成負數。同一筆交易涉及多個已設定地址時，清單會合併顯示淨變化。如果仍有落差，請核對代幣的 mint 識別碼，並確認代幣是否已轉到其他地址或託管合約。詳見[核對方式](docs/rpc.md#核對持倉與單筆交易)。

## Osmosis 限價單

在「錢包 → Osmosis 掛單」點「同步掛單」，或從「行情 → 區塊鏈 → Osmosis」開啟。單鏈與全部鏈同步也有「查詢 Osmosis 限價單」選項。第一次使用請確認新增的查詢來源。

- 依幣別查看尚未成交而鎖定的數量，以及已成交但還沒領取的淨額。兩者只計入持倉一次。有報價時另列估值。
- 可篩選「未成交完」或「有待領」。點單筆可查交易對、方向、限價、成交進度、已領部分、費用、時間與合約。這裡顯示追蹤地址的資料。領取或撤單需由訂單所屬帳戶簽署。APK 目前無法取得這兩款錢包的 Osmosis 授權。OneKey 的交易網頁另行取得主網授權。
- 選擇查詢掛單時，`sqs.osmosis.zone` 會收到 Osmosis 公開地址。`osmosis-rest.publicnode.com` 只收到需要查詢費率的訂單簿合約地址。詳情保存在本機。取消勾選時，該次更新的餘額不含掛單與成交待領額。

<p>
  <img src="docs/screens/orders.png" width="30%" alt="Osmosis 掛單鎖定和待領彙總">
  <img src="docs/screens/order-detail.png" width="30%" alt="限價單部分成交明細">
  <img src="docs/screens/orders-oled.png" width="30%" alt="OLED 顯示掛單清單">
</p>

## 美股指數與區塊鏈詳情

<p>
  <img src="docs/screens/benchmarks.png" width="30%" alt="示範指數與追蹤清單">
  <img src="docs/screens/index.png" width="30%" alt="示範盤中指數走勢">
  <img src="docs/screens/chain.png" width="30%" alt="示範原生幣、投票、新聞">
</p>

這些截圖使用測試報價、合成持倉及模擬提案。

- **行情 → 美股指數**。開啟後可左右滑動或展開七項指數，點進去查看走勢、前收與報價時間。盤中每 30 秒更新可見頁面，也可下拉重查。供應商報價可能延遲。
- **行情 → 區塊鏈** 或 **錢包 → 區塊鏈詳情**。可直接選擇網路，也可以在原生幣頁往下滑。同步後會顯示錢包餘額、質押、獎勵、解綁及可取得的解綁時間。舊版只有合計的快取需要重新同步。SOL 需先在「錢包 → Solana」開啟「計入 SOL 質押」。ETH 相關限制見[原生幣明細](docs/rpc.md#原生幣明細)。
- **治理投票**。投票入口和藍色連結會先顯示目的網站，確認後交由外部程式開啟。請在目的網站核對資格、期限及簽署內容。治理頁不使用交易錢包，也不代投。
- **新聞與治理公告**。在鏈詳情開啟後即可看到最新消息、公開討論或提案。有可靠期限的公告會標示截止時間。來源失敗時會提示並保留上次取得的內容。可在「錢包」分別關閉指數與公告。

| 網路 | 提案與投票入口 |
| --- | --- |
| Solana | [Solana Governance](https://governance.solana.com/proposals) 提供投票頁。[SGP 文件](https://github.com/solana-foundation/solana-governance-proposals/tree/main/proposals)與社群討論不代表投票已開始。 |
| Arbitrum | [鏈上治理](https://vote.arbitrum.foundation/) 與 [Snapshot](https://snapshot.box/#/s:arbitrumfoundation.eth)。App 內的表決清單來自 Snapshot。 |
| Celestia、Sei、Osmosis、UX | Keplr 的 [Celestia](https://wallet.keplr.app/chains/celestia?tab=governance)、[Sei](https://wallet.keplr.app/chains/sei?tab=governance)、[Osmosis](https://wallet.keplr.app/chains/osmosis?tab=governance) 和 [Umee](https://wallet.keplr.app/chains/umee?tab=governance) 頁面。另提供依編號開啟的 Mintscan 提案。實際支援依各鏈及錢包為準。 |
| Ethereum | [協議治理流程](https://ethereum.org/zh-tw/governance/)。以社群共識討論協議升級，沒有通用的 ETH 持有人投票頁。 |

## 本機資料與連線範圍

- 啟動同步預設開啟，查詢錢包地址前須先授權。行情查詢預設關閉，資產圖示預設按需下載。App 沒有帳號、廣告、分析 SDK 或自建後端。設定、餘額、交易與報價由 Android Keystore 保護的 AES-256-GCM 金鑰加密，透過 AtomicFile 寫入私有的免備份目錄。已關閉 Android 自動備份及裝置轉移，並限制截圖。選取交易資料夾會保留該目錄的讀取權限。清除資料會刪除金鑰、快取與此權限。
- **查詢節點**會看到 IP、公開地址、相關代幣帳戶、需要核對的代幣 mint、查詢中的交易簽章或合約。節點可從公開鏈推知餘額及歷史。同一批地址也可能被關聯。App 不傳送設定檔、組合名稱、成本、完整持倉表或交易資料庫。請信任節點後才確認。使用預設 Solana 節點時，每次同步前會從 GitHub 下載公開 HTTPS 備援清單，下載時不會送出錢包資料。清單或備援使用範圍變更時會再次詢問授權。可在「錢包 → Solana」關閉自動更新或手動加入備援。遇到限流、連線失敗或缺少交易資料時，按順序換到下一個已核准的節點，成功後沿用該節點。備援清單不寫入 YML。
- **公開行情**可單獨開關。啟用後，更新價格及開啟走勢畫面時，CoinGecko 或 CryptoCompare 可看到來源 IP、查詢的標的與幣別。選用「股票報價」後會向 Yahoo Finance 查詢股票代號和必要匯率。行情服務不接收錢包地址。關閉時可使用既有快取和手動匯入的歷史資料。
- **指數與公告**各自預設關閉，開啟後僅查固定指數代號或公開鏈名。Google 新聞、GitHub、社群論壇、Snapshot 或預設的 Cosmos REST 來源可能看到 IP 與所查鏈別，不會收到地址或持倉。新聞無法取得時嘗試顯示 GitHub 專案發布消息。點開外部連結後，瀏覽器與網站有各自的隱私設定。
- **交易連線**獨立於公開行情與追蹤地址同步。試算、搜尋、配對和提交會連線至相應服務。請參閱[資料流向與驗證範圍](docs/trading.md)。中斷連線、清除本機資料或解除安裝都不會取消已送出的委託。
- **本機匯出**產生明文 YML，可能包含節點的 API 金鑰。交易頁的 Jupiter API key 和錢包連線資料不會寫入 YML。請避免雲端同步資料夾，先確認系統檔案選擇器的目的地。
- 目前同時保留一份設定。取代整份設定前會提示清除舊餘額與交易。單獨調整地址時會清除受影響鏈的合計餘額，保留其他地址的 Solana 交易進度。解除安裝會清除所有 App 私有資料。
- 支援 Solana、Ethereum、Arbitrum、Celestia、Sei、Osmosis、UX。舊檔中的 Namada 與 Secret 欄位可保留供匯出，不進行查詢、估值或顯示。

## 估值與已知限制

本機價格可保留約兩年。「全部」從本機最早的可用資料畫到現在。CoinGecko 公開查詢最多提供最近 365 天。其他來源可能提供更早的報價，實際可查範圍受行情來源、代幣上市日期及服務授權限制。歷史市值會從現有餘額和 SPL 淨變化回推。缺乏交易紀錄時會以目前數量推估，畫面會標示。持倉缺價時，合計只納入能估值的項目。成本沒有足夠證據時留空。節點保留期限、速率限制、已關閉的代幣帳戶和時間不同步，都可能影響結果。

Osmosis 掛單涵蓋 SQS 回報的有效訂單簿限價單。若 SQS 回覆不完整或無法核對費率，App 會保留上次成功同步的 Osmosis 餘額與明細。UX 合併原生幣與借貸淨額，舊版 CLI 的 UX 快取只有法幣摘要，無法從中還原數量。公開價格來源不一定涵蓋每種股票代幣。個別標的的 YML 規則若同時存在於頂層與組合，組合未寫明的手動成本及排除欄位會沿用頂層設定。請以鏈上資料核對重要金額。

## 文件與開發

| 項目 | 文件 |
|---|---|
| 安裝工具、Android Studio、命令列與自行簽署 | [BUILD.md](BUILD.md) |
| 節點、支援範圍與增量同步 | [docs/rpc.md](docs/rpc.md) |
| CSV、JSON、JSONL、CLI 快取與範例 | [docs/import.md](docs/import.md) |
| 投資組合、市值、平均成本與平衡分數 | [docs/portfolio.md](docs/portfolio.md) |
| 公開行情與離線歷史價格格式 | [PRICES.md](PRICES.md) |
| 原版設定的解析和相容匯出 | [YAML.md](YAML.md) |
| 測試方式與驗證範圍 | [docs/verification.md](docs/verification.md) |

GitHub Releases 的 Luma Beta 使用固定簽章，可直接覆蓋更新。自行建置時請妥善保管自己的金鑰，原始碼不含私鑰。
