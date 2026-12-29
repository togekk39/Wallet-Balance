import {SOL,t,mints,check,integer,ticket,units,ceil} from './trade-core.js'
import {mintInfo,solBalance,quoteSwap,triggerTerms} from './jupiter.js'
import {weights,invest,rebalance,distribute} from './basket.js'
import {positionAssets,positionKey} from './basket-assets.js'

const cash=mints[1]
const sum=values=>values.reduce((a,b)=>a+b,0n)
export const strategies=()=>({invest:t('整體加碼','Invest'),dca:t('定期定額','DCA'),rebalance:t('再平衡','Rebalance')})
export function splitBudget(draft){
  const dca=draft.mode==='dca'
  if(dca)integer(draft.count,2,100000)
  return invest(draft.rows,draft.amount,dca?draft.count:'1')
}
function order(leg,form){
  const {asset,side,amount}=leg
  return {...form,chain:SOL,side,base:asset,quote:cash,amount:units(amount,side==='buy'?cash.d:asset.d)}
}

// The trading account is independent of tracked addresses. Never use balances,
// prices or issuer display multipliers from the dashboard to size an order.
export async function buildBatch(api,wallet,draft,progress=()=>{},excluded=new Set(),{onQuote,skipQuotes=false}={}){
  const {mode,bps,count,interval,start}=draft
  check(wallet&&wallet.chain===SOL&&Object.hasOwn(strategies(),mode))
  wallet.valid()
  const account=wallet.account
  const ratios=weights(draft.rows)
  check(mode!=='dca'||!excluded.size&&!skipQuotes)
  const omitted=[],remaining=[]
  let rows=draft.rows.filter(({asset},i)=>{
    if(excluded.has(positionKey(asset))){omitted.push(draft.rows[i]);return false}
    remaining.push(ratios[i])
    return true
  })
  check(rows.length,t('已略過全部資產，本次無交易。','All assets skipped. No trades.'))
  integer(bps,1,500)
  const form=mode==='dca'?{mode,bps,count,interval,start}:{mode:'market',bps}
  const plan=mode==='rebalance'?null:splitBudget(draft)
  let unspent=0n
  if(omitted.length&&plan){
    // Keep the original allocation, including rounding, for every other buy.
    plan.legs=plan.legs.filter(l=>!excluded.has(positionKey(l.asset)))
    plan.total=sum(plan.legs.map(l=>l.amount))
    unspent=plan.perRound-plan.total
    plan.perRound=plan.total
  }else if(omitted.length){
    const adjusted=distribute(10000n,remaining)
    rows=rows.map((row,i)=>({...row,weight:units(adjusted[i],2)}))
  }
  if(mode==='dca'){
    check(wallet.methods.includes('solana_signMessage'),t('定期定額需要可簽署登入訊息的錢包。','DCA requires a wallet with message signing.'))
    triggerTerms(ticket(order(plan.legs[0],form)),form)
  }
  const initial=await solBalance(api,wallet.account,cash)
  wallet.valid()
  if(plan)check(initial>=plan.total,t('USDC 不足，請確認整筆預算。','Insufficient USDC for the full budget.'))
  // Buys use the selected issuer only. Rebalancing must value every issuer,
  // including non-preferred mints the wallet might need to sell.
  const assets=plan?rows.map(row=>row.asset):rows.flatMap(positionAssets)
  const holdings=[]
  const unavailable=new Map()
  let firstFailure
  function quoteFailure(e,stage,x){
    const pair=units(x.amount,x.input.d)+' '+x.input.symbol+' → '+x.output.symbol
    const failure=Object.assign(Error(stage+' · '+pair+' · '+e.message),{status:e.status,retryAfterMs:e.retryAfterMs})
    if(!e.missingQuote||e.retryAfterMs>0)throw failure
    wallet.valid()
    const key=positionKey(x.base)
    firstFailure??=failure
    unavailable.set(key,{key,asset:x.base,stage,pair,order:x})
  }
  function requireRoutes(){
    if(firstFailure)throw Object.assign(firstFailure,{missingRoutes:[...unavailable.values()]})
  }
  for(const [index,token] of assets.entries()){
    if(unavailable.has(positionKey(token)))continue
    const asset={...token}
    let valuation
    try{
      progress(t('核對資產','Checking assets'),index+1,assets.length,asset.symbol,positionKey(asset))
      const info=await mintInfo(api,asset.id)
      wallet.valid()
      check(asset.d==null||asset.d===info.d)
      Object.assign(asset,info)
      if(plan){
        plan.legs[index].asset=asset
        continue
      }
      const balance=await solBalance(api,wallet.account,asset)
      wallet.valid()
      valuation=balance?ticket(order({side:'sell',asset,amount:balance},form)):null
      const value=valuation?(await quoteSwap(api,valuation)).out:0n
      wallet.valid()
      if(valuation)onQuote?.(valuation)
      holdings.push({asset,balance,value})
    }catch(e){
      if(valuation){
        quoteFailure(e,t('持倉估值','Holding valuation'),valuation)
        continue
      }
      throw Object.assign(Error(asset.symbol+' · '+e.message),{status:e.status,retryAfterMs:e.retryAfterMs})
    }
  }
  requireRoutes()
  const batch=plan||rebalance(rows,holdings)
  // A nonzero balance can have a sell route but no buy route, and a
  // zero-balance target has no valuation quote at all. Check the actual
  // direction and size for a full preview. When skipping indicative quotes,
  // the wallet order will be the first quote for each actual swap. Valuations
  // above are still needed to determine the rebalance sides and amounts.
  if(mode!=='dca'&&!skipQuotes)for(const [i,leg] of batch.legs.entries()){
    if(unavailable.has(positionKey(leg.asset)))continue
    progress(t('試算交易','Checking routes'),i+1,batch.legs.length,leg.asset.symbol,positionKey(leg.asset))
    const x=ticket(order(leg,form))
    try{
      const {r,out,min,scaledOut}=await quoteSwap(api,x)
      wallet.valid()
      onQuote?.(x)
      leg.previewMinimum=min
      leg.previewRouter=r.router
      leg.estimate=units(out,x.output.d)+' '+x.output.symbol
      if(scaledOut)leg.scaledEstimate=scaledOut
    }catch(e){quoteFailure(e,t('試算交易','Checking routes'),x)}
  }
  requireRoutes()
  check(wallet.account===account)
  return {...batch,wallet,account,initial,mode,form,name:draft.name,rows,omitted,unspent,created:Date.now(),
    skipQuotes,skipReview:skipQuotes}
}
export function nextLeg(batch){
  return batch.legs.find(leg=>!leg.skipped&&(!leg.receipt||leg.receipt.pending||leg.receipt.failed||leg.receipt.unverified))
}
export function currentLeg(batch,wallet){
  const leg=nextLeg(batch)
  check(wallet===batch.wallet&&wallet.account===batch.account&&leg&&!leg.receipt&&!batch.stopped)
  wallet.valid()
  check(Date.now()-batch.created<15*60000,t('批次預覽已過期，請核對已完成的交易後重新計算。','Batch preview expired. Check completed orders before recalculating.'))
  return leg
}
// Group only outstanding market legs. A previously submitted issuer stays
// in the batch even if its other issuers are selected for later review.
export function reviewGroups(batch){
  const groups=new Map()
  for(const item of batch.legs){
    if(item.skipped||item.receipt)continue
    const key=positionKey(item.asset)
    if(!groups.has(key))groups.set(key,[])
    groups.get(key).push(item)
  }
  return groups
}
export function skippable(batch,wallet,selection){
  const leg=currentLeg(batch,wallet)
  check(batch.mode!=='dca')
  const groups=reviewGroups(batch)
  if(selection instanceof Set){
    check(selection.size>0&&[...selection].every(key=>groups.has(key)))
    return [...selection].flatMap(key=>groups.get(key))
  }
  check(leg.unavailable&&leg.asset.id===selection)
  return groups.get(positionKey(leg.asset))
}
export function skipUnavailable(batch,wallet,selection){
  for(const item of skippable(batch,wallet,selection)){
    item.skipped=true
    item.userSkipped=true
    if(batch.mode==='invest'){
      batch.unspent+=item.amount
      batch.total-=item.amount
      batch.perRound=batch.total
    }
  }
  capPurchases(batch)
}

