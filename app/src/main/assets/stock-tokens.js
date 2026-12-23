import {tickerPattern} from './equities.js'
import {validMint} from './price-assets.js'

const minute=60000
const oneUsdc=1_000_000
export const routeLifetime=5*minute
const positive=v=>Number.isFinite(v)&&v>0

// The native bridge supports one active search. Share its verified rows
// between lists and details, never with valuation or persistent storage.
export function stockTokenFeed(call,paint,now=Date.now){
  let current,retry=0
  const checked=new Map()
  function cancel(){
    if(!current)return
    call('stockTokens','').catch(()=>{})
    checked.delete(current.ticker)
    current=null
  }
  function stop(){
    cancel()
    checked.clear()
  }
  function view(ticker){
    const job=checked.get(ticker)
    if(!job)return
    if(now()-job.start>=routeLifetime||now()<job.start)return {expired:true,rows:[]}
    return job
  }
  // Check one visible ticker at a time. Re-evaluate visibility after each
  // response instead of replaying a queue left behind by scrolling/search.
  function checkList(tickers){
    if(current&&!tickers.has(current.ticker))cancel()
    let next,delay=routeLifetime
    for(const ticker of tickers){
      const result=view(ticker)
      if(!result||result.expired)next??=ticker
      else delay=Math.min(delay,result.start+routeLifetime-now())
    }
    if(next&&!current){
      if(retry>now())delay=Math.min(delay,retry-now())
      else refresh(next)
    }
    return delay
  }
  async function refresh(ticker,force=false){
    if(typeof ticker!=='string'||!tickerPattern.test(ticker))return stop()
    if(current&&current.ticker!==ticker)cancel()
    const previous=view(ticker)
    if(previous&&!previous.expired&&(previous.loading||!force||previous.retry>now()))return
    cancel()
    for(const key of checked.keys()){
      if(view(key).expired)checked.delete(key)
    }
    const job=current={ticker,start:now(),rows:[],loading:true}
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
      // Check tokens with no published liquidity last. Only the two-way
      // route result can qualify them, just like tokens with a known amount.
      const candidates=tokens.filter(t=>t.liquidity===undefined||positive(t.liquidity))
      for(const token of candidates.sort((a,b)=>(b.liquidity??0)-(a.liquidity??0))){
        if(view(ticker)!==job)return
        if(!validMint(token.mint)||seen.has(token.mint)||
            !positive(token.price)||!token.issuer||!token.symbol)continue
        seen.add(token.mint)
        try{
          const result=await call('stockTokenRoute',token.mint)
          if(view(ticker)!==job)return
          if(result==='no')continue
          // Only the reverse quote's raw USDC output is comparable to the input.
          const returned=Number(result)
          if(!Number.isSafeInteger(returned)||returned<=0||String(returned)!==result)throw Error('format')
          const lossPct=(oneUsdc-returned)*100/oneUsdc
          job.rows.push({...token,returnedUsdc:returned/oneUsdc,lossPct,checked:now()})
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
        paint()
      }
    }
  }
  return {view,refresh,checkList,cancel,stop}
}
