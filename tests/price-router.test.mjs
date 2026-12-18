import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {providerId,wrapped,cosmosDenoms,usdcDenoms,spotKey} from '../app/src/main/assets/price-assets.js'
import {PriceRouter,priceTargets,refreshTokens} from '../app/src/main/assets/price-router.js'
import {quotePlan,addedQuotes,runQuoteUpdate} from '../app/src/main/assets/quote-update.js'
import {getQuote,mergePriceFile} from '../app/src/main/assets/quotes.js'
import {buildPortfolio} from '../app/src/main/assets/portfolio.js'
import {parseConfig} from '../app/src/main/assets/config.js'

const usdc='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const address=n=>'0x'+n.toString(16).padStart(40,'0')
const mint=n=>'1'.repeat(30)+'5'+['1','2','3','4','5','6','7','8','9','A','B','C','D','E','F','G'][n>>6]+
  '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[n%58]
const token=(chain,mint,coingecko)=>({chain,mint,coingecko,quoteApproved:true})
const sol=token('solana','@native','solana')
const native=chain=>token(chain,'@native','ethereum')
const stock=token('solana',mint(1),'nvdax')
const ondo=token('solana',mint(2),'nvdaon')
const query=(url,key)=>new URL(url).searchParams.get(key).split(',')
const targets=assets=>priceTargets(assets,true)
const tick=(price,blockId=345)=>({usdPrice:price,liquidity:250000,priceChange24h:0,blockId,createdAt:'2020-01-01T00:00:00Z'})
const pairs={ethereum:'0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',arbitrum:'0xaf88d065e77c8cc2239327c5edb3a432268e5831'}
const pool=(chainId,id,price,n=1,liquidity=50000)=>({
  chainId,baseToken:{address:id},quoteToken:{address:pairs[chainId]},pairAddress:address(n),
  liquidity:{usd:liquidity},priceUsd:String(price),priceChange:{h24:-1.25}
})
const clock=()=>{
  let time=Date.now()
  return {now:()=>time,wait:async ms=>{time+=ms},advance:ms=>{time+=ms}}
}
const quote=(cache,a,unit='USD')=>getQuote(a,unit,cache)
const value=(cache,a,unit='USD')=>cache.spots[spotKey(a,unit)]
const fx=(when,code='twd')=>({'usd-coin':{usd:0.98,[code]:31.36,last_updated_at:Math.floor(when/1000),
  usd_24h_change:0,[code+'_24h_change']:1}})
const plan=(assets,enabled=true)=>quotePlan(assets,'USD',{history:[],basket:true,tickers:new Set()},30,[],null,enabled)

test('startup reconciliation includes new routed assets even without a new CoinGecko ID',()=>{
  const tia=token('tia','@native','celestia')
  const ibc=token('osmosis',cosmosDenoms.tia,'celestia')
  const before=plan([sol,tia,native('ethereum')])
  const after=plan([sol,tia,native('ethereum'),ibc,native('arbitrum')])
  const extra=addedQuotes(before,after)
  assert.deepEqual(extra,{...plan([ibc,native('arbitrum')]),automatic:true})
  assert.deepEqual(extra.ids,[])
  assert.equal(addedQuotes(after,after),null)
  assert.equal(addedQuotes(after,before),null)
})
test('a new stock subscription after sync does not repeat routed spot prices',()=>{
  const before=plan([sol,stock])
  const after={...before,tickers:['NVDA'],charts:[['nvidia-xstock','NVDA']]}
  const extra=addedQuotes(before,after)
  assert(!('assets' in extra))
  assert.deepEqual(extra.ids,[])
  assert.deepEqual(extra.tickers,after.tickers)
  assert.deepEqual(extra.charts,after.charts)
  assert(extra.automatic)
})

