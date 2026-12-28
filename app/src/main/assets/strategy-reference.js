// A reference is captured once for the editor. It is never a swap quote.
import {mints,SOL_MINT} from './trade-core.js'
import {confirmedAsset} from './price-assets.js'
import {priceTargets,refreshTokens} from './price-router.js'
import {getQuote} from './quotes.js'
import {refreshStocks,tickerPattern} from './equities.js'
import {stockSession,lastStockClose} from './stock-session.js'
import {quoteDecimal} from './strategy-valuation.js'

const minute=60000
// Bind public price IDs to the exact tradable mint, independent of wallet labels.
const coins=new Map([[SOL_MINT,'solana'],[mints[3].id,'jupiter-exchange-solana'],[mints[4].id,'wrapped-btc-wormhole']])
export const coinId=assetId=>coins.get(assetId)
const decimal=new Intl.NumberFormat('en-US',{useGrouping:false,maximumSignificantDigits:8})
const fresh=(time,now)=>Number.isSafeInteger(time)&&time<=now&&now-time<=minute

function snapshot(assetId,price,asOf,source,closed,monitor){
  if(!Number.isFinite(price)||price<1e-12||price>=1e12)return null
  // Only the editable P1 reference uses eight significant digits. All P3
  // comparisons, including the last check before funding, use the full price.
  const usd=monitor?quoteDecimal(price):decimal.format(price)
  return usd?{assetId,usd,asOf,source,closed}:null
}

export function stockReference(assetId,quote,now,monitor=false){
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
  const id=monitor&&quote.exchange?quote.exchange+':'+assetId.slice(6):assetId
  return snapshot(id,price,time,'Yahoo Finance',!open,monitor)
}

function tokenReference(assetId,asset,cache,routed,now,monitor){
  const {price,time,quoteInfo:q}=getQuote(asset,'USD',cache,routed)
  if(!q||q.stale||!fresh(time,now)||!fresh(q.fetchedAt,now))return null
  if(q.source==='Jupiter'){
    if(q.assetId!==asset.mint||q.chain!=='solana'||q.currency!=='USD'||q.error)return null
  }else if(!['CoinGecko','CryptoCompare'].includes(q.source)||
      q.coingecko&&q.coingecko!==asset.coingecko||q.source==='CoinGecko'&&!q.observedAt)return null
  return snapshot(assetId,price,time,q.source,false,monitor)
}

function tokenTarget(assets,assetId){
  const coingecko=coins.get(assetId)
  if(!coingecko)return null
  const match=assets.find(a=>a.chain==='solana'&&confirmedAsset(a)&&
    (a.mint===assetId||assetId===SOL_MINT&&a.mint==='@native'))
  return {chain:'solana',mint:match?.mint??assetId,coingecko,quoteApproved:!!match}
}
// A dispatch check must observe the current cache synchronously. Starting
// another quote job here would put the write back into a waiting state.
export function latestStrategyPrice(market,assetId,now){
  if(!market?.online||!market.cache||market.ready||!Array.isArray(market.assets))return null
  const asset=tokenTarget(market.assets,assetId)
  return asset?tokenReference(assetId,asset,market.cache,asset.quoteApproved,now,true):null
}

// Prefer a fresh local USD spot. A missing one gets a single foreground
// refresh through the same grants, rate limits and adapters as Markets.
export function referencePrice(market,assetId,valid,force=false,clock=Date.now){
  return readReference(market,assetId,valid,force,clock,false)
}
export function strategyPrice(market,assetId,valid,clock=Date.now){
  return readReference(market,assetId,valid,false,clock,true)
}
async function readReference(market,assetId,valid,force,clock,monitor){
  if(!market||!valid())return null
  const {cache,assets,stocks,online,get}=market
  const ticker=assetId.slice(6)
  let read,load
  if(assetId.startsWith('stock:')&&stocks.includes(assetId)&&tickerPattern.test(ticker)){
    read=()=>stockReference(assetId,cache.stocks?.[ticker],clock(),monitor)
    load=()=>refreshStocks([ticker],'USD',cache,get,0,true,valid)
  }else{
    const asset=tokenTarget(assets,assetId)
    if(!asset)return null
    read=()=>tokenReference(assetId,asset,cache,asset.quoteApproved,clock(),monitor)
    load=()=>refreshTokens(priceTargets([asset],asset.quoteApproved),'USD',cache,get,true,{valid,routed:true})
  }
  const cached=read()
  const usable=p=>p&&(!monitor||!p.assetId.startsWith('stock:'))
  if(!online||usable(cached)&&!force)return cached
  // Android grants the active quote worker exclusive access until it has
  // copied its final prices into this same cache.
  if(market.ready){
    await market.ready
    if(!valid())return null
    const updated=read()
    if(usable(updated)&&!force)return updated
  }
  const hits=await load()
  return hits&&valid()?read():null
}
