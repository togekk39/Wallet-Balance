import {mainnetGenesis} from './solana-directory.js'
import {validRpcReply} from './rpc.js'

// One policy for the read-only JSON-RPC and REST transports. All delays
// happen outside the native node gate, so other origins can make progress.
export const maxRetries=3
const transient=new Set([-1,408,429,500,502,503,504])
const maxWait=60000
const refused=new Set([400,401,403,404,405,410,501])

class HistoryPageError extends Error {
  constructor(code){
    super('節點暫時無法提供交易清單')
    this.unsupported=code===-32011||code===-32601
  }
}

export function checkRunning(signal){
  if(signal.aborted)throw Object.assign(new Error('已暫停'),{name:'AbortError'})
}

function sleep(ms,signal){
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

// Some providers send a successful HTTP response containing a quota error.
// Inspect the error envelope only. Never echo its message, even on failure.
function checkQuota(reply){
  const error=reply?.error ?? (reply?.code!=null ? reply : null)
  if(!error)return
  const message=typeof error==='string'?error:error.message
  const code=typeof error==='object'?error.code:error
  if(Number(code)===429 || Number(error.status)===429 ||
      (typeof message==='string' && /\b(429|too many requests|rate[ -]?limit(?:s|ed|ing)?|request (?:limit|rate) exceeded|resource_exhausted)\b/i.test(message))){
    throw Object.assign(new Error('節點限制查詢頻率'),{status:429})
  }
}

function deferred(status,until,retries){
  const message=status===429?'節點限流（429）':'節點暫時無法使用'
  return Object.assign(new Error(message),{status,retryable:true,retryAt:until,retries})
}

// SPL history and explicitly approved backup rings can span many quota windows.
// Quota errors and failed signature pages can fail over to approved hosts.
export function nodeRequests({endpoint,send,signal,pace,cooldown,remember,onWait,continuous429=false,
                              backups=[],discovered=[],paceFor,onSwitch=()=>{},onUnavailable=()=>{},onPageRetry=()=>{},
                              now=Date.now,pause=sleep,random=Math.random}){
  const target=new URL(endpoint)
  const nodes=[endpoint,...backups].map((url,i)=>{
    const address=new URL(url)
    return {url,origin:address.origin,host:address.host,publicSol:['api.mainnet-beta.solana.com','api.mainnet.solana.com'].includes(address.hostname),
      verify:i>0&&discovered.includes(url),disabled:false,
      pace:i?paceFor(address.origin):pace}
  })
  let budget=maxWait,index=0
  const rotating=nodes.length>1
  const keepGoing=rotating||continuous429
  // A failed history page only affects this method in this run. A host's
  // Retry-After still applies across requests, chains and service restarts.
  function blockFor(server,history){
    const shared=cooldown(server.origin)
    const page=history&&server.pageBlock
    return page&&(!shared||page.until>=shared.until)?page:shared
  }
  function select(advance,history){
    const current=nodes[index]
    const block=blockFor(current,history)
    const cooling=block?.until>now()&&(history||block.status===429)
    if(!advance&&!current.disabled&&!cooling)return current
    let next=advance||current.disabled||history?-1:index
    let earliest=Infinity
    // Prefer a ready host in circular order. When all history providers
    // are waiting, resume at the earliest deadline instead of idling behind
    // a provider that does not offer transaction history.
    for(let offset=1;offset<=nodes.length;offset++){
      const i=(index+offset)%nodes.length
      if(nodes[i].disabled)continue
      const other=blockFor(nodes[i],history)
      if(!other||other.until<=now()){next=i;break}
      if(next<0||(history&&other.until<earliest)){next=i;earliest=other.until}
    }
    if(next<0)throw Error('已核准的節點皆無法提供交易清單，請檢查權限或更換節點')
    if(next!==index){
      index=next
      onSwitch(nodes[index].host,index)
    }
    return nodes[index]
  }
  return async function request(url,body,checkpoint){
    if(new URL(url).origin!==target.origin||(backups.length&&url!==endpoint))throw Error('節點與授權不符')
    const history=body?.method==='getSignaturesForAddress'
    let retry=0,throttles=0,errors=0,advance=false
    for(;;){
      checkRunning(signal)
      const server=select(advance,history)
      advance=false
      const {origin,pace,publicSol}=server
      const block=blockFor(server,history)
      if(block?.until>now()){
        const delay=Math.max(0,block.until-now())
        const continuous=history||(keepGoing&&block.status===429)
        if(!continuous){
          if(delay>budget)throw deferred(block.status,block.until,Math.max(0,retry-1))
          budget-=delay
        }
        onWait({...block,retry,continuous})
        // Native sleeps are bounded to 60 s so a long Retry-After must be
        // split. Recheck the real deadline after every wake or cancellation.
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
      const minimum=publicSol?(body?.method==='getTransaction'?525:350):100
      try{
        // Verify a discovered provider once, lazily, after explicit approval
        // and failover. This request contains no wallet address or signature.
        if(server.verify){
          const proof=await send(server.url,{jsonrpc:'2.0',id:0,method:'getGenesisHash',params:[]},minimum,server)
          checkQuota(proof)
          if(proof?.error||proof?.id!==0||proof.result!==mainnetGenesis)throw Error('主網驗證失敗')
          server.verify=false
          continue
        }
        const reply=await send(backups.length?server.url:url,body,Math.max(minimum,pace.slow),server)
        checkQuota(reply)
        if(history){
          if(!validRpcReply(reply,body.id)||!Array.isArray(reply.result))throw new HistoryPageError(reply?.error?.code)
          server.pageBlock=null
          server.pageFailures=0
        }
        pace.slow=Math.floor(pace.slow*0.98)
        return reply
      }catch(error){
        checkRunning(signal)
        if(server.verify&&error.status!==429){
          server.disabled=true
          onUnavailable()
          advance=true
          continue
        }
        const status=error.status
        if(history&&status!==429&&(error instanceof HistoryPageError||error instanceof SyntaxError||
           transient.has(status)||refused.has(status))){
          // Replay the exact request inside the gate. Never advance a cursor,
          // rescan the head, charge a retry to the balance budget or leak the
          // provider error. A denied endpoint cannot be fixed by retrying it.
          if(refused.has(status))server.disabled=true
          else{
            server.pageFailures=(server.pageFailures||0)+1
            const backoff=error.unsupported?maxWait:
              Math.min(maxWait,2000*2**Math.min(server.pageFailures-1,5)+Math.floor(random()*500))
            const until=now()+Math.max(backoff,error.retryAfterMs||0)
            server.pageBlock={status:'history',until}
            if(error.retryAfterMs>0)await remember({status,until},origin)
          }
          if(checkpoint)await checkpoint()
          onPageRetry()
          retry++
          advance=true
          continue
        }
        if(!transient.has(status))throw error
        const limited=status===429
        if(limited)pace.slow=Math.min(2500,Math.max(650,pace.slow*2))
        const continuous=limited&&keepGoing
        advance=rotating&&limited
        retry=continuous?++throttles:++errors
        // One host's 429 must not increase the delay for the next host.
        const base=advance?2000:(limited?2000:1000)*2**Math.min(retry-1,5)
        const backoff=Math.min(maxWait,base+Math.floor(random()*500))
        const until=now()+Math.max(backoff,error.retryAfterMs||0)
        await remember({status,until},origin)
        if(continuous&&checkpoint)await checkpoint()
        checkRunning(signal)
        if(!continuous&&retry>maxRetries)throw deferred(status,until,maxRetries)
      }
    }
  }
}
