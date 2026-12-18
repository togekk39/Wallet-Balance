import {test} from 'node:test'
import assert from 'node:assert/strict'
import {instrument,compareIssuers,refreshStocks,stockQuote,stockIssues} from '../app/src/main/assets/equities.js'
import {buildPortfolio} from '../app/src/main/assets/portfolio.js'
import {parseConfig} from '../app/src/main/assets/config.js'

const now=Date.now()
const x={symbol:'NVDAx',coingecko:'nvidia-xstock',target_pct:60}
const on={symbol:'NVDAon',coingecko:'nvidia-ondo-tokenized-stock',target_pct:60}
const usd=(price,time=now)=>({price,time,change:10,series:[[time-86400000,price/1.1],[time,price]]})
const quotes={[x.coingecko]:usd(100),[on.coingecko]:usd(110),solana:usd(10)}
const config={solana:{tokens:{X:x,O:on},portfolios:[
  {name:'Both',tokens:{X:x,O:on}},{name:'Subset',tokens:{O:on}}]}}
const holdings={solana:{X:9,O:1,'@native':2}}
const value=(choice={},cfg=config,balances=holdings,market=quotes,rows=[])=>buildPortfolio(
  cfg,balances,rows,a=>market[a.coingecko],'USD',now,{},choice)
const bySymbol=(model,symbol='NVDA')=>model.assets.find(a=>a.symbol===symbol)
const stock={...usd(99),sourceTime:now}
const prefer={requested:true,get:key=>key==='NVDA'?stock:null}

test('price modes leave independent token positions intact and select an arithmetic mean or underlying trade',()=>{
  const base=value()
  const avg=base.stockView
  const live=value(prefer).stockView
  assert.equal(base.total.value,1030)
  assert.equal(avg.total.value,1070)
  assert.equal(live.total.value,1010)
  assert.equal(bySymbol(avg).qty,10)
  assert.equal(bySymbol(avg).price,105)
  assert.equal(bySymbol(avg).source,'average')
  assert.equal(bySymbol(live).source,'stock')
  assert.equal(bySymbol(live).valueSeries.at(-1)[1],990)
  assert.equal(bySymbol(avg).valueSeries.at(-1)[1],1050)
  assert.equal(bySymbol(avg,'SOL').value,20)
  assert.equal(bySymbol(base,'NVDAx').price,100)
  assert.equal(bySymbol(base,'NVDAon').qty,1)
  assert.equal(bySymbol(avg).members.length,2)
  assert.equal(bySymbol(avg).warning,true)
  assert.equal(bySymbol(avg).spread,1000/105)
  assert.equal(avg.portfolios[0].value,1050)
  assert.equal(avg.portfolios[1].value,105)
  assert.equal(avg.portfolios[0].assets[0].target_pct,60)
  assert.equal(avg.portfolios[1].assets[0].qty,1)
})

test('identifies xStocks, Ondo ETFs, Dinari, Backed and issuer overrides without treating ordinary tickers as shares',()=>{
  assert.equal(instrument({symbol:'NVIDIA',coingecko:'nvdax'}).ticker,'NVDA')
  assert.equal(instrument({symbol:'URAon',coingecko:'global-x-uranium-etf-ondo-tokenized-etf'}).ticker,'URA')
  assert.equal(instrument({symbol:'TSLAd',coingecko:'dinari-tsla'}).ticker,'TSLA')
  assert.equal(instrument({symbol:'bTSLA',coingecko:'backed-tesla'}).ticker,'TSLA')
  assert.deepEqual(instrument({symbol:'abc',stock_ticker:'brk.b',issuer:'Other',shares_per_token:.1}),
    {ticker:'BRK-B',issuer:'Other',ratio:.1})
  for(const symbol of ['SOL','NVDA','ON','NFLX','TRX'])assert.equal(instrument({symbol,coingecko:'standard'}),null)
  for(const setting of ['shares_per_token: 0','stock_ticker: "../A"','issuer: 5']){
    assert.throws(()=>parseConfig('solana:\n  tokens:\n    M: {symbol: AAA, coingecko: abc, '+setting+'}\n'))
  }
})

