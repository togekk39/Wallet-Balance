import {mainnetGenesis} from './solana-directory.js'

// One policy for the read-only JSON-RPC and REST transports. All delays
// happen outside the native node gate, so other origins can make progress.
export const maxRetries=3
const transient=new Set([-1,408,429,500,502,503,504])
const maxWait=60000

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
// A 429 triggers failover. Skip discovered providers that fail verification.
export function nodeRequests({endpoint,send,signal,pace,cooldown,remember,onWait,continuous429=false,
                              backups=[],discovered=[],paceFor,onSwitch=()=>{},onUnavailable=()=>{},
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
  // A 429 always moves forward, even if saving the checkpoint took longer
  // than the cooldown. Stay on the new node after a successful request.
  function select(advance){
    if(!rotating)return nodes[0]
    const block=cooldown(nodes[index].origin)
    if(advance||(block?.status===429&&block.until>now())){
      // Skip blocked hosts if another is ready. If all are blocked keep
      // the circular order and respect the next host's own Retry-After.
      let next=advance?-1:index
      for(let offset=1;offset<nodes.length;offset++){
        const i=(index+offset)%nodes.length
        if(nodes[i].disabled)continue
        if(next<0)next=i
        const other=cooldown(nodes[i].origin)
        if(!other||other.until<=now()){next=i;break}
      }
      // Only discovered backups can be disabled. The primary is always
      // eligible again after its own cooldown.
      if(next>=0&&next!==index){
        index=next
        onSwitch(nodes[index].host,index)
      }
    }
    return nodes[index]
  }
  return async function request(url,body,checkpoint){
    if(new URL(url).origin!==target.origin||(backups.length&&url!==endpoint))throw Error('節點與授權不符')
    let retry=0,throttles=0,errors=0,advance=false
    for(;;){
      checkRunning(signal)
      const server=select(advance)
      advance=false
      const {origin,pace,publicSol}=server
      const block=cooldown(origin)
      if(block?.until>now()){
        const delay=Math.max(0,block.until-now())
        const continuous=keepGoing&&block.status===429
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
        if(!transient.has(error.status))throw error
        const status=error.status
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
