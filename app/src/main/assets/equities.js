// Stock valuation is a view. Never change the underlying token accounts,
// transactions, cost estimates or token price cache when changing lenses.
import {canonicalId, stockAlias, quoteTokens, tokenUnit, referenceRate, rateSeries} from './quotes.js'

const minute=60_000, day=86_400_000
const positive=n=>Number.isFinite(n)&&n>0
export const tickerPattern=/^[A-Z]{1,6}(?:-[A-Z])?$/
export const spreadLimit=3
// Resolve only exchange identifiers supplied by the quote provider. A symbol or
// the venue selected in a form is not evidence of where the price was observed.
const venues=new Map([
  ['NMS','XNAS'],['NGM','XNAS'],['NCM','XNAS'],['NASDAQ-GS','XNAS'],['NASDAQ-GM','XNAS'],['NASDAQ-CM','XNAS'],
  ['NYQ','XNYS'],['NYSE','XNYS'],['PCX','ARCX'],['ASE','XASE']
])
export const equityVenue=code=>venues.get(code)

// Store the trading preference as integer basis points. The portfolio's
// issuer comparison keeps its own fixed threshold.
const validGap=bps=>Number.isInteger(bps)&&bps>=1&&bps<=10000
export const tradeGapPercent=bps=>validGap(bps)?bps/100:spreadLimit
export function parseTradeGap(text){
  const value=text.trim().replace(',','.')
  if(!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value))return null
  const bps=Math.round(Number(value)*100)
  return validGap(bps)?bps:null
}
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
    available:available.length,sourceTime:chosen?.sourceTime,fxTime:chosen?.fxTime,
    stockStatus:chosen?.stockStatus,fxDelayed:chosen?.fxDelayed}
}

// Only the market ticker or USD currency pair is placed in a request.
// Only the timestamped regular-market trade can price a stock. Never turn
// a previous close or history bar into a new trade by using the fetch time.
export const provider='https://query1.finance.yahoo.com/v8/finance/chart/'
const alternate='https://query2.finance.yahoo.com/v8/finance/chart/'
// Only switch hosts for a refused public chart. Keep the exact path, consent
// and any provider-imposed wait. A second failure reaches the normal cooldown.
export function chartReader(get,active,clock=Date.now){
  let primaryRetry=0
  return async (code,interval,range)=>{
    const path=code+'?interval='+interval+'&range='+range
    if(primaryRetry>clock())return get(alternate+path)
    try{return await get(provider+path)}
    catch(error){
      if(error?.status!==403||error.retryAfterMs>0||!active())throw error
      primaryRetry=clock()+minute
      return get(alternate+path)
    }
  }
}
// Yahoo's 1d is today's session and 5d can omit last week's opening day.
// Use it only for the compact board. Detail charts need the preceding close
// as well as bars on both sides of the requested rolling boundary.
export const chartPeriod=days=>days===0?['1d','1m']:days<=1?['5d','1m']:
  days<=7?['1mo','5m']:days<=30?['3mo','1h']:days<=90?['6mo','1h']:['2y','1d']
const supported=unit=>typeof unit==='string'&&(/^[A-Z]{3}$/.test(unit)||Object.prototype.hasOwnProperty.call(tokenUnit,unit))
const fxSymbol=currency=>quoteTokens[currency]?currency+'-USD':
  currency==='USD'||tokenUnit[currency]?null:'USD'+currency+'=X'
const cryptoPair=code=>code.endsWith('-USD')&&!!quoteTokens[code.slice(0,-4)]
// Keep calculated rates separate from Yahoo symbols and streamed quotes.
const rateKey=currency=>'USD/'+currency
function stockRate(cache,currency,now){
  const direct=cache.stocks?.[fxSymbol(currency)]
  if(!invalidQuote(direct,now))return direct
  const fallback=cache.stocks?.[rateKey(currency)]
  // A parallel asset refresh can finish after the stock request or
  // bring in a newer denominator while the USD stock stream is live.
  const ref=cache.reference?.[currency]
  if(positive(ref?.rate)&&ref.observedAt>(fallback?.time||0)&&
      ref.observedAt<=now+minute&&now-ref.observedAt<=15*minute){
    return {price:ref.rate,time:ref.observedAt,series:fallback?.series||[],range:fallback?.range}
  }
  if(!invalidQuote(fallback,now)&&now-fallback.time<=15*minute)return fallback
}

