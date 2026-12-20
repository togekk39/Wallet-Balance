import test from 'node:test'
import assert from 'node:assert/strict'
import {chartWindow,historyGap,historyPeriod,panRange,restoreRange,zoomRange} from '../app/src/main/assets/chart.js'
import {backfillHistory,historyDepth,mergePriceFile,getQuote,refreshPrices,setCompareEnabled} from '../app/src/main/assets/quotes.js'

const hour=3600000,day=hour*24,now=Date.UTC(2026,9,8,6,35)
const stock={coingecko:'nvdax'},coin={coingecko:'solana'}
const points=(start,end,step=hour)=>Array.from({length:Math.floor((end-start)/step)+1},(_,i)=>[start+step*i,60+i*.002])
const quote=cache=>getQuote(stock,'USD',cache)
const sparse=()=>({entries:{'USD:nvidia-xstock':{series:[[now-30*day,30],...points(now-day,now)],
  history:{30:now},shortReply:{30:now}}}})
const rangeReply=url=>{
  const u=new URL(url),params=u.searchParams
  assert.equal(u.origin,'https://api.coingecko.com')
  assert.equal(u.pathname,'/api/v3/coins/nvidia-xstock/market_chart/range')
  assert.deepEqual([...params.keys()],['vs_currency','from','to'])
  const start=+params.get('from')*1000,end=+params.get('to')*1000
  assert.equal(start%hour,0)
  assert.equal(end%60000,0)
  assert(start<end&&end<=now&&now-start<=365*day)
  return {prices:points(start,end,end-start>90*day?day:hour)}
}
test('detect gaps inside a preset and distinguish an exchange break from 24-hour pricing',()=>{
  const series=points(now-6*day,now-4*day).concat(points(now-2*day,now))
  assert.deepEqual(historyGap(series,now-5*day,now,now),{from:now-4*day,to:now-2*day})
  assert.equal(historyGap(series,now-5*day,now,now,true),null)
  assert.equal(historyGap(series,now-day,now,now),null)
  const range=chartWindow(series,365,now,730)
  assert.equal(historyPeriod(restoreRange(range,now-5*day,now-3*day)),7)
  assert.equal(historyPeriod(zoomRange(range,.5)),730)
  const local=chartWindow(series,999,now)
  assert.equal(panRange(local,-1),local)
  const all=chartWindow(series,999,now,365)
  assert.equal(historyPeriod(panRange(all,-1)),30)
  assert.equal(historyPeriod(zoomRange(all,.5)),30)
})
test('panning or zooming asks for earlier prices on every token preset, including all',async t=>{
  t.mock.method(Date,'now',()=>now)
  for(const span of [1,7,30,90,365,999]){
    const cache=sparse(),urls=[]
    const original=chartWindow(quote(cache).series,span,now,365)
    const moved=span===365?restoreRange(original,now-352*day,now-335*day):
      span===999?zoomRange(original,.5):panRange(original,-1.25)
    const fetch=async url=>{urls.push(url);return rangeReply(url)}
    await backfillHistory(stock,'usd',cache,fetch,moved)
    assert.equal(urls.length,1)
    assert(quote(cache).series.some(([time])=>time>=moved.from&&time<=moved.to&&time<now-day))
    const filled=restoreRange(chartWindow(quote(cache).series,span,now,365),moved.from,moved.to)
    assert.deepEqual([filled.from,filled.to],[moved.from,moved.to])
    assert(filled.points.length>10)
    await backfillHistory(stock,'usd',cache,fetch,moved)
    assert.equal(urls.length,1)
  }
})
test('visible gap overrides both preset freshness and failed preset flags, keeps a concurrent newer spot',async t=>{
  t.mock.method(Date,'now',()=>now)
  const cache=sparse(),view={from:now-13*day,to:now-9*day}
  const get=async url=>{
    const data=rangeReply(url)
    await refreshPrices([stock],'USD',cache,async()=>({'nvidia-xstock':{usd:77}}),true)
    return {prices:[...data.prices,[now,44],[now+hour,999]]}
  }
  assert(await backfillHistory(stock,'USD',cache,get,view))
  assert.equal(quote(cache).price,77)
  assert.equal(quote(cache).time,now)
  assert.deepEqual(quote(cache).series.find(([t])=>t===now-30*day),[now-30*day,30])
  assert(quote(cache).series[0][0]<now-90*day)
  assert.equal(historyGap(quote(cache).series,view.from,view.to,now),null)
})
test('zoom on a day in an old annual chart retains actual intraday prices across spot refresh and reload',async t=>{
  t.mock.method(Date,'now',()=>now)
  const cache=sparse()
  cache.entries['USD:nvidia-xstock'].series=points(now-365*day,now,day)
  const view={from:now-183*day,to:now-182*day}
  assert(await backfillHistory(stock,'USD',cache,rangeReply,view))
  await refreshPrices([stock],'USD',cache,async()=>({'nvidia-xstock':{usd:70}}),true)
  const rows=quote(JSON.parse(JSON.stringify(cache))).series.filter(([ts])=>ts>=view.from&&ts<=view.to)
  assert(rows.length>=24)
})
test('an empty gap is throttled locally without blocking a new gap or manual retry in the same month',async t=>{
  t.mock.method(Date,'now',()=>now)
  const cache=sparse(),before=structuredClone(cache)
  let calls=0
  const get=async()=>{calls++;return {prices:[]}}
  const a={from:now-5*day,to:now-4*day},b={from:now-18*day,to:now-17*day}
  for(const interval of [a,a,b,b])assert(!await backfillHistory(stock,'USD',cache,get,interval))
  assert.equal(calls,2)
  await backfillHistory(stock,'USD',cache,get,b,true)
  assert.equal(calls,3)
  assert.deepEqual(cache,before)
})
test('an abandoned viewport cannot write a late reply or suppress the next attempt',async t=>{
  t.mock.method(Date,'now',()=>now)
  const cache=sparse(),before=structuredClone(cache),view={from:now-20*day,to:now-14*day}
  let valid=true
  const get=async url=>{valid=false;return rangeReply(url)}
  assert(!await backfillHistory(stock,'USD',cache,get,view,false,()=>valid))
  assert.deepEqual(cache,before)
  assert(await backfillHistory(stock,'USD',cache,rangeReply,view))
})
test('rate limiting is respected across gestures and manual retries',async t=>{
  t.mock.method(Date,'now',()=>now)
  let calls=0
  const cache=sparse(),get=()=>{calls++;throw Object.assign(Error('busy'),{status:429,retryAfterMs:100000})}
  for(const days of [3,6,17]){
    await backfillHistory(stock,'USD',cache,get,{from:now-days*day,to:now-day},true)
  }
  assert.equal(calls,1)
  assert.equal(cache.geckoRetry,now+100000)
})
test('extended daily history never sends an out-of-policy request to CoinGecko or looks up a token by stock ticker',async t=>{
  t.mock.method(Date,'now',()=>now)
  assert.equal(historyDepth(coin),365)
  setCompareEnabled(true)
  t.after(()=>setCompareEnabled(false))
  assert.equal(historyDepth(stock),365)
  assert.equal(historyDepth(coin),730)
  const cache={},view={from:now-568*day,to:now-510*day}
  const urls=[]
  const get=url=>{
    urls.push(url)
    return {Data:{Data:points(now-570*day,now-509*day,day).map(([time,close])=>({time:time/1000,close}))}}
  }
  assert(!await backfillHistory(stock,'USD',cache,get,view))
  assert(await backfillHistory(coin,'USD',cache,get,view))
  assert.deepEqual(urls,['https://min-api.cryptocompare.com/data/v2/histoday?fsym=SOL&tsym=USD&limit=732&aggregate=1'])
  assert(getQuote(coin,'USD',cache).series.length>50)
  mergePriceFile(JSON.stringify({currency:'USD',prices:{nvdax:[[now-550*day,42]]}}),cache)
  assert.equal(quote(cache).series[0][1],42)
})

