import test from 'node:test'
import assert from 'node:assert/strict'
import {bookKey,parseBook,bookFeed} from '../app/src/main/assets/order-book.js'
import {bookView} from '../app/src/main/assets/order-book-view.js'
import {customQuote} from '../app/src/main/assets/watchlist.js'

const bzx=(symbol,bids,asks)=>({success:true,reload:5000,data:{symbol,bids,asks}})
const kraken=(pair,bids,asks)=>({error:[],result:{[pair]:{bids,asks}}})
const tick=()=>new Promise(resolve=>setImmediate(resolve))

test('stock, xStock and crypto depth use distinct approved identities, never a lookalike or peg',()=>{
  assert.equal(bookKey(customQuote('stock','nvda')),'stock:NVDA')
  assert.equal(bookKey(customQuote('token','nvdax')),'token:NVDAx')
  assert.equal(bookKey({symbol:'SOL',mint:'private',coingecko:'nvidia-xstock'}),'token:NVDAx')
  assert.equal(bookKey({symbol:'SOL',mint:'@native',coingecko:'solana'}),'token:SOL')
  for(const a of [customQuote('token','nvdaon'),{symbol:'SOL'}, {symbol:'BTC',coingecko:'other'},
      {symbol:'NVDAx',instrument:{ticker:'NVDA'}},{symbol:'wSOL',pegged:true,coingecko:'solana'},
      {coingecko:'solana',multiplier:1.04},{equity:true,symbol:'AAPL&wallet=abcd'}])assert.equal(bookKey(a),'')
})

test('BZX reports size before price, closest five levels aggregate same-price orders and exclude trades',()=>{
  const packet=bzx('NVDA',[[100,137.8],[5,137.84],[2,137.82],[12,137.81],[3,137.85],[8,137.83],[6,137.85]],
    [[53,138.3],[100,138.1],[1,138.21],[0,138.09]])
  packet.data.trades=[['08:54:45','97','138.0800']]
  assert.deepEqual(parseBook('stock:NVDA',packet),{
    bids:[[137.85,9],[137.84,5],[137.83,8],[137.82,2],[137.81,12]],asks:[[138.1,100],[138.21,1],[138.3,53]]
  })
  assert.deepEqual(parseBook('stock:BRK-B',bzx('BRK.B',[],[])),{bids:[],asks:[]})
  assert.equal(parseBook('stock:NVDA',{success:false}),null)
})

test('Kraken USD prices and quantities are not reversed and legacy pair keys are checked',()=>{
  for(const [ticker,pair] of [['BTC','XXBTZUSD'],['ETH','XETHZUSD'],['DOGE','XDGUSD'],['USDT','USDTZUSD'],
      ['SOL','SOLUSD'],['NVDAx','NVDAxUSD'],['NVDAx','NVDASPVUSD']]){
    const data=kraken(pair,[['59.93000','32.184',1797677304],['59.92000','269.568',1797677314]],
      [['59.94000','485.612',1797677312]])
    assert.deepEqual(parseBook('token:'+ticker,data),{bids:[[59.93,32.184],[59.92,269.568]],asks:[[59.94,485.612]]})
  }
  assert.equal(parseBook('token:SOL',{error:['EQuery:Unknown asset pair']}),null)
  assert.throws(()=>parseBook('token:SOL',{error:['EAPI:Rate limit exceeded']}),{status:429})
})

test('reject mismatched markets, invalid sides, crossed prices and unsafe or nonsensical levels',()=>{
  assert.throws(()=>parseBook('stock:NVDA',bzx('AAPL',[],[])))
  assert.throws(()=>parseBook('token:NVDAx',kraken('NVDAUSD',[],[])))
  assert.throws(()=>parseBook('token:SOL',kraken('SOLUSD',[[100,2]],[[90,1]])))
  assert.throws(()=>parseBook('token:SOL',kraken('SOLUSD',[],null)))
  const book=parseBook('token:SOL',kraken('SOLUSD',[[0,5],['5',false],['<script>',1],[-1,4],[Infinity,1],
     ['1.2','3.0'],['0x1','1'],[2,-1],[9,0],[' ',1]],[]))
  assert.deepEqual(book,{bids:[[1.2,3]],asks:[]})
  const html=bookView('token:SOL',{book,time:1})
  assert.doesNotMatch(html,/NaN|Infinity|<script>|bookSpread/)
  assert.match(html,/1.20/)
  assert.match(bookView('token:BTC',{book:{bids:[[94650.01,2]],asks:[[94650.02,1]]},time:1}),/0.01 USD/)
})

