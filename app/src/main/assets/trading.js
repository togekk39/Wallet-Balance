import {stockMatches} from './stock-identity.js'
import {TradeStocks} from './trade-stocks.js'
import {hasMint} from './basket-assets.js'
import {BasketDesk} from './basket-desk.js'
import {BasketRetry,readOnly,retryable} from './basket-retry.js'
import {StrategyDesk} from './strategy-desk.js'
import {ForegroundCoordinator} from './strategy-store.js'
import {nextOrder,nextLeg,currentLeg,strategies,capPurchases,fundDeferredBuys} from './basket-orders.js'
import {call} from './bridge.js'
import {Wallets,SolanaMobileWalletAdapter,hotWallets,salmonPackages,walletRoute,walletError} from './wallet-session.js'
import {Jupiter,quoteSwap,solBalance,mintInfo,searchTokens,triggerTerms,solStatus} from './jupiter.js'
import {marketRoute,osmoOrder,osmoOrders,manageBook,transfer,prepareCosmos,spendable,cosmosStatus} from './osmosis-trade.js'
import {modes,pickerRows,tradeView} from './trade-view.js'
import {SOL,OSMO,t,check,ticket,apiBridge,jupiterLimits,coins,mints,osmoAssets,solKey,raw,units,power} from './trade-core.js'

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
const receiptStatus=r=>r.updated?t('已修改委託','Order updated'):r.failed?t('交易失敗','Failed')+(r.code?' · '+r.code:''):r.pending?t('等待確認','Pending confirmation'):
  r.unverified?t('存款已確認，排程待核對','Deposit confirmed, check schedule'):t('已確認','Confirmed')

