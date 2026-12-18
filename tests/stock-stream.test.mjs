import {test} from 'node:test'
import assert from 'node:assert/strict'
import {indexStream,stockStream,updateStocks,updateIndices} from '../app/src/main/assets/stock-stream.js'
import {stockQuote,stockIssues,streamSymbols} from '../app/src/main/assets/equities.js'
import {indexFeed,benchmarks,indexSymbols} from '../app/src/main/assets/indices.js'
import {runQuoteUpdate} from '../app/src/main/assets/quote-update.js'

const ok=()=>true
const tick=(code,price,time=Date.now()-1000)=>({code,price,time,previous:price-1})
function sample(code,price,time){
  return {chart:{result:[{meta:{symbol:code,regularMarketPrice:price,regularMarketTime:time/1000,
    dataGranularity:'1m',previousClose:price-1,currency:code==='TWD=X'?'TWD':'USD',
    instrumentType:code.startsWith('^')?'INDEX':code==='TWD=X'?'CURRENCY':'EQUITY'},
    timestamp:[(time-3600000)/1000],indicators:{quote:[{close:[price-2]}]}}]}}
}
function mock(){
  const calls=[],indexCalls=[],cache={},urls=[]
  const host={Luma:{
    streamStocks:(token,json)=>{calls.push({token,json});return true},
    streamIndices:(token,json)=>{indexCalls.push({token,json});return true}
  }}
  const stream=stockStream(host,undefined,15),board=indexStream(host,undefined,15)
  return {host,stream,board,calls,indexCalls,cache,urls,
    stocks:(...batch)=>host.onStockEvent(calls.at(-1).token,'ticks',0,batch),
    indices:(...batch)=>host.onIndexEvent(indexCalls.at(-1).token,'ticks',0,batch)}
}