export function streamSymbols(tickers,unit){
  if(!supported(unit))return []
  const codes=[...new Set(tickers)].filter(s=>typeof s==='string'&&tickerPattern.test(s)).sort()
  if(codes.length&&fxSymbol(unit))codes.push(fxSymbol(unit))
  return codes
}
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
// Cover weekends and exchange holidays without indefinitely reusing old data.
export const quoteAgeDays=5
function invalidQuote(q,now){
  if(!positive(q?.price))return {reason:'price'}
  if(!positive(q.time))return {reason:'time'}
  if(q.time>now+minute)return {reason:'future',time:q.time}
  if(now-q.time>quoteAgeDays*day)return {reason:'expired',time:q.time}
  return null
}
// Regular US trading hours fall on one UTC date. A stream-only quote
// may not have session boundaries until its chart arrives.
export function previousClose(old,time,previous){
  if(positive(previous))return previous
  const same=old?.start>0?old.start<=time&&time<=old.end:
    old?.streamed&&Math.floor(old.time/day)===Math.floor(time/day)
  return same?old.previous:null
}
// A stream frame is one trade. Keep historical bars, but never carry a
// closed session or its previous-close reference into a new trading day.
export function applyTick(cache,tick,now=Date.now()){
  const {code,time,price,previous}=tick
  if(typeof code!=='string'||!tickerPattern.test(code)&&!/^USD[A-Z]{3}=X$/.test(code)&&!cryptoPair(code))return false
  if(invalidQuote(tick,now)||!Number.isSafeInteger(time))return false
  const entries=cache.stocks??={}
  const old=entries[code]
  if(old?.time>time&&!invalidQuote(old,now))return false
  const exchange=equityVenue(tick.exchangeName)
  if(old?.streamed&&old.time===time&&old.price===price&&old.exchange===exchange&&!cache.stockErrors?.[code])return false
  const same=old?.start>0&&old.start<=time&&time<=old.end
  const next={price,time,checked:now,streamed:true,series:[[time,price]],...(exchange?{exchange}:{}),
    previous:previousClose(old,time,previous),
    range:old?.range,barsAt:old?.barsAt,start:same?old.start:0,end:same?old.end:0,
    delayed:!!(same&&old.delayed),closed:!!(same&&old.closed&&old.time===time)}
  mergeBars(old,next,now)
  entries[code]=next
  if(cache.stockErrors)delete cache.stockErrors[code]
  return true
}
function parseChart(data,code,now,range,fx){
  const row=data?.chart?.result?.[0], meta=row?.meta
  const error=data?.chart?.error||data?.finance?.error
  if(error){
    const known=['Not Found','Bad Request','Unauthorized','Forbidden','Too Many Requests','Unprocessable Entity']
    return {reason:error.code==='Not Found'?'missing':'provider',providerCode:known.includes(error.code)?error.code:null}
  }
  if(!meta)return {reason:Array.isArray(data?.chart?.result)&&!row?'missing':'format'}
  // Fiat pairs can have a short symbol. The four crypto pairs must match
  // the full code and quote one coin in USD, in the opposite direction.
  const crypto=fx&&cryptoPair(code),fiat=fx&&!crypto
  if(meta.symbol!==code&&!(fiat&&meta.symbol===code.slice(3)))return {reason:'symbol'}
  if(meta.currency!==(fiat?code.slice(3,6):'USD'))return {reason:'currency'}
  const types=crypto?['CRYPTOCURRENCY']:fiat?['CURRENCY']:['EQUITY','ETF']
  if(!types.includes(meta.instrumentType))return {reason:'type'}
  const time=positive(meta.regularMarketTime)?meta.regularMarketTime*1000:0, price=meta.regularMarketPrice
  const issue=invalidQuote({price,time},now)
  if(issue)return issue
  const series=barSeries(row,time,price,now)
  const regular=meta.currentTradingPeriod?.regular
  const start=positive(regular?.start)?regular.start*1000:0
  const end=positive(regular?.end)?regular.end*1000:0
  const prior=start&&start<=time?series.filter(([t])=>t<start).pop()?.[1]:null
  const previous=meta.previousClose??meta.regularMarketPreviousClose??(range==='1d'?meta.chartPreviousClose:prior)
  const exchange=!fx&&equityVenue(meta.exchangeName)
  return {price,time,checked:now,barsAt:now,range,previous:positive(previous)?previous:null,series,start,end,...(exchange?{exchange}:{}),
    delayed:meta.exchangeDataDelayedBy>0,closed:['CLOSED','PRE','PREPRE','POST','POSTPOST'].includes(meta.marketState)}
}

