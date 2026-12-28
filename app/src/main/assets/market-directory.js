import {tokens,stocks} from './vendor/markets.js'
import {canonicalId} from './quotes.js'
import {stockMints} from './stock-identity.js'
import stockTokens from './vendor/stock-tokens.js'

// Labels are for discovery only. They never establish a price ID, issuer,
// exchange rate or a relationship between a token and a stock.
const aliases={
  bitcoin:'比特幣 比特币',ethereum:'以太幣 以太坊 以太币',dogecoin:'狗狗幣 狗狗币',
  solana:'索拉納 索拉纳',tether:'泰達幣 泰达币',ripple:'瑞波幣 瑞波币',
  TSM:'台積電 臺積電 台积电 TSMC',AAPL:'蘋果 苹果',NVDA:'輝達 英偉達 英伟达',
  AMD:'超微',TSLA:'特斯拉',MSFT:'微軟 微软',AMZN:'亞馬遜 亚马逊',
  GOOGL:'Google 谷歌',GOOG:'Google 谷歌',META:'Facebook 臉書 脸书',
  'BRK-A':'波克夏 伯克希爾 伯克希尔','BRK-B':'波克夏 伯克希爾 伯克希尔'
}
const fold=s=>s.toLowerCase().replace(/['’]/g,'').replace(/[.-]/g,' ')||s
const indexes={}
// Small pickers only need to index the listings they can actually offer.
// Keep that subset local to the picker, even when the full index is cached.
export function directory(mode,keys){
  const full=indexes[mode]
  if(full&&!keys)return full
  const index=new Map()
  if(full){
    for(const key of keys)if(full.has(key))index.set(key,full.get(key))
    return index
  }
  for(const row of mode==='stock'?stocks():tokens()){
    const key=row[0]
    if(keys&&!keys.has(key))continue
    const symbol=mode==='stock'?key:row[1],name=row[row.length-1]
    index.set(key,{symbol,name,code:fold(symbol),title:fold(name),id:fold(key),
      alias:aliases[key]?.toLowerCase()})
  }
  if(!keys)indexes[mode]=index
  return index
}
// A verified mint without a CoinGecko mapping is a separate price target.
// Use company names for search labels only, never to infer a price ID.
let byMint
export function mintListings(){
  if(byMint)return byMint
  const mapped=new Set(Object.values(stockTokens).flat().map(row=>row[1]))
  const pins=[...stockMints()].filter(([mint,pin])=>pin.issuer==='xStocks'&&!mapped.has(mint))
  const labels=directory('stock',new Set(pins.map(([,pin])=>pin.ticker)))
  byMint=new Map()
  for(const [mint,{symbol,issuer,name,ticker}] of pins){
    byMint.set(mint,{mint,symbol,issuer,name:name||labels.get(ticker)?.name||symbol})
  }
  return byMint
}
export const marketName=a=>a.equity?directory('stock').get(a.symbol)?.name:
  a.name||directory('token').get(canonicalId(a.coingecko))?.name

// Price ticks can repaint the board several times for the same query. Cache
// only the last public matches per mode, never the wallet or its selection.
const last={}
export function findListings(mode,term,subset){
  const q=fold(term)
  if(!subset&&last[mode]?.q===q)return last[mode].hits
  const hits=new Map()
  for(const [key,{code,title,id,alias}] of subset||directory(mode)){
    if(mode==='stock'&&code===q)hits.set(key,0)
    else if(code===q||id===q||title===q||alias?.split(' ').includes(q))hits.set(key,1)
    else if(code.startsWith(q)||title.startsWith(q)||id.startsWith(q))hits.set(key,2)
    else if(title.includes(q)||code.includes(q)||id.includes(q)||alias?.includes(q))hits.set(key,3)
  }
  if(!subset)last[mode]={q,hits}
  return hits
}
