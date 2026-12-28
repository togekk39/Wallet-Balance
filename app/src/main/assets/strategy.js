// No wallet or HTTP operations here. A plan is a description, never permission to send.
import {SOL,mints,solKey,check,raw,units,integer,ratePrice,ticket,t} from './trade-core.js'
import {triggerTerms} from './jupiter.js'
import {manualPredicate,validateManual,manualResult} from './sentiment.js'
import {structuredPredicate,validateStructured,structuredResult} from './strategy-analysis.js'
import {monitorKind,checkRule,monitorResult,compute} from './strategy-monitor.js'
import {digest,quoteDecimal} from './strategy-valuation.js'

const day=86400000, maxSol=(1n<<64n)-1n
const atomic=value=>raw(value,0,maxSol)
export const modes=Object.freeze({N:'native',C:'compiled_fixed',F:'foreground_update',M:'manual_alert',X:'unsupported'})
export const strategyAssets=mints.filter(a=>!a.stock&&![mints[1],mints[2]].includes(a))
const cash=mints[1]
const invalid=()=>t('策略格式或條件不支援。','Invalid or unsupported strategy.')
export function shape(obj,keys){
  check(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.getPrototypeOf(obj)===Object.prototype&&
    Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k)),invalid())
}
export const timestamp=n=>Number.isSafeInteger(n)&&n>0&&n<8640000000000000
const positive=n=>{ratePrice(n);return n}
const direction=d=>check(d==='above'||d==='below',invalid())
const exactInt=(n,min,max)=>check(Number.isSafeInteger(n)&&n>=min&&n<=max,invalid())

// Only UTC 24/7 opens are selectable. An exchange holiday calendar requires
// a separate, complete source of actual session opens.
export function periodAt(basis,now){
  check(timestamp(now)&&['week','month'].includes(basis))
  const d=new Date(now),year=d.getUTCFullYear(),month=d.getUTCMonth()
  if(basis==='month')return {start:Date.UTC(year,month,1),end:Date.UTC(year,month+1,1)}
  const start=Math.floor(now/day)*day-(d.getUTCDay()+6)%7*day
  return {start,end:start+7*day}
}
export function targetPrice(usd,pct){
  const base=raw(positive(usd),18)
  check(typeof pct==='string'&&/^-?\d+(?:\.\d{1,4})?$/.test(pct),invalid())
  const points=raw(pct.replace(/^-/,''),4)*(pct.startsWith('-')?-1n:1n)
  const scaled=base*(1000000n+points)
  check(scaled>0n&&scaled%1000000n===0n,t('請核對百分比與價格精度。','Check percentage and precision.'))
  return positive(units(scaled/1000000n,18))
}

