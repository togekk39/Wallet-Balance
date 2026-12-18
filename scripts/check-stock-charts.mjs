// Opt-in network check. Only the fixed public tickers and pairs below
// leave the process. Use a fresh history for each chart resolution.
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {refreshStocks,stockQuote,stockIssues} from '../app/src/main/assets/equities.js'
import {chartWindow,plot} from '../app/src/main/assets/chart.js'

const tickers=['NVDA','AAPL','INTC','ASML','TSLA']
const pairs={EUR:'USDEUR=X',TIA:'TIA-USD',SOL:'SOL-USD',ATOM:'ATOM-USD',OSMO:'OSMO-USD'}
let requests=0,charts=0,closed=0
async function get(url){
  requests++
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(20000),
    headers:{Accept:'application/json','User-Agent':'Luma/1.8.0 (Android; public quotes)'}})
  if(!res.ok){
    const retry=res.headers.get('retry-after')
    const delay=Number(retry)*1000||Date.parse(retry)-Date.now()
    throw Object.assign(Error('HTTP '+res.status),{status:res.status,retryAfterMs:delay})
  }
  return res.json()
}

console.log(new Date().toISOString(),'points per chart',...tickers)
for(const days of [1,7,30,90,365]){
  const cache={}
  for(const [unit,pair] of Object.entries(pairs)){
    await wait(600)
    await refreshStocks(tickers,unit,cache,get,days)
    const now=Date.now()
    const counts=tickers.map(ticker=>{
      const label=[days,unit,ticker].join(' ')
      assert.deepEqual(stockIssues(cache,ticker,unit,now),[],label)
      const q=stockQuote(cache,ticker,unit,now)
      assert(q,label)
      const usd=cache.stocks[ticker],fx=cache.stocks[pair]
      assert.equal(q.price,unit==='EUR'?usd.price*fx.price:usd.price/fx.price,label)
      assert(q.series.every(([t,v],i)=>Number.isFinite(v)&&v>0&&(!i||t>q.series[i-1][0])),label)
      const view=chartWindow(q.series,days,now,730,true)
      if(days===1&&usd.time<view.from&&!usd.series.some(([t])=>t>=view.from)){
        closed++
        return 'no-trades'
      }
      assert(!view.partial&&view.points.length>1&&view.low>0&&view.high>=view.low,label)
      const svg=plot(view)
      assert.match(svg,/<path d="M[^"]+"[^>]*fill="none"/,label)
      assert.doesNotMatch(svg,/NaN|Infinity|undefined/,label)
      charts++
      return view.points.length
    })
    console.log(days,unit,...counts)
  }
}
console.log({requests,charts,closed})
