// Decimal inputs stay rational until display or the existing Jupiter ratePrice boundary.
import {check,power,units,textBytes} from './trade-core.js'
import {hex,sha256} from './vendor/protocol.js'

export const day=86400000
export const ages=Object.freeze({report:150*day,estimate:31*day,quote:60000,fx:15*60000,mapping:day,history:3600000})
export const digest=v=>hex.encode(sha256(textBytes(JSON.stringify(v))))
export const time=n=>Number.isSafeInteger(n)&&n>0&&n<8640000000000000
export const exact=(obj,keys)=>check(obj&&Object.getPrototypeOf(obj)===Object.prototype&&
  Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k)),'schema')
const label=v=>typeof v==='string'&&/^[\p{L}\p{N} .,_()/%+*:=\-]{1,128}$/u.test(v)&&v.trim().length>0
export const equityId=v=>typeof v==='string'&&/^(?:XNAS|XNYS|ARCX|XASE):[A-Z]{1,6}(?:-[A-Z])?$/.test(v)
export const quoteId=id=>equityId(id)?'stock:'+id.split(':')[1]:id

// Preserve the provider number's shortest round-tripping decimal. Expand small
// exponents only when our decimal type can represent the full value.
export function quoteDecimal(value){
  if(!Number.isFinite(value)||value<=0)return null
  const text=String(value)
  const small=/^(\d)(?:\.(\d+))?e-(\d+)$/.exec(text)
  const plain=small&&+small[3]<=18?'0.'+'0'.repeat(+small[3]-1)+small[1]+(small[2]||''):text
  return /^\d{1,30}(?:\.\d{1,18})?$/.test(plain)&&Number(plain)===value?plain:null
}

class Decimal {
  constructor(n,d=1n){this.n=n;this.d=d}
  plus(b){return new Decimal(this.n*b.d+b.n*this.d,this.d*b.d)}
  minus(b){return new Decimal(this.n*b.d-b.n*this.d,this.d*b.d)}
  times(b){return new Decimal(this.n*b.n,this.d*b.d)}
  over(b){check(b.n>0n,'denominator');return new Decimal(this.n*b.d,this.d*b.n)}
  cmp(b){const n=this.n*b.d-b.n*this.d;return n===0n?0:n<0n?-1:1}
  abs(){return new Decimal(this.n<0n?-this.n:this.n,this.d)}
  format(digits=18){
    const n=(this.abs().n*power(digits)+this.d/2n)/this.d
    return (this.n<0n&&n?'-':'')+units(n,digits)
  }
}
export function dec(v){
  check(typeof v==='string'&&/^-?(?:0|[1-9]\d{0,29})(?:\.\d{1,18})?$/.test(v),'decimal')
  return new Decimal(BigInt(v.replace('.','')),power(v.split('.')[1]?.length||0))
}
export function pos(v,reason='positive'){
  const n=dec(v)
  check(n.n>0n,reason)
  return n
}
const hundred=dec('100')
export const percent=(a,b)=>a.over(b).times(hundred)
export function gap(reference,current){
  const r=pos(reference),p=pos(current),diff=r.minus(p)
  return {discount:percent(diff,r).format(6),upside:percent(diff,p).format(6)}
}
export function returnPrice(price,pct){
  const n=pos(price).times(hundred.plus(dec(pct))).over(hundred)
  check(n.n>0n&&dec(n.format()).cmp(n)===0,'precision')
  return n.format()
}

