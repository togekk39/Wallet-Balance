import {test} from 'node:test'
import assert from 'node:assert/strict'
import {customQuote,editListMembers,newList,searchWatch,updateMemberships,watchlist,watchQuote,watchSettings,watchTargets} from '../app/src/main/assets/watchlist.js'
import {directory,marketName} from '../app/src/main/assets/market-directory.js'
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

test('multi-list additions append missing items once without changing the active list or sibling mode',()=>{
  const first={...newList([],'Tech'),stock:['stock:AMD','stock:NVDA'],token:['coin:solana']}
  const second={...newList([first],'US'),stock:['stock:TSM']}
  const last=newList([first,second],'Other')
  const lists=[first,second,last],saved=structuredClone(lists)
  const changes=new Map([[first.id,true],[second.id,true]])
  const edited=updateMemberships(lists,'stock',['stock:TSM','stock:AMD','stock:AMD'],changes)
  assert.deepEqual(edited.map(l=>l.stock),[['stock:AMD','stock:NVDA','stock:TSM'],['stock:TSM','stock:AMD'],[]])
  assert.equal(edited[0].token,first.token)
  assert.equal(edited[2],last)
  assert.equal(updateMemberships(edited,'stock',['stock:AMD'],changes)[0],edited[0])
  assert.deepEqual(lists,saved)
})

test('stock edits preserve order and token membership even when replacing as many as they remove',()=>{
  const list={...newList([],'Tech'),token:['coin:bitcoin'],stock:['stock:TSM','stock:NVDA','stock:AMD']}
  const edits=new Map([['stock:NVDA',false],['stock:COST',true]])
  const next=editListMembers(list,'stock',edits)
  assert.deepEqual(next.stock,['stock:TSM','stock:AMD','stock:COST'])
  assert.equal(next.token,list.token)
  assert.equal(editListMembers(next,'stock',edits),next)
  assert.deepEqual(list.stock,['stock:TSM','stock:NVDA','stock:AMD'])
})

test('membership spans all lists and distinguishes tickers, issuer tokens and same-symbol chains',()=>{
  const a=newList([],'Active'),b={...newList([a],'Other'),token:['solana:one','arbitrum:@native']}
  const board=watchlist(wallet,{active:a.id,mode:'stock',lists:[a,b]})
  assert.deepEqual(board.savedIds,new Set(['solana:one','arbitrum:@native']))
  assert(!board.savedIds.has('stock:NVDA'))
  assert(!board.savedIds.has('ethereum:@native'))
  const lists=updateMemberships(board.lists,'token',['solana:one'],new Map([[b.id,false]]))
  const next=watchlist(wallet,watchSettings(board,{lists}))
  assert.deepEqual(next.savedIds,new Set(['arbitrum:@native']))
  assert.deepEqual(next.current,a)
  assert.deepEqual(board.lists,[a,b])
})

test('batch edits preserve unmodified partial lists and the order of remaining entries',()=>{
  const a={...newList([],'First'),token:['coin:bitcoin'],stock:['stock:TSM','stock:AMD','stock:NVDA','stock:COST']}
  const b={...newList([a],'Second'),stock:['stock:AMD']}
  const c={...newList([a,b],'Third'),stock:['stock:COST']}
  const ids=['stock:AMD','stock:COST']
  const edits=new Map([[a.id,false],[b.id,true]])
  const lists=updateMemberships([a,b,c],'stock',ids,edits)
  assert.deepEqual(lists.map(l=>l.stock),[['stock:TSM','stock:NVDA'],['stock:AMD','stock:COST'],['stock:COST']])
  assert.equal(lists[0].token,a.token)
  assert.equal(lists[2],c)
  assert.equal(updateMemberships(lists,'stock',ids,edits)[0],lists[0])
})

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

