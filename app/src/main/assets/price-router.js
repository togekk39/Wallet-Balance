import {canonicalId,saveSpot,refreshPrices,tokenUnit,referenceRate} from './quotes.js'
import {confirmedAsset,identity,providerId,spotKey} from './price-assets.js'
import {liquidityCheck} from './liquidity.js'
import {JupiterPriceProvider,DexScreenerPriceProvider,OsmosisPriceProvider,CoinGeckoPriceProvider} from './price-providers.js'

const providers={
  solana:new JupiterPriceProvider(),
  ethereum:new DexScreenerPriceProvider('ethereum'),
  arbitrum:new DexScreenerPriceProvider('arbitrum')
}
const sqs=new OsmosisPriceProvider()
const minimum={jupiter:2050,dex:250,sqs:1000,gecko:1000,compare:1000}
const minute=60000
const positive=n=>Number.isFinite(n)&&n>0
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const inflight=new WeakMap()

// Only public fields are passed to the price worker. In particular, no
// unconfigured mint from a balance scan is copied into a job.
export function priceTargets(assets,approved){
  const tokens=new Map(),ids=new Set()
  for(const a of assets){
    const coingecko=canonicalId(a.coingecko)
    if(approved&&confirmedAsset(a)){
      const d=identity(a)
      if(coingecko)d.coingecko=coingecko
      tokens.set(spotKey(d,''),d)
    }else if(coingecko)ids.add(coingecko)
  }
  return tokens.size?{assets:[...tokens.values()],ids:[...ids]}:{ids:[...ids]}
}

function failure(error,now,tries){
  const status=Number.isInteger(error?.status)&&error.status>=100&&error.status<=599?error.status:null
  const reason=status?'http':error instanceof SyntaxError?'format':'network'
  const delay=[401,403].includes(status)?15*minute:status===429?minute:Math.min(minute,5000*2**Math.min(tries,4))
  const retry=now+Math.max(delay,positive(error?.retryAfterMs)?error.retryAfterMs:0)
  return {status,reason,retry,tries:tries+1}
}

function newer(old,next){
  if(!positive(old?.price))return true
  if(next.blockId&&old.blockId&&old.source===next.source&&next.blockId<old.blockId)return false
  return (next.observedAt??next.fetchedAt)>=(old.observedAt??old.fetchedAt)
}
function record(cache,d,unit,q,now,source,fallback=false,fx=null){
  const key=spotKey(d,unit)
  const row={...identity(d),price:q.price,currency:unit,change24h:q.change24h??null,source,
    observedAt:q.observedAt??null,fetchedAt:now,liquidity:q.liquidity??null,stale:false,fallback}
  if(d.coingecko)row.coingecko=d.coingecko
  if(q.blockId!=null)row.blockId=q.blockId
  if(q.quoteDenom)row.quoteDenom=q.quoteDenom
  if(q.pool)row.pool=q.pool
  if(fx)row.fx=fx
  if(fallback&&!cache.spots[key]){
    const latest=cache.entries?.[unit+':'+d.coingecko]?.series?.at(-1)
    if(latest&&latest[0]>(row.observedAt??now))return false
  }
  if(!positive(q.price)||!newer(cache.spots[key],row))return false
  cache.spots[key]=row
  delete cache.spotErrors[key]
  return true
}

function convert(q,fx,unit){
  if(unit!=='USD'&&!fx||q.quoteDenom&&!positive(fx?.usdcUsd))return null
  const price=q.price*(q.quoteDenom?fx.usdcUsd:1)*(unit==='USD'?1:fx.rate)
  const change24h=unit==='USD'?q.change24h:q.change24h!=null&&positive(fx.relative)?
    (100+q.change24h)*fx.relative-100:null
  return positive(price)?{...q,price,change24h}:null
}

function trim(cache){
  for(const records of [cache.spots,cache.spotErrors,cache.spotAttempts]){
    const keys=Object.keys(records)
    const age=k=>records[k].fetchedAt??records[k]
    if(keys.length>1024)for(const k of keys.sort((a,b)=>age(b)-age(a)).slice(1024))delete records[k]
  }
}

export class PriceRouter {
  constructor(cache,get,{valid=()=>true,now=Date.now,wait=sleep,progress=()=>{}}={}){
    Object.assign(this,{cache,get,valid,now,wait,progress})
  }
  refresh(targets,unit,force=false){
    if(!this.valid()||!/^[A-Z]{3,5}$/.test(unit))return Promise.resolve(0)
    const {cache}=this
    const pending=inflight.get(cache)||new Map()
    const key=JSON.stringify([unit,force,targets.assets,targets.ids,targets.liquidity])
    const prior=pending.get(key)
    if(prior&&prior.valid())return prior.task
    const task=this.run(targets,unit,force).finally(()=>{
      if(pending.get(key)?.task===task)pending.delete(key)
    })
    pending.set(key,{task,valid:this.valid})
    inflight.set(cache,pending)
    return task
  }

