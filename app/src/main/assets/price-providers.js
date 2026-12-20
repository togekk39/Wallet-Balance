import {canonicalId,refreshPrices} from './quotes.js'
import {evmId,usdcDenoms,wrapped} from './price-assets.js'

const positive=v=>Number.isFinite(v)&&v>0
const usd=v=>positive(v)&&v<1e12
const change=v=>Number.isFinite(v)&&v>=-100?v:null
const fresh=(time,now)=>Number.isSafeInteger(time)&&time<=now+60000&&time>=now-15*60000
const decimal=v=>typeof v==='string'&&/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(v)?Number(v):v
const common=(price,change24h=null,liquidity=null)=>({price,change24h,liquidity,observedAt:null})

// Providers return public observations keyed by the requested identifier.
// A future subscription can deliver the same observations to the router.
export class JupiterPriceProvider {
  name='Jupiter'
  bucket='jupiter'
  limit=50
  async fetch(ids,get,liquidityOverrides){
    const data=await get('https://api.jup.ag/price/v3?ids='+ids.join(','))
    if(!data||typeof data!=='object'||Array.isArray(data)||data.error||data.message||data.status)throw new SyntaxError('Jupiter')
    const result=new Map()
    for(const id of ids){
      const q=data[id]
      // A mint absent from a successful response has no trading quote.
      // Preserve an explicit zero's block for ordering without pricing it.
      // Incomplete observations cannot establish a liquidity baseline.
      if(q===undefined)continue
      if(q?.blockId!=null&&(!Number.isSafeInteger(q.blockId)||q.blockId<=0)){
        liquidityOverrides?.set(id,{reason:'block'})
        continue
      }
      if(q?.liquidity===0){
        liquidityOverrides?.set(id,{liquidity:0,blockId:q.blockId})
        continue
      }
      if(!usd(q?.usdPrice)||q.liquidity!=null&&!positive(q.liquidity)){
        liquidityOverrides?.set(id,{reason:!usd(q?.usdPrice)?'price':'liquidity'})
        continue
      }
      if(q.liquidity==null)liquidityOverrides?.set(id,{reason:'liquidity'})
      // Jupiter's usdPrice already prices one displayed Token-2022 unit.
      // Never apply the mint multiplier twice or substitute the underlying
      // stockData.price, its timestamp, or scaledUiConfig.usdPricePrescaled.
      // createdAt is mint creation time. It is not a price observation.
      result.set(id,{...common(q.usdPrice,change(q.priceChange24h),q.liquidity??null),blockId:q.blockId??null})
    }
    return result
  }
}

const stable={
  ethereum:new Set(['0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48','0xdac17f958d2ee523a2206206994597c13d831ec7','0x6b175474e89094c44da98b954eedeac495271d0f']),
  arbitrum:new Set(['0xaf88d065e77c8cc2239327c5edb3a432268e5831','0xff970a61a04b1ca14834a43f5de4533ebddb5cc8','0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9','0xda10009cbd5d07dd0cecc66161fc93d7c9000da1'])
}
function reliablePool(rows){
  // Require an independent majority if pools differ sharply. A single
  // anomalous high-liquidity pool must not be able to move the median.
  const sorted=rows.sort((a,b)=>a.price-b.price)
  if(!sorted.length)return null
  const median=sorted[Math.floor(sorted.length/2)].price
  const close=sorted.filter(q=>Math.max(q.price,median)/Math.min(q.price,median)<=1.15)
  if(close.length<=sorted.length/2)return null
  const best=close.sort((a,b)=>b.liquidity-a.liquidity)[0]
  if(close.length===1&&(best.liquidity<25000||Math.abs(best.change24h)>300))return null
  return best
}
export class DexScreenerPriceProvider {
  bucket='dex'
  limit=30
  constructor(chain){
    if(!['ethereum','arbitrum'].includes(chain))throw Error('chain')
    this.chain=chain
    this.name='DEX Screener · '+(chain==='ethereum'?'Ethereum':'Arbitrum')
  }
  async fetch(ids,get,liquidityOverrides){
    const chain=this.chain
    const data=await get('https://api.dexscreener.com/tokens/v1/'+chain+'/'+ids.join(','))
    if(!Array.isArray(data)||data.length&&!data.some(pair=>pair?.chainId===chain))throw new SyntaxError('DEX Screener')
    const pools=new Map(ids.map(id=>[id,new Map()]))
    for(const pair of data){
      if(pair?.chainId!==chain)continue
      const base=pair.baseToken?.address,quote=pair.quoteToken?.address
      if(!evmId(base)||!evmId(quote)||!evmId(pair.pairAddress))continue
      const id=base.toLowerCase(),other=quote.toLowerCase()
      if(!pools.has(id)||id===other||!stable[chain].has(other)&&other!==wrapped[chain])continue
      const price=decimal(pair.priceUsd),liquidity=pair.liquidity?.usd
      if(liquidity===0||positive(liquidity)&&liquidity<10000)continue
      if(!usd(price)||!positive(liquidity)){
        liquidityOverrides?.set(id,{reason:!positive(liquidity)?'liquidity':'price'})
        continue
      }
      if(stable[chain].has(id)&&(price<0.7||price>1.3))continue
      if(stable[chain].has(other)&&pair.priceNative!=null){
        const ratio=price/decimal(pair.priceNative)
        if(!positive(ratio)||ratio<0.8||ratio>1.2)continue
      }
      pools.get(id).set(pair.pairAddress.toLowerCase(),common(price,change(pair.priceChange?.h24),liquidity))
    }
    const result=new Map()
    for(const [id,group] of pools){
      // A valid pool for this contract supersedes incomplete sibling pairs.
      if(group.size)liquidityOverrides?.delete(id)
      const best=reliablePool([...group.values()])
      if(best)result.set(id,best)
    }
    return result
  }
}

export class OsmosisPriceProvider {
  name='Osmosis SQS'
  bucket='sqs'
  limit=18
  async fetch(ids,get){
    const data=await get('https://sqs.osmosis.zone/tokens/prices?base='+ids.map(encodeURIComponent).join(','))
    const result=new Map()
    for(const id of ids){
      for(const quoteDenom of usdcDenoms){
        const price=decimal(data?.[id]?.[quoteDenom])
        if(!usd(price))continue
        result.set(id,{...common(price),quoteDenom})
        break
      }
    }
    return result
  }
}

// Keep the existing 24-ID batching, exact CryptoCompare whitelist and
// provider cooldowns. Route the observations without polluting history.
export class CoinGeckoPriceProvider {
  async fetch(ids,unit,cache,get,now=Date.now,compare=true){
    const result=new Map()
    await refreshPrices(ids.map(coingecko=>({coingecko})),unit,cache,get,true,
      (id,currency,price,delta,stamp,source)=>{
        const observedAt=stamp==null?null:stamp*1000
        if(!usd(price)||stamp!=null&&(!positive(stamp)||!fresh(observedAt,now())))return false
        result.set(currency+':'+canonicalId(id),{...common(price,change(delta)),observedAt,source})
        return true
      },compare)
    return result
  }
}