test('only explicitly authorized identifiers reach a plan, never an owner or discovered mint',()=>{
  const owner=mint(12),unknown=mint(13)
  const cfg={solana:{addresses:[owner],tokens:{[owner]:{symbol:'OWNER'},[usdc]:{symbol:'U',coingecko:'usd-coin'}}}}
  const model=buildPortfolio(cfg,{solana:{[owner]:55,[unknown]:99,[usdc]:5}},[],()=>null,'USD')
  const enabled=plan(model.assets)
  assert.deepEqual(enabled.assets,[{chain:'solana',assetId:'@native',coingecko:'solana'},
    {chain:'solana',assetId:usdc,coingecko:'usd-coin'}])
  assert(!JSON.stringify(enabled).includes(owner)&&!JSON.stringify(enabled).includes(unknown))
  assert(!JSON.stringify(plan(model.assets,false)).includes(usdc))
  for(const bad of ['1111','0'.repeat(44),'https://example.invalid',usdc+'&x=y','z'.repeat(44)]){
    assert.equal(targets([token('solana',bad)]).assets,undefined)
  }
})
test('Jupiter SOL, Token-2022 xStocks and Ondo stay separate, including timestamps and adjusted units',async()=>{
  const cache={},urls=[],assets=[sol,stock,ondo]
  const job=new PriceRouter(cache,async url=>{
    urls.push(url)
    return {[wrapped.solana]:tick(90),[stock.mint]:{...tick(100),
      scaledUiConfig:{multiplier:2,usdPricePrescaled:200},stockData:{price:123}},[ondo.mint]:tick(110)}
  })
  assert.equal(await job.refresh(targets(assets),'USD'),3)
  assert.deepEqual(query(urls[0],'ids'),[wrapped.solana,stock.mint,ondo.mint])
  assert.equal(urls.length,1)
  const q=value(cache,stock)
  assert.equal(q.observedAt,null)
  assert.equal(q.change24h,0)
  assert.equal(q.liquidity,250000)
  assert.equal(q.blockId,345)
  assert.equal(q.source,'Jupiter')
  const cfg={solana:{tokens:{[stock.mint]:{symbol:'NVDAx',coingecko:'nvdax',shares_per_token:0.5},
    [ondo.mint]:{symbol:'NVDAon',coingecko:'nvdaon'}}}}
  const holdings={solana:{[stock.mint]:4,[ondo.mint]:1,'@native':1}}
  const model=buildPortfolio(cfg,holdings,[],(a,c)=>quote(cache,a,c),'USD',Date.now(),{},{}, {[stock.mint]:2})
  const a=model.assets.find(t=>t.symbol==='NVDAx')
  assert.equal(a.price,100)
  assert.equal(a.value,400)
  assert.equal(model.total.value,600)
  const equity=model.stockView.assets.find(a=>a.equity)
  assert.equal(equity.qty,3)
  assert.equal(equity.price,155)
  assert.equal(equity.source,'average')
  assert(!urls.some(s=>s.includes('yahoo')))
})
test('recorded Jupiter V3 prices for SPCXx, NVDAx and NVDAon use displayed token units exactly once',async()=>{
  const response=JSON.parse(readFileSync(new URL('./fixtures/jupiter-stock.json',import.meta.url)))
  const [spcx,x,on]=Object.keys(response)
  const tokens={
    [spcx]:{symbol:'SPCXx',coingecko:'spcxx'},
    [x]:{symbol:'NVDAx',coingecko:'nvdax'},
    [on]:{symbol:'NVDAon',coingecko:'nvdaon'}
  }
  const raw={[spcx]:1,[x]:2,[on]:3}
  // Active newMultiplier from the same three public mint accounts.
  const displayed={[spcx]:1,[x]:2*1.0028200945446666,[on]:3*1.0028331738274692}
  const cache={}
  await new PriceRouter(cache,async()=>response).refresh(targets(Object.keys(tokens).map(id=>token('solana',id))),'USD')
  const model=buildPortfolio({solana:{tokens}},{solana:displayed},[],(a,c)=>quote(cache,a,c),'USD',Date.now(),{},{},raw)
  for(const id of [spcx,x,on]){
    const a=model.assets.find(a=>a.mint===id)
    assert.equal(a.price,response[id].usdPrice)
    assert.notEqual(a.price,response[id].stockData.price)
    assert.equal(a.quoteInfo.observedAt,null)
    assert.equal(a.value,a.price*displayed[id])
    if(id!==spcx)assert(Math.abs(a.value-raw[id]*response[id].scaledUiConfig.usdPricePrescaled)<1e-9)
  }
  const nvda=model.stockView.assets.find(a=>a.equity&&a.members.some(m=>m.mint===x))
  assert.equal(nvda.price,(response[x].usdPrice+response[on].usdPrice)/2)
})
test('same ERC-20 and same CoinGecko ID across chains never collide, including WETH and spoofed pools',async()=>{
  const cache={},urls=[],id=address(501)
  const assets=['ethereum','arbitrum'].flatMap(c=>[native(c),token(c,id,'shared-xstock')])
  await new PriceRouter(cache,async url=>{
    urls.push(url)
    const chain=url.split('/').at(-2)
    const price=chain==='ethereum'?100:125
    return [pool(chain,id,999,1,100),pool(chain,id,44444,2,3e7),
      pool(chain,id,price,3,400000),pool(chain,id,price+1,4,140000),
      pool(chain,wrapped[chain],price*30,6),
      pool(chain==='ethereum'?'arbitrum':'ethereum',id,555,7,1e7),
      {...pool(chain,address(81),222,8),quoteToken:{address:id}},
      {...pool(chain,id,666,9),quoteToken:{address:address(9),symbol:'USDC'}}]
  },clock()).refresh(targets(assets),'USD')
  assert.equal(urls.length,2)
  for(const [i,chain] of ['ethereum','arbitrum'].entries()){
    assert(urls.some(s=>s.endsWith('/'+chain+'/'+wrapped[chain]+','+id)))
    const q=quote(cache,assets[i*2+1])
    assert.equal(q.price,i===0?100:125)
    assert.equal(q.change,-1.25)
    assert.equal(q.quoteInfo.liquidity,400000)
    assert.equal(quote(cache,assets[i*2]).price,q.price*30)
    assert.equal(q.quoteInfo.observedAt,null)
  }
  assert.equal(cache.entries,undefined)
})
test('an unreliable pool or a quote-side-only asset triggers a deduplicated fallback for just those IDs',async()=>{
  const a=token('ethereum',address(4),'stock-a'),b=token('arbitrum',address(4),'stock-a')
  const cache={},urls=[]
  await new PriceRouter(cache,async url=>{
    urls.push(url)
    if(url.includes('jup.ag'))return {[stock.mint]:tick(90)}
    if(url.includes('dexscreener')){
      const chain=url.split('/').at(-2)
      return [{...pool(chain,address(11),99),quoteToken:{address:a.mint}},pool(chain,a.mint,20,2,250)]
    }
    return {'stock-a':{usd:24},'nvidia-ondo-tokenized-stock':{usd:95}}
  },clock()).refresh(targets([a,b,stock,ondo]),'USD')
  assert.deepEqual(query(urls.find(s=>s.includes('coingecko')),'ids').sort(),['nvidia-ondo-tokenized-stock','stock-a'])
  assert.equal(quote(cache,stock).price,90)
  assert.equal(quote(cache,a).price,24)
  assert.equal(quote(cache,b).quoteInfo.fallback,true)
  assert.equal(quote(cache,ondo).quoteInfo.source,'CoinGecko')
  assert(!urls.some(s=>s.includes('cryptocompare')))
})
test('SQS maps TIA, ATOM, OSMO, SEI and UX, respects full quote denom and converts USDC to USD',async()=>{
  const assets=['tia','cosmoshub','osmosis','sei','ux'].map(c=>token(c,'@native'))
  assets.push(token('osmosis',cosmosDenoms.cosmoshub),token('osmosis',usdcDenoms[0]))
  const cache={},urls=[]
  await new PriceRouter(cache,async url=>{
    urls.push(url)
    if(url.includes('coingecko'))return fx(Date.now())
    return Object.fromEntries(query(url,'base').map(d=>[d,{USDC:'800',[usdcDenoms[0]]:d==='uosmo'?'0.5':'2.0'}]))
  }).refresh(targets(assets),'USD')
  const sqs=urls.find(s=>s.includes('sqs.'))
  assert(sqs.includes('ibc%2FD79E')&&sqs.includes('factory%2F')&&!sqs.includes('utia'))
  assert.equal(query(sqs,'base').length,6)
  assert.equal(quote(cache,assets[0]).price,1.96)
  assert.equal(quote(cache,assets[2]).price,.49)
  assert.equal(quote(cache,assets[5]).quoteInfo.source,'Osmosis SQS')
  assert.equal(quote(cache,assets[6]).quoteInfo.fx.usdcUsd,.98)
  assert.equal(quote(cache,assets[0]).change,null)
  assert.equal(providerId({chain:'osmosis',assetId:'utia'}),null)
  assert.equal(providerId({chain:'tia',assetId:'uatom'}),null)
})
test('spot USD and a timestamped CoinGecko cross rate preserve TWD valuation, change and cost',async()=>{
  const cache={},urls=[]
  const time=clock()
  await new PriceRouter(cache,async url=>{
    urls.push(url)
    return url.includes('jup.ag')?{[stock.mint]:tick(120)}:fx(time.now())
  },time).refresh(targets([stock]),'TWD')
  assert.equal(urls.length,2)
  assert(!urls.some(s=>s.includes('yahoo')))
  assert.equal(value(cache,stock).price,120)
  const q=quote(cache,stock,'TWD')
  assert.equal(q.price,3840)
  assert.equal(q.change,1)
  assert.equal(q.quoteInfo.fx.source,'CoinGecko')
  assert(q.quoteInfo.fx.observedAt)
  const model=buildPortfolio({solana:{tokens:{[stock.mint]:{symbol:'NVDAx',coingecko:'nvdax',manual_cost:{amount:100,currency:'USD'}}}}},
    {solana:{[stock.mint]:1}},[],(a,c)=>quote(cache,a,c),'TWD',time.now())
  assert.equal(model.total.value,3840)
  assert.equal(model.assets.find(a=>a.mint===stock.mint).cost,3200)
})
test('never relabel USD or assume a peg without a usable rate, even if SQS returns a similarly named quote',async()=>{
  const cache={},time=clock()
  const osmo=token('osmosis','@native')
  await new PriceRouter(cache,async url=>url.includes('sqs.')?{uosmo:{USDC:'30'}}:
    url.includes('jup.ag')?{[stock.mint]:tick(120)}:{},time).refresh(targets([osmo,stock]),'GBP')
  assert.equal(quote(cache,stock,'GBP').price,null)
  assert.equal(quote(cache,stock,'GBP').quoteInfo.error.reason,'fx')
  assert.equal(value(cache,stock).price,120)
  assert.equal(quote(cache,osmo).price,null)
})
test('403, 429, server errors and timeout isolate providers, respect Retry-After and recover automatically',async()=>{
  for(const status of [401,403,429,503,null]){
    const time=clock(),cache={},urls=[]
    let recover=false
    const router=new PriceRouter(cache,async url=>{
      urls.push(url)
      if(url.includes('dexscreener'))return [pool('ethereum',wrapped.ethereum,3500)]
      if(url.includes('coingecko'))return {'nvidia-xstock':{usd:10}}
      if(!recover)throw Object.assign(Error('do not persist'),{status,retryAfterMs:120000})
      return {[stock.mint]:tick(12)}
    },time)
    const run=()=>router.refresh(targets([stock,native('ethereum')]),'USD',true)
    await run()
    assert.equal(value(cache,stock).source,'CoinGecko')
    assert.equal(value(cache,native('ethereum')).price,3500)
    assert(!JSON.stringify(cache).includes('do not persist'))
    time.advance(65000)
    recover=true
    await run()
    assert.equal(urls.filter(s=>s.includes('jup.ag')).length,1)
    time.advance(900001)
    await run()
    assert.equal(value(cache,stock).source,'Jupiter')
    assert.equal(value(cache,stock).fallback,false)
  }
})
test('an older fallback and a regressing Jupiter block do not overwrite a newer result',async()=>{
  const cache={},time=clock()
  let block=100
  const router=new PriceRouter(cache,async url=>url.includes('jup.ag')?{[stock.mint]:tick(block,block)}:
    {'nvidia-xstock':{usd:37,last_updated_at:time.now()/1000-80}},time)
  const run=()=>router.refresh(targets([stock]),'USD',true)
  await run()
  block=80
  time.advance(10000)
  await run()
  const q=quote(cache,stock)
  assert.equal(q.price,100)
  assert(q.quoteInfo.stale)
  assert.equal(q.quoteInfo.error.fallbackReason,'older')
  assert.equal(quote(cache,stock,'TWD').price,null)
})
test('request deduplication and rotating foreground batches obey 50 mint and 30 contract limits',async()=>{
  const cache={},time=clock(),sent=[]
  const all=Array.from({length:51},(_,i)=>token('solana',mint(i)))
  const evm=Array.from({length:31},(_,i)=>token('ethereum',address(i+100)))
  const router=new PriceRouter(cache,async url=>{
    const dex=url.includes('dexscreener')
    const ids=dex?url.split('/').at(-1).split(','):query(url,'ids')
    sent.push({dex,n:ids.length,t:time.now()})
    return dex?ids.map(id=>pool('ethereum',id,10)):Object.fromEntries(ids.map(id=>[id,tick(1)]))
  },time)
  const list=targets([...all,...evm])
  assert.equal(list.assets.length,82)
  const first=router.refresh(list,'USD')
  assert.equal(first,router.refresh(list,'USD'))
  await first
  assert.deepEqual(sent.map(x=>x.n),[50,30])
  time.advance(5000)
  await router.refresh(list,'USD')
  assert.deepEqual(sent.map(x=>x.n),[50,30,1,1])
  await router.refresh(list,'USD',true)
  const jup=sent.filter(x=>!x.dex)
  assert.equal(jup.length,4)
  for(let i=1;i<jup.length;i++)assert(jup[i].t-jup[i-1].t>=2000)
})
test('legacy permission only sends IDs, and offline mode and cancelled tasks cannot start fallback work',async()=>{
  const cache={},urls=[]
  const legacy=plan([sol,stock],false)
  await refreshTokens(legacy,'USD',cache,async url=>{urls.push(url);return {solana:{usd:5},'nvidia-xstock':{usd:7}}})
  assert.equal(urls.length,1)
  assert(!urls[0].includes(stock.mint))
  await new PriceRouter(cache,url=>urls.push(url),{valid:()=>false}).refresh(targets([sol]),'USD')
  assert.equal(urls.length,1)
  let active=true
  await runQuoteUpdate(plan([stock]),cache,{
    get:async url=>{urls.push(url);active=false;return {}},valid:()=>active,
    save(){throw Error('unexpected save')},report(){throw Error('unexpected report')}
  })
  assert.equal(urls.length,2)
  assert.equal(quote(cache,stock).price,7)
})
test('background checkpoints publish successful chains without awaiting a blocked chain',async()=>{
  let unlock,signal
  const blocked=new Promise(resolve=>unlock=resolve)
  const checkpoint=new Promise(resolve=>signal=resolve)
  const cache={},saves=[]
  const update=runQuoteUpdate(plan([sol,native('ethereum')]),cache,{
    get:url=>url.includes('jup.ag')?blocked:[pool('ethereum',wrapped.ethereum,3200)],
    save(){saves.push(structuredClone(cache));signal()},report(){}
  })
  await checkpoint
  assert.equal(quote(saves[0],native('ethereum')).price,3200)
  unlock({[wrapped.solana]:tick(90)})
  await update
  assert.equal(quote(saves.at(-1),sol).price,90)
})
test('an imported chart stays intact, including when a newer file supersedes a chain quote',async()=>{
  const cache={},now=Date.now()
  const load=(t,p)=>mergePriceFile(JSON.stringify({currency:'USD',prices:{solana:[[t,p]]}}),cache)
  load(now-60000,45)
  await new PriceRouter(cache,async()=>({[wrapped.solana]:tick(50)})).refresh(targets([sol]),'USD')
  assert.deepEqual(quote(cache,sol).series.map(p=>p[1]),[45,50])
  assert.equal(cache.entries['USD:solana'].series.length,1)
  load(Date.now()+10,55)
  assert.equal(quote(cache,sol).price,55)
})
test('first fallback respects newer imported prices and offline mode selects the newer legacy quote',async()=>{
  const cache={},time=clock()
  mergePriceFile(JSON.stringify({currency:'USD',prices:{'nvidia-xstock':[[time.now()-5000,89]]}}),cache)
  const provider=new PriceRouter(cache,async url=>url.includes('jup.ag')?{}:
    {'nvidia-xstock':{usd:1,last_updated_at:Math.floor(time.now()/1000)-60}},time)
  await provider.refresh(targets([stock]),'USD')
  assert.equal(quote(cache,stock).price,89)
  assert.equal(quote(cache,stock).quoteInfo.error.fallbackReason,'older')
  assert(quote(cache,stock).quoteInfo.stale)
  await new PriceRouter(cache,async()=>({[stock.mint]:tick(100)}),time).refresh(targets([stock]),'USD',true)
  await refreshTokens(plan([stock],false),'USD',cache,async()=>({'nvidia-xstock':{usd:101,last_updated_at:Math.ceil(time.now()/1000)+5}}),true)
  assert.equal(getQuote(stock,'USD',cache,'offline').price,101)
  assert.equal(getQuote(stock,'USD',cache,false).price,101)
  assert.equal(quote(cache,stock).price,100)
})

