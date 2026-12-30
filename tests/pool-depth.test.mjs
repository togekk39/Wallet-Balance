import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as settle} from 'node:timers/promises'
import {buildPortfolio} from '../app/src/main/assets/portfolio.js'
import {wrapped,usdcDenoms} from '../app/src/main/assets/price-assets.js'
import {stable} from '../app/src/main/assets/chain.js'
import {PriceRouter} from '../app/src/main/assets/price-router.js'
import {poolKey,deepestPools,poolFeed,unconfirmedPool} from '../app/src/main/assets/pool-depth.js'
import {poolView,poolQuote} from '../app/src/main/assets/liquidity-view.js'
import stockTokens from '../app/src/main/assets/vendor/stock-tokens.js'

const sol='solana:'+wrapped.solana
const coin=coingecko=>({publicQuote:true,coingecko})
const token=(chain,mint)=>({chain,mint,quoteApproved:true})
const addr=n=>'0x'+n.toString(16).padStart(40,'0')
const usdc='0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
const eth='ethereum:'+wrapped.ethereum
const evm=(n,usd)=>({chainId:'ethereum',dexId:'uniswap',pairAddress:addr(n),
  baseToken:{address:wrapped.ethereum,symbol:'WETH'},quoteToken:{address:usdc,symbol:'USDC'},
  priceUsd:'2500',liquidity:{usd,base:usd/5000,quote:usd/2}})
const pair={chainId:'solana',dexId:'orca',pairAddress:stable.USDT,baseToken:{address:stable.USDC,symbol:'USDC'},
  quoteToken:{address:wrapped.solana,symbol:'SOL'},liquidity:{usd:25000,base:12500,quote:112.5}}
const osmo={type:2,chain_model:{id:34},liquidity_cap:'13000',liquidity_cap_error:'',
  balances:[{denom:usdcDenoms[0],amount:'7000000000'},{denom:'uosmo',amount:'123456789'}]}

test('token details use exact chain identities, never an issuer, ticker, peg or unknown scan',()=>{
  const scan={chain:'solana',mint:stable.USDC}
  assert.equal(unconfirmedPool(scan,{solana:{addresses:[stable.USDC]}}),'')
  assert.equal(unconfirmedPool(scan,{solana:{addresses:[]}}),'solana:'+stable.USDC)
  assert.equal(poolKey(scan),'')
  assert.equal(poolKey(scan,{solana:{addresses:[]}}),'solana:'+stable.USDC)
  assert.equal(poolKey(scan,{solana:{addresses:[stable.USDC]}}),'')
  for(const [,mint,eth,arb] of stockTokens.NVDA){
    assert.equal(poolKey({chain:'solana',mint},{}),'solana:'+mint)
    assert.equal(poolKey(token('ethereum',eth)),'ethereum:'+eth)
    assert.equal(poolKey({chain:'arbitrum',mint:eth,quoteApproved:arb},{}),arb?'arbitrum:'+eth:'')
  }
  assert.equal(poolKey({chain:'ethereum',mint:addr(7),symbol:'USDC'},{}),'')
  assert.equal(poolKey(coin('solana')),sol)
  assert.equal(poolKey(coin('usd-coin')),'solana:'+stable.USDC)
  assert.equal(poolKey(coin('nvdax')),'solana:'+stockTokens.NVDA.find(row=>row[0]==='x')[1])
  assert.match(poolKey(coin('bitcoin')),/^osmosis:factory\/.+\/allBTC$/)
  assert.equal(poolKey(coin('osmosis')),'osmosis:uosmo')
  assert.equal(poolKey(coin('custom-coin')),'coin:custom-coin')
  assert.equal(poolKey({chain:'ethereum',mint:'@native'}),eth)
  assert.equal(poolKey({chain:'arbitrum',mint:'@native'}),'arbitrum:'+wrapped.arbitrum)
  assert.equal(poolKey(token('ethereum',usdc.toUpperCase())),'ethereum:'+usdc)
  assert.equal(poolKey(token('solana',stable.USDT)),'solana:'+stable.USDT)
  for(const a of [{symbol:'BTC'},coin('coin?bad'),{equity:true,...coin('apple-xstock')},
    {...token('solana',stable.USDC),pegged:true},{chain:'solana',mint:stable.USDT,...coin('bitcoin')},
    token('solana','bad'),token('osmosis','ibc/'+'F'.repeat(64))])assert.equal(poolKey(a),'')
})

