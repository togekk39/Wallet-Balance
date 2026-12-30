import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildPortfolio,archivedPrice} from '../app/src/main/assets/portfolio.js'
import {parseConfig} from '../app/src/main/assets/config.js'
import {closedWindows,fillClosedHistory} from '../app/src/main/assets/closed-history.js'
import {closedKey,getQuote,historicalPriceIds} from '../app/src/main/assets/quotes.js'
import {usesDirectPrice} from '../app/src/main/assets/price-assets.js'

const hour=3600000,day=24*hour,now=Math.floor(Date.now()/hour)*hour
const mint='1'.repeat(31)+'2',pool='1'.repeat(31)+'3',owner='1'.repeat(31)+'4'
const buy=now-6*day,sale=buy+8*hour
const event=(time,delta,id=mint)=>({time,signature:'private'+time,owner,deltas:{[id]:delta}})
const trades=[event(buy,10),event(sale,-10)]
const config={solana:{addresses:[owner]},include_spl:true}
const model=(cache={},rows=trades,cfg=config,holdings={solana:{}},removed=[],unit='USD')=>
  buildPortfolio(cfg,holdings,rows,(a,c)=>getQuote(a,c,cache),unit,now,{},null,{},new Map(),historicalPriceIds(cache,removed))
const windows=(...args)=>closedWindows(model(...args).closedHistory,now)
const venue=(side='base',address=pool,token=mint,reserve=100)=>({
  id:'solana_'+address,attributes:{address,reserve_in_usd:String(reserve)},
  relationships:{[side+'_token']:{data:{id:'solana_'+token}}}
})
const candles=(...rows)=>({data:{attributes:{ohlcv_list:rows}}})
const candle=(t,p)=>[t/1000,p,p+2,p-1,p+1,100]

test('a removed mint uses the exact contract for each reconciled holding period, even without any previous prices',async()=>{
  const rows=[...trades,trades[0],event(buy+3*day,4),event(sale+3*day,-4)]
  const cache={},jobs=windows(cache,rows)
  assert.deepEqual(jobs.map(({from,to})=>[from,to]),[[buy+3*day,sale+3*day],[buy,sale]])
  const calls=[]
  assert(await fillClosedHistory(jobs,'USD',cache,async url=>{
    calls.push(url)
    const from=Number(new URL(url).searchParams.get('from'))*1000
    return {prices:[[from-1,1],[from,5],[from+hour,6],[from+8*hour,1000],[now,2000]]}
  }))
  assert.deepEqual(calls,jobs.map(({from,to})=>'https://api.coingecko.com/api/v3/coins/solana/contract/'+mint+
    '/market_chart/range?vs_currency=usd&from='+from/1000+'&to='+to/1000))
  const saved=JSON.parse(JSON.stringify(cache))
  const {assets,total}=model(saved,rows)
  assert.equal(assets.some(a=>a.mint===mint),false)
  assert.equal(total.value,0)
  assert.deepEqual(total.valueSeries,[[buy,50],[buy+hour,60],[sale,0],[buy+3*day,20],[buy+3*day+hour,24],[sale+3*day,0]])
  assert.deepEqual(windows(saved,rows),[])
  const token={chain:'solana',mint,qty:0}
  assert.equal(getQuote(token,'USD',saved).price,null)
  assert.deepEqual(getQuote({...token,qty:1},'USD',saved).series,[])
  assert.deepEqual(getQuote(token,'TWD',saved).series,[])
  assert.deepEqual(getQuote({...token,coingecko:'other'},'USD',saved).series,[])
  assert(!JSON.stringify(saved).includes(owner))
})

test('unknown balances, incomplete scans, existing holdings, exclusions, native SOL, owners and internal transfers grant no mint',()=>{
  assert.deepEqual(windows({},trades,config,{}),[])
  assert.deepEqual(windows({},trades,{...config,include_spl:false}),[])
  for(const qty of [1,null])assert.deepEqual(windows({},trades,config,{solana:{[mint]:qty}}),[])
  assert.deepEqual(windows({},trades,config,undefined,[[mint,null]]),[])
  assert.deepEqual(windows({},trades,{solana:{addresses:[mint]}}),[])
  for(const id of [owner,'@native','wrong','1'.repeat(32),'Z'.repeat(44)])
    assert.deepEqual(windows({},[event(sale,-1,id)]),[])
  assert.deepEqual(windows({},[trades[1],{...trades[1],owner:'second',deltas:{[mint]:10}}]),[])
  assert.deepEqual(windows({},[trades[0]]),[])
  assert.deepEqual(windows({},[event(buy,20),event(buy+hour,4),event(sale,-4)]).map(x=>x.from),[buy+hour])
})