const forecasts=['FY1','NTM'],periods=['TTM',...forecasts]
const metric=(periods,fields,unit='perShare')=>({periods,fields:fields.split(' '),unit})
export const formulas={
  pe:metric(['TTM'],'eps'),
  forward:metric(forecasts,'eps'),
  ps:metric(periods,'sales'),
  pb:metric(['MRQ'],'book'),
  pfcf:metric(periods,'fcf'),
  yield:metric(['annual'],'dividend status'),
  peg:metric(periods,'eps growth growthBasis growthSource','perShare+pp'),
  ev:metric(periods,'ebitda debt preferred minority adjustments shares bridgePeriod','currency+shares'),
  cap:metric(['MRQ'],'shares','shares'),
  consensus:metric(['12M'],'target statistic'),
  dcf:metric(['DCF'],'intrinsic assumptions'),
  historical:metric(['TTM'],'eps ratios statistic window','perShare+PE'),
  industry:metric(['TTM'],'eps ratios members sector exclusion','perShare+PE'),
  peer:metric(['TTM'],'eps peerId peerEps peerPrice peerAsOf','perShare+PE')
}
export const estimate=c=>forecasts.includes(c.period)||c.metric==='consensus'
export const isDiscount=m=>['consensus','dcf','historical','industry','peer'].includes(m)
export function validateValueRule(c){
  const f=formulas[c.metric]
  check(equityId(c.underlyingId)&&Object.hasOwn(formulas,c.metric)&&f.periods.includes(c.period),'period')
  if(isDiscount(c.metric)){
    const n=dec(c.threshold)
    check(n.n>=0n&&n.cmp(hundred)<0,'discount')
  }else pos(c.threshold)
}
export function checkSnapshot(s){
  exact(s,['underlyingId','source','url','currency','unit','period','publishedAt','asOf','availableAt',
    'fetchedAt','version','adjustment','expiresAt','quality','values'])
  check(label(s.underlyingId)&&label(s.source)&&typeof s.url==='string'&&s.url.length<=200&&
    (s.url===''&&s.quality==='manual'||/^https:\/\/[a-z0-9.-]+\/[a-zA-Z0-9_./%-]+$/.test(s.url))&&
    /^[A-Z]{3}$/.test(s.currency)&&label(s.unit)&&label(s.period)&&label(s.version)&&label(s.adjustment)&&
    ['manual','reported','verified'].includes(s.quality)&&
    [s.asOf,s.availableAt,s.fetchedAt,s.expiresAt].every(time)&&
    (s.publishedAt===null?s.quality==='manual'||s.quality==='reported'&&s.unit==='price':
      time(s.publishedAt)&&s.publishedAt<=s.availableAt)&&
    s.availableAt<=s.fetchedAt&&s.asOf<=s.fetchedAt,'provenance')
  check(s.values&&Object.getPrototypeOf(s.values)===Object.prototype&&
    Object.entries(s.values).every(([k,v])=>k==='closes'?typeof v==='string'&&/^[0-9.,]{0,1600}$/.test(v):label(v)),'inputs')
}
export function validAt(s,now,maxAge){
  checkSnapshot(s)
  check(time(now)&&s.fetchedAt<=now,'future')
  check(now<s.expiresAt&&now<s.asOf+maxAge,'stale')
}
function average(samples,stat){
  check(['mean','median'].includes(stat)&&samples.length>=2&&samples.length<=30,'samples')
  const values=samples.map(v=>pos(v.trim(),'samples')).sort((a,b)=>a.cmp(b))
  const mid=Math.floor(values.length/2)
  if(stat==='median')return values.length%2?values[mid]:values[mid-1].plus(values[mid]).over(dec('2'))
  return values.reduce((a,b)=>a.plus(b)).over(dec(String(values.length)))
}

