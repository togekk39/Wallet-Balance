import test from 'node:test'
import assert from 'node:assert/strict'
import {canonicalId, getQuote, refreshPrices, refreshHistory, mergePriceFile, setCompareEnabled} from '../app/src/main/assets/quotes.js'

const coin = {symbol:'SOL', coingecko:'solana'}
const stock = {symbol:'NVDAx', coingecko:'nvdax'}
const minute = 60_000
const hour = 60 * minute
const day = 24 * hour
const now = Date.UTC(2025, 5, 11, 12)
const missing = {price:null, change:null, time:null, series:[]}

test('CLI aliases share a price without changing the original YAML fields', async t => {
  t.mock.method(Date,'now',() => now)
  const cache = {}
  const urls = []
  const get = async url => {
    urls.push(url)
    return {
      'nvidia-xstock':{usd:123.45, usd_24h_change:2.75, last_updated_at:now/1000},
      solana:{usd:55, usd_24h_change:0, last_updated_at:now/1000 - 5}
    }
  }
  const assets = [stock, {coingecko:'nvidia-xstock'}, {
    ...coin, symbol:'SECRET_TICKER', endpoint:'https://invalid.test', addresses:['HIDDEN']
  }]
  assert.equal(await refreshPrices(assets,'usd',cache,get), 2)
  assert.equal(await refreshPrices(assets,'USD',cache,get), 2)
  assert.deepEqual(urls, [
    'https://api.coingecko.com/api/v3/simple/price?ids=nvidia-xstock,solana&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true&precision=full'
  ])
  assert.equal(stock.coingecko, 'nvdax')
  assert.equal(canonicalId('  AaPlX  '),'apple-xstock')
  assert.equal(canonicalId('NVDAon'),'nvidia-ondo-tokenized-stock')
  assert.deepEqual(getQuote(stock,'USD',cache),{
    price:123.45, change:2.75, time:now, series:[[now,123.45]]
  })
  assert.equal(getQuote(coin,'USD',cache).change,0)
  assert.equal(getQuote(coin,'USD',cache).time, now - 5000)
  assert.deepEqual(getQuote(stock,'TWD',cache),missing)
})

test('address and URL inputs never enter public market requests', async () => {
  const cache = {}
  const urls = []
  const get = async url => { urls.push(url); return {} }
  const assets = [undefined, null, 123, {}, 'solana&address=123', 's\nol', 'https://evil.test',
    'solana,bitcoin', 'solana#abc', 'sol/../wallet', '__proto__','constructor',
    '11111111111111111111111111111111', '0x' + 'a'.repeat(40),
    'solana-' + 'b'.repeat(42), 'secret1'+'q'.repeat(38), '0x12345678'
  ].map(coingecko => ({symbol:'SOL', coingecko}))
  assert.equal(await refreshPrices(assets,'USD',cache,get),0)
  assert.equal(await refreshPrices([stock],'usd&wallet=1',cache,get),0)
  for (const asset of assets) assert.equal(await refreshHistory(asset,'USD',cache,get),0)
  assert.deepEqual(urls,[])
  assert.deepEqual(cache,{})
})

test('missing or removed CryptoCompare keys skip spot and history requests without blocking CoinGecko',async t=>{
  t.after(()=>setCompareEnabled(false))
  const cache={},urls=[]
  const get=async url=>{urls.push(new URL(url).hostname);return {}}
  for(const enabled of [false,true,false]){
    setCompareEnabled(enabled)
    urls.length=0
    await refreshPrices([coin],'USD',cache,get,true)
    await refreshHistory(coin,'USD',cache,get,1,true)
    const providers=enabled?['api.coingecko.com','min-api.cryptocompare.com']:['api.coingecko.com']
    assert.deepEqual(urls,[...providers,...providers])
    assert.equal(cache.compareStatus,undefined)
  }
})