// Only confirmed sales unlock buys. Cap them at the reviewed minima, even
// if the wallet holds unrelated USDC. Keep excess proceeds in the wallet.
export function capPurchases(batch){
  if(batch.mode!=='rebalance'||batch.capped||!batch.legs.length)return
  const sells=batch.legs.filter(l=>l.side==='sell'&&!l.skipped)
  if(sells.some(l=>!l.receipt||l.receipt.pending||l.receipt.failed||l.receipt.unverified))return
  const buys=batch.legs.filter(l=>l.side==='buy')
  const minimum=sum(sells.map(l=>l.minimum))
  const planned=sum(buys.map(l=>l.amount))
  if(minimum<planned){
    const amounts=distribute(minimum,buys.map(l=>l.amount))
    buys.forEach((leg,i)=>{
      if(leg.amount!==amounts[i]){
        if(!amounts[i]&&!leg.userSkipped)leg.unfunded=leg.amount
        delete leg.estimate
        delete leg.scaledEstimate
        if(leg.previewMinimum)leg.previewMinimum=ceil(leg.previewMinimum*amounts[i],leg.amount)
      }
      leg.amount=amounts[i]
      leg.skipped=!!leg.userSkipped||!leg.amount
    })
  }
  batch.capped=true
}

// Restore only the exact deferred swap selected by the user. A previously
// skipped sale must settle before any otherwise unfunded buys become eligible.
export function restoreDeferred(batch,leg,entry){
  check(!nextLeg(batch)&&batch.legs.includes(leg)&&leg.skipped&&!leg.receipt&&
    !batch.stopped&&batch.mode===entry.mode&&batch.account===entry.account&&!entry.locked)
  leg.skipped=leg.userSkipped=false
  delete leg.noQuote
  delete leg.unavailable
  if(batch.mode==='invest'){
    batch.unspent-=leg.amount
    batch.total+=leg.amount
    batch.perRound=batch.total
    leg.retryEntry=entry
  }else{
    batch.retryEntry=entry
    if(leg.side==='sell')leg.deferredSale=true
  }
  batch.skipReview=false
  batch.autoReview=true
}

