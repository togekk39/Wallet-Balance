import {check,textBytes} from './trade-core.js'
import {hex,sha256} from './vendor/protocol.js'
import {compile,evaluate,modes,shape,timestamp} from './strategy.js'
import {aggregate,compareWindows,mergeEvents,channels,manualPredicate} from './sentiment.js'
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
  check(Array.isArray(cache.feeds)&&cache.feeds.length<=12&&Array.isArray(cache.alerts)&&cache.alerts.length<=40)
  check(new Set(cache.feeds.map(f=>f.underlyingId)).size===cache.feeds.length)
  check(new Set(cache.alerts.map(a=>a.strategy.id)).size===cache.alerts.length)
  for(const feed of cache.feeds){
    shape(feed,['underlyingId','batch','snapshots'])
    check(code(feed.underlyingId)&&feed.underlyingId.includes(':'))
    mergeEvents(null,feed.batch)
    check(feed.batch.events.every(e=>e.underlyingId===feed.underlyingId))
    check(Array.isArray(feed.snapshots)&&feed.snapshots.length<=channels.length*4)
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

// Accept already permissioned, structured observations only. A cursor and
// alert receipt commit in the same Vault revision. Consumers may display
// notifications only after that write succeeds.
export function analyze(cache,{underlyingId,batch,windows,rules,now}){
  check(timestamp(now)&&batch.fetchedAt<=now&&code(underlyingId)&&underlyingId.includes(':'))
  check(Array.isArray(windows)&&windows.length&&windows.length<=channels.length*2&&Array.isArray(rules))
  const previousFeed=cache.feeds.find(f=>f.underlyingId===underlyingId)
  const merged=mergeEvents(previousFeed?.batch,batch)
  check(merged.events.every(e=>e.underlyingId===underlyingId))
  const scores={},previous={},snapshots=[]
  let complete=true
  for(const w of windows){
    shape(w,['channel','days','end','coveredFrom','coveredTo','coverage','minEvents','modelVersion','sourceVersion'])
    const key=w.channel+':'+w.days
    check(channels.includes(w.channel)&&!Object.hasOwn(scores,key))
    const settings={...w,underlyingId,asOf:now,refreshedAt:batch.fetchedAt}
    const prior=aggregate(merged.events,{...settings,end:w.end-w.days*day})
    const current=compareWindows(aggregate(merged.events,settings),prior)
    if(['invalid_window','stale','incomplete','invalid_evidence'].includes(current.reason))complete=false
    scores[key]=current
    previous[key]=prior
    snapshots.push(summary(current),summary(prior))
  }
  const feeds=cache.feeds.filter(f=>f.underlyingId!==underlyingId&&now-f.batch.fetchedAt<=90*day)
  feeds.push({underlyingId,batch:merged,snapshots})
  const alerts=cache.alerts.filter(a=>a.strategy.expiresAt>now)
  const notifications=[],reports=[]
  for(const {strategy,cooldown} of rules){
    check(strategy.action.type==='notify'&&strategy.assetId===underlyingId&&strategy.expiresAt>now)
    const report=reviewAlert(strategy,{underlyingId,assetId:underlyingId,now,scores,previous})
    const {result,reason}=report.rule
    const index=alerts.findIndex(a=>a.strategy.id===strategy.id)
    const last=alerts[index]
    check(!last||last.lastChecked<=now&&digest(strategy)===digest(last.strategy))
    const key=digest([strategy.id,Object.keys(scores).sort().map(k=>scores[k]).map(s=>[s.channel,s.days,s.methodVersion,s.modelVersion,s.sourceVersion,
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
  if(!complete)return {cache,notifications:[],reports,scores}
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