function dcaRange(c){
  if(c.kind==='dca')return {min:c.min,max:c.max}
  const r=c.reference
  shape(r,['basis','usd','asOf','calendar','source','currency'])
  check(r.basis==='dcaBand'&&timestamp(r.asOf)&&r.source==='manual'&&r.currency==='USD'&&r.calendar==='UTC')
  check(c.min||c.max,t('請填寫至少一個百分比界限。','Enter at least one percentage bound.'))
  const convert=pct=>pct===''?'':pct==='0'?positive(r.usd):targetPrice(r.usd,pct)
  return {min:convert(c.min),max:convert(c.max)}
}
function validateLeaf(c){
  if(monitorKind(c.kind))return checkRule(c)
  if(manualPredicate(c.kind))return validateManual(c)
  if(structuredPredicate(c.kind))return check(validateStructured(c),invalid())
  switch(c.kind){
    case 'price':
      shape(c,['kind','direction','price'])
      direction(c.direction)
      positive(c.price)
      break
    case 'return':{
      shape(c,['kind','reference','pct'])
      const r=c.reference
      shape(r,['basis','usd','asOf','calendar','source','currency'])
      check(['spot','cost','week','month'].includes(r.basis)&&timestamp(r.asOf)&&
        (r.source==='manual'||r.basis==='spot'&&['Jupiter','CoinGecko','CryptoCompare'].includes(r.source))&&
        r.currency==='USD'&&r.calendar==='UTC',invalid())
      targetPrice(r.usd,c.pct)
      break
    }
    case 'ladder':
      shape(c,['kind','direction','steps'])
      direction(c.direction)
      check(Array.isArray(c.steps)&&c.steps.length>=2&&c.steps.length<=8,invalid())
      for(const step of c.steps){
        shape(step,['price','amount'])
        positive(step.price)
        atomic(step.amount)
      }
      check(new Set(c.steps.map(s=>String(raw(s.price,18)))).size===c.steps.length,
        t('每階價格須不同。','Use distinct step prices.'))
      break
    case 'trail':
      shape(c,['kind','trail'])
      exactInt(c.trail,50,9000)
      break
    case 'oco':case 'otoco':
      shape(c,c.kind==='oco'?['kind','tp','sl']:['kind','tp','sl','direction','price'])
      if(c.kind==='otoco'){direction(c.direction);positive(c.price)}
      check(ratePrice(c.tp)>ratePrice(c.sl),t('停利價需高於停損價。','Take profit must exceed stop loss.'))
      break
    case 'dca':case 'dcaBand':{
      shape(c,['kind','count','interval','min','max','start',...(c.kind==='dcaBand'?['reference']:[])])
      exactInt(c.count,2,100000)
      exactInt(c.interval,1,525600)
      const {min,max}=dcaRange(c)
      if(min!=='')positive(min)
      if(max!=='')positive(max)
      if(min&&max)check(ratePrice(min)<ratePrice(max),t('下限必須小於上限。','Minimum must be below maximum.'))
      check(c.start===null||timestamp(c.start),invalid())
      break
    }
    default:throw Error(invalid())
  }
}
function visit(c,read,depth=0,budget={left:64}){
  check(c&&typeof c==='object'&&depth<=8&&--budget.left>=0,invalid())
  if(!Object.hasOwn(c,'op')){
    validateLeaf(c)
    return read(c)
  }
  shape(c,['op','children'])
  check(['AND','OR'].includes(c.op)&&Array.isArray(c.children)&&c.children.length>=2&&c.children.length<=16,invalid())
  // Traverse even when a preceding OR branch matched.
  const children=c.children.map(x=>visit(x,read,depth+1,budget))
  const decisive=c.op==='AND'?'not_matched':'matched'
  const other=c.op==='AND'?'matched':'not_matched'
  const result=children.some(x=>x.result===decisive)?decisive:children.every(x=>x.result===other)?other:'unknown'
  return {result,reason:c.op,children}
}
export function evaluate(conditions,snapshot){
  try{
    return visit(conditions,c=>{
      if(monitorKind(c.kind))return monitorResult(c,snapshot)
      if(manualPredicate(c.kind))return manualResult(c,snapshot)
      if(structuredPredicate(c.kind))return structuredResult(c,snapshot)
      if(!['price','return'].includes(c.kind))return {result:'unknown',reason:'provider_state_required'}
      const {price,now}=snapshot
      if(!price||!timestamp(now)||!timestamp(price.asOf)||price.asOf>now||now-price.asOf>60000||
        !price.source||price.currency!=='USD'||!snapshot.assetId||price.assetId!==snapshot.assetId)
        return {result:'unknown',reason:'missing_or_stale_price'}
      if(c.reference&&c.reference.asOf>now)return {result:'unknown',reason:'future_reference'}
      const {direction,price:target}=priceTerms(c)
      const a=raw(price.usd,18),b=raw(target,18)
      return {result:(direction==='above'?a>=b:a<=b)?'matched':'not_matched',
        reason:direction,evidence:{target,usd:price.usd,asOf:price.asOf,source:price.source}}
    })
  }catch{return {result:'unknown',reason:'invalid_rule_or_data'}}
}

