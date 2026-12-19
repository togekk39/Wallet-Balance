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
    return id===on.mint?'no':'yes'
  },()=>painted.push(feed.view('NVDA').rows.length))
  await feed.refresh('NVDA')
  await feed.refresh('NVDA')
  assert.deepEqual(requests,[['stockTokens','NVDA'],...[x,bp,on].map(q=>['stockTokenRoute',q.mint])])
  assert.deepEqual(feed.view('NVDA').rows.map(q=>q.issuer),['xStocks','Backpack Securities'])
  assert(painted.includes(1))
  assert.equal(feed.view('NVDA').loading,false)
  assert.equal(feed.view('AAPL'),undefined)
})

test('stale results, failed rechecks, malformed replies and invalid tickers cannot display a token',async()=>{
  let response=JSON.stringify([x]),time=10,calls=0
  const feed=stockTokenFeed(async op=>{
    calls++
    return op==='stockTokens'?response:'yes'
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
    return 'yes'
  },()=>{})
  const first=feed.refresh('NVDA')
  await Promise.resolve()
  await feed.refresh('AAPL')
  complete('yes')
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
    return 'yes'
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