test('CryptoCompare rejection blocks only its own fallback and retains the last good price',async t=>{
  t.mock.method(Date,'now',()=>now)
  setCompareEnabled(true)
  t.after(()=>setCompareEnabled(false))
  for(const http of [true,false]){
    const cache={},calls=[]
    const get=async url=>{
      calls.push(url)
      if(url.includes('coingecko'))return {}
      if(http)throw Object.assign(Error('private response'),{status:401})
      return {Data:{},Err:{http_status_code:401,message:'private response'}}
    }
    await refreshPrices([coin],'USD',cache,async()=>({solana:{usd:37}}))
    assert.equal(await refreshPrices([coin],'USD',cache,get,true),0)
    assert.equal(cache.compareStatus,401)
    assert.equal(cache.compareRetry,now+hour)
    assert.equal(await refreshHistory(coin,'USD',cache,get,30,true),0)
    assert.equal(calls.filter(url=>url.includes('cryptocompare')).length,1)
    assert.equal(getQuote(coin,'USD',cache).price,37)
    assert(!JSON.stringify(cache).includes('private response'))
    assert.equal(await refreshPrices([coin],'USD',cache,async()=>({solana:{usd:40}}),true),1)
    assert.equal(getQuote(coin,'USD',cache).price,40)
  }
})

test('partial price failures fall back only for unambiguous coin IDs', async t => {
  setCompareEnabled(true)
  t.after(()=>setCompareEnabled(false))
  t.mock.method(Date,'now',() => now)
  const cache = {}
  const urls = []
  const get = async url => {
    urls.push(url)
    if (url.includes('coingecko')) return {solana:{twd:-1}, ethereum:{twd:56000}}
    return {SOL:{TWD:1234.56}}
  }
  assert.equal(await refreshPrices([{...coin, symbol:'IGNORE'}, {coingecko:'ethereum'}, stock], 'TWD',cache,get),2)
  assert.equal(urls[1],'https://min-api.cryptocompare.com/data/pricemulti?fsyms=SOL&tsyms=TWD')
  assert.deepEqual(getQuote(coin,'TWD',cache),{
    price:1234.56,time:now,series:[[now,1234.56]],change:null
  })
  assert.equal(getQuote({coingecko:'ethereum'},'TWD',cache).price,56000)
  assert.deepEqual(getQuote(stock,'TWD',cache),missing)
})

test('stale quote, rate limit and offline mode preserve the last successful quote', async t => {
  let time = now
  t.mock.method(Date,'now',() => time)
  const cache = {}
  const price = ts => ({'nvidia-xstock':{usd:23, last_updated_at:ts/1000}})
  await refreshPrices([stock],'USD',cache,async () => price(now))
  const saved = getQuote(stock,'USD',cache)
  time += 2 * minute
  assert.equal(await refreshPrices([stock],'USD',cache,async () => price(now - minute)),0)
  const calls = []
  const unavailable = async url => { calls.push(url); throw Error('HTTP 429') }
  assert.equal(await refreshPrices([stock],'USD',cache,unavailable),0)
  assert.equal(await refreshHistory(stock,'USD',cache,unavailable),0)
  assert.equal(await refreshPrices([stock],'USD',cache,unavailable,true),0)
  assert.equal(calls.length,1)
  time += 2 * minute
  assert.equal(await refreshHistory(stock,'USD',cache,unavailable),0)
  assert.equal(calls.length,2)
  assert.deepEqual(getQuote(stock,'USD',JSON.parse(JSON.stringify(cache))),saved)
})

test('history is ordered, validated, deduplicated and merged with a parallel spot refresh', async t => {
  t.mock.method(Date,'now',() => now)
  const cache = {}
  const get = async url => {
    assert.equal(url,'https://api.coingecko.com/api/v3/coins/nvidia-xstock/market_chart?vs_currency=usd&days=1')
    await refreshPrices([stock],'USD',cache,async () => ({'nvidia-xstock':{usd:110}}))
    return {prices:[
      [now - hour,95], [now - day,88], [now - 3 * hour,-2], null, [now + hour,900],
      [now - 2 * hour,0], [now - day,100], [now - hour,97], [now - 4 * hour,NaN]
    ]}
  }
  assert.equal(await refreshHistory(stock,'USD',cache,get,1),1)
  const result = getQuote(stock,'USD',cache)
  assert.equal(result.price,110)
  assert.equal(result.time,now)
  assert.ok(Math.abs(result.change - 10) < 1e-10)
  assert.deepEqual(result.series,[[now - day,100],[now - hour,97],[now,110]])
})

