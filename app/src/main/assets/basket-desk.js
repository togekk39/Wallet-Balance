import {appendAsset,basketAsset,hasMint,positionAssets,positionKey,tokenCount,tracked} from './basket-assets.js'
import {SOL,mints,t,units,check} from './trade-core.js'
import {weights,distribute} from './basket.js'
import {loadBaskets,saveBaskets,encodeBasket,decodeBasket} from './basket-store.js'
import {call} from './bridge.js'
import {SkippedOrders,skippedIntents} from './skipped-orders.js'
import {buildBatch,strategies,skipUnavailable,skippable,nextLeg,reviewGroups} from './basket-orders.js'
import {refreshBasket} from './basket-view.js'

const defaults=()=>({mode:'invest',amount:'',count:'4',interval:'10080',start:'',bps:'50'})
const blank=()=>({preset:'blank',rows:[]})
const example=()=>({preset:'example',rows:[0,4,3].map((index,i)=>({asset:mints[index],weight:['50','30','20'][i]}))})
const copy=({name,rows})=>({name,rows:rows.map(row=>({
  ...row,asset:{...row.asset},...(row.others?{others:row.others.map(a=>({...a}))}:{})
}))})

export class BasketDesk {
  constructor(desk){
    this.desk=desk
    this.queue=new SkippedOrders(call)
    this.reset()
  }
  reset(){
    this.saved=[]
    this.skipped=[]
    this.paste=this.shared=this.saveName=''
    this.pending=null
    const first=this.desk.getPortfolios()[0]
    this.use(first?tracked(first):example())
  }
  useTracked(group){this.use(tracked(group))}
  use(source){
    this.routes=null
    this.draft={...defaults(),...copy(source),omitted:source.omitted||[]}
    if(source.preset)this.draft.preset=source.preset
    this.translate()
    this.desk.screen=''
    this.paste=this.shared=''
    this.pending=null
  }
  translate(){
    if(this.draft.preset==='example')this.draft.name=t('範例組合','Sample portfolio')
    if(this.draft.preset==='blank')this.draft.name=t('新投資組合','New portfolio')
  }
  input(k,value){
    const {draft,desk}=this
    if(k==='basketName')this.saveName=value
    else if(k==='basketPaste')this.paste=value
    else if(!desk.screen){
      if(k.startsWith('weight:')){
        const row=draft.rows[Number(k.slice(7))]
        row.weight=value.trim()
        if(row.weight){
          delete row.conflict
          document.querySelector('#conflict'+k.slice(7))?.remove()
        }
      }
      else {
        const key={basketAmount:'amount',basketCount:'count',basketStart:'start',basketBps:'bps'}[k]
        if(!key)return
        draft[key]=value.trim()
      }
      if(desk.error){
        desk.error=''
        document.querySelector('.desk .deskError')?.remove()
      }
      refreshBasket(draft)
    }
  }
  add(asset){
    const {rows}=this.draft
    check(tokenCount(rows)<12&&asset&&asset.id!==mints[1].id&&!hasMint(rows,asset.id))
    const local=this.desk.getAssets().find(a=>a.chain==='solana'&&a.mint===asset.id)
    appendAsset(rows,basketAsset(asset,local?.instrument),rows.length?'':'100')
    this.desk.screen=''
  }
  async saveSkipped(wallet,draft,items){
    const s=this.desk
    wallet.valid()
    await this.queue.save(skippedIntents(wallet,draft,items))
    wallet.valid()
    check(wallet===s.wallet)
    s.notice=t('已存到「待重試」，下次可重新核對。','Saved to Skipped orders for later review.')
  }
  async calculate(excluded=new Set(),f=this.draft,entry,retry){
    const s=this.desk,wallet=s.wallet
    wallet.valid()
    if(entry)check(entry.account===wallet.account&&!entry.locked)
    const previous=this.routes
    const announced=new Set()
    const onQuote=retry?.manual?x=>{
      const recovered=previous?.missing.some(({order})=>order.base.id===x.base.id&&order.buy===x.buy)
      const saved=!previous&&(entry?.mode==='invest'||entry?.targets?.includes(positionKey(x.base)))
      if((!recovered&&!saved)||s.wallet!==wallet||this.routes!==previous||announced.has(x.base.id))return
      announced.add(x.base.id)
      s.retry.success('quote',x.base)
    }:undefined
    let batch
    try{
      batch=await buildBatch(retry?.read||s.api,wallet,{...f,...copy(f)},(label,i,n,symbol)=>{
        const el=document.querySelector('.deskWait')
        if(el)el.textContent=label+' '+i+' / '+n+' · '+symbol
      },excluded,onQuote)
    }catch(e){
      if(!e.missingRoutes)throw e
      retry?.guard?.()
      wallet.valid()
      check(wallet===s.wallet&&this.routes===previous)
      this.routes={wallet,excluded,draft:f,entry,missing:e.missingRoutes,selected:new Set(e.missingRoutes.map(m=>m.key))}
      s.screen='basketRoutes'
      return
    }
    retry?.guard?.()
    wallet.valid()
    check(wallet===s.wallet&&this.routes===previous)
    this.routes=null
    batch.source=f
    batch.retryEntry=entry
    if(entry?.minimum)batch.legs[0].routeFloor=BigInt(entry.minimum)
    s.batch=batch
    s.screen='batch'
    if(retry?.manual&&nextLeg(batch)){
      batch.autoReview=true
      await s.prepareLeg()
    }
  }
  async action(k,v){
    const s=this.desk,f=this.draft,{rows}=f
    if(!s.sol||s.section!=='basket')return
    const working=t('正在核對資料…','Verifying details…')
    switch(k){
      case 'basketMode':
        if(!Object.hasOwn(strategies(),v)||f.mode===v)return
        f.mode=v
        f.amount=''
        break
      case 'basketRemove':rows.splice(Number(v),1);break
      case 'basketBuy':case 'basketExclude':{
        const [index,id]=v.split(':')
        const row=rows[index],members=positionAssets(row)
        const selected=members.find(a=>a.id===id)
        check(selected&&members.length>1)
        const rest=members.filter(a=>a!==selected)
        row.asset=k==='basketBuy'?selected:rest.shift()
        if(rest.length)row.others=rest
        else delete row.others
        break
      }
      case 'basketEqual':{
        if(!rows.length)return
        const ratios=distribute(10000n,rows.map(()=>1n))
        rows.forEach((r,i)=>{r.weight=units(ratios[i],2);delete r.conflict})
        break
      }
      case 'basketPeriod':f.interval=v;break
      case 'basketNew':this.use(blank());break
      case 'basketTracked':this.use(tracked(s.getPortfolios()[Number(v)]));break
      case 'basketLoad':this.use(this.saved[Number(v)]);break
      case 'basketLibrary':return s.run(working,async()=>{
        this.saved=[]
        s.screen='basketLibrary'
        this.saved=await loadBaskets()
      })
      case 'basketSave':this.saveName=f.name.slice(0,32);s.screen='basketSave';break
      case 'basketStore':case 'basketReplace':return s.run(working,async()=>{
        const name=this.saveName.trim(),item={name,rows}
        const saved=await loadBaskets(),index=saved.findIndex(a=>a.name===name)
        if(index>=0&&k!=='basketReplace'){s.screen='basketReplace';return}
        if(index<0)saved.push(item)
        else saved[index]=item
        this.saved=await saveBaskets(saved)
        delete f.preset
        f.name=name
        s.screen=''
        s.notice=t('已在此裝置儲存配置。','Allocation saved on this device.')
      })
      case 'basketDelete':this.pending=this.saved[Number(v)];s.screen='basketDelete';break
      case 'basketErase':return s.run(working,async()=>{
        const saved=await loadBaskets()
        this.saved=await saveBaskets(saved.filter(a=>a.name!==this.pending.name))
        this.pending=null
        s.screen='basketLibrary'
      })
      case 'basketShare':
        this.shared=encodeBasket(f)
        s.screen='basketShare'
        break
      case 'basketCopy':
        try{await navigator.clipboard.writeText(this.shared);s.notice=t('已複製配置。','Allocation copied.')}
        catch{throw Error(t('請長按文字手動複製。','Touch and hold to copy the text.'))}
        break
      case 'basketPaste':this.paste='';s.screen='basketPaste';break
      case 'basketRead':this.pending=decodeBasket(this.paste);s.screen='basketImport';break
      case 'basketImport':this.use(this.pending);break
      case 'basketSkipped':case 'basketRetrySaved':case 'basketDeleteSaved':case 'basketEraseSaved':{
        const wallet=s.wallet
        if(!wallet)return s.run(working,()=>s.connect(SOL))
        if(s.batch||this.routes)return
        wallet.valid()
        const item=this.skipped.find(row=>row.account===wallet.account&&row.id===v)
        if(k==='basketDeleteSaved'){
          check(s.screen==='basketSkipped'&&item)
          this.pending=item
          s.screen='basketDeleteSaved'
          break
        }
        return s.run(working,async()=>{
          if(k==='basketEraseSaved'){
            check(s.screen==='basketDeleteSaved'&&item&&item===this.pending)
            await this.queue.change(item,'remove')
            this.pending=null
          }
          const list=await this.queue.list(wallet.account)
          wallet.valid()
          check(wallet===s.wallet)
          this.skipped=list
          if(k==='basketRetrySaved'){
            check(s.screen==='basketSkipped'&&item&&!item.locked)
            const entry=list.find(r=>r.id===v)
            check(entry&&JSON.stringify(entry)===JSON.stringify(item),t('清單已變更，請重新核對。','List changed. Review again.'))
            return this.calculate(new Set(),entry,entry,{manual:true})
          }
          s.screen='basketSkipped'
        })
      }
      case 'basketPreview':
        if(s.screen||s.batch)return
        weights(rows)
        if(!s.wallet)return s.run(working,()=>s.connect(SOL))
        return s.run(t('正在核對組合報價…','Checking portfolio quotes…'),()=>this.calculate())
      case 'basketToggleSkip':case 'basketSkipRoutes':case 'basketRetryRoutes':{
        if(s.screen!=='basketRoutes'||!this.routes||s.batch)return
        const {wallet,excluded,missing,selected,draft,entry}=this.routes
        check(wallet===s.wallet)
        wallet.valid()
        if(k==='basketRetryRoutes'){
          return s.run(working,()=>this.calculate(excluded,draft,entry,{manual:true}))
        }
        if(k==='basketSkipRoutes'){
          check(selected.size>0)
          return s.run(working,async()=>{
            const items=missing.filter(m=>selected.has(m.key)).map(m=>({
              asset:m.asset,side:m.order.buy?'buy':'sell',amount:m.order.amount
            }))
            if(entry?.mode!=='invest')await this.saveSkipped(wallet,draft,items)
            if(selected.size+excluded.size===draft.rows.length){
              this.routes=null
              s.screen=''
              s.notice=t('已全部略過並存到「待重試」，沒有送出交易。','All skipped and saved. No trades submitted.')
              return
            }
            const updated=entry&&(await this.queue.list(wallet.account)).find(row=>row.id===entry.id)
            wallet.valid()
            check(s.wallet===wallet&&(!entry||updated))
            return this.calculate(new Set([...excluded,...selected]),draft,updated)
          })
        }
        const item=missing.find(m=>m.asset.id===v)
        check(item)
        if(selected.has(item.key))selected.delete(item.key)
        else selected.add(item.key)
        return s.paint()
      }
      case 'basketPickSkip':{
        const {batch,wallet,screen,plan}=s
        if(!batch||!['batch','review'].includes(screen))return
        const leg=nextLeg(batch)
        check(leg&&(screen==='batch'?!plan:plan?.leg===leg))
        const key=positionKey(leg.asset)
        skippable(batch,wallet,new Set([key]))
        batch.selection=new Set(leg.unavailable||plan?[key]:[])
        s.plan=null
        s.screen='basketSkipReview'
        return s.paint(true)
      }
      case 'basketSelectLeg':{
        if(s.screen!=='basketSkipReview'||!s.batch||s.plan)return
        const {selection}=s.batch
        const group=[...reviewGroups(s.batch).values()].find(items=>items[0].asset.id===v)
        check(group)
        const key=positionKey(group[0].asset)
        if(selection.has(key))selection.delete(key)
        else selection.add(key)
        return s.paint()
      }
      case 'basketSaveSelection':case 'basketSkipLeg':{
        const multi=k==='basketSaveSelection'
        if(s.screen!==(multi?'basketSkipReview':'batch')||!s.batch||s.plan)return
        const selection=multi?new Set(s.batch.selection):v
        return s.run(working,async()=>{
          const {batch,wallet}=s
          const items=skippable(batch,wallet,selection)
          await this.saveSkipped(wallet,batch.source,items)
          if(batch.retryEntry){
            const latest=await this.queue.list(wallet.account)
            const entry=latest.find(row=>row.id===batch.retryEntry.id)
            check(entry&&!entry.locked)
            batch.retryEntry=entry
          }
          check(batch===s.batch&&wallet===s.wallet)
          skipUnavailable(batch,wallet,selection)
          delete batch.selection
          s.screen='batch'
        })
      }
      case 'basketNext':
        if(s.screen!=='batch')return
        return s.run(working,()=>s.prepareLeg())
    }
    s.paint(!['basketRemove','basketBuy','basketExclude','basketEqual','basketPeriod','basketMode'].includes(k))
  }
}
