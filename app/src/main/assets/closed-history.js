// Only public identifiers and rounded time windows leave this module. The
// journal, balances and exact trade times stay in the portfolio model.
import {bound} from './chart.js'
import {validMint} from './price-assets.js'
import {canonicalId,closedKey,crossSeries,geckoSeries,rateSeries,tokenUnit} from './quotes.js'

const minute=60000, hour=60*minute, day=24*hour, carry=36*hour
const gt='https://api.geckoterminal.com/api/v2/networks/solana'
const positive=n=>Number.isFinite(n)&&n>0
const attempts=new WeakMap()

// Half-open intervals. A price at the exit belongs to the next position.
// Keep a small leading sampling delay from causing repeated lookups.
function gaps(series,start,end){
  const result=[]
  const i=bound(series,start)
  // A usable carry-in can bridge the first few samples. It cannot tell
  // us whether a later round trip had any prices of its own.
  if(i===series.length||series[i][0]>=end)return [[start,end]]
  let until=Math.max(start,(series[i-1]?.[0]??0)+carry)
  const slack=Math.min(hour,(end-start)/4)
  for(let j=i;j<series.length&&series[j][0]<end;j++){
    const t=series[j][0]
    if(t>until+slack)result.push([until,t])
    until=t+carry
  }
  if(until+slack<end)result.push([until,end])
  return result
}

export function closedWindows(assets,now=Date.now()){
  const result=[]
  for(const asset of assets){
    if(!validMint(asset.mint)||asset.pegged&&!canonicalId(asset.coingecko))continue
    for(const [from,to] of asset.intervals){
      // A sale without a recorded entry proves an opening balance but not
      // its acquisition date. Limit that search to the public chart year.
      const end=Math.min(to,now),start=Math.max(from||end-365*day,now-732*day)
      if(start>=end)continue
      for(const [left,right] of gaps(asset.series,start,end))result.push({asset,from:left,to:right})
    }
  }
  return result.sort((a,b)=>b.to-a.to)
}

function windowFor(from,to,now){
  const start=Math.max(Math.ceil((now-365*day+minute)/hour),Math.floor(from/hour))*hour
  const end=Math.min(Math.floor(now/minute)*minute,Math.ceil(to/hour)*hour)
  return start<end?{from:start,to:end}:null
}

function observations(rows,from,to){
  const points=new Map()
  for(const row of rows||[]){
    if(!Array.isArray(row))continue
    const [time,price]=row
    if(Number.isSafeInteger(time)&&time>=from&&time<to&&positive(price))points.set(time,price)
  }
  return [...points].sort((a,b)=>a[0]-b[0])
}

function pools(data,mint){
  if(!Array.isArray(data?.data))return []
  const result=[]
  for(const pool of data.data.slice(0,20)){
    const address=pool?.attributes?.address
    if(!validMint(address)||pool.id!=='solana_'+address)continue
    const base=pool.relationships?.base_token?.data?.id==='solana_'+mint
    const quote=pool.relationships?.quote_token?.data?.id==='solana_'+mint
    if(base===quote)continue
    result.push({address,side:base?'base':'quote',reserve:Number(pool.attributes.reserve_in_usd)||0})
  }
  return result.sort((a,b)=>b.reserve-a.reserve).slice(0,3)
}

