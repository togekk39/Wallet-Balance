// Pure point-in-time contracts for structured data. No production provider is
// enabled. Supplying a score cannot establish earnings, value or token safety.
import {validScore} from './sentiment.js'

const validTime=n=>Number.isSafeInteger(n)&&n>0
const positive=n=>Number.isFinite(n)&&n>0
const evidence=s=>typeof s==='string'&&/^[A-Za-z0-9:_-]{1,96}$/.test(s)
function verified(s,id,now){
  return s?.verified===true&&s.underlyingId===id&&evidence(id)&&id.includes(':')&&evidence(s.sourceId)&&
    validTime(now)&&validTime(s.asOf)&&s.asOf<=now&&validTime(s.expiresAt)&&s.expiresAt>now
}
export function evaluateThesis(thesis,metrics,now){
  const report={underlyingId:thesis?.underlyingId,version:thesis?.version,status:'unknown',quality:'unknown',
    asOf:now,expiresAt:now,evidenceFor:[],breaches:[],missing:[]}
  if(!Number.isSafeInteger(thesis?.version)||thesis.version<1||!Array.isArray(thesis.rules)||!thesis.rules.length)return report
  let expiresAt=Infinity
  for(const r of thesis.rules){
    const m=metrics?.[r.metric]
    if(!evidence(r.metric)||!['min','max'].includes(r.op)||!Number.isFinite(r.limit)||
      !verified(m,thesis.underlyingId,now)||!Number.isFinite(m.value)||m.period!==r.period||!evidence(r.period)||
      !evidence(r.unit)||m.unit!==r.unit||typeof r.invalidates!=='boolean'){
      report.missing.push(r.metric)
      continue
    }
    expiresAt=Math.min(expiresAt,m.expiresAt)
    report.evidenceFor.push(m.sourceId)
    if(r.op==='min'?m.value<r.limit:m.value>r.limit)report.breaches.push(r)
  }
  if(report.missing.length)return report
  return {...report,quality:'verified',expiresAt,status:report.breaches.some(r=>r.invalidates)?
    'invalidated_by_rule':report.breaches.length?'needs_review':'intact'}
}

