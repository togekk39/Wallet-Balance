// Foreground inputs only. Uses the existing quote grants and raw provider data.
import {check} from './trade-core.js'
import {chartReader,provider,equityVenue} from './equities.js'
import {strategyHistory,strategyDays,compareEnabled} from './quotes.js'
import {hours} from './stock-session.js'
import {strategyPrice,coinId} from './strategy-reference.js'
import {ages,day,dec,pos,digest,quoteId,quoteDecimal as numeric} from './strategy-valuation.js'
import {returnBasis,returnWindow,elapsed,intraday} from './strategy-returns.js'
import {refreshMonitor,manualSnapshot,emptyMonitor,issue,quoteCurrent} from './strategy-monitor.js'
import {log} from './strategy-store.js'

function dateOnly(v){
  const match=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v)
  check(match,'dividend')
  const [,m,d,y]=match,at=Date.UTC(+y,+m-1,+d)
  const parsed=new Date(at)
  check(parsed.getUTCMonth()===+m-1&&parsed.getUTCDate()===+d,'dividend')
  return at
}

// Nasdaq supplies a declaration date, not a publication second. Use the start
// of that calendar date for age, and first observation for availability.
export function dividendSnapshot(c,summary,history,now){
  const [exchange,symbol]=c.underlyingId.split(':'),info=summary?.data,div=history?.data
  const q=info?.summaryData,rows=div?.dividends?.rows
  check(c.metric==='yield'&&c.period==='annual'&&summary?.status?.rCode===200&&history?.status?.rCode===200&&
    info?.symbol?.replace('.','-')===symbol&&info.assetClass==='STOCKS'&&equityVenue(q?.Exchange?.value)===exchange,'identity')
  check(Array.isArray(rows)&&rows.length>=4&&div.exDividendDate===rows[0].exOrEffDate,'dividend')
  const series=rows.slice(0,4).map(r=>{
    check(r.type==='Cash'&&r.currency==='USD'&&/^\$\d+(\.\d+)?$/.test(r.amount),'dividend')
    const ex=dateOnly(r.exOrEffDate),declared=dateOnly(r.declarationDate)
    check(declared<=ex&&declared+day<=now&&ex<=dateOnly(r.paymentDate),'dividend')
    return {amount:pos(r.amount.slice(1)).format(),declared,ex}
  })
  const last=series[0],annual=pos(div.annualizedDividend)
  check(series.every((r,i)=>!i||series[i-1].ex-r.ex>=65*day&&series[i-1].ex-r.ex<=115*day)&&
    last.amount===series[1].amount&&div.dividendPaymentDate===rows[0].paymentDate&&
    Date.parse(q.ExDividendDate?.value+' UTC')===last.ex&&
    /^\$\d+(\.\d+)?$/.test(q.AnnualizedDividend?.value)&&annual.cmp(pos(q.AnnualizedDividend.value.slice(1)))===0&&
    annual.cmp(pos(last.amount).times(dec('4')))===0,'dividend')
  const asOf=last.declared
  return {underlyingId:c.underlyingId,source:'Nasdaq',url:'https://www.nasdaq.com/market-activity/stocks/'+symbol.toLowerCase()+'/dividend-history',
    currency:'USD',unit:'perShare',period:'annual',publishedAt:asOf,asOf,availableAt:now,fetchedAt:now,
    version:digest(series),adjustment:c.adjustment,expiresAt:asOf+Math.min(115*day,c.maxAge),
    quality:'reported',values:{dividend:annual.format(),status:'regular'}}
}

export function stockBars(c,data,interval,now){
  const row=data?.chart?.result?.[0],meta=row?.meta,q=row?.indicators?.quote?.[0]
  const [exchange,symbol]=c.underlyingId.split(':')
  check(meta?.currency==='USD'&&meta.symbol===symbol&&equityVenue(meta.exchangeName)===exchange&&
    meta.exchangeTimezoneName==='America/New_York'&&['EQUITY','ETF'].includes(meta.instrumentType)&&
    (meta.dataGranularity===interval||interval==='1h'&&meta.dataGranularity==='60m'),'identity')
  check(Array.isArray(row.timestamp)&&q,'history_gap')
  const bars=[],daily=interval==='1d',size={'1m':60000,'5m':300000,'1h':3600000}[interval]
  for(const [i,seconds] of row.timestamp.entries()){
    const start=seconds*1000,session=hours(start)
    if(!session||start<session.open||start>=session.close||start>now||daily&&start!==session.open)continue
    const end=daily?session.close:Math.min(start+size,session.close)
    const bar={start,end,open:numeric(q.open?.[i])}
    if(end<=now)Object.assign(bar,{close:numeric(q.close?.[i]),high:numeric(q.high?.[i]),low:numeric(q.low?.[i])})
    bars.push({...bar,at:end,price:bar.close})
  }
  return bars
}
export async function historySnapshot(c,market,now,active,read,clock=()=>now){
  const window=returnWindow(c,now),id=coinId(c.underlyingId)
  let source,url,rows
  if(c.period==='US'){
    const ticker=c.underlyingId.split(':')[1]
    const [interval,range]=intraday.includes(c.metric)||c.metric==='h24'?['1m','5d']:
      c.metric==='d7'?['5m','1mo']:c.metric==='d30'?['1h','3mo']:['1d','2y']
    if(market.cache.stockRetry>now){
      if(market.cache.stockStatus===429)throw Object.assign(Error('rate_limit'),{retryAt:market.cache.stockRetry})
      throw Error('provider')
    }
    const data=await read('bars:'+ticker+interval,()=>chartReader(market.get,active)(ticker,interval,range))
    rows=stockBars(c,data,interval,now)
    source='Yahoo Finance'
    url=provider+ticker
  }else if(Object.hasOwn(elapsed,c.metric)){
    source='CoinGecko'
    url='https://api.coingecko.com/api/v3/coins/'+id+'/market_chart/range'
    const data=await read('range:'+id+c.metric,()=>strategyHistory(id,window.at,market.cache,market.get))
    check(Array.isArray(data?.prices),'provider')
    rows=data.prices.map(([at,value])=>({at,price:numeric(value)}))
  }else{
    check(compareEnabled,'unsupported_history')
    source='CryptoCompare'
    url='https://min-api.cryptocompare.com/data/v2/histoday'
    const data=await read('days:SOL',()=>strategyDays(market.cache,market.get))
    check(data?.Response==='Success'&&Array.isArray(data.Data?.Data),'provider')
    rows=data.Data.Data.map(r=>({start:r.time*1000,end:r.time*1000+day,open:numeric(r.open),
      high:numeric(r.high),low:numeric(r.low),close:numeric(r.close)}))
  }
  const {price,asOf,start,end,closes}=returnBasis(c,rows,now)
  const values={price,start:String(start),closes}
  // A historical price is dated at the historical point. A rolling sample
  // expires relative to the requested offset, never a later download.
  const validFrom=Object.hasOwn(elapsed,c.metric)?asOf+elapsed[c.metric]:
    c.mode==='fixed'?now:Math.floor(now/60000)*60000
  const fetchedAt=clock()
  return {underlyingId:c.underlyingId,source,url,currency:'USD',unit:'price',period:c.period,
    publishedAt:null,asOf,availableAt:fetchedAt,fetchedAt,version:digest([asOf,values]),adjustment:c.adjustment,
    expiresAt:Math.min(end,validFrom+c.maxAge),quality:'reported',values}
}

