import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {validMint} from '../app/src/main/assets/price-assets.js'
import {tickerPattern} from '../app/src/main/assets/equities.js'
import {stockTokenFeed,routeLifetime} from '../app/src/main/assets/stock-tokens.js'

const {issuers,tickers}=JSON.parse(readFileSync(new URL('../app/src/main/assets/stock-mints.json',import.meta.url)))
const stock=(ticker,tag,liquidity)=>({symbol:ticker+issuers[tag].suffix,mint:tickers[ticker][tag],
  issuer:issuers[tag].name,price:150,liquidity})
const x=stock('NVDA','xstocks',2500000),on=stock('NVDA','ondo',2500),bp=stock('NVDA','backpack',1000000)
const apple=stock('AAPL','xstocks',400000)

test('each pinned Solana mint identifies only one stock and issuer, including the captured Jupiter prices',()=>{
  const seen=new Set()
  for(const [ticker,pins] of Object.entries(tickers)){
    assert.match(ticker,tickerPattern)
    for(const [tag,mint] of Object.entries(pins)){
      assert(issuers[tag].name)
      assert(validMint(mint))
      assert(!seen.has(mint))
      seen.add(mint)
    }
  }
  const prices=JSON.parse(readFileSync(new URL('./fixtures/jupiter-stock.json',import.meta.url)))
  for(const [code,tag] of [['SPCX','xstocks'],['NVDA','xstocks'],['NVDA','ondo']]){
    assert.equal(prices[tickers[code][tag]].stockData.id,tag)
  }
})

test('only explicit route successes appear, highest liquidity first and without duplicate lookups',async()=>{
  const requests=[],painted=[]
  const feed=stockTokenFeed(async(op,id)=>{
    requests.push([op,id])
    if(op==='stockTokens')return JSON.stringify([on,{...apple,liquidity:0},bp,x,x])
    return id===on.mint?'no':id===x.mint?'999500':'980000'
  },()=>painted.push(feed.view('NVDA').rows.length))
  await feed.refresh('NVDA')
  await feed.refresh('NVDA')
  assert.deepEqual(requests,[['stockTokens','NVDA'],...[x,bp,on].map(q=>['stockTokenRoute',q.mint])])
  assert.deepEqual(feed.view('NVDA').rows.map(q=>q.issuer),['xStocks','Backpack Securities'])
  assert.deepEqual(feed.view('NVDA').rows.map(q=>q.lossPct),[0.05,2])
  assert(painted.includes(1))
  assert.equal(feed.view('NVDA').loading,false)
  assert.equal(feed.view('AAPL'),undefined)
})

test('missing liquidity still requires two-way quotes and sorts after reported amounts',async()=>{
  const cibr=stock('CIBR','ondo')
  const requests=[]
  let route='601700'
  const feed=stockTokenFeed(async(op,id)=>{
    if(op==='stockTokens')return JSON.stringify(id==='CIBR'?[cibr]:[{...on,liquidity:undefined},bp,x])
    requests.push(id)
    return route
  },()=>{})
  await feed.refresh('CIBR')
  assert.deepEqual(requests,[cibr.mint])
  assert.equal(feed.view('CIBR').rows[0].symbol,'CIBRon')
  assert.equal(feed.view('CIBR').rows[0].liquidity,undefined)
  assert.equal(feed.view('CIBR').rows[0].returnedUsdc,0.6017)
  assert.equal(feed.view('CIBR').rows[0].lossPct,39.83)
  route='no'
  await feed.refresh('CIBR',true)
  assert.deepEqual(feed.view('CIBR').rows,[])
  route='999500'
  await feed.refresh('NVDA')
  assert.deepEqual(requests,[cibr.mint,cibr.mint,x.mint,bp.mint,on.mint])
  assert.deepEqual(feed.view('NVDA').rows.map(q=>q.mint),[x.mint,bp.mint,on.mint])
})

test('round-trip loss uses raw USDC on every refresh, including small changes, break-even and gains',async()=>{
  let output
  const feed=stockTokenFeed(async op=>op==='stockTokens'?JSON.stringify([x]):output,()=>{})
  for(const [raw,returnedUsdc,lossPct] of [
    ['1',0.000001,99.9999],['999999',0.999999,0.0001],['1000000',1,0],['1000200',1.0002,-0.02]
  ]){
    output=raw
    await feed.refresh('NVDA',true)
    const row=feed.view('NVDA').rows[0]
    assert.equal(row.returnedUsdc,returnedUsdc)
    assert.equal(row.lossPct,lossPct)
  }
  for(output of ['0','-1','0.6','1e6','yes','9007199254740992',601700]){
    await feed.refresh('NVDA',true)
    assert.deepEqual(feed.view('NVDA').rows,[])
    assert.equal(feed.view('NVDA').failed,true)
  }
})