test('SPCX and USD/TWD can arrive separately without live price HTTP calls',async()=>{
  const {stream,calls,cache,urls,stocks}=mock()
  const work=updateStocks(stream,['SPCX','SPCX'],'TWD',cache,url=>urls.push(url),1,true,ok,false)
  assert.deepEqual(JSON.parse(calls[0].json),['SPCX','USDTWD=X'])
  stocks(tick('USDTWD=X',32))
  stocks(tick('SPCX',125))
  assert.equal(await work,1)
  assert.equal(stockQuote(cache,'SPCX','TWD').price,4000)
  stream.watch(['SPCX'],'TWD')
  assert.equal(calls.length,1)
  stocks(tick('SPCX',130,Date.now()),tick('USDTWD=X',33,Date.now()))
  stream.merge(cache)
  assert.equal(stockQuote(cache,'SPCX','TWD').price,4290)
  assert.deepEqual(urls,[])
  stream.stop()
})
test('only a missing conversion is fetched and an old socket cannot publish after changing currencies',async()=>{
  const {stream,host,calls,cache,urls,stocks}=mock()
  assert.deepEqual(streamSymbols(['AAPL','SPCX','^GSPC','https://','SPCX'],'TWD'),['AAPL','SPCX','USDTWD=X'])
  const work=updateStocks(stream,['SPCX'],'TWD',cache,url=>{
    urls.push(url)
    return sample('TWD=X',32,Date.now()-9000)
  },1,true,ok,false)
  stocks(tick('SPCX',125),tick('NVDA',140),tick('SPCX',0),tick('SPCX',3,Date.now()+80000))
  assert.equal(await work,1)
  assert.equal(urls.length,1)
  assert.match(urls[0],/USDTWD=X/)
  assert.equal(cache.stocks.NVDA,undefined)
  stream.watch(['SPCX'],'USD')
  host.onStockEvent(calls[0].token,'ticks',0,[tick('SPCX',118,Date.now())])
  assert.equal(stream.merge(cache),false)
  assert.equal(cache.stocks.SPCX.price,125)
  stream.stop()
  host.onStockEvent(calls[1].token,'ticks',0,[tick('SPCX',118,Date.now())])
  assert.equal(stream.merge(cache),false)
  assert.equal(calls.at(-1).json,'')
})
test('an older history response adds bars without replacing the latest trade, even on retry',async()=>{
  const {stream,host,calls,cache,stocks}=mock()
  const now=Date.now()-1000
  const work=updateStocks(stream,['SPCX'],'USD',cache,()=>{
    stocks(tick('SPCX',135,now))
    return sample('SPCX',110,now-3600000)
  },1,true,ok,true)
  stocks(tick('SPCX',125,now-2000))
  await work
  assert.equal(cache.stocks.SPCX.price,135)
  assert(cache.stocks.SPCX.series.some(([,p])=>p===108))
  host.onStockEvent(calls[0].token,'retry',429,[])
  assert.equal(stream.error,429)
  assert(!stream.live('SPCX'))
  const checkpoint={}
  stream.merge(checkpoint)
  assert.equal(checkpoint.stocks.SPCX.price,135)
  host.onStockEvent(calls[0].token,'open',0,[])
  stocks(tick('SPCX',95,now-10000))
  assert(!stream.live('SPCX'))
  stocks(tick('SPCX',140,now+1000))
  assert(stream.live('SPCX'))
  stream.stop()
})
test('silent, invalid or blocked feeds retain last trade and surface HTTP details',async()=>{
  const {stream,cache,stocks}=mock()
  const work=updateStocks(stream,['SPCX'],'USD',cache,()=>{
    throw Object.assign(Error('private response'),{status:403})
  },1,true,ok,false)
  assert.equal(await work,0)
  assert.equal(stream.status,'silent')
  assert.equal(stockIssues(cache,'SPCX','USD')[0].status,403)
  stocks(tick('SPCX',118))
  stream.merge(cache)
  assert.deepEqual(stockIssues(cache,'SPCX','USD'),[])
  assert(!JSON.stringify(cache).includes('private'))
  stream.stop()
})
test('the seven indices use fixed symbols and only the missing index needs a fallback',async()=>{
  const {board,indexCalls,cache,indices,urls}=mock()
  const ids=benchmarks.map(b=>b.id)
  assert.deepEqual(indexSymbols([...ids,'SPCX','UNKNOWN']),['^DJI','^GSPC','^IXIC','^NDX','^RUT','^SOX','^VIX'])
  const feed=indexFeed(cache,url=>{
    urls.push(url)
    return sample('^VIX',18,Date.now()-6000)
  },ok)
  const work=updateIndices(board,ids,cache,feed,0,true,ok)
  assert.deepEqual(JSON.parse(indexCalls[0].json),indexSymbols(ids))
  indices(...ids.filter(id=>id!=='VIX').map(id=>tick('^'+id,6100)),tick('SPCX',125))
  assert(await work)
  assert.equal(Object.keys(cache.indices).length,7)
  assert.equal(cache.stocks,undefined)
  assert.equal(urls.length,1)
  assert.match(urls[0],/%5EVIX/)
  assert.equal(feed.quote('VIX').price,18)
  assert.equal(feed.quote('DJI').price,6100)
  board.stop()
})
test('index chart enriches a live level without rolling back the value or previous close',async()=>{
  const {board,cache,indices}=mock()
  const feed=indexFeed(cache,()=>sample('^GSPC',5900,Date.now()-180000),ok)
  const work=updateIndices(board,['GSPC'],cache,feed,7,true,ok)
  indices(tick('^GSPC',6210))
  await work
  const q=feed.quote('GSPC')
  assert.equal(q.price,6210)
  assert.equal(q.previous,6209)
  assert(q.series.length>1)
  board.stop()
})
test('background quote service uses both feeds concurrently then releases both subscriptions',async()=>{
  const {stream,board,cache,calls,indexCalls,stocks,indices,urls}=mock()
  const results=[]
  const work=runQuoteUpdate({unit:'USD',tickers:['SPCX'],indices:['GSPC','VIX'],days:1},cache,{
    stream,indexStream:board,get:url=>urls.push(url),save(){},report:hits=>results.push(hits)
  })
  indices(tick('^GSPC',6100),tick('^VIX',18))
  stocks(tick('SPCX',135))
  await work
  assert.deepEqual(urls,[])
  assert.equal(results.at(-1),3)
  assert.equal(cache.stocks.SPCX.price,135)
  assert.equal(cache.indices.GSPC.price,6100)
  assert.equal(calls.at(-1).json,'')
  assert.equal(indexCalls.at(-1).json,'')
})

test('stopping or denying a subscription while waiting cannot start a fallback query',async()=>{
  const {stream,board,cache,urls}=mock()
  const get=url=>urls.push(url)
  const work=updateStocks(stream,['SPCX'],'USD',cache,get,1,true,ok,true)
  const indices=updateIndices(board,['DJI'],cache,indexFeed(cache,get,ok),0,true,ok)
  stream.stop()
  board.stop()
  assert.equal(await work,0)
  assert.equal(await indices,false)
  const denied=stockStream({Luma:{streamStocks:()=>false}})
  assert.equal(await updateStocks(denied,['SPCX'],'USD',cache,get,1,true,ok,true),0)
  assert.equal(denied.status,'denied')
  assert.deepEqual(urls,[])
})

test('a USD stock stream subscribes to the OSMO pair and falls back if the pair is missing',async()=>{
  const {stream,calls,cache,urls,stocks}=mock()
  const work=updateStocks(stream,['SPCX'],'OSMO',cache,async url=>{
    urls.push(url)
    return {osmosis:{usd:0.25,last_updated_at:Math.floor(Date.now()/1000)}}
  },0,true,ok,false)
  assert.deepEqual(JSON.parse(calls[0].json),['SPCX','OSMO-USD'])
  stocks(tick('SPCX',125))
  assert.equal(await work,1)
  assert.equal(stockQuote(cache,'SPCX','OSMO').price,500)
  assert.equal(urls.length,2)
  assert.match(urls[0],/OSMO-USD[?]/)
  assert.match(urls[1],/osmosis&vs_currencies=usd&/)
  stream.stop()
})
