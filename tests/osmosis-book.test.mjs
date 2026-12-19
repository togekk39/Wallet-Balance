import test from 'node:test'
import assert from 'node:assert/strict'
import {bookMarkets,bookFeed} from '../app/src/main/assets/order-book.js'
import {osmosisMarkets,osmosisKey,osmosisDepth} from '../app/src/main/assets/osmosis-book.js'
import {bookView} from '../app/src/main/assets/order-book-view.js'
import {cosmosDenoms,usdcDenoms} from '../app/src/main/assets/price-assets.js'
import {customQuote} from '../app/src/main/assets/watchlist.js'

const publicToken=id=>customQuote('token',id)
const base=id=>osmosisKey(publicToken(id)).slice(5)
const market=(base='uosmo',pool_id=42,quote=usdcDenoms[0])=>({base,quote,pool_id})
const tick=(tick_id,bid='0',ask='0')=>({tick_id,tick_state:{
  bid_values:{total_amount_of_liquidity:bid,cumulative_total_value:'990000000'},
  ask_values:{total_amount_of_liquidity:ask,cumulative_total_value:'990000000'}
}})
const next=()=>new Promise(resolve=>setImmediate(resolve))

test('Osmosis holdings use their exact registered denom. Public representations are explicit and separate from USD',()=>{
  const native={chain:'osmosis',mint:'@native',coingecko:'osmosis'}
  assert.deepEqual(bookMarkets(native),['osmo:uosmo','token:OSMO'])
  assert.deepEqual(bookMarkets(publicToken('osmosis')),bookMarkets(native))
  assert.deepEqual(bookMarkets(publicToken('bitcoin')),['token:BTC','osmo:'+base('bitcoin')])
  assert.match(base('bitcoin'),/\/alloyed\/allBTC$/)
  assert.deepEqual(bookMarkets({chain:'osmosis',mint:cosmosDenoms.cosmoshub,symbol:'BTC'}),['osmo:'+cosmosDenoms.cosmoshub])
  assert.equal(osmosisKey({chain:'solana',mint:'@native',coingecko:'solana'}),'osmo:'+base('solana'))
  for(const bad of [{...native,mint:'uosmo2'},{...native,mint:usdcDenoms[0]},{...native,pegged:true},
    {...native,multiplier:2},{...native,mint:'factory/osmo1fake/alloyed/allBTC'},publicToken('nvidia-xstock'),
    customQuote('stock','OSMO'),{chain:'solana',mint:'private',coingecko:'osmosis'},
    {chain:'solana',mint:'@native',coingecko:'bitcoin'},{symbol:'OSMO'}]){
    assert.equal(osmosisKey(bad),'')
  }
})

test('canonical pool lookup matches both full denoms, prefers allUSDC, rejects ambiguous pools and unsafe IDs',()=>{
  const noble=market('uosmo',108,usdcDenoms[1]),all=market()
  const fake=market('uosmo',999,'factory/osmo1fake/alloyed/allUSDC')
  for(const rows of [[fake,noble,all],[all,fake,noble]]){
    assert.deepEqual(osmosisMarkets(rows).get('uosmo'),{base:'uosmo',id:42,quote:usdcDenoms[0]})
  }
  assert.equal(osmosisMarkets([noble]).get('uosmo').id,108)
  assert.equal(osmosisMarkets([fake]).size,0)
  for(const rows of [null,{},[],[all,all],[all,market('uion')],[all,market('uosmo',72)],
    [all,noble,market('uosmo',71,usdcDenoms[1])],...[0,-1,1.1,'42&foo',1e10].map(id=>[market('uosmo',id)])]){
    assert.throws(()=>osmosisMarkets(rows))
  }
})