test('redraw, navigation, late responses and re-opening the same instrument do not mix snapshots',async t=>{
  const pending=[]
  const feed=bookFeed(key=>new Promise(resolve=>pending.push({key,resolve})),()=>{})
  t.after(()=>feed.watch(null))
  feed.watch('stock:NVDA')
  feed.watch('stock:NVDA')
  feed.refresh()
  feed.watch(null)
  feed.watch('token:SOL')
  feed.watch('stock:NVDA')
  assert.deepEqual(pending.map(r=>r.key),['stock:NVDA','token:SOL','stock:NVDA'])
  pending[2].resolve(bzx('NVDA',[[100,12]],[]))
  pending[1].resolve(kraken('SOLUSD',[[30,2]],[]))
  pending[0].resolve(bzx('NVDA',[[30,11]],[]))
  await tick()
  assert.deepEqual(feed.snapshot.book.bids,[[12,100]])
  feed.watch(null)
  assert.equal(feed.snapshot,null)
})

test('a Kraken retry delay survives switching tokens without blocking the stock venue',async t=>{
  const calls=[]
  const feed=bookFeed(async key=>{
    calls.push(key)
    if(key.startsWith('token:'))throw Object.assign(new Error(),{status:429,retryAfterMs:90000})
    return bzx('SPY',[],[])
  },()=>{})
  t.after(()=>feed.watch(null))
  feed.watch('token:BTC')
  await tick()
  const retry=feed.snapshot.retry
  assert(retry>Date.now()+80000)
  feed.watch('token:ETH')
  await feed.refresh()
  assert.equal(feed.snapshot.retry,retry)
  feed.watch('stock:SPY')
  await tick()
  assert.deepEqual(calls,['token:BTC','stock:SPY'])
  assert.deepEqual(feed.snapshot.book,{bids:[],asks:[]})
})

test('only an active detail polls and a provider reload interval slows it down',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const calls=[]
  const feed=bookFeed(async key=>{
    calls.push(key)
    return {...bzx('NVDA',[[100,12]],[]),reload:8000}
  },()=>{})
  feed.watch('stock:NVDA')
  await tick()
  t.mock.timers.tick(7999)
  assert.equal(calls.length,1)
  t.mock.timers.tick(1)
  await tick()
  assert.equal(calls.length,2)
  feed.watch(null)
  t.mock.timers.tick(30000)
  assert.equal(calls.length,2)
})

test('only an unthrottled BZX 403 can switch an active stock to Nasdaq best bid and ask',async t=>{
  const calls=[]
  const packet={data:{symbol:'NVDA',primaryData:{currency:null,bidPrice:'$133.27',bidSize:'1,000',
    askPrice:'$133.29',askSize:'200',volume:'15,000',lastSalePrice:'$134.20'}}}
  const feed=bookFeed(async key=>{
    calls.push(key)
    if(key==='nasdaq:NVDA')return packet
    throw Object.assign(new Error(),{status:403,retryAfterMs:key==='stock:QQQ'?20000:0})
  },()=>{})
  t.after(()=>feed.watch(null))
  feed.watch('stock:AAPL')
  feed.watch(null)
  await tick()
  feed.watch('token:SOL')
  await tick()
  assert.equal(feed.snapshot.error,'failed')
  feed.watch('stock:NVDA')
  await tick()
  assert.deepEqual(feed.snapshot.book,{bids:[[133.27,1000]],asks:[[133.29,200]]})
  assert.match(bookView('stock:NVDA',feed.snapshot),/Nasdaq · L1/)
  assert.throws(()=>parseBook('nasdaq:AAPL',packet))
  packet.data.primaryData.currency='GBP'
  assert.throws(()=>parseBook('nasdaq:NVDA',packet))
  packet.data.primaryData.currency='USD'
  packet.data.primaryData.askSize='N/A'
  await feed.refresh()
  assert.deepEqual(feed.snapshot.book,{bids:[[133.27,1000]],asks:[]})
  feed.watch('stock:QQQ')
  await tick()
  assert(feed.snapshot.retry>Date.now())
  assert.deepEqual(calls,['stock:AAPL','token:SOL','stock:NVDA','nasdaq:NVDA','nasdaq:NVDA','stock:QQQ'])
})
