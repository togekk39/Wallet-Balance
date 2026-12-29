import {cosmosSockets} from './rpc.js'
import {call} from './bridge.js'
import {parseConfig} from './config.js'
import {withNodes,refreshDirectory} from './solana-directory.js'
import {permissionScope,validApprovals,runSync} from './sync.js'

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

function publicJob({scope,accounts,error,review,tradeSignatures,watchUsage,watchSlot,watchContracts,watchResume,watchBlock,...job},finished){
  // Token accounts are only needed by the targeted retry button on the result screen.
  if(finished)job.accounts=accounts
  if(error){
    // Never serialize provider response bodies, JS traces, URLs or credentials.
    const safe=error instanceof Error&&error.constructor===Error&&typeof error.message==='string'&&
      !/(?:https?|wss?):|[a-z0-9]{32,}/i.test(error.message)
    job.error={status:error.status,message:safe?error.message:'節點資料格式或同步狀態異常，請查看最近事件'}
  }
  return job
}

let stage='plan'
async function start(){
  const {jobs,all,skipped,automatic,startedAt}=JSON.parse(await call('plan'))
  stage='read'
  let state=JSON.parse(await call('read'))
  stage='config'
  const config=withNodes(parseConfig(state.raw),state)
  stage='scope'
  const grants=automatic&&validApprovals(config,state.approvals)
  for(const job of jobs){
    if(job.watchOnly&&(!automatic||jobs.length!==1))throw Error('同步範圍已變更')
    if(job.watchOnly&&cosmosSockets[job.chain]&&!grants[job.chain]?.watchEndpoint)throw Error('同步範圍已變更')
    if((job.watchOnly||job.watchResume||job.watchBlock||job.watchContracts)&&
       (state[job.chain+'Watch']!==true||state.approvals?.[job.chain]?.scope!==job.scope))
      throw Error('同步範圍已變更')
    if(automatic&&(job.forceFullScan||grants[job.chain]?.scope!==job.scope))throw Error('同步範圍已變更')
    if(job.scope!==permissionScope(config,job.chain,job.endpoint,job.tx,job.orders,job.discoverTokens,job.blockscout))throw Error('同步範圍已變更')
  }
  if(window.Luma.paused())controller.abort()
  const save=async patch=>{
    const next={...state,...patch}
    const display=await call('profile',JSON.stringify(next))
    if(display)Object.assign(next,JSON.parse(display))
    state=next
  }
  const publish=finished=>{
    const snapshot={all,skipped,automatic,jobs:jobs.map(job=>publicJob(job,finished))}
    window.Luma.progress(JSON.stringify(snapshot),jobs.filter(j=>j.phase==='done').length,
      jobs.some(j=>j.wait),finished)
  }
  stage='worker'
  // Refresh in the service so leaving the screen cannot interrupt startup.
  // Never extend a saved grant to a newly discovered provider.
  const sol=jobs.find(j=>j.chain==='solana'&&j.phase!=='done')
  // Incremental reads reuse the exact approved set. Refresh the public
  // directory on full catch-up, not on every message from the primary.
  if(automatic&&sol&&(!sol.watchOnly||sol.watchOnly==='all'&&!sol.watchSlot)&&config.solanaAuto&&!signal.aborted){
    const fresh=await refreshDirectory(call,state.solanaDirectory,sol.endpoint)
    sol.source=fresh.source
    const next=withNodes(parseConfig(state.raw),{...state,solanaDirectory:fresh.urls})
    if(!validApprovals(next,state.approvals).solana){
      sol.needsApproval=true
      sol.phase='done'
      // Stop incremental reads as well until the user approves the new set.
      if(state.solanaWatch)await save({solanaWatch:false,approvals:validApprovals(next,state.approvals)})
    }
  }
  const finality=trace=>call('solanaFinality','',trace)
  await runSync({config,jobs,startedAt,call,current:()=>state,save,signal,report:()=>publish(false),timing:{pause,finality}})
  publish(true)
}
start().catch(()=>window.Luma.failed(stage))
