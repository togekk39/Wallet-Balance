import {check,SOL_MINT} from './trade-core.js'
import {day,time,dec,pos,returnPrice,percent,equityId,exact,validAt} from './strategy-valuation.js'
import {hours,lastStockClose,stockSession} from './stock-session.js'
import {coinId} from './strategy-reference.js'

export const elapsed={h24:day,d7:7*day,d30:30*day}
export const opens=['today','previous','week','month']
export const streaks=['rising','falling','breakout']
export const extremes=['high','low']
export const intraday=['pullback','rebound']
export const windows=[...Object.keys(elapsed),'sessions',...opens,...extremes,...streaks,...intraday]
const midnight=t=>Math.floor(t/day)*day
const compare=(a,b)=>dec(a).cmp(dec(b))
const requireBar=condition=>check(condition,'history_gap')

export function validateReturnRule(c){
  const us=equityId(c.underlyingId)
  check((us||coinId(c.underlyingId))&&windows.includes(c.metric)&&c.period===(us?'US':'UTC')&&
    c.currency==='USD'&&c.source==='market'&&Number.isInteger(c.window)&&c.window>=1&&c.window<=60,'window')
  check(us||Object.hasOwn(elapsed,c.metric)||c.underlyingId===SOL_MINT&&c.metric!=='sessions'&&
    !intraday.includes(c.metric),'unsupported_history')
  if(streaks.includes(c.metric)){
    check(c.mode==='dynamic'&&c.window>=2,'window')
    if(c.metric==='breakout')pos(c.threshold)
  }else{
    pos(c.threshold)
    returnPrice('1',signed(c))
    check(!intraday.includes(c.metric)||us&&c.mode==='dynamic'&&
      c.direction===(c.metric==='pullback'?'below':'above'),'window')
  }
  if(extremes.includes(c.metric))check(c.mode==='fixed','window')
}
const signed=c=>(c.direction==='below'?'-':'')+c.threshold
const session=(date,us)=>us?hours(date):{open:midnight(date),close:midnight(date)+day}
function previousSession(open,us){
  const prev=us?hours(lastStockClose(open)):session(open-day,false)
  requireBar(prev)
  return prev
}

// Start and end are actual regular sessions. At a holiday or before the first
// open we never substitute the previous period's opening trade.
export function marketPeriod(basis,now,us){
  const date=midnight(now),d=new Date(date)
  let first=date,last=date
  if(basis==='week'){
    first=date-(d.getUTCDay()+6)%7*day
    last=first+6*day
  }else if(basis==='month'){
    first=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1)
    last=Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)
  }
  while(first<=last&&!session(first,us))first+=day
  while(last>=first&&!session(last,us))last-=day
  check(first<=last,'closed')
  const start=session(first,us).open,end=session(last,us).close
  check(start<=now&&now<end,'closed')
  return {start,end}
}
export function returnWindow(c,now){
  const us=c.period==='US',basis=c.metric
  if(Object.hasOwn(elapsed,basis)){
    const at=now-elapsed[basis]
    if(us)check(stockSession(now)&&stockSession(at),'closed')
    return {at,end:now+c.maxAge,field:'price'}
  }
  if(opens.includes(basis)){
    const {start,end}=marketPeriod(basis,now,us)
    return basis==='previous'?{at:previousSession(start,us).close,end,field:'close'}:{at:start,end,field:'open'}
  }
  if(intraday.includes(basis)){
    const start=stockSession(now)
    check(start,'closed')
    return {at:start,end:hours(now).close,field:'minute'}
  }
  const last=us?hours(lastStockClose(now)):session(now-day,false)
  requireBar(last)
  if(basis==='sessions'){
    // Count back N completed trading sessions from the live (or last closed) session.
    let base=stockSession(now)?hours(now):last
    for(let i=0;i<c.window;i++)base=previousSession(base.open,true)
    return {at:base.close,end:now+c.maxAge,field:'close'}
  }
  const dates=[last.close]
  const count=c.window+(streaks.includes(basis)&&basis!=='breakout'?1:0)
  let prev=last
  while(dates.length<count){
    prev=previousSession(prev.open,us)
    dates.unshift(prev.close)
  }
  return {at:dates[0],dates,end:now+c.maxAge,field:'series'}
}

// Bars carry the actual opens and closes, never the timestamp of the next bar.
export function returnBasis(c,rows,now){
  const {at,end,field,dates}=returnWindow(c,now)
  const read=(key,stamp)=>{
    const matches=rows.filter(r=>r[key]===stamp)
    requireBar(matches.length===1&&time(stamp)&&stamp<=now)
    return matches[0]
  }
  let price,start=at,asOf=at,closes=''
  if(field==='price'){
    const sample=rows.filter(r=>r.at<=at).sort((a,b)=>b.at-a.at)[0]
    requireBar(sample&&time(sample.at)&&at-sample.at<=300000)
    const row=read('at',sample.at)
    if(c.period==='US')requireBar(stockSession(sample.at)===stockSession(at))
    price=row.price
    asOf=row.at
  }else if(field==='series'||field==='minute'){
    const points=dates||Array.from({length:Math.floor((now-at)/60000)},(_,i)=>at+(i+1)*60000)
    requireBar(points.length>0)
    const list=points.map(t=>read('end',t))
    asOf=points.at(-1)
    if(streaks.includes(c.metric)){
      closes=list.map(r=>pos(r.close).format()).join(',')
      price=list.at(-1).close
    }else{
      const high=['high','pullback'].includes(c.metric)
      const key=high?'high':'low'
      const best=list.reduce((a,b)=>compare(a[key],b[key])*(high?1:-1)>0?a:b)
      price=best[key]
      asOf=best.end
    }
  }else price=read(field==='open'?'start':'end',at)[field]
  pos(price)
  return {price,asOf,start,end,closes}
}
export function returnCalculation(c,s,now){
  validateReturnRule(c)
  validAt(s,now,Infinity)
  check(s.underlyingId===c.underlyingId&&s.period===c.period&&s.adjustment===c.adjustment&&
    s.currency==='USD'&&s.unit==='price'&&s.quality!=='manual','identity')
  exact(s.values,['price','start','closes'])
  const price=s.values.price
  pos(price)
  if(streaks.includes(c.metric)){
    const closes=s.values.closes.split(',')
    const breakout=c.metric==='breakout'
    requireBar(closes.length===c.window+(breakout?0:1))
    const hit=closes.every((v,i)=>breakout?compare(v,c.threshold)>0:
      i===0||compare(v,closes[i-1])*(c.metric==='rising'?1:-1)>0)
    return {target:null,formula:s.values.closes,event:hit?'matched':'not_matched'}
  }
  const pct=signed(c)
  return {target:returnPrice(price,pct),formula:price+' × (1 + '+pct+' / 100)'}
}
export const performancePct=(price,base)=>percent(pos(price).minus(pos(base)),pos(base)).format(6)
