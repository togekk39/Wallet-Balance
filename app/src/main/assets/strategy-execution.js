import {SOL,t,check,ticket,mints,units} from './trade-core.js'
import {mintInfo,quoteSwap,solBalance} from './jupiter.js'
import {compile,modes,timestamp} from './strategy.js'
import {log,reconcile} from './strategy-store.js'

const stale=()=>t('請重新整理並核對委託、帳戶與餘額。','Refresh and check orders, account and balance.')
const unknown=()=>t('結果待核對，請查詢委託和鏈上紀錄，勿重送。','Outcome unknown. Check orders and chain before retrying.')
const match=(rows,id)=>rows.find(e=>e.strategy.id===id)

export function riskGuard(entry,{now,walletId,foreground,index,balance,quote,consent}){
  const {strategy:s,legs}=entry
  const plan=compile(s),order=plan.orders[index]
  check([modes.N,modes.C].includes(plan.mode)&&order&&order.body.inputAmount&&consent===true)
  check(foreground===true&&!entry.paused&&walletId===s.walletId&&walletId&&timestamp(now)&&
    s.createdAt<=now&&now<s.expiresAt&&(!s.conditions.start||s.conditions.start>now)&&
    timestamp(entry.syncedAt)&&entry.syncedAt<=now&&now-entry.syncedAt<=60000,stale())
  check(index===legs.length&&legs.every(l=>l.orderId&&['open','active','partial','filled'].includes(l.state)),unknown())
  const used=plan.orders.slice(0,index).reduce((n,o)=>n+BigInt(o.body.inputAmount),0n)
  check(used+BigInt(order.body.inputAmount)<=BigInt(s.budget.total)&&
    typeof balance==='bigint'&&balance>=BigInt(plan.total)-used,
    t('可用餘額不足以支付所有未送出的分批。','Insufficient balance for all remaining orders.'))
  const size=BigInt(order.body.inputAmount)/BigInt(order.body.orderCount||1)
  check(quote&&timestamp(quote.asOf)&&quote.asOf<=now&&now-quote.asOf<=20000&&
    quote.input===order.body.inputMint&&quote.output===order.body.outputMint&&quote.amount===size&&
    Number.isInteger(quote.bps)&&quote.bps>=0&&quote.bps<=s.action.bps&&typeof quote.min==='bigint'&&quote.min>0n,stale())
  check((quote.input===mints[1].id?size:quote.min)>=10000000n,
    t('依目前路由，每筆或每期須達 10 USDC。','Each order or round needs at least 10 USDC on this route.'))
  return order
}

async function preflight(desk,entry,index,guard){
  const {form,body}=compile(entry.strategy).orders[index]
  const x=ticket(form),account=desk.wallet.account
  const api=(service,path,body)=>{guard();return desk.api(service,path,body,undefined,false,guard)}
  const amount=x.amount/BigInt(body.orderCount||1)
  const [balance,q]=await Promise.all([solBalance(api,account,x.input),quoteSwap(api,{...x,amount})])
  guard()
  return {balance,quote:{asOf:Date.now(),input:x.input.id,output:x.output.id,amount,min:q.min,bps:q.r.slippageBps},lines:q.lines}
}

export async function syncOrders(desk,entry,guard){
  guard()
  const mode=compile(entry.strategy).orders[0].form.mode
  const active=await desk.jup.list(mode,false,1,guard)
  guard()
  const rows=active.orders.slice()
  if(entry.legs.some(l=>l.orderId&&!rows.some(r=>r.id===l.orderId))){
    const past=await desk.jup.list(mode,true,1,guard)
    rows.push(...past.orders)
  }
  guard()
  reconcile(entry,rows,Date.now())
}