export function detectMispricing(data,policy){
  const {underlyingId:id,now,sentiment,price,valuation,fundamentals,risk,expectations,market,thesis}=data
  const report={underlyingId:id,quality:'unknown',asOf:now,expiresAt:now,labels:[],evidenceFor:[],evidenceAgainst:[],
    missingRequiredInputs:[],assumptions:[],invalidationReasons:[],discountToReferencePct:null,upsideToReferencePct:null}
  const missing=report.missingRequiredInputs,labels=report.labels
  const add=label=>{if(!labels.includes(label))labels.push(label)}
  const current=s=>verified(s,id,now)
  if(!policy||![policy.low,policy.high,policy.discount,policy.premium,policy.reversal].every(n=>Number.isFinite(n)&&n>=0&&n<=100)||
    policy.low>=policy.high||!positive(policy.reversal)||!positive(policy.discount)||!positive(policy.premium)){
    missing.push('policy')
    return report
  }
  const inputs={price,valuation,fundamentals,risk}
  if(!validScore(sentiment,now)||sentiment.underlyingId!==id||now-sentiment.end>=86400000||
    !['news','official','social'].includes(sentiment.channel))missing.push('sentiment')
  for(const [name,s] of Object.entries(inputs))if(!current(s))missing.push(name)
  if(current(risk)&&(!['clear','major','conflict'].includes(risk.status)||!validTime(risk.lastMaterialAt)||
    risk.lastMaterialAt>risk.asOf))missing.push('risk_status')
  if(risk?.status==='conflict'||sentiment?.conflicts?.length){
    add('THESIS_REVIEW_REQUIRED')
    missing.push('unresolved_conflict')
  }
  const trend=fundamentals?.trend
  if(current(fundamentals)&&!['stable','improving','deteriorating','mixed'].includes(trend))missing.push('trend')
  if((current(risk)&&risk.status==='major')||(current(fundamentals)&&trend==='deteriorating')){
    add('FUNDAMENTAL_DETERIORATION_RISK')
    report.evidenceAgainst.push(...[risk,fundamentals].filter(current).map(x=>x.sourceId))
  }
  const review=thesis?.underlyingId===id&&thesis.quality==='verified'&&thesis.expiresAt>now&&thesis.asOf<=now&&
    ['needs_review','invalidated_by_rule'].includes(thesis.status)
  if(review)add('THESIS_REVIEW_REQUIRED')
  if(current(valuation)&&current(price)){
    // Accept only reproducible structured assumptions, never a free-form model target.
    if(!positive(valuation.value)||!positive(price.value)||valuation.currency!==price.currency||
      !/^[A-Z]{3}$/.test(price.currency||'')||valuation.adjusted!==true||price.adjusted!==true||
      !['user_reference','pe'].includes(valuation.method)||valuation.origin!=='structured'||
      valuation.method==='pe'&&(!positive(valuation.eps)||!positive(valuation.multiple)||
        Math.abs(valuation.eps*valuation.multiple-valuation.value)>1e-8))missing.push('invalid_value')
    if(current(risk)&&(!(sentiment?.end>=risk.lastMaterialAt)||
      [price,valuation,fundamentals,sentiment].some(s=>!(s?.asOf>=risk.lastMaterialAt))))missing.push('new_material_event')
  }
  if(missing.length){
    report.invalidationReasons=[...missing]
    return report
  }
  const discount=(valuation.value-price.value)/valuation.value*100
  report.discountToReferencePct=discount
  report.upsideToReferencePct=(valuation.value-price.value)/price.value*100
  if(![discount,report.upsideToReferencePct].every(Number.isFinite)){
    missing.push('invalid_value')
    return report
  }
  const optimistic=sentiment.value>=policy.high,weak=trend==='deteriorating'||risk.status==='major'
  const unsupported=current(expectations)&&expectations.asOf>=risk.lastMaterialAt&&expectations.support===false
  const expiry=[sentiment,...Object.values(inputs)].map(s=>s.expiresAt)
  report.evidenceFor=[...sentiment.sources,...Object.values(inputs).map(s=>s.sourceId)]
  if(review){
    expiry.push(thesis.expiresAt)
    report.evidenceAgainst.push(...thesis.evidenceFor)
  }
  report.assumptions=[valuation.method,valuation.currency,valuation.value,price.value,sentiment.methodVersion]
  report.invalidationReasons=['expired','revision','new_material_event','unresolved_conflict']
  if(unsupported){
    expiry.push(expectations.expiresAt)
    report.evidenceAgainst.push(expectations.sourceId)
  }
  if(optimistic&&(weak||unsupported&&discount<=-policy.premium))add('SPECULATIVE_DIVERGENCE')
  if(!weak&&!review&&risk.status==='clear'&&sentiment.value<=policy.low&&discount>=policy.discount&&
    ['stable','improving'].includes(trend)&&!unsupported)add('POTENTIAL_UNDERVALUATION')
  if(optimistic&&discount<=-policy.premium&&(weak||unsupported))add('POTENTIAL_OVERVALUATION')
  if(!weak&&trend==='improving'&&sentiment.comparison==='comparable'&&sentiment.change>0)add('FUNDAMENTAL_GROWTH_ALIGNMENT')
  if(sentiment.comparison==='comparable'&&Number.isFinite(sentiment.change)&&Math.abs(sentiment.change)>=policy.reversal)
    add('SENTIMENT_REVERSAL')
  if(current(market)&&market.stress===true&&market.commonDecline===true&&market.samePeriod===true){
    add('BROAD_MARKET_STRESS')
    report.evidenceFor.push(market.sourceId)
    expiry.push(market.expiresAt)
  }
  if(!labels.length)add('NO_SUPPORTED_SIGNAL')
  return {...report,quality:'verified',expiresAt:Math.min(...expiry)}
}

