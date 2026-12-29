import test from 'node:test'
import assert from 'node:assert/strict'
import {mints,SOL,ticket} from '../app/src/main/assets/trade-core.js'
import {quoteSwap} from '../app/src/main/assets/jupiter.js'
import {stockMatches} from '../app/src/main/assets/stock-identity.js'
import {stockTrade,compareTrade} from '../app/src/main/assets/trade-stocks.js'
import {applyTick} from '../app/src/main/assets/equities.js'

const [sol,usdc,usdt,jup,,nvda,ondo,apple]=mints
const now=Date.parse('2026-06-08T15:00:00Z')
const share=100000000n
const buy=(amount=100000000n,output=nvda,out=share,input=usdc)=>({input,output,amount,out,mode:'market'})
const sell=(out,input=nvda,amount=share)=>({input,output:usdt,amount,out,mode:'market'})
function prices(values={NVDA:100},time=now){
  const cache={}
  for(const [code,price] of Object.entries(values))assert.ok(applyTick(cache,{code,price,time},time))
  return cache
}
function compare(trade,cache=prices(),assets=[]){
  return compareTrade(stockTrade(trade,assets),assets,cache,now)
}

test('GEx compares the verified Jupiter estimate per displayed share, independent of the slippage floor',async()=>{
  const base={...stockMatches('GEx')[0],d:8,multiplier:1001977354128372500n}
  const x=ticket({chain:SOL,base,quote:usdc,side:'buy',mode:'market',amount:'19.2138',bps:'200'})
  const api=async()=>({inputMint:usdc.id,outputMint:base.id,inAmount:'19213800',outAmount:'5307875',
    otherAmountThreshold:'5201717',swapMode:'ExactIn',slippageBps:200})
  const quote=await quoteSwap(api,x)
  const cache=prices({GE:361})
  assert.equal(stockTrade(quote.trade).ticker,'GE')
  assert.equal(compare(quote.trade,cache).price.toFixed(2),'361.27')
  assert.equal(compare(quote.trade,cache).warning,false)
  const poor=compare({...quote.trade,out:616595n},cache)
  assert.equal(poor.price.toFixed(2),'3109.96')
  assert.ok(poor.warning&&poor.adverse)
  assert.equal(quote.out,5307875n)
  assert.equal(quote.min,5201717n)
})

test('gap is signed against Yahoo and warnings include both sides of the 3% boundary',()=>{
  for(const [trade,percent,adverse] of [[buy(103000000n),3,true],[sell(97000000n),-3,true],
    [buy(97000000n),-3,false],[sell(103000000n),3,false]]){
    const value=compare(trade)
    assert.equal(value.percent,percent)
    assert.equal(value.difference,percent)
    assert.equal(value.warning,true)
    assert.equal(value.adverse,adverse)
    assert.equal(value.rate.approx,true)
  }
  assert.equal(compare(buy(102999999n)).warning,false)
  assert.equal(compare(sell(97000001n)).warning,false)
  assert.equal(compare(buy()).percent,0)
})

test('mint precision, display multiplier and configured shares per token apply to buys and sells',()=>{
  const assets=[{chain:'solana',mint:ondo.id,instrument:{ticker:'NVDA',ratio:0.5}}]
  const token={...ondo,multiplier:1250000000000000000n}
  for(const trade of [buy(125000000n,token,2000000000n),sell(125000000n,token,2000000000n)]){
    assert.equal(compare(trade,prices(),assets).price,100)
    assert.equal(compare(trade,prices(),[]).price,50)
  }
})

test('only a known mint or its local mapping can select a Yahoo symbol',()=>{
  const spoof={...jup,symbol:'NVDAx',stock:true,manualTicker:'NVDA'}
  const local={chain:'solana',mint:spoof.id,instrument:{ticker:'TDG',ratio:1}}
  assert.equal(stockTrade(buy(1n,spoof)),undefined)
  assert.equal(stockTrade(buy(1n,spoof),[local]).ticker,'TDG')
  assert.equal(stockTrade(buy(1n,nvda),[{...local,mint:nvda.id}]).ticker,'NVDA')
  const tokenOnly=stockMatches('MTX.DEx')[0]
  assert.equal(stockTrade(buy(1n,tokenOnly),[{...local,mint:tokenOnly.id}]),undefined)
  assert.equal(stockTrade(buy(1n,stockMatches('TDGx')[0])).ticker,'TDG')
})

test('a SOL or other stock counter requires a fresh USD conversion',()=>{
  const trade=buy(500000000n,nvda,share,sol)
  const cache=prices({'SOL-USD':200,NVDA:100})
  assert.equal(compare(trade,cache).price,100)
  cache.stocks['SOL-USD'].time-=61000
  assert.equal(compare(trade,cache).percent,undefined)
  cache.stocks['USD/SOL']={price:0.005,time:now}
  assert.equal(compare(trade,cache).price,100)
  assert.equal(compare(buy(share,nvda,share,jup)).percent,undefined)
  const cross=buy(share/2n,nvda,share,apple)
  assert.equal(compare(cross,prices({AAPL:206,NVDA:100})).percent,3)
  assert.equal(compare(cross).percent,undefined)
})

test('a missing or expired quote, unpriced schedule or unusable amount never creates a spread',()=>{
  for(const cache of [{},prices({NVDA:50},now-6*86400000),{stocks:{NVDA:{time:now,price:Infinity}}}]){
    assert.equal(compare(buy(),cache).yahoo,null)
    assert.equal(compare(buy(),cache).warning,undefined)
  }
  assert.equal(compare(buy(),prices({NVDA:101},now-360000)).yahoo.stockStatus,'delayed')
  for(const trade of [{...buy(),mode:'dca',out:undefined},buy(1n,nvda,0n),buy(1n,{...nvda,multiplier:0n})]){
    const value=compare(trade)
    assert.equal(value.yahoo.price,100)
    assert.equal(value.percent,undefined)
  }
})
