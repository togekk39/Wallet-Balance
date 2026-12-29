import {check,solKey,t} from './trade-core.js'
import {compile,shape,timestamp} from './strategy.js'
import {emptyAnalysis,validateCache} from './strategy-alerts.js'
import {checkMonitor,checkQuote,monitorKind} from './strategy-monitor.js'
import {equityId,quoteId} from './strategy-valuation.js'
import {checkUpdate,pendingEdit,reconcileUpdate} from './strategy-update.js'
import {legStates,orderDetail,providerState,validDetail,matchesStep,signature} from './order-history.js'

export {providerState}
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s)
const events=['saved','paused','resumed','checked','approved','rejected','unverified','submitted','failed','preflight_failed','recovered','chain_failed','changed','fee_changed','archived']
const conflict=()=>t('紀錄已變更或無法安全儲存。請重新整理並查詢委託。','Record changed or unavailable. Reload and check orders.')

export function log(entry,event,at,index=entry.legs.length,quote){
  check(events.includes(event)&&timestamp(at))
  const record={event,at,index}
  if(quote)record.quote={at:quote.asOf,expires:quote.expiresAt,minimum:String(quote.min),bps:quote.bps}
  entry.audit=[...entry.audit.slice(-31),record]
}
export function newEntry(strategy,now,monitor){
  const entry={strategy,paused:false,legs:[],audit:[],syncedAt:null}
  if(monitor)entry.monitor=monitor
  log(entry,'saved',now)
  return entry
}
function validateEntry(entry){
  const {strategy,legs,audit,paused,syncedAt}=entry
  const monitor=monitorKind(strategy.conditions.kind)
  const update=Object.hasOwn(entry,'update')
  shape(entry,['strategy','paused','legs','audit','syncedAt',...(monitor?['monitor']:[]),...(update?['update']:[])])
  const plan=compile(strategy)
  if(monitor){
    check(plan.reason==='analysis_alert_only'&&syncedAt===null)
    // Early v3 records kept only a ticker for the comparison quote. Keep the
    // valuation, but never assign a venue to an old price by inference.
    if(equityId(strategy.assetId)&&entry.monitor?.price?.assetId===quoteId(strategy.assetId)){
      checkQuote(entry.monitor.price)
      check(entry.monitor.price.source==='Yahoo Finance')
      entry.monitor.price=null
      entry.monitor.reason??='identity'
    }
    checkMonitor(strategy,entry.monitor)
  }else check(plan.orders.length)
  check(typeof paused==='boolean'&&(syncedAt===null||timestamp(syncedAt)))
  check(Array.isArray(legs)&&legs.length<=plan.orders.length&&(!legs.length||solKey(strategy.walletId)))
  const ids=new Set()
  for(const [i,leg] of legs.entries()){
    const detail=Object.hasOwn(leg,'detail')
    shape(leg,['state','orderId','tx','approvedAt',...(detail?['detail']:[])])
    if(detail)check(leg.orderId&&validDetail(leg.detail))
    check(legStates.includes(leg.state)&&timestamp(leg.approvedAt)&&leg.approvedAt>=strategy.createdAt&&leg.approvedAt<strategy.expiresAt)
    check(leg.orderId===null?i===legs.length-1&&['submitting','unverified','failed'].includes(leg.state):
      uuid(leg.orderId)&&!ids.has(leg.orderId))
    check(leg.tx===null||signature(leg.tx))
    ids.add(leg.orderId)
  }
  check(Array.isArray(audit)&&audit.length<=32)
  if(update)checkUpdate(entry)
  for(const row of audit){
    const snapshot=Object.hasOwn(row,'quote')
    if(monitor)check(!snapshot&&['saved','checked','paused','resumed'].includes(row.event))
    shape(row,['at','event','index',...(snapshot?['quote']:[])])
    if(snapshot){
      const q=row.quote
      shape(q,['at','expires','minimum','bps'])
      check(row.event==='approved'&&timestamp(q.at)&&timestamp(q.expires)&&q.at<=row.at&&row.at<q.expires&&
        q.expires<=q.at+20000&&Number.isSafeInteger(q.bps)&&q.bps>=0&&q.bps<=strategy.action.bps&&
        typeof q.minimum==='string'&&/^[1-9]\d{0,19}$/.test(q.minimum))
    }
    check(timestamp(row.at)&&events.includes(row.event)&&Number.isSafeInteger(row.index)&&row.index>=0&&row.index<=8)
  }
}
// Do not hide a pending withdrawal, interrupted deposit, unfinished ladder
// or a filled OTOCO parent whose exit orders could still be live.
export function canArchive(entry){
  const {legs,strategy}=entry
  return !pendingEdit(entry)&&!entry.update?.grant&&legs.length>0&&legs.length===compile(strategy).orders.length&&legs.every(l=>l.orderId&&l.detail&&(
    l.state==='filled'&&strategy.conditions.kind!=='otoco'||l.state==='expired'||
    l.state==='cancelled'&&l.detail.events.some(e=>e.type==='withdrawal'&&e.state==='success')))
}