test('a removed 2 SOL peg still values ten tokens at $2,000 and never uses the wrapper mint or its spot',async()=>{
  const cfg=parseConfig(`include_spl: true
solana:
  addresses: [${owner}]
  tokens:
    ${mint}: {symbol: wrapped, peg: {base: SOL, ratio: 2}}
`)
  const cache={entries:{'USD:solana':{series:[[buy,100],[buy+hour,102]]}},
    spots:{['USD:solana:'+mint]:{assetId:mint,chain:'solana',currency:'USD',coingecko:'wrong',observedAt:buy+hour,price:99}}}
  const before=model(cache,trades,cfg)
  const asset=before.assets.find(a=>a.mint===mint)
  const saved=JSON.parse(JSON.stringify([[mint,archivedPrice(asset)]]))
  assert.deepEqual(saved,[[mint,{coingecko:'solana',multiplier:2,pegged:true}]])
  const after=model(cache,trades,config,undefined,saved)
  assert.equal(after.total.valueSeries[0][1],2000)
  assert.deepEqual(after.total.valueSeries,before.total.valueSeries)
  assert.equal(usesDirectPrice(archivedPrice({...asset,multiplier:1})),false)
  assert.equal(archivedPrice({...asset,excluded:true}),null)
  assert.equal(archivedPrice({...asset,coingecko:null}),null)
  assert.equal(archivedPrice({...asset,pegged:false}),'solana')
  const calls=[],empty={}
  const jobs=windows(empty,trades,config,undefined,saved)
  assert(await fillClosedHistory(jobs,'USD',empty,async url=>{
    calls.push(url)
    return {prices:[[buy,100],[buy+hour,102]]}
  }))
  assert.equal(calls.length,1)
  assert.match(calls[0],/coins\/solana\/market_chart\/range/)
  assert.deepEqual(model(empty,trades,config,undefined,saved).total.valueSeries,before.total.valueSeries)
  const none=[]
  await fillClosedHistory(jobs,'USD',{},async url=>{none.push(url);return {prices:[]}})
  assert.equal(none.length,1)
})

test('a still configured zero balance gets a chart without a fake spot price or duplicate position',async()=>{
  const cfg={solana:{tokens:{[mint]:{symbol:'TEST',coingecko:'example'}}}}
  const cache={}
  assert(await fillClosedHistory(windows(cache,trades,cfg),'USD',cache,async()=>({prices:[[buy,2],[buy+hour,3]]})))
  const view=model(cache,trades,cfg)
  const listed=view.assets.find(a=>a.mint===mint)
  assert.equal(listed.price,null)
  assert.equal(listed.time,null)
  assert.equal(listed.value,0)
  assert.deepEqual(view.total.valueSeries,[[buy,20],[buy+hour,30],[sale,0]])
  assert.deepEqual(windows(cache,trades,cfg),[])
  cache.entries={'USD:example':{series:[[buy,7],[now,11]]}}
  const refreshed=model(cache,trades,cfg)
  assert.equal(refreshed.total.valueSeries[0][1],70)
  assert.equal(refreshed.assets.find(a=>a.mint===mint).price,11)
})

test('GeckoTerminal verifies exact pool membership, side, liquidity, candle timestamps and a missing CoinGecko ID',async()=>{
  const cache={},calls=[]
  const key=closedKey({mint,coingecko:'old-id'},'USD')
  const jobs=windows(cache,trades,config,undefined,[[mint,'old-id']])
  assert(await fillClosedHistory(jobs,'USD',cache,async url=>{
    calls.push(url)
    if(url.includes('/coins/'))throw Object.assign(Error('missing'),{status:404})
    if(url.includes('/tokens/'))return {data:[
      venue('base',pool,owner,50000),{...venue(),id:'solana_'+mint},venue('base',mint,mint,1),venue('quote')
    ]}
    return candles(candle(sale,50),candle(sale-hour,7),[buy/1000,8,2,1,9,90],
      [buy/1000,9,9,9,9,0],candle(buy,4),candle(buy-2*hour,1))
  }))
  assert.equal(calls.length,3)
  assert(calls[0].includes('/coins/old-id/market_chart/range?'))
  const gt='https://api.geckoterminal.com/api/v2/networks/solana'
  assert.equal(calls[1],gt+'/tokens/'+mint+'/pools?page=1')
  assert.equal(calls[2],gt+'/pools/'+pool+'/ohlcv/hour?aggregate=1&before_timestamp='+sale/1000+'&limit=9&currency=usd&token=quote')
  assert.deepEqual(cache.closedPrices[key].series,[[buy,4],[buy+hour,5],[sale-hour,7]])
  assert(!cache.entries)
})

