// A grant is local to one already funded, fixed order. It is never a
// capability to log in, deposit, create, cancel, extend or change slippage.
import {SOL,check,ratePrice,t} from './trade-core.js'
import {compile,modes} from './strategy.js'
import {matchesStep,providerState} from './order-history.js'
import {dec,pos,percent,digest,time,exact,quoteDecimal} from './strategy-valuation.js'
import {compute,identity,quoteCurrent} from './strategy-monitor.js'
import {elapsed} from './strategy-returns.js'

const hash=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)
const status=['pending','acknowledged','confirmed','closed']
const blocked=()=>t('授權或委託狀態未核實，請重新核對。','Check the grant and current order status.')
const stale=()=>t('快照或授權無法涵蓋委託期限，請改用提醒。','The snapshot or permission cannot cover the order lifetime. Use an alert.')
const restricted=()=>t('超過授權價格或偏移上限。請重新核對，勿自動擴大限制。','Outside the approved price or change limits. Review the terms.')
export const pendingEdit=e=>e.update?.history.find(r=>['pending','acknowledged'].includes(r.status))
const percentWithin=(a,b,limit)=>percent(pos(a).minus(pos(b)).abs(),pos(b)).cmp(pos(limit))<=0
const original=s=>s.conditions.price
const orderKey=(entry,signal)=>digest([entry.strategy,entry.legs[0].orderId,signal.strategy])
const updateKey=(entry,r)=>digest([entry.strategy.id,r.snapshotId,r.period,'price',entry.legs[0].orderId])
export function updateCandidate(entry,signal){
  const s=entry.strategy,w=signal?.strategy,c=w?.conditions
  // compile traverses the entire tree, including an unmatched OR branch.
  return compile(s).mode===modes.N&&s.conditions.kind==='price'&&s.chainId===SOL&&
    s.providerId==='jupiter'&&entry.legs.length===1&&!!entry.legs[0].orderId&&
    !!signal?.monitor&&compile(w).mode===modes.M&&w.action.type==='notify'&&
    c.kind==='rolling'&&Object.hasOwn(elapsed,c.metric)&&c.mode==='dynamic'&&c.source==='market'&&
    w.assetId===s.assetId&&c.underlyingId===s.assetId&&c.direction===s.conditions.direction
}
export function checkUpdate(entry){
  const {strategy:s,update:u,legs}=entry
  exact(u,['grant','version','history'])
  check(s.conditions.kind==='price'&&compile(s).mode===modes.N&&legs.length===1&&legs[0].orderId&&
    Number.isSafeInteger(u.version)&&u.version>0&&Array.isArray(u.history)&&u.history.length<=32)
  const a=u.grant
  if(a){
    exact(a,['version','orderId','strategyId','signalId','walletId','assetId','chainId','inputMint','outputMint',
      'original','min','max','stepPct','totalPct','approvedAt','expiresAt','scope','periodBudget','maxFills','cooldown'])
    const {body}=compile(s).orders[0]
    check(a.version===u.version&&a.strategyId===s.id&&a.orderId===legs[0].orderId&&a.walletId===s.walletId&&
      a.assetId===s.assetId&&a.chainId===s.chainId&&a.inputMint===body.inputMint&&a.outputMint===body.outputMint&&
      a.original===original(s)&&hash(a.scope)&&typeof a.signalId==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(a.signalId)&&
      time(a.approvedAt)&&a.approvedAt>=legs[0].approvedAt&&time(a.expiresAt)&&a.expiresAt===s.expiresAt&&
      a.expiresAt>a.approvedAt&&a.expiresAt-a.approvedAt<=3600000&&a.maxFills===1&&a.periodBudget===s.budget.total&&
      Number.isSafeInteger(a.cooldown)&&a.cooldown>=60000&&a.cooldown<=3600000,blocked())
    check(pos(a.min).cmp(pos(a.original))<=0&&pos(a.max).cmp(pos(a.original))>=0&&
      pos(a.min).cmp(pos(a.max))<0&&pos(a.stepPct).cmp(pos(a.totalPct))<=0&&
      pos(a.totalPct).cmp(dec('100'))<=0,restricted())
  }
  let last=original(s)
  for(const [i,r] of u.history.entries()){
    exact(r,['key','snapshotId','period','from','target','at','status','version','source','asOf'])
    check(hash(r.snapshotId)&&time(r.period)&&r.key===updateKey(entry,r)&&r.from===last&&time(r.at)&&
      time(r.asOf)&&r.asOf<=r.at&&r.at<s.expiresAt&&Number.isSafeInteger(r.version)&&r.version<=u.version&&
      r.version>0&&status.includes(r.status)&&(i===u.history.length-1||r.status==='confirmed')&&
      ['CoinGecko','CryptoCompare','Jupiter'].includes(r.source))
    ratePrice(r.target)
    last=r.target
  }
  check(new Set(u.history.map(r=>r.key)).size===u.history.length)
}
export function authorizeUpdate(entry,signal,settings,now){
  check(settings.consent===true&&updateCandidate(entry,signal)&&entry.legs[0].state==='open'&&
    !entry.paused&&!signal.paused&&!pendingEdit(entry)&&signal.monitor.current?.snapshot.quality==='verified'&&
    signal.strategy.expiresAt>=entry.strategy.expiresAt&&signal.monitor.current.snapshot.expiresAt>=entry.strategy.expiresAt,blocked())
  const {strategy:s}=entry,{body}=compile(s).orders[0]
  const version=(entry.update?.version||0)+1
  const grant={version,orderId:entry.legs[0].orderId,strategyId:s.id,signalId:signal.strategy.id,
    walletId:s.walletId,assetId:s.assetId,chainId:s.chainId,inputMint:body.inputMint,outputMint:body.outputMint,
    original:original(s),min:settings.min,max:settings.max,stepPct:settings.stepPct,totalPct:settings.totalPct,
    approvedAt:now,expiresAt:s.expiresAt,scope:orderKey(entry,signal),periodBudget:s.budget.total,maxFills:1,cooldown:settings.cooldown}
  const update={grant,version,history:entry.update?.history||[]}
  checkUpdate({...entry,update})
  entry.update=update
}
export function revokeUpdate(entry){
  if(entry.update?.grant){
    entry.update.version++
    entry.update.grant=null
  }
}
function sameOrder(entry,row,expected){
  const {strategy:s}=entry,{body}=compile(s).orders[0]
  return row?.kind==='trigger'&&row.id===entry.legs[0].orderId&&row.userPubkey===s.walletId&&
    row.inputMint===body.inputMint&&row.outputMint===body.outputMint&&row.triggerMint===body.triggerMint&&
    row.orderState==='open'&&row.state==='open'&&row.rawState==='open'&&providerState(row)==='open'&&
    row.triggeredAt==null&&row.trailingBps==null&&row.tpPriceUsd==null&&row.slPriceUsd==null&&
    (row.inputUsed==null||row.inputUsed==='0')&&(row.fillPercent==null||row.fillPercent===0)&&
    (!row.events||Array.isArray(row.events)&&!row.events.some(e=>e.type==='fill'||e.type==='withdrawal'))&&
    row.initialInputAmount===body.inputAmount&&row.remainingInputAmount===body.inputAmount&&
    row.slippageBps===body.slippageBps&&row.expiresAt===s.expiresAt&&
    matchesStep(row,{...body,triggerPriceUsd:ratePrice(expected)})
}
export function reconcileUpdate(entry,row){
  const pending=pendingEdit(entry)
  if(!entry.update||!row)return
  if(['filled','cancelled','expired'].includes(entry.legs[0].state)){
    if(pending)pending.status='closed'
    revokeUpdate(entry)
  }else if(pending&&sameOrder(entry,row,pending.target)&&time(row.updatedAt)&&row.updatedAt>=pending.at){
    pending.status='confirmed'
  }
}