test('the offline directories only contain restorable public price identifiers',()=>{
  for(const mode of ['token','stock']){
    const entries=directory(mode)
    assert(entries.size>(mode==='token'?10000:9000))
    for(const [key,entry] of entries){
      const quote=customQuote(mode,key)
      assert.equal(quote?.id,(mode==='stock'?'stock:':'coin:')+key)
      assert(entry.name&&entry.symbol)
      assert.equal(marketName(quote),entry.name)
    }
  }
})

test('search finds unheld symbols, IDs, companies, ETFs and aliases without seeding positions',()=>{
  const watch=watchlist([])
  const find=(mode,term)=>searchWatch(watch.catalog[mode],mode,term)
  const snapshot=structuredClone(watch)
  for(const mode of ['token','stock']){
    const first=searchWatch(watch.catalog[mode],mode,'',{limit:10})
    const next=searchWatch(watch.catalog[mode],mode,'',{limit:20})
    assert(first.more&&first.items.some(a=>!watch.catalog[mode].has(a.id)))
    assert.deepEqual(next.items.slice(0,first.items.length),first.items)
    assert.equal(new Set(next.items.map(a=>a.id)).size,next.items.length)
  }
  for(const [term,id] of [['  ShIb ','shiba-inu'],['Shiba Inu','shiba-inu'],
    ['jupiter-exchange-solana','jupiter-exchange-solana'],['比特幣','bitcoin'],['XMR','monero']]){
    const hit=find('token',term).items[0]
    assert.equal(hit.id,'coin:'+id)
    assert(!('qty' in hit))
  }
  for(const [term,symbol] of [['Costco','COST'],['brk.b','BRK-B'],['tqqq','TQQQ'],['台積電','TSM']]){
    assert.equal(find('stock',term).items[0].id,'stock:'+symbol)
  }
  assert.equal(find('token','unlisted-coin').manual.id,'coin:unlisted-coin')
  assert.equal(find('stock','ZYXZZZ').manual.id,'stock:ZYXZZZ')
  for(const term of ['https://example.com','0x'+'A'.repeat(40),'1'.repeat(44),'USDTWD=X']){
    for(const mode of ['token','stock']){
      assert.equal(find(mode,term).manual,null)
      assert.deepEqual(find(mode,term).items,[])
    }
  }
  assert.deepEqual(watch,snapshot)
})

test('verified xStocks are searchable without price IDs and restore only exact Solana mints',()=>{
  const watch=watchlist([])
  const find=term=>searchWatch(watch.catalog.token,'token',term)
  const saro=find(' SAROx ').items[0],mtu=find('mtx.dex').items[0]
  assert.equal(saro.id,'solana:XsScSiWdZBvumincHmN2Prz9TFHgwojNh8g7BTWV2AR')
  assert.equal(mtu.id,'solana:XsQjhmAtvidv654AAcbagbRiPnhibNpdmpirHyefKch')
  assert.equal(find('sarox').manual,null)
  assert.equal(find('StandardAero').items[0].id,saro.id)
  for(const term of ['MTX-DE','MTU Aero',mtu.mint])assert.deepEqual(find(term).items,[mtu])
  assert.deepEqual(find(mtu.mint.toLowerCase()).items,[])
  assert(!watch.catalog.token.has(mtu.id))
  assert.equal(searchWatch(watch.catalog.stock,'stock','MTX').items[0].id,'stock:MTX')
  const saved={token:[saro.id,mtu.id,mtu.id.toLowerCase(),'solana:'+'A'.repeat(44)],stock:[]}
  const restored=watchlist([],saved)
  assert.deepEqual(restored.current.token,[saro.id,mtu.id])
  assert.deepEqual(restored.catalog.token.get(mtu.id),mtu)
  assert(!restored.catalog.stock.has('stock:SARO'))
  const targets=watchTargets([mtu],true,true)
  assert.deepEqual(quotePlan(targets.candidates,'USD',targets,1).ids,[])
  const plan=quotePlan(targets.candidates,'USD',targets,1,[],null,true)
  assert.deepEqual(plan.assets,[{chain:'solana',assetId:mtu.mint}])
  assert.deepEqual([plan.ids,plan.charts,plan.tickers],[[],[],[]])
  const local={...mtu,publicQuote:false,symbol:'My token',qty:2}
  const wallet=watchlist([local],saved)
  assert.deepEqual(searchWatch(wallet.catalog.token,'token','MTX.DEx').items,[local])
  const hidden=searchWatch(restored.catalog.token,'token','MTX.DEx',{saved:restored.savedIds,hideSaved:true})
  assert.deepEqual(hidden.matches,new Set([mtu.id]))
  assert.deepEqual(hidden.items,[])
})

