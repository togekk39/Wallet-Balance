import {marketContracts} from './contract-market.js'

// The native bridge constructs Multicall3.tryAggregate(false, balanceOf[]).
// Decode the ABI Result[] strictly so a bad offset cannot shift a balance to
// another contract. A failed subcall is unknown, never a zero balance.
const size=128
function check(ok){
  if(!ok)throw new SyntaxError('批次餘額回覆格式不符')
}
export function decodeBalances(reply,count){
  const data=reply?.result
  check(count>0&&count<=size&&reply?.id===1&&!reply.error&&typeof data==='string'&&
    data.length<=1024*1024&&(data.length-2)%64===0&&/^0x[\da-f]+$/i.test(data))
  const word=offset=>{
    const start=2+offset*2
    check(start+64<=data.length)
    return BigInt('0x'+data.slice(start,start+64))
  }
  check(word(0)===32n&&word(32)===BigInt(count))
  const results=[]
  let next=64+32*count
  for(let i=0;i<count;i++){
    check(word(64+32*i)===BigInt(next-64))
    const ok=word(next),length=Number(word(next+64))
    check((ok===0n||ok===1n)&&word(next+32)===64n&&length<=data.length/2)
    results.push(ok===1n&&length===32?word(next+96)>0n:null)
    next+=96+32*Math.ceil(length/32)
  }
  check(next*2+2===data.length)
  return results
}

// Only expose locally classified reasons and HTTP status codes. Server text,
// URLs, addresses and pagination values never enter a sync report.
export function failureReason(error){
  if(error?.name==='AbortError')throw error
  const status=error?.status
  if(Number.isInteger(status)&&status>=300&&status<=599)return 'HTTP '+status
  if(status===-1)return '連線中斷或逾時'
  if(Number.isSafeInteger(error?.rpcCode))return 'RPC '+error.rpcCode
  if(error instanceof SyntaxError)return '回覆格式不符'
  if(error instanceof RangeError)return '分頁超出上限'
  if(error?.name==='CursorError')return '分頁游標異常'
  return '無法完成查詢'
}

// This fallback uses the selected RPC only. Never let an unavailable batch
// operation suppress a known balance or trigger thousands of individual calls.
export async function scanMarket(chain,owner,eligible,options,accept){
  const {evmBatch,reserve,step}=options
  const list=[...marketContracts(chain)].filter(eligible)
  const result={checked:0,total:list.length}
  if(!evmBatch||!list.length)return result
  let width=size,retry=false
  reserve?.(Math.ceil(list.length/width))
  for(let start=0;start<list.length;){
    const contracts=list.slice(start,start+width)
    try{
      const reply=await evmBatch({chain,owner,contracts},retry)
      retry=false
      if(reply?.id===1&&reply.error)throw Object.assign(Error(),{rpcCode:reply.error.code})
      const balances=decodeBalances(reply,contracts.length)
      balances.forEach((held,i)=>{
        if(held!==false)accept(contracts[i],held)
        if(held!==null)result.checked++
      })
    }catch(error){
      // A proxy may limit POST bodies. Retry only the remaining contracts,
      // at most once with a smaller batch. Never split a rate-limited request.
      const remaining=list.length-start
      if(error?.status===413&&!error.retryAfterMs&&width===size&&contracts.length>32){
        width=32
        retry=true
        reserve?.(Math.ceil(remaining/width)-Math.ceil(remaining/size))
        continue
      }
      result.failure=failureReason(error)
      reserve?.(-Math.ceil(remaining/width))
      break
    }
    start+=contracts.length
    step?.()
  }
  return result
}