export function decodeStore(text){
  if(!text)return {version:3,revision:0,entries:[],analysis:emptyAnalysis()}
  check(typeof text==='string'&&text.length<=262144)
  const data=JSON.parse(text)
  if(data.version===1){
    shape(data,['version','revision','entries'])
    check(Array.isArray(data.entries)&&data.entries.length<=40)
    for(const entry of data.entries){
      check(entry.strategy.schemaVersion===1)
      validateEntry(entry)
      entry.strategy.schemaVersion=2
    }
    data.analysis=emptyAnalysis()
    data.version=2
  }
  const archived=Object.hasOwn(data,'archived')
  shape(data,['version','revision','entries','analysis',...(archived?['archived']:[])])
  if(archived)check(Array.isArray(data.archived)&&data.archived.length<=40)
  check([2,3].includes(data.version)&&Number.isSafeInteger(data.revision)&&data.revision>=0&&Array.isArray(data.entries)&&data.entries.length<=40)
  validateCache(data.analysis)
  const all=data.entries.concat(data.archived||[])
  if(data.version===2){
    check(all.every(e=>!Object.hasOwn(e,'update')&&!Object.hasOwn(e,'monitor')&&!e.strategy.capture))
    data.version=3
  }
  all.forEach(validateEntry)
  const locked=all.filter(pendingEdit).map(e=>e.strategy.walletId+':'+e.strategy.assetId)
  check(new Set(locked).size===locked.length)
  const bound=all.filter(e=>e.update).map(e=>e.legs[0].orderId)
  check(new Set(bound).size===bound.length)
  const runs=all.filter(e=>e.strategy.capture).map(e=>e.strategy.capture.runId)
  check(new Set(runs).size===runs.length)
  check((data.archived||[]).every(canArchive))
  check(new Set(all.map(e=>e.strategy.id)).size===all.length)
  return data
}

// Vault accepts only the next revision. A crash after reserving a leg leaves it
// locked until a human checks the provider. Never infer a failed POST on restart.
export class StrategyStore {
  constructor(call){this.call=call}
  async read(){
    try{return decodeStore(await this.call('strategies'))}catch{throw Error(conflict())}
  }
  async change(data,edit){
    const next=decodeStore(JSON.stringify(data))
    edit(next.entries,next)
    next.revision++
    try{
      const text=JSON.stringify(next)
      const verified=decodeStore(text)
      check(await this.call('strategies',text)==='ok')
      return verified
    }catch{throw Error(conflict())}
  }
}

export function reconcile(entry,rows,now){
  const {strategy,legs}=entry
  const {orders}=compile(strategy)
  for(const [i,leg] of legs.entries()){
    if(!leg.orderId)continue
    const matches=rows.filter(o=>o.id===leg.orderId)
    const row=matches[0],{body,form}=orders[i]
    const prior=leg.state
    leg.state='unknown'
    delete leg.detail
    if(matches.length!==1||row.userPubkey!==strategy.walletId||row.kind!==form.mode||
      row.inputMint!==body.inputMint||row.outputMint!==body.outputMint)continue
    leg.detail=orderDetail(row)
    leg.state=providerState(row)
    if(entry.update)reconcileUpdate(entry,row)
    if(orders.length>1&&['open','partial','filled','active'].includes(leg.state)&&!matchesStep(row,body)){
      leg.state='mismatch'
      if(prior!=='mismatch')log(entry,'changed',now,i)
    }
  }
  entry.syncedAt=now
  log(entry,'checked',now)
}

export class ForegroundCoordinator {
  constructor(){this.tasks=new Map();this.setVisible(true)}
  setVisible(visible){
    if(this.visible===visible)return
    this.visible=visible
    this.controller?.abort()
    this.tasks.clear()
    if(visible)this.controller=new AbortController()
  }
  run(key,fn){
    check(this.visible,t('請回到前景重新整理。','Return to the foreground and refresh.'))
    if(this.tasks.has(key))return this.tasks.get(key)
    const {signal}=this.controller
    const guard=()=>check(!signal.aborted,t('已停止，請重新核對。','Stopped. Review again.'))
    const task=Promise.resolve().then(()=>{guard();return fn(guard,signal)}).then(value=>{
      guard()
      return value
    }).finally(()=>{if(this.tasks.get(key)===task)this.tasks.delete(key)})
    this.tasks.set(key,task)
    return task
  }
}
