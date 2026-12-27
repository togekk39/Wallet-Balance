// A reference is captured once for the editor. It is never a swap quote.
import {mints,SOL_MINT} from './trade-core.js'
import {confirmedAsset} from './price-assets.js'
import {priceTargets,refreshTokens} from './price-router.js'
import {getQuote} from './quotes.js'
import {refreshStocks,tickerPattern} from './equities.js'
import {stockSession,lastStockClose} from './stock-session.js'

const minute=60000
// Bind public price IDs to the exact tradable mint, independent of wallet labels.
const coins=new Map([[SOL_MINT,'solana'],[mints[3].id,'jupiter-exchange-solana'],[mints[4].id,'wrapped-btc-wormhole']])
export const coinId=assetId=>coins.get(assetId)
const decimal=new Intl.NumberFormat('en-US',{useGrouping:false,maximumSignificantDigits:8})
const fresh=(time,now)=>Number.isSafeInteger(time)&&time<=now&&now-time<=minute

function snapshot(assetId,price,asOf,source,closed=false){
  // Leave room for four fractional percent digits in the exact USD conversion.
  if(!Number.isFinite(price)||price<1e-12||price>=1e12)return null
  return {assetId,usd:decimal.format(price),asOf,source,closed}
}

export function stockReference(assetId,quote,now){
  // The stock cache contains Yahoo regularMarketPrice in USD. "previous" is
  // the change baseline, which may be a whole trading day behind the close.
  if(!quote||!Number.isSafeInteger(quote.time)||quote.time>now)return null
  const {price,time}=quote,open=stockSession(now)
  if(open){
    if(time<open||quote.closed||quote.delayed||!fresh(time,now))return null
  }else{
    const close=lastStockClose(now)
    // An old intraday tick does not become a close when the clock passes 4pm.
    if(!close||time>close||close-time>minute)return null
    if(time!==close&&(quote.streamed||!(quote.checked>=close&&quote.checked<=now)||
        !(quote.closed||quote.end===close)))return null
  }
  return snapshot(assetId,price,time,'Yahoo Finance',!open)
}

function tokenReference(assetId,asset,cache,routed,now){
  const {price,time,quoteInfo:q}=getQuote(asset,'USD',cache,routed)
  if(!q||q.stale||!fresh(time,now)||!fresh(q.fetchedAt,now))return null
  if(q.source==='Jupiter'){
    if(q.assetId!==asset.mint||q.chain!=='solana'||q.currency!=='USD'||q.error)return null
  }else if(!['CoinGecko','CryptoCompare'].includes(q.source)||
      q.coingecko&&q.coingecko!==asset.coingecko||q.source==='CoinGecko'&&!q.observedAt)return null
  return snapshot(assetId,price,time,q.source)
}

// Prefer a fresh local USD spot. A missing one gets a single foreground
// refresh through the same grants, rate limits and adapters as Markets.
export async function referencePrice(market,assetId,valid,force=false,clock=Date.now){
  if(!market||!valid())return null
  const {cache,assets,stocks,online,get}=market
  const ticker=assetId.slice(6)
  let read,load
  if(assetId.startsWith('stock:')&&stocks.includes(assetId)&&tickerPattern.test(ticker)){
    read=()=>stockReference(assetId,cache.stocks?.[ticker],clock())
    load=()=>refreshStocks([ticker],'USD',cache,get,0,true,valid)
  }else{
    const coingecko=coins.get(assetId)
    if(!coingecko)return null
    const match=assets.find(a=>a.chain==='solana'&&confirmedAsset(a)&&
      (a.mint===assetId||assetId===SOL_MINT&&a.mint==='@native'))
    const asset={chain:'solana',mint:match?.mint??assetId,coingecko,quoteApproved:!!match}
    read=()=>tokenReference(assetId,asset,cache,!!match,clock())
    load=()=>refreshTokens(priceTargets([asset],!!match),'USD',cache,get,true,{valid,routed:true})
  }
  const cached=read()
  if(!online||cached&&!force)return cached
  // Android grants the active quote worker exclusive access until it has
  // copied its final prices into this same cache.
  if(market.ready){
    await market.ready
    if(!valid())return null
    const updated=read()
    if(updated&&!force)return updated
  }
  const hits=await load()
  return hits&&valid()?read():null
}
