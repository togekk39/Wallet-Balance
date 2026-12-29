import {check,SOL,t} from './trade-core.js'
import {quoteSwap} from './jupiter.js'
import {nextLeg} from './basket-orders.js'

const lifetime=15*60000
let serial=0

// Android drives the clock even when the trade tab is hidden. Preparation
// ends at the unsigned review. No timer or notification invokes a wallet.
export class BasketRetry {
  constructor(desk,bridge,now=Date.now){
    this.desk=desk
    this.bridge=bridge
    this.now=now
    this.job=null
    this.results=[]
    this.unread=0
  }
  success(stage,asset,job){
    const s=this.desk
    const label=asset?.symbol?asset.symbol+' · ':''
    s.notice=label+(stage==='quote'?
      t('已取得報價，繼續核對中。','Quote available. Continuing checks.'):
      t('模擬已通過，請確認並簽署。尚未送單。','Simulation passed. Review and sign. No order submitted.'))
    const symbol=asset?.symbol
    this.results=this.results.filter(row=>row.stage!==stage||row.symbol!==symbol)
    this.results.unshift({stage,symbol,at:this.now()})
    this.unread=s.active?.()?0:Math.min(this.unread+1,this.results.length)
    s.notifyRetry?.(s.notice)
    // No amounts, assets, account or transaction data cross this bridge.
    this.bridge('tradeRetrySuccess',JSON.stringify({id:job?.id,stage})).catch(()=>{})
  }
  dismiss(){
    if(!this.results.length)return
    this.results=[]
    this.unread=0
    this.desk.notifyRetry?.('')
    this.bridge('tradeRetryClear','{}').catch(()=>{})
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
    const id=now+'-'+(++serial)
    this.dismiss()
    const job=this.job={id,wallet,account:wallet.account,batch,leg,routes,end:now+duration,attempts:0,waitUntil:0,quoted:new Set()}
    s.error=s.notice=''
    s.paint()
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
    if(!native)this.bridge('tradeRetryStop',JSON.stringify({id:job.id,ready:reason==='ready'})).catch(()=>{})
    if(reason!=='ready'&&reason!=='complete'){
      this.dismiss()
      // Stopping after a partial recovery must not preselect a recovered
      // asset for skipping. The next preview still refreshes every quote.
      if(job.routes&&job.quoted.size&&job.quoted.size<job.routes.missing.length){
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
    const read=async(service,path,body)=>{
      guard()
      check(service==='jup'&&path.startsWith('/swap/v2/order?')&&body===undefined||
        service==='solana'&&path==='/'&&['getBalance','getAccountInfo','getTokenAccountsByOwner','getFeeForMessage','simulateTransaction'].includes(body?.method))
      const result=await s.api(service,path,body,undefined,false,guard)
      guard()
      return result
    }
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
      guard()
      await s.prepareLeg(undefined,{read,guard})
      if(this.job!==job)return
      check(s.screen==='review'&&s.plan?.leg===job.leg&&!s.plan.rfqReceiver)
      job.batch.autoReview=true
      this.success('review',job.leg.asset,job)
      this.stop('ready')
    }catch(e){
      if(this.job!==job)return
      if(this.now()>=job.end)return this.stop('timeout')
      const {leg}=job
      if(leg&&e.routeFloor&&!leg.routeFloor)leg.routeFloor=e.routeFloor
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