test('fall back only within gaps, with rounded timestamps, and use historical local currency rates',async()=>{
  const rows=[event(buy+12000,10),event(sale-12000,-10)]
  const cache={},calls=[]
  const jobs=windows(cache,rows)
  assert(await fillClosedHistory(jobs,'TWD',cache,async url=>{
    calls.push(url)
    if(url.includes('/contract/'))return {prices:[[buy+4*hour,111]]}
    if(url.includes('/tokens/'))return {data:[venue()]}
    if(url.includes('/ohlcv/'))return candles(candle(buy+hour,3),candle(buy+4*hour,999))
    return {prices:[[buy+hour,url.includes('vs_currency=usd')?2:60],[buy+2*hour,url.includes('vs_currency=usd')?2:62]]}
  }))
  assert(calls[0].endsWith('vs_currency=twd&from='+buy/1000+'&to='+sale/1000))
  assert(calls[2].includes('before_timestamp='+(buy+4*hour)/1000+'&limit=5&currency=usd&token=base'))
  assert.equal(calls.filter(url=>url.includes('/usd-coin/')).length,2)
  assert.deepEqual(cache.closedPrices[closedKey({mint},'TWD')].series,[[buy+hour,90],[buy+2*hour,124],[buy+4*hour,111]])
  assert.equal(model(cache,rows,config,undefined,[],'TWD').total.valueSeries[0][1],900)
})

test('no historical FX means no price, empty responses cool down, and late replies after cancellation are discarded',async()=>{
  const cache={},jobs=windows()
  const calls=[]
  const get=async url=>{
    calls.push(url)
    if(url.includes('/tokens/'))return {data:[venue()]}
    if(url.includes('/ohlcv/'))return candles(candle(buy,2))
    return {prices:[[now,31]]}
  }
  assert.equal(await fillClosedHistory(jobs,'TWD',cache,get),false)
  assert(!cache.closedPrices)
  const count=calls.length
  assert.equal(await fillClosedHistory(jobs,'TWD',cache,get),false)
  assert.equal(calls.length,count)
  let valid=true
  assert.equal(await fillClosedHistory(jobs,'USD',cache,async()=>{
    valid=false
    return {prices:[[buy,1]]}
  },()=>valid),false)
  assert(!cache.closedPrices)
})

test('respect provider cooldowns, avoid alternate pools on 429, and retry once the limit expires',async t=>{
  let clock=Date.now()
  t.mock.method(Date,'now',()=>clock)
  for(const provider of ['gecko','terminal']){
    const cache={},jobs=windows(),calls=[]
    const get=async url=>{
      calls.push(url)
      if(provider==='terminal'&&url.includes('/contract/'))return {prices:[]}
      if(url.includes('/tokens/'))return {data:[venue(),venue('quote',mint)]}
      throw Object.assign(Error('rate'),{status:429,retryAfterMs:30000})
    }
    const start=Date.now()
    assert.equal(await fillClosedHistory(jobs,'USD',cache,get),false)
    assert(cache[provider+'Retry']>=start+30000)
    await fillClosedHistory(jobs,'USD',cache,get)
    assert.equal(calls.length,provider==='gecko'?1:3)
    if(provider==='terminal'){
      const other=windows({},[event(buy,1,pool),event(sale,-1,pool)])
      assert(await fillClosedHistory(other,'USD',cache,async url=>{
        assert(url.includes('/contract/'+pool+'/'))
        return {prices:[[buy,7]]}
      }))
    }
    clock=cache[provider+'Retry']+1
    assert(await fillClosedHistory(jobs,'USD',cache,async()=>({prices:[[buy,3]]})))
  }
})

test('two round trips in the same hour keep independent minute candles and no prices while flat',async()=>{
  const m=60000
  const rows=[event(buy+m,1),event(buy+10*m,-1),event(buy+21*m,2),event(buy+30*m,-2)]
  const cache={}
  await fillClosedHistory(windows(cache,rows),'USD',cache,async url=>{
    if(url.includes('/contract/'))return {prices:[]}
    if(url.includes('/tokens/'))return {data:[venue()]}
    return candles(candle(buy+21*m,7),candle(buy+15*m,90),candle(buy+m,3))
  })
  assert.deepEqual(model(cache,rows).total.valueSeries,[
    [buy+m,3],[buy+2*m,4],[buy+10*m,0],[buy+21*m,14],[buy+22*m,16],[buy+30*m,0]
  ])
  cache.closedPrices[closedKey({mint},'USD')].series.splice(2)
  assert.deepEqual(windows(cache,rows).map(({from,to})=>[from,to]),[[buy+21*m,buy+30*m]])
})

test('short and old holdings use available candle granularity, never an out-of-range contract request',async()=>{
  const rows=[event(buy,10),event(buy+600000,-10),event(now-520*day,1),event(now-440*day,-1)]
  const cache={},calls=[]
  assert(await fillClosedHistory(windows(cache,rows),'USD',cache,async url=>{
    calls.push(url)
    if(url.includes('/contract/'))return {prices:[]}
    if(url.includes('/tokens/'))return {data:[venue()]}
    if(url.includes('/minute?'))return candles(candle(buy+60000,3))
    return candles(candle(now-500*day,5))
  }))
  assert.equal(calls.filter(url=>url.includes('/contract/')).length,1)
  assert(calls[2].includes('/ohlcv/minute?'))
  assert(calls[4].includes('/ohlcv/day?'))
  assert.deepEqual(cache.closedPrices[closedKey({mint},'USD')].series,
    [[now-500*day,5],[now-499*day,6],[buy+60000,3],[buy+120000,4]])
})
