import {endpoints, cosmosSockets, watchEndpoint, readBalances, syncTransactions, watchedMints, solanaBackups, reviewTransaction, solSignature, missingTrade} from './rpc.js'
import {checkRunning, nodeRequests, sleep} from './retry.js'
import {sqs,feeHost} from './orders.js'
import {indexHosts} from './evm-discovery.js'
import {evmId} from './price-assets.js'
import {isXStock} from './stock-identity.js'
import {localDay,scanDue,cosmosChecks} from './sync-time.js'

export {scanDue}
export const owners=(c,k)=>[...new Set((c[k]?.addresses||[]).map(x=>x.trim()))].sort()

// Put only the lookup keys in the owner's encrypted history queue. Quotes
// and execution receipts never supply amounts or advance address cursors.
export function queueTradeDetails(config,{rows,sync},receipts){
  const next={...sync}
  for(const owner of owners(config,'solana')){
    const fills=receipts.filter(r=>r.account===owner&&solSignature(r.signature))
    if(!fills.length)continue
    const data=sync[owner]||{}
    const known=new Set(rows.filter(r=>r.owner===owner).map(r=>r.signature))
    const pending=new Map((data.pending||[]).map(item=>[item.signature,item]))
    for(const {signature,slot} of fills){
      if(known.has(signature))continue
      const prior=pending.get(signature)
      pending.set(signature,{...prior,signature,receipt:true,
        ...(prior?.slot==null&&Number.isSafeInteger(slot)&&slot>0?{slot}:{})})
    }
    if(!pending.size)continue
    next[owner]={...data,owner,pending:[...pending.values()],complete:false,
      checked:(data.checked||[]).filter(key=>!pending.has(key))}
  }
  return next
}

// Match the full approved URL, including path and query. Only the host is
// displayed because a path or query can contain a node API key.
export function permissionScope(config,chain,url,tx,orders=false,discoverTokens=false,blockscout=false){
  const sol=chain==='solana'
  const contracts=sol&&config.include_spl?[...watchedMints(config)].sort():
    ['ethereum','arbitrum'].includes(chain)?Object.keys(config[chain].tokens||{}).sort():[]
  const scope=[chain,url,owners(config,chain),contracts,sol&&!!config.include_spl,sol&&!!config.include_sol_stake]
  if(sol&&config.solanaNodes?.length)scope.push(config.solanaNodes)
  if(sol&&config.discovered?.length)scope.push(config.discovered)
  // Reconfirm old grants before using backups for transport failures or
  // missing details, even if the list of origins has not changed.
  if(sol&&config.solanaNodes?.length)scope.push('provider-failover-v2')
  if(sol&&contracts.length)scope.push('spl-balance-v1',!!tx)
  if(sol&&config.include_sol_stake)scope.push('native-stake-v1')
  // Never use an old LCD-only approval for the additional SQS host.
  if(chain==='osmosis')scope.push('osmosis-orders-v1',!!orders)
  // Keep existing opt-outs. An index-first grant cannot silently authorize
  // a catalog scan or opt a user into the optional host.
  if(indexHosts[chain]){
    if(discoverTokens===true)scope.push('erc20-rpc-v1',true,blockscout===true)
    else scope.push('erc20-index-v1',false)
  }
  return JSON.stringify(scope)
}
export function validApprovals(config,approvals){
  const valid={}
  for(const [chain,url] of Object.entries(endpoints(config))){
    const saved=approvals?.[chain]
    if(saved?.blockscout&&(!indexHosts[chain]||saved.discoverTokens!==true||saved.blockscout!==true))continue
    if(saved&&saved.scope===permissionScope(config,chain,url,saved.tx,saved.orders,saved.discoverTokens,saved.blockscout)){
      const {watchEndpoint:approved,...rest}=saved
      valid[chain]=approved&&approved!==watchEndpoint(config,chain)?rest:saved
    }
  }
  return valid
}

