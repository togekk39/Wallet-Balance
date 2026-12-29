import {mainnetGenesis} from './solana-directory.js'
import {validRpcReply} from './rpc.js'

const transient=new Set([-1,408,425,429,500,502,503,504,520,521,522,523,524])
const refused=new Set([400,401,402,403,404,405,410,501])
const uncertainRpc=new Set([-32016,-32005,-32004,-32603,408,425,500,502,503,504])
const maxWait=60000

export function checkRunning(signal){
  if(signal.aborted)throw Object.assign(new Error('已暫停'),{name:'AbortError'})
}

export function sleep(ms,signal){
  return new Promise(resolve=>{
    const finish=()=>{
      clearTimeout(timer)
      signal.removeEventListener('abort',finish)
      resolve()
    }
    const timer=setTimeout(finish,ms)
    signal.addEventListener('abort',finish,{once:true})
    if(signal.aborted)finish()
  })
}

// Inspect error envelopes only. Never return a provider's text, query details
// or headers in a status event. Some RPCs report a quota as a successful HTTP 200.
function quota(reply){
  if(!reply||reply.result!=null&&!reply.error)return false
  const error=reply.error??reply
  const fields=[reply,error,error?.data,error?.data?.error]
  return fields.some(item=>{
    if(item==null)return false
    const code=Number(item.code??item)
    if(code===429||code===-32429||Number(item.status)===429||Number(item.statusCode)===429)return true
    const text=typeof item==='string'?item:item.message
    return typeof text==='string'&&/\b(429|too many requests|rate[ _-]?limit(?:s|ed|ing)?|request (?:limit|rate) (?:exceeded|reached)|quota (?:exceeded|exhausted)|resource[ _-]exhausted)\b/i.test(text)
  })
}

function rpcFailure(reply){
  const code=Number(reply?.error?.code??reply?.code)
  return Object.assign(Error('節點暫時無法提供資料'),{
    rpc:true,code:Number.isSafeInteger(code)&&Math.abs(code)<1e6?code:undefined
  })
}

