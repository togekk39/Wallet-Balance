import {tickerPattern} from './equities.js'
import {canonicalId,tokenSymbols} from './quotes.js'
import {usesDirectPrice} from './price-assets.js'
import {osmosisKey,osmosisMarkets,osmosisDepth} from './osmosis-book.js'

// Never infer a pair from a display symbol or use the underlying stock's
// liquidity for a token. Only the canonical public symbol leaves the screen.
export function bookKey(asset){
  if(asset.equity)return typeof asset.symbol==='string'&&tickerPattern.test(asset.symbol)?'stock:'+asset.symbol:''
  if(!usesDirectPrice(asset))return ''
  const symbol=tokenSymbols.get(canonicalId(asset.coingecko))
  if(!symbol||symbol.endsWith('on')||asset.instrument&&!symbol.endsWith('x'))return ''
  return 'token:'+symbol
}

// Osmosis holdings and public OSMO open on their on-chain book. Other
// instruments keep their usual USD venue unless the user switches markets.
export function bookMarkets(asset){
  const usd=bookKey(asset),osmo=osmosisKey(asset)
  return (asset.chain==='osmosis'||osmo==='osmo:uosmo'?[osmo,usd]:[usd,osmo]).filter(Boolean)
}

function decimal(value){
  if(typeof value==='string'&&/^\d+(\.\d+)?$/.test(value))value=Number(value)
  return Number.isFinite(value)&&value>0?value:null
}
function levels(rows,stock,direction){
  if(!Array.isArray(rows)||rows.length>100)throw new SyntaxError()
  const sizes=new Map()
  for(const row of rows){
    if(!Array.isArray(row))continue
    // BZX gives [shares, price]. Kraken gives [price, volume, timestamp].
    const price=decimal(row[stock?1:0]),size=decimal(row[stock?0:1])
    if(!price||!size)continue
    const total=(sizes.get(price)||0)+size
    if(!Number.isFinite(total))throw new SyntaxError()
    sizes.set(price,total)
  }
  return [...sizes].sort((a,b)=>direction*(a[0]-b[0])).slice(0,5)
}
function krakenPair(symbol,pair){
  if(symbol.endsWith('x'))return pair===symbol+'USD'||pair===symbol.slice(0,-1)+'SPVUSD'
  // Legacy Kraken identifiers include asset class prefixes (XXBTZUSD).
  const legacy={BTC:'XXBTZUSD',ETH:'XETHZUSD',XLM:'XXLMZUSD',XRP:'XXRPZUSD',LTC:'XLTCZUSD',USDT:'USDTZUSD',DOGE:'XDGUSD'}
  return pair===symbol+'USD'||pair===legacy[symbol]
}
// Nasdaq's quote endpoint only supplies the best bid and ask. Never use
// the last sale, previous close or trade volume to fill missing levels.
function topOfBook(data,symbol){
  const q=data?.primaryData
  if(data?.symbol!==symbol.replace('-','.')||!q||q.currency&&q.currency!=='USD')throw new SyntaxError()
  const value=n=>typeof n==='string'&&/^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(n)?
    n.replace(/[$,]/g,''):n
  return {bids:[[value(q.bidSize),value(q.bidPrice)]],asks:[[value(q.askSize),value(q.askPrice)]]}
}
export function parseBook(key,packet){
  const [venue,symbol]=key.split(':'),stock=venue!=='token'
  let data
  if(venue==='nasdaq'){
    data=topOfBook(packet?.data,symbol)
  }else if(stock){
    if(packet?.success===false)return null
    data=packet?.data
    if(packet?.success!==true||data?.symbol!==symbol.replace('-','.'))throw new SyntaxError()
  }else{
    if(!Array.isArray(packet?.error))throw new SyntaxError()
    if(packet.error.some(s=>/rate limit|throttled/i.test(s)))throw Object.assign(new Error(),{status:429})
    if(packet.error.includes('EQuery:Unknown asset pair'))return null
    if(packet.error.length)throw new SyntaxError()
    const pairs=Object.keys(packet.result||{})
    if(pairs.length!==1||!krakenPair(symbol,pairs[0]))throw new SyntaxError()
    data=packet.result[pairs[0]]
  }
  const bids=levels(data?.bids,stock,-1),asks=levels(data?.asks,stock,1)
  if(bids.length&&asks.length&&bids[0][0]>asks[0][0])throw new SyntaxError()
  return {bids,asks}
}

// Snapshots only live on the active detail screen. A chart redraw keeps the
// current request and timer. Navigating away invalidates even a late reply
// for the same symbol opened again. Backoff is shared across a venue.
export function bookFeed(request,changed){
  const cooldown=new Map()
  let current,timer,markets,expires=0
  async function osmosis(view){
    if(!markets||Date.now()>=expires){
      const rows=await request('osmo:markets')
      if(view!==current)return null
      markets=osmosisMarkets(rows)
      expires=Date.now()+600000
    }
    const market=markets.get(view.key.slice(5))
    if(!market)return null
    // Only the public numeric pool ID crosses the bridge, never the local key.
    const packet=await request('osmo:'+market.id)
    return osmosisDepth(market,packet)
  }
  async function download(view,stock){
    if(view.key.startsWith('osmo:'))return osmosis(view)
    let packet
    try{
      packet=await request(view.source)
    }catch(error){
      // A refused BZX request switches only this view to Nasdaq L1.
      // Never start a second request after leaving, or during Retry-After.
      if(view!==current||!stock||view.source!==view.key||error.status!==403||error.retryAfterMs>0)throw error
      view.book=null
      view.source='nasdaq:'+view.key.slice(6)
      changed()
      packet=await request(view.source)
    }
    view.reload=stock&&Number.isSafeInteger(packet?.reload)?packet.reload:0
    return parseBook(view.source,packet)
  }
  async function refresh(){
    const view=current
    if(!view||view.loading)return
    clearTimeout(timer)
    const venue=view.key.split(':')[0]
    let delay=5000
    const until=cooldown.get(venue)||0
    if(until>Date.now()){
      view.book=null
      view.retry=until
      timer=setTimeout(refresh,until-Date.now())
      changed()
      return
    }
    view.loading=true
    view.retry=0
    view.status=0
    view.error=''
    changed()
    try{
      const book=await download(view,venue==='stock')
      if(view!==current)return
      view.time=Date.now()
      view.book=book
      view.error=book?'':'unsupported'
      if(!book)return
      if(!book.bids.length&&!book.asks.length)delay=30000
      if(view.reload)delay=Math.min(300000,Math.max(delay,view.reload))
    }catch(error){
      view.book=null
      view.status=error.status
      view.error=error.status===404?'unsupported':'failed'
      if(venue==='osmo'&&error.status===404)markets=null
      if(error.status===429||error.retryAfterMs>0){
        delay=Math.min(2147483647,Math.max(5000,error.retryAfterMs||60000))
        view.retry=Date.now()+delay
        cooldown.set(venue,Math.max(cooldown.get(venue)||0,view.retry))
      }else if(view.error==='unsupported'||[401,403].includes(error.status))return
      else delay=30000
    }finally{
      view.loading=false
      if(view===current)changed()
    }
    if(view===current)timer=setTimeout(refresh,delay)
  }
  function watch(key){
    if(current?.key===key)return
    clearTimeout(timer)
    current=key?{key,source:key}:null
    if(current)refresh()
  }
  return {watch,refresh,get snapshot(){return current}}
}