function priceTerms(c){
  if(c.kind!=='return')return c
  return {price:targetPrice(c.reference.usd,c.pct),direction:c.pct.startsWith('-')?'below':'above'}
}
function validate(s){
  const captured=Object.hasOwn(s,'capture')
  shape(s,['schemaVersion','id','walletId','chainId','providerId','assetId','conditions','action','budget','createdAt','expiresAt',
    ...(captured?['capture']:[])])
  check([1,2].includes(s.schemaVersion)&&typeof s.id==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(s.id)&&
    timestamp(s.createdAt)&&timestamp(s.expiresAt)&&s.expiresAt>s.createdAt&&s.expiresAt-s.createdAt<=365*day,invalid())
  const c=s.conditions,a=s.action
  let manual=false
  visit(c,leaf=>{
    if(leaf.kind==='dcaBand')check(s.schemaVersion===2&&leaf.reference.asOf===s.createdAt)
    if(monitorKind(leaf.kind)||manualPredicate(leaf.kind)||structuredPredicate(leaf.kind))manual=true
    return {result:'unknown'}
  })
  check(!manual||s.schemaVersion===2,invalid())
  if(captured){
    const r=s.capture
    shape(r,['rule','snapshot','monitorId','calculatedAt','validUntil','runId','periodBudget'])
    const week=periodAt('week',s.createdAt)
    check(c.kind==='price'&&s.schemaVersion===2&&a.type!=='notify'&&r.rule.kind==='rolling'&&
      r.rule.underlyingId===s.assetId&&r.rule.period==='UTC'&&r.snapshot.quality==='reported'&&
      ['CoinGecko','CryptoCompare'].includes(r.snapshot.source)&&r.rule.direction===c.direction&&
      timestamp(r.calculatedAt)&&r.calculatedAt<=s.createdAt&&timestamp(r.validUntil)&&
      compute(r.rule,r.snapshot,r.calculatedAt).target===c.price&&quoteDecimal(ratePrice(c.price))===c.price&&
      r.periodBudget===s.budget.total&&
      typeof r.monitorId==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(r.monitorId)&&
      r.runId===digest([r.monitorId,week.start,'fixed'])&&
      s.expiresAt<=Math.min(r.validUntil,r.snapshot.expiresAt,week.end,s.createdAt+3600000),invalid())
  }
  if(a.type==='notify'){
    shape(a,['type'])
    check(s.budget===null&&s.walletId===null&&typeof s.assetId==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(s.assetId)&&
      typeof s.chainId==='string'&&typeof s.providerId==='string'&&s.chainId==='local'&&s.providerId==='local')
    return manual
  }
  shape(a,['type','bps'])
  check(['buy','sell'].includes(a.type)&&(s.walletId===null||solKey(s.walletId)),invalid())
  exactInt(a.bps,1,500)
  shape(s.budget,['inputMint','perOrder','total'])
  const buy=a.type==='buy',b=s.budget
  check(b.inputMint===(buy?cash.id:s.assetId)&&atomic(b.perOrder)<=atomic(b.total))
  if(c.kind==='return'){
    const r=c.reference
    check(r.asOf<=s.createdAt)
    if(['week','month'].includes(r.basis)){
      const period=periodAt(r.basis,s.createdAt)
      check(r.asOf===period.start&&s.expiresAt<=period.end,invalid())
    }else if(r.source==='manual')check(r.asOf===s.createdAt,invalid())
    else check(s.schemaVersion===2,invalid())
    if(r.basis==='cost')check(!buy)
  }
  if(c.kind==='oco'||c.kind==='otoco')check(buy===(c.kind==='otoco'))
  return manual
}
export function compile(s){
  try{
    const manual=validate(s)
    if(manual)return {mode:modes.M,reason:'analysis_alert_only',orders:[]}
    const base=strategyAssets.find(a=>a.id===s.assetId)
    const c=s.conditions
    if(s.action.type==='notify'||c.op)return {mode:modes.M,reason:c.op?'whole_tree_required':'notify_only',orders:[]}
    if(s.chainId!==SOL||s.providerId!=='jupiter'||!base)
      return {mode:modes.X,reason:'unsupported_pair',orders:[]}
    const input=s.action.type==='buy'?cash:base
    const steps=c.kind==='ladder'?c.steps:[{amount:s.budget.total}]
    let total=0n
    const orders=steps.map(step=>{
      const amount=atomic(step.amount)
      total+=amount
      check(amount<=atomic(s.budget.perOrder)&&total<=atomic(s.budget.total),
        t('分批金額超過上限。','Ladder exceeds the budget.'))
      const form={base:{...base},quote:{...cash},chain:SOL,mode:['dca','dcaBand'].includes(c.kind)?'dca':'trigger',
        side:s.action.type,amount:units(amount,input.d),bps:s.action.bps}
      if(form.mode==='dca'){
        if(c.start!==null)check(c.start>s.createdAt&&c.start<=s.createdAt+30*day)
        Object.assign(form,{count:c.count,interval:c.interval,...dcaRange(c),
          start:c.start===null?'':new Date(c.start).toISOString()})
      }else{
        const terms=priceTerms(c)
        form.variant=['price','return','ladder'].includes(c.kind)?'single':c.kind
        form.expiresAt=s.expiresAt
        if(terms.direction)form.condition=terms.direction
        if(step.price||terms.price)form.price=step.price||terms.price
        if(c.trail)form.trail=c.trail
        if(c.tp)Object.assign(form,{tp:c.tp,sl:c.sl})
      }
      const x=ticket(form),terms=triggerTerms(x,form,s.createdAt)
      const rounds=BigInt(terms.body.orderCount||1)
      check(input!==cash||amount/rounds>=10000000n,t('每筆或每期至少 10 USDC。','Minimum 10 USDC per order or round.'))
      return {form,...terms}
    })
    return {mode:s.capture||['return','ladder','dcaBand'].includes(c.kind)?modes.C:modes.N,orders,total:String(total),reason:c.kind}
  }catch(e){
    return {mode:modes.X,reason:'invalid_strategy',message:e instanceof TypeError?invalid():e.message,orders:[]}
  }
}

