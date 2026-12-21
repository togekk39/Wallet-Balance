import {stable} from './chain.js'
import {instrument} from './equities.js'
import {directory,findListings} from './market-directory.js'
import {canonicalId} from './quotes.js'
import stockTokens from './vendor/stock-tokens.js'

// Only a configured Solana rule or an exact, bundled mint/price ID pair
// can be added. The market directories provide search labels only.
function stockRows(ticker,issuer){
  return (stockTokens[ticker]||[]).filter(([suffix])=>!issuer||suffix===issuer)
    .map(([suffix,mint,,,id])=>[mint,ticker.replace('-','.')+suffix,id])
}
export const solanaPresets=[
  [stable.USDC,'USDC','usd-coin'],[stable.USDT,'USDT','tether'],
  ...stockRows('NVDA','x'),...stockRows('NVDA','on'),...stockRows('SPCX','x')
]

export function basketCatalog(assets){
  const choices=new Map()
  function add(mint,symbol,coingecko,stock){
    if(!mint||!symbol||choices.has(mint)||!canonicalId(coingecko))return
    choices.set(mint,{mint,symbol,coingecko,instrument:stock??instrument({symbol,coingecko})})
  }
  // Prefer local labels and price IDs, but never copy another group's
  // target, costs or exclusions into the new position.
  for(const a of assets){
    if(a.chain==='solana'&&a.mint!=='@native')add(a.mint,a.symbol,a.coingecko,a.instrument)
  }
  for(const row of solanaPresets)add(...row)
  for(const ticker of Object.keys(stockTokens)){
    for(const row of stockRows(ticker))add(...row)
  }
  const items=[...choices.values()]
  const stocks=directory('stock',new Set(items.map(a=>a.instrument?.ticker)))
  const tokens=directory('token',new Set(items.map(a=>canonicalId(a.coingecko))))
  for(const a of items){
    a.name=stocks.get(a.instrument?.ticker)?.name||tokens.get(canonicalId(a.coingecko))?.name||a.coingecko
  }
  return {choices,search:text=>searchBasket(items,stocks,tokens,text.trim())}
}

function searchBasket(items,stocks,tokens,term){
  if(!term)return items
  const q=term.toLowerCase(),code=term.toUpperCase().replace('.','-')
  const stockHits=findListings('stock',term,stocks),tokenHits=findListings('token',term,tokens)
  const exact=[],groups=[[],[],[],[]]
  for(const a of items){
    // BAx is a Boeing token, while BAX is Baxter's stock ticker.
    if(a.symbol===term||a.mint===term){exact.push(a);continue}
    const {ticker,issuer}=a.instrument||{}
    const id=canonicalId(a.coingecko)
    const fields=[a.symbol,a.coingecko,ticker,issuer].filter(Boolean).map(s=>s.toLowerCase())
    let rank=Math.min(stockHits.get(ticker)??4,tokenHits.get(id)??4)
    if(ticker===code)rank=0
    else if(fields.includes(q))rank=1
    else if(rank>2&&fields.some(s=>s.startsWith(q)))rank=2
    else if(rank>3&&(fields.some(s=>s.includes(q))||term.length>=4&&a.mint.includes(term)))rank=3
    if(rank<4)groups[rank].push(a)
  }
  return exact.concat(...groups)
}