export function syncPlan(config,approvals,only){
  const approved=validApprovals(config,approvals)
  return Object.entries(endpoints(config)).filter(([chain])=>!only||chain===only)
    .map(([chain,endpoint])=>({
      chain,endpoint,remembered:!!approved[chain],
      backups:chain==='solana'?solanaBackups(endpoint,config.solanaNodes):[],
      tx:chain==='solana'&&!!config.include_spl&&(approved[chain]?.tx??true),
      orders:chain==='osmosis'&&(!approved[chain]||approved[chain].orders===true),
      ...(indexHosts[chain]?{discoverTokens:!approved[chain]||approved[chain].discoverTokens===true,
        blockscout:approved[chain]?.blockscout===true}:{}),
      accounts:{},warnings:[],added:0,phase:'queued'
    }))
}

// A scan belongs to one chain and its approved inputs. Never copy an RPC
// credential, address list or the digest itself into progress reports.
async function scopeDigest(scope){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(scope))
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}

// The bridge permits only ONE approved endpoint at a time. Do not interleave
// node/query/close operations. Serialize read-modify-write commits separately
// to prevent concurrent chains from overwriting each other's snapshots.
function serialized(){
  let tail=Promise.resolve()
  return task=>{
    const result=tail.then(task)
    tail=result.catch(()=>{})
    return result
  }
}

