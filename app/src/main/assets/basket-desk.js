import {appendAsset,basketAsset,hasMint,positionAssets,tokenCount,tracked} from './basket-assets.js'
import {appTheme} from './appearance.js'
import {SOL,mints,t,units,check} from './trade-core.js'
import {weights,distribute} from './basket.js'
import {loadBaskets,saveBaskets,encodeBasket,decodeBasket} from './basket-store.js'
import {buildBatch,strategies} from './basket-orders.js'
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
    this.reset()
  }
  reset(){
    this.saved=[]
    this.paste=this.shared=this.saveName=''
    this.pending=null
    const first=this.desk.getPortfolios()[0]
    this.use(first?tracked(first):example())
  }
  useTracked(group){this.use(tracked(group))}
  use(source){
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
        this.shared=encodeBasket(f,s.webWallet?undefined:appTheme())
        s.screen='basketShare'
        break
      case 'basketCopy':
        try{await navigator.clipboard.writeText(this.shared);s.notice=t('已複製配置。','Allocation copied.')}
        catch{throw Error(t('請長按文字手動複製。','Touch and hold to copy the text.'))}
        break
      case 'basketPaste':this.paste='';s.screen='basketPaste';break
      case 'basketRead':this.pending=decodeBasket(this.paste);s.screen='basketImport';break
      case 'basketImport':{
        const {theme}=this.pending
        this.use(this.pending)
        if(theme)s.onAppTheme?.(theme)
        break
      }
      case 'basketPreview':
        weights(rows)
        if(!s.wallet)return s.run(working,()=>s.connect(SOL))
        return s.run(f.mode==='rebalance'?t('正在查詢錢包餘額與市價…','Checking balances and swap quotes…'):working,async()=>{
          const batch=await buildBatch(s.api,s.wallet,{...f,...copy(f)},(label,i,n,symbol)=>{
            const el=document.querySelector('.deskWait')
            if(el)el.textContent=label+' '+i+' / '+n+' · '+symbol
          })
          batch.wallet.valid()
          s.batch=batch
          s.screen='batch'
        })
      case 'basketNext':
        if(s.screen!=='batch')return
        return s.run(working,()=>s.prepareLeg())
    }
    s.paint(!['basketRemove','basketBuy','basketExclude','basketEqual','basketPeriod','basketMode'].includes(k))
  }
}
