import {tickerPattern,quoteAgeDays} from './equities.js'
import {stockByMint,hasStockMint} from './stock-identity.js'
import {issuers} from './vendor/stock-mints.js'
import {validMint} from './price-assets.js'
import {stockSession,nextStockBoundary} from './stock-session.js'

const minute=60000
const oneUsdc=1_000_000
export const routeLifetime=5*minute
const historyLifetime=quoteAgeDays*86400000,historyLimit=2048
const positive=v=>Number.isFinite(v)&&v>0

const validTicker=ticker=>typeof ticker==='string'&&tickerPattern.test(ticker)
const fields=['ticker','start','matches','rows','mint','verifiedSymbol','price','liquidity','returned','checked']

// Only the private route service may supply unlisted matches. Keep them
// local to this observation, never in the wallet or trading directory.
function identity(ticker,mint,verifiedSymbol){
  const pin=stockByMint(mint)
  if(hasStockMint(ticker))return pin?.ticker===ticker&&verifiedSymbol===undefined?pin:undefined
  if(pin||!validMint(mint))return
  const issuer=issuers.find(([,suffix])=>verifiedSymbol===ticker.replace('-','.')+suffix)
  if(issuer)return {symbol:verifiedSymbol,issuer:issuer[0],verifiedSymbol}
}
function routeRow(pin,mint,price,liquidity,returned,checked){
  const {symbol,issuer,verifiedSymbol}=pin
  return {mint,price,liquidity,checked,symbol,issuer,verifiedSymbol,returned,
    returnedUsdc:returned/oneUsdc,lossPct:(oneUsdc-returned)*100/oneUsdc}
}

// Derive issuers and percentages locally. Discard manual observations when
// an APK update pins the ticker or assigns the same mint to another stock.
function snapshot(record,time){
  const {ticker,start,rows,matches}=record||{}
  if(!validTicker(ticker)||!Number.isSafeInteger(start)||start>time||time-start>=historyLifetime||
     !Array.isArray(rows)||rows.length>issuers.length)return
  if(hasStockMint(ticker)?matches!==undefined:
      !Number.isInteger(matches)||matches<rows.length||matches>issuers.length)return
  const session=stockSession(start)
  const expires=session?start+historyLifetime:nextStockBoundary(start)
  if(time>=expires)return
  const seen=new Set(),clean=[]
  for(const row of rows){
    const {mint,price,liquidity,returned,checked}=row||{}
    const pin=identity(ticker,mint,row?.verifiedSymbol)
    if(!pin||seen.has(mint)||seen.has(pin.issuer)||!positive(price)||
       liquidity!==undefined&&!positive(liquidity)||!Number.isSafeInteger(returned)||returned<=0||
       !Number.isSafeInteger(checked)||checked<start||checked>time||checked-start>=routeLifetime||
       stockSession(checked)!==session)return
    seen.add(mint)
    seen.add(pin.issuer)
    clean.push(routeRow(pin,mint,price,liquidity,returned,checked))
  }
  return {ticker,start,matches,rows:clean,session,expires,cached:true}
}