// These checks are outside the logical tree. They explain why evidence cannot
// support a transaction, and never authorize a trade, edit or wallet request.
export function hardGaps({underlyingId,now,risk,valuation,price,fundamentals,token,budget,orders,mispricing}){
  const gaps=[]
  for(const [key,value] of Object.entries({risk,valuation,price,fundamentals,token,budget,orders})){
    if(!verified(value,underlyingId,now))gaps.push(key)
  }
  if(risk?.status!=='clear'||!validTime(risk?.lastMaterialAt)||risk.lastMaterialAt>risk.asOf||
    !['stable','improving'].includes(fundamentals?.trend))gaps.push('material_risk')
  if(mispricing?.quality!=='verified'||mispricing.underlyingId!==underlyingId||
    !validTime(mispricing.asOf)||mispricing.asOf>now||!validTime(mispricing.expiresAt)||mispricing.expiresAt<=now||
    [valuation,price,fundamentals,mispricing].some(s=>!(s?.asOf>=risk?.lastMaterialAt))||
    !mispricing.evidenceFor?.length||mispricing.missingRequiredInputs?.length!==0||
    mispricing.labels?.includes('THESIS_REVIEW_REQUIRED'))gaps.push('evidence')
  if(token?.mapped!==true||token.liquid!==true||token.tradable!==true||!positive(token.ratio)||
    !Number.isFinite(token.premiumPct)||!positive(token.maxPremiumPct)||Math.abs(token.premiumPct)>token.maxPremiumPct)gaps.push('token_risk')
  if(budget?.withinLimit!==true||orders?.reconciled!==true)gaps.push('execution')
  return gaps
}

// Reserved structured inputs for composite alerts. These do not fetch or
// infer any data. A provider must supply matching, current evidence.
const structured=['analyst.revision','fundamental.trend','valuation.discount','market.relative_return','market.stress','token.premium']
export const structuredPredicate=kind=>structured.includes(kind)
export function validateStructured(c){
  const categorical={
    'fundamental.trend':['improving','stable','deteriorating','mixed'],
    'market.stress':['normal','stressed'],
    'analyst.revision':['upgrade','downgrade','target_up','target_down','eps_up','eps_down']
  }
  if(Object.hasOwn(categorical,c.kind))
    return Object.keys(c).length===2&&categorical[c.kind].includes(c.value)
  const relative=c.kind==='market.relative_return'
  return structuredPredicate(c.kind)&&Object.keys(c).length===(relative?4:3)&&
    ['above','below'].includes(c.direction)&&Number.isFinite(c.threshold)&&(!relative||evidence(c.benchmark))
}
export function structuredResult(c,snapshot){
  const {underlyingId,now,token,market,fundamentals,mispricing,analyst}=snapshot
  const unknown={result:'unknown',reason:'missing_structured_evidence'}
  const ok=s=>verified(s,underlyingId,now)
  let value,source
  switch(c.kind){
    case 'fundamental.trend':
      if(!ok(fundamentals)||!['improving','stable','deteriorating','mixed'].includes(fundamentals.trend))return unknown
      value=fundamentals.trend
      source=fundamentals.sourceId
      break
    case 'market.stress':
      if(!ok(market)||typeof market.stress!=='boolean')return unknown
      value=market.stress?'stressed':'normal'
      source=market.sourceId
      break
    case 'market.relative_return':
      if(!ok(market)||market.samePeriod!==true||market.benchmark!==c.benchmark||
        market.comparable!==true||!Number.isFinite(market.relativeReturnPct))return unknown
      value=market.relativeReturnPct
      source=market.sourceId
      break
    case 'valuation.discount':
      if(!mispricing||mispricing.underlyingId!==underlyingId||mispricing.quality!=='verified'||
         !validTime(mispricing.asOf)||mispricing.asOf>now||!validTime(mispricing.expiresAt)||mispricing.expiresAt<=now||
         !Number.isFinite(mispricing.discountToReferencePct)||!mispricing.evidenceFor?.length)return unknown
      value=mispricing.discountToReferencePct
      source=mispricing.evidenceFor
      break
    case 'token.premium':
      if(!ok(token)||token.mapped!==true||!positive(token.ratio)||!Number.isFinite(token.premiumPct))return unknown
      value=token.premiumPct
      source=token.sourceId
      break
    case 'analyst.revision':
      if(!ok(analyst)||analyst.comparable!==true||!analyst.beforeEvidence||!analyst.afterEvidence||
        !validateStructured({kind:c.kind,value:analyst.revision}))return unknown
      value=analyst.revision
      source=analyst.sourceId
      break
    default:return unknown
  }
  const hit=Object.hasOwn(c,'value')?value===c.value:c.direction==='above'?value>=c.threshold:value<=c.threshold
  return {result:hit?'matched':'not_matched',reason:c.kind,evidence:{value,source}}
}
