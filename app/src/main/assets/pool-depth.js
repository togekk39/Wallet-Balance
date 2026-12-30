import {confirmedAsset,evmPreset,identity,providerId,registeredDenom,usesDirectPrice,wrapped} from './price-assets.js'
import {stable} from './chain.js'
import {stockByMint} from './stock-identity.js'
import {canonicalId} from './quotes.js'
import {osmosisKey,osmosisLabel} from './osmosis-book.js'
import {dexPool} from './price-providers.js'
import decimals from './vendor/osmosis.js'
import stockTokens from './vendor/stock-tokens.js'

const publicPools=new Map([
  ['solana','solana:'+wrapped.solana],['ethereum','ethereum:'+wrapped.ethereum],
  ['usd-coin','solana:'+stable.USDC],['tether','solana:'+stable.USDT]
])
const listedPools=new Set(publicPools.values())
for(const rows of Object.values(stockTokens)){
  for(const [,mint,eth,arbitrum,id] of rows){
    const key='solana:'+mint
    publicPools.set(id,key)
    listedPools.add(key)
    listedPools.add('ethereum:'+eth)
    if(arbitrum)listedPools.add('arbitrum:'+eth)
  }
}

// A holding must keep its own on-chain identity. Only public search entries
// lacking a chain can resolve a representative pool from their CoinGecko ID.
export function poolKey(a,cfg){
  if(a.equity||!usesDirectPrice(a))return ''
  if(a.chain||a.mint){
    const id=providerId(identity(a))
    if(!confirmedAsset(a)){
      // An exact match in the bundled registry is safe to resolve on the
      // detail screen, even when the wallet has no price rule for it.
      const key=cfg&&unconfirmedPool(a,cfg)
      if(!key)return ''
      const known=listedPools.has(key)||id===wrapped[a.chain]||
        (a.chain==='solana'?stockByMint(id):evmPreset(a.chain,id))
      return known?key:''
    }
    if(Object.hasOwn(wrapped,a.chain))return a.chain+':'+id
    return registeredDenom(id)?'osmosis:'+id:''
  }
  const id=a.publicQuote&&canonicalId(a.coingecko)
  if(!id)return ''
  if(publicPools.has(id))return publicPools.get(id)
  const osmo=osmosisKey(a)
  return osmo?'osmosis:'+osmo.slice(5):'coin:'+id
}

// A scan must never supply an owner address, a peg's underlying ID or a
// user-entered ticker. Unrecognized contracts require a one-visit review.
export function unconfirmedPool(a,cfg){
  if(!a||a.equity||!Object.hasOwn(wrapped,a.chain)||a.mint==='@native')return ''
  const id=providerId(identity(a))
  if(!id||Object.values(cfg).some(c=>c?.addresses?.some(s=>s.toLowerCase()===id.toLowerCase())))return ''
  return a.chain+':'+id
}

function platformKey(id,coin){
  if(coin?.id!==id||!coin.platforms||typeof coin.platforms!=='object')throw new SyntaxError()
  const platforms=new Map([['solana','solana'],['ethereum','ethereum'],['arbitrum-one','arbitrum']])
  for(const name of [coin.asset_platform_id,...platforms.keys()]){
    const chain=platforms.get(name)
    const assetId=coin.platforms[name]
    if(!chain||assetId==='@native')continue
    const address=providerId({chain,assetId})
    if(address)return chain+':'+address
  }
  return ''
}

function osmosisPool(row,id){
  // A partial USD valuation cannot stand for the whole pool. The two
  // on-chain quantities are still useful, including for SEI and UX.
  const {type,balances,liquidity_cap:cap,liquidity_cap_error:error}=row||{}
  const key=row?.chain_model?.id
  if(![0,1,2].includes(type)||!Number.isSafeInteger(key)||key<=0||
      !Array.isArray(balances)||balances.length!==2||!balances.some(c=>c?.denom===id))return null
  const usd=!error&&/^[1-9]\d{0,29}$/.test(cap)?Number(cap):null
  const sides=[]
  for(const coin of balances){
    const denom=coin?.denom
    if(!registeredDenom(denom)||typeof coin.amount!=='string'||!/^\d{1,78}$/.test(coin.amount))return null
    sides.push({symbol:osmosisLabel(denom),amount:Number(coin.amount)/10**decimals[denom]})
  }
  if(balances[0].denom===balances[1].denom)return null
  return {key,venue:'#'+key,usd,sides:balances[0].denom===id?sides:sides.reverse()}
}

export function deepestPools(key,packet){
  const [chain,id]=key.split(':'),osmo=chain==='osmosis'
  const rows=osmo?packet?.data??packet:packet
  if(!Array.isArray(rows))throw new SyntaxError()
  const pools=new Map()
  for(const row of rows){
    const pool=osmo?osmosisPool(row,id):dexPool(chain,id,row)
    if(pool&&!pools.has(pool.key))pools.set(pool.key,pool)
  }
  return [...pools.values()].sort((a,b)=>(b.usd??-1)-(a.usd??-1)||
    (b.sides[0].amount??0)-(a.sides[0].amount??0)).slice(0,3)
}

// A snapshot belongs to the active detail only. The public SQS directory
// is shared briefly across denoms so changing tokens needn't redownload it.
export function poolFeed(request,changed,now=Date.now){
  let current,directory
  const cooldown=new Map()
  async function refresh(force=true){
    const view=current
    if(!view||view.loading)return
    view.loading=true
    view.error=''
    view.retry=0
    changed()
    let service
    async function read(key){
      service=key.split(':')[0]
      if(service!=='osmosis'&&service!=='coin')service='dex'
      const retry=cooldown.get(service)
      if(retry>now())throw {retry}
      return request(key)
    }
    try{
      let target=view.target||view.key
      if(target.startsWith('coin:')){
        const coin=await read(target)
        if(view!==current)return
        target=view.target=platformKey(target.slice(5),coin)
      }
      if(!target){view.rows=[];return}
      const osmo=target.startsWith('osmosis:')
      if(osmo&&(force||!directory||now()-directory.time>=60000)){
        const rows=await read('osmosis')
        if(view!==current)return
        directory={rows,time:now()}
      }
      const packet=osmo?directory.rows:await read(target)
      if(view!==current)return
      view.rows=deepestPools(target,packet)
      view.time=osmo?directory.time:now()
    }catch(e){
      if(view!==current)return
      view.error=e.status===404?'missing':'failed'
      if(e.status===404){
        view.rows=[]
        view.time=0
        if(service==='osmosis')directory=null
      }
      view.status=e.status
      if(e.retry||e.status===429||e.retryAfterMs>0){
        view.retry=e.retry||now()+Math.max(1000,e.retryAfterMs||60000)
        cooldown.set(service,Math.max(cooldown.get(service)||0,view.retry))
      }
    }finally{
      view.loading=false
      if(current===view)changed()
    }
  }
  function watch(key){
    if(current?.key===key)return
    current=key?{key,target:key}:null
    if(current)refresh(false)
  }
  return {watch,refresh,clear(){current=directory=null},get snapshot(){return current}}
}
