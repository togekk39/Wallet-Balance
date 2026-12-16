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

// A user-approved Solana transaction sync can outlast many quota windows.
// Only its 429s bypass the normal retry count and cumulative delay budget.
export function nodeRequests({endpoint,send,signal,pace,cooldown,remember,onWait,continuous429=false,
                              backups=[],paceFor,onSwitch=()=>{},now=Date.now,pause=sleep,random=Math.random}){
  const target=new URL(endpoint)
  const nodes=[endpoint,...backups].map((url,i)=>{
    const address=new URL(url)
    return {url,origin:address.origin,host:address.host,publicSol:address.hostname==='api.mainnet-beta.solana.com',
      pace:i?paceFor(address.origin):pace}
  })
  let budget=maxWait,index=0
  // Stay on the current node until it is throttled. Never fan out the
  // same signature. When all are cooling down, wait for the earliest one.
  function select(){
    const block=cooldown(nodes[index].origin)
    if(nodes.length>1&&block?.status===429&&block.until>now()){
      let next=index,earliest=block.until
      for(let offset=1;offset<nodes.length;offset++){
        const i=(index+offset)%nodes.length
        const other=cooldown(nodes[i].origin)
        if(!other||other.until<=now()){next=i;break}
        if(other.status===429&&other.until<earliest){next=i;earliest=other.until}
      }
      if(next!==index){
        index=next
        onSwitch(nodes[index].host)
      }
    }
    return nodes[index]
  }
  return async function request(url,body,checkpoint){
    if(new URL(url).origin!==target.origin||(backups.length&&url!==endpoint))throw Error('節點與授權不符')
    let retry=0,throttles=0,errors=0
    for(;;){
      checkRunning(signal)
      const server=select()
      const {origin,pace,publicSol}=server
      const block=cooldown(origin)
      if(block?.until>now()){
        const delay=Math.max(0,block.until-now())
        const continuous=continuous429&&block.status===429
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
        const reply=await send(backups.length?server.url:url,body,Math.max(minimum,pace.slow),server)
        checkQuota(reply)
        pace.slow=Math.floor(pace.slow*0.98)
        return reply
      }catch(error){
        if(!transient.has(error.status))throw error
        const status=error.status
        const limited=status===429
        if(limited)pace.slow=Math.min(2500,Math.max(650,pace.slow*2))
        const continuous=limited&&continuous429
        retry=continuous?++throttles:++errors
        const base=(limited?2000:1000)*2**Math.min(retry-1,5)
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