// Called only from an explicit review action. Nothing in the evaluator, cache
// or visibility callback can reach this flow. The existing desk owns signing.
export async function prepareStrategy(controller,id,guard){
  const {desk,store}=controller,{wallet}=desk
  const data=await store.read()
  const entry=match(data.entries,id)
  check(entry&&!entry.paused&&desk.sol&&wallet?.chain===SOL,stale())
  const {strategy:s,legs}=entry,index=legs.length
  const account=wallet.account
  check(s.walletId===null||s.walletId===account,stale())
  s.walletId=account
  // Two pages cannot both reserve a revision. After a crash, block even a
  // new draft for this asset until the prior deposit has a known order ID.
  check(!data.entries.some(e=>e!==entry&&e.strategy.walletId===account&&e.strategy.assetId===s.assetId&&
    e.legs.some(l=>!l.orderId&&l.state!=='failed')),unknown())
  const {orders}=compile(s)
  check(orders[index]&&s.expiresAt>Date.now()&&(!s.conditions.start||s.conditions.start>Date.now()),stale())
  const ready=()=>{
    guard()
    wallet.valid()
    check(wallet===desk.wallet&&desk.active()&&desk.section==='strategy'&&wallet.account===account&&Date.now()<s.expiresAt,stale())
  }
  await syncOrders(desk,entry,ready)
  const {form}=orders[index]
  for(const token of [form.base,form.quote]){
    ready()
    const info=await mintInfo(desk.api,token.id)
    check(info.d===token.d&&!info.multiplier,stale())
  }
  const market=await preflight(desk,entry,index,ready)
  const verify=market=>riskGuard(entry,{...market,now:Date.now(),index,walletId:account,foreground:controller.foreground.visible,consent:true})
  verify(market)
  const reviewed=await store.change(data,()=>{})
  controller.data=reviewed
  ready()
  const deadline=Math.min(s.expiresAt,s.conditions.start||Infinity,entry.syncedAt+60000)
  let signing=false,quoteDeadline=Infinity
  const beforeWrite=()=>{
    // MWA can temporarily pause the Activity. Only this same, already
    // confirmed request can finish when the signer returns to the foreground.
    if(!signing)ready()
    wallet.valid()
    check(controller.foreground.visible&&desk.active()&&desk.wallet===wallet&&wallet.account===account&&
      desk.section==='strategy'&&Date.now()<Math.min(deadline,quoteDeadline),stale())
  }
  beforeWrite.deadline=deadline
  const [plan,signer,label,ids,side]=await desk.prepareOrder(form,beforeWrite)
  ready()
  check(plan&&signer===wallet)
  const title=t('策略單','Strategy')+' '+(index+1)+'/'+orders.length+' · '+label
  plan.lines.unshift(...controller.summary(entry),
    [t('本次試算最低收取（每筆或每期）','Indicative minimum per order or round'),
      units(market.quote.min,ticket(form).output.d)+' '+ticket(form).output.symbol],
    ...market.lines.slice(4),[t('費用說明','Fees'),t('路由費僅供試算，實際執行費用可能變動。','Indicative route fees. Actual execution fees may vary.')])
  const send=plan.send
  plan.send=async()=>{
    ready()
    const fresh=await preflight(desk,entry,index,ready)
    verify(fresh)
    check(fresh.quote.min>=market.quote.min,stale())
    quoteDeadline=fresh.quote.asOf+20000
    const approvedAt=Date.now()
    const reserved=await store.change(reviewed,rows=>{
      const e=match(rows,id)
      log(e,'approved',approvedAt,index)
      e.legs.push({state:'submitting',orderId:null,tx:null,approvedAt})
    })
    controller.data=reserved
    let result
    try{
      ready()
      signing=true
      result=await send()
    }catch(e){
      // A rejected signature never reached the provider. For all ambiguous
      // failures retain the reservation, even if the process exits here.
      const rejected=e.rejected===true||e.code===4001
      controller.data=await store.change(reserved,rows=>{
        const record=match(rows,id)
        if(rejected)record.legs.pop()
        else record.legs[index].state='unverified'
        log(record,rejected?'rejected':'unverified',Date.now(),index)
      })
      throw rejected?e:Error(unknown())
    }
    controller.data=await store.change(reserved,rows=>{
      const record=match(rows,id)
      const leg=record.legs[index]
      if(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(result.id))leg.tx=result.id
      leg.orderId=result.order||null
      leg.state=result.failed?'failed':result.order?'pending':'unverified'
      log(record,result.failed?'failed':result.order?'submitted':'unverified',Date.now(),index)
    })
    if(!result.failed&&!result.order)result.unverified=true
    desk.f.kind=form.mode
    return result
  }
  desk.review(plan,wallet,title,ids,side)
}