test('cache distinguishes chart resolutions, reuses compatible history, updates only recent data', async t => {
  const now=Date.UTC(2025,4,11,12) // April 11 to May 11 spans 30 days.
  let time = now
  t.mock.method(Date,'now',() => time)
  const cache = {}
  const calls = []
  const get = async url => {
    calls.push(new URL(url).searchParams.get('days'))
    const days=Number(calls.at(-1))
    return {prices:[[time - days*day,45],...(days===30?[[time - 29*day,46],[time - 7*day,47]]:[]),[time - hour,50],[time,52]]}
  }
  for (const days of [365,30,7,1,30,1]) await refreshHistory(coin,'USD',cache,get,days)
  assert.deepEqual(calls,['365','30','1'])
  time += day + hour
  const persisted = JSON.parse(JSON.stringify(cache))
  await refreshHistory(coin,'USD',persisted,get,30)
  assert.deepEqual(calls,['365','30','1','2'])
  assert.deepEqual(getQuote(coin,'USD',persisted).series,[
    [now - 365*day,45],[now - 30*day,45],[now - 29*day,46],[now - 7*day,47],[now - day,45],[now - day + hour,45],
    [now - hour,50],[now,52],[now + day,50],[now + day + hour,52]
  ])
  assert.equal(await refreshHistory(coin,'EUR',persisted,get,30),1)
  assert.equal(calls.at(-1),'30')
})

test('CryptoCompare fallback timestamps closes at the end of the candle', async t => {
  setCompareEnabled(true)
  t.after(()=>setCompareEnabled(false))
  t.mock.method(Date,'now',() => now)
  const cache = {}
  const urls = []
  const get = async url => {
    urls.push(url)
    if (url.includes('coingecko')) throw Error('offline')
    return {Data:{Data:[{time:(now - hour)/1000,close:100},{time:now/1000,close:101}]}}
  }
  assert.equal(await refreshHistory(coin,'USD',cache,get,30),1)
  assert.equal(urls[1],'https://min-api.cryptocompare.com/data/v2/histohour?fsym=SOL&tsym=USD&limit=720&aggregate=1')
  assert.deepEqual(getQuote(coin,'USD',cache).series,[[now,101]])
})

test('limits memory per chart and bounds the number of cached currency pairs', async t => {
  t.mock.method(Date,'now',() => now)
  const cache = {}
  const prices = Array.from({length:110000},(_,i) => [now - 5 * minute * i,100 + i])
  await refreshHistory(coin,'USD',cache,async () => ({prices}),365)
  const result = getQuote(coin,'USD',cache)
  assert.ok(result.series.length < 1250)
  assert.equal(result.time,now)
  assert.ok(result.series[0][0] >= now - 732 * day)
  const assets = Array.from({length:150},(_,i) => ({coingecko:'coin-' + i}))
  const get = async url => {
    const ids = new URL(url).searchParams.get('ids').split(',')
    assert.ok(ids.length <= 24)
    return Object.fromEntries(ids.map(id => [id,{usd:2}]))
  }
  await refreshPrices(assets,'USD',cache,get)
  assert.equal(Object.keys(cache.entries).length,128)
  assert.equal(getQuote(assets.at(-1),'USD',cache).price,2)
})

test('import local prices atomically, honoring aliases and keeping previous samples', async t => {
  t.mock.method(Date,'now',() => now)
  const cache = {}
  await refreshPrices([stock],'USD',cache,async () => ({
    'nvidia-xstock':{usd:104, usd_24h_change:9.5}
  }))
  const raw = prices => JSON.stringify({currency:'USD',prices})
  const valid = {nvdax:[[now,120],[now-day,100]], solana:[[now - hour,50]]}
  assert.equal(mergePriceFile('\uFEFF'+raw(valid), cache),2)
  assert.equal(mergePriceFile(raw(valid), cache),2)
  assert.deepEqual(getQuote(stock,'USD',cache).series,[[now-day,100],[now,120]])
  assert.equal(getQuote(coin,'USD',cache).price,50)
  assert.ok(Math.abs(getQuote(stock,'USD',cache).change - 20) < 1e-9)
  assert.deepEqual(getQuote(coin,'EUR',cache),missing)
  const copy = JSON.stringify(cache)
  for (const bad of ['{', 'null', '{}', raw({}), raw({...valid,'nvidia-xstock':[[now,9]]}),
    raw({solana:[[now,123]], ['0x'+'a'.repeat(40)]:[[now,7]]}),
    ...[[], [[now,0]], [[now,'5']], [[now/1000,10]], [[now+hour,1]], [[now-day*733,5]]]
      .map(rows => raw({solana:[[now,123]],nvdax:rows}))]) {
    assert.throws(() => mergePriceFile(bad,cache))
    assert.equal(JSON.stringify(cache),copy)
  }
})

