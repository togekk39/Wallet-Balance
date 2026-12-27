import {check,textBytes} from './trade-core.js'
import {hex,sha256} from './vendor/protocol.js'
import {compile,evaluate,modes,shape,timestamp} from './strategy.js'
import {aggregate,compareWindows,mergeEvents,channels,method,manualPredicate} from './sentiment.js'
import {hardGaps,structuredPredicate} from './strategy-analysis.js'

const day=86400000
const digest=data=>hex.encode(sha256(textBytes(JSON.stringify(data))))
const code=s=>typeof s==='string'&&/^[a-zA-Z0-9:_-]{1,96}$/.test(s)
const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
const reportStates=['matched','not_matched','unknown']
export const emptyAnalysis=()=>({feeds:[],alerts:[]})

// Cache only schema-checked sources, compact snapshots and the last alert
// transition. No free-form provider payload, authorization or wallet session.
export function validateCache(cache){
  shape(cache,['feeds','alerts'])
  check(Array.isArray(cache.feeds)&&cache.feeds.length<=12*channels.length&&Array.isArray(cache.alerts)&&cache.alerts.length<=40)
  check(new Set(cache.feeds.map(f=>f.underlyingId)).size<=12)
  const streams=new Set()
  check(new Set(cache.alerts.map(a=>a.strategy.id)).size===cache.alerts.length)
  for(const feed of cache.feeds){
    shape(feed,['underlyingId','batch','snapshots'])
    check(code(feed.underlyingId)&&feed.underlyingId.includes(':'))
    mergeEvents(null,feed.batch)
    check(feed.batch.events.every(e=>e.underlyingId===feed.underlyingId))
    check(Array.isArray(feed.snapshots)&&feed.snapshots.length<=channels.length*4)
    // Older caches may have several channels in one batch. On the next
    // successful refresh each channel gets its own cursor and snapshots.
    for(const channel of new Set(feed.snapshots.map(s=>s.channel))){
      const key=feed.underlyingId+'/'+channel
      check(!streams.has(key))
      streams.add(key)
    }
    for(const s of feed.snapshots){
      shape(s,['schemaVersion','channel','start','end','asOf','methodVersion','modelVersion','sourceVersion','quality',
        'value','change','reason','coverage','eventIds','sources','snapshotHash'])
      check(s.schemaVersion===1&&channels.includes(s.channel)&&[7*day,30*day].includes(s.end-s.start)&&
        [s.asOf,s.end,s.start].every(timestamp)&&s.asOf>=s.end&&['verified','unknown'].includes(s.quality)&&
        [s.methodVersion,s.modelVersion,s.sourceVersion,s.reason].every(code)&&hash(s.snapshotHash)&&
        (s.value===null||Number.isFinite(s.value)&&s.value>=0&&s.value<=100)&&
        (s.change===null||Number.isFinite(s.change)&&Math.abs(s.change)<=100)&&
        (s.coverage===null||Number.isFinite(s.coverage)&&s.coverage>=0&&s.coverage<=1)&&
        [s.eventIds,s.sources].every(a=>Array.isArray(a)&&a.length<=1024&&a.every(code)))
    }
  }
  for(const a of cache.alerts){
    shape(a,['strategy','lastChecked','lastNotified','lastKey','lastResult','reason','cooldown','armed'])
    check(a.strategy.action.type==='notify'&&compile(a.strategy).reason==='analysis_alert_only'&&
      timestamp(a.lastChecked)&&(a.lastNotified===null||timestamp(a.lastNotified))&&
      (a.lastKey===null||hash(a.lastKey))&&reportStates.includes(a.lastResult)&&
      (code(a.reason)||manualPredicate(a.reason)||structuredPredicate(a.reason))&&
      Number.isSafeInteger(a.cooldown)&&a.cooldown>=0&&a.cooldown<=365*day&&typeof a.armed==='boolean')
  }
  return cache
}

function summary(s){
  const {schemaVersion,channel,start,end,asOf,methodVersion,modelVersion,sourceVersion,quality,value,change,reason,coverage,sources}=s
  return {schemaVersion,channel,start,end,asOf,methodVersion,modelVersion,sourceVersion,quality,value,change,reason,
    coverage,sources,eventIds:s.componentContributions.map(c=>c.eventId),snapshotHash:digest(s)}
}

// This function cannot return an executable plan. A matched OR remains useful
// for review even when independent financial or token checks fail.
export function reviewAlert(strategy,snapshot){
  const mode=compile(strategy).mode
  const {now}=snapshot
  const valid=mode===modes.M&&timestamp(now)&&strategy.createdAt<=now&&now<strategy.expiresAt&&
    strategy.assetId===snapshot.assetId&&
    (strategy.action.type!=='notify'||strategy.assetId===snapshot.underlyingId)
  const rule=valid?evaluate(strategy.conditions,snapshot):{result:'unknown',reason:'invalid_scope_or_expired'}
  const gaps=hardGaps(snapshot)
  return {mode,rule,gaps,notify:valid&&rule.result==='matched'&&strategy.action.type==='notify',draft:null,orders:[]}
}