async function terminal(mint,from,to,cache,get,valid){
  if(cache.terminalRetry>Date.now()||!valid())return []
  async function read(path){
    try{return await get(gt+path)}
    catch(e){
      if(valid()&&[401,403,429].includes(e.status)){
        cache.terminalStatus=e.status
        cache.terminalRetry=Date.now()+Math.max(1000,e.retryAfterMs||(e.status===429?minute:hour))
      }
      return null
    }
  }
  const markets=pools(await read('/tokens/'+mint+'/pools?page=1'),mint)
  const length=to-from
  const [frame,step]=length<2*hour?['minute',minute]:length<=998*hour?['hour',hour]:['day',day]
  const before=Math.ceil(to/minute)*60
  const limit=Math.min(1000,Math.ceil(length/step)+1)
  for(const {address,side} of markets){
    if(!valid()||cache.terminalRetry>Date.now())break
    const path='/pools/'+address+'/ohlcv/'+frame+'?aggregate=1&before_timestamp='+before+
      '&limit='+limit+'&currency=usd&token='+side
    const data=await read(path)
    const rows=data?.data?.attributes?.ohlcv_list
    if(!Array.isArray(rows))continue
    const prices=[]
    for(const candle of rows){
      if(!Array.isArray(candle)||candle.length<6)continue
      const [seconds,open,high,low,close,volume]=candle
      if(!Number.isSafeInteger(seconds)||![open,high,low,close,volume].every(positive)||
          high<Math.max(open,close)||low>Math.min(open,close))continue
      // Candle time is its opening boundary. Never use the closing price
      // early, especially in the candle that contains a sale.
      const time=seconds*1000
      prices.push([time,open],[time+step,close])
    }
    const usable=observations(prices,from,to)
    if(usable.length)return usable
  }
  return []
}

async function pricesFor({asset,from,to},unit,cache,get,valid,now){
  const id=canonicalId(asset.coingecko)||'solana/contract/'+asset.mint
  const window=windowFor(from,to,now)
  const base=tokenUnit[unit]&&unit!=='SOL'?'USD':unit
  const rows=window?await geckoSeries(id,base,window,cache,get):[]
  if(!valid()||cache.geckoRetry>Date.now())return []
  let primary=observations(rows,from,to)
  let rates
  async function convert(usd){
    if(!usd.length||unit==='USD')return usd
    if(!window||!valid())return []
    rates??=await rateSeries(unit,window,cache,get,valid)
    return crossSeries(usd,rates,window.to-window.from>90*day?12*hour:hour)
  }
  if(base!==unit)primary=await convert(primary)
  // A peg follows its underlying ID even at ratio 1. A pool for the
  // wrapper cannot substitute for an unavailable underlying quote.
  if(asset.pegged||!valid())return primary
  const extra=[]
  for(const [left,right] of gaps(primary,from,to)){
    if(!valid()||cache.terminalRetry>Date.now())break
    const usd=await terminal(asset.mint,left,right,cache,get,valid)
    if(valid())extra.push(...await convert(usd))
  }
  return observations([...extra,...primary],from,to)
}

function store(cache,key,points,now){
  const charts=cache.closedPrices??={}
  const series=observations([...points,...(charts[key]?.series||[])],now-732*day,now+1)
  charts[key]={series,checked:now}
  // Keep a separate budget so cold history cannot evict today's quotes.
  let count=0
  for(const k of Object.keys(charts).sort((a,b)=>charts[b].checked-charts[a].checked)){
    count+=charts[k].series.length
    if(count>100000&&k!==key)delete charts[k]
  }
}

// Serialize requests per foreground overview. A new portfolio/permission
// invalidates the caller's generation before a late response can be merged.
export async function fillClosedHistory(windows,unit,cache,get,valid=()=>true,progress=()=>{}){
  if(!/^[A-Z]{3,5}$/.test(unit))return false
  if(!attempts.has(cache))attempts.set(cache,new Map())
  const tried=attempts.get(cache)
  let changed=false
  for(const job of windows){
    if(!valid()||cache.geckoRetry>Date.now())break
    const {asset,from,to}=job
    const key=closedKey(asset,unit)
    // Two trades can close in the same hour. Round only the public
    // request, not this in-memory key for the portion kept locally.
    const attempt=key+':'+(from<=Date.now()-732*day?0:from)+':'+to
    if(tried.get(attempt)>Date.now())continue
    const prices=await pricesFor(job,unit,cache,get,valid,Date.now())
    if(!valid())break
    if(prices.length){
      store(cache,key,prices,Date.now())
      changed=true
      progress()
    }
    if(!(cache.geckoRetry>Date.now())){
      // Terminal limits must not starve the other CoinGecko lookups.
      tried.set(attempt,cache.terminalRetry>Date.now()?cache.terminalRetry:Date.now()+hour)
      if(tried.size>1024)tried.delete(tried.keys().next().value)
    }
  }
  return changed
}
