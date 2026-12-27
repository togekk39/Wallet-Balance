// Structured observations only. This module has no access to the bridge,
// wallet, network, raw news feed or trading providers. All times are UTC ms.
const day=86400000
export const channels=['news','official','analyst_commentary','social','industry']
const topics=['earnings','guidance','consensus','rating','demand','competition','costs','supply_chain','regulation',
  'policy','management','accounting','dilution','financing','capex','industry','market_panic','liquidity','price','unknown']
const polarity={negative:-1,neutral:0,positive:1}
const tier={official:3,licensed:2,community:1}
const materiality={high:3,medium:2,low:1}
export const method='relevance-decay-v2'
const id=s=>typeof s==='string'&&/^[a-zA-Z0-9:_-]{1,96}$/.test(s)
const time=n=>Number.isSafeInteger(n)&&n>0&&n<8640000000000000
const unit=n=>Number.isFinite(n)&&n>=0&&n<=1
const text=(s,max)=>typeof s==='string'&&s.trim().length>0&&s.length<=max&&!/[<>\p{Cc}\p{Cf}]/u.test(s)
const ensure=ok=>{if(!ok)throw Error('invalid_observation')}
function fields(obj,names){
  ensure(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===names.length&&
    names.every(key=>Object.hasOwn(obj,key)))
}
function list(xs,n,test){return Array.isArray(xs)&&xs.length<=n&&xs.every(test)}
function source(ref){
  fields(ref,['sourceId','provider','url','originalPublicationId','tier','permitted'])
  ensure(id(ref.sourceId)&&id(ref.provider)&&id(ref.originalPublicationId)&&Object.hasOwn(tier,ref.tier)&&
    ref.permitted===true&&text(ref.url,512))
  const url=new URL(ref.url)
  ensure(url.protocol==='https:'&&url.hostname.includes('.')&&!url.username&&!url.password&&!url.search&&!url.hash)
  return true
}
function evidence(span){
  fields(span,['sourceId','offset','quote'])
  return id(span.sourceId)&&Number.isSafeInteger(span.offset)&&span.offset>=0&&text(span.quote,200)
}
function numeric(claim,spans){
  fields(claim,['metric','value','previous','currency','unit','period','span'])
  const span=spans[claim.span]
  return ['actual','consensus','guidance','revision'].includes(claim.metric)&&id(claim.unit)&&
    (claim.currency===null||typeof claim.currency==='string'&&/^[A-Z]{3}$/.test(claim.currency))&&
    text(claim.period,32)&&Number.isInteger(claim.span)&&span&&
    [claim.value,claim.previous].every(v=>v===null||typeof v==='string'&&/^-?\d{1,18}(\.\d{1,8})?$/.test(v)&&
      span.quote.match(/-?\d+(?:\.\d+)?/g)?.includes(v))
}

export function validateEvent(e){
  fields(e,['schemaVersion','eventId','underlyingId','channel','topic','claimKind','polarity','impactHorizon','materiality',
    'effect','evidenceSpans','sourceRefs','publishedAt','availableAt','fetchedAt','asOf','effectiveAt','numericClaims',
    'verificationStatus','warnings','contentHash','revision','replaces','withdrawn','relevance','language','modelVersion'])
  ensure(e.schemaVersion===1&&id(e.eventId)&&id(e.underlyingId)&&e.underlyingId.includes(':')&&
    channels.includes(e.channel)&&topics.includes(e.topic)&&['reported_fact','management_guidance','analyst_opinion',
      'market_opinion','rumor','unknown'].includes(e.claimKind)&&
    ['negative','positive','neutral','mixed','unknown'].includes(e.polarity)&&
    ['short','medium','long','unknown'].includes(e.impactHorizon)&&['high','medium','low','unknown'].includes(e.materiality)&&
    ['fundamentals','valuation_expectations','market_risk','liquidity','mixed','unknown'].includes(e.effect)&&
    ['verified','unverified','conflicted','unknown'].includes(e.verificationStatus)&&
    ['direct','indirect','unknown'].includes(e.relevance)&&list(e.warnings,8,id)&&
    typeof e.contentHash==='string'&&/^[a-f0-9]{64}$/.test(e.contentHash)&&
    Number.isSafeInteger(e.revision)&&e.revision>0&&(e.replaces===null||id(e.replaces))&&typeof e.withdrawn==='boolean'&&
    id(e.modelVersion)&&id(e.language))
  ensure([e.publishedAt,e.availableAt,e.asOf,e.fetchedAt].every(time)&&(e.effectiveAt===null||time(e.effectiveAt))&&
    e.publishedAt<=e.availableAt&&e.availableAt<=e.asOf&&e.asOf<=e.fetchedAt)
  ensure(list(e.sourceRefs,4,source)&&e.sourceRefs.length>0&&list(e.evidenceSpans,6,evidence)&&
    e.evidenceSpans.every(span=>e.sourceRefs.some(ref=>ref.sourceId===span.sourceId))&&
    list(e.numericClaims,8,c=>numeric(c,e.evidenceSpans)))
  return true
}