// A provider response must independently establish permission, quote identity,
// coverage and region/account eligibility. Current public feeds cannot do this.
export function updateGuard(entry,{signal,now,walletId,foreground,row,version,accessUntil,permission,balance,quote,latest}){
  const {strategy:s,legs,update:u}=entry,a=u?.grant
  check(a&&updateCandidate(entry,signal)&&a.scope===orderKey(entry,signal)&&a.version===version&&
    !entry.paused&&!signal.paused&&foreground===true&&s.walletId===walletId&&time(now)&&
    now>=a.approvedAt&&now>=signal.strategy.createdAt&&time(accessUntil)&&accessUntil>now+20000,blocked())
  checkUpdate(entry)
  const m=signal.monitor,c=signal.strategy.conditions,basis=m.current?.snapshot
  check(!m.reason&&!m.invalidated&&basis?.quality==='verified'&&time(m.successful)&&m.successful<=now&&
    now-m.successful<60000&&time(entry.syncedAt)&&entry.syncedAt<=now&&now-entry.syncedAt<20000&&
    legs[0].state==='open'&&a.expiresAt>now+60000&&a.expiresAt<=Math.min(signal.strategy.expiresAt,basis.expiresAt)&&
    basis.asOf<=now-elapsed[c.metric]&&now-elapsed[c.metric]-basis.asOf<=300000,stale())
  check(permission?.eligible===true&&permission.expiryGuaranteed===true&&permission.walletId===walletId&&
    permission.orderId===a.orderId&&permission.assetId===s.assetId&&permission.source===basis.source&&
    time(permission.until)&&permission.until>=a.expiresAt,blocked())
  const last=u.history.at(-1),from=last?.target||a.original
  check(!pendingEdit(entry)&&u.history.length<32&&(!last||last.status==='confirmed'&&now-last.at>=a.cooldown)&&
    sameOrder(entry,row,from)&&time(row.updatedAt)&&row.updatedAt<=now,blocked())
  const {target}=compute(c,basis,now),price=ratePrice(target)
  const market=latest===undefined?m.price:latest
  check(target===m.current.target&&quoteDecimal(price)===target&&market&&market.asOf>=m.price?.asOf&&
    quoteCurrent(c,market,now)&&now-market.asOf<20000&&market.source==='Jupiter'&&
    typeof balance==='bigint'&&balance>=BigInt(a.periodBudget)&&quote.input===a.inputMint&&quote.output===a.outputMint&&
    quote.amount===BigInt(a.periodBudget)&&quote.amount<=BigInt(s.budget.perOrder)&&
    Number.isSafeInteger(quote.bps)&&quote.bps>=0&&quote.bps<=s.action.bps&&
    typeof quote.min==='bigint'&&quote.min>0n&&(s.action.type==='buy'||quote.min>=10000000n)&&
    time(quote.asOf)&&now>=quote.asOf&&now-quote.asOf<20000&&time(quote.expiresAt)&&now<quote.expiresAt,blocked())
  const cmp=pos(target).cmp(pos(market.usd))
  check(c.direction==='below'?cmp<0:cmp>0,t('新價可能立即觸發，請在委託頁重新核對。','May trigger immediately. Review again in Orders.'))
  check(pos(target).cmp(pos(a.min))>=0&&pos(target).cmp(pos(a.max))<=0&&
    percentWithin(target,from,a.stepPct)&&percentWithin(target,a.original,a.totalPct),restricted())
  const record={snapshotId:identity(basis),period:basis.asOf,from,target,at:now,status:'pending',version,
    source:basis.source,asOf:basis.asOf}
  record.key=updateKey(entry,record)
  check(pos(from).cmp(pos(target))!==0&&!u.history.some(r=>r.key===record.key),t('相同快照或價格，不重送。','Same snapshot or price. No retry.'))
  return record
}