test('one price per issuer even across chains and multiple manifests, share ratio converts both quantity and price',()=>{
  const third={symbol:'FUND',coingecko:'example-share',stock_ticker:'NVDA',issuer:'Issuer C',shares_per_token:0.5}
  const cfg={...config,ethereum:{tokens:{E:x,T:third}}}
  const balances={...holdings,ethereum:{E:2,T:4,'@native':0}}
  const prices={...quotes,'example-share':usd(60)}
  const {stockView}=value({},cfg,balances,prices)
  const a=bySymbol(stockView)
  assert.equal(a.qty,14)
  assert.equal(a.available,3)
  assert.equal(a.price,110)
  assert.equal(a.value,1540)
  assert.equal(a.members.length,4)
  assert.equal(stockView.portfolios[0].value,1100)
  assert.equal(stockView.portfolios[1].value,110)
})

test('exclusion, missing holdings, costs and historical movements remain scoped to portfolio members',()=>{
  const one={...x,manual_cost:{amount:500,currency:'USD'}}
  const excluded={...on,exclude_from_subtotal_and_total:true}
  const cfg={solana:{tokens:{X:one,O:excluded}}}
  const rows=[{time:now-3600000,deltas:{X:9},owner:'A',signature:'a'}]
  const a=value(prefer,cfg,holdings,quotes,rows).stockView
  assert.equal(a.total.value,911)
  assert.equal(a.total.cost,500)
  assert.equal(a.total.pnl,391)
  assert.equal(a.assets.find(q=>q.excluded).qty,1)
  assert.equal(a.assets.find(q=>q.equity&&!q.excluded).qtySeries[0][1],0)
  const incomplete=value(prefer,config,{solana:{...holdings.solana,O:null}}).stockView
  assert.equal(bySymbol(incomplete).qty,null)
  assert(incomplete.total.partial)
  assert.equal(bySymbol(incomplete).value,null)
})

test('missing, stale and malformed issuer data never become zero-dollar quotes or spurious alerts',()=>{
  const row=(issuer,price,age=0)=>({instrument:{issuer,ratio:1},...usd(price,now-age)})
  const quote=(members,live=null)=>compareIssuers(members,live,true,now)
  const none=quote([row('x',0),row('on',100,37*3600000)])
  assert.equal(none.price,null)
  assert.equal(none.source,'none')
  const single=quote([row('x',50),row('on',null)])
  assert.equal(single.price,50)
  assert(!single.warning)
  assert.equal(single.source,'fallback')
  assert(quote([row('x',98.5),row('on',101.5)]).warning)
  assert(!quote([row('x',98.51),row('on',101.49)]).warning)
  assert(quote([row('x',103)],usd(100)).warning)
  assert(!quote([row('x',102.5)],usd(100)).warning)
  assert.equal(quote([row('x',90,60000),row('X',95),row('on',105)]).price,100)
})