export function createStrategy(f,now,id,walletId=null){
  const base=strategyAssets.find(a=>a.id===f.assetId)
  check(base&&timestamp(now),invalid())
  const input=f.side==='buy'?cash:base
  const amount=v=>String(raw(v,input.d,maxSol))
  const total=amount(f.amount)
  const kind=f.template
  let conditions,expiresAt=now+integer(f.days,1,365)*day,perOrder=total
  if(['spot','week','month','cost'].includes(kind)){
    let asOf=now,source='manual'
    if(kind==='spot'&&f.reference){
      check(f.reference.assetId===base.id&&f.reference.usd===f.usd&&!f.reference.closed,invalid())
      asOf=f.reference.asOf
      source=f.reference.source
    }else if(['week','month'].includes(kind)){
      const p=periodAt(kind,now)
      asOf=p.start
      expiresAt=p.end
      check(f.periodStart===asOf,t('週期已變更，請重新核對開盤基準。','Period changed. Check the opening price again.'))
    }
    check(['above','below'].includes(f.direction)&&typeof f.pct==='string'&&!f.pct.startsWith('-'))
    conditions={kind:'return',reference:{basis:kind,usd:f.usd,asOf,source,calendar:'UTC',currency:'USD'},
      pct:(f.direction==='below'?'-':'')+f.pct}
  }else if(kind==='ladder'){
    const steps=f.steps.map(l=>({price:l.price,amount:amount(l.amount)}))
    perOrder=String(steps.reduce((m,l)=>BigInt(l.amount)>m?BigInt(l.amount):m,0n))
    conditions={kind,direction:f.direction,steps}
  }else if(kind==='dca'||kind==='dcaBand'){
    conditions={kind,count:integer(f.count,2,100000),interval:integer(f.interval,1,525600),
      min:f.min,max:f.max,start:f.start?Date.parse(f.start):null}
    if(kind==='dcaBand')conditions.reference={basis:kind,usd:f.usd,asOf:now,source:'manual',calendar:'UTC',currency:'USD'}
    // Local deadline for initiating a deposit. No synthetic Jupiter DCA expiry.
    expiresAt=Math.min(now+day,conditions.start??Infinity)
  }else if(kind==='trail')conditions={kind,trail:integer(f.trail,50,9000)}
  else if(kind==='oco')conditions={kind,tp:f.tp,sl:f.sl}
  else if(kind==='otoco')conditions={kind,price:f.price,direction:f.direction,tp:f.tp,sl:f.sl}
  else conditions={kind,price:f.price,direction:f.direction}
  const s={schemaVersion:2,id,walletId,chainId:SOL,providerId:'jupiter',assetId:base.id,conditions,
    action:{type:f.side,bps:integer(f.bps,1,500)},budget:{inputMint:input.id,perOrder,total},createdAt:now,expiresAt}
  const plan=compile(s)
  check(plan.orders.length,plan.message||invalid())
  return s
}

// Explicit, independent single-price semantics. The monitor has no path to
// submit this draft. The user still reviews and signs the ordinary deposit.
export function capturePrice(entry,terms,now,id,walletId=null){
  const {strategy:w,monitor:m}=entry,c=w.conditions
  check(!entry.paused&&!m.reason&&!m.invalidated&&w.action.type==='notify'&&c.kind==='rolling'&&
    c.period==='UTC'&&m.current?.target&&w.expiresAt>now&&terms.acceptFixed===true,invalid())
  const {target,snapshot,at}=m.current
  check(evaluate(c,{now,assetId:w.assetId,basis:snapshot,price:m.price}).result==='not_matched',
    t('已達門檻或缺少新報價，請刷新後重新核對。','Already crossed or missing a quote. Refresh and review.'))
  const s=createStrategy({template:'price',assetId:w.assetId,side:terms.side,days:'1',bps:terms.bps,
    amount:terms.amount,price:target,direction:c.direction},now,id,walletId)
  const week=periodAt('week',now)
  s.expiresAt=Math.min(w.expiresAt,week.end,snapshot.expiresAt,now+3600000)
  s.capture={rule:c,snapshot,calculatedAt:at,monitorId:w.id,validUntil:w.expiresAt,
    runId:digest([w.id,week.start,'fixed']),periodBudget:s.budget.total}
  check(s.expiresAt>now+60000&&compile(s).orders.length===1,invalid())
  return s
}
