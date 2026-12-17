import {applyTick,streamSymbols,refreshStocks} from './equities.js'
import {applyIndexTick,indexSymbols} from './indices.js'

// Separate permissions and lifetimes for the two feeds. Android multiplexes
// both feeds from both WebViews over one connection.
export const stockStream=(host,changed,timeout)=>subscription(host,'streamStocks','onStockEvent',streamSymbols,applyTick,changed,timeout)
export const indexStream=(host,changed,timeout)=>subscription(host,'streamIndices','onIndexEvent',indexSymbols,applyIndexTick,changed,timeout)

function subscription(host,method,callback,select,apply,changed=()=>{},timeout=2500){
  if(!host.Luma?.[method])return null
  // Activity recreation can leave a posted callback from an older document.
  let generation=Math.floor(Math.random()*0x40000000),key='',status='',error=0,timer
  const symbols=new Set(),latest=new Map(),waiting=new Set(),received=new Map()
  function wake(){
    for(const finish of waiting)finish()
    waiting.clear()
  }
  function reset(){
    generation++
    clearTimeout(timer)
    received.clear()
    latest.clear()
    symbols.clear()
    key=status=''
    error=0
    wake()
  }
  function stop(){
    if(!key)return
    reset()
    host.Luma[method](generation,'')
  }
  const live=code=>{
    const age=Date.now()-received.get(code)
    return age>=0&&age<60000
  }
  const complete=()=>symbols.size>0&&[...symbols].every(live)
  function waitForPush(){
    clearTimeout(timer)
    timer=setTimeout(()=>{
      if(status==='open'||status==='connecting'){
        status='silent'
        changed()
      }
      wake()
    },timeout)
  }
  host[callback]=(token,event,code,batch)=>{
    if(token!==generation||!key)return
    if(event==='stopped'){reset();changed();return}
    // Keep the last observations across reconnects for checkpoint merging.
    // Only a trade on the new connection can count as a fresh observation.
    if(event==='open'||event==='retry'||event==='format')received.clear()
    if(event==='open')waitForPush()
    status=event
    error=code
    const now=Date.now()
    for(const tick of batch){
      if(!symbols.has(tick.code)||!(tick.price>0)||!Number.isFinite(tick.price)||
         !Number.isSafeInteger(tick.time)||tick.time>now+60000||tick.time<now-5*86400000||
         latest.get(tick.code)?.time>tick.time)continue
      latest.set(tick.code,tick)
      if(event==='ticks')received.set(tick.code,now)
    }
    if(complete()||event==='retry'||event==='format'){
      clearTimeout(timer)
      wake()
    }
    changed()
  }
  function watch(tickers,unit){
    const list=select(tickers,unit)
    const request=JSON.stringify(list)
    if(!list.length){stop();return}
    if(request===key)return
    reset()
    key=request
    status='connecting'
    for(const code of list)symbols.add(code)
    if(!host.Luma[method](generation,request))status='denied'
    else waitForPush()
  }
  async function first(){
    if(!key||status==='denied')return false
    if(complete()||['format','retry','silent'].includes(status))return true
    const token=generation
    await new Promise(resolve=>{
      const done=()=>{clearTimeout(limit);waiting.delete(done);resolve()}
      const limit=setTimeout(done,timeout)
      waiting.add(done)
    })
    return token===generation
  }
  function merge(cache){
    let wrote=false
    for(const tick of latest.values())if(apply(cache,tick))wrote=true
    return wrote
  }
  return {watch,stop,first,live,merge,
    get coverage(){return received.size+'/'+symbols.size},
    get status(){return status},get error(){return error}}
}

// Wait briefly for the first push. Only missing symbols and requested
// chart history need the HTTPS chart endpoint. No HTTP polling loop.
export async function updateStocks(stream,tickers,unit,cache,get,days,force,valid,history){
  if(stream){
    stream.watch(tickers,unit)
    if(!await stream.first()||!valid())return 0
    stream.merge(cache)
  }
  const pushed=stream?{live:stream.live,history}:null
  const n=await refreshStocks(tickers,unit,cache,get,days,force,valid,false,pushed)
  if(stream&&valid())stream.merge(cache)
  return n
}

export async function updateIndices(stream,ids,cache,feed,days,force,valid,onQuote=()=>{}){
  if(!stream)return feed.refresh(ids,days,force,valid,onQuote)
  stream.watch(ids)
  if(!await stream.first()||!valid())return false
  let changed=stream.merge(cache)
  const seen=new Set()
  function report(id){
    if(!seen.has(id))onQuote(id)
    seen.add(id)
  }
  const missing=ids.filter(id=>{
    if(!stream.live('^'+id))return true
    report(id)
    return days>0
  })
  const fetched=await feed.refresh(missing,days,force,valid,report)
  if(valid())changed=stream.merge(cache)||changed
  return fetched||changed
}
