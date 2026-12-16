# CLI 設定檔

App 使用本機的 [yaml 2.9.1](https://www.npmjs.com/package/yaml/v/2.9.1) 瀏覽器版。安裝與執行 App 都不需 npm 或 CDN。[ISC 授權](app/src/main/assets/vendor/yaml.LICENSE) 隨 APK 一起提供。

`parseConfig(raw)` 讀取單一 YAML 文件，在記憶體內將 Solana 的多個 `portfolio`、舊式 `tokens.portfolio` 和各種代幣清單轉成 `solana.portfolios`。每個組合仍有自己的代幣規則，頂層 `solana.tokens` 不會被覆寫。

`editConfig(raw, ops)` 使用原檔的欄位路徑。未修改時可直接匯出原文。替換單一值時只改對應文字，新增或刪除欄位時會重新排版，可能改變空白、換行和註解位置。輸出會重新解析，比對完整資料後才傳回。

`upsertPortfolio(raw, index, name, tokens)` 依照 `solana.portfolios` 的順序更新組合，索引從 0 開始，填寫 -1 會在最後新增組合。編輯同一個 mint 時會保留舊的成本、排除旗標及其他自訂欄位。未填的目標比重會清除。刪除成分只影響所選組合。

`portableConfig(raw)` 在匯出副本時合併重複的 `portfolio` 鍵或同一區塊內重複的 `name`，並保留原組合順序。輸出的 `solana.portfolio` 為單一清單，可供嚴格檢查重複欄位的 YAML 工具使用。若組合使用共用錨點，請在 YML 原文中修改，或直接匯出原文。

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
