// Read-only leaves in the existing rule tree. No wallet or HTTP dependencies.
import {check,integer} from './trade-core.js'
import {day,time,ages,dec,pos,digest,equityId,exact,formulas,estimate,checkSnapshot,
  validateValueRule,valuation} from './strategy-valuation.js'
import {validateReturnRule,returnCalculation,streaks} from './strategy-returns.js'
import {stockSession,lastStockClose} from './stock-session.js'

export const monitorKind=k=>['valuation','rolling'].includes(k)
const issues=['stale','future','period','currency','identity','adjustment','positive','eps','decimal','shares','bridge','equity',
  'dividend','fcf','book','sales','growth','ebitda','samples','window','discount','peer','assumptions','statistic','members',
  'inputs','provenance','history_gap','unsupported_history','precision','no_price','closed','no_permission','provider',
  'offline','rate_limit','no_snapshot','expired','restatement','correction','split','material','old_revision','invalid_data']
export const issue=e=>issues.includes(e?.message)?e.message:'invalid_data'
export function checkRule(c){
  exact(c,['kind','metric','underlyingId','source','mode','currency','adjustment','period','threshold','direction','window','maxAge','cooldown'])
  check(monitorKind(c.kind)&&['fixed','dynamic'].includes(c.mode)&&['above','below'].includes(c.direction)&&
    c.currency==='USD'&&c.adjustment==='perCurrentShare'&&Number.isSafeInteger(c.cooldown)&&
    c.cooldown>=0&&c.cooldown<=7*day&&Number.isSafeInteger(c.maxAge)&&c.maxAge>0,'inputs')
  if(c.kind==='valuation'){
    validateValueRule(c)
    check(c.window===0&&c.maxAge<=(estimate(c)?ages.estimate:ages.report)&&
      (c.source==='manual'&&c.mode==='fixed'||c.source==='nasdaq'&&c.metric==='yield'||
      c.source==='verified'),'provenance')
  }else{
    check(c.maxAge<=day*90,'window')
    validateReturnRule(c)
  }
}
export function monitorStrategy(f,now,id){
  const value=f.template==='valuation',stock=f.assetId.startsWith('stock:')
  const metric=value?f.metric:f.basis
  const underlyingId=stock?f.exchange+':'+f.assetId.slice(6):f.assetId
  const c={kind:f.template,metric,underlyingId,source:value?f.source:'market',mode:f.mode,currency:'USD',
    adjustment:'perCurrentShare',period:value?f.period:stock?'US':'UTC',direction:f.direction,
    threshold:streaks.includes(metric)&&metric!=='breakout'?'0':f.threshold,
    window:value?0:integer(f.window,1,60),maxAge:integer(f.age,1,150*24)*3600000,
    cooldown:integer(f.cooldown,0,10080)*60000}
  checkRule(c)
  return {schemaVersion:2,id,walletId:null,chainId:'local',providerId:'local',assetId:underlyingId,
    conditions:c,action:{type:'notify'},budget:null,createdAt:now,expiresAt:now+integer(f.days,1,365)*day}
}
export function manualSnapshot(c,fields,asOf,now){
  check(c.source==='manual'&&time(asOf)&&asOf<=now,'future')
  const values=Object.fromEntries(formulas[c.metric].fields.map(k=>[k,fields[k]]))
  return {underlyingId:c.underlyingId,period:c.period,source:'manual',url:'',currency:c.currency,
    unit:formulas[c.metric].unit,asOf,publishedAt:null,availableAt:now,fetchedAt:now,
    version:digest([values,asOf]),adjustment:c.adjustment,expiresAt:asOf+c.maxAge,quality:'manual',values}
}
export function compute(c,s,now){
  checkRule(c)
  check(s,'no_snapshot')
  check(c.source==='manual'?s.quality==='manual'&&s.source==='manual':
    c.source==='nasdaq'?s.quality==='reported'&&s.source==='Nasdaq':
    c.source==='verified'?s.quality==='verified':s.quality!=='manual','provenance')
  return c.kind==='valuation'?valuation(c,s,now):returnCalculation(c,s,now)
}
export function checkQuote(p){
  exact(p,['assetId','usd','asOf','source','closed'])
  check(typeof p.assetId==='string'&&time(p.asOf)&&typeof p.closed==='boolean'&&
    ['Yahoo Finance','CoinGecko','CryptoCompare','Jupiter'].includes(p.source),'no_price')
  pos(p.usd)
}
export function quoteCurrent(c,p,now){
  if(!p||p.assetId!==c.underlyingId||p.asOf>now)return false
  if(equityId(c.underlyingId)){
    if(p.source!=='Yahoo Finance')return false
    if(p.closed)return !stockSession(now)&&lastStockClose(now)-p.asOf>=0&&lastStockClose(now)-p.asOf<=ages.quote
    if(!stockSession(now)||p.asOf<stockSession(now))return false
  }
  return !p.closed&&now-p.asOf<=ages.quote
}
export function monitorResult(c,{assetId,now,price,basis,invalidated}){
  try{
    check(assetId===c.underlyingId,'identity')
    check(!invalidated,invalidated)
    const evidence=compute(c,basis,now)
    if(evidence.event)return {result:evidence.event,reason:c.metric,evidence}
    if(price&&price.assetId!==c.underlyingId)return {result:'unknown',reason:'identity',evidence}
    if(!quoteCurrent(c,price,now))return {result:'unknown',reason:'no_price',evidence}
    checkQuote(price)
    const cmp=dec(price.usd).cmp(pos(evidence.target))
    const hit=c.direction==='below'?cmp<=0:cmp>=0
    return {result:hit?'matched':'not_matched',reason:c.direction,evidence}
  }catch(e){return {result:'unknown',reason:issue(e)}}
}
export const emptyMonitor=()=>({current:null,previous:null,price:null,checked:null,successful:null,
  reason:'no_snapshot',invalidated:null,lastAlert:null,armed:true,change:null})
