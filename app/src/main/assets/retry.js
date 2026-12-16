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

// The caller serializes work for any chains sharing this origin. A chain
// gets a bounded total wait budget across all owners and transaction pages.
export function nodeRequests({endpoint,send,signal,pace,cooldown,remember,onWait,
                              now=Date.now,pause=sleep,random=Math.random}){
  const target=new URL(endpoint)
  const publicSol=target.hostname==='api.mainnet-beta.solana.com'
  let budget=maxWait
  return async function request(url,body){
    if(new URL(url).origin!==target.origin)throw Error('節點與授權不符')
    for(let retry=0;;retry++){
      checkRunning(signal)
      const block=cooldown()
      if(block?.until>now()){
        const delay=Math.max(0,block.until-now())
        if(delay>budget)throw deferred(block.status,block.until,Math.max(0,retry-1))
        budget-=delay
        onWait({...block,retry})
        await pause(delay,signal)
        checkRunning(signal)
        onWait(null)
      }
      const gap=pace.next-now()
      if(gap>0)await pause(gap,signal)
      checkRunning(signal)
      const minimum=publicSol?(body?.method==='getTransaction'?525:350):100
      try{
        const reply=await send(url,body,Math.max(minimum,pace.slow))
        checkQuota(reply)
        pace.slow=Math.floor(pace.slow*0.98)
        return reply
      }catch(error){
        if(!transient.has(error.status))throw error
        const status=error.status
        const limited=status===429
        if(limited)pace.slow=Math.min(2500,Math.max(650,pace.slow*2))
        const backoff=(limited?2000:1000)*2**retry+Math.floor(random()*500)
        const until=now()+Math.max(backoff,error.retryAfterMs||0)
        await remember({status,until})
        checkRunning(signal)
        if(retry===maxRetries)throw deferred(status,until,retry)
      }
    }
  }
}