test('switching a quoted token to a SOL peg uses only base prices and scales the entire series once',async()=>{
  const cache={},time=clock(),denom=usdcDenoms[1]
  const baseTime=(Math.floor(time.now()/1000)-10)*1000
  const holding=(rule,mode=true)=>{
    const config=parseConfig('osmosis:\n  tokens:\n    '+denom+': {'+rule+'}\n')
    const wallet=buildPortfolio(config,{osmosis:{[denom]:3}},[],(a,c)=>getQuote(a,c,cache,mode),'USD',time.now())
    return wallet.assets.find(a=>a.mint===denom)
  }
  const direct='coingecko: usd-coin',peg='peg: {base: SOL, ratio: 0.01}'
  const router=new PriceRouter(cache,async()=>({solana:{usd:100,usd_24h_change:5,last_updated_at:baseTime/1000}}),time)
  const d=targets([holding(direct)]).assets[0]
  router.applyObservation(d,'USD',{price:1,quoteDenom:usdcDenoms[0]},{usdcUsd:1})
  assert.equal(holding(direct).price,1)
  cache.spotErrors[spotKey(d,'USD')]={source:'Osmosis SQS',status:429}
  const base=targets([holding(peg)])
  assert.deepEqual(base,{ids:['solana']})
  mergePriceFile(JSON.stringify({currency:'USD',prices:{solana:[[baseTime-3600000,80]]}}),cache)
  await router.refresh(base,'USD',true)
  for(const mode of [true,'offline',false]){
    const a=holding(peg,mode)
    assert.equal(a.price,1)
    assert.equal(a.value,3)
    assert.equal(a.change,5)
    assert.deepEqual(a.series,[[baseTime-3600000,.8],[baseTime,1]])
    assert.equal(a.quoteInfo.source,'CoinGecko')
    assert.equal(a.quoteInfo.error,null)
  }
  assert.equal(holding(direct+', '+peg).quoteInfo.source,'Osmosis SQS')
})