const tick=Math.floor(Date.now()/1000)-2
function chart(symbol='NVDA',overrides={}){
  const fx=symbol.endsWith('=X')
  return {chart:{error:null,result:[{meta:{symbol,instrumentType:fx?'CURRENCY':'EQUITY',currency:fx?'TWD':'USD',
    regularMarketTime:tick,regularMarketPrice:fx?32:101,previousClose:100,...overrides},
    timestamp:[tick-7200,tick-3600,tick],indicators:{quote:[{close:fx?[30,31,32]:[96,98,101]}]}}]}}
}
test('USD quotes use a single request per ticker with distinct chart ranges, no identifiers or portfolio data',async()=>{
  const urls=[],cache={}
  const get=async url=>{urls.push(url);return chart()}
  for(const days of [1,1,7,30,90,365]){
    assert.equal(await refreshStocks(['NVDA','NVDA','../NVDA','A'.repeat(44),'API?K=X','USD=X','0xabcdef'], 'USD',cache,get,days),1)
  }
  assert.deepEqual(urls.map(s=>s.split('?')[1]),['interval=1m&range=5d','interval=5m&range=1mo','interval=1h&range=3mo','interval=1h&range=6mo','interval=1d&range=2y'])
  assert(urls.every(s=>s.startsWith('https://query1.finance.yahoo.com/v8/finance/chart/NVDA?')))
  const price=stockQuote(cache,'NVDA','USD')
  assert.equal(price.price,101)
  assert(Math.abs(price.change-1)<1e-8)
  assert.equal(price.series.at(-1)[1],101)
  assert.equal(stockQuote(cache,'NVDA','USD',now+6*60000).stockStatus,'delayed')
  assert.equal(stockQuote(cache,'NVDA','USD',now+5*86400000),null)
  assert.equal(stockQuote(cache,'NVDA','TWD'),null)
})
test('Yahoo 403 retries the same public stock or FX chart once before entering cooldown',async()=>{
  const cache={},calls=[]
  const get=async url=>{
    calls.push(url)
    if(url.startsWith('https://query1.'))throw Object.assign(Error(),{status:403})
    return chart(new URL(url).pathname.split('/').at(-1))
  }
  assert.equal(await refreshStocks(['NVDA','AAPL'],'TWD',cache,get,30),2)
  for(const code of ['USDTWD=X','NVDA','AAPL']){
    const path='/v8/finance/chart/'+code+'?interval=1h&range=3mo'
    assert.equal(calls.filter(s=>s==='https://query2.finance.yahoo.com'+path).length,1)
  }
  assert.equal(calls.length,5)
  assert.equal(stockQuote(cache,'AAPL','TWD').price,101*32)
  assert.deepEqual(stockIssues(cache,'NVDA','TWD'),[])
  assert.equal(cache.stockRetry,undefined)
  const rejected=[]
  const both=async url=>{rejected.push(url);throw Object.assign(Error(),{status:403})}
  for(let i=0;i<2;i++)assert.equal(await refreshStocks(['NVDA'],'USD',cache,both,1,true),0)
  assert.equal(rejected.length,2)
  assert.equal(stockIssues(cache,'NVDA','USD')[0].status,403)
  assert.equal(stockQuote(cache,'NVDA','USD').price,101)
})
test('Yahoo never changes host on Retry-After, authentication errors or rate limits',async()=>{
  for(const status of [401,403,429]){
    let calls=0
    const cache={},get=()=>{calls++;throw Object.assign(Error(),{status,retryAfterMs:120000})}
    const start=Date.now()
    await refreshStocks(['NVDA'],'USD',cache,get)
    assert.equal(calls,1)
    assert(cache.stockRetry>=start+120000)
  }
})
test('daily non-USD charts use prior FX closes across weekends and holidays without looking ahead',()=>{
  const day=86400000,hour=3600000,monday=Date.UTC(2026,11,14,21)
  const now=monday+4*hour
  const stocks={
    NVDA:{price:101,time:monday,series:[[monday-3*day,80],[monday,101]]},
    'USDTWD=X':{price:35,time:now,range:'2y',series:[
      [monday-4*day+3*hour,30],[monday-3*day+3*hour,32],[now,35]]}
  }
  const prices=()=>stockQuote({stocks},'NVDA','TWD',now).series
  assert.deepEqual(prices(),[[monday-3*day,80*30],[monday,101*32],[now,101*35]])
  stocks['USDTWD=X'].range='3mo'
  assert.deepEqual(prices(),[[monday-3*day,80*30],[now,101*35]])
  stocks['USDTWD=X'].range='2y'
  stocks['USDTWD=X'].series=[[monday-5*day,28],[now,35]]
  assert.deepEqual(prices(),[[monday-3*day,80*28],[now,101*35]])
})

test('stock and FX histories retain the intraday details and earlier bars after changing periods',async()=>{
  const cache={}
  const get=async url=>{
    const symbol=new URL(url).pathname.split('/').at(-1)
    const data=chart(symbol)
    const row=data.chart.result[0]
    if(url.includes('range=2y'))row.timestamp=[tick-864000,tick-777600,tick]
    return data
  }
  for(const days of [1,365,1])await refreshStocks(['NVDA'],'TWD',cache,get,days)
  const quote=stockQuote(cache,'NVDA','TWD')
  assert.deepEqual(quote.series.map(p=>p[0]),[tick-777600,tick-3600,tick].map(t=>t*1000))
  assert.equal(quote.series[0][1],96*30)
  assert.equal(quote.series[1][1],96*30)
  assert.equal(quote.price,101*32)
})