  // Single observation entry point for a batch or a future subscription.
  // The caller pairs a normalized tick with its authorized descriptor.
  // Applying a tick has no network side effects, including for missing FX.
  applyObservation(d,unit,q,fx=null,fetchedAt=this.now()){
    if(!this.valid()||!providerId(d)||!/^[A-Z]{3,5}$/.test(unit)||!positive(q?.price))return 'missing'
    const {cache}=this
    const provider=providers[d.chain]||sqs
    if(provider===sqs&&!q.quoteDenom)return 'missing'
    if(q.observedAt!=null&&(!positive(q.observedAt)||q.observedAt<fetchedAt-15*minute||
        q.observedAt>fetchedAt+minute))return 'older'
    cache.spots??={}
    cache.spotErrors??={}
    const dollar=convert(q,fx,'USD')
    if(unit!=='USD'&&dollar)record(cache,d,'USD',dollar,fetchedAt,provider.name,false,q.quoteDenom?fx:null)
    const local=tokenUnit[unit]&&d.coingecko===tokenUnit[unit]?
      {...q,price:1,change24h:0}:unit==='USD'?dollar:convert(q,fx,unit)
    if(!local)return 'fx'
    if(!record(cache,d,unit,local,fetchedAt,provider.name,false,fx))return 'older'
    if(cache.spotAttempts)delete cache.spotAttempts[spotKey(d,unit)]
    return null
  }

  // No synchronous sleeps on the UI thread. The native transport also
  // spaces the requests across WebView/foreground-service transitions.
  async request(bucket,url){
    const {cache,valid,now,wait,get}=this
    const limits=cache.priceLimits
    const slot=limits[bucket]??={}
    if(slot.issue?.retry>now())throw slot.issue
    const at=Math.max(now(),slot.next||0)
    slot.next=at+minimum[bucket]
    if(at>now())await wait(at-now())
    if(!valid())throw Error('cancel')
    if(slot.issue?.retry>now())throw slot.issue
    try{
      const result=await get(url)
      if(Number(result?.status?.error_code)===429)throw Object.assign(Error('limit'),{status:429})
      if(valid())delete slot.issue
      return result
    }catch(error){
      if(valid())slot.issue=failure(error,now(),slot.issue?.tries||0)
      throw error
    }
  }

