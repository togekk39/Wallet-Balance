import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {validMint} from '../app/src/main/assets/price-assets.js'
import {tickerPattern} from '../app/src/main/assets/equities.js'
import {stockTokenFeed,routeLifetime,runStockRouteBatch} from '../app/src/main/assets/stock-tokens.js'
import {stockSession,nextStockBoundary} from '../app/src/main/assets/stock-session.js'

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

test('aborting a worker check ignores late answers',async()=>{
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
  assert.deepEqual(sent,['NVDA',x.mint,'AAPL',apple.mint])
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
  assert.deepEqual(feed.plan(['AAPL'],false,true),{routes:[],delay:120000})
  await feed.refresh('AAPL',true)
  assert.deepEqual(sent,['NVDA',x.mint,bp.mint])
  time=120001
  await feed.refresh('AAPL',true)
  assert.equal(feed.view('AAPL').rows.length,1)
})

test('the full list is planned before any detail opens and shares both positive and empty checks',async()=>{
  let time=100,liquid=true
  const calls=[]
  const feed=stockTokenFeed(async(op,id)=>{
    calls.push([op,id])
    if(op==='stockTokenRoute')return id===on.mint?'no':'999500'
    if(id==='FTNT')return '[]'
    return JSON.stringify(liquid?[x,on]:[on])
  },()=>{},()=>time)
  const list=['FTNT','NVDA','NVDA','invalid','AAPL...']
  const {routes}=feed.plan(list)
  assert.deepEqual(routes,['FTNT','NVDA'])
  for(const code of routes)await feed.refresh(code)
  assert.deepEqual(feed.view('FTNT').rows,[])
  assert.deepEqual(feed.view('NVDA').rows.map(r=>r.mint),[x.mint])
  await feed.refresh('FTNT')
  await feed.refresh('NVDA')
  assert.deepEqual(calls.map(([,id])=>id),['FTNT','NVDA',x.mint,on.mint])
  assert.deepEqual(feed.plan(list),{routes:[],delay:routeLifetime})
  assert.deepEqual(feed.plan(list,false,true).routes,routes)
  liquid=false
  await feed.refresh('NVDA',true)
  assert.deepEqual(feed.view('NVDA').rows,[])
  time+=routeLifetime
  assert.deepEqual(feed.plan(list).routes,routes)
  feed.stop()
  assert.equal(feed.view('FTNT'),undefined)
  assert.equal(feed.view('NVDA'),undefined)
})

test('the background worker waits for throttling, commits each result, and continues past one failed stock',async()=>{
  let time=regular,rateLimited=true,disk=''
  const queue=['NVDA','CIBR','AAPL'],sent=[],waits=[]
  const screen=stockTokenFeed(async()=>'',undefined,()=>time)
  await screen.load()
  await runStockRouteBatch(async(op,id)=>{
    if(op==='stockRoutes'){
      if(id)disk=id
      return disk
    }
    if(op==='routeNext'){
      if(id){
        const result=JSON.parse(id)
        assert.equal(JSON.parse(disk).some(item=>item.ticker===result.ticker),!result.failed)
        screen.accept(result)
      }
      return queue.shift()||''
    }
    if(op==='routeWait'){
      waits.push(+id)
      time=+id
      return ''
    }
    if(op==='stockTokens'){
      sent.push(id)
      if(rateLimited){rateLimited=false;throw {status:429,retryAfterMs:90000}}
      if(id==='CIBR')throw {status:503}
      return JSON.stringify([id==='NVDA'?x:apple])
    }
    return '999500'
  },()=>time)
  assert.deepEqual(waits,[regular+90000])
  assert.deepEqual(sent,['NVDA','NVDA','CIBR','AAPL'])
  assert.deepEqual(JSON.parse(disk).map(r=>r.ticker),['NVDA','AAPL'])
  assert.equal(screen.view('CIBR').failed,true)
  assert.equal(screen.view('NVDA').rows[0].lossPct,0.05)
  assert.equal(screen.view('AAPL').rows[0].mint,apple.mint)
})