test('automatic pool queries respect EVM discovery verification and spam flags',()=>{
  const cfg={ethereum:{addresses:[],tokens:{}}}
  function key(info){
    const details={ethereum:{discovered:{[usdc]:info}}}
    const model=buildPortfolio(cfg,{ethereum:{[usdc]:12}},[],()=>null,'USD',Date.now(),
      {},null,{},new Map(),new Map(),details)
    return poolKey(model.assets.find(a=>a.mint===usdc),cfg)
  }
  assert.equal(key({}),'ethereum:'+usdc)
  assert.equal(key({unverified:true}),'')
  assert.equal(key({spam:true,visible:true}),'')
})

test('DEX matches either side, deduplicates pool IDs and ranks three pools by reported USD',()=>{
  const rows=deepestPools(eth,[evm(1,11),evm(2,22),evm(3,33),evm(4,44),evm(4,44),evm(5,-1),
    {...evm(6,1000),baseToken:{address:addr(7),symbol:'WETH'}},{...evm(7,999),chainId:'arbitrum'},
    {...evm(8,10000),pairAddress:'?'},{...evm(9,91),quoteToken:{address:wrapped.ethereum}},null])
  assert.deepEqual(rows.map(row=>row.usd),[44,33,22])
  assert.deepEqual(rows[0].sides,[{symbol:'WETH',amount:44/5000},{symbol:'USDC',amount:22}])
  const reversed=deepestPools(sol,[pair,evm(1,30),{...pair,chainId:'ethereum'}])
  assert.deepEqual(reversed[0].sides,[{symbol:'SOL',amount:112.5},{symbol:'USDC',amount:12500}])
  assert.equal(deepestPools(sol.toLowerCase(),[pair]).length,0)
  assert.throws(()=>deepestPools(eth,{error:'failed'}),SyntaxError)
})

test('pool rows show missing amounts as unavailable, preserve zero and escape provider labels',()=>{
  const rows=deepestPools(sol,[{...pair,dexId:'<script>',baseToken:{...pair.baseToken,symbol:'<img>'},
    liquidity:{usd:90000,base:-10,quote:0}}])
  assert.deepEqual(rows[0].sides.map(s=>s.amount),[0,null])
  const html=poolView({target:sol,rows},{solana:'Solana'})
  assert.match(html,/未提供/)
  assert.match(html,/90,000.00/)
  assert.doesNotMatch(html,/<script>|<img>/)
  assert.match(poolQuote({source:'Jupiter',liquidity:12000,stale:true}),/Jupiter.*快取.*12,000/)
  assert.equal(poolQuote({fallback:true,liquidity:12000}),'')
})

test('chain price selection carries its own pool reserves, without mixing sibling observations',async()=>{
  const cache={}
  const router=new PriceRouter(cache,async()=>[evm(1,100000),evm(2,250000),{...evm(3,300000),priceUsd:'10'}])
  await router.refresh({assets:[{chain:'ethereum',assetId:'@native'}]},'USD')
  const q=cache.spots['USD:ethereum:@native']
  assert.equal(q.price,2500)
  assert.equal(q.pool.key,addr(2))
  assert.equal(q.pool.usd,q.liquidity)
  assert.match(poolQuote(q),/250,000.*WETH.*125,000/s)
})

test('Osmosis reads registered two-sided AMM balances in display units, excluding order books',()=>{
  const rows=deepestPools('osmosis:uosmo',{data:[osmo,osmo,{...osmo,type:3,chain_model:{id:35}},
    {...osmo,chain_model:{id:37},balances:[...osmo.balances,{denom:'uion',amount:'1'}]},
    {...osmo,chain_model:{id:38},balances:[osmo.balances[1],{denom:'unknown',amount:'1'}]}]})
  assert.deepEqual(rows,[{venue:'#34',key:34,usd:13000,sides:[
    {symbol:'OSMO',amount:123.456789},{symbol:'allUSDC',amount:7000}]}])
})

