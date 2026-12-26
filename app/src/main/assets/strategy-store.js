import {check,solKey,t} from './trade-core.js'
import {compile,shape,timestamp} from './strategy.js'
import {emptyAnalysis,validateCache} from './strategy-alerts.js'

const states=['submitting','unverified','pending','open','active','partial','filled','cancelled','expired',
  'pending_withdraw','withdrawing','failed','unknown']
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s)
const events=['saved','paused','resumed','checked','approved','rejected','unverified','submitted','failed']
const conflict=()=>t('紀錄已變更或無法安全儲存。請重新整理並查詢委託。','Record changed or unavailable. Reload and check orders.')

export function log(entry,event,at,index=entry.legs.length){
  check(events.includes(event)&&timestamp(at))
  entry.audit=[...entry.audit.slice(-31),{event,at,index}]
}
export function newEntry(strategy,now){
  const entry={strategy,paused:false,legs:[],audit:[],syncedAt:null}
  log(entry,'saved',now)
  return entry
}
function validateEntry(entry){
  shape(entry,['strategy','paused','legs','audit','syncedAt'])
  const {strategy,legs,audit,paused,syncedAt}=entry
  const plan=compile(strategy)
  check(plan.orders.length&&typeof paused==='boolean'&&(syncedAt===null||timestamp(syncedAt)))
  check(Array.isArray(legs)&&legs.length<=plan.orders.length&&(!legs.length||solKey(strategy.walletId)))
  const ids=new Set()
  for(const [i,leg] of legs.entries()){
    shape(leg,['state','orderId','tx','approvedAt'])
    check(states.includes(leg.state)&&timestamp(leg.approvedAt)&&leg.approvedAt>=strategy.createdAt&&leg.approvedAt<strategy.expiresAt)
    check(leg.orderId===null?i===legs.length-1&&['submitting','unverified','failed'].includes(leg.state):
      uuid(leg.orderId)&&!ids.has(leg.orderId))
    check(leg.tx===null||typeof leg.tx==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(leg.tx))
    ids.add(leg.orderId)
  }
  check(Array.isArray(audit)&&audit.length<=32)
  for(const row of audit){
    shape(row,['at','event','index'])
    check(timestamp(row.at)&&events.includes(row.event)&&Number.isSafeInteger(row.index)&&row.index>=0&&row.index<=8)
  }
}
export function decodeStore(text){
  if(!text)return {version:2,revision:0,entries:[],analysis:emptyAnalysis()}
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
  shape(data,['version','revision','entries','analysis'])
  check(data.version===2&&Number.isSafeInteger(data.revision)&&data.revision>=0&&Array.isArray(data.entries)&&data.entries.length<=40)
  validateCache(data.analysis)
  data.entries.forEach(validateEntry)
  check(new Set(data.entries.map(e=>e.strategy.id)).size===data.entries.length)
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

export function providerState(row){
  const status=String(row.state).toLowerCase()
  if(status==='ready_to_cancel')return 'pending_withdraw'
  if(status==='completed')return 'filled'
  if(status==='canceled')return 'cancelled'
  if(status==='partially_filled')return 'partial'
  if(['open','active'].includes(status)){
    const start=row.inputAmountInitial??row.initialInputAmount,left=row.inputAmountRemaining??row.remainingInputAmount
    if(/^\d+$/.test(left)&&/^\d+$/.test(start)&&BigInt(left)>0n&&BigInt(left)<BigInt(start))return 'partial'
  }
  return states.includes(status)?status:'unknown'
}
export function reconcile(entry,rows,now){
  const {strategy,legs}=entry
  const {orders}=compile(strategy)
  for(const [i,leg] of legs.entries()){
    if(!leg.orderId)continue
    const row=rows.find(o=>o.id===leg.orderId)
    const {body,form}=orders[i]
    // Missing from one page is not evidence of cancellation or refund.
    leg.state=row&&row.userPubkey===strategy.walletId&&row.kind===form.mode&&
      row.inputMint===body.inputMint&&row.outputMint===body.outputMint?providerState(row):'unknown'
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
