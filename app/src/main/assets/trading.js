import {call} from './bridge.js'
import {Wallets,WalletConnectAdapter,OneKeyWalletConnectAdapter,walletError} from './wallet-session.js'
import {SolanaMobileWalletAdapter,AirGapAdapter} from './solana-wallets.js'
import {Jupiter,quoteSwap,solBalance,mintInfo,searchTokens,triggerTerms,solStatus} from './jupiter.js'
import {marketRoute,osmoOrder,osmoOrders,manageBook,transfer,prepareCosmos,spendable,cosmosStatus} from './osmosis-trade.js'
import {modes,pickerRows,tradeView} from './trade-view.js'
import {SOL,OSMO,t,check,ticket,apiBridge,jupiterLimits,qr,coins,mints,osmoAssets,solKey,raw,units,power} from './trade-core.js'

const defaults=chain=>({
  chain,base:chain===SOL?mints[0]:coins[0],quote:chain===SOL?mints[1]:coins[3],
  amount:'',side:'buy',mode:'market',bps:'50',price:'',days:'7',variant:'single',condition:'below',
  trail:'500',tp:'',sl:'',count:'5',interval:'1440',min:'',max:'',start:'',
  flow:'deposit',path:'local',fund:coins[0],fundAmount:'',recipient:'',memo:'',kind:'limit',history:'active'
})
const unique=rows=>[...new Map(rows.map(a=>[a.id,a])).values()]
const errorText=err=>err?.code===4001||err?.code===5000?t('已在錢包拒絕。','Request rejected in wallet.'):
  err instanceof Error&&!(err instanceof TypeError)?err.message.slice(0,250):t('請求失敗，請確認連線與錢包權限。','Request failed. Check connection and wallet permissions.')
const query=selector=>document.querySelector('.desk '+selector)
const receiptStatus=r=>r.updated?t('已修改委託','Order updated'):r.failed?t('交易失敗','Failed')+(r.code?' · '+r.code:''):r.pending?t('等待確認','Pending confirmation'):t('已確認','Confirmed')

