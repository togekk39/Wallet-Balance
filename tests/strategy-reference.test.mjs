import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mints,SOL_MINT} from '../app/src/main/assets/trade-core.js'
import {referencePrice,stockReference} from '../app/src/main/assets/strategy-reference.js'
import {createStrategy,compile,modes} from '../app/src/main/assets/strategy.js'
import {lastStockClose} from '../app/src/main/assets/stock-session.js'

const stock='stock:NVDA',valid=()=>true
const market=(cache={},more={})=>({cache,online:false,assets:[],stocks:[],...more})
const spot=(price,time)=>({spotSource:'CoinGecko',spotChecked:time,observedAt:time,time,series:[[time,price]]})
const draft={template:'spot',assetId:SOL_MINT,usd:'128.5',pct:'5',direction:'below',side:'buy',days:'7',amount:'50',bps:'50'}

test('capture only a fresh USD spot for the selected asset, even with a different display currency',async()=>{
  const time=Date.now()-5000
  const cache={entries:{'TWD:solana':spot(4000,time),'USD:solana':spot(128.5,time),'USD:bitcoin':spot(99999,time)}}
  const reference=await referencePrice(market(cache),SOL_MINT,valid)
  assert.deepEqual(reference,{usd:'128.5',assetId:SOL_MINT,asOf:time,closed:false,source:'CoinGecko'})
  assert.equal(await referencePrice(market(cache),mints[4].id,valid),null)
  assert.equal(await referencePrice(market(cache),mints[5].id,valid),null)
  assert.equal(await referencePrice(null,SOL_MINT,valid),null)
  const now=time+180000 // Editing for a few minutes does not move the fixed baseline.
  const strategy=createStrategy({...draft,reference},now,'test')
  const r=strategy.conditions.reference
  assert.equal(r.asOf,time)
  assert.equal(r.source,'CoinGecko')
  assert.equal(compile(strategy).orders[0].body.triggerPriceUsd,122.075)
  for(const change of [{asOf:now+1},{basis:'cost'},{source:'Yahoo Finance'},{source:'manual'}]){
    const altered=structuredClone(strategy)
    Object.assign(altered.conditions.reference,change)
    assert.equal(compile(altered).mode,modes.X)
  }
  assert.throws(()=>createStrategy({...draft,assetId:mints[3].id,reference},now,'wrong'))
  assert.throws(()=>createStrategy({...draft,reference,usd:'130'},now,'wrong'))
  assert.equal(createStrategy(draft,now,'manual').conditions.reference.source,'manual')
})

test('reject stale, future, zero, unverified, and chart-only prices without loading offline',async()=>{
  const now=Date.now()
  for(const row of [spot(90,now-61000),spot(90,now+60000),spot(0,now),spot(Infinity,now),
      {...spot(80,now),observedAt:null},{...spot(80,now),spotSource:'unknown'},{series:[[now,99]]}]){
    const cache={entries:{'USD:solana':row}}
    assert.equal(await referencePrice(market(cache),SOL_MINT,valid),null)
  }
})

test('authorized quote refresh pins the public ID and mint and formats a plain decimal',async()=>{
  for(const [i,id,price,expected] of [[0,'solana',137.052132164,'137.05213'],
      [3,'jupiter-exchange-solana',0.00000012,'0.00000012'],[4,'wrapped-btc-wormhole',91450.56,'91450.56']]){
    const calls=[],assetId=mints[i].id
    const source=market({}, {online:true,get:async url=>{
      calls.push(url)
      return {[id]:{usd:price,last_updated_at:Math.floor(Date.now()/1000)}}
    }})
    assert.equal(await referencePrice(source,assetId,()=>false),null)
    const quote=await referencePrice(source,assetId,valid)
    assert.equal(quote.usd,expected)
    assert.equal(quote.source,'CoinGecko')
    assert.deepEqual(await referencePrice(source,assetId,valid),quote)
    assert.equal(calls.length,1)
    assert.equal(new URL(calls[0]).searchParams.get('ids'),id)
    assert.equal(new URL(calls[0]).searchParams.get('vs_currencies'),'usd')
  }
  const calls=[]
  const source=market({}, {online:true,assets:[{chain:'solana',mint:'@native',coingecko:'fake'}],
    get:async url=>{calls.push(url);return {[SOL_MINT]:{usdPrice:145.625,blockId:10}}}})
  const quote=await referencePrice(source,SOL_MINT,valid)
  assert.equal(quote.usd,'145.625')
  assert.equal(quote.source,'Jupiter')
  assert.deepEqual(calls,['https://api.jup.ag/price/v3?ids='+SOL_MINT])
})

