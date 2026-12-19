import {tickerPattern} from './equities.js'
import {validMint} from './price-assets.js'

const minute=60000
export const routeLifetime=5*minute
const positive=v=>Number.isFinite(v)&&v>0

// Discovery is local to the stock detail page. It never contributes to a
// portfolio, the issuer average, the watchlist or the stored quote cache.
export function stockTokenFeed(call,paint,now=Date.now){
  let current,retry=0
  function stop(){
    if(current?.loading)call('stockTokens','').catch(()=>{})
    current=null
  }
  function view(ticker){
    if(!current||current.ticker!==ticker)return
    if(now()-current.start>=routeLifetime||now()<current.start)return {expired:true,rows:[]}
    return current
  }
  async function refresh(ticker,force=false){
    if(typeof ticker!=='string'||!tickerPattern.test(ticker))return stop()
    const previous=view(ticker)
    if(previous?.loading||previous&&!previous.expired&&(!force||previous.retry>now()))return
    stop()
    const job=current={ticker,start:now(),rows:[],loading:true}
    paint()
    try{
      if(retry>now()){job.retry=retry;return}
      // The native bridge accepts only an underlying ticker and returns
      // live, verified matches to the APK's issuer-specific mint registry.
      const tokens=JSON.parse(await call('stockTokens',ticker))
      if(current!==job)return
      if(!Array.isArray(tokens))throw Error('format')
      const seen=new Set()
      for(const token of tokens.sort((a,b)=>b.liquidity-a.liquidity)){
        if(view(ticker)!==job)return
        if(!validMint(token.mint)||seen.has(token.mint)||!positive(token.liquidity)||
            !positive(token.price)||!token.issuer||!token.symbol)continue
        seen.add(token.mint)
        try{
          const result=await call('stockTokenRoute',token.mint)
          if(view(ticker)!==job)return
          if(result==='yes'){
            job.rows.push({...token,checked:now()})
            paint()
          }else if(result!=='no')job.failed=true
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
      if(current===job){job.loading=false;paint()}
    }
  }
  return {view,refresh,stop}
}