async function updateChain(config,job,request,current,commit,signal,report,{now=Date.now,pause=sleep},orderRequest,evmPage,evmBatch,transport){
  const wait=async (ms,pending)=>{
    const until=now()+ms
    job.wait={status:'details',until,pending,continuous:true}
    report(job)
    checkRunning(signal)
    await pause(ms,signal)
    checkRunning(signal)
    job.wait=null
  }
  const {chain,endpoint,accounts}=job
  const meter=progress=>{
    job.progress=progress
    report(job)
  }
  if(job.reviewing){
    if(chain!=='solana'||!job.tx||!job.review)throw Error('請重新選擇要核對的交易')
    job.phase='transactions'
    meter({stage:'transactions',current:0,total:1})
    let delay=2000, review
    while(!(review=await reviewTransaction(config,request,current().rows,job.review))){
      await wait(delay,1)
      delay=Math.min(60000,delay*2)
    }
    checkRunning(signal)
    await commit(()=>({review}))
    job.different=review.different
    job.progress.current=1
    return true
  }
  if(!job.balancesSaved){
    const warnings=new Set()
    // A foreground event reads only the affected asset class. Without a
    // complete baseline (e.g. the first read failed), restore both together.
    const partial=chain==='solana' && job.watchOnly && current().nativeDetails?.solana &&
      Number.isFinite(current().holdings?.solana?.['@native']) && (!config.include_spl||current().splChecked)
    const solOnly=partial&&job.watchOnly==='sol'
    const tokensOnly=partial&&job.watchOnly==='spl'
    const spl=chain==='solana'&&config.include_spl&&!solOnly
    // Finalized reads typically lag confirmation by about 32 Solana slots.
    // Wait in the pausable worker, then enforce the execution slot when known.
    if(chain==='solana'&&job.tradeAt){
      const grace=15000
      const until=Math.min(now(),job.tradeAt)+grace
      // A confirmed trade can finalize during the existing grace period.
      // The event is only a wakeup. Still read finalized snapshots at the
      // execution slot and verify the transaction itself before recording it.
      const done=job.tx&&job.minContextSlot>0&&until>now()&&await transport?.finality?.()
      checkRunning(signal)
      if(!done&&until>now())await pause(until-now(),signal)
      checkRunning(signal)
    }
    const audit={},breakdown={}
    const prior=current().nativeDetails?.[chain]
    const previousBalances=current().holdings?.[chain]
    const incremental=!!indexHosts[chain]&&['native','tokens'].includes(job.watchOnly)
    let scope,heldOnly=false
    if(evmBatch){
      scope=await scopeDigest(permissionScope(config,chain,job.endpoint,false,false,true,job.blockscout))
      const last=prior?.lastFullScan
      heldOnly=incremental||!!previousBalances&&!!prior?.discovered&&last?.scope===scope&&
        !job.forceFullScan&&!scanDue(last.at,now())
      if(!incremental)job.scanMode=heldOnly?'held':'full'
      checkRunning(signal)
    }
    const previousBlock=scope&&scope===prior?.watchScope?prior.watchBlock:undefined
    const transfers=evmBatch&&job.watchResume?range=>request(job.endpoint,
      {jsonrpc:'2.0',id:1,method:'eth_getLogs',params:[range]},undefined,{optional:true}):undefined
    const cosmosWatch=cosmosSockets[chain]&&(job.watchOnly||current()[chain+'Watch'])?
      await scopeDigest(JSON.stringify([chain,config[chain],!!job.orders])):undefined
    let scanning=false,readingOrders=false
    const balances=await readBalances(solOnly?{...config,include_spl:false}:config,chain,request,{
      audit,breakdown,orderRequest,previous:current().holdings?.solana,rows:current().rows,
      recheck:job.recheck,minContextSlot:Math.max(job.minContextSlot||0,job.watchSlot||0),now,
      tokensOnly,watchSlot:job.watchSlot,
      cosmosWatch,previousDetails:prior,watchOnly:job.watchOnly,
      previousEmpty:prior?.emptyAccounts,forceCheck:!!(job.recent||job.tradeAt||job.minContextSlot||job.recheck),
      incremental,watchContracts:job.watchContracts,watchBlock:job.watchBlock,previousBlock,transfers,
      waitForHead:()=>pause(1500,signal),
      heldOnly:heldOnly&&job.watchOnly!=='native',evmPage:heldOnly?undefined:evmPage,evmBatch:heldOnly?undefined:evmBatch,
      previousTokens:prior?.discovered,previousBalances,
      discoverStocks:chain==='solana'&&job.tx&&job.recent&&!job.tradeSignatures,
      history:job.tx&&!job.recent?current().sync:undefined,
      accounts,onWarning:t=>warnings.add(t),
      onScan:active=>{scanning=active},
      onOrders:()=>{readingOrders=true},
      onBalance:(current,total)=>meter({stage:scanning?'catalog':readingOrders?'orders':'balances',current,total})
    })
    checkRunning(signal)
    if(transport?.evm?.invalid)throw transport.evm.invalid
    const nativeOnly=chain==='solana'&&!spl
    if(nativeOnly&&!config.include_spl&&watchedMints(config).size)warnings.add('未啟用 SPL 查詢，本次只更新 SOL。請到「錢包 → Solana」開啟。')
    const savedAt=now()
    await commit(state=>{
      const details={...(incremental?prior:{}),...breakdown,time:savedAt}
      if(cosmosWatch&&breakdown.orders)details.ordersAt=readingOrders?savedAt:prior.ordersAt??prior.time
      if(scope&&(breakdown.watchBlock??previousBlock)!==undefined){
        details.watchBlock=breakdown.watchBlock??previousBlock
        details.watchScope=scope
      }
      let snapshot=balances
      if(incremental){
        snapshot={...previousBalances,...balances}
        // Replace only verified targets, preserving unrelated positions,
        // visibility choices, incomplete reads and the full-scan deadline.
        if(breakdown.discovered){
          details.discovered={...prior?.discovered}
          for(const id of job.watchContracts){
            const next=breakdown.discovered[id]
            const key=prior?.discovered?.[id]?.key||id
            if(next?.unverified){
              if(previousBalances?.[key]!=null)snapshot[key]=previousBalances[key]
              else delete snapshot[key]
              continue
            }
            if(next)details.discovered[id]=next
            else{
              delete details.discovered[id]
              if(!(key in balances))delete snapshot[key]
            }
          }
        }
      }
      if(tokensOnly){
        // Retain stake and liquid SOL, but replace the entire SPL snapshot,
        // including removal of obsolete raw quantities and empty accounts.
        const {rawBalances,emptyAccounts,time,...native}=prior
        Object.assign(details,native)
        balances['@native']=previousBalances['@native']
      }
      const scan=breakdown.recovery
      if(heldOnly&&!incremental){
        // Keep the last catalog report for the chain screen only.
        details.lastFullScan=prior.lastFullScan
        details.recovery=prior.recovery
      }else if(evmBatch&&scan?.scans&&!scan.failure&&(!scan.total||scan.checked>0)){
        // Individual reverts are common. A stopped or entirely unreadable
        // catalog, however, must retry on the next sync.
        details.lastFullScan={at:savedAt,scope}
      }
      // The raw and display quantities belong to the same SPL snapshot.
      // Refresh all SOL fields, including removing stale staking details.
      const rawBalances=state.nativeDetails?.solana?.rawBalances
      if(nativeOnly&&rawBalances)details.rawBalances=rawBalances
      if(nativeOnly&&prior?.emptyAccounts)details.emptyAccounts=prior.emptyAccounts
      return {
        holdings:{...state.holdings,[chain]:nativeOnly?{...state.holdings?.solana,...balances}:snapshot},
        nativeDetails:{...state.nativeDetails,[chain]:details},
        dates:{...state.dates,[chain]:savedAt},
        ...(spl?{splChecked:savedAt}:{}),
        costs:spl?{}:state.costs
      }
    })
    if(spl)job.audit=audit
    if(evmBatch&&!incremental){
      job.alternateIndex=breakdown.recovery?.alternate
      const summary=breakdown.recovery?.message
      job.catalogSummary=summary&&!warnings.has(summary)?summary:undefined
      const entries=Object.values(breakdown.discovered)
      job.detected=entries.filter(info=>!info.spam&&!info.unverified).length
      job.filtered=entries.filter(info=>info.spam).length
    }
    job.warnings=[...warnings]
    job.balancesSaved=true
    job.progress.current=job.progress.total
  }
  if(!job.tx||job.watchOnly)return true
  job.phase='transactions'
  if(job.tradeSignatures){
    const keys=job.tradeSignatures
    if(chain!=='solana'||!job.recent||!Array.isArray(keys)||!keys.length||keys.length>10||!keys.every(solSignature))
      throw Error('請重新選擇要核對的交易')
    // A link is an explicit lookup. It doesn't depend on an address index
    // and must not move any of the incremental history cursors.
    const results=job.linkResults=[]
    const progress=()=>{
      job.pending=keys.length-results.length
      meter({stage:'transactions',current:results.length,total:keys.length})
    }
    progress()
    for(const key of keys){
      checkRunning(signal)
      let result=await missingTrade(config,request,current().rows,key)
      if(result.status==='missing')result=await missingTrade(config,request,current().rows,key)
      checkRunning(signal)
      if(result.added?.length){
        await commit(state=>{
          const sync={...state.sync}
          for(const {owner} of result.added){
            const data=sync[owner]
            if(data)sync[owner]={...data,pending:(data.pending||[]).filter(x=>x.signature!==key),
              checked:(data.checked||[]).filter(s=>s!==key)}
          }
          return {sync,rows:[...state.rows,...result.added],review:null}
        })
        job.added+=result.added.length
      }
      results.push(result.status)
      progress()
    }
    return true
  }
  let processed=0,known=0
  const memo=new Map()
  const list=owners(config,'solana')
  const unresolved=new Set(),scannedEmpty=new Map()
  async function scan(owner,i,repairOnly){
    checkRunning(signal)
    const state=current()
    const other=state.rows.filter(r=>r.owner!==owner)
    const included=new Set(other.map(r=>r.owner+'\0'+r.signature))
    const data=JSON.parse(JSON.stringify({...state.sync[owner],rows:state.rows.filter(r=>r.owner===owner)}))
    const empty=state.nativeDetails?.solana?.emptyAccounts?.[owner]||{}
    // Only a current, explicit zero can skip the history head. Never skip a
    // new account, an unfinished range, or a manual/post-trade check.
    const sources=(accounts[owner]||[]).filter(key=>{
      const cursor=data.cursors?.[key]
      return job.recent||job.tradeAt||job.minContextSlot||!data.complete||data.pending?.length||
        !cursor||cursor.ranges?.length||scanDue(empty[key]?.historyAt,now())
    })
    if(!repairOnly)scannedEmpty.set(owner,sources.filter(key=>empty[key]))
    let receipts=0
    const update=async({rows,...cursor})=>{
      const count=current().rows.length
      // Drop a pending comparison if newly discovered rows changed either
      // side. A future manual correction should always use the latest data.
      await commit(latest=>{
        const patch={rows:[...other,...rows],sync:{...latest.sync,[owner]:cursor}}
        if(latest.review&&(receipts||other.length+rows.length!==count))patch.review=null
        const verified=scannedEmpty.get(owner)
        if(cursor.complete&&verified?.length){
          const updated={...empty},historyAt=now()
          for(const key of verified)updated[key]={...empty[key],historyAt}
          const sol=latest.nativeDetails.solana
          patch.nativeDetails={...latest.nativeDetails,solana:{...sol,emptyAccounts:{...sol.emptyAccounts,[owner]:updated}}}
        }
        return patch
      })
      if(receipts){
        job.audit.receipts=(job.audit.receipts||0)+receipts
        receipts=0
      }
      job.added+=current().rows.length-count
      report(job)
      checkRunning(signal)
    }
    const onMeter=({current,total,more,deferred,repairing})=>{
      job.deferred=deferred
      job.repairing=repairOnly||repairing
      const progress={stage:'transactions',current:processed+current,total:repairOnly?known:known+total,
        more:!repairOnly&&(more||i+1<list.length)}
      job.pending=progress.total-progress.current
      meter(progress)
    }
    const result=await syncTransactions(owner,endpoint,data,request,update,{
      accounts:sources,limit:40,memo,drain:true,onMeter,repairOnly,minContextSlot:job.minContextSlot,
      recent:job.recent,hasBackup:!!job.backups?.length,
      onReceipt:()=>receipts++,
      owners:list,onRelated:row=>{
        const key=row.owner+'\0'+row.signature
        if(included.has(key))return
        included.add(key)
        other.push(row)
      }
    })
    // Count checked details, including those with no SPL delta. Keep missing
    // archive entries in the denominator while moving to subsequent owners.
    processed=job.progress.current
    known=job.progress.total
    if(result.complete)unresolved.delete(owner)
    else unresolved.add(owner)
  }
  for(const [i,owner] of list.entries())await scan(owner,i,false)
  // Let every owner finish their pages before another pass over only missing
  // signatures. Never refetch the head, balances or already checked details.
  let delay=2000
  while(unresolved.size){
    await wait(delay,known-processed)
    const before=processed
    for(const owner of unresolved)await scan(owner,0,true)
    delay=processed>before?2000:Math.min(60000,delay*2)
  }
  if(job.recent&&job.audit?.stocks){
    const {holdings,rows}=current()
    const missing=new Set(Object.keys(holdings.solana).filter(m=>isXStock(m)&&holdings.solana[m]>0))
    for(const row of rows){
      if(!missing.size)break
      if(list.includes(row.owner))for(const [mint,delta] of Object.entries(row.deltas))if(delta>0)missing.delete(mint)
    }
    job.audit.missingHistory=missing.size
  }
  return true
}

