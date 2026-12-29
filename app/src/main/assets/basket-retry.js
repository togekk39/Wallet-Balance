import {check,SOL,t} from './trade-core.js'
import {quoteSwap} from './jupiter.js'
import {nextLeg,nextOrder,restoreDeferred} from './basket-orders.js'
import {sameSkippedOrder} from './skipped-orders.js'

const lifetime=15*60000
let serial=0

function readOnly(s,guard){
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
      t('已取得報價，繼續核對中。','Quote available. Continuing checks.'):
      t('模擬已通過，請確認並簽署。尚未送單。','Simulation passed. Review and sign. No order submitted.'))
    if(slot==null)s.notice=this.notice
    const symbol=asset?.symbol
    this.results=this.results.filter(row=>row.stage!==stage||row.symbol!==symbol||row.slot!==slot)
    this.results.unshift({stage,symbol,at:this.now(),slot})
    this.unread=s.active?.()?0:Math.min(this.unread+1,this.results.length)
    s.notifyRetry?.(this.notice)
    // No amounts, assets, account or transaction data cross this bridge.
    this.bridge('tradeRetrySuccess',JSON.stringify({id:job?.id||this.watch?.id,stage})).catch(()=>{})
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
  async defer(batch,legs,entry,retryAfterMs=0){
    const now=this.now()
    const existing=this.watch,job=this.job
    const watch=this.watch=existing||{id:job?.id||now+'-'+(++serial),batch,wallet:batch.wallet,account:batch.account,
      end:job?.end||batch.created+lifetime,items:[],busy:false}
    check(watch.batch===batch)
    for(const item of watch.items)if(item.entry.id===entry.id)item.entry=entry
    for(const leg of legs){
      if(!watch.items.some(i=>i.leg===leg))watch.items.push({leg,entry,slot:batch.legs.indexOf(leg),
        mint:leg.asset.id,amount:leg.amount,side:leg.side,waitUntil:now+retryAfterMs})
    }
    if(existing)return
    delete batch.retryNote
    if(job)return
    try{
      check(watch.end>now&&await this.bridge('tradeRetryStart',JSON.stringify({id:watch.id,duration:watch.end-now}))==='ok')
    }catch{
      if(this.watch===watch)this.stopDeferred('startup',true)
    }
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
  stopDeferred(reason='silent',native=false){
    const watch=this.watch
    if(!watch)return
    this.watch=null
    if(!native&&!this.job)this.bridge('tradeRetryStop',JSON.stringify({id:watch.id,ready:false})).catch(()=>{})
    this.dismiss()
    if(reason==='silent')return
    watch.batch.retryNote=reason==='startup'?t('無法啟動背景重試，已保留在「待重試」。','Could not start. Orders saved for later.'):
      reason==='timeout'?t('背景重試已到期，未完成項目已保留在「待重試」。','Background checks expired. Unfinished orders are saved.'):
      t('已停止背景重試，未完成項目已保留在「待重試」。','Background checks stopped. Unfinished orders are saved.')
    this.desk.paint()
  }
  guardDeferred(watch,item){
    const s=this.desk,{batch,wallet,account}=watch
    check(this.watch===watch&&this.now()<watch.end&&s.batch===batch&&!batch.stopped&&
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
          try{guard()}catch{return this.stopDeferred(this.now()>=watch.end?'timeout':'cancel')}
          if(e.status===401||e.status===403)return this.stopDeferred('cancel')
          item.waitUntil=this.now()+(e.retryAfterMs||0)
          if(e.status===429||e.retryAfterMs>0)return
        }
      }
    }finally{watch.busy=false}
  }
  async start(){
    const s=this.desk,{wallet,batch}=s,routes=s.baskets.routes
    check(!this.job&&wallet?.chain===SOL&&s.section==='basket'&&!s.plan&&!s.task)
    wallet.valid()
    const leg=batch&&nextLeg(batch)
    if(routes)check(!batch&&s.screen==='basketRoutes'&&routes.wallet===wallet&&routes.missing.length)
    else check(s.screen==='batch'&&batch?.wallet===wallet&&!batch.stopped&&batch.mode!=='dca'&&leg?.unavailable&&!leg.receipt)
    const now=this.now(),duration=Math.min(lifetime,(batch?.created??now)+lifetime-now)
    check(duration>0,t('批次預覽已過期，請重新計算。','Batch preview expired. Recalculate.'))
    const id=this.watch?.id||now+'-'+(++serial)
    this.dismiss()
    const job=this.job={id,wallet,account:wallet.account,batch,leg,routes,end:now+duration,attempts:0,waitUntil:0,quoted:new Set()}
    s.error=s.notice=''
    s.paint()
    if(this.watch)return
    try{
      check(await this.bridge('tradeRetryStart',JSON.stringify({id,duration}))==='ok')
    }catch{
      if(this.job===job)this.stop('startup')
    }
  }
  stop(reason='cancel',native=false){
    const job=this.job
    if(!job)return
    this.job=null
    if(!native&&!this.watch)this.bridge('tradeRetryStop',JSON.stringify({id:job.id,ready:reason==='ready'})).catch(()=>{})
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
    const s=this.desk
    if(reason==='startup')s.error=t('無法啟動背景重試，請回到前景再試。','Could not start background checks. Try again in the foreground.')
    else if(reason==='complete')s.notice=t('已重新計算，目前沒有需要簽署的交易。','Recalculated. No swaps need a signature.')
    else if(reason==='timeout')s.notice=t('背景重試時間已到，請重新預覽。','Background checks ended. Review again.')
    else if(reason==='cancel')s.notice=t('已停止背景重試。','Background checks stopped.')
    s.paint(reason==='ready')
  }
  async event(id,event){
    const watch=this.watch
    if(watch&&watch.id===id){
      if(event!=='tick'||this.now()>=watch.end){
        this.stopDeferred(event==='tick'?'timeout':event,event!=='tick')
      }else if(watch.busy||this.job?.busy)return
      else await this.checkDeferred(watch)
    }
    const job=this.job,s=this.desk
    if(!job||id!==job.id)return
    if(event!=='tick')return this.stop(event,true)
    if(this.now()>=job.end)return this.stop('timeout')
    if(job.busy||this.now()<job.waitUntil)return
    const {wallet,account,routes}=job
    const guard=()=>{
      const {routes,batch,leg}=job
      check(this.job===job&&this.now()<job.end&&s.wallet===wallet&&wallet.account===account&&
        s.section==='basket'&&!s.plan&&s.batch===batch&&s.baskets.routes===routes)
      wallet.valid()
      if(routes)check(s.screen==='basketRoutes')
      else check(s.screen==='batch'&&nextLeg(batch)===leg&&!leg.receipt&&!batch.stopped)
    }
    const read=readOnly(s,guard)
    job.busy=true
    job.attempts++
    job.detail=''
    try{
      guard()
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
      if(this.now()>=job.end)return this.stop('timeout')
      if(e.status===401||e.status===403||!(e.missingQuote||e.simulationFailed||e.retryAfterMs>0||e.status===429||e.status>=500||e.status===0)){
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