test('non-USD stocks use explicit, timely exchange rates and align historical observations without look-ahead',async()=>{
  const cache={}, calls=[]
  await refreshStocks(['NVDA'],'TWD',cache,async url=>{
    const code=new URL(url).pathname.split('/').at(-1)
    calls.push(code)
    return chart(code)
  })
  assert.deepEqual(calls,['USDTWD=X','NVDA'])
  const tw=stockQuote(cache,'NVDA','TWD')
  assert.equal(tw.price,101*32)
  assert.equal(tw.series[0][1],96*30)
  assert.equal(stockQuote(cache,'NVDA','EUR'),null)
  assert.equal(stockQuote(cache,'NVDA','USD').price,101)
})

test('SPCX retains its last trade across a long weekend and keeps the stock and FX clocks distinct',async()=>{
  const asset={symbol:'SPCXx',coingecko:'spcxx'}
  const {ticker}=instrument(asset)
  assert.equal(ticker,'SPCX')
  const close=tick-3*86400,cache={},calls=[]
  const get=async url=>{
    const code=new URL(url).pathname.split('/').at(-1)
    calls.push(code)
    return code===ticker?chart(ticker,{regularMarketTime:close,
      currentTradingPeriod:{regular:{start:close-23400,end:close}}}):
      chart(code,{symbol:'TWD=X',regularMarketTime:tick-7200})
  }
  for(let i=0;i<2;i++)assert.equal(await refreshStocks([ticker],'TWD',cache,get),1)
  assert.deepEqual(calls,['USDTWD=X','SPCX'])
  const q=stockQuote(JSON.parse(JSON.stringify(cache)),ticker,'TWD')
  assert.equal(q.price,101*32)
  assert.equal(q.sourceTime,close*1000)
  assert.equal(q.fxTime,(tick-7200)*1000)
  assert.equal(q.stockStatus,'closed')
  assert(q.fxDelayed)
  assert.deepEqual(stockIssues(cache,ticker,'TWD'),[])
  const stock=buildPortfolio({solana:{tokens:{X:asset}}},{solana:{X:2}},[],
    a=>a.coingecko==='spcxx'?usd(4800):null,'TWD',now,{},{requested:true,get:()=>q}).stockView
  assert.equal(bySymbol(stock,ticker).source,'stock')
  assert.equal(bySymbol(stock,ticker).stockStatus,'closed')
  assert.equal(stock.total.value,2*101*32)
  assert.equal(stockQuote(cache,ticker,'USD',(close+5*86400+1)*1000),null)
  assert.equal(stockIssues(cache,ticker,'USD',(close+5*86400+1)*1000)[0].reason,'expired')
})
test('reported delays and delayed trades keep their timestamp, and a new trade restores normal status',async()=>{
  const cache={}
  for(const data of [{regularMarketTime:tick-900},{exchangeDataDelayedBy:15},{}]){
    assert.equal(await refreshStocks(['SPCX'],'USD',cache,async()=>chart('SPCX',data),1,true),1)
    const q=stockQuote(cache,'SPCX','USD')
    assert.equal(q.stockStatus,Object.keys(data).length?'delayed':null)
    assert.equal(q.sourceTime,(data.regularMarketTime??tick)*1000)
    assert.equal(q.price,101)
  }
})
test('unusable replies give a specific reason and never supply a previous close or history bar as a price',async()=>{
  for(const [data,reason] of [[{symbol:'QQQ'},'symbol'],[{currency:'JPY'},'currency'],
    [{regularMarketTime:tick-6*86400},'expired'],[{regularMarketTime:tick+600},'future'],
    [{regularMarketTime:null},'time'],[{regularMarketPrice:0},'price'],[{instrumentType:'CRYPTOCURRENCY'},'type']]){
    const cache={}
    assert.equal(await refreshStocks(['NVDA'],'USD',cache,async()=>chart('NVDA',data),1,true),0)
    assert.equal(stockQuote(cache,'NVDA','USD'),null)
    assert.equal(stockIssues(cache,'NVDA','USD')[0].reason,reason)
    const a=bySymbol(value({requested:true,get:s=>stockQuote(cache,s,'USD')}).stockView)
    assert.equal(a.source,'fallback')
    assert.equal(a.price,105)
  }
})
test('a failed currency lookup does not suppress USD trades or contaminate a different currency',async()=>{
  const cache={}
  for(const data of [{symbol:'JPY=X'},{currency:'EUR'},{instrumentType:'EQUITY'}]){
    const get=async url=>url.includes('USDTWD=X')?chart('USDTWD=X',data):chart('SPCX')
    assert.equal(await refreshStocks(['SPCX'],'TWD',cache,get,1,true),0)
    assert.equal(stockQuote(cache,'SPCX','TWD'),null)
    assert.equal(stockQuote(cache,'SPCX','USD').price,101)
    assert.deepEqual(stockIssues(cache,'SPCX','TWD').map(e=>e.code),['USDTWD=X'])
    assert.deepEqual(stockIssues(cache,'SPCX','USD'),[])
  }
  await refreshStocks(['SPCX'],'TWD',cache,async()=>chart('USDTWD=X'))
  assert.equal(stockQuote(cache,'SPCX','TWD').price,101*32)
  assert.deepEqual(stockIssues(cache,'SPCX','TWD'),[])
})
test('a refresh failure keeps the last good price, records only safe details and clears on recovery',async()=>{
  const cache={}
  await refreshStocks(['NVDA'],'USD',cache,async()=>chart())
  const get=async url=>{
    if(url.includes('NVDA'))throw Object.assign(Error('sensitive text'),{status:503})
    return {chart:{error:{code:'Not Found',description:'sensitive text'}}}
  }
  await refreshStocks(['NVDA','SPCX'],'USD',cache,get,1,true)
  assert.equal(stockQuote(cache,'NVDA','USD').price,101)
  const [error]=stockIssues(cache,'NVDA','USD')
  assert.equal(error.status,503)
  assert(error.cached)
  assert.equal(stockIssues(cache,'SPCX','USD')[0].reason,'missing')
  assert(!JSON.stringify(cache).includes('sensitive text'))
  await refreshStocks(['NVDA'],'USD',cache,async()=>chart())
  assert.deepEqual(stockIssues(cache,'NVDA','USD'),[])
})
test('network, invalid JSON and expired FX are distinct and cancellation is silent',async()=>{
  const cache={}
  const get=async url=>{
    if(url.includes('SPCX'))throw Error('offline')
    if(url.includes('NVDA'))throw SyntaxError('invalid JSON')
    return chart('USDTWD=X',{regularMarketTime:tick-6*86400})
  }
  await refreshStocks(['SPCX','NVDA'],'TWD',cache,get)
  assert.deepEqual(stockIssues(cache,'SPCX','TWD').map(e=>e.reason),['network','expired'])
  assert.deepEqual(stockIssues(cache,'NVDA','USD').map(e=>e.reason),['format'])
  let valid=true,calls=0
  await refreshStocks(['AAPL'],'USD',cache,async()=>{
    calls++
    valid=false
    throw Object.assign(Error('cancel'),{status:403})
  },1,true,()=>valid)
  assert.equal(calls,1)
  assert.deepEqual(stockIssues(cache,'AAPL','USD'),[])
  assert(!cache.stockRetry)
})
test('throttling displays the HTTP status and retry deadline for affected tickers',async()=>{
  const cache={}
  let calls=0
  const get=async()=>{calls++;throw Object.assign(Error('busy'),{status:429})}
  assert.equal(await refreshStocks(['NVDA'],'USD',cache,get),0)
  assert.equal(await refreshStocks(['NVDA'],'USD',cache,get),0)
  assert.equal(calls,1)
  for(const ticker of ['NVDA','SPCX']){
    const [error]=stockIssues(cache,ticker,'USD')
    assert.equal(error.status,429)
    assert(error.retry>Date.now())
  }
})
test('a stock history request retains the live quote on error and merges older closes without rolling it back',async()=>{
  const cache={}
  await refreshStocks(['NVDA'],'USD',cache,async()=>chart())
  const current=stockQuote(cache,'NVDA','USD')
  const extend=get=>refreshStocks(['NVDA'],'USD',cache,get,730,true,()=>true,true)
  assert.equal(await extend(async()=>{throw Error('unavailable')}),0)
  assert.deepEqual(stockQuote(cache,'NVDA','USD'),current)
  const data=chart('NVDA',{regularMarketTime:tick-25,regularMarketPrice:50})
  data.chart.result[0].timestamp=[tick-460*86400,tick-459*86400,tick-25]
  assert.equal(await extend(async()=>data),1)
  const wider=stockQuote(cache,'NVDA','USD')
  assert.equal(wider.time,current.time)
  assert.equal(wider.price,current.price)
  assert(wider.series[0][0]<current.time-450*86400000)
})