test('one hourly page also serves the next several pans after an app restart',async t=>{
  t.mock.method(Date,'now',()=>now)
  const cache=sparse(),urls=[]
  const get=url=>{urls.push(url);return rangeReply(url)}
  assert(await backfillHistory(stock,'USD',cache,get,{from:now-2*day,to:now-day}))
  const saved=JSON.parse(JSON.stringify(cache))
  for(const n of [5,14,28,47,79]){
    const view={from:now-n*day,to:now-(n-2)*day}
    assert(await backfillHistory(stock,'USD',saved,get,view))
    assert(quote(saved).series.filter(([at])=>at>=view.from&&at<=view.to).length>=47)
  }
  assert.equal(urls.length,1)
  const params=new URL(urls[0]).searchParams
  const length=(+params.get('to')-params.get('from'))*1000/day
  assert(length>=89&&length<=90)
})
test('a short 429 hold is shared and expires independently of empty replies',async t=>{
  let at=now,calls=0
  t.mock.method(Date,'now',()=>at)
  const cache=sparse(),view={from:now-10*day,to:now-9*day}
  const get=url=>{
    if(++calls===1)throw Object.assign(Error('busy'),{status:429,retryAfterMs:3000})
    return rangeReply(url)
  }
  assert(!await backfillHistory(stock,'USD',cache,get,view))
  assert.equal(cache.geckoStatus,429)
  at+=2999
  assert(!await backfillHistory(stock,'USD',cache,get,view,true))
  assert.equal(calls,1)
  at++
  assert(await backfillHistory(stock,'USD',cache,get,view))
  assert.equal(calls,2)
})
test('a large missing span reads the public year as daily prices in one call',async t=>{
  t.mock.method(Date,'now',()=>now)
  const cache={},urls=[]
  const get=url=>{urls.push(url);return rangeReply(url)}
  await backfillHistory(stock,'USD',cache,get,{from:now-190*day,to:now-40*day})
  assert.equal(urls.length,1)
  const first=quote(cache).series[0][0]
  assert(first>=now-365*day&&first<now-364*day)
  assert(quote(cache).series.length>315)
})

test('panning a token-denominated chart shares the USD denominator for the exact range',async t=>{
  t.mock.method(Date,'now',()=>now)
  const cache={},view={from:now-13*day,to:now-9*day},urls=[]
  const get=async url=>{
    urls.push(url)
    const u=new URL(url)
    const from=Number(u.searchParams.get('from'))*1000,to=Number(u.searchParams.get('to'))*1000
    const price=u.pathname.includes('/cosmos/')?4:20
    return {prices:points(from,to).map(([time])=>[time,price])}
  }
  for(const asset of [stock,coin]){
    assert(await backfillHistory(asset,'ATOM',cache,get,view))
    assert.equal(getQuote(asset,'ATOM',cache).price,5)
  }
  assert.equal(urls.length,3)
  assert.equal(urls.filter(url=>url.includes('/cosmos/')).length,1)
  assert.ok(urls.every(url=>url.includes('/range?vs_currency=usd&')))
})