function validWatch(config,job){
  const {chain,watchOnly:mode,watchSlot,watchBlock,watchResume,watchContracts:ids}=job
  if(watchSlot!==undefined&&(chain!=='solana'||!Number.isSafeInteger(watchSlot)||watchSlot<=0))return false
  if(!indexHosts[chain]){
    if(watchBlock!==undefined||watchResume!==undefined||ids!==undefined)return false
    if(cosmosSockets[chain]&&mode!==undefined){
      if(mode==='all')return true
      if(typeof mode!=='string'||!mode)return false
      return cosmosChecks(mode)===mode&&(!mode.includes('orders')||chain==='osmosis'&&job.orders===true)
    }
    return mode===undefined||chain==='solana'&&['sol','spl','all'].includes(mode)&&(mode!=='spl'||config.include_spl)
  }
  if(mode!==undefined&&!['native','tokens','all'].includes(mode))return false
  if(watchResume!==undefined&&(watchResume!==true||mode&&mode!=='all'))return false
  if(ids===undefined)return mode!=='tokens'&&watchBlock===undefined
  if(mode==='native'||!Array.isArray(ids)||!ids.length||ids.length>128)return false
  if(watchBlock!==undefined&&(!Number.isSafeInteger(watchBlock)||watchBlock<=0))return false
  const allowed=job.discoverTokens?null:new Set(Object.keys(config[chain].tokens||{}).map(id=>id.toLowerCase()))
  return ids.every(id=>evmId(id)&&id===id.toLowerCase()&&!/^0xe{40}$/.test(id)&&(!allowed||allowed.has(id)))
}

