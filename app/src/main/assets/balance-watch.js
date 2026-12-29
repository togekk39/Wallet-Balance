import {localDay,scanDue} from './sync-time.js'
import {evmId} from './price-assets.js'

const day=86400000
const refused=/^(METHOD|ENDPOINT|INVALID|REJECTED|CHAIN|HTTP_(400|401|403|404|405|410|426|501))$/

// One socket per enabled chain. Each successful connection needs a
// snapshot *after* all acknowledgements, including on return from background.
export function balanceWatch({chain='solana',listen,refresh,paint,blockedUntil=()=>0,now=Date.now,later=setTimeout,cancel=clearTimeout}){
  const evm=chain==='ethereum'||chain==='arbitrum'
  const contracts=new Set()
  let scope='',visible=false,serial=0,token=0,attempt=0,connected=0
  let phase='off',issue='',sent=0,usage
  let timeout,reconnect,check,daily,native,resolve,opening,scanAt
  let pending='',floor=0,due=0,last=0,initial=true,cooldown=0

  function status(next,reason=''){
    phase=next
    issue=reason
    paint()
  }
  function release(){
    cancel(timeout)
    resolve?.()
    resolve=opening=null
  }
  function disconnect(){
    if(token)listen('').catch(()=>{})
    token=0
    release()
  }
  function queue(kind,slot=0){
    floor=Math.max(floor,slot)
    // A transfer refresh also reads ETH. Never upgrade a coincident ETH
    // timer and token event into a complete holdings scan.
    if(!pending||kind==='all')pending=kind
    else if(evm){if(pending==='native')pending=kind}
    else if(pending!==kind)pending='all'
    // A fixed window prevents a busy account from perpetually delaying a read.
    if(due&&(kind!=='all'||due<=now()))return
    cancel(check)
    const wait=kind==='all'||kind==='native'?0:Math.max(1200,last+5000-now())
    due=now()+wait
    check=later(refresh,wait)
  }
  function scheduleEth(){
    native=later(()=>{queue('native');scheduleEth()},300000)
  }
  function scheduleDaily(){
    cancel(daily)
    const time=now()
    // The first scan may take minutes. Waking 24 h after connecting
    // would be too early and could defer discovery by a whole day.
    daily=later(full,evm&&!scanDue(scanAt,time)?scanAt+day-time:day)
  }
  function full(){
    initial=false
    queue('all')
    scheduleDaily()
  }
  function fail(reason,retryAfter=0){
    if(connected&&now()-connected>=60000)attempt=0
    disconnect()
    const retry=!refused.test(reason)
    const quota=reason==='LIMITED'||reason==='HTTP_429'
    if(quota||retryAfter)cooldown=now()+Math.max(2000,retryAfter)
    status(retry?'retry':'fallback',reason)
    // An unavailable subscription must not create an HTTPS polling loop.
    if(initial||!retry)full()
    if(retry){
      const backoff=Math.min(120000,2000*2**Math.min(attempt++,6))
      reconnect=later(connect,Math.max(backoff,retryAfter,quota?30000:0))
    }
  }
  function event(id,kind,slot=0,count=0,reason='',retryAfter=0,contract){
    if(!token||id!==token)return
    if(Number.isSafeInteger(count)&&count>sent){
      const today=localDay(now())
      if(!usage||usage.day!==today)usage={day:today,requests:0,retries:0}
      usage.requests+=count-sent
      if(attempt)usage.retries+=count-sent
      sent=count
    }
    if(kind==='error')return fail(reason||'CLOSED',retryAfter)
    if(kind==='ready'&&phase==='connecting'){
      connected=now()
      release()
      status('live')
      full()
    }
    if(evm&&kind==='erc20'&&evmId(contract)&&!/^0xe{40}$/i.test(contract)&&Number.isSafeInteger(slot)&&slot>=0){
      const address=contract.toLowerCase()
      if(contracts.size>=128&&!contracts.has(address)){
        if(phase==='live'&&pending!=='all')queue('all',slot)
        return
      }
      contracts.add(address)
      if(phase==='live')queue('tokens',slot)
      else floor=Math.max(floor,slot)
    }
    if(!evm&&(kind==='sol'||kind==='spl')&&Number.isSafeInteger(slot)&&slot>0){
      // Notifications can arrive between the different subscription replies.
      if(phase==='live')queue(kind,slot)
      else floor=Math.max(floor,slot)
    }
  }
  function connect(){
    const until=Math.max(cooldown,blockedUntil())
    if(until>now()){
      status('retry','LIMITED')
      if(initial)full()
      reconnect=later(connect,until-now())
      return
    }
    const id=token=++serial
    connected=sent=0
    status('connecting',issue)
    opening=new Promise(done=>{resolve=done})
    timeout=later(()=>event(id,'error',0,0,'TIMEOUT'),7000)
    listen(JSON.stringify({token,scope})).then(result=>{
      if(result!=='ok')event(id,'error',0,0,result||'CLOSED')
    },()=>event(id,'error',0,0,'CONNECT'))
  }
  function configure(next,foreground,subscribe=true,lastScan){
    const changed=scanAt!==lastScan
    scanAt=lastScan
    if(scope===next&&visible===foreground){
      if(changed&&evm&&scope&&visible&&!initial)scheduleDaily()
      return
    }
    if(scope!==next){usage=null;cooldown=0}
    scope=next
    visible=foreground
    disconnect()
    cancel(check)
    cancel(daily)
    cancel(native)
    cancel(reconnect)
    contracts.clear()
    pending=''
    last=due=floor=attempt=0
    initial=true
    if(scope&&visible){
      if(evm)scheduleEth()
      if(evm&&!subscribe){status('native');full()}
      else connect()
    }
    else status(scope?'paused':'off')
  }
  // Consume only when a new authorized job actually starts. A notification
  // arriving while the worker owns the profile remains queued for its successor.
  function take(){
    if(!scope||!visible)return {}
    const fields={}
    if(usage||issue)fields.watchUsage={...usage,issue,...(cooldown>now()?{until:cooldown}:{})}
    if(evm){
      if(contracts.size)fields.watchContracts=[...contracts]
      if(floor)fields.watchBlock=floor
      if(pending==='all')fields.watchResume=true
    }else if(floor)fields.watchSlot=floor
    usage=null
    if(floor||contracts.size)last=now()
    contracts.clear()
    pending=''
    due=floor=0
    cancel(check)
    return fields
  }
  return {configure,event,take,get phase(){return phase},get issue(){return issue},
    get opening(){return opening},get dueAt(){return due},get due(){return pending&&now()>=due?pending:''}}
}
