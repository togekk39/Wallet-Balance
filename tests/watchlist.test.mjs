import {test} from 'node:test'
import assert from 'node:assert/strict'
import {customQuote,newList,watchlist,watchQuote,watchSettings,watchTargets} from '../app/src/main/assets/watchlist.js'
import {quotePlan,runQuoteUpdate} from '../app/src/main/assets/quote-update.js'
import {demo} from '../app/src/main/assets/demo.js'
import {buildPortfolio} from '../app/src/main/assets/portfolio.js'

const wallet=[
  {id:'solana:one',chain:'solana',mint:'one',symbol:'NVDAx',coingecko:'nvdax',qty:1,instrument:{ticker:'NVDA',issuer:'xStocks'}},
  {id:'solana:two',chain:'solana',mint:'two',symbol:'NVDAon',coingecko:'nvdaon',qty:0,instrument:{ticker:'NVDA',issuer:'Ondo'}},
  {id:'ethereum:@native',chain:'ethereum',mint:'@native',symbol:'ETH',coingecko:'ethereum',qty:3},
  {id:'arbitrum:@native',chain:'arbitrum',mint:'@native',symbol:'ETH',coingecko:'ethereum',qty:0},
  {id:'solana:unknown',chain:'solana',mint:'unknown',symbol:'unknown',qty:2}
]

test('seed configured tokens by chain, including zero balances, and one stock per underlying',()=>{
  const {catalog,current:list,mode}=watchlist(wallet)
  assert.equal(mode,'token')
  assert.deepEqual(list.token,wallet.slice(0,4).map(a=>a.id))
  assert.deepEqual(list.stock,['stock:NVDA'])
  assert(!catalog.token.has('coin:ethereum'))
  assert(!catalog.token.has('coin:nvidia-xstock'))
  assert.equal(catalog.token.get('coin:apple-ondo-tokenized-stock').symbol,'AAPLon')
  assert.equal(catalog.token.get('coin:apple-ondo-tokenized-stock').instrument.issuer,'Ondo')
  assert.equal(catalog.stock.get('stock:NVDA').symbol,'NVDA')
})

test('ordered selections survive portfolio reorder, duplicates, absent IDs and intentional empty lists',()=>{
  const saved={mode:'stock',token:['arbitrum:@native','coin:new-token','solana:two','solana:two','gone'],stock:[]}
  const before=structuredClone(wallet)
  const {current:list,catalog,mode}=watchlist([...wallet].reverse(),saved)
  assert.equal(mode,'stock')
  assert.deepEqual(list,{id:'list1',name:'',token:saved.token.slice(0,3),stock:[]})
  assert.equal(catalog.token.get('coin:new-token').coingecko,'new-token')
  assert.deepEqual(watchlist(wallet,{...saved,token:[],stock:['stock:BRK-B','stock:NVDA']}).current,
    {id:'list1',name:'',token:[],stock:['stock:BRK-B','stock:NVDA']})
  assert.deepEqual(wallet,before)
  assert.equal(saved.token.length,5)
})

test('public entries normalize the price identifier and never accept arbitrary URLs or addresses',()=>{
  for(const s of ['https://bad.example','owner?x=1','0x'+'a'.repeat(40),'a'.repeat(44),'one,two','constructor','']){
    assert.equal(customQuote('token',s),null)
    assert.equal(customQuote('stock',s),null)
  }
  assert.equal(customQuote('token',' NVDAx ').id,'coin:nvidia-xstock')
  assert.equal(customQuote('stock',' brk.b ').id,'stock:BRK-B')
  assert.equal(customQuote('stock','USDTWD=X'),null)
  assert.equal(customQuote('stock','^DJI'),null)
})

test('migrate both modes, preserve inactive custom symbols and keep a stable selection across list edits',()=>{
  const old={mode:'stock',token:['coin:new-token'],stock:['stock:BRK-B']}
  const first=watchlist(wallet,old)
  const a={...first.current,name:'One'}
  const b=newList([a],'Two')
  const state=watchSettings(first,{lists:[a,b],active:b.id})
  const second=watchlist(wallet,JSON.parse(JSON.stringify(state)))
  assert.deepEqual(second.current,b)
  assert(second.catalog.token.has('coin:new-token'))
  assert(second.catalog.stock.has('stock:BRK-B'))
  const reordered=watchSettings(second,{lists:[{...b,name:'Renamed'},a]})
  assert.equal(reordered.active,b.id)
  assert.equal(watchlist(wallet,reordered).current.name,'Renamed')
  const deleted=watchSettings(second,{lists:[a]})
  assert.equal(deleted.active,a.id)
  assert.deepEqual(watchlist(wallet,deleted).current.stock,old.stock)
  assert.deepEqual(watchlist(wallet,watchSettings(second,{lists:[]})).lists,[])
  assert.deepEqual(old,{mode:'stock',token:['coin:new-token'],stock:['stock:BRK-B']})
})

