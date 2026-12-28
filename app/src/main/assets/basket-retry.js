import {check,SOL,t,ticket} from './trade-core.js'
import {quoteSwap,probeMarket} from './jupiter.js'
import {nextLeg,nextOrder} from './basket-orders.js'

const lifetime=15*60000
let serial=0

// Android drives the clock even when the trade tab is hidden. Each tick
// may read current data, but cannot create a signing plan or call execute.
export class BasketRetry {
  constructor(desk,bridge,now=Date.now){
    this.desk=desk
    this.bridge=bridge
    this.now=now
    this.job=null
  }
  async start(){
    const s=this.desk,{wallet,batch}=s,routes=s.baskets.routes
    check(!this.job&&wallet?.chain===SOL&&s.section==='basket'&&!s.plan&&!s.task)
    wallet.valid()
    const leg=batch&&nextLeg(batch)
    if(routes)check(!batch&&!routes.ready&&s.screen==='basketRoutes'&&routes.wallet===wallet&&routes.missing.length)
    else check(s.screen==='batch'&&batch?.wallet===wallet&&!batch.stopped&&batch.mode!=='dca'&&leg?.unavailable&&!leg.receipt)
    const now=this.now(),duration=Math.min(lifetime,(batch?.created??now)+lifetime-now)
    check(duration>0,t('批次預覽已過期，請重新計算。','Batch preview expired. Recalculate.'))
    const id=now+'-'+(++serial)
    const job=this.job={id,wallet,account:wallet.account,batch,leg,routes,end:now+duration,attempts:0,waitUntil:0}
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
    if(reason==='silent')return
    const s=this.desk
    if(reason==='ready'){
      if(job.routes){
        job.routes.selected.clear()
        job.routes.ready=true
      }
      s.error=''
      s.notice=job.routes?t('已取得報價，請重新預覽整批交易。','Quotes available. Review the batch again.'):
        t('模擬已通過，請重新核對本筆。尚未簽署或送出。','Simulation passed. Review this swap again. Nothing signed or submitted.')
    }else if(reason==='startup')s.error=t('無法啟動背景重試，請回到前景再試。','Could not start background checks. Try again in the foreground.')
    else if(reason==='timeout')s.notice=t('背景重試時間已到，請重新預覽。','Background checks ended. Review again.')
    else if(reason==='cancel')s.notice=t('已停止背景重試。','Background checks stopped.')
    s.paint()
  }
  async event(id,event){
    const job=this.job,s=this.desk
    if(!job||id!==job.id)return
    if(event!=='tick')return this.stop(event,true)
    if(this.now()>=job.end)return this.stop('timeout')
    if(job.busy||this.now()<job.waitUntil)return
    const {wallet,account,routes,batch,leg}=job
    const guard=()=>{
      check(this.job===job&&this.now()<job.end&&s.wallet===wallet&&wallet.account===account&&
        s.section==='basket'&&!s.plan&&s.batch===batch&&s.baskets.routes===routes)
      wallet.valid()
      if(routes)check(s.screen==='basketRoutes')
      else check(s.screen==='batch'&&nextLeg(batch)===leg&&leg.unavailable&&!leg.receipt&&!batch.stopped)
    }
    const read=(service,path,body)=>{
      guard()
      check(service==='jup'&&path.startsWith('/swap/v2/order?')&&body===undefined||
        service==='solana'&&path==='/'&&['getTokenAccountsByOwner','getFeeForMessage','simulateTransaction'].includes(body?.method))
      return s.api(service,path,body,undefined,false,guard)
    }
    job.busy=true
    job.attempts++
    try{
      guard()
      if(routes){
        let misses=0
        for(const {order} of routes.missing){
          try{await quoteSwap(read,order)}
          catch(e){if(!e.missingQuote||e.retryAfterMs>0)throw e;misses++}
        }
        guard()
        if(misses){job.misses=misses;return}
      }else{
        const form=await nextOrder(read,batch,wallet)
        guard()
        await probeMarket(read,ticket(form),account,form.routeFloor)
        guard()
      }
      this.stop('ready')
    }catch(e){
      if(this.job!==job)return
      if(this.now()>=job.end)return this.stop('timeout')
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