test('a 1:1 peg without a base price ignores cached token prices and errors, including offline',()=>{
  const a={...token('osmosis',cosmosDenoms.tia,'solana'),pegged:true,multiplier:1}
  const key=spotKey(a,'USD')
  const cache={spots:{[key]:{price:9,fetchedAt:Date.now()}},spotErrors:{[key]:{status:429}}}
  for(const mode of [true,'offline']){
    const q=getQuote(a,'USD',cache,mode)
    assert.equal(q.price,null)
    assert.deepEqual(q.series,[])
    assert.equal(q.quoteInfo,undefined)
  }
})

test('SQS scan accepts registered ATOM, excludes strangers and preserves configured pegs',async()=>{
  const atom=cosmosDenoms.cosmoshub,tia=cosmosDenoms.tia,unknown='ibc/'+'F'.repeat(64)
  const cfg={osmosis:{tokens:{[tia]:{peg:{base:'OSMO',ratio:1}}}}}
  const balances={osmosis:{uosmo:5,[atom]:3,[unknown]:7,[tia]:1}}
  const model=buildPortfolio(cfg,balances,[],()=>null,'USD')
  const approved=targets(model.assets)
  assert.deepEqual(approved.assets.map(a=>a.assetId).sort(),['@native',atom])
  assert.equal(approved.assets.find(a=>a.assetId===atom).coingecko,'cosmos')
  assert(!JSON.stringify(approved).includes(unknown))
  const cache={},time=clock()
  await new PriceRouter(cache,async url=>{
    if(url.includes('sqs.'))return {}
    return {cosmos:{usd:2},osmosis:{usd:.03}}
  },time).refresh(approved,'USD')
  const valued=buildPortfolio(cfg,balances,[],(a,c)=>quote(cache,a,c),'USD')
  const item=valued.assets.find(a=>a.mint===atom)
  assert.equal(item.value,6)
  assert.equal(item.quoteInfo.source,'CoinGecko')
  assert(item.quoteInfo.fallback)
  assert.equal(valued.assets.find(a=>a.mint===unknown).price,null)
})

