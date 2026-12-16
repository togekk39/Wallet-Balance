import {call} from './bridge.js'
import {parseConfig} from './config.js'
import {withNodes} from './solana-directory.js'
import {permissionScope,runSync} from './sync.js'

const controller=new AbortController()
const {signal}=controller
window.pauseSync=()=>controller.abort()

// Android schedules the delay. An explicit pause need not wait for a cooldown.
function pause(ms){
  if(signal.aborted)return Promise.resolve()
  return new Promise((resolve,reject)=>{
    const finish=()=>{
      signal.removeEventListener('abort',finish)
      resolve()
    }
    signal.addEventListener('abort',finish,{once:true})
    call('delay',String(Math.ceil(ms))).then(finish,reject)
  })
}

function publicJob({scope,accounts,error,...job},finished){
  // Token accounts are only needed by the targeted retry button on the result screen.
  if(finished)job.accounts=accounts
  if(error)job.error={...error,message:error instanceof SyntaxError||error instanceof TypeError?
    '節點回傳資料格式有誤':error.message}
  return job
}

async function start(){
  const {jobs,all,skipped}=JSON.parse(await call('plan'))
  let state=JSON.parse(await call('read'))
  const config=withNodes(parseConfig(state.raw),state)
  for(const job of jobs){
    if(job.scope!==permissionScope(config,job.chain,job.endpoint,job.tx))throw Error('同步範圍已變更')
  }
  if(window.Luma.paused())controller.abort()
  const save=async patch=>{
    const next={...state,...patch}
    const display=await call('profile',JSON.stringify(next))
    if(display)Object.assign(next,JSON.parse(display))
    state=next
  }
  const publish=finished=>{
    const snapshot={all,skipped,jobs:jobs.map(job=>publicJob(job,finished))}
    window.Luma.progress(JSON.stringify(snapshot),jobs.filter(j=>j.phase==='done').length,
      jobs.some(j=>j.wait),finished)
  }
  await runSync({config,jobs,call,current:()=>state,save,signal,report:()=>publish(false),timing:{pause}})
  publish(true)
}
start().catch(()=>window.Luma.failed())