// Calls are sequential per chain. Sleeps and checkpoints happen outside the
// shared native node gate, so one throttled chain does not block other hosts.
export function nodeRequests({endpoint,send,signal,pace,cooldown,remember,onWait,evm,
                              backups=[],discovered=[],paceFor,onSwitch=()=>{},onUnavailable=()=>{},
                              onPageRetry=()=>{},onIssue=()=>{},now=Date.now,pause=sleep,random=Math.random}){
  const target=new URL(endpoint)
  const nodes=[endpoint,...backups].map((url,i)=>{
    const address=new URL(url)
    return {url,origin:address.origin,host:address.host,publicSol:['api.mainnet-beta.solana.com','api.mainnet.solana.com'].includes(address.hostname),
      verify:i>0&&discovered.includes(url),disabled:false,failures:0,
      pace:i?paceFor(address.origin):pace}
  })
  let index=0
  // Only in memory, only for unresolved signatures. The next repair pass
  // prefers a different approved provider without blocking unrelated details.
  const missed=new Map()
  function blockFor(server,history){
    let block=cooldown(server.origin)
    for(const local of [server.block,history&&server.pageBlock]){
      if(local&&(!block||local.until>=block.until))block=local
    }
    return block
  }
  function select(advance,history){
    const current=nodes[index]
    if(!advance&&!current.disabled&&!(blockFor(current,history)?.until>now()))return current
    let next=-1,earliest=Infinity
    for(let offset=1;offset<=nodes.length;offset++){
      const i=(index+offset)%nodes.length
      if(nodes[i].disabled)continue
      const block=blockFor(nodes[i],history)
      if(!block||block.until<=now()){next=i;break}
      if(block.until<earliest){next=i;earliest=block.until}
    }
    if(next<0)throw Error('已核准的節點均拒絕查詢或未通過驗證，請檢查權限或更換節點')
    if(next!==index){
      index=next
      onSwitch(nodes[index].host,index)
    }
    return nodes[index]
  }
  return async function request(url,body,checkpoint,policy){
    if(new URL(url).origin!==target.origin||(backups.length&&url!==endpoint))throw Error('節點與授權不符')
    const method=body?.method||'REST'
    const history=method==='getSignaturesForAddress'
    const detail=method==='getTransaction'
    const sig=detail&&body.params[0]
    // Prefer another approved provider for missing positions, sequentially.
    const prior=detail&&missed.get(sig)
    // Count repeated dispatches, not errors, provider selection or sleeps.
    // A backup's genesis probe is a separate logical request.
    let sent=!!(policy?.retry||prior)
    let retry=0,advance=policy?.alternate||prior?.node===index
    // Keep compatibility probes local to one signature and provider. A
    // timeout or 429 must not downgrade the next provider's version ceiling.
    const options=detail&&body.params[1]
    const legacy=new Set()
    for(;;){
      checkRunning(signal)
      if(evm?.invalid)throw evm.invalid
      const server=select(advance,history)
      advance=false
      const {origin,pace,publicSol}=server
      const block=blockFor(server,history)
      if(block?.until>now()){
        onWait({...block,retry,continuous:true})
        while(block.until>now()){
          checkRunning(signal)
          await pause(Math.min(maxWait,block.until-now()),signal)
        }
        checkRunning(signal)
        onWait(null)
      }
      const gap=pace.next-now()
      if(gap>0)await pause(gap,signal)
      checkRunning(signal)
      const minimum=publicSol?(detail?525:350):100
      const checkingChain=evm?.verify&&method!=='eth_chainId'
      const issue=(kind,code)=>onIssue({kind,code,method:server.verify?'getGenesisHash':checkingChain?'eth_chainId':method,node:index,at:now()})
      try{
        if(checkingChain){
          const repeated=!!evm.probed
          evm.probed=true
          const proof=await send(server.url,{jsonrpc:'2.0',id:0,method:'eth_chainId',params:[]},minimum,server,repeated)
          if(quota(proof))throw Object.assign(Error(),{status:429})
          if(!validRpcReply(proof,0)||proof.id!==0||typeof proof.result!=='string'||
            !/^0x[0-9a-fA-F]{1,64}$/.test(proof.result)||BigInt(proof.result)!==evm.id){
            evm.invalid=Error('節點連線變更後無法確認原網路，已保留上次餘額。')
            throw evm.invalid
          }
          evm.verify=evm.probed=false
          continue
        }
        if(server.verify){
          const retryProbe=!!server.probed
          server.probed=true
          const proof=await send(server.url,{jsonrpc:'2.0',id:0,method:'getGenesisHash',params:[]},minimum,server,retryProbe)
          if(quota(proof))throw Object.assign(Error(),{status:429})
          if(proof?.error&&uncertainRpc.has(Number(proof.error.code)))throw rpcFailure(proof)
          if(proof?.error||proof?.id!==0||proof.result!==mainnetGenesis)throw Error('主網驗證失敗')
          server.verify=false
          continue
        }
        let payload=body
        if(options&&(prior?.raw||legacy.has(index))){
          const patch=legacy.has(index)?{maxSupportedTransactionVersion:0}:{encoding:'json'}
          payload={...body,params:[sig,{...options,...patch}]}
        }
        const repeated=sent
        sent=true
        const reply=await send(backups.length?server.url:url,payload,Math.max(minimum,pace.slow),server,repeated)
        if(quota(reply))throw Object.assign(Error(),{status:429})
        const valid=body&&validRpcReply(reply,body.id)
        const floor=policy?.floor||body?.params?.[2]?.minContextSlot||body?.params?.[1]?.minContextSlot
        if(floor&&valid&&reply.result?.context?.slot<floor)throw rpcFailure({error:{code:-32016}})
        if(history&&(!valid||!Array.isArray(reply.result)))throw rpcFailure(reply)
        if(detail&&(!valid||reply.result==null)){
          const matched=reply?.id===undefined||reply.id===body.id
          const code=matched?rpcFailure(reply).code:undefined
          issue(valid?'missing':'rpc',code)
          // Only an invalid-params rejection merits one legacy attempt.
          // -32015 means the caller's ceiling is too low, never reduce it.
          if(code===-32602&&options?.maxSupportedTransactionVersion===1&&!prior?.raw&&!legacy.has(index)){
            legacy.add(index)
            continue
          }
          // Raw JSON carries the same signatures and pre/post token balances.
          // Avoid relying on a provider's instruction parser for this detail.
          missed.set(sig,{node:index,raw:code===-32015||!!prior?.raw&&code!==-32602})
        }else if(detail)missed.delete(sig)
        else if(reply?.error||reply?.code||body&&!valid){
          const failure=rpcFailure(reply)
          const unsupported=policy?.balanceCheck&&[-32601,-32602,-32010,-32000].includes(failure.code)
          if(!unsupported&&!policy?.optional&&(nodes.length>1||uncertainRpc.has(failure.code)))throw failure
          issue('rpc',failure.code)
        }
        if(history)server.pageBlock=null
        server.failures=0
        pace.slow=Math.floor(pace.slow*0.98)
        return reply
      }catch(error){
        checkRunning(signal)
        // The native socket was lost after a read or did not support that
        // method. Check the new connection before sending another address.
        if(evm&&error.status===-2){
          evm.verify=method!=='eth_chainId'
          if(!evm.switched){
            evm.switched=true
            issue('connection')
            continue
          }
          error.status=-1
        }
        const {status}=error
        const limited=status===429
        const temporary=error.rpc||error instanceof SyntaxError||transient.has(status)
        const kind=limited?'quota':status===-1?'offline':error.rpc?'rpc':
          error instanceof SyntaxError?'format':status>0?'http':server.verify?'verification':'connection'
        issue(kind,error.rpc?error.code:status>0?status:undefined)
        if(!temporary){
          if(server.verify||refused.has(status)||status===0&&nodes.length>1){
            if(server.verify)onUnavailable()
            server.disabled=true
            if(!server.verify&&nodes.length===1)throw error
            advance=true
            continue
          }
          throw error
        }
        if(limited)pace.slow=Math.min(2500,Math.max(650,pace.slow*2))
        server.failures++
        const base=limited&&nodes.length>1?2000:
          (history||limited?2000:1000)*2**Math.min(server.failures-1,6)
        const unsupported=error.code===-32011||error.code===-32601
        const backoff=unsupported?maxWait:Math.min(maxWait,base+Math.floor(random()*500))
        const until=now()+Math.max(backoff,error.retryAfterMs||0)
        // Quotas and explicit deadlines also apply to other methods / sessions.
        if(history&&!limited&&!server.verify){
          server.pageBlock={status:'history',until}
          onPageRetry()
        }
        if(limited||error.retryAfterMs>0)await remember({status,until},origin)
        else if(!history||server.verify)server.block={status:status||'rpc',until}
        if(checkpoint)await checkpoint()
        retry++
        // Ancillary epoch data must never stall balances or transaction sync.
        if(policy?.optional&&retry>=nodes.length)throw error
        advance=true
      }
    }
  }
}
