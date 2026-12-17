import {priceTargets,refreshTokens} from './price-router.js'
import {canonicalId,refreshHistory,backfillHistory} from './quotes.js'
import {refreshStocks,stockQuote} from './equities.js'
import {indexFeed} from './indices.js'

// Freeze the public targets at the time of the gesture. Never serialize a
// portfolio, token account, quantity, URL or an activity's navigation stack.
export function quotePlan(assets,unit,targets,days,indices=[],range=null,approved=false){
  const plan={days,indices}
  if(!targets)return plan
  const {history,tickers,basket}=targets
  const prices=priceTargets(assets,approved)
  const charts=history.map(a=>{
    const ticker=a.instrument?.ticker
    return [canonicalId(a.coingecko),tickers.has(ticker)?ticker:null]
  })
  const window=range?{from:range.from,to:range.to}:null
  return {...plan,unit,...prices,charts,tickers:[...tickers],basket,window}
}

// The native service can destroy the worker at any point. Serialize writes
// and publish progress only after a checkpoint is on disk.
export async function runQuoteUpdate(plan,cache,{get:request,save,report,valid=()=>true}){
  const {unit,ids=[],tickers=[],charts=[],days,indices,window,basket}=plan
  const get=(...args)=>valid()?request(...args):Promise.reject(Error('cancel'))
  let hits=0,loaded=0,done=0,total=0
  let saved=Promise.resolve()
  const checkpoint=()=>{
    const counts=[hits,loaded,done,total]
    saved=saved.then(()=>valid()&&save()).then(()=>valid()&&report(...counts))
    return saved
  }
  async function stocks(){
    if(!tickers.length)return
    // Do not hold back an available stock quote for a slow token provider.
    const n=await refreshStocks(tickers,unit,cache,get,days,true,valid)
    hits+=n
    await checkpoint()
  }
  async function tokens(){
    if(!ids.length&&!plan.assets?.length)return
    let published=0
    const n=await refreshTokens(plan,unit,cache,get,true,{valid,progress:async count=>{
      hits+=count-published
      published=count
      await checkpoint()
    }})
    if(valid())hits+=n-published
  }
  async function benchmarks(){
    if(!indices.length)return
    const feed=indexFeed(cache,url=>get(url,true),valid)
    await feed.refresh(indices,indices.length===1?days:0,true,valid,()=>hits++)
  }
  if(!valid())return
  await Promise.all([tokens(),stocks(),benchmarks()])
  if(!valid())return
  // Underlying stock bars already include their history. Fetch issuer
  // charts only when the underlying is missing or wasn't requested.
  const pending=charts.filter(([,ticker])=>!ticker||!stockQuote(cache,ticker,unit))
  total=pending.length
  await checkpoint()
  let cursor=0,lastSave=Date.now()
  async function worker(){
    while(cursor<total&&valid()){
      const [coingecko]=pending[cursor++]
      const found=window?await backfillHistory({coingecko},unit,cache,get,window,true):
        await refreshHistory({coingecko},unit,cache,get,days,false,basket)
      if(found)loaded++
      done++
      if(done===total||Date.now()-lastSave>=3000){
        lastSave=Date.now()
        await checkpoint()
      }else report(hits,loaded,done,total)
    }
  }
  await Promise.all([worker(),worker()])
}