test('bundled JSON example can be imported at its observation date', async t => {
  const {readFile} = await import('node:fs/promises')
  const text = await readFile(new URL('../examples/prices.json',import.meta.url),'utf8')
  t.mock.method(Date,'now',() => 1797375156000)
  const cache = {}
  assert.equal(mergePriceFile(text,cache),1)
  assert.equal(getQuote(stock,'USD',cache).series.length,6)
})

test('an old successful annual timestamp with only short history triggers a full backfill',async t=>{
  t.mock.method(Date,'now',()=>now)
  const cache={entries:{'USD:nvidia-xstock':{
    history:{365:now-minute},series:[[now-hour,22],[now,23]]
  }}}
  const calls=[]
  const get=async url=>{
    calls.push(new URL(url).searchParams.get('days'))
    return {prices:[[now-365*day,12],[now,23]]}
  }
  await refreshHistory(stock,'USD',cache,get,365)
  await refreshHistory(stock,'USD',cache,get,365)
  assert.deepEqual(calls,['365'])
  assert.deepEqual(getQuote(stock,'USD',cache).series,[[now-365*day,12],[now-hour,22],[now,23]])
})

test('manual history retry can refill a short response but respects the provider holdoff',async t=>{
  let time=now
  t.mock.method(Date,'now',()=>time)
  const cache={}
  let calls=0
  const get=async()=>{
    if(++calls===1)return {prices:[[now-hour,30],[now,33]]}
    if(calls===2)throw Object.assign(Error('limited'),{status:429,retryAfterMs:3*minute})
    return {prices:[[now-365*day,25],[now,33]]}
  }
  await refreshHistory(stock,'USD',cache,get,365)
  await refreshHistory(stock,'USD',cache,get,365,true)
  time+=2*minute
  await refreshHistory(stock,'USD',cache,get,365,true)
  assert.equal(calls,2)
  assert.equal(getQuote(stock,'USD',cache).series.length,2)
  time+=minute
  await refreshHistory(stock,'USD',cache,get,365,true)
  assert.equal(calls,3)
  assert.equal(getQuote(stock,'USD',cache).series[0][1],25)
})

test('an isolated old point and many prices since midnight cannot satisfy a rolling week',async t=>{
  t.mock.method(Date,'now',()=>now)
  const cache={entries:{'USD:solana':{history:{7:now-minute},
    series:[[now-90*day,20],[now-5*hour,99],[now-hour,100]]}}}
  const calls=[]
  const get=async url=>{
    const n=Number(new URL(url).searchParams.get('days'))
    calls.push(n)
    return {prices:n===8?[[now-7*day-1000,50],[now-3*day,70]]:[[now-5*hour,99],[now,110]]}
  }
  await refreshHistory(coin,'USD',cache,get,7)
  await refreshHistory(coin,'USD',cache,get,7)
  assert.deepEqual(calls,[7,8])
  assert.deepEqual(getQuote(coin,'USD',cache).series.map(r=>r[1]),[20,50,70,99,100,110])
})
test('padded retry and fallback cannot mark a partial response complete or replace a recent price',async t=>{
  setCompareEnabled(true)
  t.after(()=>setCompareEnabled(false))
  t.mock.method(Date,'now',()=>now)
  const cache={},calls=[]
  const get=async url=>{
    calls.push(url)
    return url.includes('coingecko')?{prices:[[now-hour,20],[now,21]]}:
      {Data:{Data:[{time:(now-2*hour)/1000,close:500}]}}
  }
  await refreshHistory(coin,'USD',cache,get,1)
  await refreshHistory(coin,'USD',cache,get,1)
  assert.equal(calls.length,3)
  assert(!cache.entries['USD:solana'].history[1])
  assert.equal(getQuote(coin,'USD',cache).series[0][1],20)
})
test('samples in the same price bucket on opposite sides of a rolling cutoff both survive',async t=>{
  // Calendar presets keep local clock time even across a daylight-saving change.
  const at=new Date(2025,5,11,12,2).getTime()
  const month=new Date(2025,4,11,12,2).getTime()
  const quarter=new Date(2025,2,11,12,2).getTime()
  t.mock.method(Date,'now',()=>at)
  for(const days of [1,7,30,90]){
    const start=days===90?quarter:days===30?month:at-days*day
    const length=Math.ceil((at-start)/day)
    const cache={},calls=[]
    await refreshHistory(stock,'USD',cache,async url=>{
      const n=Number(new URL(url).searchParams.get('days'))
      calls.push(n)
      return {prices:n===days?[[start+minute,31],[at,32]]:[[start-minute,30],[at,32]]}
    },days)
    assert.deepEqual(calls,[days,length+1])
    assert.deepEqual(getQuote(stock,'USD',cache).series,[[start-minute,30],[start+minute,31],[at,32]])
  }
})

