import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import stockTokens from '../app/src/main/assets/vendor/stock-tokens.js'
import {priceTargets,PriceRouter} from '../app/src/main/assets/price-router.js'
import {providerId,spotKey} from '../app/src/main/assets/price-assets.js'
import {liquidityTargets,watchlist} from '../app/src/main/assets/watchlist.js'
import {liquidityInbox,mergeLiquidityReads} from '../app/src/main/assets/liquidity.js'
import {runQuoteUpdate} from '../app/src/main/assets/quote-update.js'
import {tickerPattern} from '../app/src/main/assets/equities.js'

const jupiter=JSON.parse(readFileSync(new URL('fixtures/jupiter-stock.json',import.meta.url)))
const [spcx,nvda,ondo]=Object.keys(jupiter)
const stockList=(...codes)=>({id:'one',name:'Private',stock:codes.map(s=>'stock:'+s),token:[]})
const targets=liquidityTargets(watchlist([],stockList('NVDA')))
const sol=targets.assets.filter(a=>a.chain==='solana')
const tick=(price=100,liquidity=20000,blockId=5)=>({usdPrice:price,liquidity,blockId})

test('the bundled registry contains valid, unambiguous chain identities and exact stock classes',()=>{
  const tickers=Object.keys(stockTokens)
  const all=liquidityTargets(watchlist([],stockList(...tickers)))
  assert.equal(all.covered,tickers.length)
  let count=0
  for(const [ticker,entries] of Object.entries(stockTokens)){
    assert(tickerPattern.test(ticker))
    for(const [issuer,,,arb] of entries){
      assert(['on','x'].includes(issuer))
      count+=arb?3:2
    }
  }
  assert.equal(all.assets.length,count)
  for(const a of all.assets)assert.equal(providerId(a),a.assetId)
  assert.equal(all.tokens.get('USD:solana:'+nvda).symbol,'NVDAx')
  assert.equal(all.tokens.get('USD:solana:'+ondo).instrument.issuer,'Ondo')
  assert.equal(all.tokens.get('USD:solana:'+spcx).instrument.ticker,'SPCX')
  assert(stockTokens['BRK-B'])
})

test('inactive and duplicate lists, approved custom issuers and public tokens share one scan without leaking wallet data',()=>{
  const token=(mint,quoteApproved)=>({id:'solana:'+mint,chain:'solana',mint,symbol:'Custom',quoteApproved,
    qty:420,instrument:{ticker:'TESTZZ',issuer:'Local',ratio:1}})
  const mint='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
  const wallet=[token(mint,true),token(spcx,false),{...token(nvda,true),symbol:'NVDAx',instrument:{ticker:'NVDA',issuer:'xStocks'}}]
  const watch=watchlist(wallet,{mode:'token',active:'one',lists:[
    {...stockList('TESTZZ'),token:['coin:apple-xstock']},
    {...stockList('NVDA','TESTZZ','ZZZZZZ'),id:'two'}]})
  const scan=liquidityTargets(watch)
  assert.equal(scan.stocks,3)
  assert.equal(scan.covered,2)
  assert.equal(scan.tokens.size,targets.tokens.size+1)
  assert(scan.tokens.has('USD:solana:'+mint))
  assert(!scan.tokens.has('USD:solana:'+spcx))
  assert(scan.tokens.has('USD:solana:'+ondo))
  assert(![...scan.tokens.values()].some(t=>t.instrument.ticker==='AAPL'))
  assert(!/Private|TESTZZ|Local|NVDAx|qty/.test(JSON.stringify(scan.assets)))
  for(const d of scan.assets)assert.deepEqual(Object.keys(d),['chain','assetId'])
  assert.equal(watch.catalog.stock.get('stock:NVDA').members.length,1)
  assert.deepEqual(liquidityTargets(watchlist(wallet,{lists:[]})).assets,[])
})

test('one launch request covers a holding and two stock tokens with no extra FX, quote fallback or history',async()=>{
  const assets=[{chain:'solana',assetId:nvda,coingecko:'nvidia-xstock'}]
  const cache={},urls=[],saves=[]
  await runQuoteUpdate({unit:'USD',days:30,assets,liquidity:sol,indices:[]},cache,{
    get:async url=>{urls.push(url);return jupiter},save:()=>saves.push(structuredClone(cache)),report(){}
  })
  assert.equal(urls.length,1)
  assert.deepEqual(new URL(urls[0]).searchParams.get('ids').split(',').sort(),[nvda,ondo].sort())
  assert.deepEqual(Object.keys(cache.spots),['USD:solana:'+nvda])
  const inbox=liquidityInbox(targets,saves.at(-1))
  assert.equal(inbox.checked,2)
  assert.equal(inbox.unread,0)
  assert.deepEqual(inbox.rows,[])
  for(const d of sol)assert.equal(cache.liquidity[spotKey(d,'USD')].everLiquid,true)
  assert.equal(liquidityInbox(liquidityTargets(watchlist([],stockList('SPCX'))),cache).rows.length,0)
})