// The snapshot is a single currency, split basis and reporting period. No fallback
// between trailing observations, forecasts, company equity and token supply.
export function valuation(c,s,now){
  validateValueRule(c)
  validAt(s,now,Math.min(c.maxAge,estimate(c)?ages.estimate:ages.report))
  check(s.underlyingId===c.underlyingId&&s.unit===formulas[c.metric].unit,'identity')
  check(s.period===c.period,'period')
  check(s.currency===c.currency,'currency')
  check(s.adjustment===c.adjustment,'adjustment')
  const v=s.values,h=dec(c.threshold)
  exact(v,formulas[c.metric].fields)
  let value,formula
  if(['pe','forward','ps','pb','pfcf'].includes(c.metric)){
    const key=formulas[c.metric].fields[0]
    value=h.times(pos(v[key],key))
    formula=c.threshold+' × '+v[key]
  }else if(c.metric==='yield'){
    check(v.status==='regular','dividend')
    value=pos(v.dividend,'dividend').over(h.over(hundred))
    formula=v.dividend+' ÷ ('+c.threshold+' / 100)'
  }else if(c.metric==='peg'){
    check(v.growthBasis&&v.growthSource&&s.unit==='perShare+pp','growth')
    value=h.times(pos(v.growth,'growth')).times(pos(v.eps,'eps'))
    formula=c.threshold+' × '+v.growth+' pp × '+v.eps
  }else if(c.metric==='ev'){
    check(v.bridgePeriod===s.period,'period')
    check(dec(v.minority).n>=0n&&dec(v.preferred).n>=0n,'bridge')
    const ev=h.times(pos(v.ebitda,'ebitda'))
    value=ev.minus(dec(v.debt)).minus(dec(v.preferred)).minus(dec(v.minority))
      .plus(dec(v.adjustments)).over(pos(v.shares,'shares'))
    formula='('+c.threshold+' × '+v.ebitda+' − '+v.debt+' − '+v.preferred+' − '+v.minority+' + '+v.adjustments+') ÷ '+v.shares
  }else if(c.metric==='cap'){
    value=h.over(pos(v.shares,'shares'))
    formula=c.threshold+' ÷ '+v.shares
  }else{
    let base
    if(c.metric==='consensus'){
      check(['mean','median','low','high'].includes(v.statistic),'statistic')
      base=pos(v.target)
    }else if(c.metric==='dcf'){
      check(label(v.assumptions),'assumptions')
      base=pos(v.intrinsic)
    }else if(c.metric==='peer'){
      const at=Number(v.peerAsOf)
      check(equityId(v.peerId)&&v.peerId!==s.underlyingId&&time(at)&&at<=now&&now-at<ages.quote&&
        at<=s.fetchedAt&&s.asOf<=at,'peer')
      base=pos(v.eps,'eps').times(pos(v.peerPrice).over(pos(v.peerEps,'eps')))
    }else{
      const samples=v.ratios.split(',')
      if(c.metric==='industry'){
        const ids=v.members.split(',').map(x=>x.trim())
        check(ids.length===samples.length&&new Set(ids).size===ids.length&&ids.every(equityId)&&
          !ids.includes(c.underlyingId)&&v.exclusion&&v.sector,'members')
      }else check(/^[1-9]\d?y$/.test(v.window),'window')
      base=pos(v.eps,'eps').times(average(samples,c.metric==='industry'?'mean':v.statistic))
    }
    value=base.times(hundred.minus(h)).over(hundred)
    formula=base.format()+' × (1 − '+c.threshold+' / 100)'
  }
  const target=value.format()
  pos(target,'equity')
  return {target,formula}
}

export function consensusChange(before,after,now){
  for(const s of [before,after]){
    validAt(s,now,ages.estimate)
    check(s.quality==='verified'&&s.unit==='perShare'&&s.period==='12M'&&
      ['mean','median','low','high'].includes(s.values.statistic),'consensus')
  }
  check(['source','underlyingId','currency','adjustment'].every(k=>before[k]===after[k])&&
    before.values.statistic===after.values.statistic&&before.asOf<after.asOf&&before.version!==after.version,'comparison')
  const base=pos(before.values.target)
  return percent(pos(after.values.target).minus(base),base).format(6)
}

// Always preserve the per-share analysis, including when the token is ineligible.
export function tokenValue({share,price,token,mapping,fx,now,limit}){
  const result={share,eligible:false}
  try{
    for(const [s,age] of [[price,ages.quote],[token,ages.quote],[mapping,ages.mapping],[fx,ages.fx]]){
      validAt(s,now,age)
      check(s.quality==='verified'&&equityId(price.underlyingId)&&s.underlyingId===price.underlyingId,'identity')
    }
    const m=mapping.values
    check(m.chain&&m.mint&&m.issuer&&m.dividend&&m.rebasing&&m.split&&m.mint===token.values.mint&&
      m.chain===token.values.chain&&price.adjustment===mapping.adjustment&&token.adjustment===mapping.adjustment&&
      price.asOf===token.asOf&&token.currency==='USD'&&fx.currency===price.currency&&
      ['USDPerUnit','unitsPerUSD'].includes(fx.unit),'mapping')
    const rate=pos(fx.values.rate)
    const factor=pos(m.sharesPerToken).times(fx.unit==='USDPerUnit'?rate:dec('1').over(rate))
    const market=pos(price.values.price).times(factor)
    const premium=percent(pos(token.values.price).minus(market),market)
    Object.assign(result,{targetUsd:pos(share).times(factor).format(),marketUsd:market.format(),
      premium:premium.format(6),sharesPerToken:m.sharesPerToken,at:price.asOf})
    check(premium.abs().cmp(dec(limit))<=0,'premium')
    // A price observation is never evidence of equity-equivalent execution.
    result.reason='unverified_pair'
  }catch(e){result.reason=e.message}
  return result
}
