import {SOL,t,mints,check,integer,ticket,units} from './trade-core.js'
import {mintInfo,solBalance,quoteSwap,triggerTerms} from './jupiter.js'
import {weights,invest,rebalance,distribute} from './basket.js'
import {positionAssets} from './basket-assets.js'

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
function batchError(e,stage,x){
  const pair=units(x.amount,x.input.d)+' '+x.input.symbol+' → '+x.output.symbol
  return Object.assign(Error(stage+' · '+pair+' · '+e.message),{status:e.status,retryAfterMs:e.retryAfterMs})
}

// The trading account is independent of tracked addresses. Never use balances,
// prices or issuer display multipliers from the dashboard to size an order.
export async function buildBatch(api,wallet,draft,progress=()=>{}){
  const {rows,mode,bps,count,interval,start}=draft
  check(wallet&&wallet.chain===SOL&&Object.hasOwn(strategies(),mode))
  wallet.valid()
  weights(rows)
  integer(bps,1,500)
  const form=mode==='dca'?{mode,bps,count,interval,start}:{mode:'market',bps}
  const plan=mode==='rebalance'?null:splitBudget(draft)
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
  for(const [index,token] of assets.entries()){
    const asset={...token}
    let valuation
    try{
      progress(t('核對資產','Checking assets'),index+1,assets.length,asset.symbol)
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
      holdings.push({asset,balance,value})
    }catch(e){
      if(valuation)throw batchError(e,t('持倉估值','Holding valuation'),valuation)
      throw Error(asset.symbol+' · '+e.message)
    }
  }
  const batch=plan||rebalance(rows,holdings)
  // A nonzero balance can have a sell route but no buy route, and a
  // zero-balance target has no valuation quote at all. Check the actual
  // direction and size of every swap before offering the first signature.
  if(mode!=='dca')for(const [i,leg] of batch.legs.entries()){
    progress(t('試算交易','Checking routes'),i+1,batch.legs.length,leg.asset.symbol)
    const x=ticket(order(leg,form))
    try{
      const {out}=await quoteSwap(api,x)
      wallet.valid()
      leg.estimate=units(out,x.output.d)+' '+x.output.symbol
    }catch(e){throw batchError(e,t('試算交易','Checking routes'),x)}
  }
  return {...batch,wallet,initial,mode,form,name:draft.name,rows,created:Date.now()}
}
export function nextLeg(batch){
  return batch.legs.find(leg=>!leg.skipped&&(!leg.receipt||leg.receipt.pending||leg.receipt.failed||leg.receipt.unverified))
}

// Only confirmed sales unlock buys. Cap them at the reviewed minima, even
// if the wallet holds unrelated USDC. Keep excess proceeds in the wallet.
export function capPurchases(batch){
  if(batch.mode!=='rebalance'||batch.capped||!batch.legs.length)return
  const sells=batch.legs.filter(l=>l.side==='sell')
  if(sells.some(l=>!l.receipt||l.receipt.pending||l.receipt.failed))return
  const buys=batch.legs.filter(l=>l.side==='buy')
  const minimum=sum(sells.map(l=>l.minimum))
  const planned=sum(buys.map(l=>l.amount))
  if(minimum<planned){
    const amounts=distribute(minimum,buys.map(l=>l.amount))
    buys.forEach((leg,i)=>{
      if(leg.amount!==amounts[i])delete leg.estimate
      leg.amount=amounts[i]
      leg.skipped=!leg.amount
    })
  }
  batch.capped=true
}

export async function nextOrder(api,batch,wallet){
  const leg=nextLeg(batch)
  check(wallet===batch.wallet&&leg&&!leg.receipt&&!batch.stopped)
  wallet.valid()
  check(Date.now()-batch.created<15*60000,t('批次預覽已過期，請核對已完成的交易後重新計算。','Batch preview expired. Check completed orders before recalculating.'))
  if(leg.side==='buy'){
    check(batch.mode!=='rebalance'||batch.capped)
    const available=await solBalance(api,wallet.account,cash)
    wallet.valid()
    const needed=sum(batch.legs.filter(l=>l.side==='buy'&&!l.receipt).map(l=>l.amount))
    const reserve=batch.mode==='rebalance'?batch.initial:0n
    check(leg.amount>0n&&available>=reserve+needed,t('USDC 尚未到帳或不足，請核對餘額與交易紀錄。','USDC missing or insufficient. Check the balance and transaction history.'))
  }
  return order(leg,batch.form)
}