test('a valid token price and positive liquidity are both required, even with a priced stock, old cache and fallback',async()=>{
  const cache={stocks:{NVDA:{price:500}},spots:{['USD:solana:'+nvda]:{price:100,liquidity:3000,fetchedAt:1}}}
  let now=Date.now(),calls=0
  for(const q of [null,{},tick(0),tick(-1),tick(1,0),tick(1,-2),tick(1,Infinity),tick(1,'500'),
    {usdPrice:80},{stockData:{price:123},liquidity:9000}]){
    const router=new PriceRouter(cache,async url=>{
      if(url.includes('jup.ag'))return {[nvda]:q}
      calls++
      return {'nvidia-xstock':{usd:150,last_updated_at:Math.floor(now/1000)}}
    },{now:()=>now})
    const prices=priceTargets([{chain:'solana',mint:nvda,coingecko:'nvdax',quoteApproved:true}],true)
    await router.refresh({...prices,liquidity:sol},'USD',true)
    assert.equal(liquidityInbox(targets,cache,now).rows.length,0)
    now+=3000
  }
  assert(calls>0)
})

test('an existing market stays silent, even after it dries up, recovers or is removed and re-added',async()=>{
  let cache={},time=Date.now()
  for(const [data,assets] of [[{[nvda]:tick()},sol],[{},sol],[{[nvda]:tick()},sol],
      [{},sol.filter(d=>d.assetId!==nvda)],[{},sol],[{[nvda]:tick()},sol]]){
    time+=6000
    await new PriceRouter(cache,async()=>data,{now:()=>time}).refresh({liquidity:assets},'USD',true)
    cache=JSON.parse(JSON.stringify(cache))
    assert.equal(cache.liquidity['USD:solana:'+nvda].everLiquid,true)
    assert.equal(liquidityInbox(targets,cache,time).unread,0)
    assert.deepEqual(liquidityInbox(targets,cache,time).rows,[])
  }
})

test('network failures and incomplete data cannot make an already liquid token eligible for an alert',async()=>{
  for(const data of [Error('offline'),{error:'429'},null,{message:'Unavailable'},{[nvda]:{usdPrice:150}},
      {[nvda]:tick(20,-1)},{[nvda]:tick(0)},{[nvda]:null}]){
    const cache={}
    let time=Date.now()
    await new PriceRouter(cache,async()=>{
      if(data instanceof Error)throw data
      return data
    },{now:()=>time}).refresh({liquidity:sol},'USD',true)
    assert.equal(cache.liquidity['USD:solana:'+nvda].failed,true)
    time+=65000
    await new PriceRouter(cache,async()=>({[nvda]:tick()}),{now:()=>time}).refresh({liquidity:sol},'USD',true)
    assert.equal(liquidityInbox(targets,cache,time).rows.length,0)
  }
})

test('a failed batch shares safe error details and its original retry deadline until recovery',async()=>{
  const cache={}
  let time=Date.now(),calls=0
  const scan=async()=>{
    await new PriceRouter(cache,async()=>{
      if(!calls++)throw Object.assign(Error('private URL and credential'),{status:429,retryAfterMs:90000})
      return {[nvda]:tick(),[ondo]:tick()}
    },{now:()=>time}).refresh({liquidity:sol},'USD',true)
    return liquidityInbox(targets,JSON.parse(JSON.stringify(cache)),time)
  }
  const first=await scan()
  assert.equal(first.failed,2)
  assert.equal(first.unread,0)
  assert.equal(first.errors.length,1)
  const [{chain,reason,status,at,retry,tokens}]=first.errors
  assert.deepEqual({chain,reason,status,at,retry},{chain:'solana',reason:'http',status:429,at:time,retry:time+90000})
  assert.deepEqual(tokens.map(t=>t.mint).sort(),[nvda,ondo].sort())
  assert.doesNotMatch(JSON.stringify(cache),/private URL|credential/)
  time+=10000
  assert.equal((await scan()).errors[0].retry,retry)
  assert.equal(calls,1)
  time=retry+1
  const recovered=await scan()
  assert.equal(recovered.checked,2)
  assert.deepEqual(recovered.errors,[])
  assert.deepEqual(recovered.rows,[])
})

