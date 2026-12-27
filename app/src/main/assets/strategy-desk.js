import {SOL,check,t,integer,mints,units} from './trade-core.js'
import {capturePrice,createStrategy,compile,periodAt} from './strategy.js'
import {StrategyStore,ForegroundCoordinator,newEntry,log,canArchive} from './strategy-store.js'
import {syncOrders,prepareStrategy,updatePrice} from './strategy-execution.js'
import {authorizeUpdate,revokeUpdate,pendingEdit,updateCandidate} from './strategy-update.js'
import {strategySummary,updateReference} from './strategy-view.js'
import {referencePrice} from './strategy-reference.js'
import {monitorKind,monitorStrategy,issue} from './strategy-monitor.js'
import {feed,refreshSaved} from './strategy-feed.js'
import {monitorFields,changeMonitor,copyMonitor,explain} from './strategy-monitor-view.js'

function blank(){
  return {...monitorFields(),assetId:mints[0].id,side:'buy',template:'spot',amount:'',usd:'',pct:'',direction:'below',
    steps:[{price:'',amount:''},{price:'',amount:''}],days:'7',bps:'50',trail:'500',price:'',tp:'',sl:'',
    min:'',max:'',count:'5',interval:'1440',start:'',periodStart:null,
    stocks:[],pending:null,reference:null,canQuote:false,refreshFailed:false}
}
export class StrategyDesk {
  constructor(desk,call){
    this.desk=desk
    this.store=new StrategyStore(call)
    this.foreground=new ForegroundCoordinator()
    this.reset()
    let resumed=true
    const visibility=()=>{
      const was=this.foreground.visible
      this.foreground.setVisible(resumed&&!document.hidden)
      if(!was&&this.foreground.visible)this.refreshActive()
    }
    document.addEventListener('visibilitychange',visibility)
    window.onStrategyVisibility=visible=>{resumed=visible;visibility()}
    visibility()
  }
  reset(){
    this.data=null
    this.draft=blank()
    this.preview=null
    this.calculation=null
  }
  refreshActive(){
    const {desk,foreground}=this
    if(!foreground.visible||desk.task)return
    return foreground.run('monitors',async guard=>{
      const initial=await this.store.read()
      const session=desk.wallet
      const connected=()=>session&&desk.wallet===session&&desk.jup?.auth&&!desk.task
      const held=initial.entries.filter(e=>pendingEdit(e)&&e.strategy.walletId===session?.account)
      for(const entry of held){
        guard()
        if(connected())await updatePrice(this,entry.strategy.id,guard).catch(()=>{})
      }
      let data=await refreshSaved(this.store,desk.getStrategyMarket,guard)
      for(const e of data.entries){
        guard()
        if(!connected()||!e.update?.grant||e.paused||e.strategy.walletId!==session.account||
            held.some(old=>old.strategy.assetId===e.strategy.assetId))continue
        try{data=await updatePrice(this,e.strategy.id,guard)}
        catch{data=await this.store.read()}
      }
      guard()
      if(!desk.task&&desk.active()&&desk.section==='strategy'&&!desk.screen&&
          data.revision>=(this.data?.revision??0)){
        this.data=data
        desk.paint()
      }
    }).catch(()=>{}) // Vault conflicts leave the current screen and trading locks untouched.
  }
  summary(entry){return strategySummary(entry.strategy)}
  async prefill(force=false){
    const {desk,draft:f}=this
    const market=desk.getStrategyMarket()
    f.stocks=market?.stocks||[]
    f.canQuote=!!market?.online
    f.refreshFailed=false
    const pending=f.pending={}
    const signal=this.foreground.controller?.signal
    const valid=()=>this.draft===f&&f.pending===pending&&desk.active()&&desk.section==='strategy'&&
      desk.screen==='strategyEdit'&&this.foreground.visible&&!signal?.aborted
    let quote
    try{
      quote=await referencePrice(market,f.assetId,valid,force)
    }catch{} // Missing prices leave manual entry available.
    if(f.pending!==pending)return
    const apply=valid()&&quote
    f.pending=null
    if(apply){
      f.reference=quote
      f.usd=quote.usd
    }else if(force&&f.usd)f.refreshFailed=true
    if(this.draft===f&&desk.active()&&desk.screen==='strategyEdit')updateReference(f,!!apply)
  }
  input(key,value,changed=false){
    if(this.desk.screen==='strategyCapture'&&['amount','side','bps'].includes(key)){
      this.fixed[key]=value.trim()
      if(changed)this.desk.paint()
      return
    }
    if(this.desk.screen==='strategyPermission'&&Object.hasOwn(this.bounds,key)){
      this.bounds[key]=value.trim()
      return
    }
    if(this.desk.screen!=='strategyEdit')return
    const f=this.draft
    if(key.startsWith('values.')&&Object.hasOwn(f.values,key.slice(7))){
      f.values[key.slice(7)]=value.trim()
      return
    }
    const step=/^(price|amount)\.(\d)$/.exec(key)
    if(step){
      f.steps[+step[2]][step[1]]=value.trim()
      return
    }
    if(typeof f[key]!=='string')return
    f[key]=value.trim()
    if(monitorKind(f.template)){
      f.reference=f.pending=null
      changeMonitor(f,key)
      if(changed)this.desk.paint()
      return
    }
    if(key==='usd'&&f.template==='spot'){
      f.reference=f.pending=null
      f.refreshFailed=false
      updateReference(f)
    }
    if(key==='pct'&&f.stocks.includes(f.assetId))updateReference(f)
    if(key==='template'||key==='assetId'||key==='side'){
      if(key==='template'&&['cost','oco','otoco'].includes(value))f.side=value==='otoco'?'buy':'sell'
      if(key==='side'&&['cost','oco','otoco'].includes(f.template))f.template='price'
      f.direction=f.side==='buy'?'below':'above'
      f.amount=f.price=f.pct=f.tp=f.sl=f.min=f.max=''
      if(key!=='side'||f.template!=='spot'){
        f.usd=''
        f.reference=f.pending=null
        if(f.template==='spot')this.prefill()
        else if(!f.assetId||f.stocks.includes(f.assetId))f.assetId=mints[0].id
      }
      f.steps=blank().steps
      f.periodStart=['week','month'].includes(f.template)?periodAt(f.template,Date.now()).start:null
    }
    if(changed)this.desk.paint()
  }
  async action(k,id){
    const desk=this.desk
    if(!desk.sol||desk.section!=='strategy')return
    const entry=this.data?.entries.find(e=>e.strategy.id===id)
    const working=t('正在核對策略…','Checking strategy…')
    if(k==='strategyPermit'||k==='strategyRevoke')return desk.run(working,async()=>{
      this.data=await this.store.change(this.data,rows=>{
        const current=rows.find(e=>e.strategy.id===id)
        if(k==='strategyRevoke')return revokeUpdate(current)
        check(desk.screen==='strategyPermission'&&this.permission.id===id&&this.foreground.visible&&
          desk.wallet?.account===current.strategy.walletId&&desk.jup?.auth&&desk.jup.pricePermission&&
          current.syncedAt&&Date.now()-current.syncedAt<60000,explain('no_permission'))
        const signal=rows.find(e=>e.strategy.id===this.permission.signalId)
        authorizeUpdate(current,signal,{...this.bounds,cooldown:integer(this.bounds.cooldown,1,60)*60000,consent:true},Date.now())
      })
      desk.screen=''
    })
    if(k==='strategyLoad')return desk.run(working,async()=>{
      this.data=null
      this.data=await this.store.read()
    })
    if(k==='strategyReview'||k==='strategySync'){
      if(!entry||entry.monitor||!desk.wallet)return
      return desk.run(working,async()=>{
        const wallet=desk.wallet
        check(wallet.chain===SOL&&(!entry.strategy.walletId||entry.strategy.walletId===wallet.account),
          t('請連結建立策略時的帳戶。','Connect the original strategy account.'))
        const review=()=>this.foreground.run('review',async guard=>{
          guard()
          wallet.valid()
          check(desk.active()&&desk.wallet===wallet)
          if(k==='strategyReview')return prepareStrategy(this,id,guard)
          const data=await this.store.read()
          const saved=data.entries.find(e=>e.strategy.id===id)
          check(saved?.strategy.walletId===wallet.account)
          await syncOrders(desk,saved,()=>{
            guard()
            wallet.valid()
            check(desk.active()&&desk.wallet===wallet&&wallet.account===saved.strategy.walletId&&desk.section==='strategy')
          },true)
          this.data=await this.store.change(data,()=>{})
        })
        return desk.auth(review)
      })
    }
    if(k==='strategyRecalculate'&&entry?.monitor&&!entry.paused)return desk.run(working,async()=>{
      this.data=await this.foreground.run('refresh:'+id,guard=>refreshSaved(this.store,desk.getStrategyMarket,guard,id))
    })
    if(k==='strategyPreview'&&desk.screen==='strategyEdit'&&monitorKind(this.draft.template)){
      return desk.run(working,async()=>{
        const f=this.draft
        const now=Date.now()
        let s
        try{s=monitorStrategy(f,now,crypto.randomUUID())}
        catch(e){throw Error(explain(issue(e)))}
        const values={...f.values}
        if(values.peerAsOf)values.peerAsOf=String(Date.parse(values.peerAsOf))
        const manual=s.conditions.source==='manual'?{values,asOf:Date.parse(f.asOf+'T00:00:00Z')}:null
        this.calculation=await this.foreground.run('preview',guard=>feed(desk.getStrategyMarket,()=>{
          guard()
          check(this.draft===f&&desk.active()&&desk.screen==='strategyEdit'&&desk.section==='strategy')
        })(s,undefined,manual))
        this.preview=s
        desk.screen='strategyPreview'
      })
    }
    if(['strategySave','strategyPause','strategyRemove','strategyArchive'].includes(k))return desk.run(working,async()=>{
      this.data=await this.store.change(this.data,(rows,data)=>{
        if(k==='strategySave'){
          check(desk.screen==='strategyPreview'&&this.preview?.expiresAt>Date.now()&&rows.length<40,
            t('策略已到期或已達 40 筆上限。','Expired strategy or 40-record limit reached.'))
          const c=this.preview.conditions
          if(monitorKind(c.kind)&&c.mode==='fixed')check(this.calculation?.current,explain('no_snapshot'))
          const run=this.preview.capture?.runId
          if(run)check(!rows.concat(data.archived||[]).some(e=>e.strategy.capture?.runId===run),
            t('本週已有這項提醒的固定單或草稿。請核對已存紀錄。','A fixed order or draft already exists for this alert this week. Check saved records.'))
          rows.unshift(newEntry(this.preview,Date.now(),monitorKind(this.preview.conditions.kind)?this.calculation:null))
        }else{
          const index=rows.findIndex(e=>e.strategy.id===id)
          const saved=rows[index]
          check(saved)
          if(k==='strategyArchive'){
            check(canArchive(saved))
            const archived=data.archived??=[]
            check(archived.length<40,t('已達 40 筆歸檔上限。','Archive is full (40 records).'))
            log(saved,'archived',Date.now())
            archived.unshift(...rows.splice(index,1))
          }else if(k==='strategyRemove'){
            check(saved.legs.length===0)
            for(const e of rows)if(e.update?.grant?.signalId===id)revokeUpdate(e)
            rows.splice(index,1)
          }else{
            saved.paused=!saved.paused
            log(saved,saved.paused?'paused':'resumed',Date.now())
          }
        }
      })
      if(k==='strategySave'){this.preview=null;this.draft=blank()}
      desk.screen=''
    })
    try{
      switch(k){
        case 'strategyCapture':
          check(entry?.monitor&&!entry.paused)
          this.fixed={id,amount:'',side:'buy',bps:'50'}
          desk.screen='strategyCapture'
          break
        case 'strategyAcceptFixed':
          check(desk.screen==='strategyCapture'&&this.fixed.id===id)
          this.preview=capturePrice(entry,{...this.fixed,acceptFixed:true},Date.now(),crypto.randomUUID(),desk.wallet?.account??null)
          desk.screen='strategyPreview'
          break
        case 'strategyBounds':{
          const [orderId,signalId]=id.split(':')
          const order=this.data.entries.find(e=>e.strategy.id===orderId)
          const signal=this.data.entries.find(e=>e.strategy.id===signalId)
          check(updateCandidate(order,signal))
          this.permission={id:orderId,signalId}
          this.bounds={min:'',max:'',stepPct:'',totalPct:'',cooldown:'5'}
          desk.screen='strategyPermission'
          break
        }
        case 'strategyCopy':{
          const stocks=desk.getStrategyMarket()?.stocks||[]
          const draft=copyMonitor(entry,stocks)
          check(!draft.assetId.startsWith('stock:')||stocks.includes(draft.assetId),explain('no_permission'))
          this.draft={...blank(),...draft}
          desk.screen='strategyEdit'
          break
        }
        case 'strategyNew':
          this.draft=blank()
          desk.screen='strategyEdit'
          this.prefill()
          break
        case 'strategyRefresh':
          if(desk.screen==='strategyEdit'&&this.draft.template==='spot'&&!this.draft.pending){
            this.prefill(true)
            updateReference(this.draft)
          }
          return
        case 'strategyAdd':
          if(this.draft.steps.length<8)this.draft.steps.push({price:'',amount:''})
          break
        case 'strategyDrop':
          if(this.draft.steps.length>2)this.draft.steps.splice(integer(id,0,this.draft.steps.length-1),1)
          break
        case 'strategyPreview':
          check(desk.screen==='strategyEdit')
          check(!this.draft.pending,t('正在查價，請稍候或手動輸入。','Looking up the price. Wait or enter it manually.'))
          this.preview=createStrategy(this.draft,Date.now(),crypto.randomUUID(),desk.wallet?.account??null)
          desk.screen='strategyPreview'
          break
        case 'strategyOrders':
          if(entry?.monitor)return
          desk.f.kind=compile(entry.strategy).orders[0].form.mode
          desk.f.history='active'
          desk.section='orders'
          desk.history=null
          break
      }
    }catch(e){desk.error=e.message}
    desk.paint(!['strategyAdd','strategyDrop'].includes(k))
  }
}