test('an incomplete pool valuation keeps the reserves and never displays a partial USD total',()=>{
  const [row]=deepestPools('osmosis:uosmo',[{...osmo,liquidity_cap_error:'zero cap for denom'}])
  assert.equal(row.usd,null)
  assert.equal(row.sides[0].amount,123.456789)
  assert.deepEqual(deepestPools('osmosis:uosmo',[{...osmo,liquidity_cap:undefined}]),[row])
  assert.match(poolView({target:'osmosis:uosmo',rows:[row]},{}),/未提供.*OSMO.*123\.45679/s)
  const [dex]=deepestPools(sol,[{...pair,liquidity:{base:98,quote:3}}])
  assert.equal(dex.usd,null)
  assert.equal(dex.sides[1].amount,98)
})

test('public IDs resolve only matching platform records, discarding replies after leaving a detail',async()=>{
  const calls=[]
  let resolve
  const feed=poolFeed(async key=>{
    calls.push(key)
    if(key==='coin:late')return new Promise(done=>{resolve=done})
    if(key==='coin:bad')return {id:'other',platforms:{ethereum:wrapped.ethereum}}
    if(key==='coin:example')return {id:'example',asset_platform_id:'ethereum',platforms:{solana:stable.USDC,ethereum:wrapped.ethereum}}
    return [evm(5,8811)]
  },()=>{})
  feed.watch('coin:late')
  feed.watch('coin:bad')
  await settle()
  assert.equal(feed.snapshot.error,'failed')
  feed.watch('coin:example')
  feed.watch('coin:example')
  await settle()
  assert.equal(feed.snapshot.rows[0].usd,8811)
  resolve({id:'late',platforms:{solana:stable.USDC}})
  await settle()
  assert.deepEqual(calls,['coin:late','coin:bad','coin:example',eth])
  assert.equal(feed.snapshot.target,eth)
})

test('slow pool results cannot repaint other tokens, Retry-After is shared and a refresh recovers',async()=>{
  let time=100000,release,attempts=0
  const feed=poolFeed(async key=>{
    attempts++
    if(attempts===1)return new Promise(done=>{release=done})
    if(attempts===2)throw {status:429,retryAfterMs:24000}
    return [pair]
  },()=>{},()=>time)
  feed.watch(sol)
  feed.watch(eth)
  await settle()
  release([pair])
  await settle()
  assert.equal(feed.snapshot.key,eth)
  assert.equal(feed.snapshot.rows,undefined)
  feed.watch(sol)
  await settle()
  assert.equal(attempts,2)
  assert.equal(feed.snapshot.retry,time+24000)
  time+=24000
  await feed.refresh()
  assert.equal(feed.snapshot.rows[0].usd,25000)
  feed.watch(null)
  assert.equal(feed.snapshot,null)
})

test('Osmosis directory reuse never sends the denom and explicit refresh bypasses the short cache',async()=>{
  const calls=[]
  const feed=poolFeed(async key=>{calls.push(key);return [osmo]},()=>{})
  feed.watch('osmosis:uosmo')
  await settle()
  feed.watch('osmosis:'+usdcDenoms[0])
  assert.equal(feed.snapshot.rows[0].sides[0].symbol,'allUSDC')
  await feed.refresh()
  assert.deepEqual(calls,['osmosis','osmosis'])
  feed.clear()
  feed.watch('osmosis:uosmo')
  await settle()
  assert.equal(calls.length,3)
})

test('a missing pool clears the earlier reserves and directory, but a temporary outage keeps them with a warning',async()=>{
  let status=0
  const feed=poolFeed(async()=>{
    if(status)throw {status}
    return [osmo]
  },()=>{})
  feed.watch('osmosis:uosmo')
  await settle()
  status=503
  await feed.refresh()
  assert.match(poolView(feed.snapshot,{}),/HTTP 503.*13,000/s)
  status=404
  await feed.refresh()
  assert.deepEqual(feed.snapshot.rows,[])
  assert.match(poolView(feed.snapshot,{}),/查無對應/)
  assert.doesNotMatch(poolView(feed.snapshot,{}),/13,000/)
  feed.watch('osmosis:'+usdcDenoms[0])
  await settle()
  assert.deepEqual(feed.snapshot.rows,[])
})