test('missing quotes stay unknown on both failure paths and cancelled legacy work never goes online',async()=>{
  const requests=[],cache={},time=clock()
  const get=async url=>{
    requests.push(url)
    if(url.includes('jup.ag'))throw Error('timeout')
    throw Object.assign(Error('denied'),{status:403})
  }
  await refreshTokens(targets([stock]),'USD',cache,get,true,time)
  const q=quote(cache,stock)
  assert.equal(q.price,null)
  assert.equal(q.quoteInfo.error.reason,'network')
  assert.equal(q.quoteInfo.error.fallbackStatus,403)
  assert.equal(requests.length,2)
  await refreshTokens(plan([sol],false),'USD',{},get,true,{valid:()=>false})
  assert.equal(requests.length,2)
})

test('EUR and GBP use currency-specific rates and leave unknown changes unset',async()=>{
  const time=clock(),cache={}
  for(const [unit,rate] of [['EUR',0.93],['GBP',0.81]]){
    const get=async url=>url.includes('jup.ag')?{[wrapped.solana]:{usdPrice:100}}:
      {'usd-coin':{usd:1,[unit.toLowerCase()]:rate,last_updated_at:Math.floor(time.now()/1000)}}
    await refreshTokens(targets([sol]),unit,cache,get,true,time)
    const q=quote(cache,sol,unit)
    assert.equal(q.price,rate*100)
    assert.equal(q.change,null)
    assert.equal(q.quoteInfo.fx.rate,rate)
    assert.equal(q.quoteInfo.currency,unit)
  }
  assert.equal(quote(cache,sol,'EUR').price,93)
  assert.equal(quote(cache,sol).price,100)
})