// Weight the best source that actually supports a cited span. Array order
// is not evidence of priority. Break equal-tier ties by stable source ID.
function primary(e){
  const cited=e.sourceRefs.filter(ref=>e.evidenceSpans.some(span=>span.sourceId===ref.sourceId))
  return (cited.length?cited:e.sourceRefs.slice()).sort((a,b)=>
    tier[b.tier]-tier[a.tier]||a.sourceId.localeCompare(b.sourceId,'en'))[0]
}

// Fail the whole batch before advancing its cursor. Keep retractions, so
// re-fetching an older copy cannot revive it. Limit retained short evidence.
export function mergeEvents(previous,batch){
  fields(batch,['cursor','events','fetchedAt'])
  ensure(id(batch.cursor)&&time(batch.fetchedAt)&&list(batch.events,256,validateEvent))
  ensure(!previous||previous.fetchedAt<=batch.fetchedAt)
  const saved=new Map()
  for(const e of [...previous?.events||[],...batch.events]){
    ensure(e.fetchedAt<=batch.fetchedAt)
    if(e.publishedAt<batch.fetchedAt-90*day)continue
    const key=JSON.stringify([e.underlyingId,e.channel,e.eventId,e.revision,e.contentHash,primary(e).sourceId,e.modelVersion])
    const old=saved.get(key)
    if(old){
      ensure(e.polarity===old.polarity&&e.withdrawn===old.withdrawn&&e.verificationStatus===old.verificationStatus&&
        e.publishedAt===old.publishedAt)
      continue
    }
    saved.set(key,e)
  }
  ensure(saved.size<=256)
  return {cursor:batch.cursor,fetchedAt:batch.fetchedAt,events:[...saved.values()]}
}

function eligible(e){
  return e.verificationStatus==='verified'&&e.evidenceSpans.length>0&&!e.warnings.length&&
    !['rumor','unknown'].includes(e.claimKind)&&!['price','unknown'].includes(e.topic)&&
    e.effect!=='unknown'&&Object.hasOwn(polarity,e.polarity)&&e.relevance!=='unknown'&&
    Object.hasOwn(materiality,e.materiality)&&
    (e.channel==='social'||primary(e).tier!=='community')
}

