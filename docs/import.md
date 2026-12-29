# 用本機檔案更新持倉

YML 記錄要追蹤的錢包、股票代幣和投資組合。原 CLI 的 `wallet_cache.json` 記錄某一刻的數量，沒有每筆交易的明細。使用本機檔案時不會向節點傳送地址。另可選用[鏈上查詢](rpc.md)。完全離線查看過去的持倉變化時，請另備交易紀錄。請把檔案留在手機本機，避免選用自動同步到雲端的資料夾。

## 用範例試一次

1. 匯入 [config.yml](../examples/config.yml)，再匯入 [wallet_cache.json](../examples/wallet_cache.json)。範例有一個「美股範例」組合，現有 2 枚 NVDAx。
2. 選取 [trades](../examples/trades/) 當作交易資料夾，或依次匯入其中的三個檔案。第一筆用 360 USDC 買入 3 枚 NVDAx，第二筆賣出 1 枚。第三個檔案換了一種格式記錄同一筆買入。匯入後應只有兩筆，剩餘部位的估計成本為 240 美元。
3. 可用 [prices.json](../examples/prices.json) 試看走勢。這份行情有固定日期，超出 App 保留區間時請依[行情格式](../PRICES.md)準備近期報價。

範例中的地址、mint、簽章及買賣資料均為虛構。請勿拿範例地址進行鏈上操作。

## 餘額快取

請使用與 YML 相符的 CLI 0.9.0 快取。CLI 把多個地址的持倉合併，App 無法驗證這份快取是否屬於目前的每個地址。地址或持倉變更時，請一併更新餘額快取。交易紀錄用來從快照回推過去的數量，匯入交易不會把同一批買賣再加到快照上。

| 快取欄位 | 採用的數量 |
| --- | --- |
| `sol` | SOL 可用餘額加質押。解綁中數量與獎勵已含在質押內。SPL 代幣按 `tok_agg` 的 mint 配對。 |
| `tia`、`sei`、`osmosis` | 原生幣計入可用餘額、質押、解綁及獎勵。其他幣別合併代幣與獎勵。Osmosis 從 `osmosis_orders.locked` 與 `claimable` 分列快取內已計入的鎖定額與待領額，不重複加總。原快取缺少單筆明細，請同步掛單後查看。 |
| `ethereum`、`arbitrum` | ETH 及依合約地址配對的 ERC-20 餘額。 |

舊 YML 內的 `ux` 區段會保留在原始檔供匯出。Luma 會略過這段設定與舊的餘額快取，其他鏈可照常匯入。

需要成本時，請在「錢包 → 管理代幣」選擇 Solana 代幣，展開「手動成本」填寫總額與幣別。匯出的 YML 會包含 `manual_cost`。快取的 `sol_cost_pnl_by_symbol` 只提供按代號合計的美元成本，無法還原成交時間與每筆買賣。快取中過去的損益不當作目前損益。

## 交易明細

使用 UTF-8 文字。資料夾內只放交易明細，將 YML、餘額與行情檔存放在別處。支援 `.csv`、`.json`、`.jsonl` 和 `.ndjson`。可為每次新增的交易建立一個新檔，無須合併或重新匯出歷史紀錄。

**CSV** 每行是一筆交易中單一代幣的淨變化。請保留標題列。

```csv
signature,time,mint,delta,owner
sample-buy,2026-12-14T21:00:00Z,MINT_ADDR_NVDAx,3,SAMPLE_OWNER
sample-buy,2026-12-14T21:00:00Z,USDC,-360,SAMPLE_OWNER
```

**JSON** 可用單一物件、物件陣列或 `rows`、`transactions` 包住的陣列。**JSONL** 或 **NDJSON** 每行放一個物件。可依 CSV 的欄名表示單一代幣，或使用 `deltas` 一次記錄多個代幣。

```json
{"signature":"sample-buy","time":1797282000,"owner":"SAMPLE_OWNER","deltas":{"MINT_ADDR_NVDAx":3,"USDC":-360}}
```

- `signature` 是同筆交易共用的簽章。不同交易須使用不同簽章。
- `time` 接受 Unix 秒、毫秒或含時區的 ISO 8601 日期。相同簽章的時間必須一致。可在 JSON 附上整數 `slot` 排序。
- `owner` 對應 YML 的 Solana 地址。只設定一個地址時可以省略。多個地址時必填。只設定代幣而未填入地址時，可以匯入不含 owner 的簡表，請全程保持相同的地址用法。
- `mint` 須與 YML 裡的代幣識別碼相同。請勿直接填股票代號。穩定幣可簡寫為 `USDC` 或 `USDT`，App 會轉為 Solana 主網上對應的 mint。
- `delta` 使用已換算小數位數的代幣數量。增加為正數，減少為負數。若同筆交易有多筆成交，請先按地址與 mint 合計為一個淨數量，略過淨變化為零的項目。
- 買入股票代幣時，請用相同的簽章和時間列出支付的穩定幣。只有可明確配對單一買入標的時才估算成交成本。穩定幣按每枚 1 美元估算，可能與實際成交時匯率有差異。

**Solana 原始交易** 可直接匯入已保存在本機的 `getTransaction` 結果，接受單一結果、JSON-RPC 的 `result` 包裝或陣列。請參考[縮短的原始交易範例](../examples/trades/03-same-buy.json)。需要簽章、區塊時間及 `meta.preTokenBalances`、`meta.postTokenBalances`。每個代幣帳戶需有 `owner`、`mint`、`uiTokenAmount`。使用此格式前請先在 YML 填入地址。

App 只記錄設定地址的 SPL 代幣淨變化。失敗的交易、其他地址和淨變化為零的項目會略過。原始交易中的 SOL 手續費不計入股票成本。簽章清單、未解析的交易二進位資料以及只有餘額的快取都無法還原逐筆變化。

## 重複與衝突

每個交易簽章及地址對應一筆紀錄，該筆可有多種代幣。重複匯入不改變已知數量。後來補上的代幣會併入原紀錄，例如補上先前漏填的 USDC 支出。同一簽章的時間、區塊或同地址同代幣的淨數量若互相矛盾，App 會拒絕該檔並保留先前資料。請先核對原始檔，再重新匯入。