test('only affected tokens show an error, and a good response clears it without re-arming an alert',async()=>{
  const cache={}
  let time=Date.now()
  async function scan(data){
    time+=10000
    await new PriceRouter(cache,async()=>data,{now:()=>time}).refresh({liquidity:sol},'USD',true)
    return liquidityInbox(targets,cache,time)
  }
  await scan({})
  for(const [invalid,reason] of [[{usdPrice:150},'liquidity'],[tick(0),'price'],[tick(99,1000,-2),'block']]){
    const result=await scan({[nvda]:tick(),[ondo]:invalid})
    assert.equal(result.failed,1)
    assert.equal(result.checked,1)
    assert.equal(result.errors[0].reason,reason)
    assert.deepEqual(result.errors[0].tokens.map(t=>t.mint),[ondo])
    assert.deepEqual(result.rows.map(r=>r.token.mint),[nvda])
    cache.liquidity[result.rows[0].key].read=true
  }
  const recovered=await scan({[nvda]:tick(),[ondo]:tick()})
  assert.deepEqual(recovered.errors,[])
  assert.equal(recovered.unread,1)
  assert.deepEqual(recovered.rows.filter(r=>!r.read).map(r=>r.token.mint),[ondo])
  const legacy=liquidityInbox(targets,{liquidity:{['USD:solana:'+nvda]:{failed:true}}},time)
  assert.equal(legacy.errors[0].tokens[0].mint,nvda)
  assert.equal(legacy.unread,0)
})

test('only the first dry-to-liquid transition alerts, preserving read state across outages and old blocks',async()=>{
  const cache={}
  let now=Date.now()
  async function scan(data){
    now+=65000
    const router=new PriceRouter(cache,async()=>{
      if(data instanceof Error)throw data
      return data
    },{now:()=>now})
    await router.refresh({liquidity:sol},'TWD',true)
    return liquidityInbox(targets,cache,now)
  }
  const baseline=await scan({[nvda]:tick(99,0),[ondo]:tick()})
  assert.equal(baseline.checked,2)
  assert.deepEqual(baseline.rows,[])
  const offline=await scan(Error('network'))
  assert.equal(offline.failed,2)
  assert.equal(offline.errors[0].reason,'network')
  const older=await scan({[nvda]:tick(99,40000,4)})
  assert.equal(older.failed,1)
  assert.equal(older.errors[0].reason,'older')
  assert.deepEqual(older.rows,[])
  const first=await scan({[nvda]:tick(),[ondo]:tick()})
  assert.equal(first.unread,1)
  assert.deepEqual(first.rows.map(row=>row.token.mint),[nvda])
  cache.liquidity[first.rows[0].key].read=true
  assert.equal((await scan({[nvda]:tick(105)})).unread,0)
  const expired=liquidityInbox(targets,cache,now+300001)
  assert(expired.rows[0].stale)
  assert.equal(expired.unread,0)
  for(const bad of [Error('network'),{error:'bad request'},null,{[nvda]:tick(109,3000,2)},{[nvda]:tick(109,0,2)}]){
    const result=await scan(bad)
    assert(result.failed>0)
    assert.equal(result.rows.length,0)
    const recovered=await scan({[nvda]:tick()})
    assert.equal(recovered.unread,0)
    assert.equal(recovered.rows[0].notifiedAt,first.latest)
  }
  assert.equal((await scan({[nvda]:tick(99,0)})).rows.length,0)
  const returned=await scan({[nvda]:tick(),[ondo]:tick()})
  assert.equal(returned.unread,0)
  assert.deepEqual(returned.rows,[])
})

test('reading an early checkpoint does not hide later arrivals',()=>{
  const read={a:{notifiedAt:200,read:true},b:{notifiedAt:50,read:true}}
  const incoming={a:{notifiedAt:200},b:{everLiquid:true},c:{notifiedAt:100}}
  mergeLiquidityReads(read,incoming)
  assert.deepEqual(incoming,{a:{notifiedAt:200,read:true},b:{everLiquid:true},c:{notifiedAt:100}})
})

test('DEX liquidity uses the existing trusted-pair and depth checks separately for identical cross-chain contracts',async()=>{
  const cache={}
  const token=targets.assets.find(a=>a.chain==='arbitrum')
  const eth={chain:'ethereum',assetId:token.assetId}
  const price=(d,liquidity)=>({chainId:d.chain,baseToken:{address:d.assetId},liquidity:{usd:liquidity},
    quoteToken:{address:d.chain==='ethereum'?'0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48':'0xaf88d065e77c8cc2239327c5edb3a432268e5831'},
    pairAddress:'0x'+'1'.repeat(40),priceUsd:'120'})
  let time=Date.now()
  const scan=data=>new PriceRouter(cache,async()=>data,
    {now:()=>time,wait:async ms=>{time+=ms}}).refresh({liquidity:[eth,token]},'USD',true)
  await scan([price(token,30000),price(eth,20000)])
  assert.deepEqual(liquidityInbox(targets,cache,time).rows,[])
  await scan([price(eth,undefined),price(token,30000)])
  const {errors}=liquidityInbox(targets,cache,time)
  assert.equal(errors.length,1)
  assert.equal(errors[0].reason,'liquidity')
  assert.equal(errors[0].chain,'ethereum')
  await scan([price(eth,30000),price(eth,undefined),price(token,30000)])
  const {rows,failed}=liquidityInbox(targets,cache,time)
  assert.equal(failed,0)
  assert.deepEqual(rows.map(r=>r.key),[spotKey(eth,'USD')])
  assert.equal(rows[0].liquidity,30000)
})
