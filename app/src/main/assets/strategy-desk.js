import {SOL,check,t,integer,mints,units} from './trade-core.js'
import {createStrategy,compile,periodAt} from './strategy.js'
import {StrategyStore,ForegroundCoordinator,newEntry,log,canArchive} from './strategy-store.js'
import {syncOrders,prepareStrategy} from './strategy-execution.js'
import {strategySummary} from './strategy-view.js'

function blank(){
  return {assetId:mints[0].id,side:'buy',template:'spot',amount:'',usd:'',pct:'',direction:'below',
    steps:[{price:'',amount:''},{price:'',amount:''}],days:'7',bps:'50',trail:'500',price:'',tp:'',sl:'',
    min:'',max:'',count:'5',interval:'1440',start:'',periodStart:null}
}
export class StrategyDesk {
  constructor(desk,call){
    this.desk=desk
    this.store=new StrategyStore(call)
    this.foreground=new ForegroundCoordinator()
    this.reset()
    let resumed=true
    const visibility=()=>this.foreground.setVisible(resumed&&!document.hidden)
    document.addEventListener('visibilitychange',visibility)
    window.onStrategyVisibility=visible=>{resumed=visible;visibility()}
    visibility()
  }
  reset(){
    this.data=null
    this.draft=blank()
    this.preview=null
  }
  summary(entry){return strategySummary(entry.strategy)}
  input(key,value,changed=false){
    if(this.desk.screen!=='strategyEdit')return
    const f=this.draft
    const step=/^(price|amount)\.(\d)$/.exec(key)
    if(step){
      f.steps[+step[2]][step[1]]=value.trim()
      return
    }
    if(typeof f[key]!=='string')return
    f[key]=value.trim()
    if(key==='template'||key==='assetId'||key==='side'){
      if(key==='template'&&['cost','oco','otoco'].includes(value))f.side=value==='otoco'?'buy':'sell'
      if(key==='side'&&['cost','oco','otoco'].includes(f.template))f.template='price'
      f.direction=f.side==='buy'?'below':'above'
      f.amount=f.usd=f.price=f.pct=f.tp=f.sl=f.min=f.max=''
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
    if(k==='strategyLoad')return desk.run(working,async()=>{
      this.data=null
      this.data=await this.store.read()
    })
    if(k==='strategyReview'||k==='strategySync'){
      if(!entry||!desk.wallet)return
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
    if(['strategySave','strategyPause','strategyRemove','strategyArchive'].includes(k))return desk.run(working,async()=>{
      this.data=await this.store.change(this.data,(rows,data)=>{
        if(k==='strategySave'){
          check(desk.screen==='strategyPreview'&&this.preview?.expiresAt>Date.now()&&rows.length<40,
            t('策略已到期或已達 40 筆上限。','Expired strategy or 40-record limit reached.'))
          rows.unshift(newEntry(this.preview,Date.now()))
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
        case 'strategyNew':
          this.draft=blank()
          desk.screen='strategyEdit'
          break
        case 'strategyAdd':
          if(this.draft.steps.length<8)this.draft.steps.push({price:'',amount:''})
          break
        case 'strategyDrop':
          if(this.draft.steps.length>2)this.draft.steps.splice(integer(id,0,this.draft.steps.length-1),1)
          break
        case 'strategyPreview':
          check(desk.screen==='strategyEdit')
          this.preview=createStrategy(this.draft,Date.now(),crypto.randomUUID(),desk.wallet?.account??null)
          desk.screen='strategyPreview'
          break
        case 'strategyOrders':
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
