// Stock valuation is a view. Never change the underlying token accounts,
// transactions, cost estimates or token price cache when changing lenses.
import {canonicalId, stockAlias} from './quotes.js'

const minute=60_000, day=86_400_000
const positive=n=>Number.isFinite(n)&&n>0
const tickerPattern=/^[A-Z]{1,6}(?:-[A-Z])?$/
export const spreadLimit=3
const equalWeight=values=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null

export function instrument(rule){
  const id=canonicalId(rule.coingecko)
  const symbol=String(rule.symbol||'').trim()
  const alias=stockAlias(id)
  let ticker,issuer
  if(alias){
    const on=alias.endsWith('on')
    ticker=alias.slice(0,on?-2:-1)
    issuer=on?'Ondo':'xStocks'
  }else if(id.includes('ondo-tokenized')||id&&/^[A-Z][A-Z.-]*on$/.test(symbol)){
    ticker=symbol.replace(/on$/,'')
    issuer='Ondo'
  }else if(id.includes('xstock')||id&&/^[A-Z][A-Z.-]*x$/.test(symbol)){
    ticker=symbol.replace(/x$/,'')
    issuer='xStocks'
  }else if(id.includes('dinari')||id.includes('dshares')){
    ticker=symbol.replace(/d$/,'')
    issuer='Dinari'
  }else if(id.includes('backed-')&&/^b[A-Z]/.test(symbol)){
    ticker=symbol.slice(1)
    issuer='Backed'
  }else if(id.includes('tokenized-stock')||id.includes('tokenized-etf')){
    ticker=symbol
  }
  const key=String(rule.stock_ticker??ticker??'').trim().toUpperCase().replace('.','-')
  const ratio=rule.shares_per_token??1
  if(!tickerPattern.test(key)||!positive(ratio))return null
  return {ticker:key,issuer:String(rule.issuer||issuer||id||symbol).trim(),ratio}
}

// Each issuer has one vote even when the same instrument is held on two
// chains. Use the most recent valid quote available for that issuer.
function issuerQuotes(members,now){
  const rows=new Map()
  for(const a of members){
    const {issuer,ratio}=a.instrument
    const key=issuer.toLowerCase()
    if(!rows.has(key))rows.set(key,{issuer,price:null,time:null,change:null,series:[]})
    const row=rows.get(key)
    if(positive(a.price)&&(!a.time||a.time<=now&&now-a.time<=36*60*minute)&&
        (!positive(row.price)||(a.time||0)>(row.time||0))){
      row.price=a.price/ratio
      row.time=a.time
      row.change=a.change
    }
    for(const [t,p] of a.series)if(t<=now&&positive(p))row.series.push([t,p/ratio])
  }
  for(const row of rows.values())row.series=[...new Map(row.series)].sort((a,b)=>a[0]-b[0])
  return [...rows.values()]
}
function averageSeries(rows){
  const times=[...new Set(rows.flatMap(r=>r.series.map(([time])=>time)))].sort((a,b)=>a-b)
  const index=rows.map(()=>-1)
  return times.map(t=>{
    const prices=[]
    rows.forEach((r,i)=>{
      while(r.series[index[i]+1]?.[0]<=t)index[i]++
      const point=r.series[index[i]]
      if(point&&t-point[0]<=36*60*minute)prices.push(point[1])
    })
    return [t,equalWeight(prices)]
  })
}
export function compareIssuers(members,stock,requested,now){
  const issuers=issuerQuotes(members,now)
  const available=issuers.filter(row=>positive(row.price))
  const prices=available.map(r=>r.price)
  const average=equalWeight(prices)
  const spread=prices.length>1?(Math.max(...prices)-Math.min(...prices))*100/average:null
  const chosen=requested&&positive(stock?.price)?stock:null
  const divergence=chosen&&prices.length?Math.max(...prices.map(p=>Math.abs(p/chosen.price-1)*100)):null
  const warning=spread>=spreadLimit-1e-9||divergence>=spreadLimit-1e-9
  const baseline=available.every(r=>Number.isFinite(r.change)&&r.change>-100)?
    equalWeight(available.map(r=>r.price/(1+r.change/100))):null
  const price=chosen?.price??average
  const change=chosen?chosen.change:positive(baseline)?(average/baseline-1)*100:null
  const time=chosen?.time??(prices.length&&available.every(r=>r.time)?Math.min(...available.map(r=>r.time)):null)
  const source=chosen?'stock':average==null?'none':requested?'fallback':'average'
  const series=chosen?chosen.series:averageSeries(issuers)
  return {issuers,average,spread,divergence,warning,price,change,time,source,series,
    available:available.length,sourceTime:chosen?.sourceTime,fxTime:chosen?.fxTime}
}