test('US regular sessions follow New York time, holidays, weekends and early closes',()=>{
  for(const [start,end] of [
    ['2026-03-06T14:30Z','2026-03-06T21:00Z'],
    ['2026-03-09T13:30Z','2026-03-09T20:00Z'],
    ['2025-07-03T13:30Z','2025-07-03T17:00Z'],
    ['2026-11-27T14:30Z','2026-11-27T18:00Z'],
    ['2026-12-24T14:30Z','2026-12-24T18:00Z']
  ]){
    const open=Date.parse(start),close=Date.parse(end)
    assert.equal(stockSession(open-1),0)
    assert.equal(nextStockBoundary(open-1),open)
    assert.equal(stockSession(open),open)
    assert.equal(nextStockBoundary(open),close)
    assert.equal(stockSession(close-1),open)
    assert.equal(stockSession(close),0)
  }
  for(const date of ['2026-01-01','2026-01-19','2026-02-16','2026-04-03','2026-05-25','2026-06-19',
    '2026-07-03','2026-09-07','2026-11-26','2026-12-25','2026-12-26','2026-12-27']){
    assert.equal(stockSession(Date.parse(date+'T16:00Z')),0,date)
  }
  assert.equal(nextStockBoundary(Date.parse('2026-12-24T18:00Z')),Date.parse('2026-12-28T14:30Z'))
})

const regular=Date.parse('2026-12-23T18:27Z'),close=Date.parse('2026-12-23T21:00Z')
const nextOpen=Date.parse('2026-12-24T14:30Z')
const cibr=stock('CIBR','ondo')
function device(){
  const state={time:regular,disk:'',sent:[],tokens:[cibr],route:()=> '601700'}
  state.launch=async()=>{
    const feed=stockTokenFeed(async(op,id)=>{
      if(op==='stockRoutes'){
        if(id)state.disk=id
        return state.disk
      }
      state.sent.push(id)
      if(op==='stockTokens')return JSON.stringify(state.tokens)
      return state.route(id)
    },()=>{},()=>state.time)
    await feed.load()
    return feed
  }
  return state
}

const unlisted={symbol:'QATESTon',issuer:'Ondo',mint:'1'.repeat(31)+'2',price:33.42}
test('only explicit detail checks can discover unlisted mints and preserve their regular session',async()=>{
  const d=device(),feed=await d.launch()
  const list=['QATEST','QATEST','AAPL...','bad']
  assert.deepEqual(feed.plan(list).routes,[])
  assert.deepEqual(feed.plan(list,false,true).routes,[])
  assert.deepEqual(feed.plan(list,true).routes,[])
  assert.deepEqual(feed.plan(list,true,true).routes,['QATEST'])
  await feed.refresh('QATEST')
  assert.deepEqual(d.sent,[])
  d.tokens=[]
  await feed.refresh('QATEST',true)
  assert.equal(feed.view('QATEST').matches,0)
  d.tokens=[unlisted]
  d.route=()=> 'no'
  await feed.refresh('QATEST',true)
  assert.equal(feed.view('QATEST').matches,1)
  assert.deepEqual(feed.view('QATEST').rows,[])
  d.route=()=> '999500'
  await feed.refresh('QATEST',true)
  assert.equal(feed.view('QATEST').rows[0].lossPct,0.05)
  assert.deepEqual(feed.plan(list),{routes:[],delay:routeLifetime})
  const saved=d.disk
  d.time=close
  const restarted=await d.launch()
  assert.equal(restarted.view('QATEST',true).rows[0].issuer,'Ondo')
  assert.deepEqual(restarted.plan(list).routes,[])
  d.route=()=> 'no'
  await restarted.refresh('QATEST',true)
  assert.equal(d.disk,saved)
  assert.equal(restarted.view('QATEST').noRoute,true)
  assert.equal(restarted.view('QATEST').rows[0].symbol,'QATESTon')
  assert.deepEqual(d.sent,['QATEST','QATEST',unlisted.mint,'QATEST',unlisted.mint,'QATEST',unlisted.mint])
})

test('manual matches cannot replace pinned stocks, borrow their mints or change issuer and class',async()=>{
  const d=device(),feed=await d.launch()
  d.tokens=[unlisted]
  await feed.refresh('QATEST',true)
  const [item]=JSON.parse(d.disk),[row]=item.rows
  for(const change of [{ticker:'CIBR'},{ticker:'QATEST-A'},{matches:undefined},{matches:0},{matches:4},
    {rows:[{...row,verifiedSymbol:'QATESTxx'}]},{rows:[{...row,verifiedSymbol:undefined}]},
    {rows:[{...row,mint:apple.mint}]},{rows:[{...row,mint:'bad'}]}]){
    d.disk=JSON.stringify([{...item,...change}])
    const restarted=await d.launch()
    assert.equal(restarted.view(change.ticker||'QATEST'),undefined)
  }
  d.sent=[]
  d.tokens=[{...unlisted,issuer:'xStocks'},{...unlisted,symbol:'QATEST.Aon'},{...unlisted,mint:cibr.mint}]
  await feed.refresh('QATEST',true)
  assert.equal(feed.view('QATEST').failed,true)
  d.tokens=[{...unlisted,symbol:'CIBRon'}]
  await feed.refresh('CIBR',true)
  assert.equal(feed.view('CIBR').failed,true)
  assert.deepEqual(d.sent,['QATEST','CIBR'])
})

