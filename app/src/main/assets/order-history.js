// Trigger V2 has separate display and execution states. Keep the latter for
// reconciliation even when two orders have the same high-level state.
import {t} from './trade-core.js'

const states=['pending','open','active','executing','partial','filled','cancelled','expired',
  'pending_withdraw','withdrawing','failed','unknown']
export const legStates=[...states,'submitting','unverified','mismatch']
export const signature=s=>typeof s==='string'&&/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(s)
const amount=s=>typeof s==='string'&&/^\d{1,20}$/.test(s)&&BigInt(s)<(1n<<64n)
const initial=r=>r.initialInputAmount??r.inputAmountInitial
const remaining=r=>r.remainingInputAmount??r.inputAmountRemaining

export function providerState(row){
  const reported=row.orderState??row.state
  if(typeof reported!=='string')return 'unknown'
  const status=reported.toLowerCase()
  if(status==='ready_to_cancel')return 'pending_withdraw'
  if(status==='completed')return 'filled'
  if(status==='canceled')return 'cancelled'
  if(status==='depositing')return 'pending'
  if(status==='deposit_failed')return 'failed'
  if(status==='partially_filled'||status==='executing'&&row.rawState==='partial_fill_success')return 'partial'
  if(status==='open'||status==='active'&&row.kind!=='dca'){
    const start=initial(row),left=remaining(row)
    if(amount(left)&&amount(start)&&BigInt(left)>0n&&BigInt(left)<BigInt(start))return 'partial'
  }
  return states.includes(status)?status:'unknown'
}

// A subsequent deposit is only allowed if the preceding fixed ladder orders
// are accounted for at the approved input and trigger, including filled legs.
export function matchesStep(row,body){
  const start=initial(row),left=remaining(row)
  if(!amount(start)||!amount(left)||start!==body.inputAmount||BigInt(left)>BigInt(start))return false
  const status=providerState(row)
  if(status==='filled'&&BigInt(left)!==0n||status==='open'&&BigInt(left)===0n||
    status==='partial'&&!(BigInt(left)>0n&&BigInt(left)<BigInt(start)))return false
  if(row.inputAmountInitial!=null&&row.inputAmountInitial!==start||
    row.inputAmountRemaining!=null&&row.inputAmountRemaining!==left)return false
  return row.orderType===body.orderType&&row.triggerPriceUsd===body.triggerPriceUsd&&
    row.triggerCondition===body.triggerCondition&&row.trailingBps==null&&
    ['triggerMint','slippageBps','expiresAt'].every(k=>row[k]==null||row[k]===body[k])
}

const kinds=['deposit','fill','withdrawal','cancelled','expired']
const phases=['success','failed','pending','rescheduled']
const time=n=>Number.isSafeInteger(n)&&n>0&&n<8640000000000000
const count=n=>Number.isSafeInteger(n)&&n>=0
const date=n=>typeof n==='string'?Date.parse(n):n
export function orderEvents(row){
  if(!Array.isArray(row.events))return []
  const events=[]
  for(const e of row.events){
    const at=date(e?.timestamp)
    if(!time(at)||!kinds.includes(e.type)||!phases.includes(e.state))continue
    events.push({type:e.type,state:e.state,at,round:count(e.roundNumber)?e.roundNumber:null,
      tx:signature(e.txSignature)?e.txSignature:null})
  }
  return events
}

// Bounded, typed evidence for an encrypted strategy card. The Orders view
// renders the provider's full event list without persisting the response.
export function orderDetail(row){
  const next=date(row.nextFillAt)
  return {initial:amount(initial(row))?initial(row):null,remaining:amount(remaining(row))?remaining(row):null,
    price:Number.isFinite(row.triggerPriceUsd)&&row.triggerPriceUsd>0?row.triggerPriceUsd:null,
    rounds:count(row.roundsFilled)?row.roundsFilled:null,next:time(next)?next:null,
    expiring:row.rawState==='ready_expire',events:orderEvents(row).slice(-3)}
}
export function validDetail(d){
  const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&
    Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k))
  return exact(d,['initial','remaining','price','rounds','next','expiring','events'])&&
    [d.initial,d.remaining].every(v=>v===null||amount(v))&&
    (d.price===null||Number.isFinite(d.price)&&d.price>0)&&(d.rounds===null||count(d.rounds))&&
    (d.next===null||time(d.next))&&typeof d.expiring==='boolean'&&
    Array.isArray(d.events)&&d.events.length<=3&&d.events.every(e=>
      exact(e,['type','state','at','round','tx'])&&kinds.includes(e.type)&&phases.includes(e.state)&&time(e.at)&&
      (e.round===null||count(e.round))&&(e.tx===null||signature(e.tx)))
}

export function eventLines(events){
  const types={deposit:t('預存','Deposit'),fill:t('成交','Fill'),withdrawal:t('提款','Withdrawal'),
    cancelled:t('取消','Cancel'),expired:t('到期','Expiry')}
  const labels={success:t('成功','Succeeded'),failed:t('失敗','Failed'),pending:t('處理中','Pending'),
    rescheduled:t('跳期，順延至下一期','Skipped, rescheduled')}
  return events.flatMap(e=>[
    [e.round?t('第 '+e.round+' 期','Round '+e.round):types[e.type],labels[e.state]+' · '+new Date(e.at).toLocaleString()],
    ...(e.tx?[[t('交易識別碼','Transaction ID'),e.tx]]:[])])
}