test('USD trades and stock bars use CoinGecko rates when a Yahoo crypto pair is missing',async()=>{
  for(const [unit,id] of Object.entries({SOL:'solana',ATOM:'cosmos',TIA:'celestia',OSMO:'osmosis'})){
    const cache={},urls=[]
    const get=async url=>{
      urls.push(url)
      if(url.includes('/NVDA?'))return chart()
      if(url.includes('/simple/price'))return {[id]:{usd:5,last_updated_at:tick}}
      if(url.includes('/coins/'+id+'/market_chart?vs_currency=usd'))return {prices:[
        [(tick-3610)*1000,2],[(tick-3590)*1000,4],[tick*1000,5]]}
      return {}
    }
    assert.equal(await refreshStocks(['NVDA'],unit,cache,get),1)
    assert.deepEqual(urls.filter(url=>url.includes('yahoo')).map(url=>new URL(url).pathname.split('/').at(-1)).sort(),
      ['NVDA',unit+'-USD'].sort())
    const q=stockQuote(cache,'NVDA',unit)
    assert.deepEqual(q.series,[[(tick-3600)*1000,48],[tick*1000,q.price]])
    assert.ok(Math.abs(q.price-101/5)<1e-10)
    assert.equal(stockQuote(cache,'NVDA','USD').price,101)
    assert.deepEqual(stockIssues(cache,'NVDA',unit),[])
    assert.equal(stockQuote(cache,'NVDA',unit,(tick+901)*1000),null)
  }
})