test('a restart reuses regular-session checks and only a stale detail needs new quotes',async()=>{
  const d=device(),list=new Set(['CIBR'])
  const first=await d.launch()
  await first.refresh('CIBR')
  assert.deepEqual(JSON.parse(d.disk),[{ticker:'CIBR',start:regular,rows:[
    {mint:cibr.mint,price:150,checked:regular,returned:601700}
  ]}])
  first.stop()
  assert.equal(first.view('CIBR'),undefined)
  d.time+=60000
  const restarted=await d.launch()
  assert.deepEqual(restarted.plan(list).routes,[])
  await restarted.refresh('CIBR')
  const item=restarted.view('CIBR')
  assert(item.cached&&item.session)
  assert.equal(item.rows[0].symbol,'CIBRon')
  assert.equal(item.rows[0].liquidity,undefined)
  assert.equal(item.rows[0].lossPct,39.83)
  d.time=regular+routeLifetime
  assert.equal(restarted.plan(list).delay,close-d.time)
  assert.deepEqual(d.sent,['CIBR',cibr.mint])
  d.tokens=[{...cibr,liquidity:75000}]
  d.route=()=> '997000'
  await restarted.refresh('CIBR')
  assert.equal(restarted.view('CIBR').rows[0].lossPct,0.3)
  d.time=close
  const after=await d.launch()
  assert.equal(after.plan(list).delay,nextOpen-close)
  await after.refresh('CIBR')
  assert.equal(after.view('CIBR',true).rows[0].liquidity,75000)
  assert.deepEqual(d.sent,['CIBR',cibr.mint,'CIBR',cibr.mint])
  d.time=nextOpen
  assert.deepEqual(after.plan(list).routes,['CIBR'])
  await after.refresh('CIBR')
  assert.equal(d.sent.length,6)
  assert.equal(after.view('CIBR').session,nextOpen)
})

test('manual after-hours checks cannot overwrite the regular result, even with a valid route',async()=>{
  const d=device(),feed=await d.launch()
  await feed.refresh('CIBR')
  const saved=d.disk
  d.time=close
  d.route=()=> 'no'
  await feed.refresh('CIBR',true)
  assert(feed.view('CIBR').cached&&feed.view('CIBR').noRoute)
  assert.equal(feed.view('CIBR').rows[0].lossPct,39.83)
  d.route=()=> '10000'
  await feed.refresh('CIBR',true)
  assert.equal(feed.view('CIBR').rows[0].lossPct,99)
  assert.equal(feed.view('CIBR',true).rows[0].lossPct,39.83)
  d.time+=routeLifetime
  assert.equal(feed.view('CIBR').rows[0].lossPct,39.83)
  assert.equal(d.disk,saved)
})

test('an initial out-of-session check expires at the next open, including no-route results',async()=>{
  const d=device()
  d.time=close
  d.route=()=> 'no'
  await (await d.launch()).refresh('CIBR')
  d.time=nextOpen-1
  const feed=await d.launch()
  assert.equal(feed.view('CIBR').session,0)
  assert.deepEqual(feed.view('CIBR').rows,[])
  await feed.refresh('CIBR')
  assert.equal(d.sent.length,2)
  d.time=nextOpen
  assert.equal(feed.view('CIBR'),undefined)
  await feed.refresh('CIBR')
  assert.equal(d.sent.length,4)
  d.time=Date.parse('2026-12-26T13:00Z')
  const weekend=await d.launch()
  assert.equal(weekend.view('CIBR').session,nextOpen)
  await weekend.refresh('CIBR')
  assert.equal(d.sent.length,4)
})

test('incomplete, cancelled, rate-limited and cross-session probes leave stored checks intact',async()=>{
  const d=device(),feed=await d.launch()
  d.tokens=[x,bp]
  await feed.refresh('NVDA')
  const saved=d.disk
  d.route=mint=>mint===x.mint?'998000':'invalid'
  await feed.refresh('NVDA',true)
  assert.equal(feed.view('NVDA').failed,true)
  assert.equal(d.disk,saved)
  let resolve
  d.route=()=>new Promise(done=>{resolve=done})
  const pending=feed.refresh('NVDA',true)
  await Promise.resolve()
  feed.cancel()
  resolve('998000')
  await pending
  assert.equal(d.disk,saved)
  d.route=()=>{throw {status:429}}
  await feed.refresh('NVDA',true)
  assert(feed.view('NVDA').cached&&feed.view('NVDA').retry>d.time)
  assert.equal(d.disk,saved)
  d.time=close-100
  d.route=()=>{d.time=close;return '998000'}
  await feed.refresh('NVDA',true)
  assert.equal(d.disk,saved)
  assert.equal(feed.view('NVDA').start,regular)
})

