import {tickerPattern,quoteAgeDays} from './equities.js'
import {stockByMint,hasStockMint} from './stock-identity.js'
import {stockSession,nextStockBoundary} from './stock-session.js'

const minute=60000
const oneUsdc=1_000_000
export const routeLifetime=5*minute
const historyLifetime=quoteAgeDays*86400000,historyLimit=512
const positive=v=>Number.isFinite(v)&&v>0

function routeRow(mint,price,liquidity,returned,checked){
  const {symbol,issuer}=stockByMint(mint)
  return {mint,price,liquidity,checked,symbol,issuer,returned,
    returnedUsdc:returned/oneUsdc,lossPct:(oneUsdc-returned)*100/oneUsdc}
}

// Restore only observations that still match this APK's stock directory.
// Derive names and percentages locally instead of trusting saved display text.
function snapshot(record,time){
  const {ticker,start,rows}=record||{}
  if(!hasStockMint(ticker)||!Number.isSafeInteger(start)||start>time||time-start>=historyLifetime||
     !Array.isArray(rows)||rows.length>3)return
  const session=stockSession(start)
  const expires=session?start+historyLifetime:nextStockBoundary(start)
  if(time>=expires)return
  const seen=new Set(),clean=[]
  for(const row of rows){
    const {mint,price,liquidity,returned,checked}=row||{}
    if(stockByMint(mint)?.ticker!==ticker||seen.has(mint)||!positive(price)||
       liquidity!==undefined&&!positive(liquidity)||!Number.isSafeInteger(returned)||returned<=0||
       !Number.isSafeInteger(checked)||checked<start||checked>time||checked-start>=routeLifetime||
       stockSession(checked)!==session)return
    seen.add(mint)
    clean.push(routeRow(mint,price,liquidity,returned,checked))
  }
  return {ticker,start,rows:clean,session,expires,cached:true}
}

// Only the screen owns the encrypted route history. Never feed it into
// valuation, liquidity alerts, or execution. Live checks expire independently.
export function stockTokenFeed(call,paint,now=Date.now,storageError=()=>{}){
  let current,retry=0,history
  const checked=new Map()
  async function load(){
    stop()
    const records=history=new Map()
    const data=await call('stockRoutes','')
    if(!data)return
    let items
    try{items=JSON.parse(data)}catch{return}
    if(!Array.isArray(items))return
    const time=now()
    for(const record of items.slice(-historyLimit)){
      const item=snapshot(record,time)
      if(item)records.set(item.ticker,item)
    }
  }
  function saved(ticker,time){
    const item=history?.get(ticker)
    if(item&&(time<item.start||time>=item.expires))history.delete(ticker)
    else return item
  }
  function remember(job){
    const time=now()
    if(!history||job.failed||job.retry||time>=job.expires)return
    const item=snapshot(job,time)
    if(!item||!item.session&&saved(job.ticker,time)?.session)return
    for(const [ticker,old] of history)if(time>=old.expires||time<old.start)history.delete(ticker)
    history.delete(job.ticker)
    history.set(job.ticker,item)
    if(history.size>historyLimit)history.delete(history.keys().next().value)
    const data=JSON.stringify([...history.values()],['ticker','start','rows','mint','price','liquidity','returned','checked'])
    call('stockRoutes',data).catch(storageError)
  }
  function cancel(){
    if(!current)return
    call('stockTokens','').catch(()=>{})
    checked.delete(current.ticker)
    current=null
  }
  function stop(){
    cancel()
    checked.clear()
    history=null
  }
  function live(ticker,time){
    const job=checked.get(ticker)
    if(job&&time>=job.start&&time<job.expires)return job
  }
  function view(ticker,offline=false){
    const time=now(),job=offline?null:live(ticker,time),item=saved(ticker,time)
    if(!job)return item||(checked.has(ticker)?{expired:true,rows:[]}:undefined)
    // A failed or empty after-hours probe must not erase the regular session.
    if(!job.rows.length&&item&&(job.loading||job.failed||job.retry||item.session&&!job.session)){
      return {...item,loading:job.loading,failed:job.failed,retry:job.retry,expires:Math.min(item.expires,job.expires),
        noRoute:!job.loading&&!job.failed&&!job.retry}
    }
    return job
  }
  // Lists reuse the same session's status. Opening details during regular
  // hours rechecks a quote older than five minutes. A manual check bypasses both.
  function reusable(ticker,time,detail){
    const item=saved(ticker,time)
    if(!item)return false
    const session=stockSession(time)
    return !session||item.session===session&&(!detail||time-item.start<routeLifetime)
  }
  function checkList(tickers){
    if(current&&!tickers.has(current.ticker))cancel()
    const time=now()
    let next,delay=nextStockBoundary(time)-time
    for(const ticker of tickers){
      const job=live(ticker,time)
      if(job)delay=Math.min(delay,job.expires-time)
      else if(reusable(ticker,time,false))delay=Math.min(delay,history.get(ticker).expires-time)
      else next??=ticker
    }
    if(next&&!current){
      if(retry>time)delay=Math.min(delay,retry-time)
      else refresh(next)
    }
    return delay
  }
  async function refresh(ticker,force=false){
    if(typeof ticker!=='string'||!tickerPattern.test(ticker))return cancel()
    if(current&&current.ticker!==ticker)cancel()
    const start=now(),previous=live(ticker,start)
    if(previous&&(previous.loading||!force||previous.retry>start))return
    if(!force&&reusable(ticker,start,true))return
    cancel()
    for(const key of checked.keys())if(!live(key,start))checked.delete(key)
    const expires=Math.min(start+routeLifetime,nextStockBoundary(start))
    const job=current={ticker,start,session:stockSession(start),expires,rows:[],loading:true}
    checked.set(ticker,job)
    paint()
    try{
      if(retry>now()){job.retry=retry;return}
      // The native bridge accepts only an underlying ticker and returns
      // live, verified matches to the APK's issuer-specific mint registry.
      const tokens=JSON.parse(await call('stockTokens',ticker))
      if(current!==job)return
      if(!Array.isArray(tokens))throw Error('format')
      const seen=new Set()
      // Check tokens with no published liquidity last.
      const candidates=tokens.filter(t=>t.liquidity===undefined||positive(t.liquidity))
      for(const token of candidates.sort((a,b)=>(b.liquidity??0)-(a.liquidity??0))){
        if(live(ticker,now())!==job)return
        const pin=stockByMint(token.mint)
        if(!pin||pin.ticker!==ticker||pin.issuer!==token.issuer||pin.symbol!==token.symbol||
            !positive(token.price)){job.failed=true;continue}
        if(seen.has(token.mint))continue
        seen.add(token.mint)
        try{
          const result=await call('stockTokenRoute',token.mint)
          if(live(ticker,now())!==job)return
          if(result==='no')continue
          const returned=Number(result)
          if(!Number.isSafeInteger(returned)||returned<=0||String(returned)!==result)throw Error('format')
          job.rows.push(routeRow(token.mint,token.price,token.liquidity,returned,now()))
          paint()
        }catch(e){
          if(e.status===429||e.retryAfterMs>0||e.status===403||e.status===401)throw e
          job.failed=true
        }
      }
    }catch(e){
      if(current!==job)return
      if(e.status===429||e.retryAfterMs>0)retry=now()+Math.max(minute,e.retryAfterMs||0)
      if(retry>now())job.retry=retry
      job.failed=true
    }finally{
      if(current===job){
        job.loading=false
        current=null
        remember(job)
        paint()
      }
    }
  }
  return {load,view,refresh,checkList,cancel,stop}
}