// Union transitive aliases, not just adjacent copies. A reprint can share a
// publication id with one copy and a content hash with a different copy.
function groups(events){
  const owners=new Map(),sets=new Set()
  for(const e of events){
    const keys=['id:'+e.eventId,'hash:'+e.contentHash,...e.sourceRefs.map(s=>'original:'+s.originalPublicationId)]
    if(e.replaces)keys.push('id:'+e.replaces)
    const group={keys:new Set(keys),rows:[e]}
    for(const key of keys){
      const old=owners.get(key)
      if(!old||!sets.delete(old))continue
      old.keys.forEach(k=>group.keys.add(k))
      group.rows.push(...old.rows)
    }
    for(const k of group.keys)owners.set(k,group)
    sets.add(group)
  }
  return [...sets].map(g=>g.rows)
}
function compareId(a,b){return a.eventId<b.eventId?-1:a.eventId>b.eventId?1:0}
function compareSource(a,b){
  return weight(b)-weight(a)||compareId(a,b)||a.contentHash.localeCompare(b.contentHash,'en')||
    primary(a).sourceId.localeCompare(primary(b).sourceId,'en')
}
const weight=e=>tier[primary(e).tier]*materiality[e.materiality]*(e.relevance==='direct'?1:0.5)
const freeze=obj=>{
  if(obj&&typeof obj==='object'){Object.values(obj).forEach(freeze);Object.freeze(obj)}
  return obj
}
export function aggregate(events,settings){
  const {underlyingId,channel,days,end,asOf,refreshedAt,coveredFrom,coveredTo,coverage,
    minEvents=2,modelVersion,sourceVersion,knownThrough=end}=settings
  const start=end-days*day
  const out={schemaVersion:1,underlyingId,channel,days,start,end,asOf,methodVersion:method,modelVersion,sourceVersion,
    minEvents,coverage:unit(coverage)?coverage:null,freshness:time(refreshedAt)?asOf-refreshedAt:null,
    expiresAt:refreshedAt+day,quality:'unknown',value:null,previousValue:null,change:null,independentEventCount:0,
    missingChannels:[],conflicts:[],excluded:[],componentContributions:[],sources:[]}
  const missing=reason=>freeze({...out,reason,missingChannels:[channel]})
  if(!id(underlyingId)||!underlyingId.includes(':')||!channels.includes(channel)||![7,30].includes(days)||
     ![end,start,asOf,knownThrough].every(time)||knownThrough<end||knownThrough>asOf||!id(modelVersion)||!id(sourceVersion)||
     !Number.isInteger(minEvents)||minEvents<2||minEvents>100)return missing('invalid_window')
  if(!time(refreshedAt)||refreshedAt>asOf||out.freshness>=day||refreshedAt<knownThrough)return missing('stale')
  if(!time(coveredFrom)||!time(coveredTo)||coveredFrom>start||coveredTo<end||coveredTo>refreshedAt||
    !unit(coverage)||coverage<0.8)return missing('incomplete')
  try{
    ensure(list(events,256,validateEvent))
    const rows=events.filter(e=>e.underlyingId===underlyingId&&e.channel===channel&&e.modelVersion===modelVersion&&
      e.availableAt<=knownThrough&&e.fetchedAt<=asOf&&e.publishedAt<knownThrough)
    for(const known of groups(rows)){
      // Historical values never gain evidence published after their cutoff.
      // A later retraction/revision can invalidate an old observation when
      // that window is reused as the baseline of a present-day comparison.
      const group=known.filter(e=>e.availableAt<=end&&e.publishedAt<end)
      if(!group.length)continue
      // The original publication dates the story. A correction changes its
      // content, never the start of the impact window.
      const publishedAt=Math.min(...group.map(e=>e.publishedAt))
      if(publishedAt<start)continue
      const revision=Math.max(...group.map(e=>e.revision))
      const latest=group.filter(e=>e.revision===revision)
      const valid=latest.filter(eligible).sort(compareSource)
      const eventId=group.map(e=>e.eventId).sort()[0]
      if(known.some(e=>!group.includes(e)&&(e.withdrawn||e.revision>revision))){
        out.excluded.push({eventId,reason:'superseded'})
        continue
      }
      if(latest.some(e=>e.withdrawn)){
        out.excluded.push({eventId,reason:'withdrawn'})
        continue
      }
      if(latest.some(e=>e.verificationStatus==='conflicted')||new Set(valid.map(e=>e.polarity)).size>1){
        out.conflicts.push(eventId)
        continue
      }
      const e=valid[0]
      if(!e){
        out.excluded.push({eventId,reason:'unverified_or_ambiguous'})
        continue
      }
      const w=weight(e)*(end-publishedAt<=days*day/2?1:0.5)
      const sources=[...new Set(valid.flatMap(v=>v.sourceRefs.map(r=>r.sourceId)))].sort()
      out.componentContributions.push({eventId,revision,topic:e.topic,publishedAt,availableAt:e.availableAt,
        polarity:e.polarity,weight:w,sources,contentHash:e.contentHash})
    }
  }catch{return missing('invalid_evidence')}
  const items=out.componentContributions.sort(compareId)
  out.sources=[...new Set(items.flatMap(e=>e.sources))].sort()
  out.independentEventCount=items.length
  if(out.conflicts.length)return missing('conflict')
  if(items.length<minEvents||channel==='social'&&out.sources.length<minEvents)return missing('insufficient')
  const sum=items.reduce((a,e)=>a+e.weight,0)
  if(!sum)return missing('insufficient')
  out.value=50*(1+items.reduce((a,e)=>a+e.weight*polarity[e.polarity],0)/sum)
  out.quality='verified'
  out.reason='sufficient'
  return freeze(out)
}