test('regular session uses the latest trade, then switches to the just-completed close',()=>{
  const close=Date.parse('2026-06-12T20:00:00Z')
  const intraday={time:close-20000,price:205,previous:190}
  assert.equal(stockReference(stock,intraday,close-1).usd,'205')
  assert.equal(stockReference(stock,intraday,close-1).closed,false)
  assert.equal(stockReference(stock,intraday,close),null)
  const q={...intraday,price:208,time:close}
  assert.deepEqual(stockReference(stock,q,close),{assetId:stock,usd:'208',asOf:close,source:'Yahoo Finance',closed:true})
  const monday=Date.parse('2026-06-15T13:30:00Z')
  assert.equal(stockReference(stock,q,monday-1).usd,'208')
  assert.equal(stockReference(stock,q,monday),null)
  for(const patch of [{time:close+1000},{time:close-120000,closed:true,checked:close},{price:0}]){
    assert.equal(stockReference(stock,{...q,...patch},monday-1),null)
  }
  for(const patch of [{time:monday-1000},{time:monday+1000},{delayed:true},{closed:true}]){
    assert.equal(stockReference(stock,{...q,time:monday,...patch},monday),null)
  }
})

test('early closes, holidays and DST follow New York sessions, never an earlier close',async()=>{
  for(const [at,stamp] of [['2026-11-27T18:01:00Z','2026-11-27T18:00:00Z'],
      ['2026-11-26T19:00:00Z','2026-11-25T21:00:00Z'],['2026-03-09T13:29:59Z','2026-03-06T21:00:00Z'],
      ['2026-03-09T21:30:00Z','2026-03-09T20:00:00Z']]){
    const now=Date.parse(at),close=Date.parse(stamp)
    assert.equal(lastStockClose(now),close)
    const q={time:close-1000,checked:close+1000,closed:true,price:250,previous:230}
    assert.equal(stockReference(stock,q,now).usd,'250')
    assert.equal(stockReference(stock,{...q,streamed:true},now),null)
    assert.equal(stockReference(stock,{...q,time:close-86400000},now),null)
  }
  const cache={stocks:{NVDA:{price:80,time:Date.now()}}}
  assert.equal(await referencePrice(market(cache),stock,valid),null)
  assert.throws(()=>createStrategy({...draft,assetId:stock},Date.now(),'preview'))
})

test('refresh reads only regular USD trades for an approved ticker, including a new closing print',async t=>{
  const close=Date.parse('2026-07-06T20:00:00Z')
  let now=close-30000
  t.mock.method(Date,'now',()=>now)
  const calls=[]
  const source=market({}, {online:true,stocks:[stock],get:async url=>{
    calls.push(url)
    const closed=now>=close
    const meta={symbol:'NVDA',currency:'USD',instrumentType:'EQUITY',marketState:closed?'POST':'REGULAR',
      regularMarketTime:Math.min(now,close)/1000,regularMarketPrice:closed?182.5:180,postMarketPrice:190,
      previousClose:170,currentTradingPeriod:{regular:{start:(close-23400000)/1000,end:close/1000}}}
    return {chart:{result:[{meta}]}}
  }})
  assert.equal(await referencePrice(source,'stock:AAPL',valid),null)
  assert.equal((await referencePrice(source,stock,valid)).usd,'180')
  now=close+1000
  const quote=await referencePrice(source,stock,valid)
  assert.equal(quote.usd,'182.5')
  assert.equal(quote.closed,true)
  assert.equal(quote.asOf,close)
  assert.equal(calls.length,2)
  for(const url of calls)assert.equal(new URL(url).pathname,'/v8/finance/chart/NVDA')
})

test('wait for the quote worker, stop on cancellation and keep a failed refresh distinct from success',async()=>{
  let calls=0,active=true
  const source=market({}, {online:true,get:async()=>{calls++;throw Error('offline')}})
  source.ready=Promise.resolve().then(()=>{source.cache.entries={'USD:solana':spot(101,Date.now())}})
  assert.equal((await referencePrice(source,SOL_MINT,valid)).usd,'101')
  assert.equal(calls,0)
  const cancelled=referencePrice(source,SOL_MINT,()=>active,true)
  active=false
  assert.equal(await cancelled,null)
  assert.equal(calls,0)
  assert.equal(await referencePrice(source,SOL_MINT,valid,true),null)
  assert.equal(calls,1)
  assert.equal((await referencePrice(source,SOL_MINT,valid)).usd,'101')
})