test('watch price basis matches the portfolio issuer universe, ratios and fallback even with no selected tokens',()=>{
  const now=Date.now()-1000
  const raw=[wallet[0],{...wallet[0],id:'ethereum:nvda'},wallet[1]].map((a,i)=>{
    const time=now-i*1000,price=[60,70,100][i]
    return {...a,instrument:{...a.instrument,ratio:i===2?1:0.5},price,time,series:[[time,price]],change:10}
  })
  const nvda=watchlist(raw,{token:[],stock:['stock:NVDA']}).catalog.stock.get('stock:NVDA')
  const cache={stocks:{NVDA:{time:now,price:150,previous:100,series:[[now,150]]}}}
  const mean=watchQuote(nvda,'USD',cache,null,false)
  assert.equal(mean.price,110)
  assert.equal(mean.source,'average')
  assert.equal(mean.available,2)
  assert.equal(mean.series.at(-1)[1],110)
  assert(Math.abs(mean.change-10)<1e-8)
  const live=watchQuote(nvda,'USD',cache,null,true)
  assert.equal(live.source,'stock')
  assert.equal(live.change,50)
  assert.equal(live.price,150)
  const fallback=watchQuote(nvda,'USD',{},null,true)
  assert.equal(fallback.source,'fallback')
  assert.deepEqual(fallback.series,mean.series)
  const plan=watchTargets([nvda],true,false)
  assert.equal(plan.tickers.size,0)
  assert.equal(plan.history.length,2)
  assert.equal(plan.candidates.length,3)
})

test('unheld stocks use known issuer IDs and never send an equity ticker when looking up token averages',()=>{
  const {catalog}=watchlist([])
  const apple=catalog.stock.get('stock:AAPL')
  const unsupported=customQuote('stock','BRK.B')
  const mean=watchTargets([apple,unsupported],true,false)
  const plan=quotePlan(mean.candidates,'USD',mean,30)
  assert.deepEqual(plan.tickers,[])
  assert.deepEqual(plan.ids,['apple-xstock','apple-ondo-tokenized-stock'])
  assert.deepEqual(plan.charts,plan.ids.map(id=>[id,null]))
  assert.equal(watchQuote(unsupported,'USD',{}).source,'none')
  const live=watchTargets([apple,unsupported],true,true)
  assert.deepEqual([...live.tickers],['AAPL','BRK-B'])
  assert.deepEqual(quotePlan(live.candidates,'USD',live,30).charts,plan.ids.map(id=>[id,'AAPL']))
})

test('standalone token and stock quotes use their own caches and price change conventions',()=>{
  const t=Date.now()-1000
  const cache={entries:{'USD:nvidia-xstock':{series:[[t,50]],time:t,change:3}},
    stocks:{NVDA:{time:t,price:110,previous:100,series:[[t,110]]}}}
  const token=watchQuote(customQuote('token','nvdax'),'USD',cache)
  const stock=watchQuote(customQuote('stock','nvda'),'USD',cache,null,true)
  assert.equal(token.price,50)
  assert.equal(token.change,3)
  assert.equal(stock.price,110)
  assert(Math.abs(stock.change-10)<1e-8)
  assert.equal(stock.qty,undefined)
  assert.equal(watchQuote(customQuote('stock','nvda'),'TWD',cache,null,true).source,'none')
  assert.equal(watchQuote(customQuote('token','bitcoin'),'USD',cache).price,null)
})

test('the demo can add quotes without adding demo positions',()=>{
  const now=Date.now(),sample=demo(now)
  const {assets}=buildPortfolio(sample.cfg,sample.holdings,sample.rows,sample.quote,'USD',now)
  const {catalog,current:list}=watchlist(assets,null,true)
  for(const [mode,id] of [['token','coin:bitcoin'],['stock','stock:AMD']]){
    assert(!list[mode].includes(id))
    assert(watchQuote(catalog[mode].get(id),'USD',{},sample).series.length>1)
  }
  assert.equal(assets.length,7)
})

test('refresh plans only contain selected public IDs, without issuer tickers or wallet data',()=>{
  const token=watchTargets([wallet[1],customQuote('token','bitcoin'),wallet[4]])
  const plan=quotePlan(token.candidates,'USD',token,0,[],null,true)
  assert.deepEqual(plan.ids,['nvidia-ondo-tokenized-stock','bitcoin'])
  assert.deepEqual(plan.tickers,[])
  assert.deepEqual(plan.charts,[])
  assert(!/qty|solana|unknown|NVDA/.test(JSON.stringify(plan)))
  const stock=watchTargets([customQuote('stock','NVDA')],false,true)
  const live=quotePlan(stock.candidates,'USD',stock,0)
  assert.deepEqual(live.tickers,['NVDA'])
  assert.deepEqual(live.ids,[])
  const target=watchTargets([customQuote('token','bitcoin')],true)
  assert.deepEqual(quotePlan(target.candidates,'USD',target,30).charts,[['bitcoin',null]])
})

test('a stream tick covers the stock list but the detail refresh still fetches bars',async()=>{
  const t=Date.now()-1000
  const cache={stocks:{NVDA:{time:t,price:110,previous:100,series:[[t,110]]}}}
  const urls=[]
  for(const days of [0,30]){
    const target=watchTargets([customQuote('stock','NVDA')],!!days,true)
    const plan=quotePlan(target.candidates,'USD',target,days)
    await runQuoteUpdate(plan,cache,{
      stream:{watch(){},async first(){return true},live:()=>true,merge(){},stop(){}},
      async get(url){urls.push(url);return {}},save(){},report(){}
    })
    assert.equal(urls.length,days?1:0)
  }
  assert.match(urls[0],/NVDA\?interval=1h&range=3mo$/)
})