test('stale results, failed rechecks, malformed replies and invalid tickers cannot display a token',async()=>{
  let response=JSON.stringify([x]),time=10,calls=0
  const feed=stockTokenFeed(async op=>{
    calls++
    return op==='stockTokens'?response:'999500'
  },()=>{},()=>time)
  await feed.refresh(x.mint)
  assert.equal(calls,0)
  await feed.refresh('NVDA')
  assert.equal(feed.view('NVDA').rows.length,1)
  time+=routeLifetime
  assert.deepEqual(feed.view('NVDA'),{expired:true,rows:[]})
  await feed.refresh('NVDA')
  response='{}'
  await feed.refresh('NVDA',true)
  assert.equal(feed.view('NVDA').failed,true)
  assert.deepEqual(feed.view('NVDA').rows,[])
})

test('leaving a stock cancels pending route checks and ignores late answers',async()=>{
  let complete
  const sent=[]
  const feed=stockTokenFeed(async(op,id)=>{
    sent.push(id)
    if(op==='stockTokens')return id?JSON.stringify(id==='NVDA'?[x,bp]:[apple]):''
    if(id===x.mint)return new Promise(resolve=>{complete=resolve})
    return '999500'
  },()=>{})
  const first=feed.refresh('NVDA')
  await Promise.resolve()
  await feed.refresh('AAPL')
  complete('601700')
  await first
  assert.deepEqual(sent,['NVDA',x.mint,'','AAPL',apple.mint])
  assert.deepEqual(feed.view('AAPL').rows.map(r=>r.symbol),['AAPLx'])
  feed.stop()
  assert(!feed.view('AAPL'))
})

test('provider cooldown stops further routes and remains in effect across stocks',async()=>{
  let time=0
  const sent=[]
  const feed=stockTokenFeed(async(op,id)=>{
    sent.push(id)
    if(op==='stockTokens')return JSON.stringify(id==='NVDA'?[x,bp,on]:[apple])
    if(id===bp.mint)throw {status:429,retryAfterMs:120000}
    return '999500'
  },()=>{},()=>time)
  await feed.refresh('NVDA')
  assert.deepEqual(feed.view('NVDA').rows.map(r=>r.symbol),['NVDAx'])
  assert.equal(feed.view('NVDA').retry,120000)
  await feed.refresh('AAPL',true)
  assert.deepEqual(sent,['NVDA',x.mint,bp.mint])
  time=120001
  await feed.refresh('AAPL',true)
  assert.equal(feed.view('AAPL').rows.length,1)
})

test('visible stocks share verified and empty results with details until expiry or a forced recheck',async()=>{
  let time=100,liquid=true
  const calls=[]
  const feed=stockTokenFeed(async(op,id)=>{
    calls.push([op,id])
    if(op==='stockTokenRoute')return id===on.mint?'no':'999500'
    if(id==='FTNT')return JSON.stringify([stock('FTNT','xstocks',0)])
    return JSON.stringify(liquid?[x,on]:[on])
  },()=>{},()=>time)
  const visible=new Set(['FTNT','NVDA'])
  feed.checkList(visible)
  feed.checkList(visible)
  assert.equal(calls.length,1)
  await Promise.resolve()
  assert.deepEqual(feed.view('FTNT').rows,[])
  feed.checkList(visible)
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(feed.view('NVDA').rows.map(r=>r.mint),[x.mint])
  await feed.refresh('FTNT')
  await feed.refresh('NVDA')
  assert.deepEqual(calls.map(([,id])=>id),['FTNT','NVDA',x.mint,on.mint])
  assert.equal(feed.checkList(visible),routeLifetime)
  liquid=false
  await feed.refresh('NVDA',true)
  assert.deepEqual(feed.view('NVDA').rows,[])
  time+=routeLifetime
  assert(feed.view('FTNT').expired)
  feed.checkList(visible)
  assert.equal(calls.at(-1)[1],'FTNT')
  await Promise.resolve()
  feed.stop()
  assert.equal(feed.view('FTNT'),undefined)
  assert.equal(feed.view('NVDA'),undefined)
})

test('detail takes priority over visible rows and a delayed list result cannot mark another ticker',async()=>{
  let finish
  const sent=[]
  const feed=stockTokenFeed(async(op,id)=>{
    sent.push(id)
    if(id==='NVDA')return new Promise(resolve=>{finish=resolve})
    if(op==='stockTokens')return id?JSON.stringify([apple]):''
    return '999500'
  },()=>{})
  feed.checkList(new Set(['NVDA','AAPL']))
  await feed.refresh('AAPL')
  finish(JSON.stringify([x]))
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(sent,['NVDA','','AAPL',apple.mint])
  assert(!feed.view('NVDA'))
  assert.equal(feed.view('AAPL').rows.length,1)
})

test('list checks wait for the shared provider cooldown without caching skipped tickers',async()=>{
  let time=0
  const feed=stockTokenFeed(async()=>{throw {status:429,retryAfterMs:90000}},()=>{},()=>time)
  await feed.refresh('NVDA')
  assert.equal(feed.checkList(new Set(['AAPL'])),90000)
  assert(!feed.view('AAPL'))
  time=90001
  feed.checkList(new Set(['AAPL']))
  assert(feed.view('AAPL').loading)
})