export const identity=s=>digest([s.underlyingId,s.source,s.period,s.currency,s.adjustment,s.asOf,s.version,s.values])
export function checkMonitor(s,m){
  checkRule(s.conditions)
  check(s.action.type==='notify'&&s.conditions.underlyingId===s.assetId)
  const fields=Object.keys(emptyMonitor())
  if(Object.hasOwn(m,'retryAt')){
    fields.push('retryAt')
    check(m.reason==='rate_limit'&&time(m.retryAt))
  }
  exact(m,fields)
  const c=s.conditions
  for(const row of [m.current,m.previous]){
    if(row===null)continue
    exact(row,['snapshot','at','target','formula'])
    check(time(row.at)&&row.at>=s.createdAt&&row.at<s.expiresAt)
    checkSnapshot(row.snapshot)
    const result=compute(c,row.snapshot,row.at)
    check(row.target===result.target&&row.formula===result.formula)
  }
  if(m.price){
    checkQuote(m.price)
    check(m.price.assetId===c.underlyingId)
  }
  check([m.checked,m.successful,m.lastAlert].every(x=>x===null||time(x))&&typeof m.armed==='boolean'&&
    (m.reason===null||issues.includes(m.reason))&&[null,'split','restatement','correction','material'].includes(m.invalidated)&&
    [null,'new','revision','period','rolling','reset'].includes(m.change))
}

// Retain the last calculable value on errors. Re-fetching the identical source
// record is not a revision and never extends its expiry.
export function refreshMonitor(s,old,{basis,price,failure,invalidation,retryAt},now){
  const c=s.conditions,m={...old,checked:now},prior=old.current?.snapshot
  delete m.retryAt
  try{
    check(s.createdAt<=now&&now<s.expiresAt,'expired')
    if(invalidation){
      check(['split','correction','restatement','material'].includes(invalidation))
      m.invalidated=invalidation
    }
    if(m.invalidated)throw Error(m.invalidated)
    if(failure){
      if(quoteCurrent(c,price,now)){checkQuote(price);m.price=price}
      throw Error(failure)
    }
    const fixed=c.mode==='fixed'&&prior
    const next=fixed||basis
    if(next&&prior&&next.asOf<prior.asOf&&c.kind==='valuation')throw Error('old_revision')
    if(!fixed&&prior&&next&&(next.adjustment!==prior.adjustment||next.underlyingId!==prior.underlyingId||
      next.currency!==prior.currency||next.period!==prior.period)){
      m.invalidated=next.adjustment!==prior.adjustment?'split':'correction'
      throw Error(m.invalidated)
    }
    if(next&&prior&&!fixed&&c.kind==='valuation'&&next.asOf===prior.asOf&&identity(next)!==identity(prior)){
      m.invalidated='restatement'
      throw Error(m.invalidated)
    }
    const chosen=prior&&next&&identity(next)===identity(prior)?prior:next
    const {target,formula}=compute(c,chosen,now)
    if(chosen!==prior){
      m.previous=m.current
      m.current={snapshot:chosen,at:now,target,formula}
      m.change=!prior?'new':c.kind==='rolling'?['week','month','today'].includes(c.metric)?'reset':'rolling':
        chosen.period!==prior.period?'period':'revision'
    }
    m.price=null
    if(quoteCurrent(c,price,now)){checkQuote(price);m.price=price}
    const result=monitorResult(c,{assetId:s.assetId,now,basis:chosen,price})
    m.reason=result.result==='unknown'?result.reason:null
    if(!m.reason)m.successful=now
    if(result.result==='not_matched')m.armed=true
    if(result.result==='matched'&&m.armed&&(!m.lastAlert||now-m.lastAlert>=c.cooldown)&&chosen.quality!=='manual'){
      m.lastAlert=now
      m.armed=false
    }
  }catch(e){
    m.reason=issue(e)
    if(m.reason==='rate_limit'&&time(retryAt)&&retryAt>now)m.retryAt=retryAt
  }
  return m
}