test('a broad portfolio history is shared across month and week without losing the day resolution',async t=>{
  const stamp=Date.UTC(2026,3,30,12)
  t.mock.method(Date,'now',()=>stamp)
  const cache={},calls=[]
  const get=async url=>{
    const days=Number(new URL(url).searchParams.get('days'))
    calls.push(days)
    const step=days===1?5*minute:hour
    return {prices:Array.from({length:days*day/step+1},(_,i)=>[stamp-days*day+i*step,30+i/100])}
  }
  for(const span of [30,7,30,90,1,7])await refreshHistory(stock,'USD',cache,get,span,false,true)
  assert.deepEqual(calls,[90,1])
  assert(getQuote(stock,'USD',cache).series.length>2200)
})

test('a 92-day calendar quarter reuses the hourly page and fetches the annual page once',async t=>{
  const stamp=Date.UTC(2026,9,14,6,35)
  t.mock.method(Date,'now',()=>stamp)
  const cache={},calls=[]
  const get=async url=>{
    const days=Number(new URL(url).searchParams.get('days'))
    calls.push(days)
    const step=days>90?day:hour
    return {prices:Array.from({length:days*day/step+1},(_,i)=>[stamp-days*day+i*step,100+i/100])}
  }
  for(const span of [30,7,90,365,30])await refreshHistory(stock,'USD',cache,get,span,false,true)
  assert.deepEqual(calls,[90,365])
  assert(getQuote(stock,'USD',cache).series.length>2400)
})

test('token units use USD cross rates and relative returns within the native ID limit',async t=>{
  t.mock.method(Date,'now',()=>now)
  for(const [unit,id] of Object.entries({TIA:'celestia',SOL:'solana',ATOM:'cosmos',OSMO:'osmosis'})){
    const cache={}, urls=[]
    const get=async url=>{
      urls.push(url)
      const params=new URL(url).searchParams
      assert.equal(params.get('vs_currencies'),unit==='SOL'?'sol,usd':'usd')
      const ids=params.get('ids').split(',')
      assert.ok(ids.length<=24&&ids.includes(id))
      return Object.fromEntries(ids.map(key=>[key,{usd:key===id?5:20,
        usd_24h_change:key===id?10:21,last_updated_at:now/1000}]))
    }
    const batch=[stock,...Array.from({length:23},(_,i)=>({coingecko:'asset-'+i})),{coingecko:id}]
    assert.equal(await refreshPrices(batch,unit,cache,get),25)
    assert.equal(urls.length,2)
    assert.equal(getQuote(stock,unit,cache).price,4)
    assert.equal(getQuote(stock,unit,cache).change,10)
    assert.equal(getQuote(stock,'USD',cache).price,20)
    assert.equal(getQuote({coingecko:id},unit,cache).price,1)
  }
})

test('token history matches nearby USD observations and skips gaps',async t=>{
  t.mock.method(Date,'now',()=>now)
  const cache={}
  const get=async url=>url.includes('/coins/cosmos/')?
    {prices:[[now-day,2],[now,5]]}:
    {prices:[[now-day,10],[now-hour,12],[now-minute,15]]}
  await refreshHistory(stock,'ATOM',cache,get,1)
  assert.deepEqual(getQuote(stock,'ATOM',cache).series,[[now-day,5],[now-minute,3]])
})

test('missing local prices reuse USD and a measured exchange rate without overwriting direct prices',async t=>{
  t.mock.method(Date,'now',()=>now)
  const cache={},calls=[]
  const get=async url=>{
    calls.push(url)
    const item={last_updated_at:now/1000}
    if(url.includes('ids=usd-coin'))return {'usd-coin':{...item,usd:0.98,eur:0.882,usd_24h_change:0,eur_24h_change:10}}
    return {solana:{...item,usd:30,eur:28},'nvidia-xstock':{...item,usd:120,usd_24h_change:10}}
  }
  assert.equal(await refreshPrices([coin,stock],'EUR',cache,get),2)
  assert.equal(calls.length,2)
  assert.equal(getQuote(stock,'USD',cache).price,120)
  assert.equal(getQuote(stock,'EUR',cache).price,108)
  assert.ok(Math.abs(getQuote(stock,'EUR',cache).change-21)<1e-8)
  assert.equal(getQuote(coin,'EUR',cache).price,28)
})