// Only the service writes the encrypted history. Both sides validate every
// observation and derive the display values independently of wallet prices.
export function stockTokenFeed(call,paint=()=>{},now=Date.now){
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
  function remember(job,persist=true){
    const time=now()
    if(!history||job.failed||job.retry||(persist&&time>=job.expires))return
    const item=snapshot(job,time)
    const previous=saved(job.ticker,time)
    if(!item||previous&&(previous.start>item.start||!item.session&&previous.session))return
    for(const [ticker,old] of history)if(time>=old.expires||time<old.start)history.delete(ticker)
    history.delete(job.ticker)
    history.set(job.ticker,item)
    if(history.size>historyLimit)history.delete(history.keys().next().value)
    if(!persist)return
    let data=JSON.stringify([...history.values()],fields)
    // Extra manual observations must still fit the native vault's write limit.
    if(data.length>512*1024){
      let size=data.length
      for(const [ticker,record] of history){
        if(size<=512*1024)break
        size-=JSON.stringify(record,fields).length+1
        history.delete(ticker)
      }
      data=JSON.stringify([...history.values()],fields)
    }
    return call('stockRoutes',data)
  }
  function accept(record){
    const time=now(),item=snapshot(record,time)
    if(!item)return
    const {ticker,start,matches,session,rows}=item
    const expires=Math.min(start+routeLifetime,nextStockBoundary(start))
    const job={ticker,start,matches,session,rows,expires,failed:!!record.failed,retry:record.retry}
    if(time<expires)checked.set(ticker,job)
    if(Number.isFinite(job.retry))retry=Math.max(retry,job.retry)
    remember(job,false)
  }
  function cancel(){
    if(!current)return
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
    if(!offline&&!job&&retry>time)return {...item,rows:item?.rows||[],retry}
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
  function plan(tickers,detail=false,force=false){
    const time=now(),routes=[]
    let next=nextStockBoundary(time)
    for(const ticker of new Set(tickers)){
      if(!validTicker(ticker))continue
      const job=live(ticker,time)
      if(job)next=Math.min(next,job.expires)
      if(!hasStockMint(ticker)&&!(detail&&force)){
        // Repaint a manual badge when it becomes historical, without
        // scheduling another symbol search from the list.
        const item=saved(ticker,time)
        if(item)next=Math.min(next,item.expires)
        continue
      }
      if(retry>time)next=Math.min(next,retry)
      else if(!force&&(job||reusable(ticker,time,detail))){
        if(!job)next=Math.min(next,history.get(ticker).expires)
      }else routes.push(ticker)
    }
    return {routes,delay:Math.max(0,next-time)}
  }
  async function refresh(ticker,force=false){
    const unlisted=!hasStockMint(ticker)
    if(!validTicker(ticker)||unlisted&&!force)return cancel()
    if(current&&current.ticker!==ticker)cancel()
    const start=now(),previous=live(ticker,start)
    if(previous&&(previous.loading||!force||previous.retry>start))return
    if(!force&&reusable(ticker,start,true))return
    cancel()
    for(const key of checked.keys())if(!live(key,start))checked.delete(key)
    const expires=Math.min(start+routeLifetime,nextStockBoundary(start))
    const job=current={ticker,start,session:stockSession(start),expires,rows:[],loading:true}
    if(unlisted)job.matches=0
    checked.set(ticker,job)
    paint()
    try{
      if(retry>now()){job.retry=retry;return}
      // The native bridge verifies candidates by mint and restricts symbol
      // discovery to a single explicitly requested detail.
      const tokens=JSON.parse(await call('stockTokens',ticker))
      if(current!==job)return
      if(!Array.isArray(tokens))throw Error('format')
      if(unlisted)job.matches=tokens.length
      const seen=new Set()
      // Check tokens with no published liquidity last.
      const candidates=tokens.filter(t=>t.liquidity===undefined||positive(t.liquidity))
      for(const token of candidates.sort((a,b)=>(b.liquidity??0)-(a.liquidity??0))){
        if(live(ticker,now())!==job)return
        const pin=identity(ticker,token.mint,unlisted?token.symbol:undefined)
        if(!pin||pin.issuer!==token.issuer||pin.symbol!==token.symbol||
            !positive(token.price)){job.failed=true;continue}
        if(seen.has(token.mint))continue
        seen.add(token.mint)
        try{
          const result=await call('stockTokenRoute',token.mint)
          if(live(ticker,now())!==job)return
          if(result==='no')continue
          const returned=Number(result)
          if(!Number.isSafeInteger(returned)||returned<=0||String(returned)!==result)throw Error('format')
          job.rows.push(routeRow(pin,token.mint,token.price,token.liquidity,returned,now()))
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
        await remember(job)
        paint()
      }
    }
  }
  return {load,view,refresh,plan,accept,result:ticker=>checked.get(ticker),cancel,stop}
}

// The foreground service owns the queue even if Android replaces the screen.
// Publish each result only after its encrypted checkpoint has been written.
export async function runStockRouteBatch(call,now=Date.now){
  const feed=stockTokenFeed(call,undefined,now)
  await feed.load()
  let result='',retry=0
  for(;;){
    const ticker=await call('routeNext',result)
    if(!ticker)return
    if(!validTicker(ticker))throw Error('invalid stock')
    while(retry>now())await call('routeWait',String(retry))
    await feed.refresh(ticker,true)
    let job=feed.result(ticker)
    // Repeat a check spanning the open/close, or retry once after throttling.
    if(job.retry||now()>=job.expires){
      while(job.retry>now())await call('routeWait',String(job.retry))
      await feed.refresh(ticker,true)
      job=feed.result(ticker)
    }
    retry=job.retry||0
    result=JSON.stringify(job,[...fields,'failed','retry'])
  }
}
