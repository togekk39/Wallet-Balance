import {canonicalId,refreshPrices,refreshHistory,backfillHistory} from './quotes.js'
import {stockQuote} from './equities.js'
import {updateStocks,updateIndices} from './stock-stream.js'
import {indexFeed} from './indices.js'

// Freeze the public targets when the update starts. Never serialize a
// portfolio, token account, quantity, URL or an activity's navigation stack.
export function quotePlan(assets,unit,targets,days,indices=[],range=null){
  const plan={days,indices}
  if(!targets)return plan
  const {history,tickers,basket}=targets
  const ids=[...new Set(assets.map(a=>canonicalId(a.coingecko)).filter(Boolean))]
  const charts=history.map(a=>{
    const ticker=a.instrument?.ticker
    return [canonicalId(a.coingecko),tickers.has(ticker)?ticker:null]
  })
  const window=range?{from:range.from,to:range.to}:null
  return {...plan,unit,ids,charts,tickers:[...tickers],basket,window}
}

// Newly held tokens may already have a spot price from the launch batch,
// but their charts and underlying stock symbols were not eligible then.
export function addedQuotes(before,current){
  if(before.unit!==current.unit)return null
  const knownIds=new Set(before.ids),knownStocks=new Set(before.tickers)
  const knownCharts=new Set(before.charts.map(([id])=>id))
  const ids=current.ids.filter(id=>!knownIds.has(id))
  const tickers=current.tickers.filter(code=>!knownStocks.has(code))
  const charts=current.charts.filter(([id])=>!knownCharts.has(id))
  if(!ids.length&&!tickers.length&&!charts.length)return null
  return {...current,ids,tickers,charts,automatic:true}
}

// The native service can destroy the worker at any point. Serialize writes
// and publish progress only after a checkpoint is on disk.
export async function runQuoteUpdate(plan,cache,{get,save,report,stream,indexStream}){
  const {unit,ids=[],tickers=[],charts=[],days,indices,window,basket}=plan
  let hits=0,loaded=0,done=0,total=0
  let saved=Promise.resolve()
  const checkpoint=()=>{
    const counts=[hits,loaded,done,total]
    saved=saved.then(save).then(()=>report(...counts))
    return saved
  }
  async function stocks(){
    if(!tickers.length)return
    // Do not hold back an available stock quote for a slow token provider.
    try{
      const n=await updateStocks(stream,tickers,unit,cache,get,days,true,()=>true,charts.some(([,ticker])=>ticker))
      hits+=n
      await checkpoint()
    }finally{stream?.stop()}
  }
  async function tokens(){
    if(!ids.length)return
    const n=await refreshPrices(ids.map(coingecko=>({coingecko})),unit,cache,get,true)
    hits+=n
  }
  async function benchmarks(){
    if(!indices.length)return
    const feed=indexFeed(cache,url=>get(url,true),()=>true)
    try{
      await updateIndices(indexStream,indices,cache,feed,indices.length===1?days:0,true,()=>true,()=>hits++)
    }finally{indexStream?.stop()}
  }
  await Promise.all([tokens(),stocks(),benchmarks()])
  // Underlying stock bars already include their history. Fetch issuer
  // charts only when the underlying is missing or wasn't requested.
  const pending=charts.filter(([,ticker])=>!ticker||!stockQuote(cache,ticker,unit))
  total=pending.length
  await checkpoint()
  let cursor=0,lastSave=Date.now()
  async function worker(){
    while(cursor<total){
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