test('the whole directory fits one batch and valid empty checks do not cycle out of long lists',async()=>{
  const list=Object.keys(tickers)
  const records=list.map(ticker=>({ticker,start:regular,rows:[]}))
  const feed=stockTokenFeed(async()=>JSON.stringify(records),undefined,()=>regular+routeLifetime)
  await feed.load()
  assert.deepEqual(feed.plan(list).routes,[])
  assert.deepEqual(feed.plan(list,false,true).routes,list)
  const maximum=records.map(record=>({...record,rows:Object.values(tickers[record.ticker]).map(mint=>
    ({mint,price:Number.MAX_VALUE,liquidity:Number.MAX_VALUE,returned:Number.MAX_SAFE_INTEGER,checked:regular}))}))
  assert(JSON.stringify(maximum).length<=512*1024)
})

test('manual observations keep the newest checks within the native cache size limit',async()=>{
  const d=device()
  // Exercise the size limit before the entry count limit with three issuers.
  const mints=[unlisted.mint,'1'.repeat(31)+'3','1'.repeat(31)+'4']
  const records=Array.from({length:1100},(_,i)=>{
    const ticker='ZZ'+String.fromCharCode(65+Math.floor(i/676),65+Math.floor(i/26)%26,65+i%26)
    return {ticker,start:regular,matches:3,rows:mints.map((mint,j)=>({
      mint,verifiedSymbol:ticker+['on','x',''][j],price:150,liquidity:5000,returned:999500,checked:regular
    }))}
  })
  d.disk=JSON.stringify(records)
  assert(d.disk.length>512*1024)
  const feed=await d.launch()
  await feed.refresh('CIBR')
  assert(d.disk.length<=512*1024)
  const saved=JSON.parse(d.disk)
  assert.equal(saved.at(-1).ticker,'CIBR')
  assert.equal(saved.at(-2).ticker,records.at(-1).ticker)
  assert(!saved.some(r=>r.ticker===records[0].ticker))
})

test('the screen can adopt a checkpoint after the live quote has expired without writing it again',async()=>{
  const screen=stockTokenFeed(async(op,data)=>{
    assert.equal(op,'stockRoutes')
    assert.equal(data,'')
    return ''
  },undefined,()=>close)
  await screen.load()
  screen.accept({ticker:'CIBR',start:regular,rows:[{mint:cibr.mint,price:117,checked:regular,returned:601700}]})
  assert.deepEqual(screen.plan(['CIBR']).routes,[])
  assert.equal(screen.view('CIBR').cached,true)
  assert.equal(screen.view('CIBR').rows[0].lossPct,39.83)
})

test('restored observations must be recent, internally consistent and still pinned',async()=>{
  const d=device()
  await (await d.launch()).refresh('CIBR')
  const [item]=JSON.parse(d.disk),[row]=item.rows
  for(const changes of [{start:regular+1},{rows:[row,row]},{rows:[{...row,mint:apple.mint}]},
    {rows:[{...row,price:-1}]},{rows:[{...row,returned:'601700'}]},{rows:[{...row,liquidity:0}]},
    {rows:[{...row,checked:regular-1}]}]){
    d.disk=JSON.stringify([{...item,...changes}])
    assert.equal((await d.launch()).view('CIBR'),undefined)
  }
  d.disk=JSON.stringify([item])
  d.time=regular+5*86400000
  assert.equal((await d.launch()).view('CIBR'),undefined)
})

test('an unreadable snapshot recovers on the next check and unrelated bad input cannot clear it',async()=>{
  const d=device()
  d.disk='{'
  const feed=await d.launch()
  assert.equal(feed.view('CIBR'),undefined)
  await feed.refresh('CIBR')
  await feed.refresh(cibr.mint)
  d.time=close
  assert.equal(feed.view('CIBR').rows[0].returnedUsdc,0.6017)
  assert.equal(JSON.parse(d.disk)[0].ticker,'CIBR')
  assert.deepEqual(d.sent,['CIBR',cibr.mint])
})