// Scope coalescing to one foreground pass. Existing source cooldowns apply
// across passes. A failed asset does not cancel independent observations.
export function feed(getMarket,guard,clock=Date.now){
  const shared=new Map(),counts=new Map()
  const read=(key,load)=>{
    guard()
    if(!shared.has(key))shared.set(key,Promise.resolve().then(()=>{guard();return load()}))
    return shared.get(key)
  }
  return async(s,old=emptyMonitor(),manual)=>{
    const c=s.conditions,id=quoteId(c.underlyingId)
    const market=getMarket()
    const active=()=>{
      guard()
      const live=getMarket()
      return !!live?.online&&live.cache===market?.cache&&(!id.startsWith('stock:')||live.stocks.includes(id))
    }
    const limited=async(host,fetch)=>{
      check(active(),'no_permission')
      const used=counts.get(host)||0
      const retryAt=market.cache.strategyRetry?.[host]
      if(used>=10||retryAt>clock())throw Object.assign(Error('rate_limit'),{retryAt})
      counts.set(host,used+1)
      try{return await fetch()}catch(e){
        if([403,429].includes(e.status)){
          const retry=market.cache.strategyRetry??={}
          retry[host]=clock()+Math.max(60000,e.retryAfterMs||0)
          if(e.status===429)throw Object.assign(Error('rate_limit'),{status:429,retryAt:retry[host],retryAfterMs:e.retryAfterMs})
        }
        throw e
      }
    }
    let price,basis,failure,retryAt
    try{
      if(manual)basis=manualSnapshot(c,manual.values,manual.asOf,clock())
      if(!market?.online){
        if(!basis)throw Error('offline')
      }else{
        check(active(),'no_permission')
        if(market.ready)await market.ready
        check(active(),'no_permission')
        const scoped={...market,get:url=>limited(new URL(url).host,()=>market.get(url))}
        // A failed history request must not hide a valid regular-session close.
        try{price=await read('quote:'+id,()=>strategyPrice(scoped,id,active,clock))}catch{}
        check(active(),'no_permission')
        if(!manual&&(!old.current||c.mode==='dynamic')){
          if(c.source==='nasdaq'){
            const get=type=>read(type+id,()=>limited('api.nasdaq.com',()=>market.fundamental(type+':'+id.slice(6))))
            const summary=await get('summary'),history=await get('dividends')
            basis=dividendSnapshot(c,summary,history,clock())
          }else if(c.source==='market')basis=await historySnapshot(c,scoped,clock(),active,read,clock)
          else throw Error('no_snapshot')
        }
        check(active(),'no_permission')
      }
    }catch(e){
      failure=e.status===429?'rate_limit':issue(e)==='invalid_data'?'provider':issue(e)
      retryAt=e.retryAt
    }
    guard()
    return refreshMonitor(s,old,{basis,price,failure,retryAt},clock())
  }
}
export async function refreshSaved(store,getMarket,guard,id,clock=Date.now){
  const data=await store.read(),now=clock(),next=feed(getMarket,guard,clock)
  guard()
  const selected=data.entries.filter(e=>{
    if(!e.monitor||e.paused||id&&id!==e.strategy.id)return false
    const {conditions:c,expiresAt}=e.strategy,m=e.monitor
    if(id)return true
    if(c.source==='manual'||expiresAt<=now||now-m.checked<ages.quote)return false
    return !m.current||m.reason||!quoteCurrent(c,m.price,now)||m.current.snapshot.expiresAt<=now||c.mode==='dynamic'
  })
  for(const e of selected){
    guard()
    e.monitor=await next(e.strategy,e.monitor)
    log(e,'checked',clock())
  }
  guard()
  if(!selected.length)return data
  return store.change(data,()=>{})
}