export class TradingDesk {
  constructor({active,repaint,getAssets,getPortfolios=()=>[],getStrategyMarket=()=>null,stockMarket,onTradeConfirmed,notifyRetry,api=apiBridge(call)}){
    this.active=active
    this.notifyRetry=notifyRetry
    this.repaint=repaint
    this.getAssets=getAssets
    this.getPortfolios=getPortfolios
    this.getStrategyMarket=getStrategyMarket
    if(stockMarket)this.stocks=new TradeStocks(this,stockMarket)
    this.onTradeConfirmed=onTradeConfirmed
    this.api=jupiterLimits(api)
    this.options={}
    this.generation=0
    this.wallets=new Wallets(()=>this.lost())
    this.sessions=this.wallets.sessions
    this.solAssets=[...mints]
    this.receipts=[]
    this.config={}
    this.baskets=new BasketDesk(this)
    this.retry=new BasketRetry(this,call)
    window.onTradeRetry=(id,event)=>this.retry.event(id,event)
    // Android can pause the activity before the WebView reports it hidden.
    this.foreground=new ForegroundCoordinator()
    this.reviewEpoch=0
    let resumed=true
    const visibility=()=>{
      const wasVisible=this.foreground.visible
      this.foreground.setVisible(resumed&&!document.hidden)
      if(this.foreground.visible)queueMicrotask(()=>{
        this.refreshRetry()
        this.stocks?.mount()
        if(!wasVisible)this.strategies.refreshActive()
      })
      else{
        this.stocks?.stop()
        const accepted=this.plan?.rfqAccepted
        this.invalidateReview()
        if(accepted&&!document.hidden)this.paint()
      }
    }
    window.onStrategyVisibility=visible=>{resumed=visible;visibility()}
    visibility()
    this.strategies=new StrategyDesk(this,call)
    this.reset(SOL)
    document.addEventListener('visibilitychange',()=>{
      visibility()
      if(this.plan?.renewal)this.paint()
      if(!document.hidden&&active()&&['connect','walletInfo'].includes(this.screen)&&!this.task)
        this.action('refreshWallets')
    })
    document.addEventListener('click',event=>{
      const button=event.target.closest('.desk button[data-desk],.deskWait button[data-desk="basketInterrupt"]')
      if(button&&active())this.action(button.dataset.desk)
    })
    document.addEventListener('input',event=>{
      const node=event.target,k=node.dataset.field
      if(!k||!active()||this.task)return
      if(k.startsWith('strategy.'))return this.strategies.input(k.slice(9),node.value)
      if(k.startsWith('basket')||k.startsWith('weight:'))return this.baskets.input(k,node.value)
      if(k==='search'){
        this.search=node.value
        query('#tokenResults').innerHTML=pickerRows(this)
      }else if(this.screen==='edit'&&Object.hasOwn(this.edit,k))this.edit[k]=node.value.trim()
      else if(Object.hasOwn(this.f,k)){
        this.ticketRetry=null
        query('[data-desk="ticketRetryStart"]')?.remove()
        this.f[k]=node.value.trim()
        if(k==='interval')query('.deskFractions')?.querySelectorAll('button').forEach(b=>{
          b.classList.toggle('on',b.dataset.desk==='interval:'+this.f.interval)
          b.setAttribute('aria-pressed',b.classList.contains('on'))
        })
        if(k==='amount'||k==='price'){
          if(this.quote){
            this.quote=null
            query('#quoteDetails')?.remove()
            this.stocks?.stop()
            query('#deskOutput').textContent='— '+this.output.symbol
          }
          if(query('#deskLimit'))query('#deskLimit').textContent=this.limitOutput()
        }
      }
    })
    document.addEventListener('change',event=>{
      const k=event.target.dataset.choice
      if(k&&active()&&!this.task){
        if(k.startsWith('strategy.'))return this.strategies.input(k.slice(9),event.target.value,true)
        if(k==='basketBps')return this.baskets.input(k,event.target.value)
        this.ticketRetry=null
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
    this.section=chain===SOL?'basket':'ticket'
    this.clear()
  }
  clear(){
    this.endBatch()
    this.ticketRetry=null
    this.probeAccount=null
    this.balance=this.history=this.quote=this.plan=null
    this.notice=''
    this.screen=this.error=''
    this.cancelRow=this.editRow=this.edit=null
    this.resume=null
  }
  endBatch(){
    this.retry.stop('silent')
    this.retry.stopDeferred()
    this.retry.dismiss()
    this.baskets.routes=null
    if(this.batch&&!this.batch.retryEntry&&(this.batch.legs.some(l=>l.receipt)||this.batch.stopped))this.baskets.draft.amount=''
    this.batch=null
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
    if(reset){this.baskets.reset();this.strategies.reset();this.reset(SOL)}
    else this.clear()
    this.receipts=[]
    this.solAssets=[...mints]
  }
  enter(asset,orders=false,portfolio){
    if(this.task)return
    if(portfolio){
      this.reset(SOL)
      this.baskets.useTracked(portfolio)
    }else if(orders){
      this.reset(OSMO)
      this.section='orders'
    }else if(asset){
      const sol=asset.chain==='solana'
      this.reset(sol?SOL:OSMO)
      this.section='ticket'
      if(asset.mint==='@native')return
      const a=(sol?this.solAssets:osmoAssets).find(v=>v.id===asset.mint)
      if(a)this.choose('base',a)
      else if(sol&&solKey(asset.mint))this.choose('base',{id:asset.mint,symbol:asset.symbol,stock:asset.stock,custom:true})
      else this.error=t('找不到此資產，請重新選擇。','Asset not found. Select again.')
    }else queueMicrotask(()=>this.refreshRetry())
  }
  canRenew(plan){
    if(!plan?.renewal||plan!==this.plan||this.screen!=='review'||this.task||this.retry.job||
      !this.active()||!this.foreground.visible||document.hidden||plan.walletRequested()&&!plan.signedNotSent||
      this.wallet!==plan.wallet||plan.tradeAccount!==this.wallet.account)return false
    if(!plan.leg)return this.section==='ticket'&&!this.batch
    const batch=this.batch
    return this.section==='basket'&&batch?.wallet===this.wallet&&batch.account===plan.tradeAccount&&
      !batch.stopped&&nextLeg(batch)===plan.leg&&!plan.leg.receipt
  }
  renewalReader(token){
    return readOnly(this,()=>{
      check(this.plan?.renewing===token&&this.canRenew(this.plan))
      this.wallet.valid()
    })
  }
  async refreshRetry(manual=false){
    const {batch,plan}=this
    if(!this.canRenew(plan)||plan.renewing||plan.till>Date.now()||
      !manual&&(plan.renewBlocked||plan.renewAfter>Date.now()))return
    const token=plan.renewing={}
    const read=this.renewalReader(token)
    plan.rfqAccepted=false
    this.notice=this.error=''
    this.retry.dismiss()
    this.paint()
    try{
      // Recheck the remaining budget and request a new unsigned transaction.
      // The old preview stays visible and can be cancelled during every read.
      const f=plan.leg?await nextOrder(read,batch,this.wallet):this.f
      const review=await this.prepareOrder({...f,base:{...f.base},quote:{...f.quote},renewal:plan.renewal,renewRead:read})
      if(!this.canRenew(plan)||plan.renewing!==token)return
      this.review(...review)
      if(plan.leg)this.attachLeg(batch,plan.leg)
      this.plan.renewed=true
      this.plan.previousSignatureExpired=plan.signedNotSent||plan.previousSignatureExpired
      if(plan.renewAfter&&!this.plan.rfqReceiver)this.retry.success('review',f.base)
    }catch(e){
      if(!this.canRenew(plan)||plan.renewing!==token)return
      plan.renewBlocked=!retryable(e)
      plan.renewAfter=Date.now()+Math.max(30000,e.retryAfterMs||0)
      this.error=errorText(e)
    }finally{
      if(plan.renewing===token){
        plan.renewing=null
        this.paint()
      }
    }
  }
  paint(top=false){
    if(!this.active())return
    this.repaint()
    if(top)window.scrollTo(0,0)
  }
  render(){
    clearTimeout(this.countdown)
    this.baskets.translate()
    if(this.screen==='review')this.countdown=setTimeout(()=>this.tick(),0)
    return tradeView(this)
  }
  tick(){
    const remaining=query('#deskExpiry')
    if(!remaining||this.screen!=='review'||!this.plan)return
    const seconds=Math.ceil((this.plan.till-Date.now())/1000)
    if(seconds<=0||this.plan.renewing){
      query('[data-desk="sign"]').disabled=true
      if(!this.plan.renewal){
        remaining.textContent=t('已過期，請返回重新預覽。','Expired. Go back to review again.')
        return
      }
      const {renewAfter,renewBlocked,renewing}=this.plan
      const wait=Math.ceil((renewAfter-Date.now())/1000)
      remaining.textContent=renewBlocked?t('已保留預覽，請核對後重試。','Preview saved. Check the details and retry.'):
        wait>0&&!renewing?t('已保留預覽，'+wait+' 秒後重試。','Preview saved. Retrying in '+wait+'s.'):
        t('正在更新本筆報價並重新模擬…','Refreshing and simulating this swap…')
      if(!renewing&&!renewBlocked&&!(wait>0)&&this.canRenew(this.plan))return this.refreshRetry()
    }else{
      remaining.textContent=this.plan.renewal?t(seconds+' 秒後自動更新報價','Quote refreshes in '+seconds+'s'):
        t('簽署剩餘時間 ','Time to sign ')+seconds+t(' 秒','s')
    }
    this.countdown=setTimeout(()=>this.tick(),500)
  }
  back(){
    if(this.task)return true
    if(!this.screen)return false
    this.retry.stop('silent')
    this.retry.dismiss()
    if(this.screen==='pair'){this.pairToken=null;this.wallets.abort()}
    if(this.screen==='walletInfo'||this.screen==='probeResult'){
      this.probeAccount=null
      this.screen='connect';this.error='';this.paint();return true
    }
    if(this.screen==='custom'||this.screen==='salmonIdentity'){
      this.screen='settings'
      this.error='';this.paint();return true
    }
    if(this.screen==='batch')this.endBatch()
    if(this.screen==='basketRoutes')this.baskets.routes=null
    const previous={basketDeleteSaved:'basketSkipped',strategyPreview:this.strategies.preview?.capture?'strategyCapture':'strategyEdit',
      basketImport:'basketPaste',basketReplace:'basketSave',basketDelete:'basketLibrary',basketPaste:'basketLibrary'}
    this.screen=this.batch?'batch':previous[this.screen]||''
    this.error=this.notice=''
    this.cancelRow=this.editRow=this.edit=null
    this.resume=this.plan=null
    this.paint(true)
    return true
  }
  invalidateReview(){
    // sign() detaches the plan during its final RPC reads. A pause must
    // invalidate that tap even if we return before those reads finish.
    this.reviewEpoch++
    if(this.plan){this.plan.rfqAccepted=false;this.plan.renewing=null}
  }
  leave(){
    this.stocks?.stop()
    this.invalidateReview()
    if(this.task&&this.batch?.skipReview)this.batch.skipReview=false
    if(this.retry.job||this.retry.watch||this.plan?.renewal||this.batch?.form.mode==='market'||this.baskets.routes){
      clearTimeout(this.countdown)
      return
    }
    if(!this.task&&this.screen){this.back();this.screen='';this.endBatch()}
  }
  filtered(){
    const list=this.sol?this.solAssets:unique([...coins,...osmoAssets])
    const tracked=this.getAssets().filter(a=>a.chain===(this.sol?'solana':'osmosis')&&a.mint!=='@native')
    const match=this.search.toLowerCase().trim()
    const assets=tracked.map(a=>list.find(b=>b.id===a.mint)||(this.sol&&solKey(a.mint)?
      {symbol:a.symbol,id:a.mint,stock:a.stock,custom:true}:null)).filter(Boolean)
    const stocks=this.sol?stockMatches(this.search.trim()):[]
    return unique([...assets,...list,...stocks.filter(a=>!list.some(b=>b.id===a.id))])
      .filter(a=>this.selection!=='basket'||a.id!==mints[1].id&&!hasMint(this.baskets.draft.rows,a.id))
      .filter(a=>a.symbol.toLowerCase().replace('.','-').includes(match.replace('.','-'))||a.id.toLowerCase().includes(match))
  }
  choose(k,a){
    if(k==='basket')return this.baskets.add(a)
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
  async resolve(a,api=this.api){
    if(!this.sol)return a
    const info=await mintInfo(api,a.id)
    check(a.d==null||a.d===info.d)
    Object.assign(a,info)
    return a
  }
  async settings(next){
    this.options=JSON.parse(await call('walletOptions')||'{}')
    this.config=JSON.parse(await call('tradeConfig')||'{}')
    this.api.configure(this.config.hasKey)
    this.screen=next
  }
  async connect(chain){
    this.target=chain
    this.notice=''
    await this.settings('connect')
  }
  editSigner(kind){
    if(!Object.hasOwn(salmonPackages,kind))return
    this.identityKind=kind
    this.manualSigner=false
    this.screen='salmonIdentity'
    this.paint(true)
  }
  trustInstalled(kind){
    if(this.sessions.size||!Object.hasOwn(salmonPackages,kind)||
       !['unverified','mwa'].includes(this.options[kind]))return
    this.manualSigner=false
    return this.run(t('正在讀取簽署憑證…','Reading signing certificate…'),async()=>{
      // Android displays and rechecks the certificate. No digest or package name
      // is supplied by the page, and approval never opens the wallet.
      let result
      try{result=await call('salmonTrust',kind)}
      catch(err){
        throw Error(err.message==='changed'?
          t('憑證或安裝狀態已變更。請重新偵測並核對。','Certificate or installation changed. Check again before trusting.'):
          t('無法核對簽署憑證。請確認所選版本已安裝，再重新偵測。','Could not verify the certificate. Check that this edition is installed and try again.'))
      }
      if(result==='cancel')return
      check(result==='trusted',t('未確認信任。','Trust was not confirmed.'))
      this.options=JSON.parse(await call('walletOptions'))
      check(this.options[kind+'Fingerprint']&&this.options[kind]==='mwa',
        t('請重新偵測錢包並核對憑證。','Check the wallet and certificate again.'))
      if(this.screen==='salmonIdentity')this.screen='settings'
      this.notice=t('已信任此憑證。','Certificate trusted.')
    })
  }
  chooseWallet(kind,mode=''){
    if(this.wallets.pending||!Object.hasOwn(hotWallets,kind))return
    if(mode){
      if(this.screen!=='walletInfo'||this.pairKind!=='salmonTest'||kind!=='salmonTest')return
    }else if(this.screen!=='connect')return
    const target=this.target
    this.pairKind=kind
    if(target===SOL&&Object.hasOwn(salmonPackages,kind)&&this.options[kind]==='unverified')
      return this.trustInstalled(kind)
    if(!walletRoute(kind,this.options,target)||kind==='salmonTest'&&!mode){
      this.screen='walletInfo'
      return this.paint()
    }
    const token=this.pairToken={}
    const adapter=new SolanaMobileWalletAdapter(kind,this.options,call)
    const probe=mode==='probe'
    this.probing=probe
    this.pairStatus=probe?t('等待 Devnet 授權','Waiting for Devnet approval'):t('等待錢包授權','Waiting for wallet approval')
    this.screen='pair'

    this.paint()
    this.wallets.connect(adapter,{probe}).then(w=>{
      if(this.pairToken!==token)return
      if(probe){
        this.probeAccount=w
        this.screen='probeResult'
        return
      }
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
      this.paint(true)
    })
  }
  async run(title,fn,stage){
    if(this.task)return
    this.task=title
    this.error=''
    this.paint()
    query('.deskWait')?.scrollIntoView({block:'nearest'})
    try{await fn()}
    catch(e){
      if(stage&&retryable(e)&&this.sol&&this.section==='ticket'&&!this.screen&&this.f.mode==='market')
        this.ticketRetry=stage
      this.error=errorText(e)
    }
    finally{this.task='';this.baskets.finishCheck();this.paint(true)}
  }
  auth(continuation){
    check(this.config.hasKey===true,t('Trigger V2 需要 Jupiter API key。請先中斷錢包，再至進階設定加入個人金鑰。',
      'Trigger V2 requires a Jupiter API key. Disconnect the wallet and add your key in Advanced settings.'))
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
  async prepareLeg({offer,directGuard}={},retry){
    const batch=this.batch
    const leg=nextLeg(batch)
    const step=this.baskets.checking({batch,leg})
    const resuming=!!(retry||leg?.unavailable||batch.autoReview&&!directGuard)
    const f=await nextOrder(retry?.read||this.api,batch,this.wallet)
    retry?.guard()
    check(this.batch===batch&&!step?.skip)
    const guard=()=>{
      directGuard?.()
      check(step&&this.baskets.step===step&&!step.skip&&this.batch===batch&&
        this.screen==='batch'&&!this.plan&&currentLeg(batch,this.wallet)===leg)
    }
    if(directGuard)f.direct={guard}
    if(resuming&&!(directGuard&&leg.noQuote))f.recheck=true
    try{
      const review=await this.prepareOrder(f,undefined,offer,retry)
      if(retry){
        retry.guard()
        this.review(...review)
      }
    }
    catch(e){
      if(retry)retry.guard()
      if(f.mode==='market'&&retryable(e)){
        leg.unavailable=true
        leg.noQuote=!!e.orderUnavailable
        if(leg.noQuote&&!retry&&!offer&&step){
          await this.baskets.defer(batch,leg,e,guard)
          if(!directGuard&&this.batch===batch&&nextLeg(batch)){
            this.task=nextLeg(batch).asset.symbol+' · '+t('正在準備下一筆…','Preparing the next swap…')
            return this.prepareLeg()
          }
          return
        }
      }
      throw e
    }
    check(!step?.skip)
    if(this.screen!=='review')return
    this.attachLeg(batch,leg)
    if(directGuard&&resuming&&!this.plan.rfqReceiver){
      this.plan.requoted=true
      this.retry.success('quote',leg.asset)
    }else if(!retry&&resuming&&!this.plan.rfqReceiver){
      batch.autoReview=true
      this.retry.success('review',leg.asset)
    }
  }
  attachLeg(batch,leg){
    this.plan.leg=leg
    delete leg.unavailable
    delete leg.noQuote
    if(this.plan.rfqReceiver){
      batch.skipReview=false
      leg.unavailable=true
    }
    this.plan.label=strategies()[batch.mode]+' · '+(batch.legs.indexOf(leg)+1)+'/'+batch.legs.length+' · '+this.plan.label
    this.plan.lines.unshift([t('投資組合','Portfolio'),batch.name])
  }
  async prepareOrder(form=this.f,guard,offer,retry){
    const f={...form},wallet=this.wallet
    check(wallet)
    if(retry)check(this.sol&&f.mode==='market'&&!guard&&!offer)
    // Strategy review has just checked both mints and the full remaining budget.
    const read=f.renewRead||retry?.read
    if(!guard){
      await this.resolve(f.base,read)
      await this.resolve(f.quote,read)
    }
    const x=ticket(f)
    if(this.sol&&['trigger','dca'].includes(f.mode)&&!this.jup.auth){
      check(!guard)
      triggerTerms(x,f)
      wallet.valid()
      return this.auth(()=>this.batch?this.prepareLeg():this.prepareOrder())
    }
    const label=(x.buy?t('買入','Buy'):t('賣出','Sell'))+' '+x.base.symbol+' · '+modes()[x.mode]
    let plan
    if(guard){
      guard()
      check(this.sol&&['trigger','dca'].includes(f.mode))
      plan=await this.jup.prepare(x,f,guard)
      guard()
    }else if(this.sol){
      const balance=await solBalance(read||this.api,wallet.account,x.input)
      wallet.valid()
      const reserve=this.batch?.mode==='rebalance'&&x.buy?this.batch.initial:0n
      if(!this.batch&&!read)this.balance=balance
      check(balance>=x.amount+reserve,t('已連結錢包的可用餘額不足。','Insufficient connected wallet balance.'))
      const quoted=this.quote?.r
      if(!this.batch&&x.mode==='market'&&quoted?.inputMint===x.input.id&&
        quoted.outputMint===x.output.id&&quoted.inAmount===String(x.amount)){
        f.previewMinimum=this.quote.min
        f.previewRouter=quoted.router
      }
      plan=await this.jup.prepare(x,f,undefined,offer,retry?.read)
    }else{
      const order=await osmoOrder(this.api,x,f.price,wallet.account)
      plan=await prepareCosmos(this.api,wallet,{...order,input:{id:x.input.id,amount:x.amount}},x.mode==='market'?20000:60000)
    }
    if(x.mode!=='market')plan.lines.unshift([t('收取資產','Receive'),x.output.symbol])
    plan.lines.unshift([t('支付','You pay'),units(x.amount,x.input.d)+' '+x.input.symbol])
    if(x.input.multiplier)plan.lines.push([t('支付折合顯示單位','Scaled input'),units(x.amount*x.input.multiplier,x.input.d+18)+' '+x.input.symbol])
    if(this.sol&&x.output.multiplier)plan.lines.push([x.output.symbol+t(' 顯示倍率',' display ratio'),units(x.output.multiplier,18)])
    if(['trigger','dca'].includes(f.mode))plan.lines.unshift([t('執行方式','Execution'),t('全額託管，成交價不保證','Custodial deposit, fill price may vary')])
    // Only orders carry a trading account. A cancellation also uses the sell button style.
    const review=[{...plan,tradeAccount:wallet.account},wallet,label,[[x.input.symbol,x.input.id],[x.output.symbol,x.output.id]],f.side]
    if(guard||retry||f.renewal)return review
    this.review(...review)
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
  get canSkipReview(){
    const {batch,plan}=this
    if(!this.sol||this.section!=='basket'||this.retry.job||batch?.form?.mode!=='market'||
      !['invest','rebalance'].includes(batch.mode)||batch.stopped||!this.wallet||
      batch.wallet!==this.wallet||batch.account!==this.wallet.account)return false
    const leg=nextLeg(batch)
    return !!leg&&!leg.receipt&&(this.screen==='batch'?!plan:
      this.screen==='review'&&plan?.leg===leg&&!plan.rfqReceiver)
  }
  // Only a foreground tap on the wallet button starts this loop. Background
  // checks, notification taps and receipt lookups can only prepare a review.
  async signBatch(){
    const batch=this.batch
    check(batch?.skipReview&&this.canSkipReview)
    while(this.batch===batch&&batch.skipReview&&this.canSkipReview){
      const leg=currentLeg(batch,this.wallet)
      const {signal}=this.foreground.controller
      const guard=()=>{
        check(this.active()&&!document.hidden&&!signal.aborted&&this.foreground.visible&&
          this.section==='basket'&&this.batch===batch&&batch.skipReview&&!this.retry.job,
          t('已暫停，請回到交易頁再請求簽署。','Paused. Return to Trade to request a signature.'))
        check(currentLeg(batch,this.wallet)===leg)
      }
      guard()
      if(!this.plan){
        this.task=leg.asset.symbol+' · '+t('正在向 Jupiter 取得可簽署的交易…','Requesting a signable swap from Jupiter…')
        this.paint()
        await this.prepareLeg({directGuard:guard})
        if(leg.skipped){
          if(signal.aborted||!this.foreground.visible||!this.active()||document.hidden)return
          continue
        }
      }
      const plan=this.plan
      if(plan?.rfqReceiver)return
      guard()
      check(plan?.leg===leg&&this.canSkipReview)
      const receipt=await this.sign(guard)
      if(!receipt||receipt!==leg.receipt||receipt.pending||receipt.failed||receipt.unverified||
        this.error||!this.active()||!this.foreground.visible||document.hidden)return
    }
  }
  async sign(beforeRequest){
    const plan=this.plan
    check(plan&&this.screen==='review')
    if(plan.renewal&&(plan.renewing||Date.now()>=plan.till))return
    const batch=this.batch,epoch=this.reviewEpoch
    const solanaOrder=plan.leg||plan.wallet.chain===SOL&&plan.tradeAccount!=null
    const current=()=>this.reviewEpoch===epoch&&this.active()&&this.foreground.visible&&!document.hidden&&
      this.wallet===plan.wallet&&this.wallet.account===plan.tradeAccount&&this.batch===batch&&
      (!plan.leg||batch?.wallet===plan.wallet&&batch.account===plan.tradeAccount&&
        !batch.stopped&&nextLeg(batch)===plan.leg&&!plan.leg.receipt)
    const checkRequest=()=>check(current(),t('已暫停，請回到交易頁再請求簽署。','Paused. Return to Trade to request a signature.'))
    if(solanaOrder)checkRequest()
    if(plan.leg||plan.renewal)this.retry.dismiss()
    const consent=()=>plan.rfqAccepted===true&&current()
    if(plan.rfqReceiver)check(consent())
    this.plan=null
    this.screen=plan.leg?'batch':''
    const waiting=this.task
    if(plan.leg&&batch.mode!=='dca'){
      this.task=plan.leg.asset.symbol+' · '+(plan.requoted?
        t('已重取交易，正在進行簽署前模擬…','Swap retrieved. Running the final simulation…'):
        t('正在進行簽署前模擬…','Running the final simulation…'))
      if(plan.minimumChange)this.task+=' · '+plan.minimumChange
    }
    const step=plan.leg&&this.baskets.checking({batch,leg:plan.leg})
    const request=solanaOrder?()=>{
      checkRequest()
      if(step)check(this.baskets.step===step&&!step.skip)
      beforeRequest?.()
      if(!step)return
      this.baskets.step=null
      this.task=beforeRequest?plan.label+' · '+t('請在錢包核對並簽署。','Verify and sign in your wallet.'):waiting
      if(plan.minimumChange)this.task+=' · '+plan.minimumChange
      this.paint()
    }:beforeRequest
    this.history=this.quote=this.balance=null
    plan.wallet.valid()
    if(plan.leg)check(batch&&nextLeg(batch)===plan.leg&&!plan.leg.receipt)
    let r
    const saved=plan.leg&&(plan.leg.retryEntry||batch.retryEntry)
    const beforeExecute=saved?async()=>{
      check(this.batch===batch&&this.wallet===plan.wallet&&saved.account===plan.wallet.account)
      await this.baskets.queue.change(saved,'lock')
    }:undefined
    try{
      if(Date.now()>=plan.till)throw Object.assign(Error(t('報價已過期，請重新預覽。','Quote expired. Preview again.')),{quoteExpired:true})
      r=await plan.send(beforeExecute,plan.rfqReceiver?consent:undefined,request)
    }
    catch(e){
      if(plan.leg&&e.unknown)batch.stopped=true
      if(plan.renewal&&e.quoteExpired&&(!plan.walletRequested()||e.signedNotSent)&&
        this.wallet===plan.wallet&&this.batch===batch&&
        (!plan.leg||nextLeg(batch)===plan.leg&&!batch.stopped&&!plan.leg.receipt)){
        this.plan={...plan,till:0,rfqAccepted:false,signedNotSent:e.signedNotSent}
        this.screen='review'
        return
      }
      if(plan.leg&&e.simulationFailed&&!plan.walletRequested()){
        plan.leg.unavailable=true
      }
      if(!plan.leg&&plan.renewal&&e.simulationFailed&&!plan.walletRequested()&&!e.rfqReview)this.ticketRetry='review'
      if(e.rfqReview&&!plan.walletRequested()&&this.wallet===plan.wallet&&this.batch===batch&&
        (!plan.leg||nextLeg(batch)===plan.leg&&!batch.stopped&&!plan.leg.receipt)){
        if(plan.leg)batch.skipReview=false
        this.plan={...plan,...e.rfqReview,rfqAccepted:false}
        this.screen='review'
        return
      }
      throw e
    }
    if(this.sessions.get(plan.wallet.chain)!==plan.wallet)return
    // A confirmed deposit alone is not evidence of a scheduled DCA order.
    if(plan.leg&&batch.mode==='dca'&&!r.order&&!r.failed)r.unverified=true
    const receipt={...r,label:nameOf(r.chain)+' · '+plan.label,tradeAccount:plan.tradeAccount}
    if(saved)receipt.saved=saved
    this.receipts.unshift(receipt)
    this.receipts.length=Math.min(this.receipts.length,25)
    this.updateReceipt(receipt)
    if(plan.leg){
      plan.leg.receipt=receipt
      plan.leg.minimum=plan.minimum
      if(batch.mode==='dca')this.f.kind='dca'
      fundDeferredBuys(batch,plan.leg)
      capPurchases(batch)
      await this.settleSkipped(receipt)
      if(beforeRequest)return receipt
      await this.advanceRetry(receipt)
      return
    }
    if(this.section==='ticket'&&this.sol&&this.f.mode!=='market')this.f.kind=this.f.mode
    this.f.amount=this.f.fundAmount=''
    this.screen='result'
  }
  async advanceRetry(receipt){
    const batch=this.batch
    if(!batch?.autoReview||batch.mode==='dca'||this.error||this.screen!=='batch'||this.plan||
      batch.stopped||this.wallet!==batch.wallet||!batch.legs.some(l=>l.receipt===receipt)||
      receipt.pending||receipt.unverified||receipt.failed||!nextLeg(batch)||nextLeg(batch).receipt)return
    this.task=t('前一筆已確認，正在核對下一筆…','Previous swap confirmed. Checking the next swap…')
    this.paint()
    try{
      await this.prepareLeg()
      if(this.plan?.leg&&receipt.syncHint)this.plan.lines.unshift([t('前一筆已確認','Previous swap confirmed'),receipt.syncHint])
    }
    catch(e){this.error=t('前一筆已確認。下一筆核對未完成。','Previous swap confirmed. Next review failed.')+' '+errorText(e)}
  }
  async settleSkipped(r){
    if(!r.saved||r.pending)return
    const batch=this.batch
    const complete=!r.failed&&(r.saved.mode==='invest'||batch?.retryEntry===r.saved&&!batch.omitted.length&&
      batch.legs.every(l=>l.receipt&&!l.receipt.pending&&!l.receipt.failed&&!l.skipped))
    try{
      await this.baskets.queue.change(r.saved,complete?'confirmed':'unlock')
      delete r.saved
    }catch{
      this.error=t('待重試清單未更新，請先核對錢包紀錄。','Could not update skipped orders. Check wallet history first.')
    }
  }
  updateReceipt(r){
    r.status=receiptStatus(r)
    if(!r.tradeAccount||r.pending||r.failed||r.updated||r.unverified)return
    const chain=r.chain===SOL?'solana':r.chain===OSMO?'osmosis':null
    if(chain)r.syncHint=this.onTradeConfirmed?.(chain,r.tradeAccount,r.slot,r.finalized,r.id,r.contextSlot)
  }
  async action(id){
    if(id==='basketInterrupt'){
      const step=this.baskets.step
      if(!step||!this.task||this.retry.job||step.wallet!==this.wallet)return
      step.skip=true
      return this.paint()
    }
    if(this.task||this.wallets.pending&&id!=='return')return
    if(id==='basketRetryStop')return this.retry.stop()
    if(id==='basketRetrySkip'&&this.retry.job){
      this.retry.stop('silent')
      this.notice=this.error=''
      if(this.screen==='batch')return this.action('basketPickSkip')
      return this.paint(true)
    }
    if(this.retry.job&&id!=='return')return
    this.error=this.notice=''
    const colon=id.indexOf(':'),k=colon<0?id:id.slice(0,colon),v=colon<0?'':id.slice(colon+1)
    const f=this.f,working=t('正在核對資料…','Verifying details…')
    if(id==='rfqRefresh'){
      const plan=this.plan
      if(this.screen!=='review'||!plan?.rfqRefresh||this.wallet!==plan.wallet||!this.active()||document.hidden)return
      if(plan.leg&&(!this.batch||nextLeg(this.batch)!==plan.leg||this.batch.stopped||plan.leg.receipt))return
      this.back()
      return this.run(working,()=>plan.leg?this.prepareLeg({offer:plan.rfqRefresh}):this.prepareOrder(f,undefined,plan.rfqRefresh))
    }
    if(id==='rfqAccept'){
      if(this.screen!=='review'||!this.plan?.rfqReceiver||this.plan.wallet!==this.wallet||
        !this.active()||!this.foreground.visible||document.hidden||Date.now()>=this.plan.till)return
      this.plan.rfqAccepted=!this.plan.rfqAccepted
      return this.paint()
    }
    if(id==='basketRetryStart'||id==='ticketRetryStart'){
      if(this.screen==='review'&&this.plan?.rfqReceiver&&this.plan.leg)this.back()
      try{await this.retry.start()}
      catch(e){this.error=errorText(e);this.paint(true)}
      return
    }
    this.ticketRetry=null
    const approving=t('等待錢包簽署，完成後請返回 Luma。','Waiting for signature. Return to Luma after signing.')
    if(k.startsWith('strategy'))return this.strategies.action(k,v)
    if(k.startsWith('basket')){
      try{await this.baskets.action(k,v)}
      catch(e){this.error=errorText(e);this.paint(true)}
      return
    }
    switch(k){
      case 'return':return this.back()
      case 'chain':if(v!==f.chain)this.reset(v);break
      case 'section':
        this.clear()
        this.section=v
        if(v==='strategy')return this.strategies.action('strategyLoad')
        break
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
      case 'refreshWallets':
        if(!['connect','walletInfo'].includes(this.screen))return
        return this.run(working,async()=>{
          this.options=JSON.parse(await call('walletOptions'))
          this.screen='connect'
        })
      case 'salmonIdentity':
        if(this.screen==='settings')return this.editSigner(v||'salmon')
        return
      case 'trustInstalled':
        if(this.screen==='salmonIdentity')return this.trustInstalled(this.identityKind)
        return
      case 'saveFingerprint':case 'clearFingerprint':{
        if(this.screen!=='salmonIdentity'||this.sessions.size)return
        const remove=k==='clearFingerprint'
        this.manualSigner=!remove
        const value=remove?'':query('[data-field=fingerprint]').value.trim().replace(/[\s:]/g,'').toLowerCase()
        return this.run(working,async()=>{
          check(remove||/^[\da-f]{64}$/.test(value),
            t('請輸入 64 位十六進位的憑證指紋。','Enter the 64-digit hexadecimal certificate fingerprint.'))
          try{await call('salmonPin',JSON.stringify({wallet:this.identityKind,fingerprint:value}))}
          catch{throw Error(t('無法核對或儲存憑證，請檢查已安裝的版本和憑證來源。','Could not verify or save the certificate. Check the installed version and certificate source.'))}
          this.options=JSON.parse(await call('walletOptions'))
          this.screen='settings'
          this.notice=remove?t('已移除指定憑證。','Pinned certificate removed.'):t('已核對並儲存憑證。','Certificate verified and saved.')
        })
      }
      case 'restore':case 'save':{
        const key=query('[data-field="key"]').value.trim()
        const remove=query('[data-field="removeKey"]')?.checked
        return this.run(working,async()=>{
          check(k==='restore'||/^[a-zA-Z0-9._-]{0,512}$/.test(key),t('請核對連線設定。','Check the connection settings.'))
          check(!this.sessions.size,t('請先中斷錢包再變更設定。','Disconnect wallets before changing settings.'))
          this.config=JSON.parse(await call('tradeConfig',JSON.stringify(k==='restore'?{key:''}:{key:remove?'':key||undefined})))
          this.api.invalidate()
          this.api.configure(this.config.hasKey)
          this.notice=k==='restore'?t('已恢復預設連線服務。','Default services restored.'):t('已儲存設定。','Settings saved.')
          this.screen=''
        })
      }
      case 'accounts':this.screen='accounts';break
      case 'disconnect':this.disconnect(false);this.notice=t('已中斷錢包連線。','Wallet disconnected.');break
      case 'switch':{
        if(!this.sessions.has(v))return
        this.wallets.drop(v)
        return this.run(working,()=>this.connect(v))
      }
      case 'connect':return this.run(working,()=>this.connect(f.chain))
      case 'source':return this.run(working,()=>this.connect(coins.find(c=>c.id===f.fund.id).chain))
      case 'wallet':return this.chooseWallet(v)
      case 'probeSalmon':return this.chooseWallet('salmonTest','probe')
      case 'confirmSalmon':return this.chooseWallet('salmonTest','mainnet')
      case 'download':
        try{if(Object.hasOwn(hotWallets,this.pairKind))await call(this.pairKind+'Download')}
        catch(e){this.error=walletError(e)}
        break
      case 'copy':
        try{
          // A Solana chain ID itself contains a colon. Reject stale or unbound buttons.
          const end=v.lastIndexOf(':')
          const wallet=this.sessions.get(v.slice(0,end))
          if(end<1||!wallet||wallet.account!==v.slice(end+1))return
          await navigator.clipboard.writeText(wallet.account)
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
      },'quote')
      case 'authenticate':return this.run(approving,async()=>{
        const resume=this.resume
        await this.jup.authenticate()
        this.screen=this.batch?'batch':''
        this.resume=null
        await resume()
      })
      case 'orders':case 'prev':case 'next':
        return this.run(working,()=>this.load(k==='orders'?1:this.history.page+(k==='next'?1:-1)))
      case 'receipt':return this.run(working,async()=>{
        const r=this.receipts[Number(v)]
        check(r?.pending)
        const result=await (r.chain===SOL?solStatus(this.api,r.id):cosmosStatus(this.api,r.chain,r.id))
        if(!this.receipts.includes(r))return
        Object.assign(r,result)
        this.updateReceipt(r)
        if(this.batch){
          const leg=this.batch.legs.find(l=>l.receipt===r)
          if(leg)fundDeferredBuys(this.batch,leg)
          capPurchases(this.batch)
        }
        await this.settleSkipped(r)
        await this.advanceRetry(r)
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
      case 'preview':
        if(this.section==='strategy')return
        return this.run(working,()=>this.section==='funds'?this.prepareFunds():this.prepareOrder(),'review')
      case 'refreshRetry':return this.refreshRetry(true)
      case 'sign':return this.run(this.plan?.update?working:approving,()=>
        this.plan?.leg&&this.batch?.skipReview?this.signBatch():this.sign())
    }
    this.paint(['pick','choose','accounts','cancel','edit'].includes(k))
  }
}
const nameOf=chain=>chain===SOL?'Solana':chain