test('two concurrent asset lists and currencies on the same cache receive independent results',async()=>{
  const cache={},time=clock(),requests=[]
  const router=new PriceRouter(cache,async url=>{
    requests.push(url)
    if(url.includes('coingecko'))return fx(time.now())
    return Object.fromEntries(query(url,'ids').map(id=>[id,tick(id===wrapped.solana?50:30)]))
  },time)
  const a=router.refresh(targets([sol]),'USD')
  const b=router.refresh(targets([stock]),'USD')
  const c=router.refresh(targets([stock]),'TWD')
  assert.equal(c,router.refresh(targets([stock]),'TWD'))
  assert.deepEqual(await Promise.all([a,b,c]),[1,1,1])
  assert.equal(requests.length,4)
  assert.equal(quote(cache,sol).price,50)
  assert.equal(quote(cache,stock).price,30)
  assert.equal(quote(cache,stock,'TWD').price,960)
})
test('an identical USDC request supplies both FX and a missing mint in the same round',async()=>{
  const time=clock(),cache={},coin=token('solana',usdc,'usd-coin'),urls=[]
  await refreshTokens(targets([sol,coin]),'TWD',cache,async url=>{
    urls.push(url)
    return url.includes('jup.ag')?{[wrapped.solana]:tick(20)}:fx(time.now())
  },true,time)
  assert.equal(urls.length,2)
  assert.equal(quote(cache,sol,'TWD').price,640)
  assert.equal(quote(cache,coin,'TWD').price,31.36)
  assert(value(cache,coin,'TWD').fallback)
})
test('normalized observations support delayed, out-of-order and cancelled ticks without starting HTTP',()=>{
  const cache={},time=clock(),d=targets([stock]).assets[0]
  let active=true
  const router=new PriceRouter(cache,()=>assert.fail('unexpected request'),{...time,valid:()=>active})
  const apply=(price,seconds)=>router.applyObservation(d,'USD',{price,observedAt:time.now()-seconds*1000})
  assert.equal(apply(80,960),'older')
  assert.equal(apply(60,10),null)
  assert.equal(apply(65,15),'older')
  assert.equal(value(cache,stock).change24h,null)
  assert.equal(value(cache,stock).liquidity,null)
  active=false
  apply(70,1)
  assert.equal(quote(cache,stock).price,60)
})