const socketIssues=new Set(['CONNECT','CLOSED','TIMEOUT','TLS','DNS','METHOD','ENDPOINT','CHAIN',
  'INVALID','LIMITED','REJECTED','PENDING','SYNCING'])
const tracedCount=u=>(u?.HTTPS||0)+(u?.WSS||0)

// Jobs retain already-saved balances and token accounts for "retry unfinished"
// in this sheet. Durable trade checkpoints survive process death separately.
export async function runSync({config,jobs,call,current,save,signal,report=()=>{},timing={},startedAt}){
  const network=serialized(), write=serialized()
  const now=timing.now??Date.now
  // Piggyback counters on encrypted profile checkpoints. If a request
  // finishes during the write, keep its newer snapshot for the next save.
  const dirty=new Map()
  const commit=patch=>write(async()=>{
    if(!patch&&!dirty.size)return
    const state=current(),delta=patch?patch(state):{}
    const updates=Object.fromEntries(dirty)
    if(dirty.size)delta.rpcUsage={...state.rpcUsage,...updates}
    await save(delta,false)
    for(const [chain,value] of Object.entries(updates))if(dirty.get(chain)===value)dirty.delete(chain)
  })
  function count(job,retry){
    const at=now(),day=localDay(at),old=job.usage
    job.usage={...old,startedAt,at,day,requests:old.requests+1,retries:old.retries+Number(retry),
      today:(old.day===day?old.today:0)+1}
    dirty.set(job.chain,job.usage)
  }
  function recordTransport(job,{via,issue}){
    // Neither an HTTPS URL nor a failed upgrade tells us what carried
    // this read. Record only native dispatches, including failed replies.
    const known=via==='HTTPS'||via==='WSS'
    const reason=typeof issue==='string'&&(socketIssues.has(issue)||/^HTTP_[1-5]\d\d$/.test(issue))?issue:''
    if(!known&&!reason)return
    const usage={...job.usage}
    if(known)usage[via]=(usage[via]||0)+1
    if(reason)usage.socketIssue=reason
    else if(via==='WSS')delete usage.socketIssue
    // A strictly WSS node may fail and never fall back. Solana normally
    // reads snapshots over HTTPS even after a successful subscription.
    if(via==='HTTPS'&&usage.socketIssue){
      usage.fallback=usage.socketIssue
      delete usage.socketIssue
    }
    job.usage=usage
    if(usage.requests)dirty.set(job.chain,usage)
  }
  async function rpcCall(job,op,payload){
    const trace={}
    try{return await call(op,payload,trace)}
    finally{recordTransport(job,trace)}
  }
  const groups=new Map(),paces=new Map()
  function paceFor(origin){
    if(!paces.has(origin))paces.set(origin,{next:0,slow:0})
    return paces.get(origin)
  }
  for(const job of jobs){
    if(job.phase==='done')continue
    const saved=current().rpcUsage?.[job.chain]
    // Android can redeliver a session with a progress snapshot newer than
    // the profile, or vice versa. Resume the larger count, never add both.
    const live=startedAt&&job.usage?.startedAt===startedAt?job.usage:null
    const prior=startedAt&&saved?.startedAt===startedAt?saved:null
    job.usage=live&&(live.requests>(prior?.requests||0)||
      live.requests===prior?.requests&&tracedCount(live)>tracedCount(prior))?live:
      prior||{startedAt,day:saved?.day,today:saved?.today||0,requests:0,retries:0}
    if(job.usage===live)dirty.set(job.chain,live)
    // Subscriptions were dispatched by the Activity, before the worker
    // started. Fold them into this checkpoint only once across redelivery.
    const listen=(job.chain==='solana'||indexHosts[job.chain]||cosmosSockets[job.chain])&&job.watchUsage
    if(listen&&!live&&!prior){
      const {requests,retries,day,issue}=listen
      if(Number.isSafeInteger(requests)&&requests>0&&Number.isSafeInteger(retries)&&retries>=0&&retries<=requests){
        const today=localDay(now())
        job.usage={startedAt,at:now(),requests,retries,day:today,WSS:requests,
          today:(saved?.day===today?saved.today:0)+(today===day?requests:0)}
        dirty.set(job.chain,job.usage)
      }
      if(issue)recordTransport(job,{issue})
    }
    const origin=new URL(job.endpoint).origin
    if(!groups.has(origin))groups.set(origin,[])
    groups.get(origin).push(job)
    Object.assign(job,{phase:'queued',wait:null,error:null,pending:null,progress:null,activeHost:null,nodeIndex:0,switches:0,unavailable:0,pageRetries:0,deferred:0,repairing:false})
  }
  await Promise.all([...groups].map(async([origin,group])=>{
    const cooldown=host=>current().cooldowns?.[host]
    const remember=(block,host)=>commit(state=>{
      const active=Object.entries(state.cooldowns||{}).filter(([,item])=>item.until>now())
      return {cooldowns:{...Object.fromEntries(active),[host]:block}}
    })
    for(const job of group){
      const {chain,endpoint}=job
      try{
        checkRunning(signal)
        const backups=chain==='solana'?solanaBackups(endpoint,config.solanaNodes):[]
        if(endpoints(config)[chain]!==endpoint || JSON.stringify(job.backups||[])!==JSON.stringify(backups) ||
           !validWatch(config,job)||
           (job.tx&&(chain!=='solana'||!config.include_spl))||(job.orders&&chain!=='osmosis')||
           job.tokenCheck!==undefined||(job.discoverTokens&&(!indexHosts[chain]||job.discoverTokens!==true))||
           (job.blockscout&&(job.blockscout!==true||job.discoverTokens!==true))||
           (job.forceFullScan&&(job.forceFullScan!==true||job.discoverTokens!==true))){
          throw Error('請重新確認節點與同步範圍')
        }
        const until=job.watchUsage?.until
        delete job.watchUsage
        if((chain==='solana'||indexHosts[chain])&&Number.isSafeInteger(until)&&until>now()&&until-now()<=86400000&&
          until>(cooldown(origin)?.until||0))await remember({status:429,until},origin)
        if(backups.length)job.activeHost=new URL(endpoint).host
        job.phase=job.balancesSaved&&job.tx?'transactions':'balances'
        const sendNode=action=>(url,body,gap,server,retry=false)=>network(async()=>{
          checkRunning(signal)
          try{
            await call('node',server.url)
            checkRunning(signal)
            server.pace.next=now()+gap
            count(job,retry)
            const response=await action(url,body)
            checkRunning(signal)
            return JSON.parse(response)
          }finally{
            await call('node','')
          }
        })
        // Shared by native balance, ERC-20 and Multicall reads. The transport
        // can change between any two of them, even during an optional scan.
        const evm=chain==='ethereum'||chain==='arbitrum'?{id:chain==='ethereum'?1n:42161n}:null
        const query=(url,body)=>body?.method==='eth_getLogs'&&job.watchResume&&job.discoverTokens?
          rpcCall(job,'evmTransfers',JSON.stringify(body.params[0])):
          rpcCall(job,'query',JSON.stringify({url,body:body?JSON.stringify(body):''}))
        const callbacks={
          endpoint,signal,pace:paceFor(origin),backups,paceFor,cooldown,remember,...timing,
          evm,send:sendNode(query),
          discovered:chain==='solana'?config.discovered:[],
          onIssue:event=>{
            const list=job.events??=[]
            job.issueCount=(job.issueCount||0)+1
            const last=list[list.length-1]
            if(last&&['method','node','kind','code'].every(k=>last[k]===event[k])){
              last.count++
              last.at=event.at
            }else{
              list.push({...event,count:1})
              if(list.length>6)list.shift()
            }
          },
          onUnavailable:()=>{job.unavailable++},
          onPageRetry:()=>{job.pageRetries++},
          onSwitch:(host,index)=>{job.activeHost=host;job.nodeIndex=index;job.switches++;report(job)},
          onWait:wait=>{job.wait=wait;report(job)}
        }
        const reads=nodeRequests(callbacks)
        // Some nodes refuse historical logs (e.g. HTTP 403) while serving
        // ordinary balances. Share transport, quota and pacing but isolate
        // a refusal of the optional catch-up methods.
        const history=job.watchResume&&job.discoverTokens&&nodeRequests(callbacks)
        const request=history?(url,body,...rest)=>
          (body.method==='eth_getLogs'||body.method==='eth_blockNumber'?history:reads)(url,body,...rest):reads
        // Independent retry/cooldown per public host. Do not use the user's
        // LCD query string or credentials for either auxiliary request.
        const sources=new Map()
        const orderRequest=job.orders?async url=>{
          const host=new URL(url).origin
          if(host!==sqs&&host!==feeHost)throw Error('掛單查詢來源不符')
          if(!sources.has(host))sources.set(host,nodeRequests({
            ...callbacks,endpoint:host,pace:paceFor(host),
            onIssue:event=>callbacks.onIssue({...event,method:host===sqs?'SQS':'get_maker_fee'}),
            send:(target,body,gap,server,retry=false)=>network(async()=>{
              checkRunning(signal)
              server.pace.next=now()+gap
              // Osmosis fee reads use an LCD. SQS and Blockscout are indexes.
              if(host!==feeHost){
                // An order-only check can complete with no billable RPC reads.
                if(!job.usage.requests){
                  job.usage={...job.usage,at:now()}
                  dirty.set(chain,job.usage)
                }
                return JSON.parse(await call('orders',target))
              }
              count(job,retry)
              return JSON.parse(await rpcCall(job,'orders',target))
            })
          }))
          return sources.get(host)(url)
        }:undefined
        const evmPage=job.blockscout===true?payload=>network(async()=>{
          checkRunning(signal)
          const page=JSON.parse(await call('evmTokens',JSON.stringify(payload)))
          checkRunning(signal)
          return page
        }):undefined
        // Share pacing and cooldowns with ordinary reads but isolate a node
        // that refuses large calls. It may still support individual balanceOf.
        const batchRequest=job.discoverTokens&&nodeRequests({...callbacks,
          send:sendNode((url,body)=>body.method==='eth_chainId'?query(url,body):
            rpcCall(job,'evmBalances',JSON.stringify(body.params[0])))
        })
        const evmBatch=batchRequest?(payload,retry)=>batchRequest(endpoint,
          {id:1,method:'eth_call',params:[payload]},undefined,{optional:true,retry}):undefined
        const finality=async()=>{
          if(!timing.finality||cooldown(origin)?.until>now())return false
          const trace={}
          try{
            const result=await timing.finality(trace)
            if(result==='finalized'||result==='pending'||result==='limited')count(job,false)
            if(result==='limited')await remember({status:429,until:now()+2000},origin)
            return result==='finalized'
          }catch(e){
            if(e.status===429||e.retryAfterMs>0)
              await remember({status:e.status,until:now()+(e.retryAfterMs||2000)},origin)
            return false
          }finally{recordTransport(job,trace)}
        }
        const complete=await updateChain(config,job,request,current,commit,signal,report,timing,orderRequest,evmPage,evmBatch,{evm,finality})
        job.phase=complete?'done':'partial'
      }catch(error){
        job.phase=signal.aborted?'paused':'failed'
        if(!signal.aborted)job.error=error
      }finally{
        // Failed and paused requests also consumed quota.
        if(dirty.has(chain))try{await commit()}catch(error){
          job.phase='failed'
          job.error??=error
        }
        job.wait=null
        report(job)
      }
    }
  }))
}