export class TradingDesk {
  constructor({active,repaint,getAssets,api=apiBridge(call),sessionFactory}){
    this.active=active
    this.repaint=repaint
    this.getAssets=getAssets
    this.api=jupiterLimits(api)
    this.options={}
    this.generation=0
    this.wallets=new Wallets(()=>this.lost(),sessionFactory)
    this.sessions=this.wallets.sessions
    this.solAssets=[...mints]
    this.receipts=[]
    this.config={}
    this.reset(SOL)
    document.addEventListener('click',event=>{
      const button=event.target.closest('.desk button[data-desk]')
      if(button&&active())this.action(button.dataset.desk)
    })
    document.addEventListener('input',event=>{
      const node=event.target,k=node.dataset.field
      if(!k||!active()||this.task)return
      if(k==='search'){
        this.search=node.value
        query('#tokenResults').innerHTML=pickerRows(this)
      }else if(k==='project')this.project=node.value.trim()
      else if(this.screen==='edit'&&Object.hasOwn(this.edit,k))this.edit[k]=node.value.trim()
      else if(Object.hasOwn(this.f,k)){
        this.f[k]=node.value.trim()
        if(k==='interval')query('.deskFractions')?.querySelectorAll('button').forEach(b=>{
          b.classList.toggle('on',b.dataset.desk==='interval:'+this.f.interval)
          b.setAttribute('aria-pressed',b.classList.contains('on'))
        })
        if(k==='amount'||k==='price'){
          if(this.quote){
            this.quote=null
            query('#quoteDetails')?.remove()
            query('#deskOutput').textContent='— '+this.output.symbol
          }
          if(query('#deskLimit'))query('#deskLimit').textContent=this.limitOutput()
        }
      }
    })
    document.addEventListener('change',event=>{
      const k=event.target.dataset.choice
      if(k&&active()&&!this.task){
        this.f[k]=event.target.value
        this.history=this.quote=null
        this.paint()
      }
    })
  }
  get sol(){return this.f.chain===SOL}
  get wallet(){return this.sessions.get(this.f.chain)}
  get input(){return this.f.side==='buy'?this.f.quote:this.f.base}
  get output(){return this.f.side==='buy'?this.f.base:this.f.quote}
  reset(chain){
    this.f=defaults(chain)
    this.section='ticket'
    this.clear()
  }
  clear(){
    this.balance=this.history=this.quote=this.plan=null
    this.notice=''
    this.clearScan()
    this.screen=this.error=this.uri=''
    this.cancelRow=this.editRow=this.edit=null
    this.resume=null
  }
  lost(){
    this.generation++
    this.pairToken=null
    this.api.invalidate()
    this.wallets.abort()
    if(!this.sessions.has(SOL)){this.jup?.logout();this.jup=null}
    this.clear()
    this.receipts=[]
    this.error=t('錢包已中斷，請重新連線。','Wallet disconnected. Reconnect to continue.')
    this.paint()
  }
  disconnect(reset=true){
    this.pairToken=null
    this.wallets.disconnect()
    if(reset)this.reset(SOL)
    else this.clear()
    this.receipts=[]
    this.solAssets=[...mints]
  }
  enter(asset,orders=false){
    if(this.task)return
    if(orders){
      this.reset(OSMO)
      this.section='orders'
    }else if(asset){
      const sol=asset.chain==='solana'
      this.reset(sol?SOL:OSMO)
      if(asset.mint==='@native')return
      const a=(sol?this.solAssets:osmoAssets).find(v=>v.id===asset.mint)
      if(a)this.choose('base',a)
      else if(sol&&solKey(asset.mint))this.choose('base',{id:asset.mint,symbol:asset.symbol,stock:asset.stock,custom:true})
      else this.error=t('找不到此資產，請重新選擇。','Asset not found. Select again.')
    }
  }
  paint(top=false){
    if(!this.active())return
    this.repaint()
    if(top)window.scrollTo(0,0)
  }
  render(){
    clearTimeout(this.countdown)
    if(this.screen==='review')this.countdown=setTimeout(()=>this.tick(),0)
    return tradeView(this)
  }
  tick(){
    const remaining=query('#deskExpiry')
    if(!remaining||this.screen!=='review'||!this.plan)return
    const seconds=Math.ceil((this.plan.till-Date.now())/1000)
    if(seconds<=0){
      remaining.textContent=t('已過期，請返回重新預覽。','Expired. Go back to review again.')
      query('[data-desk="sign"]').disabled=true
      return
    }
    remaining.textContent=t('簽署剩餘時間 ','Time to sign ')+seconds+t(' 秒','s')
    this.countdown=setTimeout(()=>this.tick(),500)
  }
  back(){
    if(this.scan){this.clearScan();return true}
    if(this.task)return true
    if(!this.screen)return false
    if(this.screen==='pair'){this.pairToken=null;this.wallets.abort()}
    if(['onekey','airgap','mwa'].includes(this.screen)){this.screen='connect';this.error='';this.paint();return true}
    if(this.screen==='custom'){this.screen='settings';this.error='';this.paint();return true}
    this.screen=this.uri=this.error=''
    this.cancelRow=this.editRow=this.edit=null
    this.resume=this.plan=null
    this.paint(true)
    return true
  }
  leave(){
    if(this.scan)this.clearScan()
    if(!this.task&&this.screen){this.back();this.screen=''}
  }
  filtered(){
    const list=this.sol?this.solAssets:unique([...coins,...osmoAssets])
    const tracked=this.getAssets().filter(a=>a.chain===(this.sol?'solana':'osmosis')&&a.mint!=='@native')
    const match=this.search.toLowerCase().trim()
    const assets=tracked.map(a=>list.find(b=>b.id===a.mint)||(this.sol&&solKey(a.mint)?
      {symbol:a.symbol,id:a.mint,stock:a.stock,custom:true}:null)).filter(Boolean)
    return unique([...assets,...list]).filter(a=>a.symbol.toLowerCase().includes(match)||a.id.toLowerCase().includes(match))
  }
  choose(k,a){
    const f=this.f
    if(k==='fund'){
      f.path='local'
      f.fundAmount=f.recipient=f.memo=''
    }else if(f[k==='base'?'quote':'base'].id===a.id){
      f[k==='base'?'quote':'base']=f[k]
    }
    f[k]=a
    f.amount=f.price=f.min=f.max=f.tp=f.sl=''
    this.balance=this.quote=null
    this.screen=''
  }
  limitOutput(){
    const {amount,price,side}=this.f
    try{
      const a=raw(amount,this.input.d),p=raw(price,18)
      const n=side==='buy'?a*power(18+this.output.d)/(p*power(this.input.d)):
        a*p*power(this.output.d)/power(18+this.input.d)
      return '≈ '+units(n,this.output.d)+' '+this.output.symbol
    }catch{return '— '+this.output.symbol}
  }
  async resolve(a){
    if(!this.sol)return a
    const info=await mintInfo(this.api,a.id)
    check(a.d==null||a.d===info.d)
    Object.assign(a,info)
    return a
  }
  async settings(next){
    this.config=JSON.parse(await call('tradeConfig')||'{}')
    this.api.configure(this.config.hasKey)
    this.project=this.config.custom||''
    this.screen=next
  }
  async connect(chain){
    this.target=chain
    this.notice=''
    this.options=JSON.parse(await call('walletOptions')||'{}')
    await this.settings('connect')
  }
  clearScan(){
    if(!this.scan)return
    clearInterval(this.scan.timer)
    this.scan.reject(Error('cancel'))
    this.scan=null
  }
  scanResponse(frames,challenge){
    return new Promise((resolve,reject)=>{
      const scan=this.scan={frames,challenge,resolve,reject}
      let i=0
      this.paint()
      if(frames.length>1)scan.timer=setInterval(()=>{
        if(this.scan!==scan||document.hidden)return
        const node=query('#airCode')
        if(node)node.innerHTML=qr(frames[++i%frames.length].toUpperCase())
      },420)
    })
  }
  async readSignature(){
    const scan=this.scan
    if(!scan||scan.reading)return
    scan.reading=true
    try{scan.resolve(await call('scanSignature'))}
    catch{scan.reject(Error('cancel'))}
    finally{if(scan===this.scan){this.clearScan();this.paint()}}
  }
  pair(kind='wc',index){
    if(this.wallets.pending)return
    const target=this.target,token=this.pairToken={}
    const show=async uri=>{
      if(this.pairToken!==token)return
      this.uri=uri
      if(kind!=='qr'){
        await call(kind+'Open',uri)
        if(this.pairToken!==token)return
      }
      this.pairStatus=t('等待錢包授權','Waiting for wallet approval')
      this.paint()
    }
    const project=this.config.project
    let adapter
    if(kind==='airgap'){
      const get=k=>query('[data-field="'+k+'"]').value.trim()
      adapter=new AirGapAdapter({account:get('public'),xfp:get('xfp'),path:get('derivation')},(...a)=>this.scanResponse(...a))
      if(!adapter.isAvailable()){
        this.error=t('請核對公開地址、8 位指紋與 Solana 衍生路徑。','Check public address, 8-digit fingerprint and derivation path.')
        return this.paint()
      }
    }else if(kind==='mwa')adapter=new SolanaMobileWalletAdapter(this.options.mwa?.[index],call)
    else if(kind==='onekey')adapter=new OneKeyWalletConnectAdapter(project,show,call)
    else adapter=new WalletConnectAdapter(project,target,show,{kind:kind==='qr'?'wc':kind,call})
    this.pairKind=kind
    this.pairStatus=kind==='onekey'?t('正在開啟 OneKey…','Opening OneKey…'):
      kind==='mwa'?t('等待錢包授權','Waiting for wallet approval'):t('正在連線…','Connecting…')
    this.screen='pair'
    this.uri=''
    this.paint()
    this.wallets.connect(adapter).then(w=>{
      if(this.pairToken!==token)return
      if(target===SOL)this.jup=new Jupiter(this.api,w)
      this.api.invalidate()
      this.clear()
      this.notice=t('已連線','Connected')+' · '+w.name+' · '+(target===SOL?'Solana Mainnet':target)
    },e=>{
      if(this.pairToken!==token)return
      this.screen='connect'
      this.error=walletError(e)
    }).finally(()=>{
      if(this.pairToken!==token)return
      this.pairToken=null
      this.uri=''
      this.clearScan()
      this.paint(true)
    })
  }
  async run(title,fn){
    if(this.task)return
    this.task=title
    this.error=''
    this.paint()
    query('.deskWait')?.scrollIntoView({block:'nearest'})
    try{await fn()}
    catch(e){this.error=errorText(e)}
    finally{this.clearScan();this.task='';this.paint(true)}
  }
  auth(continuation){
    check(this.wallet?.methods.includes('solana_signMessage'),t('錢包不支援登入訊息，可改用市價或固定限價。','No message signing. Market and fixed limits remain available.'))
    if(this.jup.auth)return continuation()
    this.resume=continuation
    this.screen='auth'
  }
  review(plan,wallet,label,ids=[],side=''){
    wallet.valid()
    this.plan={...plan,wallet,label,ids,side,till:plan.till||Date.now()+60000}
    this.screen='review'
  }
  async prepareOrder(){
    const f={...this.f},wallet=this.wallet
    check(wallet)
    await this.resolve(f.base)
    await this.resolve(f.quote)
    const x=ticket(f)
    if(this.sol&&['trigger','dca'].includes(f.mode)&&!this.jup.auth){
      triggerTerms(x,f)
      wallet.valid()
      return this.auth(()=>this.prepareOrder())
    }
    const label=(x.buy?t('買入','Buy'):t('賣出','Sell'))+' '+x.base.symbol+' · '+modes()[x.mode]
    let plan
    if(this.sol){
      this.balance=await solBalance(this.api,wallet.account,x.input)
      check(this.balance>=x.amount,t('已連結錢包的可用餘額不足。','Insufficient connected wallet balance.'))
      plan=await this.jup.prepare(x,f)
    }else{
      const order=await osmoOrder(this.api,x,f.price,wallet.account)
      plan=await prepareCosmos(this.api,wallet,{...order,input:{id:x.input.id,amount:x.amount}},x.mode==='market'?20000:60000)
    }
    if(x.mode!=='market')plan.lines.unshift([t('收取資產','Receive'),x.output.symbol])
    plan.lines.unshift([t('支付','You pay'),units(x.amount,x.input.d)+' '+x.input.symbol])
    if(x.input.multiplier)plan.lines.push([t('支付折合顯示單位','Scaled input'),units(x.amount*x.input.multiplier,x.input.d+18)+' '+x.input.symbol])
    if(this.sol&&x.output.multiplier)plan.lines.push([x.output.symbol+t(' 顯示倍率',' display ratio'),units(x.output.multiplier,18)])
    if(['trigger','dca'].includes(f.mode))plan.lines.unshift([t('執行方式','Execution'),t('全額託管，成交價不保證','Custodial deposit, fill price may vary')])
    this.review(plan,wallet,label,[[x.input.symbol,x.input.id],[x.output.symbol,x.output.id]],f.side)
  }
  async prepareFunds(){
    const f=this.f,deposit=f.flow==='deposit',ibc=f.path==='ibc'
    const source=deposit?coins.find(c=>c.id===f.fund.id)?.chain:OSMO
    const wallet=this.sessions.get(source)
    check(wallet&&this.wallet)
    const receiver=deposit?this.wallet:null
    const tx=await transfer(this.api,wallet.account,f.fund,raw(f.fundAmount,f.fund.d),deposit?receiver.account:f.recipient,deposit,ibc,f.memo)
    const plan=await prepareCosmos(this.api,wallet,tx,60000,receiver)
    receiver?.valid()
    this.review(plan,wallet,deposit?t('存入','Deposit'):t('提領','Withdrawal'))
  }
  async load(page=1){
    const wallet=this.wallet
    check(wallet)
    this.history=null
    if(this.sol&&!['limit','recurring'].includes(this.f.kind)&&!this.jup.auth)return this.auth(()=>this.load(page))
    const result=this.sol?await this.jup.list(this.f.kind,this.f.history==='past',page):{orders:await osmoOrders(this.api,wallet.account)}
    wallet.valid()
    this.history={...result,page}
  }
  async manage(row,claim=false){
    const wallet=this.wallet
    check(row&&wallet)
    const plan=this.sol?await this.jup.cancel(row):
      await prepareCosmos(this.api,wallet,await manageBook(this.api,wallet.account,row,claim))
    this.review(plan,wallet,claim?t('領取成交款','Claim'):t('取消委託','Cancel order'),[],claim?'':'sell')
  }
  async sign(){
    const plan=this.plan
    check(plan&&this.screen==='review')
    this.plan=null
    this.screen=''
    this.history=this.quote=this.balance=null
    check(Date.now()<plan.till,t('報價已過期，請重新預覽。','Quote expired. Preview again.'))
    plan.wallet.valid()
    const r=await plan.send()
    if(this.sessions.get(plan.wallet.chain)!==plan.wallet)return
    this.receipts.unshift({...r,label:nameOf(r.chain)+' · '+plan.label,status:receiptStatus(r)})
    this.receipts.length=Math.min(this.receipts.length,25)
    if(this.section==='ticket'&&this.sol&&this.f.mode!=='market')this.f.kind=this.f.mode
    this.f.amount=this.f.fundAmount=''
    this.screen='result'
  }
  async action(id){
    if(id==='scan')return this.readSignature()
    if(id==='stopScan')return this.back()
    if(this.task||this.wallets.pending&&!['return','open'].includes(id))return
    this.error=this.notice=''
    const colon=id.indexOf(':'),k=colon<0?id:id.slice(0,colon),v=colon<0?'':id.slice(colon+1)
    const f=this.f,working=t('正在核對資料…','Verifying details…')
    const approving=t('等待錢包簽署，完成後請返回 Luma。','Waiting for signature. Return to Luma after signing.')
    switch(k){
      case 'return':return this.back()
      case 'chain':if(v!==f.chain)this.reset(v);break
      case 'section':this.clear();this.section=v;break
      case 'mode':case 'side':case 'history':case 'path':case 'flow':case 'interval':
        if(f[k]===v)return
        if(k==='mode'){
          // Do not carry a quote-token price into a USD trigger, or an order amount into a DCA budget.
          f.price=''
          if(f.mode==='dca'||v==='dca')f.amount=''
        }
        f[k]=v
        this.quote=this.history=null
        if(k==='side'){
          f.amount=f.price=f.tp=f.sl=''
          f.variant='single'
          f.condition=v==='buy'?'below':'above'
          this.balance=null
        }
        if(k==='flow'||k==='path')f.recipient=f.memo=f.fundAmount=''
        if(k==='mode'&&v!=='market')f.kind=v
        break
      case 'pick':this.screen='picker';this.selection=v;this.search='';this.limit=40;break
      case 'choose':this.choose(this.selection,this.filtered()[Number(v)]);break
      case 'more':this.limit+=80;return this.paint()
      case 'reverse':this.choose('base',f.quote);break
      case 'pct':if(this.balance>0n){f.amount=units(this.balance*BigInt(v)/100n,this.input.d);this.quote=null}break
      case 'remote':return this.run(working,async()=>{
        const rows=await searchTokens(this.api,this.search.trim())
        check(rows.length,t('找不到已驗證的代幣。','No verified tokens found.'))
        this.solAssets=unique([...rows,...this.solAssets])
      })
      case 'settings':return this.run(working,()=>this.settings('settings'))
      case 'custom':this.screen='custom';break
      case 'restore':case 'save':{
        const key=query('[data-field="key"]').value.trim()
        const remove=query('[data-field="removeKey"]')?.checked
        return this.run(working,async()=>{
          check(k==='restore'||/^(?:[a-f0-9]{32})?$/.test(this.project)&&/^[a-zA-Z0-9._-]{0,512}$/.test(key),t('請核對連線設定。','Check the connection settings.'))
          check(!this.sessions.size,t('請先中斷錢包再變更設定。','Disconnect wallets before changing settings.'))
          this.config=JSON.parse(await call('tradeConfig',JSON.stringify(k==='restore'?{project:'',key:''}:{project:this.project,key:remove?'':key||undefined})))
          this.api.invalidate()
          this.api.configure(this.config.hasKey)
          this.notice=k==='restore'?t('已恢復預設連線服務。','Default services restored.'):t('已儲存設定。','Settings saved.')
          this.screen=''
        })
      }
      case 'accounts':this.screen='accounts';break
      case 'disconnect':this.disconnect(false);this.notice=t('已中斷錢包連線。','Wallet disconnected.');break
      case 'switch':{
        const chain=[...this.sessions.keys()][Number(v)]
        this.wallets.drop(chain)
        return this.run(working,()=>this.connect(chain))
      }
      case 'connect':return this.run(working,()=>this.connect(f.chain))
      case 'source':return this.run(working,()=>this.connect(coins.find(c=>c.id===f.fund.id).chain))
      case 'onekey':case 'airgap':case 'mwa':this.screen=k;break
      case 'download':
        try{await call('onekeyDownload')}catch(e){this.error=walletError(e)}
        break
      case 'pair':return this.pair(v||'wc')
      case 'mobile':return this.pair('mwa',Number(v))
      case 'open':
        try{await call(this.pairKind+'Open',this.uri)}
        catch(e){this.error=walletError(e)}
        break
      case 'copy':
        try{
          await navigator.clipboard.writeText([...this.sessions.values()][Number(v)].account)
          this.notice=t('已複製地址。','Address copied.')
        }catch{this.error=t('請長按地址複製。','Long press the address to copy.')}
        break
      case 'balance':return this.run(working,async()=>{
        const wallet=this.wallet
        this.balance=null
        const input=await this.resolve(this.input)
        const n=this.sol?await solBalance(this.api,wallet.account,input):await spendable(this.api,OSMO,wallet.account,input.id)
        wallet.valid()
        this.balance=n
      })
      case 'quote':return this.run(working,async()=>{
        const epoch=this.generation
        this.quote=null
        await this.resolve(f.base)
        await this.resolve(f.quote)
        const x=ticket(f)
        const quote=await (this.sol?quoteSwap(this.api,x):marketRoute(this.api,x))
        if(this.generation===epoch)this.quote=quote
      })
      case 'authenticate':return this.run(approving,async()=>{
        const resume=this.resume
        await this.jup.authenticate()
        this.screen=''
        this.resume=null
        await resume()
      })
      case 'orders':case 'prev':case 'next':
        return this.run(working,()=>this.load(k==='orders'?1:this.history.page+(k==='next'?1:-1)))
      case 'receipt':return this.run(working,async()=>{
        const r=this.receipts[Number(v)]
        check(r?.pending)
        const result=await (r.chain===SOL?solStatus(this.api,r.id):cosmosStatus(this.api,r.chain,r.id))
        Object.assign(r,result,{status:receiptStatus(result)})
      })
      case 'edit':{
        const row=this.editRow=this.history.orders[Number(v)]
        this.edit={price:String(row.triggerPriceUsd??''),trail:String(row.trailingBps??''),bps:'',
          tp:String(row.tpPriceUsd??''),sl:String(row.slPriceUsd??'')}
        this.screen='edit'
        break
      }
      case 'amend':return this.run(working,async()=>{
        const row=this.editRow
        this.review(this.jup.updatePlan(row,this.edit),this.wallet,t('修改委託','Edit order'),
          [[t('觸發資產','Trigger mint'),row.triggerMint],[t('支付資產','Input'),row.inputMint],[t('收取資產','Output'),row.outputMint]])
      })
      case 'cancel':case 'claim':{
        const row=this.history.orders[Number(v)]
        if(this.sol&&!['limit','recurring'].includes(row.kind)){this.cancelRow=row;this.screen='cancel';break}
        return this.run(working,()=>this.manage(row,k==='claim'))
      }
      case 'initCancel':return this.run(working,()=>this.manage(this.cancelRow))
      case 'preview':return this.run(working,()=>this.section==='funds'?this.prepareFunds():this.prepareOrder())
      case 'sign':return this.run(this.plan?.update?working:approving,()=>this.sign())
    }
    this.paint(['pick','choose','accounts','cancel','edit'].includes(k))
  }
}
const nameOf=chain=>chain===SOL?'Solana':chain
