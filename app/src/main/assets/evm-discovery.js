import {evmId} from './price-assets.js'
import {contractMarket} from './contract-market.js'
import {failureReason,scanMarket} from './evm-fallback.js'

// The bridge constructs fixed Blockscout v2 URLs. Never follow a URL, fetch
// an icon or use indexed prices, decimal counts or market IDs. Index balances
// are evidence of a possible discrepancy only, never a source of wallet value.
export const indexHosts={ethereum:'eth.blockscout.com',arbitrum:'arbitrum.blockscout.com'}
const limit=2048
// Bound extra work when a provider returns empty data for an entire batch.
const retryLimit=16
const decimal=/^\d{1,100}(?:\.\d{1,100})?(?:[Ee][+-]?\d{1,3})?$/
function cursorError(){
  return Object.assign(Error(),{name:'CursorError'})
}
function nextPage(params){
  if(params==null)return
  const {id,value,fiat_value}=params
  if(!/^\d{1,20}$/.test(id)||!decimal.test(value)||fiat_value!=null&&!decimal.test(fiat_value))throw cursorError()
  return {id:String(id),value:String(value),fiat_value:String(fiat_value??null)}
}

// Both endpoints are scoped to the same chain, host and approved owner.
// Paginated responses can contain valid earlier pages even if a cursor fails.
async function readIndex(evmPage,chain,owner,collect){
  const seen=new Set()
  let cursor
  do{
    const page=await evmPage({chain,owner,cursor})
    if(!Array.isArray(page?.items)||page.error)throw new SyntaxError()
    collect(page.items)
    if(page.next_page_params===undefined&&page.items.length>=50)throw cursorError()
    cursor=nextPage(page.next_page_params)
    if(cursor){
      if(seen.has(cursor.id)||!page.items.length)throw cursorError()
      if(seen.size>=99)throw new RangeError()
      seen.add(cursor.id)
    }
  }while(cursor)
}