test('best five ticks on each side use remaining liquidity and scale quote deposits into base size',()=>{
  const ticks=[tick(0)]
  for(let n=1;n<=6;n++){
    ticks.push(tick(-n*1000000,String((10-n)*200000)))
    ticks.unshift(tick(n*1000000,'0',String(n*1000000)))
  }
  const book=osmosisDepth(market(),{ticks})
  assert.deepEqual(book.bids,[[.9,2],[.8,2],[.7,2],[.6,2],[.5,2]])
  assert.deepEqual(book.asks,[[2,1],[3,2],[4,3],[5,4],[6,5]])
  assert.equal(book.quote,'allUSDC')
  const html=bookView('osmo:uosmo',{book,time:1})
  assert.match(html,/OSMO \/ allUSDC/)
  assert.match(html,/1\.10 allUSDC/)
  assert.doesNotMatch(html,/Kraken|\bUSD\b|uosmo|factory\//)
})

test('8 and 18 decimal base assets, fractional liquidity, sparse and empty SQS books',()=>{
  const btc=osmosisDepth(market(base('bitcoin')),{ticks:[
    tick(21500000,'45000000'),tick(21742688,'0','100000.5')
  ]})
  assert.deepEqual(btc.bids,[[45000,.001]])
  assert.deepEqual(btc.asks,[[47426.88,.001000005]])
  const eth=osmosisDepth(market(base('ethereum')),{ticks:[
    tick(-81000000,'1699989159'),tick(-80223550,'0','457990289899631287')
  ]})
  assert.deepEqual(eth.bids,[[1000,1.699989159]])
  assert.deepEqual(eth.asks,[[1776.45,.4579902898996313]])
  const single=osmosisDepth(market('uosmo',13,usdcDenoms[1]),{ticks:[tick(0,'0','1234567')]})
  assert.deepEqual(single,{bids:[],asks:[[1,1.234567]],quote:'USDC.n'})
  const html=bookView('osmo:uosmo',{book:single,time:1})
  assert.match(html,/OSMO \/ USDC\.n/)
  assert.doesNotMatch(html,/bookSpread/)
  assert.deepEqual(osmosisDepth(market(),{ticks:[]}),{bids:[],asks:[],quote:'allUSDC'})
})

test('malformed, repeated, crossed and out-of-range SQS data cannot form a partial book',()=>{
  for(const packet of [null,{},{ticks:null},{ticks:[],error:'failed'},{ticks:[{}]},
     {ticks:[tick(0),tick(0,'1')]},{ticks:[tick(1,'1'),tick(-1,'0','1')]},
     ...[tick(-108000001),tick(182402824),tick('1'),tick(.2),tick(0,1),tick(0,'NaN'),
       tick(0,'-1'),tick(0,'1e8'),tick(0,'0',null)].map(row=>({ticks:[row]}))]){
    assert.throws(()=>osmosisDepth(market(),packet))
  }
})

test('directory is cached briefly, pool changes are resolved, and unsupported markets never query another venue',async t=>{
  t.mock.timers.enable({apis:['Date'],now:10000})
  const calls=[]
  let pool=12
  const feed=bookFeed(async key=>{
    calls.push(key)
    return key==='osmo:markets'?[market('uosmo',pool)]:{ticks:[tick(0,'1000000')]}
  },()=>{})
  t.after(()=>feed.watch(null))
  feed.watch('osmo:uosmo')
  await next()
  await feed.refresh()
  feed.watch(osmosisKey(publicToken('cosmos')))
  await next()
  assert.equal(feed.snapshot.error,'unsupported')
  pool=99
  t.mock.timers.tick(600001)
  feed.watch('osmo:uosmo')
  await next()
  assert.deepEqual(calls,['osmo:markets','osmo:12','osmo:12','osmo:markets','osmo:99'])
  assert.deepEqual(feed.snapshot.book.bids,[[1,1]])
})

test('a late directory cannot start a depth request and a late tick response cannot overwrite Kraken',async t=>{
  const calls=[]
  let resolve
  const feed=bookFeed(key=>{
    calls.push(key)
    if(key==='token:OSMO')return {error:[],result:{OSMOUSD:{bids:[[.05,10]],asks:[]}}}
    return new Promise(done=>{resolve=done})
  },()=>{})
  t.after(()=>feed.watch(null))
  feed.watch('osmo:uosmo')
  feed.watch(null)
  resolve([market()])
  await next()
  assert.deepEqual(calls,['osmo:markets'])
  feed.watch('osmo:uosmo')
  resolve([market()])
  await next()
  feed.watch('token:OSMO')
  resolve({ticks:[tick(0,'1000000')]})
  await next()
  assert.deepEqual(calls,['osmo:markets','osmo:markets','osmo:42','token:OSMO'])
  assert.deepEqual(feed.snapshot.book.bids,[[.05,10]])
})

test('Osmosis throttling covers both endpoints and all pools without blocking Kraken',async t=>{
  const calls=[]
  const feed=bookFeed(async key=>{
    calls.push(key)
    if(key==='osmo:markets')return [market(),market('uion',43)]
    if(key==='token:OSMO')return {error:[],result:{OSMOUSD:{bids:[],asks:[]}}}
    throw Object.assign(new Error(),{status:429,retryAfterMs:90000})
  },()=>{})
  t.after(()=>feed.watch(null))
  feed.watch('osmo:uosmo')
  await next()
  feed.watch('osmo:uion')
  assert(feed.snapshot.retry>Date.now()+80000)
  await feed.refresh()
  feed.watch('token:OSMO')
  await next()
  assert.deepEqual(calls,['osmo:markets','osmo:42','token:OSMO'])
})