test('editors put saved tokens and stocks first in list order before filtering pages',()=>{
  const savedLists={token:['coin:hype-3','coin:hyperliquid','arbitrum:@native'],stock:['stock:TSLA','stock:AMD','stock:NVDA']}
  const {catalog,current}=watchlist(wallet,savedLists)
  for(const [mode,term] of [['token','HYPE'],['stock','a']]){
    const saved=new Set(current[mode])
    const ids=result=>result.items.map(a=>a.id)
    const all=ids(searchWatch(catalog[mode],mode,'',{saved}))
    assert.deepEqual(all.slice(0,3),savedLists[mode])
    assert.equal(new Set(all).size,all.length)
    const hits=searchWatch(catalog[mode],mode,term,{saved,limit:1})
    assert.deepEqual(ids(hits),[savedLists[mode][0]])
    assert(hits.more)
    const expanded=ids(searchWatch(catalog[mode],mode,term,{saved,limit:20}))
    assert.deepEqual(expanded.slice(0,2),savedLists[mode].slice(0,2))
    assert.equal(new Set(expanded).size,expanded.length)
  }
  const eth=searchWatch(catalog.token,'token','ETH',{saved:new Set(current.token)})
  assert.equal(eth.items[0].id,'arbitrum:@native')
  assert(eth.items.some(a=>a.id==='ethereum:@native'))
  assert(!eth.items.some(a=>a.id==='coin:hype-3'))
})

test('duplicate symbols keep separate CoinGecko IDs, chain entries stay distinct and saved hits are excluded',()=>{
  const {catalog}=watchlist(wallet)
  const hype=searchWatch(catalog.token,'token','HYPE',{limit:2})
  assert.equal(hype.items[0].id,'coin:hyperliquid')
  assert.equal(hype.items[0].symbol,hype.items[1].symbol)
  assert.notEqual(hype.items[0].id,hype.items[1].id)
  assert(hype.more)
  assert.equal(hype.manual,null)
  const saved=new Set(['ethereum:@native'])
  const eth=searchWatch(catalog.token,'token','ETH',{saved,hideSaved:true})
  assert.deepEqual(eth.matches,saved)
  assert(eth.items.some(a=>a.id==='arbitrum:@native'))
  assert(!eth.items.some(a=>a.id==='coin:ethereum'||saved.has(a.id)))
  assert.equal(searchWatch(catalog.token,'token','nvdax').items[0].id,'solana:one')
})

test('public selections survive reload in both profiles and only the chosen IDs enter quote plans',()=>{
  const stored={mode:'stock',token:['coin:hyperliquid'],stock:['stock:COST']}
  for(const sample of [false,true]){
    const {current,catalog}=watchlist([],stored,sample)
    const coin=catalog.token.get(current.token[0]),stock=catalog.stock.get(current.stock[0])
    assert.equal(coin.symbol,'HYPE')
    assert.match(marketName(stock),/Costco/)
    assert.deepEqual(watchQuote(coin,'USD',{},demo(Date.now())).series,[])
    const targets=watchTargets([coin,stock],true,true)
    const plan=quotePlan(targets.candidates,'USD',targets,30)
    assert.deepEqual(plan.ids,['hyperliquid'])
    assert.deepEqual(plan.tickers,['COST'])
    assert.deepEqual(plan.charts,[['hyperliquid',null]])
  }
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