// Only the market ticker or USD currency pair is placed in a request.
// History and spot in the response are read independently. A previous close
// or a delayed bar must never be presented as a live trade.
export const provider='https://query1.finance.yahoo.com/v8/finance/chart/'
// Yahoo's 1d is today's session and 5d can omit last week's opening day.
// Use it only for the compact board. Detail charts need the preceding close
// as well as bars on both sides of the requested rolling boundary.
export const chartPeriod=days=>days===0?['1d','1m']:days<=1?['5d','1m']:
  days<=7?['1mo','5m']:days<=30?['3mo','1h']:days<=90?['6mo','1h']:['2y','1d']
const fxSymbol=currency=>currency==='USD'?null:'USD'+currency+'=X'
export function barSeries(row,time,price,now){
  const series=[]
  const meta=row.meta
  const close=row.indicators?.quote?.[0]?.close
  const stamps=row.timestamp
  if(Array.isArray(close)&&Array.isArray(stamps)){
    // Don't timestamp Friday's close at Monday's opening. On intraday
    // bars cap the final candle at the regular close when available.
    const size=({'1m':minute,'5m':5*minute,'30m':30*minute,'1h':60*minute,'60m':60*minute})[meta.dataGranularity]
    const regular=meta.currentTradingPeriod?.regular
    const session=(regular?.end-regular?.start)*1000
    const length=Math.min(close.length,stamps.length)
    for(let i=Math.max(0,length-3000);i<length;i++){
      const open=stamps[i]*1000
      const duration=size||(meta.dataGranularity==='1d'&&session>0&&session<=day?session:Infinity)
      const t=Math.min((stamps[i+1]??meta.regularMarketTime)*1000,time,open+duration)
      if(positive(t)&&t>=stamps[i]*1000&&t>now-732*day&&positive(close[i]))series.push([t,close[i]])
    }
  }
  series.push([time,price])
  return [...new Map(series)].sort((a,b)=>a[0]-b[0])
}
export function mergeBars(old,quote,now){
  // Switching ranges changes bar resolution. Preserve older closes and fine
  // intraday samples for panning, but only a fresh quote can enable them.
  // Use identical rules for currency pairs to avoid gaps on conversion.
  if(old?.series){
    const buckets=new Map()
    for(const point of [...old.series,...quote.series]){
      const age=now-point[0]
      if(age>732*day||point[0]>quote.time)continue
      const step=age<day?minute:age<7*day?5*minute:age<30*day?30*minute:age<90*day?60*minute:day
      const key=step+':'+Math.floor(point[0]/step)+':'+(age>=365*day?1:0)
      if(!buckets.has(key)||point[0]>=buckets.get(key)[0])buckets.set(key,point)
    }
    quote.series=[...buckets.values()].sort((a,b)=>a[0]-b[0])
  }
}
function parseChart(data,code,now,range,fx){
  const row=data?.chart?.result?.[0], meta=row?.meta
  if(data?.chart?.error||meta?.symbol!==code||meta.currency!==(fx?code.slice(3,6):'USD')||
    !(fx?meta.instrumentType==='CURRENCY':['EQUITY','ETF'].includes(meta.instrumentType)))return null
  const time=meta.regularMarketTime*1000, price=meta.regularMarketPrice
  if(!positive(time)||time>now+minute||!positive(price)||!Number.isFinite(meta.regularMarketTime)||
    (meta.exchangeDataDelayedBy??0)>0||now-time>(fx?60:5)*minute)return null
  const series=barSeries(row,time,price,now)
  const start=meta.currentTradingPeriod?.regular?.start*1000
  const prior=start<=time?series.filter(([t])=>t<start).pop()?.[1]:null
  const previous=meta.previousClose??meta.regularMarketPreviousClose??(range==='1d'?meta.chartPreviousClose:prior)
  return {price,time,checked:now,range,previous:positive(previous)?previous:null,
    series}
}
export async function refreshStocks(tickers,currency,cache,get,days=1,force=false,valid=()=>true,historyOnly=false){
  if(!/^[A-Z]{3}$/.test(currency))return 0
  const [range,interval]=chartPeriod(days)
  const codes=[...new Set(tickers.filter(s=>typeof s==='string'&&tickerPattern.test(s)))]
  if(!codes.length)return 0
  if(!cache.stocks)cache.stocks={}
  const entries=cache.stocks
  const fx=fxSymbol(currency)
  async function fetchOne(code){
    const now=Date.now(), old=entries[code]
    if(!force&&old?.range===range&&now-old.checked<minute&&now>=old.checked&&now-old.time<5*minute)return true
    if(!valid()||cache.stockRetry>now)return false
    let quote
    try{
      const data=await get(provider+code+'?interval='+interval+'&range='+range)
      quote=parseChart(data,code,Date.now(),range,fx===code)
    }catch(e){
      if([401,403,429].includes(e.status)){
        cache.stockRetry=Date.now()+Math.max(minute,e.retryAfterMs||0)
        cache.stockStatus=e.status
      }
    }
    if(!valid())return false
    if(!quote){
      if(!historyOnly&&entries[code]===old)delete entries[code]
      return false
    }
    const latest=entries[code]
    if(latest?.time>quote.time){
      const newer={...latest}
      mergeBars(quote,newer,now)
      quote=newer
    }else mergeBars(latest,quote,now)
    entries[code]=quote
    return true
  }
  if(fx&&!await fetchOne(fx))return 0
  let next=0,hits=0
  async function worker(){
    while(next<codes.length&&valid()){
      if(await fetchOne(codes[next++]))hits++
    }
  }
  await Promise.all([worker(),worker()])
  const keys=Object.keys(entries).sort((a,b)=>entries[b].checked-entries[a].checked)
  for(const key of keys.slice(160))delete entries[key]
  return hits
}
export function stockQuote(cache,ticker,currency,now=Date.now()){
  const stock=cache.stocks?.[ticker]
  const fx=currency==='USD'?null:cache.stocks?.[fxSymbol(currency)]
  const fresh=(item,age)=>positive(item?.price)&&item.time<=now+minute&&now-item.time<=age*minute
  if(!fresh(stock,5)||currency!=='USD'&&!fresh(fx,60))return null
  const price=stock.price*(fx?.price??1)
  const change=positive(stock.previous)?(stock.price/stock.previous-1)*100:null
  const series=[]
  let j=-1
  for(const [time,value] of stock.series){
    if(!fx){series.push([time,value]);continue}
    while(fx.series[j+1]?.[0]<=time)j++
    if(j>=0&&time-fx.series[j][0]<=36*60*minute)series.push([time,value*fx.series[j][1]])
  }
  const time=Math.max(stock.time,fx?.time||0)
  if(series[series.length-1]?.[0]===time)series.pop()
  series.push([time,price])
  return {price,time,series,change,sourceTime:stock.time,fxTime:fx?.time}
}