test('chain quotes use the token USD rate even when USDC has a newer timestamp',async()=>{
  const cache={},time=clock()
  await new PriceRouter(cache,async url=>{
    if(url.includes('jup.ag'))return {[stock.mint]:tick(120),[wrapped.solana]:tick(31)}
    const stamp=Math.floor(time.now()/1000)
    return {...fx(time.now()),solana:{usd:30,usd_24h_change:25,last_updated_at:stamp-10}}
  },time).refresh(targets([stock,sol]),'SOL')
  assert.equal(quote(cache,stock,'SOL').price,4)
  assert.equal(quote(cache,stock,'SOL').change,-20)
  assert.equal(quote(cache,sol,'SOL').price,1)
  assert.equal(quote(cache,sol,'SOL').change,0)
})

test('a USD chain price needs only the quote token while SQS still needs a USDC observation',async()=>{
  const cache={},time=clock(),osmo=token('osmosis','@native')
  const get=async url=>{
    if(url.includes('jup.ag'))return {[stock.mint]:tick(120)}
    if(url.includes('sqs.'))return {uosmo:{[usdcDenoms[0]]:'2'}}
    return {celestia:{usd:3,last_updated_at:Math.floor(time.now()/1000)}}
  }
  await refreshTokens(targets([stock,osmo]),'TIA',cache,get,true,time)
  assert.equal(quote(cache,stock,'TIA').price,40)
  assert.equal(quote(cache,osmo,'TIA').price,null)
  assert.equal(quote(cache,osmo,'USD').price,null)
})

test('an expired chain spot cannot cut off newer history in the selected unit',()=>{
  const now=Date.now(),key=spotKey(stock,'ATOM')
  const series=[[now-7200000,25],[now-3600000,27],[now-60000,30]]
  const cache={spots:{[key]:{price:20,fetchedAt:now-86400000}},entries:{'ATOM:nvidia-xstock':{series}}}
  const q=quote(cache,stock,'ATOM')
  assert.equal(q.price,30)
  assert.deepEqual(q.series,series)
})