export function validScore(s,now){
  return s?.schemaVersion===1&&s.quality==='verified'&&s.methodVersion===method&&channels.includes(s.channel)&&
    time(now)&&time(s.asOf)&&s.asOf<=now&&time(s.expiresAt)&&s.expiresAt>now&&s.expiresAt<=s.asOf+day&&
    id(s.underlyingId)&&id(s.sourceVersion)&&id(s.modelVersion)&&[7,30].includes(s.days)&&
    time(s.end)&&s.end<=s.asOf&&s.end-s.start===s.days*day&&unit(s.coverage)&&s.coverage>=0.8&&
    Number.isFinite(s.value)&&s.value>=0&&s.value<=100&&s.conflicts?.length===0&&
    Number.isInteger(s.minEvents)&&s.minEvents>=2&&s.independentEventCount>=s.minEvents&&
    s.independentEventCount===s.componentContributions?.length&&s.sources?.length>0
}
export function compareWindows(current,previous){
  const comparable=validScore(current,current.asOf)&&validScore(previous,previous?.asOf)&&
    previous.end===current.start&&previous.asOf<=current.asOf&&
    ['underlyingId','channel','days','methodVersion','modelVersion','sourceVersion','minEvents'].every(k=>current[k]===previous[k])&&
    !current.componentContributions.some(c=>previous.componentContributions.some(p=>p.eventId===c.eventId||p.contentHash===c.contentHash))
  return freeze({...current,previousValue:comparable?previous.value:null,
    change:comparable?current.value-previous.value:null,comparison:comparable?'comparable':'reset'})
}
export function crossing(current,previous,rule){
  const {direction,threshold,hysteresis}=rule
  const s=compareWindows(current,previous)
  if(s.change===null)return null
  return direction==='above'?s.previousValue<=threshold-hysteresis&&s.value>threshold:
    s.previousValue>=threshold+hysteresis&&s.value<threshold
}

export const signals=['POTENTIAL_UNDERVALUATION','POTENTIAL_OVERVALUATION','FUNDAMENTAL_GROWTH_ALIGNMENT',
  'FUNDAMENTAL_DETERIORATION_RISK','SPECULATIVE_DIVERGENCE','SENTIMENT_REVERSAL','BROAD_MARKET_STRESS',
  'THESIS_REVIEW_REQUIRED','NO_SUPPORTED_SIGNAL']
const statuses=['intact','needs_review','invalidated_by_rule']
const types=['sentiment.score','sentiment.delta','sentiment.crossing','sentiment.disagreement','sentiment.event',
  'mispricing.signal','thesis.status']
