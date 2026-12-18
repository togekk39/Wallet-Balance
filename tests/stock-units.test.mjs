import test from 'node:test'
import assert from 'node:assert/strict'
import {applyTick,refreshStocks,stockIssues,stockQuote,streamSymbols} from '../app/src/main/assets/equities.js'
import {getQuote,refreshPrices,referenceRate} from '../app/src/main/assets/quotes.js'
import {chartWindow,periodStart} from '../app/src/main/assets/chart.js'

const hour=3600000,day=24*hour
const now=Math.floor(Date.now()/1000)*1000
const token={coingecko:'nvidia-xstock'}
const coins={TIA:'celestia',SOL:'solana',ATOM:'cosmos',OSMO:'osmosis'}
const symbol=url=>new URL(url).pathname.split('/').at(-1)
function response(code,overrides={}){
  const stock=code==='NVDA',eur=code==='USDEUR=X'
  const meta={symbol:code,currency:eur?'EUR':'USD',instrumentType:stock?'EQUITY':eur?'CURRENCY':'CRYPTOCURRENCY',
    regularMarketTime:now/1000,regularMarketPrice:stock?100:2,dataGranularity:'1h',...overrides}
  return {chart:{result:[{meta,timestamp:[(now-3*hour)/1000,(now-hour)/1000],
    indicators:{quote:[{close:stock?[80,100]:[4,2]}]}}]}}
}

test('stock mode multiplies USDEUR and divides by the four USD coin prices, including past bars',async()=>{
  for(const unit of ['EUR',...Object.keys(coins)]){
    const pair=unit==='EUR'?'USDEUR=X':unit+'-USD'
    assert.deepEqual(streamSymbols(['NVDA','NVDA'],unit),['NVDA',pair])
    const cache={},calls=[]
    assert.equal(await refreshStocks(['NVDA'],unit,cache,url=>{
      calls.push(symbol(url))
      return response(symbol(url))
    },30),1)
    assert.deepEqual(calls.sort(),['NVDA',pair].sort())
    const q=stockQuote(cache,'NVDA',unit)
    assert.deepEqual(q.series,[[now-2*hour,unit==='EUR'?320:20],[now,unit==='EUR'?200:50]])
    assert.equal(q.price,q.series.at(-1)[1])
    assert.equal(applyTick(cache,{code:pair,time:now+1000,price:5}),true)
    assert.equal(stockQuote(cache,'NVDA',unit).price,unit==='EUR'?500:20)
  }
  assert.deepEqual(streamSymbols(['NVDA'],'UNLISTED'),[])
  assert.equal(applyTick({},{code:'OTHER-USD',price:1,time:now}),false)
})

test('crypto conversion rejects wrong instruments and never uses a future rate for an earlier price',async()=>{
  for(const [reason,meta] of Object.entries({type:{instrumentType:'EQUITY'},currency:{currency:'EUR'},
    symbol:{symbol:'SOL-USD'},price:{regularMarketPrice:0},future:{regularMarketTime:now/1000+180},
    expired:{regularMarketTime:(now-6*day)/1000}})){
    const cache={}
    const get=url=>response(symbol(url),symbol(url)==='NVDA'?{}:meta)
    assert.equal(await refreshStocks(['NVDA'],'OSMO',cache,get),0)
    assert.equal(stockQuote(cache,'NVDA','OSMO'),null)
    assert.equal(stockIssues(cache,'NVDA','OSMO')[0].reason,reason)
  }
  const cache={}
  await refreshStocks(['NVDA'],'ATOM',cache,url=>response(symbol(url)))
  cache.stocks['ATOM-USD'].series[0][0]+=1000
  assert.deepEqual(stockQuote(cache,'NVDA','ATOM').series,[[now,50]])
})

test('switching periods keeps the most recent trade even when the new chart lags',async()=>{
  const cache={}
  await refreshStocks(['NVDA'],'TIA',cache,url=>response(symbol(url)),365)
  const get=url=>response(symbol(url),{regularMarketTime:now/1000-20,regularMarketPrice:7})
  await refreshStocks(['NVDA'],'TIA',cache,get,30,false,()=>true,true)
  const q=stockQuote(cache,'NVDA','TIA')
  assert.equal(q.time,now)
  assert.equal(q.price,50)
  for(const code of ['NVDA','TIA-USD'])assert.equal(cache.stocks[code].range,'3mo')
})

test('CoinGecko cross prices share one USD batch, validate both clocks and account for both changes',async()=>{
  const stamp=now/1000
  for(const [unit,id] of Object.entries(coins)){
    const cache={},calls=[]
    const get=url=>{
      calls.push(new URL(url).searchParams)
      return {[token.coingecko]:{usd:100,usd_24h_change:10,last_updated_at:stamp-10},
        [id]:{usd:4,usd_24h_change:25,last_updated_at:stamp},
        'usd-coin':{usd:0.999,last_updated_at:stamp-5}}
    }
    assert.equal(await refreshPrices([token],unit,cache,get),1)
    assert.equal(getQuote(token,'USD',cache).price,100)
    const q=getQuote(token,unit,cache)
    assert.equal(q.price,25)
    assert.equal(q.time,now)
    assert(Math.abs(q.change+12)<1e-9)
    const fx=await referenceRate(unit,cache,get)
    assert.equal(fx.rate,0.25)
    assert.equal(fx.relative,0.8)
    assert.deepEqual(calls.map(p=>p.get('ids')),['nvidia-xstock,'+id])
    assert.equal(calls[0].get('vs_currencies'),unit==='SOL'?'sol,usd':'usd')
  }
  for(const ref of [undefined,{usd:0,last_updated_at:stamp},{usd:2,last_updated_at:stamp-1000}]){
    const cache={}
    const get=()=>({[token.coingecko]:{usd:100,last_updated_at:stamp},cosmos:ref})
    assert.equal(await refreshPrices([token],'ATOM',cache,get),0)
    assert.equal(getQuote(token,'ATOM',cache).price,null)
  }
})

test('a 91-day calendar quarter can start with the daily bar preceding the hourly window',()=>{
  const end=new Date(2026,11,18,12).getTime(),start=periodStart(90,end)
  const data=[[start-12*hour,10],[start+12*hour,12],[end,11]]
  const view=chartWindow(data,90,end)
  assert.equal(view.carry,true)
  assert.equal(view.partial,false)
  assert.equal(chartWindow([[start+2*day,12],[end,11]],90,end).partial,true)
})