function metadata(chain,id,token){
  const symbol=typeof token.symbol==='string'?token.symbol.trim():''
  const name=typeof token.name==='string'?token.name:''
  const market=contractMarket(chain,id)
  const spam=token.is_spam===true||token.is_scam===true||/^(spam|scam|malicious)$/i.test(token.reputation)||
    /https?:|www\.|(?:^|\s)t\.me\/|[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/i.test(name+' '+symbol)||
    !market&&/(?:claim|airdrop|visit|redeem|\.com\b|\.org\b|\.xyz\b)/i.test(name+' '+symbol)
  return {symbol:market?.symbol||(/^[\p{L}\p{N}._$+-]{1,24}$/u.test(symbol)?symbol:''),spam}
}

function evmBatchSummary({checked,total,failure,retried}){
  if(!total)return '已核對已知合約。'
  const count='節點已核對 '+checked+' / '+total+' 筆行情合約'
  const extra=retried?'，含單獨補查成功 '+retried+' 筆':''
  return count+extra+(failure?'，批次查詢中斷（'+failure+'）。':checked<total?'，仍有 '+(total-checked)+' 筆未回覆有效餘額。':'。')
}

async function supplement(chain,owners,{evmPage,step,tracked,candidates,hints,include,recovery}){
  const reasons=new Set()
  if(!evmPage)return reasons
  const blocked=error=>[401,403,429].includes(error.status)||error.retryAfterMs>0
  for(const owner of owners){
    const reported=new Set()
    function collect(items){
      let malformed=false
      for(const item of items){
        const token=item?.token
        if(!token?.type){malformed=true;continue}
        if(token.type!=='ERC-20'||item.token_id!=null)continue
        const address=token.address_hash??token.address
        if(!evmId(address))continue
        const id=address.toLowerCase()
        if(!include(id))continue
        if(!tracked.has(id)&&!candidates.has(id)&&candidates.size>=limit)throw new RangeError()
        if(!reported.has(id)&&typeof item.value==='string'&&/^\d{1,78}$/.test(item.value)&&BigInt(item.value)>0n){
          reported.add(id)
          hints.set(id,(hints.get(id)||0n)+BigInt(item.value))
        }
        if(tracked.has(id))continue
        const info=metadata(chain,id,token)
        if(candidates.get(id)?.spam)info.spam=true
        candidates.set(id,info)
      }
      if(malformed)throw new SyntaxError()
    }
    try{
      await readIndex(evmPage,chain,owner,collect)
    }catch(error){
      const primary=failureReason(error)
      // Both paths use the same host. Stop on access denials and rate limits.
      if(blocked(error)){
        reasons.add(primary)
        break
      }
      if(error instanceof RangeError)reasons.add(primary)
      else try{
        const all=await evmPage({chain,owner,all:true})
        if(!Array.isArray(all))throw new SyntaxError()
        collect(all)
        recovery.alternate++
      }catch(second){
        reasons.add(primary)
        reasons.add(failureReason(second))
        if(blocked(second))break
      }
    }
    step?.()
  }
  return reasons
}

async function readDecimals(to,rpc){
  try{
    const value=Number(await rpc('eth_call',[{to,data:'0x313ce567'},'latest'],true))
    if(value<=255)return value
  }catch(error){
    if(error.name==='AbortError')throw error
  }
}

// Individual reads are the only source of wallet amounts. Finish the known
// contracts before scanning, then check any new candidates just once, even
// when an optional index later mentions the same contract.
async function observe(to,owners,rpc){
  const read=data=>rpc('eth_call',[{to,data},'latest'],true)
  const result={}
  try{
    let units=0n
    for(const owner of owners){
      units+=BigInt(await read('0x70a08231'+owner.slice(2).padStart(64,'0')))
    }
    result.units=units
    if(units>0n)result.decimals=await readDecimals(to,rpc)
  }catch(error){
    if(error.name==='AbortError')throw error
  }
  return result
}

export async function discoverTokens(chain,owners,tracked,rpc,add,options,details){
  const {evmPage,previousTokens={},onWarning,reserve,step}=options
  const candidates=new Map()
  const hints=new Map(),excluded=new Set(owners)
  const include=id=>evmId(id)&&!excluded.has(id)&&!/^0xe{40}$/.test(id)&&(!options.incremental||options.changes.has(id))
  // Migrate already held market contracts from pre-discovery snapshots.
  for(const [key,qty] of Object.entries(options.previousBalances||{})){
    const id=key.toLowerCase()
    if(qty>0&&include(id)&&!tracked.has(id)){
      const market=contractMarket(chain,id)
      if(market)candidates.set(id,{symbol:market.symbol,spam:false})
    }
  }
  for(const [id,info] of Object.entries(previousTokens)){
    if(options.heldOnly&&options.previousBalances?.[info.key||id]===0)continue
    if(include(id)&&!tracked.has(id))candidates.set(id,{symbol:info.symbol,spam:!!info.spam})
  }
  for(const id of options.changes||[]){
    if(include(id)&&!tracked.has(id)&&!candidates.has(id))
      candidates.set(id,{symbol:contractMarket(chain,id)?.symbol||'',spam:!!previousTokens[id]?.spam})
  }
  const recovery={alternate:0,scans:0,checked:0,total:0}
  const misses=new Map(),batchPositive=new Set()
  const observed=new Map()
  async function verifyNew(){
    const count=candidates.size-observed.size
    if(!count)return
    reserve?.(count)
    for(const id of candidates.keys()){
      if(observed.has(id))continue
      observed.set(id,await observe(id,owners,rpc))
      step?.()
    }
  }
  await verifyNew()
  if(options.evmBatch)for(const owner of owners){
    const eligible=id=>include(id)&&!tracked.has(id)&&!candidates.has(id)
    options.onScan?.(true)
    const scan=await scanMarket(chain,owner,eligible,options,(id,held)=>{
      if(held===null){
        if(misses.size<retryLimit||misses.has(id))misses.set(id,(misses.get(id)||0)+1)
        return
      }
      if(candidates.size>=limit)throw new RangeError()
      batchPositive.add(id)
      candidates.set(id,{symbol:contractMarket(chain,id).symbol,spam:false})
    })
    options.onScan?.(false)
    recovery.scans++
    recovery.checked+=scan.checked
    recovery.total+=scan.total
    if(scan.failure)recovery.failure=scan.failure
    step?.()
  }
  const retryOnly=new Set()
  for(const id of misses.keys()){
    if(candidates.has(id)||candidates.size>=limit)continue
    candidates.set(id,{symbol:contractMarket(chain,id).symbol,spam:false})
    retryOnly.add(id)
  }
  await verifyNew()
  // A successful RPC scan still cannot enumerate contracts absent from the
  // directory. Only ask for extra candidates with an explicit per-chain grant.
  const reasons=await supplement(chain,owners,{evmPage,step,tracked,candidates,hints,include,recovery})
  await verifyNew()
  const discovered=details.discovered={}
  // A holdings refresh has no new index or batch evidence. If the direct
  // result is still zero, keep the discrepancy pending until a full scan.
  function keepDispute(id){
    const prior=previousTokens[id]
    if(options.heldOnly&&prior?.unverified&&(prior.indexUnits||prior.batchPositive))discovered[id]=prior
  }
  function disputed(id,info,decimals){
    const raw=hints.get(id).toString()
    const indexed=Number.isInteger(decimals)?Number(raw+'e-'+decimals):null
    discovered[id]={...info,unverified:true,indexUnits:raw,indexed}
    onWarning?.('部分 ERC-20 的索引有餘額，但節點回覆 0。請查看待核對的持倉。')
  }
  for(const [id,{key,positive,decimals}] of tracked){
    if(!positive&&hints.has(id))disputed(id,{key},decimals)
    else if(!positive)keepDispute(id)
  }
  for(const [to,info] of candidates){
    if(info.spam&&previousTokens[to]?.visible)info.visible=true
    const {units,decimals}=observed.get(to)
    if(units!==undefined&&misses.has(to)){
      recovery.checked+=misses.get(to)
      recovery.retried=(recovery.retried||0)+misses.get(to)
    }
    if(units===0n){
      if(hints.has(to)){
        // The optional index may supply the first positive hint after a
        // successful zero read. Only the node can provide its display scale.
        disputed(to,info,await readDecimals(to,rpc))
      }else if(batchPositive.has(to)){
        discovered[to]={...info,unverified:true,batchPositive:true}
        onWarning?.('批次查到正餘額，單獨核對時回覆 0。請查看待核對的持倉。')
      }else keepDispute(to)
    }else if(decimals!==undefined){
      add(to,units.toString(),decimals)
      discovered[to]={...info,decimals}
    }else if(units===undefined&&retryOnly.has(to)&&!hints.has(to)){
      recovery.unresolved??=[]
      recovery.unresolved.push(to)
    }else{
      // Never value partial balances or invent a scale for a non-standard token.
      discovered[to]={...info,unverified:true,...(units!==undefined?{units:units.toString()}:{})}
      onWarning?.('部分 ERC-20 餘額或小數位無法核對，未納入市值。')
    }
  }
  if(recovery.alternate||recovery.scans||reasons.size)details.recovery=recovery
  if(recovery.scans||reasons.size){
    const extra=reasons.size?'Blockscout 補充查詢未完成（'+[...reasons].join('、')+'）。目錄外的代幣可能漏列。':''
    recovery.message=evmBatchSummary(recovery)+extra
    if(extra||recovery.failure||recovery.checked<recovery.total)onWarning?.(recovery.message)
  }
}