export const manualPredicate=kind=>types.includes(kind)
export function validateManual(c){
  ensure(manualPredicate(c.kind))
  if(c.kind==='mispricing.signal'||c.kind==='thesis.status'){
    fields(c,['kind','value'])
    ensure((c.kind==='mispricing.signal'?signals:statuses).includes(c.value))
    return
  }
  const keys=['kind','channel','days']
  ensure(channels.includes(c.channel)&&[7,30].includes(c.days))
  if(c.kind==='sentiment.event'){
    fields(c,[...keys,'topic','polarity','count','maxAge'])
    ensure(topics.includes(c.topic)&&Object.hasOwn(polarity,c.polarity)&&
      Number.isInteger(c.count)&&c.count>0&&Number.isSafeInteger(c.maxAge)&&c.maxAge>0&&c.maxAge<=c.days*day)
    return
  }
  keys.push('direction','threshold')
  ensure(['above','below'].includes(c.direction)&&Number.isFinite(c.threshold)&&
    c.threshold>=(c.kind==='sentiment.delta'?-100:0)&&c.threshold<=100)
  if(c.kind==='sentiment.crossing'){
    keys.push('hysteresis')
    ensure(Number.isFinite(c.hysteresis)&&c.hysteresis>=0&&c.hysteresis<=100)
  }
  if(c.kind==='sentiment.disagreement'){
    keys.push('other')
    ensure(channels.includes(c.other)&&c.channel!==c.other)
  }
  fields(c,keys)
}

const unknown=reason=>({result:'unknown',reason})
const result=(test,reason,evidence)=>({result:test?'matched':'not_matched',reason,evidence})
export function manualResult(c,snapshot){
  const {now,underlyingId,scores,previous}=snapshot
  if(!time(now)||!id(underlyingId)||!underlyingId.includes(':'))return unknown('missing_identity')
  if(c.kind==='thesis.status'||c.kind==='mispricing.signal'){
    const thesis=c.kind==='thesis.status',s=thesis?snapshot.thesis:snapshot.mispricing
    if(!s||s.underlyingId!==underlyingId||s.quality!=='verified'||!time(s.asOf)||s.asOf>now||
        !time(s.expiresAt)||s.expiresAt<=now||!s.evidenceFor?.length)return unknown('missing_evidence')
    if(thesis&&!statuses.includes(s.status)||!thesis&&!Array.isArray(s.labels))return unknown('invalid_report')
    return result(thesis?s.status===c.value:s.labels.includes(c.value),c.kind,s.evidenceFor)
  }
  const lookup=(table,key)=>table?.[key+':'+c.days]??table?.[key]
  const score=lookup(scores,c.channel),prior=lookup(previous,c.channel)
  if(!validScore(score,now)||score.end<=now-day||score.underlyingId!==underlyingId||
    score.channel!==c.channel||score.days!==c.days)return unknown('missing_or_stale_channel')
  const evidence={asOf:score.asOf,events:score.componentContributions.map(e=>e.eventId),sources:score.sources}
  if(c.kind==='sentiment.event'){
    const events=score.componentContributions.filter(e=>e.topic===c.topic&&e.polarity===c.polarity&&
      e.publishedAt<=now&&now-e.publishedAt<=c.maxAge)
    return result(events.length>=c.count,c.kind,{...evidence,events:events.map(e=>e.eventId)})
  }
  if(c.kind==='sentiment.crossing'){
    const crossed=crossing(score,prior,c)
    return crossed===null?unknown('incomparable'):result(crossed,c.kind,{...evidence,previous:prior.value,value:score.value})
  }
  let value=score.value
  if(c.kind==='sentiment.delta'){
    value=compareWindows(score,prior).change
    if(value===null)return unknown('incomparable')
  }
  if(c.kind==='sentiment.disagreement'){
    const other=lookup(scores,c.other)
    if(!validScore(other,now)||other.channel!==c.other||other.underlyingId!==underlyingId||
       other.start!==score.start||other.end!==score.end||other.modelVersion!==score.modelVersion)return unknown('incomparable')
    value=Math.abs(value-other.value)
    evidence.otherSources=other.sources
  }
  return result(c.direction==='above'?value>=c.threshold:value<=c.threshold,c.kind,{...evidence,value})
}
