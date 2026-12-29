import {check,SOL,t,ticket} from './trade-core.js'
import {quoteSwap} from './jupiter.js'
import {nextLeg,nextOrder,restoreDeferred} from './basket-orders.js'
import {sameSkippedOrder} from './skipped-orders.js'

let serial=0

export const retryable=e=>e.status!==401&&e.status!==403&&
  (e.missingQuote||e.orderUnavailable||e.simulationFailed||e.quoteExpired||e.retryAfterMs>0||
    e.status===408||e.status===429||e.status>=500||e.status===0)

export function readOnly(s,guard){
  return async(service,path,body)=>{
    guard()
    check(service==='jup'&&path.startsWith('/swap/v2/order?')&&body===undefined||
      service==='solana'&&path==='/'&&['getBalance','getAccountInfo','getTokenAccountsByOwner','getFeeForMessage','simulateTransaction'].includes(body?.method))
    const result=await s.api(service,path,body,undefined,false,guard)
    guard()
    return result
  }
}

// Android drives the clock even when the trade tab is hidden. Preparation
// ends at the unsigned review. No timer or notification invokes a wallet.
export class BasketRetry {
  constructor(desk,bridge,now=Date.now){
    this.desk=desk
    this.bridge=bridge
    this.now=now
    this.job=null
    this.watch=null
    this.results=[]
    this.unread=0
  }
  success(stage,asset,job,slot){
    const s=this.desk
    const label=asset?.symbol?asset.symbol+' · ':''
    this.notice=label+(slot!=null?t('已重新取單並通過模擬，請回到交易頁簽署。','Swap ready. Return to Trade to review and sign.'):stage==='quote'?
      job?.single?t('已取得試算報價，請查看。','Indicative quote ready for review.'):
      t('已取得報價，繼續核對中。','Quote available. Continuing checks.'):
      t('模擬已通過，請確認並簽署。尚未送單。','Simulation passed. Review and sign. No order submitted.'))
    if(slot==null)s.notice=this.notice
    const symbol=asset?.symbol
    this.results=this.results.filter(row=>row.stage!==stage||row.symbol!==symbol||row.slot!==slot)
    this.results.unshift({stage,symbol,at:this.now(),slot})
    this.unread=s.active?.()?0:Math.min(this.unread+1,this.results.length)
    s.notifyRetry?.(this.notice)
    // No amounts, assets, account or transaction data cross this bridge.
    this.bridge('tradeRetrySuccess',JSON.stringify({id:this.clock,stage})).catch(()=>{})
  }
  dismiss(){
    if(!this.results.length)return
    this.results=this.results.filter(result=>result.slot!=null&&this.watch?.items.some(i=>i.slot===result.slot))
    this.unread=Math.min(this.unread,this.results.length)
    if(this.desk.notice===this.notice)this.desk.notice=''
    this.desk.notifyRetry?.('',this.notice)
    this.notice=''
    if(!this.results.length)this.bridge('tradeRetryClear','{}').catch(()=>{})
  }
  // Skipped orders share one native timer with the optional manual check,
  // but never occupy its blocking UI or replace the currently reviewed leg.
  async startClock(){
    const id=this.clock||this.now()+'-'+(++serial)
    if(this.watch)this.watch.id=id
    if(this.job)this.job.id=id
    if(this.clock)return
    this.clock=id
    this.paused=false
    try{
      check(await this.bridge('tradeRetryStart',JSON.stringify({id}))==='ok')
    }catch{await this.event(id,'startup')}
  }
  releaseClock(ready){
    if(!this.clock||this.job||this.watch?.items.some(item=>!item.review))return
    const id=this.clock
    this.clock=undefined
    if(this.watch)this.watch.id=undefined
    this.bridge('tradeRetryStop',JSON.stringify({id,ready})).catch(()=>{})
  }
  async defer(batch,legs,entry,retryAfterMs=0){
    const now=this.now()
    const watch=this.watch??={batch,wallet:batch.wallet,account:batch.account,items:[],busy:false}
    check(watch.batch===batch)
    for(const item of watch.items)if(item.entry.id===entry.id)item.entry=entry
    for(const leg of legs){
      if(!watch.items.some(i=>i.leg===leg))watch.items.push({leg,entry,slot:batch.legs.indexOf(leg),
        mint:leg.asset.id,amount:leg.amount,side:leg.side,waitUntil:now+retryAfterMs})
    }
    delete batch.retryNote
    await this.startClock()
  }
  async refreshEntry(batch){
    const watch=this.watch
    if(!watch||watch.batch!==batch)return
    const entries=await this.desk.baskets.queue.list(watch.account)
    for(const item of watch.items){
      const entry=entries.find(e=>e.id===item.entry.id)
      check(entry&&!entry.locked)
      item.entry=entry
    }
  }
  stopDeferred(reason='silent'){
    const watch=this.watch
    if(!watch)return
    this.watch=null
    this.releaseClock(false)
    this.dismiss()
    if(reason==='silent')return
    watch.batch.retryNote=reason==='startup'?t('無法啟動背景重試，已保留在「待重試」。','Could not start. Orders saved for later.'):
      t('已停止背景重試，未完成項目已保留在「待重試」。','Background checks stopped. Unfinished orders are saved.')
    this.desk.paint()
  }
  guardDeferred(watch,item){
    const s=this.desk,{batch,wallet,account}=watch
    check(this.watch===watch&&s.batch===batch&&!batch.stopped&&
      s.section==='basket'&&s.wallet===wallet&&wallet.account===account&&batch.account===account&&
      batch.wallet===wallet&&batch.form.mode==='market')
    wallet.valid()
    if(!item)return
    const {leg,entry}=item
    check(watch.items.includes(item)&&batch.legs[item.slot]===leg&&leg.skipped&&!leg.receipt&&
      leg.asset.id===item.mint&&leg.amount===item.amount&&leg.side===item.side&&
      !entry.locked&&entry.account===account&&entry.mode===batch.mode&&entry.bps===Number(batch.form.bps))
  }
  async take(slot){
    const s=this.desk,watch=this.watch
    const item=watch?.items.find(i=>i.slot===slot)
    check(item?.review)
    this.guardDeferred(watch,item)
    const {batch,account}=watch
    const current=(await s.baskets.queue.list(account)).find(row=>row.id===item.entry.id)
    this.guardDeferred(watch,item)
    check(s.active()&&s.foreground.visible&&s.screen==='batch'&&!s.plan&&
      current&&!current.locked&&sameSkippedOrder(current,item.entry),
      t('清單或帳戶已變更，請重新預覽。','Orders or account changed. Review again.'))
    restoreDeferred(batch,item.leg,current)
    watch.items.splice(watch.items.indexOf(item),1)
    if(!watch.items.length)this.stopDeferred()
    else this.dismiss()
    return item
  }
  async checkDeferred(watch){
    const s=this.desk,{batch,wallet}=watch
    if(watch.busy||s.task||this.watch!==watch)return
    try{this.guardDeferred(watch)}
    catch{return this.stopDeferred('cancel')}
    watch.busy=true
    try{
      for(const item of [...watch.items]){
        if(this.watch!==watch||s.task)return
        if(item.review||this.now()<item.waitUntil)continue
        const guard=()=>this.guardDeferred(watch,item)
        const read=readOnly(s,guard)
        try{
          guard()
          // Use a private leg so checking one delayed order cannot mutate
          // another leg's mint details, selection, display or signing plan.
          const leg={...item.leg,asset:{...item.leg.asset},skipped:false}
          const f=await nextOrder(read,{...batch,legs:[leg]},wallet)
          guard()
          f.quote={...f.quote}
          const review=await s.prepareOrder(f,undefined,undefined,{read,guard})
          guard()
          check(review[1]===wallet&&review[0].tradeAccount===watch.account&&!review[0].rfqReceiver&&
            review[0].till>this.now())
          item.review=review
          this.success('review',leg.asset,watch,item.slot)
          s.paint()
        }catch(e){
          if(this.watch!==watch)return
          if(!watch.items.includes(item))continue
          try{guard()}catch{return this.stopDeferred('cancel')}
          if(e.status===401||e.status===403)return this.stopDeferred('cancel')
          item.waitUntil=this.now()+(e.retryAfterMs||0)
          if(e.status===429||e.retryAfterMs>0)return
        }
      }
    }finally{
      watch.busy=false
      if(this.watch===watch)this.releaseClock(true)
    }
  }
  async start(){
    const s=this.desk,{wallet,batch}=s,routes=s.baskets.routes
    check(!this.job&&!s.plan&&!s.task)
    const leg=batch&&nextLeg(batch),single=s.section==='ticket'&&s.ticketRetry
    if(single){
      check(!s.screen&&!batch&&!this.watch&&s.sol&&s.f.mode==='market'&&
        (single==='quote'||single==='review'&&wallet?.chain===SOL))
      s.screen='ticketRetry'
    }else{
      check(wallet?.chain===SOL&&s.section==='basket')
      wallet.valid()
      if(routes)check(!batch&&s.screen==='basketRoutes'&&routes.wallet===wallet&&routes.missing.length)
      else check(s.screen==='batch'&&batch?.wallet===wallet&&!batch.stopped&&batch.mode!=='dca'&&leg?.unavailable&&!leg.receipt)
    }
    this.dismiss()
    this.job={wallet,account:wallet?.account,batch,leg,routes,attempts:0,waitUntil:0,quoted:new Set(),single,
      form:single&&{...s.f,base:{...s.f.base},quote:{...s.f.quote}}}
    s.error=s.notice=''
    s.paint()
    await this.startClock()
  }
  stop(reason='cancel'){
    const job=this.job
    if(!job)return
    this.job=null
    this.releaseClock(reason==='ready')
    const s=this.desk
    if(job.single){
      if(s.screen==='ticketRetry')s.screen=''
      if(reason==='ready')s.ticketRetry=null
    }
    if(reason!=='ready'&&reason!=='complete'){
      this.dismiss()
      // Stopping after a partial recovery must not preselect a recovered
      // asset for skipping. The next preview still refreshes every quote.
      if(job.routes&&job.quoted.size){
        const {routes}=job
        routes.missing=routes.missing.filter(({asset,key})=>{
          if(!job.quoted.has(asset.id))return true
          routes.selected.delete(key)
          return false
        })
      }
    }
    if(reason==='silent')return
    if(reason==='startup')s.error=t('無法啟動背景重試，請回到前景再試。','Could not start background checks. Try again in the foreground.')
    else if(reason==='complete')s.notice=t('已重新計算，目前沒有需要簽署的交易。','Recalculated. No swaps need a signature.')
    else if(reason==='cancel')s.notice=t('已停止背景重試。','Background checks stopped.')
    s.paint(reason==='ready')
  }
  async event(id,event){
    if(!id||id!==this.clock)return
    this.paused=event==='paused'
    if(this.paused)return this.desk.paint()
    if(event!=='tick'){
      this.clock=undefined
      this.stopDeferred(event)
      return this.stop(event)
    }
    const watch=this.watch
    if(watch){
      if(watch.busy||this.job?.busy)return
      await this.checkDeferred(watch)
    }
    const job=this.job,s=this.desk
    if(!job||id!==job.id)return
    if(job.busy||this.now()<job.waitUntil)return
    const {wallet,account,routes,single,form}=job
    const guard=()=>{
      const {routes,batch,leg}=job
      check(this.job===job&&s.wallet===wallet&&wallet?.account===account&&!s.plan&&s.batch===batch)
      wallet?.valid()
      if(single)return check(s.screen==='ticketRetry'&&s.section==='ticket'&&s.ticketRetry===single&&
        form.base.id===s.f.base.id&&form.quote.id===s.f.quote.id&&
        ['chain','mode','side','amount','bps'].every(k=>form[k]===s.f[k]))
      check(s.section==='basket'&&s.baskets.routes===routes)
      if(routes)check(s.screen==='basketRoutes')
      else check(s.screen==='batch'&&nextLeg(batch)===leg&&!leg.receipt&&!batch.stopped)
    }
    const read=readOnly(s,guard)
    job.busy=true
    job.attempts++
    job.detail=''
    try{
      guard()
      if(single){
        if(single==='quote'){
          await s.resolve(form.base,read)
          await s.resolve(form.quote,read)
          const quote=await quoteSwap(read,ticket(form))
          guard()
          Object.assign(s.f.base,form.base)
          Object.assign(s.f.quote,form.quote)
          s.quote=quote
        }else{
          const review=await s.prepareOrder(form,undefined,undefined,{read,guard})
          guard()
          check(review[1]===wallet&&review[0].tradeAccount===account&&!review[0].rfqReceiver&&review[0].till>this.now())
          s.review(...review)
        }
        this.success(single,form.base,job)
        return this.stop('ready')
      }
      if(routes){
        for(const {order} of routes.missing){
          try{await quoteSwap(read,order)}
          catch(e){
            if(!e.missingQuote||e.retryAfterMs>0)throw e
            if(job.quoted.delete(order.base.id))s.notice=''
            continue
          }
          guard()
          if(!job.quoted.has(order.base.id)){
            job.quoted.add(order.base.id)
            this.success('quote',order.base,job)
            s.paint()
          }
        }
        guard()
        if(job.quoted.size!==routes.missing.length)return
        // Recompute balances, quantities and the whole batch. A recovered
        // public quote alone cannot establish the next leg or its minimum.
        await s.baskets.calculate(routes.excluded,routes.draft,routes.entry,{read,guard})
        if(this.job!==job)return
        job.routes=s.baskets.routes
        job.quoted.clear()
        s.notice=''
        if(job.routes)return
        job.batch=s.batch
        job.leg=nextLeg(s.batch)
        if(!job.leg)return this.stop('complete')
        job.leg.unavailable=true
        s.paint()
      }
      // A public quote may come back before a wallet-bound order exists.
      // Keep the same native clock and advance to the next unsigned review.
      while(this.job===job){
        guard()
        try{await s.prepareLeg(undefined,{read,guard});break}
        catch(e){
          if(!e.orderUnavailable)throw e
          await s.baskets.defer(job.batch,job.leg,e,guard,job)
          if(this.job!==job)return
          job.leg=nextLeg(job.batch)
          if(!job.leg){
            this.stop('silent')
            return s.paint()
          }
        }
      }
      if(this.job!==job)return
      check(s.screen==='review'&&s.plan?.leg===job.leg&&!s.plan.rfqReceiver)
      job.batch.autoReview=true
      this.success('review',job.leg.asset,job)
      this.stop('ready')
    }catch(e){
      if(this.job!==job)return
      if(!retryable(e)){
        s.error=e.message
        return this.stop('error')
      }
      job.waitUntil=this.now()+(e.retryAfterMs||0)
      job.detail=e.message
    }finally{
      job.busy=false
      if(this.job===job)s.paint()
    }
  }
}