test('a missing Yahoo pair uses the measured USDC cross rate, then yields to the direct rate',async()=>{
  const cache={}
  const get=async url=>url.includes('USDTWD=X')?{}:url.includes('/NVDA?')?chart():
    {'usd-coin':{usd:0.98,twd:29.4,last_updated_at:tick}}
  assert.equal(await refreshStocks(['NVDA'],'TWD',cache,get,0),1)
  assert.equal(stockQuote(cache,'NVDA','TWD').price,3030)
  assert.deepEqual(stockIssues(cache,'NVDA','TWD'),[])
  await refreshStocks(['NVDA'],'TWD',cache,async url=>chart(url.includes('USDTWD=X')?'USDTWD=X':'NVDA'),0,true)
  assert.equal(stockQuote(cache,'NVDA','TWD').price,3232)
})

test('a closed USD stock keeps moving with the quote token over a weekend',async()=>{
  const cache={},close=tick-2*86400
  await refreshStocks(['NVDA'],'TIA',cache,async url=>{
    if(url.includes('NVDA'))return chart('NVDA',{marketState:'CLOSED',regularMarketTime:close,regularMarketPrice:120})
    if(url.includes('simple/price'))return {celestia:{usd:2,last_updated_at:tick}}
    return {prices:[[(tick-7200)*1000,4],[(tick-3600)*1000,3]]}
  },1)
  const q=stockQuote(cache,'NVDA','TIA')
  assert.equal(q.sourceTime,close*1000)
  assert.equal(q.stockStatus,'closed')
  assert.deepEqual(q.series.map(p=>p[1]),[30,40,60])
  assert.equal(stockQuote(cache,'NVDA','USD').time,close*1000)
})