export function fundDeferredBuys(batch,leg){
  if(batch.mode!=='rebalance'||leg.side!=='sell'||!leg.deferredSale||!leg.receipt||
    leg.receipt.pending||leg.receipt.failed||leg.receipt.unverified)return
  delete leg.deferredSale
  const buys=batch.legs.filter(l=>l.unfunded&&l.skipped&&!l.userSkipped&&!l.receipt)
  if(!buys.length)return
  const amounts=distribute(leg.minimum,buys.map(l=>l.unfunded))
  buys.forEach((l,i)=>{
    if(!amounts[i])return
    l.amount=amounts[i]<l.unfunded?amounts[i]:l.unfunded
    delete l.unfunded
    l.skipped=false
  })
}

export async function nextOrder(api,batch,wallet){
  const leg=currentLeg(batch,wallet)
  if(leg.side==='buy'){
    check(batch.mode!=='rebalance'||batch.capped)
    const available=await solBalance(api,wallet.account,cash)
    wallet.valid()
    const needed=sum(batch.legs.filter(l=>l.side==='buy'&&!l.skipped&&!l.receipt).map(l=>l.amount))
    const reserve=batch.mode==='rebalance'?batch.initial:0n
    check(leg.amount>0n&&available>=reserve+needed,t('USDC 尚未到帳或不足，請核對餘額與交易紀錄。','USDC missing or insufficient. Check the balance and transaction history.'))
  }
  const form=order(leg,batch.form)
  if(leg.previewMinimum){
    form.previewMinimum=leg.previewMinimum
    form.previewRouter=leg.previewRouter
  }
  return form
}
