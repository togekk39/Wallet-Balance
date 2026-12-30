import {SOL,t,check,ticket,mints,units} from './trade-core.js'
import {checkDcaCapacity,mintInfo,quoteSwap,solBalance,solStatus,swapDeadline} from './jupiter.js'
import {compile,evaluate,modes,timestamp} from './strategy.js'
import {strategyPrice,latestStrategyPrice} from './strategy-reference.js'
import {signature} from './order-history.js'
import {log,reconcile} from './strategy-store.js'
import {pendingEdit,updateGuard,updateCandidate} from './strategy-update.js'

const stale=()=>t('請重新整理並核對委託、帳戶與餘額。','Refresh and check orders, account and balance.')
const unknown=()=>t('結果待核對，請查詢委託和鏈上紀錄，勿重送。','Outcome unknown. Check orders and chain before retrying.')
const match=(rows,id)=>rows.find(e=>e.strategy.id===id)

function checkCapture(s,price,now){
  check(s.expiresAt>now+60000&&evaluate(s.capture.rule,{now,assetId:s.assetId,basis:s.capture.snapshot,
    price}).result==='not_matched',t('固定目標已達、即將到期或缺少現價，請重新核對。','Fixed target crossed, expiring or price unknown. Review again.'))
}

export function riskGuard(entry,context){
  if(context.intent==='update')return updateGuard(entry,context)
  const {now,walletId,foreground,index,balance,quote,consent}=context
  const {strategy:s,legs}=entry
  const plan=compile(s),order=plan.orders[index]
  check([modes.N,modes.C].includes(plan.mode)&&order&&order.body.inputAmount&&consent===true)
  check(foreground===true&&!entry.paused&&walletId===s.walletId&&walletId&&timestamp(now)&&
    s.createdAt<=now&&now<s.expiresAt&&(!s.conditions.start||s.conditions.start>now)&&
    timestamp(entry.syncedAt)&&entry.syncedAt<=now&&now-entry.syncedAt<=60000,stale())
  check(index===legs.length&&legs.every((l,i)=>l.orderId&&l.detail?.initial===plan.orders[i].body.inputAmount&&
    ['open','partial','filled'].includes(l.state)),unknown())
  if(s.capture)checkCapture(s,context.price,now)
  const used=legs.reduce((n,l)=>n+BigInt(l.detail.initial),0n)
  check(used+BigInt(order.body.inputAmount)<=BigInt(s.budget.total)&&
    typeof balance==='bigint'&&balance>=BigInt(plan.total)-used,
    t('可用餘額不足以支付所有未送出的分批。','Insufficient balance for all remaining orders.'))
  const size=BigInt(order.body.inputAmount)/BigInt(order.body.orderCount||1)
  check(quote&&timestamp(quote.asOf)&&quote.asOf<=now&&now-quote.asOf<20000&&now<(quote.expiresAt??Infinity)&&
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
  // Never renew a quote by waiting for another RPC in the same Promise.all.
  const asOf=Date.now()
  const [balance,q,price]=await Promise.all([solBalance(api,account,x.input),quoteSwap(api,{...x,amount}),
    entry.strategy.capture?strategyPrice(desk.getStrategyMarket(),entry.strategy.assetId,()=>{guard();return true}):null])
  guard()
  return {balance,price,quote:{asOf,expiresAt:swapDeadline(q.r.expireAt,asOf),input:x.input.id,output:x.output.id,amount,min:q.min,bps:q.r.slippageBps},lines:q.lines}
}

// Only a user-requested status check can recover an interrupted submission.
// A missing row, an unconfirmed transaction or a similar amount proves nothing.
async function recoverDeposit(desk,entry,rows,guard){
  const {legs,strategy}=entry,index=legs.length-1,leg=legs[index]
  if(!leg?.tx||leg.orderId||!['submitting','unverified'].includes(leg.state))return
  const status=await solStatus(desk.api,leg.tx)
  guard()
  const proofSlot=status.slot??status.contextSlot
  if(!status.finalized||!Number.isSafeInteger(proofSlot)||proofSlot<0)return
  const matches=rows.filter(r=>Array.isArray(r.events)&&r.events.some(e=>e?.type==='deposit'&&e.txSignature===leg.tx))
  if(status.failed){
    if(!matches.length){
      legs.pop()
      log(entry,'chain_failed',Date.now(),index)
    }
    return
  }
  const row=matches[0],{body,form}=compile(strategy).orders[index]
  if(matches.length!==1||row.userPubkey!==strategy.walletId||row.kind!==form.mode||row.orderType!==body.orderType||
    row.inputMint!==body.inputMint||row.outputMint!==body.outputMint||
    (row.initialInputAmount??row.inputAmountInitial)!==body.inputAmount||legs.some(l=>l.orderId===row.id)||
    !row.events.some(e=>e?.type==='deposit'&&e.txSignature===leg.tx&&e.state==='success'))return
  leg.orderId=row.id
  log(entry,'recovered',Date.now(),index)
}

export async function syncOrders(desk,entry,guard,recover=false,observe){
  guard()
  const mode=compile(entry.strategy).orders[0].form.mode
  const missingId=recover&&entry.legs.some(l=>!l.orderId&&l.tx)
  const rows=[]
  const missing=()=>entry.legs.some(l=>l.orderId&&!rows.some(r=>r.id===l.orderId))
  const requestedAt=Date.now()
  let active
  for(const past of [false,true]){
    if(past&&!missingId&&!missing())break
    // Bound foreground work. If the history cannot be exhausted, leave any
    // missing submissions locked rather than treating them as absent.
    for(let page=1;page<=10;page++){
      guard()
      const result=await desk.jup.list(mode,past,page,guard)
      guard()
      observe?.(result.orders,past,page)
      if(!past&&page===1)active=result
      rows.push(...result.orders)
      if(!result.more||!missingId&&!missing())break
    }
  }
  if(missingId)await recoverDeposit(desk,entry,rows,guard)
  guard()
  reconcile(entry,rows,requestedAt)
  return active
}

// Called only from an explicit review action. Nothing in the evaluator, cache
// or visibility callback can reach this flow. The existing desk owns signing.
export async function prepareStrategy(controller,id,guard){
  const {desk,store}=controller,{wallet}=desk
  const data=await store.read()
  const entry=match(data.entries,id)
  check(entry&&!entry.paused&&compile(entry.strategy).orders.length&&desk.sol&&wallet?.chain===SOL,stale())
  const {strategy:s,legs}=entry,index=legs.length
  if(s.capture){
    const origin=match(data.entries,s.capture.monitorId)
    check(origin?.monitor&&!origin.paused&&!origin.monitor.invalidated&&!origin.monitor.reason&&
      origin.strategy.assetId===s.assetId&&desk.getStrategyMarket()?.online,stale())
  }
  const account=wallet.account
  check(s.walletId===null||s.walletId===account,stale())
  s.walletId=account
  // Two pages cannot both reserve a revision. After a crash, block even a
  // new draft for this asset until the prior deposit has a known order ID.
  check(!data.entries.some(e=>e!==entry&&e.strategy.walletId===account&&e.strategy.assetId===s.assetId&&
    (pendingEdit(e)||e.legs.some(l=>!l.orderId&&l.state!=='failed'))),unknown())
  const {orders}=compile(s)
  check(orders[index]&&s.expiresAt>Date.now()&&(!s.conditions.start||s.conditions.start>Date.now()),stale())
  const ready=()=>{
    guard()
    wallet.valid()
    check(wallet===desk.wallet&&desk.active()&&desk.section==='strategy'&&wallet.account===account&&Date.now()<s.expiresAt,stale())
  }
  const active=await syncOrders(desk,entry,ready)
  const {form}=orders[index]
  if(form.mode==='dca')checkDcaCapacity(active)
  if(legs.some(l=>l.state==='mismatch')){
    controller.data=await store.change(data,()=>{})
    throw Error(t('前一筆的金額或條件與核准內容不符，已停止送單。','A previous order differs from its approved amount or terms. Submission stopped.'))
  }
  for(const token of [form.base,form.quote]){
    ready()
    const info=await mintInfo(desk.api,token.id)
    check(info.d===token.d&&!info.multiplier,stale())
    check(!info.restricted,t('此代幣尚未核實可用於 Trigger。','Token transfer extensions are not verified for Trigger.'))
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
    if(s.capture){
      const now=Date.now()
      checkCapture(s,latestStrategyPrice(desk.getStrategyMarket(),s.assetId,now),now)
    }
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
  plan.send=async(beforeExecute,consent,beforeRequest)=>{
    ready()
    if(index>0){
      await syncOrders(desk,entry,ready)
      if(legs.some(l=>l.state==='mismatch')){
        controller.data=await store.change(reviewed,rows=>{Object.assign(match(rows,id),entry)})
        throw Error(stale())
      }
    }
    const fresh=await preflight(desk,entry,index,ready)
    verify(fresh)
    check(fresh.quote.min>=market.quote.min,stale())
    quoteDeadline=fresh.quote.expiresAt
    const approvedAt=Date.now()
    let reserved=await store.change(reviewed,rows=>{
      const e=match(rows,id)
      if(index>0)Object.assign(e,{syncedAt:entry.syncedAt,legs:entry.legs.slice(),audit:entry.audit.slice()})
      log(e,'approved',approvedAt,index,fresh.quote)
      e.legs.push({state:'submitting',orderId:null,tx:null,approvedAt})
    })
    controller.data=reserved
    beforeWrite.recordSigned=async tx=>{
      check(signature(tx))
      reserved=await store.change(reserved,rows=>{match(rows,id).legs[index].tx=tx})
      controller.data=reserved
    }
    let result
    try{
      ready()
      signing=true
      // Keep the desk's final foreground and account check at the wallet boundary.
      result=await send(beforeExecute,consent,beforeRequest)
    }catch(e){
      // Only release a provably unsigned reservation. Adapters without a
      // wallet boundary must be treated as ambiguous on timeout.
      const rejected=(e.rejected===true||e.code===4001)&&!match(reserved.entries,id).legs[index].tx
      const unsigned=!signing||plan.walletRequested?.()===false
      controller.data=await store.change(reserved,rows=>{
        const record=match(rows,id)
        if(rejected||unsigned)record.legs.pop()
        else record.legs[index].state='unverified'
        const failure=unsigned&&e.feeChanged?'fee_changed':'preflight_failed'
        log(record,rejected?'rejected':unsigned?failure:'unverified',Date.now(),index)
      })
      throw rejected||unsigned?e:Error(unknown())
    }
    controller.data=await store.change(reserved,rows=>{
      const record=match(rows,id)
      const leg=record.legs[index]
      if(!leg.tx&&signature(result.id))leg.tx=result.id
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

// Only the invocation that reserved this exact record and has never handed it
// to the transport can undo it. Merge into the latest revision after a revoke.
async function releaseUnsent(store,id,record,observation){
  for(let attempt=0;attempt<2;attempt++){
    const data=await store.read()
    const last=match(data.entries,id)?.update?.history.at(-1)
    if(last?.status!=='pending'||last.key!==record.key||last.version!==record.version||last.at!==record.at)return
    try{
      return await store.change(data,rows=>{
        const entry=match(rows,id)
        entry.update.history.pop()
        // A late fill or a moved row must also be reflected locally. Never
        // overwrite a concurrent edit, or keep a lock for a malformed read.
        if(!attempt&&observation?.revision===data.revision)reconcile(entry,observation.orders,observation.at)
      })
    }catch(e){if(attempt)throw e}
  }
}

// Runs only with an existing authenticated session. No auth prompt, signing,
// deposit or cancellation fallback. An ambiguous PATCH is a persistent lock.
export async function updatePrice(controller,id,guard){
  const {desk,store,foreground}=controller,{wallet,jup}=desk
  let data=await store.read()
  const entry=match(data.entries,id),a=entry?.update?.grant,auth=jup?.auth
  if(!entry||!a&&!pendingEdit(entry))return data
  const account=entry.strategy.walletId
  const live=()=>{
    guard()
    check(foreground.visible&&desk.wallet===wallet&&wallet?.chain===SOL&&wallet.account===account&&
      desk.jup===jup&&auth&&jup.auth===auth&&Date.parse(auth.expiresAt)>Date.now()+60000,stale())
    wallet.valid()
  }
  live()
  let activePage
  const query=async()=>{
    let found
    activePage=null
    await syncOrders(desk,entry,live,false,(rows,past,page)=>{
      const row=rows.find(r=>r.id===entry.legs[0].orderId)
      if(row&&!past){found=row;activePage=page}
    })
    live()
    return found
  }
  if(pendingEdit(entry)){
    await query()
    return store.change(data,()=>{})
  }
  const signal=match(data.entries,a.signalId)
  check(updateCandidate(entry,signal)&&!entry.paused&&!signal.paused&&
    !data.entries.some(e=>e!==entry&&e.strategy.assetId===entry.strategy.assetId&&
      e.strategy.walletId===account&&(pendingEdit(e)||e.legs.some(l=>!l.orderId))),unknown())
  const initial=await query()
  if(!initial||entry.legs[0].state!=='open')return store.change(data,()=>{})
  // A user grant or a working swap quote cannot substitute for an explicit
  // provider/asset authorization. No public adapter currently attests this.
  const permission=await jup.pricePermission?.(initial,signal.monitor.current?.snapshot,live)
  live()
  check(permission?.eligible===true,t('未核實更新資格，僅供提醒。','Update eligibility unverified. Alerts only.'))
  const market=await preflight(desk,entry,0,live)
  let row=await query()
  check(row&&row.updatedAt===initial.updatedAt&&row.triggerPriceUsd===initial.triggerPriceUsd,stale())
  const verify=latest=>riskGuard(entry,{intent:'update',now:Date.now(),walletId:account,foreground:foreground.visible,
    signal,row,version:a.version,accessUntil:Date.parse(auth.expiresAt),permission,...market,latest})
  const record=verify()
  const beforeSend=()=>{
    live()
    const price=latestStrategyPrice(desk.getStrategyMarket?.(),entry.strategy.assetId,Date.now())
    check(price&&verify(price).key===record.key,stale())
  }
  const plan=jup.updatePlan(row,{price:record.target},beforeSend)
  live()
  data=await store.change(data,rows=>match(rows,id).update.history.push(record))
  let dispatched=false,observation
  beforeSend.onDispatch=()=>{dispatched=true}
  const reserved=async()=>{
    const saved=await store.read(),current=match(saved.entries,id)
    check(saved.revision===data.revision&&current?.update?.grant?.version===a.version&&
      !current.paused&&pendingEdit(current)?.key===record.key,stale())
    beforeSend()
  }
  beforeSend.beforeDispatch=async readActive=>{
    await reserved()
    // The previous page may have changed while queued. Never follow a moved
    // order or reuse a partial, missing, duplicate or revised observation.
    const at=Date.now()
    const result=await jup.list('trigger',false,activePage,live,readActive)
    live()
    observation={orders:result.orders,at,revision:data.revision}
    const matches=result.orders.filter(r=>r.id===a.orderId)
    check(matches.length===1&&matches[0].updatedAt===row.updatedAt,stale())
    row=matches[0]
    await reserved()
  }
  try{
    const result=await plan.send()
    live()
    check(result?.updated===true&&result.id===a.orderId,unknown())
    return await store.change(data,rows=>{pendingEdit(match(rows,id)).status='acknowledged'})
  }catch(e){
    if(dispatched)throw Error(unknown())
    await releaseUnsent(store,id,record,observation)
    throw e
  }
}
