import {evmId} from './price-assets.js'
import {contractMarket} from './contract-market.js'

// The bridge constructs fixed Blockscout v2 URLs. Never follow a URL, fetch
// an icon or use indexed prices, decimal counts or market IDs. Index balances
// are evidence of a possible discrepancy only, never a source of wallet value.
export const indexHosts={ethereum:'eth.blockscout.com',arbitrum:'arbitrum.blockscout.com'}
const limit=2048
const decimal=/^\d{1,100}(?:\.\d{1,100})?(?:[Ee][+-]?\d{1,3})?$/
function nextPage(params){
  if(params===null)return
  const {id,value,fiat_value}=params
  if(!/^\d{1,20}$/.test(id)||!decimal.test(value)||fiat_value!=null&&!decimal.test(fiat_value))throw Error()
  return {id:String(id),value:String(value),fiat_value:String(fiat_value??null)}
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

// A missing index entry cannot erase an existing holding. Recheck previous
// contracts as well as new candidates across every distinct watched address.
export async function discoverTokens(chain,owners,tracked,rpc,add,options,details){
  const {evmPage,previousTokens={},onWarning,reserve,step}=options
  const candidates=new Map()
  const hints=new Map(),excluded=new Set(owners)
  const include=id=>evmId(id)&&!excluded.has(id)&&!/^0xe{40}$/.test(id)
  // Migrate already held market contracts from pre-discovery snapshots.
  for(const [key,qty] of Object.entries(options.previousBalances||{})){
    const id=key.toLowerCase()
    if(qty>0&&include(id)&&!tracked.has(id)){
      const market=contractMarket(chain,id)
      if(market)candidates.set(id,{symbol:market.symbol,spam:false})
    }
  }
  for(const [id,info] of Object.entries(previousTokens)){
    if(include(id)&&!tracked.has(id))candidates.set(id,{symbol:info.symbol,spam:!!info.spam})
  }
  for(const owner of owners){
    const seen=new Set(),reported=new Set()
    try{
      let cursor
      do{
        const page=await evmPage({chain,owner,cursor})
        if(!Array.isArray(page?.items)||page.items.length>100||page.error)throw Error()
        for(const item of page.items){
          const token=item?.token
          const address=token?.address_hash??token?.address
          if(token?.type!=='ERC-20'||item.token_id!=null||!evmId(address))continue
          const id=address.toLowerCase()
          if(!include(id))continue
          if(!tracked.has(id)&&!candidates.has(id)&&candidates.size>=limit)throw Error()
          if(!reported.has(id)&&typeof item.value==='string'&&/^\d{1,78}$/.test(item.value)&&BigInt(item.value)>0n){
            reported.add(id)
            hints.set(id,(hints.get(id)||0n)+BigInt(item.value))
          }
          if(tracked.has(id))continue
          const info=metadata(chain,id,token)
          if(candidates.get(id)?.spam)info.spam=true
          candidates.set(id,info)
        }
        cursor=nextPage(page.next_page_params)
        if(cursor){
          if(seen.has(cursor.id)||seen.size>=99||!page.items.length)throw Error()
          seen.add(cursor.id)
        }
      }while(cursor)
    }catch(error){
      if(error.name==='AbortError')throw error
      onWarning?.('Blockscout 代幣清單不完整，已向節點核對已知合約。請稍後重新同步。')
    }
    step?.()
  }
  const discovered=details.discovered={}
  function disputed(id,info,decimals){
    const raw=hints.get(id).toString()
    const indexed=Number.isInteger(decimals)?Number(raw+'e-'+decimals):null
    discovered[id]={...info,unverified:true,indexUnits:raw,indexed}
    onWarning?.('部分 ERC-20 的索引有餘額，但節點回覆 0。請查看待核對的持倉。')
  }
  for(const [id,{key,positive,decimals}] of tracked){
    if(!positive&&hints.has(id))disputed(id,{key},decimals)
  }
  if(candidates.size)reserve?.(candidates.size)
  for(const [to,info] of candidates){
    if(info.spam&&previousTokens[to]?.visible)info.visible=true
    const read=data=>rpc('eth_call',[{to,data},'latest'],true)
    let total=0n,complete=false
    try{
      for(const owner of owners){
        total+=BigInt(await read('0x70a08231'+owner.slice(2).padStart(64,'0')))
      }
      complete=true
      if(total>0n||hints.has(to)){
        const decimals=Number(await read('0x313ce567'))
        if(decimals>255)throw Error()
        if(total===0n)disputed(to,info,decimals)
        else{
          add(to,total.toString(),decimals)
          discovered[to]={...info,decimals}
        }
      }
    }catch(error){
      if(error.name==='AbortError')throw error
      if(complete&&total===0n&&hints.has(to)){
        disputed(to,info)
        step?.()
        continue
      }
      // Never value partial balances or invent a scale for a non-standard token.
      discovered[to]={...info,unverified:true,...(complete?{units:total.toString()}:{})}
      onWarning?.('部分 ERC-20 餘額或小數位無法核對，未納入市值。')
    }
    step?.()
  }
}