  async run({assets=[],ids=[],liquidity=[]},unit,force){
    const {cache,valid,now,progress}=this
    const groups=new Map(),missing=new Map()
    let hits=0
    cache.spots??={}
    cache.spotErrors??={}
    cache.spotAttempts??={}
    cache.priceLimits??={}
    cache.priceCursor??={}
    const start=now()
    // Share each provider batch with wallet prices. Watch-only identifiers
    // need neither FX nor a fallback price and never enter the valuation cache.
    const observe=liquidity.length?liquidityCheck(cache,liquidity):null
    function include(d,check){
      const id=providerId(d)
      if(!id)return
      const provider=providers[d.chain]||sqs
      if(!groups.has(provider))groups.set(provider,new Map())
      const group=groups.get(provider)
      if(!group.has(id))group.set(id,{prices:[]})
      if(check)group.get(id).check=d
      else group.get(id).prices.push(d)
    }
    for(const d of assets)include(d,false)
    for(const d of liquidity)include(d,true)
    // An FX lookup may already have returned a missing stablecoin's price.
    const lookups=new Map()
    const gecko=url=>{
      const bucket=url.startsWith('https://api.coingecko.com/')?'gecko':'compare'
      if(!lookups.has(url))lookups.set(url,this.request(bucket,url))
      return lookups.get(url)
    }
    let reference
    const rates=()=>reference??=referenceRate(unit,cache,gecko,now,groups.has(sqs))
    const fail=(d,provider,issue)=>{
      const key=spotKey(d,unit)
      const old=cache.spots[key]
      const error={source:provider.name,reason:issue?.reason||'missing',status:issue?.status??null,
        retry:issue?.retry||null,fetchedAt:now()}
      cache.spotErrors[key]=error
      const last=cache.spotAttempts[key]
      if(!force&&last&&start-last<minute){
        if(old&&!old.fallback)old.stale=true
        return
      }
      if(!d.coingecko){
        if(old)old.stale=true
        return
      }
      missing.set(key,d)
    }

    const primary=async([provider,items])=>{
      const list=[...items.keys()]
      if(list.length>provider.limit)list.sort()
      const limit=cache.priceLimits[provider.name]??={}
      const scope=unit+':'+[...list].sort().join(',')
      if(!force&&limit.scope===scope&&now()-limit.last<4800)return
      limit.scope=scope
      const cursor=cache.priceCursor[provider.name]||0
      const batches=Math.ceil(list.length/provider.limit)
      for(let i=0;i<(force?batches:1)&&valid();i++){
        const pos=(force?i:cursor%batches)*provider.limit
        const batch=list.slice(pos,pos+provider.limit)
        cache.priceCursor[provider.name]=(pos/provider.limit+1)%batches
        limit.last=now()
        let result,issue
        const liquidityOverrides=observe?new Map():null
        try{result=await provider.fetch(batch,url=>this.request(provider.bucket,url),liquidityOverrides)}
        catch(error){
          result=new Map()
          // Transport failures and requests held for cooldown share the same
          // retry deadline. A provider can also reject a successful response.
          issue=cache.priceLimits[provider.bucket]?.issue||
            {reason:error instanceof SyntaxError?'format':'network'}
        }
        if(!valid())return
        const fetchedAt=now()
        const needsRate=(provider===sqs||unit!=='USD')&&batch.some(id=>items.get(id).prices.length&&result.has(id))
        const fx=needsRate?await rates():null
        if(!valid())return
        let changed=false
        for(const id of batch){
          const q=result.get(id)
          const {prices,check}=items.get(id)
          if(check){
            observe(check,liquidityOverrides.get(id)??q,issue,fetchedAt)
            changed=true
          }
          for(const d of prices){
            if(!q){
              fail(d,provider,cache.priceLimits[provider.bucket]?.issue)
              continue
            }
            const reason=this.applyObservation(d,unit,q,fx,fetchedAt)
            if(!reason){
              hits++
              changed=true
            }else fail(d,provider,{reason})
          }
        }
        // A quick network can publish a checkpoint before a slow one finishes.
        if(changed&&valid())await progress(hits)
      }
    }
    await Promise.all([...groups].map(primary))
    if(!valid())return 0

    const legacy=[...new Set(ids.map(canonicalId).filter(Boolean))].filter(id=>{
      const key=unit+':'+id
      return force||!(start-cache.entries?.[key]?.spotChecked<minute||start-cache.spotAttempts[key]<minute)
    })
    const needed=[...new Set([...legacy,...[...missing.values()].map(d=>d.coingecko)])]
    if(needed.length){
      const rows=await new CoinGeckoPriceProvider().fetch(needed,unit,cache,gecko,now)
      if(!valid())return 0
      for(const [key,d] of missing){
        cache.spotAttempts[key]=now()
        const q=rows.get(unit+':'+d.coingecko)
        const issue=cache.spotErrors[key]
        if(q&&record(cache,d,unit,q,now(),q.source,true)){
          hits++
          cache.spotErrors[key]=issue
          const dollar=rows.get('USD:'+d.coingecko)
          if(unit!=='USD'&&dollar)record(cache,d,'USD',dollar,now(),dollar.source,true)
        }else{
          const old=cache.spots[key]
          if(old)old.stale=true
          const secondary=cache.priceLimits.gecko?.issue||cache.priceLimits.compare?.issue
          issue.fallbackStatus=secondary?.status??null
          issue.fallbackReason=q?'older':secondary?.reason||'missing'
        }
      }
      for(const id of legacy){
        cache.spotAttempts[unit+':'+id]=now()
        for(const currency of new Set([unit,'USD'])){
          const q=rows.get(currency+':'+id)
          if(q&&saveSpot(cache,id,currency,q.price,q.change24h,q.observedAt/1000,q.source)&&currency===unit)hits++
        }
      }
    }
    trim(cache)
    return hits
  }
}

export function refreshTokens(targets,unit,cache,get,force=false,options={}){
  if(options.valid&&!options.valid())return Promise.resolve(0)
  if(!targets.assets?.length&&!targets.liquidity?.length&&!options.routed)return refreshPrices(targets.ids.map(coingecko=>({coingecko})),unit,cache,
    url=>options.valid&&!options.valid()?Promise.reject(Error('cancel')):get(url),force)
  return new PriceRouter(cache,get,options).refresh(targets,unit,force)
}