test('an unsupported YML currency pair retries USD and prices the known denominator',async t=>{
  t.mock.method(Date,'now',()=>now)
  const cache={}
  const get=async url=>{
    if(url.includes('vs_currencies=btc,usd'))throw Error('HTTP 400')
    if(url.includes('vs_currencies=usd&'))return url.includes('bitcoin')?
      {bitcoin:{usd:60000,last_updated_at:now/1000}}:{'nvidia-xstock':{usd:120,last_updated_at:now/1000}}
    return {}
  }
  assert.equal(await refreshPrices([stock],'BTC',cache,get),1)
  assert.equal(getQuote(stock,'BTC',cache).price,0.002)
})

test('unavailable or stale conversion data never relabels a USD quote',async t=>{
  t.mock.method(Date,'now',()=>now)
  for(const ref of [undefined,0,5]){
    const cache={}
    await refreshPrices([stock],'TIA',cache,async()=>({'nvidia-xstock':{usd:25,last_updated_at:now/1000},
      celestia:{usd:ref,last_updated_at:now/1000-901}}))
    assert.equal(getQuote(stock,'TIA',cache).price,null)
    assert.equal(getQuote(stock,'USD',cache).price,25)
  }
})

test('missing EUR history crosses each USD observation using contemporaneous USDC pairs',async t=>{
  t.mock.method(Date,'now',()=>now)
  const cache={}
  const get=async url=>{
    const eur=url.includes('vs_currency=eur')
    const values=url.includes('/usd-coin/')?(eur?[0.8,0.9]:[1,1]):eur?[]:[10,20]
    return {prices:values.map((v,i)=>[now-day+i*day,v])}
  }
  await refreshHistory(stock,'EUR',cache,get,1)
  assert.deepEqual(getQuote(stock,'EUR',cache).series,[[now-day,8],[now,18]])
})

test('CryptoCompare can cross two USD prices and matching candle closes when the pair is missing',async t=>{
  setCompareEnabled(true)
  t.after(()=>setCompareEnabled(false))
  t.mock.method(Date,'now',()=>now)
  const cache={}
  const get=async url=>{
    if(!url.includes('cryptocompare')||!url.includes('=USD'))return {}
    if(url.includes('pricemulti'))return {SOL:{USD:100},ATOM:{USD:5}}
    const base=url.includes('fsym=ATOM')
    return {Data:{Data:[{time:(now-day-hour)/1000,close:base?4:40},{time:(now-hour)/1000,close:base?5:100}]}}
  }
  await refreshPrices([coin],'ATOM',cache,get)
  assert.equal(getQuote(coin,'ATOM',cache).price,20)
  await refreshHistory(coin,'ATOM',cache,get,1)
  assert.deepEqual(getQuote(coin,'ATOM',cache).series,[[now-day,10],[now,20]])
})

test('during a 429 the five units retain a full month from paired histories, including after reload', async t=>{
  t.mock.method(Date,'now',()=>now)
  const page=price=>({series:Array.from({length:2161},(_,i)=>[now-(2160-i)*hour,price+i/10000]),
    focus:{from:now-90*day,to:now}})
  for(const [code,base] of Object.entries({EUR:'usd-coin',SOL:'solana',ATOM:'cosmos',TIA:'celestia',OSMO:'osmosis'})){
    const entries={'USD:nvidia-xstock':page(120),['USD:'+base]:page(code==='EUR'?1:4),
      [code+':nvidia-xstock']:{time:now,spotChecked:now,series:[[now,42]]}}
    if(code==='EUR')entries['EUR:usd-coin']=page(.9)
    const cache={entries,geckoRetry:now+minute,geckoStatus:429}
    const original=JSON.stringify(cache)
    let calls=0
    const get=async()=>{calls++;return {}}
    const fromDisk=getQuote(stock,code,cache,'offline')
    assert.equal(fromDisk.series.length,2161)
    assert.equal(JSON.stringify(cache),original)
    await refreshHistory(stock,code,cache,get,30,false,true)
    const q=getQuote(stock,code,JSON.parse(JSON.stringify(cache)))
    assert.equal(calls,0)
    assert.equal(q.price,42)
    assert.equal(q.series.length,2161)
    const expected=code==='EUR'?120*.9:120/4
    assert.equal(q.series[0][1],expected)
    assert.equal(q.series.at(-1)[0],now)
    assert.notEqual(q.series[1][1],expected)
  }
})