function dependencies(condition,keys=new Set()){
  if(condition.children)for(const child of condition.children)dependencies(child,keys)
  if(condition.channel)keys.add(condition.channel+':'+condition.days)
  if(condition.other)keys.add(condition.other+':'+condition.days)
  return keys
}

// Accept already permissioned, structured observations only. A cursor and
// alert receipt commit in the same Vault revision. Consumers may display
// notifications only after that write succeeds.
export function analyze(cache,{underlyingId,batch,windows,rules,now}){
  check(timestamp(now)&&batch.fetchedAt<=now&&code(underlyingId)&&underlyingId.includes(':'))
  check(Array.isArray(windows)&&windows.length&&windows.length<=channels.length*2&&Array.isArray(rules))
  const incoming=mergeEvents(null,batch)
  check(incoming.events.every(e=>e.underlyingId===underlyingId))
  const feeds=[],streams=new Map(),scores={},previous={}
  for(const feed of cache.feeds){
    if(now-feed.batch.fetchedAt>90*day)continue
    if(feed.underlyingId!==underlyingId){feeds.push(feed);continue}
    for(const channel of new Set(feed.snapshots.map(s=>s.channel))){
      const events=feed.batch.events.filter(e=>e.channel===channel)
      streams.set(channel,{underlyingId,batch:{...feed.batch,events},snapshots:feed.snapshots.filter(s=>s.channel===channel)})
    }
  }
  for(const w of windows){
    shape(w,['channel','days','end','coveredFrom','coveredTo','coverage','minEvents','modelVersion','sourceVersion'])
    check(channels.includes(w.channel))
  }
  for(const channel of new Set(windows.map(w=>w.channel))){
    const specs=windows.filter(w=>w.channel===channel)
    const {sourceVersion,modelVersion}=specs[0]
    const sameVersion=w=>w.sourceVersion===sourceVersion&&w.modelVersion===modelVersion
    check(specs.every(sameVersion))
    const saved=streams.get(channel)
    check(!saved||saved.batch.fetchedAt<=batch.fetchedAt)
    const reuse=saved?.snapshots.every(s=>sameVersion(s)&&s.methodVersion===method)
    const events=incoming.events.filter(e=>e.channel===channel&&e.modelVersion===modelVersion)
    const merged=mergeEvents(reuse?saved.batch:null,{...incoming,events})
    const snapshots=[]
    let complete=true
    for(const w of specs){
      const key=w.channel+':'+w.days
      check(!Object.hasOwn(scores,key))
      const settings={...w,underlyingId,asOf:now,refreshedAt:batch.fetchedAt,knownThrough:batch.fetchedAt}
      const prior=aggregate(merged.events,{...settings,end:w.end-w.days*day})
      const current=compareWindows(aggregate(merged.events,settings),prior)
      if(['invalid_window','stale','incomplete','invalid_evidence'].includes(current.reason))complete=false
      scores[key]=current
      previous[key]=prior
      snapshots.push(summary(current),summary(prior))
    }
    if(complete)streams.set(channel,{underlyingId,batch:merged,snapshots})
  }
  feeds.push(...streams.values())
  const alerts=cache.alerts.filter(a=>a.strategy.expiresAt>now)
  const notifications=[],reports=[]
  for(const {strategy,cooldown} of rules){
    check(strategy.action.type==='notify'&&strategy.assetId===underlyingId&&strategy.expiresAt>now)
    const report=reviewAlert(strategy,{underlyingId,assetId:underlyingId,now,scores,previous})
    const {result,reason}=report.rule
    const index=alerts.findIndex(a=>a.strategy.id===strategy.id)
    const last=alerts[index]
    check(!last||last.lastChecked<=now&&digest(strategy)===digest(last.strategy))
    const used=dependencies(strategy.conditions)
    const key=digest([strategy.id,Object.keys(scores).filter(k=>used.has(k)).sort().map(k=>scores[k]).map(s=>[s.channel,s.days,s.methodVersion,s.modelVersion,s.sourceVersion,
      s.componentContributions.map(e=>[e.eventId,e.revision,e.contentHash])])])
    const notify=report.notify&&(!last||last.armed)&&last?.lastKey!==key&&(!last?.lastNotified||now-last.lastNotified>=cooldown)
    // UNKNOWN (including withdrawals) invalidates the displayed match. A gap
    // alone cannot re-arm a previously delivered alert.
    const state={strategy,cooldown,lastChecked:now,lastResult:result,reason,
      lastNotified:notify?now:last?.lastNotified??null,lastKey:notify?key:last?.lastKey??null,
      armed:result==='not_matched'||result==='unknown'&&(last?.armed??true)}
    if(index<0)alerts.push(state)
    else alerts[index]=state
    if(notify)notifications.push({strategyId:strategy.id,key,evidence:report.rule})
    reports.push(report)
  }
  return {cache:validateCache({feeds,alerts}),notifications,reports,scores}
}

export function refreshAnalysis(coordinator,store,input){
  const key=digest(input)
  return coordinator.run('analysis:'+key,async guard=>{
    const data=await store.read()
    guard()
    const {cache,notifications,reports,scores}=analyze(data.analysis,input)
    guard()
    if(digest(data.analysis)!==digest(cache))await store.change(data,(_,next)=>{next.analysis=cache})
    guard()
    return {notifications,reports,scores}
  })
}
