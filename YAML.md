# CLI 設定檔

App 使用本機的 [yaml 2.9.1](https://www.npmjs.com/package/yaml/v/2.9.1) 瀏覽器版。安裝與執行 App 都不需 npm 或 CDN。[ISC 授權](app/src/main/assets/vendor/yaml.LICENSE) 隨 APK 一起提供。

`parseConfig(raw)` 讀取單一 YAML 文件，在記憶體內將 Solana 的多個 `portfolio`、舊式 `tokens.portfolio` 和各種代幣清單轉成 `solana.portfolios`。每個組合仍有自己的代幣規則，頂層 `solana.tokens` 不會被覆寫。

`editConfig(raw, ops)` 使用原檔的欄位路徑。未修改時可直接匯出原文。替換單一值時只改對應文字，新增或刪除欄位時會重新排版，可能改變空白、換行和註解位置。輸出會重新解析，比對完整資料後才傳回。

「錢包 → 管理代幣」使用 `editToken(raw, {chain, group, previous, mint, changes, remove})`。省略 `group` 或填入 -1 時編輯該鏈的代幣規則。指定組合索引時只會更動該組合內的成分。`previous` 是修改前的識別碼，新增時省略。清除選填欄位時傳入 `null`，移除整筆設定時使用 `remove: true`。寫入時會保留其他組合、自訂欄位和舊版排除旗標名稱。共用錨點等無法安全分開修改的設定，請在「編輯原始 YML」調整。

`upsertPortfolio(raw, index, name, tokens)` 依照 `solana.portfolios` 的順序更新組合，索引從 0 開始，填寫 -1 會在最後新增組合。編輯同一個 mint 時會保留舊的成本、排除旗標及其他自訂欄位。未填的目標比重會清除。刪除成分只影響所選組合。

`portableConfig(raw)` 在匯出副本時合併重複的 `portfolio` 鍵或同一區塊內重複的 `name`，並保留原組合順序。輸出的 `solana.portfolio` 為單一清單，可供嚴格檢查重複欄位的 YAML 工具使用。若組合使用共用錨點，請在 YML 原文中修改，或直接匯出原文。

## 分鏈報價與舊檔相容性

舊設定可直接使用。公開行情、分鏈授權和個人 Jupiter 金鑰都由 App 管理，匯入 YML 不會授權查價。請勿在設定檔中加入 Jupiter 金鑰。行情服務不使用 YML 內自訂的網址或金鑰。

- Solana 使用 `tokens` 或組合中設定的完整 mint。xStocks 與 Ondo 分別設定自己的 mint 和 `coingecko` ID。內建清單已核對 mint 的 Solana xStocks（如 `SAROx`、`MTX.DEx`）若沒有 CoinGecko ID，可保留 `coingecko: ""`。開啟分鏈報價後，App 會用 mint 向 Jupiter 查價。
- Ethereum 與 Arbitrum 以各鏈的 ERC-20 合約地址為鍵，地址相同也會分開查價。請先向發行商核對，勿填入持有人地址。同步時發現的陌生代幣不會自動提交給新服務。
- 原生幣無需新增設定。內部以 `@native` 表示原生資產，查價時用 WSOL、各鏈 WETH 或正式 Osmosis denom。Osmosis 的 IBC 與 Token Factory 資產使用完整的 `ibc/…` 或 `factory/…` 識別碼。原生 TIA 的 `utia` 對應由 App 處理，不依代號猜測 IBC 路線。
- 保留 `coingecko` 欄位供備援、歷史與本機匯入使用。未設定時，若無已知對應 ID，這些功能可能無法補價。`shares_per_token` 表示每個顯示單位代表的股數，請勿再次乘入 Token-2022 已反映的顯示倍率。
- 只有設定 `peg` 且未指定 `coingecko` 時，才會按基準資產的價格和走勢乘上 `ratio`。例如 `peg: {base: SOL, ratio: 0.01}` 在 SOL 報價 100 美元時，每枚估值為 1 美元。若缺少基準報價，會保留缺價狀態，即使離線也不會套用代幣原先的分鏈快取。

詳見[公開行情與隱私範圍](PRICES.md#啟用公開行情時)。

## Ethereum 主網代幣

App 同步 Ethereum 時會自動查詢 EURCV 和 ZCHF，無須修改 YML。以下是內建設定，匯出 YML 時不會自動寫入。若要自訂代號或在 CLI 追蹤，可將對應的合約加入現有的 `ethereum.tokens`。App 會優先使用你的設定，合約地址比對時不分大小寫。

```yaml
ethereum:
  tokens:
    "0x5F7827FDeb7c20b443265Fc2F40845B715385Ff2": { symbol: EURCV, coingecko: societe-generale-forge-eurcv, decimals: 18 }
    "0xB58E61C3098d85632Df34EecfB899A1Ed80921cB": { symbol: ZCHF, coingecko: frankencoin, decimals: 18 }
```

可在 CoinGecko 的 [EUR CoinVertible](https://api.coingecko.com/api/v3/coins/societe-generale-forge-eurcv) 與 [Frankencoin](https://api.coingecko.com/api/v3/coins/frankencoin) 資料中核對 `detail_platforms.ethereum`。

## 驗證與重建

測試使用 CLI 0.9.0 隨附的範本，不含真實錢包資料。請在專案根目錄使用 Node.js 22.12 或更新版本執行測試。

```sh
node --test tests/config.test.mjs
```

如需重建隨附的瀏覽器模組，請在專案根目錄執行以下指令。建置 APK 時可略過。

```sh
dest="$PWD/app/src/main/assets/vendor"
scratch=$(mktemp -d)
(
  cd "$scratch" || exit 1
  npm install --no-audit --ignore-scripts yaml@2.9.1 esbuild@0.28.2
  printf '%s\n' 'export { parseDocument, isMap, isSeq, isScalar, isAlias } from "yaml";' > yaml-entry.js
  ./node_modules/.bin/esbuild yaml-entry.js --platform=browser --format=esm --bundle --target=chrome80 --minify --outfile="$dest/yaml.js"
  cp node_modules/yaml/LICENSE "$dest/yaml.LICENSE"
)
```