// Keep response bodies, URLs and exception text out of both the cache and UI.
export function stockIssues(cache,ticker,currency,now=Date.now()){
  if(!supported(currency))return [{code:currency,reason:'unsupported'}]
  const issues=[]
  const rate=currency!=='USD'&&stockRate(cache,currency,now)
  const missingFx=currency!=='USD'&&!rate
  if(missingFx&&tokenUnit[currency]&&!fxSymbol(currency))issues.push({code:currency,reason:'unsupported',source:'CoinGecko'})
  const usingFallback=rate&&rate!==cache.stocks?.[fxSymbol(currency)]
  for(const code of [ticker,usingFallback?null:fxSymbol(currency)]){
    if(!code)continue
    const q=cache.stocks?.[code]
    const invalid=q&&invalidQuote(q,now)
    const retry=cache.stockRetry>now?cache.stockRetry:null
    const issue=cache.stockErrors?.[code]||
      (retry&&(!q||invalid)?{reason:'http',status:cache.stockStatus}:invalid)
    if(issue)issues.push({...issue,code,retry,cached:!!q&&!invalid})
  }
  return issues
}
export async function refreshStocks(tickers,currency,cache,get,days=1,force=false,valid=()=>true,historyOnly=false,stream=null){
  if(!supported(currency))return 0
  const [range,interval]=chartPeriod(days)
  const codes=[...new Set(tickers.filter(s=>typeof s==='string'&&tickerPattern.test(s)))]
  if(!codes.length)return 0
  const entries=cache.stocks??={}
  const errors=cache.stockErrors??={}
  const fx=fxSymbol(currency)
  const readChart=chartReader(get,()=>valid()&&!(cache.stockRetry>Date.now()))
  async function fetchOne(code){
    const now=Date.now(), old=entries[code]
    const pushed=!!stream?.live(code)&&!!old&&!invalidQuote(old,now)
    if(pushed&&(!stream.history||old.range===range&&now-old.barsAt<15*minute))return true
    if(!force&&!errors[code]&&old?.range===range&&now-old.checked<minute&&now>=old.checked&&!invalidQuote(old,now))return true
    if(!valid()||cache.stockRetry>now)return pushed
    let quote
    try{
      const data=await readChart(code,interval,range)
      quote=parseChart(data,code,Date.now(),range,fx===code)
    }catch(e){
      const status=e?.status
      quote=Number.isInteger(status)&&status>=100&&status<=599?{reason:'http',status}:
        {reason:e instanceof SyntaxError?'format':'network'}
      if(valid()&&[401,403,429].includes(status)){
        const until=Date.now()+Math.max(minute,positive(e.retryAfterMs)?e.retryAfterMs:0)
        if(!(cache.stockRetry>until)){cache.stockRetry=until;cache.stockStatus=status}
      }
    }
    if(!valid())return false
    if(quote.reason){
      if(pushed)return true
      // An unsuccessful refresh doesn't invalidate the last verified trade.
      if(entries[code]===old&&(!historyOnly||invalidQuote(old,now)))errors[code]={...quote,checked:Date.now()}
      return false
    }
    const latest=entries[code]
    if(latest&&!invalidQuote(latest,now)&&(latest.time>quote.time||
        latest.streamed&&latest.time===quote.time)){
      // Different chart ranges can carry slightly different quote clocks.
      // Record the bars we just fetched even if an HTTP quote is newer.
      const newer={...latest,range,barsAt:quote.barsAt,checked:quote.checked}
      if(latest.streamed){
        if(quote.start<=latest.time&&latest.time<=quote.end){
          newer.start=quote.start
          newer.end=quote.end
          newer.delayed=quote.delayed
          newer.closed=quote.closed&&quote.time===latest.time
          newer.previous??=quote.previous
        }
      }
      mergeBars(quote,newer,now)
      quote=newer
    }else mergeBars(latest,quote,now)
    entries[code]=quote
    delete errors[code]
    return true
  }
  // A missing conversion rate must not prevent the stock lookups themselves.
  const targets=fx?[fx,...codes]:codes
  let next=0,hits=0
  async function worker(){
    while(next<targets.length&&valid()){
      const code=targets[next++]
      if(await fetchOne(code)&&code!==fx)hits++
    }
  }
  await Promise.all([worker(),worker()])
  // An unavailable Yahoo conversion pair must not discard a valid USD
  // trade. CoinGecko rates are always stored as display units per dollar.
  if(valid()&&currency!=='USD'&&(!fx||invalidQuote(entries[fx],Date.now()))&&
      codes.some(code=>!invalidQuote(entries[code],Date.now()))){
    const guarded=url=>valid()?get(url):Promise.reject(Error('cancel'))
    const rate=await referenceRate(currency,cache,guarded)
    if(rate&&valid()){
      const key=rateKey(currency),old=entries[key],now=Date.now()
      const needBars=days>0&&(!stream||stream.history)&&
        (old?.range!==range||!old?.barsAt||now-old.barsAt>=15*minute)
      const series=needBars?await rateSeries(currency,{days:Math.min(days,365)},cache,guarded,valid):[]
      if(!valid())return 0
      const time=rate.observedAt
      const next={price:rate.rate,time,checked:now,range:series.length?range:old?.range,
        barsAt:series.length?now:old?.barsAt,series:[...series.filter(([t])=>t<time),[time,rate.rate]]}
      mergeBars(old,next,now)
      entries[key]=next
    }
  }
  for(const records of [entries,errors]){
    const keys=Object.keys(records).sort((a,b)=>records[b].checked-records[a].checked)
    for(const key of keys.slice(160))delete records[key]
  }
  return currency!=='USD'&&!stockRate(cache,currency,Date.now())?0:hits
}
// Live comparisons only need the last USD trade, without copying chart bars.
export function stockSpot(cache,ticker,now=Date.now()){
  const stock=cache.stocks?.[ticker]
  if(invalidQuote(stock,now))return null
  const session=stock.start>0&&stock.end>stock.start
  const closed=stock.closed||session&&(now<stock.start||now>=stock.end)
  const stockStatus=closed?'closed':stock.delayed||now-stock.time>5*minute?'delayed':null
  return {price:stock.price,time:stock.time,stockStatus,streamed:stock.streamed}
}
export function stockQuote(cache,ticker,currency,now=Date.now()){
  if(!supported(currency))return null
  const spot=stockSpot(cache,ticker,now)
  const fx=currency==='USD'?null:stockRate(cache,currency,now)
  if(!spot||currency!=='USD'&&invalidQuote(fx,now))return null
  const {stockStatus}=spot
  const stock=cache.stocks[ticker]
  const fxDelayed=!!fx&&(fx.delayed||now-fx.time>60*minute)
  // Only Yahoo's coin pairs give dollars per coin. A CoinGecko fallback
  // has already been inverted, including during a market closure.
  const inverse=!!quoteTokens[currency]&&fx===cache.stocks[fxSymbol(currency)]
  const convert=(value,rate)=>inverse?value/rate:value*rate
  const price=convert(stock.price,fx?.price??1)
  if(!positive(price))return null
  const change=positive(stock.previous)?(stock.price/stock.previous-1)*100:null
  const series=[]
  const maxGap=tokenUnit[currency]?(fx.range==='2y'?day:fx.range==='5d'?15*minute:90*minute):36*60*minute
  let j=-1
  for(const [time,value] of stock.series){
    if(!fx){series.push([time,value]);continue}
    while(fx.series[j+1]?.[0]<=time)j++
    // Daily FX bars can close after US stocks. Allow for weekends and
    // holidays when looking up a preceding daily or compacted fiat close.
    const limit=!tokenUnit[currency]&&(fx.range==='2y'||now-time>=90*day)?4*day:maxGap
    if(j>=0&&time-fx.series[j][0]<=limit){
      const local=convert(value,fx.series[j][1])
      if(positive(local))series.push([time,local])
    }
  }
  // A crypto-denominated holding can move throughout a US market holiday.
  // Only apply rates observed after the verified close, retaining the
  // original stock timestamp separately from the time of each valuation.
  if(stockStatus==='closed'&&tokenUnit[currency]){
    for(;j+1<fx.series.length;j++){
      const [at,rate]=fx.series[j+1]
      const value=convert(stock.price,rate)
      if(at>stock.time&&at<fx.time&&positive(rate)&&positive(value))series.push([at,value])
    }
  }
  const time=Math.max(stock.time,fx?.time||0)
  if(series[series.length-1]?.[0]===time)series.pop()
  series.push([time,price])
  return {price,time,series,change,sourceTime:stock.time,fxTime:fx?.time,stockStatus,fxDelayed}
}