test('SOL uses the direct CoinGecko pair when present, including historical points',async t=>{
  t.mock.method(Date,'now',()=>now)
  const cache={},urls=[]
  const prices=Array.from({length:25},(_,i)=>[now-day+i*hour,2+i/24])
  const get=async url=>{
    urls.push(url)
    return url.includes('simple/price')?{'nvidia-xstock':{sol:3,usd:120,last_updated_at:now/1000},
      solana:{usd:30,last_updated_at:now/1000}}:{prices}
  }
  await refreshPrices([stock],'SOL',cache,get)
  assert.equal(getQuote(stock,'SOL',cache).price,3)
  await refreshHistory(stock,'SOL',cache,get,1)
  assert.equal(urls.length,2)
  assert.match(urls[0],/vs_currencies=sol,usd&/)
  assert.match(urls[1],/market_chart\?vs_currency=sol&days=1/)
  assert.deepEqual(getQuote(stock,'SOL',cache).series,prices)
})

test('a partial SOL chart uses paired USD data just for the missing hours',async t=>{
  t.mock.method(Date,'now',()=>now)
  const cache={}
  const get=async url=>{
    if(url.includes('vs_currency=sol'))return {prices:[[now-day,3],[now-23*hour,3.1],[now-hour,3.2],[now,3.3]]}
    const price=url.includes('/solana/')?30:120
    return {prices:Array.from({length:25},(_,i)=>[now-day+i*hour,price])}
  }
  await refreshHistory(stock,'SOL',cache,get,1)
  assert.deepEqual(getQuote(stock,'SOL',cache).series.map(p=>p[1]),[3,3.1,...Array(21).fill(4),3.2,3.3])
})

test('a throttled USD request resumes from the saved denominator and reuses the asset across units',async t=>{
  let at=now
  t.mock.method(Date,'now',()=>at)
  const calls=[]
  const get=async url=>{
    const id=new URL(url).pathname.split('/')[4]
    calls.push(id)
    if(calls.length===2)throw Object.assign(Error('429'),{status:429,retryAfterMs:minute})
    const price=id==='nvidia-xstock'?120:id==='cosmos'?4:8
    return {prices:Array.from({length:2161},(_,i)=>[now-(2160-i)*hour,price])}
  }
  let cache={}
  assert.equal(await refreshHistory(stock,'ATOM',cache,get,30,false,true),0)
  assert.equal(getQuote(stock,'ATOM',cache).price,null)
  cache=JSON.parse(JSON.stringify(cache))
  at+=minute
  await refreshHistory(stock,'ATOM',cache,get,30,false,true)
  await refreshHistory(stock,'TIA',cache,get,30,false,true)
  assert.equal(getQuote(stock,'ATOM',cache).price,30)
  assert.equal(getQuote(stock,'TIA',cache).price,15)
  assert.deepEqual(calls,['cosmos','nvidia-xstock','nvidia-xstock','celestia'])
})

test('a pair of endpoints cannot hide an interior gap or overrule a direct observation',async t=>{
  t.mock.method(Date,'now',()=>now)
  const page=value=>({series:Array.from({length:25},(_,i)=>[now-day+i*hour,value])})
  const cache={entries:{'USD:nvidia-xstock':page(120),'USD:cosmos':page(4),
    'ATOM:nvidia-xstock':{history:{1:now},series:[[now-day,28],[now,31]]}}}
  const q=getQuote(stock,'ATOM',cache)
  assert.equal(q.series.length,25)
  assert.equal(q.series[0][1],28)
  assert.equal(q.series.at(-1)[1],31)
  assert.deepEqual(q.series.find(([t])=>t===now-12*hour),[now-12*hour,30])
  let calls=0
  await refreshHistory(stock,'ATOM',cache,async url=>{
    calls++
    return {prices:page(url.includes('cosmos')?4:120).series}
  },1)
  assert.equal(calls,2)
})
