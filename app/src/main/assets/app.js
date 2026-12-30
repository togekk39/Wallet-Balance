import {uiText,watchText,bookText,cancelQuoteLabel,locale,packs,languages,launchLabel,launchQuotesLabel,returnQuotesLabel,launchHintText,costWarning,applyLanguage,receiptText,stockText,stockNewsText,streamNotice} from './language.js'
import {observeLogos,renderWithLogos} from './lazy-logos.js'
import {themes,themeChoices} from './appearance.js'
import {orderView} from './order-view.js'
import {bookKey,bookMarkets,bookFeed} from './order-book.js'
import {bookView} from './order-book-view.js'
import {pullToRefresh} from './pull.js'
import {portals,bulletinFeed,isStockNews} from './bulletins.js'
import {benchmarks,indexFeed} from './indices.js'
import {companies,customQuote,mintQuote,editListMembers,newList,searchWatch,updateMemberships,watchlist,watchQuote,watchSettings,watchTargets,liquidityTargets} from './watchlist.js'
import {marketName} from './market-directory.js'
import {liquidityInbox,mergeLiquidityReads} from './liquidity.js'
import {bell,notificationPage,liquidityDetail,poolTitle,poolConsent,poolView,poolQuote} from './liquidity-view.js'
import {poolKey,unconfirmedPool,poolFeed} from './pool-depth.js'
import {bindWatchTabs} from './watch-tabs.js'
import {bindWatchRows} from './watch-rows.js'
import {call} from './bridge.js'
import {quotePlan,addedQuotes} from './quote-update.js'
import {stockStream,indexStream,updateStocks,updateIndices} from './stock-stream.js'
import {hasStockMint,isXStock,stockMatches,stockByMint} from './stock-identity.js'
import {stockTokenFeed} from './stock-tokens.js'
import {stockRouteSync} from './stock-route-sync.js'
import {nextStockBoundary} from './stock-session.js'
import {priceTargets,refreshTokens} from './price-router.js'
import {closedWindows,fillClosedHistory} from './closed-history.js'
import {indexHosts} from './evm-discovery.js'
import {contractMarket} from './contract-market.js'
import {buildPortfolio, unheldChange, chartHoldings, tokenMovements, receiptExclusions, archivedPrice} from './portfolio.js'
import {stockQuote,stockIssues,refreshStocks,spreadLimit,tradeGapPercent,parseTradeGap,quoteAgeDays} from './equities.js'
import {parseConfig, upsertPortfolio, portableConfig, setHoldingCost} from './config.js'
import {addAddress,editAddresses,editWalletToken,tokenList,editPortfolio,editCurrencies,walletText} from './wallet-forms.js'
import {quoteTokens, getQuote, historicalPriceIds, refreshHistory, backfillHistory, historyDepth, mergePriceFile, canonicalId, compareEnabled, setCompareEnabled} from './quotes.js'
import {cliBalances, cliCosts, editedEvmBalances, mergeTransactions, transactionPayment} from './chain.js'
import {solKey,watchedMints} from './spl.js'
import {endpoints, isCosmos, watchEndpoint, solanaBackups, applyReview, solSignature, solscanSignatures} from './rpc.js'
import {owners, permissionScope, validApprovals, syncPlan, queueTradeDetails} from './sync.js'
import {localDay,scanDue} from './sync-time.js'
import {withNodes,refreshDirectory} from './solana-directory.js'
import {balanceWatch} from './balance-watch.js'
import {demo} from './demo.js'
import {esc, icon, mark, brand, ring, colors} from './icons.js'
import {chartWindow, periodStart, plot, scrub, spark, zoomRange, panRange, resetRange, restoreRange, historyPeriod, historyGap, repaintChart} from './chart.js'

const names={solana:'Solana',ethereum:'Ethereum',arbitrum:'Arbitrum',tia:'Celestia',sei:'Sei',osmosis:'Osmosis'}
const ticker={...companies,SOL:'Solana',ETH:'Ethereum',BTC:'Bitcoin'}
const $=s=>document.querySelector(s)
const day=86400000, spans={1:'1日',7:'1週',30:'1月',90:'3月',365:'1年',999:'全部'}
const blank='fiat: [USD, TWD, EUR]\ninclude_sol_stake: false\ninclude_spl: true\nsolana:\n  addresses: []\n  tokens: {}\n'
const empty=raw=>({raw,solanaNodes:[],solanaAuto:null,solanaDirectory:[],approvals:{},cooldowns:{},rows:[],costExclusions:[],review:null,splChecked:0,holdings:{},nativeDetails:{},supplement:{},costs:{},sync:{},dates:{},receipts:{},folder:'',watchlist:null,online:false,chainQuotes:false,closedQuotes:false,orderBooks:false,osmosisBooks:false,stockView:false,equityLive:false,equityApproved:false})
const known=Number.isFinite
let state, cache, cfg, model, watch, example, cur, stack=[{page:'home'}], span=30, metric='price', sort='value', query='', concealed=false
let sheetAction, busy=false, activeSync, syncResult, timer, scrubbing, refreshEpoch=0, pendingPrice=null
const route=()=>stack[stack.length-1]
const personal=()=>!!state.raw
const asset=id=>model.assets.find(a=>a.id===id)||model.journalStocks.find(a=>a.id===id)
const view=()=>model.stockView||model
const group=id=>view().portfolios.find(p=>p.id===id)
const equity=id=>{
  const parent=stack[stack.length-2]
  return (parent?.page==='group'?group(parent.id)?.assets:view().assets)?.find(a=>a.id===id)
}
const wantsStocks=()=>state.stockView&&state.equityLive
const watchScreen=(page=route().page)=>page==='market'||page==='watch'
const watchStock=(page=route().page)=>page==='market'?watch.mode==='stock':page==='watch'&&route().id.startsWith('stock:')
const stockAccess=()=>state.online&&state.equityApproved&&personal()
const liveStocks=(page=route().page)=>stockAccess()&&state.equityLive&&(watchScreen(page)?watchStock(page):state.stockView)
const chainMode=()=>personal()&&state.online&&state.chainQuotes===true
const closedMode=()=>personal()&&state.online&&state.closedQuotes===true
let closedJobs=[],closedRun,closedTimer
const mintPriced=a=>a.chain==='solana'&&a.quoteApproved&&!a.coingecko&&isXStock(a.mint)
const stockPermission=()=>!!(stockAccess()&&state.equityLive&&(state.stockView||watch.mode==='stock'||watchStock()||route().page==='trade'))
// Pool details follow public prices unless explicitly disabled in settings.
const autoPools=()=>state.poolDepth!==false
const poolsOn=()=>personal()&&state.online&&autoPools()
const booksOn=()=>personal()&&state.online&&state.orderBooks===true
// Only grant a public mint while its detail or saved list is on screen.
// Typing a search must never grant the entire directory.
function watchMints(){
  if(!chainMode()||!watchScreen())return []
  const items=route().page==='market'?watchItems():[watchEntry(route().id)]
  return items.filter(a=>a?.publicQuote&&a.mint)
}
let priceGrant
const allowPrices=liquidity=>priceGrant=setPriceGrant(liquidity)
function setPriceGrant(liquidity=[]){
  if(!state.online)return call('allow','no')
  const stocks=stockPermission()
  if(!chainMode()&&!booksOn()&&!closedMode()&&!poolsOn())return call('allow',stocks?'stocks':'yes')
  const assets=chainMode()?(priceTargets(model.assets.concat(watchMints()),true).assets||[]).concat(liquidity):undefined
  const historyMints=closedMode()?model.closedHistory.filter(a=>!a.pegged).map(a=>a.mint).slice(0,4096):undefined
  return call('allow',JSON.stringify({stocks,assets,historyMints,poolDepth:poolsOn(),orderBooks:booksOn(),osmosisBooks:booksOn()&&state.osmosisBooks===true}))
}
const fmt=(v,min=2,max=min)=>known(v)?v.toLocaleString('en-US',{minimumFractionDigits:min,maximumFractionDigits:max}):'—'
const amount=v=>known(v)&&v!==0&&Math.abs(v)<1e-8?v.toLocaleString('en-US',{maximumSignificantDigits:6}):fmt(v,0,9)
const builtInUnits=['USD','TWD','EUR',...Object.keys(quoteTokens)]
const quickCurrencies=()=>[...cfg.fiat.map(s=>s.toUpperCase()),...(state.customCurrencies?[]:builtInUnits)]
const prefix=()=>({USD:'$',EUR:'€',TWD:'NT$',HKD:'HK$',GBP:'£',JPY:'¥',CNY:'¥'})[cur]||cur+' '
const money=(v,price=false)=>known(v)?(v<0?'−':'')+prefix()+fmt(Math.abs(v),2,price&&Math.abs(v)<1?8:quoteTokens[cur]?6:2):'—'
const privateText=s=>concealed?'••••':s
const pc=(v,sign=true)=>known(v)?(sign&&v>0?'+':'')+fmt(v)+'%':'—'
const dir=v=>!known(v)?'muted':v<0?'neg':'pos'
const pct=v=>`<span class="${dir(v)}">${pc(v)}</span>`
const short=s=>s.length>20?s.slice(0,9)+'…'+s.slice(-7):s
const dt=t=>t?new Date(t).toLocaleString(locale,{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}):'—'
const attr=(action,data='')=>`data-action="${action}" data-id="${esc(data)}"`
const btn=(key,body,data='',cls='',label='')=>`<button type="button" class="${cls}" ${attr(key,data)} ${label?'aria-label="'+esc(label)+'"':''}>${body}</button>`
const toggle=(key,id,text,selected,label=text)=>`<button type="button" ${attr(key,id)} aria-label="${esc(label)}" aria-pressed="${selected}" class="${selected?'on':''}">${text}</button>`
const privacyButton=(toolbar=false)=>btn('eye',icon(concealed?'hide':'eye',toolbar?21:18),'',toolbar?'iconbtn':'quiet privacy',concealed?uiText('顯示金額'):uiText('隱藏金額'))
const ib=(key,glyph,label,id='')=>btn(key,icon(glyph),id,'iconbtn',label)
const title=(s,right='')=>`<div class="heading"><h2>${s}</h2>${right}</div>`
const note=s=>`<p class="note">${s}</p>`
const emptyView=(text,button='')=>`<div class="empty">${text}${button}</div>`
const actionRow=(key,glyph,label,detail='',data='',tail=icon('right',18))=>btn(key,`<span class="tile">${icon(glyph,20)}</span><span class="stretch">${esc(label)}${detail?`<small>${esc(detail)}</small>`:''}</span>${tail}`,data,'actionrow')
const link=(key,text,id='')=>btn(key,esc(text)+icon('right',16),id,'textbtn')
const stat=(name,v)=>`<div><small>${name}</small><b>${privateText(v)}</b></div>`
const navs=[['home','總覽'],['market','行情'],['trade','交易'],['pie','組合'],['wallet','錢包']]
const tradeLabel=()=>walletText('交易','交易','Trade')
let desk
window.showTradeRetry=()=>{
  if(!desk||!(desk.retry.job||desk.retry.results.length||desk.screen==='basketRoutes'||desk.screen==='batch'||
    desk.screen==='review'&&desk.plan?.renewal))return
  if(!desk.active())trading()
  else desk.refreshRetry()
}
async function tradingDesk(){
  if(!desk){
    const {TradingDesk}=await import('./trading.js')
    if(!desk)desk=new TradingDesk({
      active:()=>route().page==='trade',repaint:()=>render(),onTradeConfirmed,
      notifyRetry:(message,cleared)=>{
        if(route().page==='notifications')render()
        else if($('.bell'))$('.bell').outerHTML=liquidityButton()
        $('nav').classList.toggle('retryReady',!!desk.retry.unread)
        if(cleared&&$('#status').textContent===cleared)$('#status').hidden=true
        if(message&&(desk.retry.unread||desk.task||scrollY>120))notify(message,5500)
      },
      getStrategyMarket:()=>personal()?{
        cache,online:state.online&&navigator.onLine!==false,ready:activeQuotes?.task,
        assets:chainMode()||!state.online?model.assets:[],
        stocks:stockPermission()?[...new Set(watch.lists.flatMap(list=>list.stock))]:[],
        fundamental:async key=>JSON.parse(await call('fundamental',key)),
        get:async url=>JSON.parse(await call('price',url))
      }:null,
      stockMarket:()=>({
        enabled:stockAccess()&&state.equityLive,personal:personal(),chainQuotes:chainMode(),cache,stream,
        tradeGapBps:state.tradeGapBps,
        grant:priceGrant,worker:activeQuotes?.task,save:scheduleQuoteSave,
        get:async url=>JSON.parse(await call('price',url))
      }),
      getAssets:()=>personal()?model.assets:[],getPortfolios:()=>personal()?model.portfolios:[]
    })
  }
  return desk
}
async function trading(token,orders=false,portfolio){
  await tradingDesk()
  desk.enter(token,orders,portfolio)
  navigate('trade','',!token&&!orders&&!portfolio)
}
const latest=series=>series.length?series[series.length-1][0]:0
function slice(series,days){
  const after=latest(series)-days*day
  return series.filter(pt=>pt[0]>=after)
}
let excludedReceipts=new Map()
function derive(){
  excludedReceipts=receiptExclusions(state.costExclusions)
  const now=Date.now()
  const choice=state.stockView?{requested:state.equityLive,get:symbol=>{
    if(!personal())return example.stock(symbol)
    if(stockAccess()&&wantsStocks())return stockQuote(cache,symbol,cur,now)
  }}:null
  if(!personal()){
    if(!example) example=demo(now)
    cfg=example.cfg
    cur='USD'
    model=buildPortfolio(cfg,example.holdings,example.rows,example.quote,cur,now,{},choice)
  }else{
    cfg=withNodes(parseConfig(state.raw),state)
    cur=state.currency||cfg.fiat[0]?.toUpperCase()||'USD'
    if(!/^[A-Z]{3,5}$/.test(cur)) cur='USD'
    const historyIds=state.rows.length?historicalPriceIds(cache,state.removedPrices):undefined
    model=buildPortfolio(cfg,state.holdings,state.rows,(a,c)=>getQuote(a,c,cache,state.online?chainMode():'offline'),
      cur,now,state.costs,choice,state.nativeDetails?.solana?.rawBalances,excludedReceipts,historyIds,state.nativeDetails)
  }
  closedJobs=personal()?closedWindows(model.closedHistory,now):[]
  watch=watchlist(model.assets,state.watchlist,!personal())
}
async function save(patch,repaint=true){
  if(patch.approvals)for(const chain of watchChains){
    const key=chain+'Watch'
    const grant=patch.approvals[chain],previous=state.approvals?.[chain]
    if(state[key]&&!patch[key]&&(grant?.scope!==previous?.scope||grant?.watchEndpoint!==previous?.watchEndpoint))
      patch={...patch,[key]:false}
  }
  if(['raw','currency','stockView','equityLive','equityApproved','online','chainQuotes','closedQuotes'].some(k=>k in patch)){
    stopStockStream()
    await stopQuotes()
  }
  const preferencesOnly=Object.keys(patch).every(k=>['currency','online','stockView','equityLive','equityApproved','tradeGapBps','chainQuotes','closedQuotes','orderBooks','osmosisBooks','poolDepth','costExclusions','watchlist'].includes(k)||watchChains.some(chain=>k===chain+'Watch'))
  if(activeSync&&preferencesOnly){
    // Patch the latest encrypted snapshot without writing stale wallet data.
    await call('display',JSON.stringify(patch))
    state={...state,...patch}
  }else{
    const next={...state,...patch}
    await call('profile',JSON.stringify(next))
    state=next
    if('raw' in patch)await call('syncForget')
    if(!preferencesOnly)clearDock()
  }
  if(patch.approvals||watchChains.some(chain=>chain+'Watch' in patch))configureWatches()
  if(repaint){
    derive()
    if(closedMode()&&('rows' in patch||'holdings' in patch))await allowPrices()
    render()
  }
}
function notify(msg,ms=2600){
  const node=$('#status')
  clearTimeout(timer)
  node.textContent=msg
  node.hidden=false
  timer=setTimeout(()=>node.hidden=true,ms)
}
function fail(e){
  if(e.message==='cancel')return
  const text=e instanceof TypeError||e instanceof SyntaxError?uiText('資料格式無效，請檢查檔案'):uiText(e.message||uiText('操作失敗'))
  const err=$('#error')
  if(err){err.textContent=text;err.hidden=false}
  else notify(text,5200)
}
let previousFocus,usageTimer
function close(){
  if($('#modal').hidden)return
  clearTimeout(usageTimer)
  $('#modal').hidden=true
  if($('#modal [data-pool]'))pools.watch(null)
  $('#modal').innerHTML=''
  if(visibleBadges.size)scheduleBadges()
  document.body.classList.remove('locked')
  for(const el of [$('#main'),$('nav'),$('#syncDock'),$('#quoteDock'),$('#routeDock')])el.removeAttribute('inert')
  if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true})
  previousFocus=null
  sheetAction=null
  if(tradeSyncs.size)queueMicrotask(flushTradeSyncs)
  if(watchChains.some(k=>balanceFeeds[k].due))queueMicrotask(flushBalances)
}
function sheet(name,content,ok='',action=null,style=''){
  clearTimeout(usageTimer)
  $('#status').hidden=true
  if($('#modal').hidden)previousFocus=document.activeElement?.closest('button')
  for(const el of [$('#main'),$('nav'),$('#syncDock'),$('#quoteDock'),$('#routeDock')])el.setAttribute('inert','')
  sheetAction=action
  document.body.classList.add('locked')
  $('#modal').innerHTML=`<section tabindex="-1" class="sheet ${style}" role="dialog" aria-modal="true" aria-label="${esc(name)}">
    <div class="sheettitle"><h2>${esc(name)}</h2>${ib('close','close',uiText('關閉'))}</div>
    <div class="body">${content}</div><p id="error" role="alert" hidden></p>
    ${ok?btn('ok',esc(ok),'','primary') : ''}</section>`
  $('#modal').hidden=false
  syncPools()
  if(visibleBadges.size)scheduleBadges()
  $('#modal .sheet').focus({preventScroll:true})
}
const canDismissSheet=()=>!busy||!!$('.destinations')
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!$('#modal').hidden&&canDismissSheet()){e.preventDefault();close()}
  else if(e.key==='Escape'&&watchRows.editing&&!busy){e.preventDefault();cancelWatchEdit()}
})
function confirmBox(name,text,ok,action,style=''){
  sheet(name,note(text),ok,action,style)
}
const startsOnDay=({page,id})=>page==='index'||page==='asset'||(page==='watch'&&!id.startsWith('stock:'))
function navigate(page,id='',root=false,options){
  showLaunchHint=false
  const current=route(),stocks=stockPermission(),mints=watchMints()
  if(current.page==='trade'&&page!=='trade')desk?.leave()
  if(watchScreen()||watchScreen(page)||page==='trade')stopStockStream()
  Object.assign(current,{scroll:scrollY,query,metric,rail:$('.rail')?.scrollLeft||0})
  $('#status').hidden=true
  if(root) stack=[]
  if(startsOnDay(current))span=current.previousSpan
  stack.push({page,id,previousSpan:span,...options})
  // An approved stock can be previewed directly from a token search.
  if(stocks!==stockPermission()||mints.length||watchMints().length)allowPrices().catch(fail)
  if(startsOnDay(route()))span=1
  if(page==='asset'||page==='equity'||page==='watch')metric='price'
  query=page==='browse'?current.query:''
  close()
  render(true)
  scrollTo(0,0)
  lazyHistory()
}
window.goBack=()=>{
  if(!$('#modal').hidden){close();return true}
  if(route().page==='trade'&&desk?.back())return true
  if(watchRows.editing){cancelWatchEdit();return true}
  if(stack.length>1){
    const stocks=stockPermission(),mints=watchMints()
    if(watchScreen()||route().page==='trade')stopStockStream()
    if(startsOnDay(route()))span=route().previousSpan
    stack.pop()
    if(stocks!==stockPermission()||mints.length||watchMints().length)allowPrices().catch(fail)
    query=route().query||''
    metric=route().metric||'price'
    $('#status').hidden=true
    render(true)
    scrollTo(0,route().scroll||0)
    lazyHistory()
    return true
  }
  if(route().page!=='home'){navigate('home','',true);return true}
  return false
}

const refreshButton=()=>ib('refresh','sliders',uiText('更新資料與設定'))
function liquidityButton(){
  const count=chainMode()?liquidityInbox(liquidityTargets(watch),cache).unread:0
  return bell(count+(desk?.retry.unread||0),btn)
}
function notifications(){
  const targets=liquidityTargets(watch),inbox=liquidityInbox(targets,cache)
  const fresh=route().fresh??=new Set()
  if(chainMode()&&inbox.unread&&!document.hidden){
    for(const {key,read,stale} of inbox.rows)if(!read&&!stale){
      fresh.add(key)
      cache.liquidity[key].read=true
    }
    quoteDirty=true
    flushQuoteCache()
  }
  const retry=desk?.retry
  if(retry&&!document.hidden)retry.unread=0
  const trades=retry?.results.map(({stage,symbol,at})=>actionRow('trade','trade',
    symbol+' · '+(stage==='quote'?walletText('已取得報價','已取得报价','Quote available'):
      walletText('模擬已通過','模拟已通过','Simulation passed')),dt(at))).join('')
  return notificationPage(targets,inbox,{personal:personal(),enabled:chainMode(),automatic:launchSettings.launchQuotes,
    trades:trades?title(walletText('本次交易重試','本次交易重试','Current trade retry'))+trades:'',
    running:!!activeQuotes?.plan?.liquidity,offline:navigator.onLine===false,fresh,names,btn,ib,emptyView,note,dt})
}
function header(name='',sub=false,extra=''){
  const badge=personal()?refreshButton():
    sub?'':btn('add',icon('plus',16)+uiText('新增地址'),'','pill')
  const logo=`<span class="brand">${brand}Luma</span>${personal()?'':btn('start',uiText('示範'),'','sample',uiText('示範帳戶'))}`
  return `<header>${sub?ib('back','back',uiText('返回')):''}<div class="stretch">${name?`<h1>${name}</h1>`:logo}</div>
  ${!name&&personal()?privacyButton(true):''}
  ${!name?ib('quickSearch','search',uiText('搜尋行情')):''}${!name||route().page==='market'?liquidityButton():''}
  ${sub&&personal()&&route().page!=='index'?btn('currency',cur+icon('down',14),'','currency'):''}${extra||badge}</header>`
}
const headline=text=>`<div class="big" data-length="${text.length>15?'long':text.length>11?'medium':'short'}">${text}</div>`
function summary(current,initial,t,kind,{shortRange=false,end=current,zoomed=false,count}={}){
  const index=kind==='index',price=index||kind==='price', quantity=kind==='qty'
  const format=v=>index?fmt(v):quantity?amount(v):money(v,price)
  const change=known(end)&&known(initial)?end-initial:null
  const ratio=known(change)&&initial>0?100*change/initial:null
  const label=count?(t||zoomed?count+' '+uiText('項資產'):uiText('部分持倉')):
    t?uiText('選取時間'):zoomed?uiText('區間變化'):shortRange?uiText('可用期間'):({1:uiText('近 24 小時'),7:uiText('近 1 週'),30:uiText('近 1 個月'),90:uiText('近 3 個月'),365:uiText('近 1 年'),999:uiText('全部期間')})[span]
  const diff=known(change)?`<b class="${dir(change)}">${change===0?'':icon(change<0?'fall':'up',16)}${change<0?'−':change>0?'+':''}${format(Math.abs(change))}${known(ratio)?'<em>'+pc(ratio,false)+'</em>':''}</b>`:''
  const text=price?format(current):privateText(format(current))
  return `${headline(text)}
    <div class="gain">${!price&&concealed?'':diff}<span>${diff?label:t?dt(t):uiText('尚無足夠歷史資料')}</span></div>`
}
const chartKey=()=>JSON.stringify([route().page,route().id,cur,span,watchScreen()?watch.mode:state.stockView,state.equityLive,route().page==='market'?watch.current?.id:null,
  ['asset','equity'].includes(route().page)?metric:'value'])
const requestedDays=()=>route().zoom?.key===chartKey()?route().zoom.days:span
const customWindow=()=>route().zoom?.key===chartKey()&&!!chartDetail?.viewport.base
const stampFull=t=>new Date(t).toLocaleString(locale,{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
function zoomPeriod(from,to){
  const a=new Date(from),b=new Date(to)
  const seconds=to-from<4*60_000
  const pad=n=>String(n).padStart(2,'0')
  function label(d,includeDate){
    const year=a.getFullYear()!==b.getFullYear()?String(d.getFullYear()).slice(-2)+'/':''
    const date=year+(d.getMonth()+1)+'/'+d.getDate()
    if(to-from>=2*day)return date
    return (includeDate?date+' ':'')+pad(d.getHours())+':'+pad(d.getMinutes())+(seconds?':'+pad(d.getSeconds()):'')
  }
  return label(a,true)+' – '+label(b,a.toDateString()!==b.toDateString())
}
let historyState, chartDetail, backfill, historyWake
// Only the visible chart may resume. A user can change the viewport many
// times during a provider cooldown. Always read the latest one on wake-up.
function stopHistoryWake(){
  clearTimeout(historyWake?.timer)
  historyWake=null
}
function resumeHistory(){
  const wake=historyWake
  if(!wake||document.hidden)return
  if(wake.screen!==route()||wake.storage!==cache||wake.key!==chartKey()||!chartDetail){
    stopHistoryWake()
    return
  }
  const wait=wake.at-Date.now()
  if(wait>0){
    clearTimeout(wake.timer)
    wake.timer=setTimeout(resumeHistory,wait+30)
    return
  }
  stopHistoryWake()
  if(customWindow())queueBackfill()
  else lazyHistory()
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)clearTimeout(historyWake?.timer)
  else if(historyWake)resumeHistory()
  else if(customWindow())queueBackfill()
})
function historyLimit(index){
  const sources=index?['index']:liveStocks()?['gecko','stock']:['gecko']
  if(!index&&compareEnabled&&cache.compareStatus===429)sources.push('compare')
  return sources.map(source=>({name:source==='gecko'?'CoinGecko':source==='compare'?'CryptoCompare':'Yahoo Finance',
    at:cache[source+'Retry'],code:cache[source+'Status']}))
    .filter(limit=>limit.at>Date.now()).sort((a,b)=>a.at-b.at)[0]
}
function graph(item,kind='value',home=false){
  const index=kind==='index',price=index||kind==='price', qty=kind==='qty'
  const now=Date.now()
  const key=chartKey()
  const saved=route().zoom
  const presetStart=periodStart(span,now)
  const noBalance=home&&personal()&&!Object.keys(names).some(k=>state.holdings[k])
  const noId=!index&&price&&!item.equity&&!canonicalId(item.coingecko)
  const mintOnly=noId&&mintPriced(item)
  const canLoad=index?!!feed:!qty&&!noBalance&&!noId&&personal()&&
    (!item.publicQuote||!item.equity||liveStocks()||item.members.length>0)
  const online=canLoad&&(index||state.online)
  const exchange=index||item.source==='stock'
  const deep=exchange||(item.historyAssets||item.assets||item.members||[item]).some(a=>a.source==='stock'||historyDepth(a)>365)
  const horizon=online?(deep?730:365):0
  function makeWindow(source){
    if(!source.assets||price||qty){
      const series=price?source.series:qty?source.qtySeries:source.valueSeries
      return chartWindow(series,span,now,horizon,exchange)
    }
    const holdings=(from,to)=>chartHoldings(source,from,to)
    const {series}=holdings(presetStart,now)
    const oldest=source.historyAssets.reduce((t,a)=>a.valueSeries.length<2?t:
      Math.min(t,a.valueSeries[0][0]),now)
    return chartWindow(series,span,now,Math.max(horizon,(now-oldest)/day),exchange,holdings)
  }
  let full=makeWindow(item)
  let {points:data,partial,timeline}=full
  let range=saved?.key===key?restoreRange(full,saved.from,saved.to):full
  let subset=range.timeline.subset
  const interactive=timeline.points.length>1||
    !!timeline.holdings&&item.historyAssets.some(a=>a.valueSeries.length>1)
  const switchable=home||route().page==='group'
  const chartTitle=index?uiText('指數點位'):home?uiText('總資產'):price?(item.equity?sourceLabel(item):uiText('代幣價格')):qty?(item.equity?uiText('等值股數'):uiText('持有數量')):uiText('持倉市值')
  function readingTitle(inspecting=false){
    if(item.assets&&(inspecting||range.base)&&(range.timeline.subset||item.partial))return uiText('部分持倉')
    if(inspecting&&item.assets)return uiText('歷史市值')
    return range.base&&!inspecting?uiText('區間末值'):chartTitle
  }
  const prev=`<div class="label"><span id="chartTitle">${readingTitle()}</span>
    ${home?(personal()?btn('currency',cur+icon('down',14),'','currency'):'<span class="unit">'+cur+'</span>'):''}
    ${home&&personal()?`<button type="button" ${attr('quoteStatus')} class="quoteBadge" aria-haspopup="dialog" hidden>${icon('info',15)}<span></span></button>`:''}
    ${!price&&!(home&&personal())?privacyButton():''}
    ${switchable?viewSwitch(true):''}</div>${switchable&&!home&&state.stockView?priceSwitch():''}`
  const pending=index?feed.loading(item.id)||activeQuotes?.plan?.indices.includes(item.id):historyState?.key===chartKey()&&historyState.loading&&!qty
  const unavailable=index?feed.failed(item.id,requestedDays()):historyState?.key===chartKey()&&historyState.missing&&!qty
  const limited=online&&historyLimit(index)
  const help=noBalance?uiText('同步或匯入餘額後即可查看走勢'):mintOnly?uiText('尚無此期間的歷史價格'):
    noId?uiText('請在錢包設定這個代幣的 CoinGecko ID'):
    limited&&limited.code===429?limited.name+' '+uiText('限流（429）')+' · '+
      new Date(limited.at).toLocaleTimeString(locale,{hour12:false})+' '+uiText('自動補價'):
    home&&!known(item.value)?uiText('尚無可用的 ')+cur+uiText(' 報價'):
    qty?uiText('沒有這段期間的持倉紀錄'):pending?uiText('正在取得歷史行情…'):
    !online?uiText('尚無此期間的歷史價格'):limited?uiText('行情服務暫時限制查詢'):uiText('此期間的歷史報價不足')
  const retry=canLoad&&!pending&&!limited?(index?btn('refreshIndices',uiText('重新下載'),'','textbtn'):state.online?btn('loadHistory',uiText('重新下載'),'','textbtn'):btn('prices',uiText('開啟公開行情'),'','textbtn')):''
  const setup=noBalance?(Object.keys(endpoints(cfg)).length?link('files',uiText('匯入本機資料')):link('wallet',uiText('設定地址或匯入資料'))):
    mintOnly?personal()&&!item.publicQuote&&!chainMode()?link('routePrices',marketCopy().routed):'':
    noId&&personal()&&item.mint&&item.mint!=='@native'?link('assetToken',tokenLabel(),item.id):noId?link('wallet',uiText('管理錢包')):retry
  const chart=interactive?plot(range,qty):emptyView(icon('trend',26)+`<span>${help}</span>`,setup)
  const daily=Object.keys(spans).map(n=>toggle('span',n,uiText(spans[n]),!range.base&&span===+n)).join('')
  const reading=(point=null,subtotal=false)=>{
    if(home&&!interactive)return !noBalance&&known(item.value)?headline(privateText(money(item.value))):''
    const visible=range.points
    const initial=visible.length>1?visible[0][1]:null
    const end=visible[visible.length-1]?.[1]
    const {count}=range.timeline
    if(point)return summary(subtotal?item.value:point[1],initial,point[0],kind,{count,end:point[1]})
    if(range.base)return summary(end,initial,0,kind,{zoomed:true,count})
    // Keep the headline live, but compute portfolio changes between two
    // observations from the same curve, even when its last price is stale.
    return summary(index?item.price:item[kind],initial,0,kind,{shortRange:partial,count,end:item.assets?end:undefined})
  }
  const mode=({current:uiText('依目前數量回推'),mixed:uiText('依交易及目前數量推估'),trades:uiText('依交易回推持倉')})[item.historyMode]
  const stamp=price?item.sourceTime||item.time:latest(data)
  const showTrade=price&&item.source==='stock'&&personal()
  const syncing=Object.values(state.sync).some(s=>!s.complete)
  const info=noBalance?[]:[item.partial?uiText('僅計入有報價的持倉'):'',!price&&mode?mode:'',!price&&syncing?uiText('交易尚未同步完成'):'',
    showTrade?'Yahoo Finance':'',showTrade?stockState(item):'',
    stamp?(showTrade?uiText('報價時間 '):uiText('截至 '))+dt(stamp):'',price&&item.fxTime?fxStamp(item):''].filter(Boolean)
  if(item.equity&&price&&streamLabel())info.push(streamLabel())
  const asOf=messages=>personal()&&messages.length?`<div class="asof">${messages.map(s=>`<span>${s}</span>`).join(' · ')}</div>`:''
  const title=index?uiText('歷史點位'):price?uiText('歷史價格'):qty?uiText('持倉紀錄'):uiText('歷史市值')
  const value=v=>index?fmt(v):price?money(v,true):privateText(qty?amount(v):money(v))
  function baseline(){
    const [first]=range.points
    if(qty||range.points.length<2)return ''
    const label=range.carry?uiText('起點前最後報價'):first[0]>range.from?uiText('首筆可用報價'):uiText('起點報價')
    return `<span>${label} · ${stampFull(first[0])}</span><b>${value(first[1])}</b>`
  }
  const extremes=()=>`<span><small>${uiText('區間最低')}</small><strong id="low">${value(range.low)}</strong></span><span><small>${uiText('區間最高')}</small><strong id="high">${value(range.high)}</strong></span>`
  const gestures=uiText('右拖看較早，左拖看較新，長按查價，點兩下還原')
  const yearlyLimit=interactive&&online&&horizon===365&&span===365?uiText('CoinGecko 公開報價最多可查 365 天，可匯入更早的本機行情。'):''
  // Build these details on demand from the current pan/zoom window, including
  // prices that have arrived since the page was first drawn.
  const homeDetails=()=>`<div class="rangeSummary">${extremes()}</div>
    <div id="chartStart">${baseline()}</div>
    ${asOf(info)}
    <details class="chartGuide"><summary>${uiText('估值與圖表操作')}</summary>
      ${note(changeNote())}${yearlyLimit?note(yearlyLimit):''}${note(gestures+'。')}</details>`
  chartDetail={data:range.points,carry:range.carry,subset,title,value:price&&!index?v=>prefix()+fmt(v,2,8):value,zoomed:!!range.base,
    partial:item.partial,get viewport(){return range},details:home?homeDetails:null}
  const hasHistory=interactive||data.length
  const more=home&&hasHistory?btn('showHistory',uiText('明細'),'','chartDetails',uiText('圖表明細與歷史市值')):''
  const stats=!home&&hasHistory?btn('showHistory',extremes()+`<span>${title}${icon('right',15)}</span>`,'','rangeSummary'):''
  // Local observations redraw synchronously. Network work is coalesced
  // independently, even while a pointer is still down.
  const zoomButton=(id,label,body)=>btn('chartZoom',body,id,'',label)
  const tools=interactive?`<div class="zoomTools" role="group" aria-label="${uiText('圖表縮放')}">
    ${zoomButton('out',uiText('縮小圖表'),icon('minus',17))}${zoomButton('in',uiText('放大圖表'),icon('plus',17))}</div>`:''
  const controls=interactive?`<div class="zoomContext" hidden>
    <div>${zoomButton('left',uiText('查看較早時段'),icon('back',17))}<span id="zoomPeriod"></span>
    ${zoomButton('right',uiText('查看較晚時段'),icon('arrowRight',17))}${zoomButton('reset',uiText('還原至')+uiText(spans[span]),uiText('還原'))}</div>
    ${home?'':`<small>${gestures}</small>`}</div>`:''
  function historyStatus(){
    stopHistoryWake()
    if(!canLoad)return null
    const job=range.base&&backfill?.key===key&&backfill.screen===route()?backfill:null
    if(job?.loading)return {text:uiText('正在載入較早的走勢…'),loading:true}
    const incomplete=range.partial||range.points.length<2||subset||item.partial||job?.missing||!job&&unavailable||
      cache.geckoRetry>now&&historyGap(range.points,range.from,range.to,now,exchange)
    const limit=online&&incomplete&&historyLimit(index)
    if(limit){
      historyWake={screen:route(),key,storage:cache,at:limit.at}
      resumeHistory()
      const reason=limit.code===429?uiText('限流（429）'):limit.code?uiText('拒絕查詢（')+limit.code+'）':uiText('暫停查詢')
      const time=new Date(limit.at).toLocaleTimeString(locale,{hour12:false})
      return {text:`${limit.name} ${reason} · ${time} ${uiText('自動補價')}`,rateLimited:limit.code===429}
    }
    if(job?.message)return {text:job.message,action:job.retry?btn('retryWindow',uiText('重新下載'),'','textbtn'):''}
    if(job&&!range.partial&&!subset)return null
    const older=range.base&&range.from<full.from
    const status=pending?(older?uiText('正在載入較早的走勢…'):uiText('正在載入')+uiText(spans[span])+uiText('走勢…')):
      unavailable?uiText('部分歷史報價未能取得，已保留快取'):
      range.partial&&interactive?(!range.points.length?(index?uiText('此期間沒有交易報價，可切換較長區間'):uiText('試著縮小圖表或移至其他日期')):
        range.lateStart?uiText('僅有 ')+dt(range.points[0][0])+uiText(' 起的部分資料'):uiText('所選區間僅有部分資料')):''
    return status?{text:status,action:interactive?retry:'',loading:pending}:null
  }
  // The retry timer belongs to the chart. Opening and closing the report
  // only reads its current state, even before the first quote arrives.
  chartDetail.status=()=>{
    const status=historyStatus()
    const message=status?`<div class="historyStatus" role="status">${esc(status.text)}${status.action||''}</div>`:''
    if(!home){
      $('#chartStatus').innerHTML=message
      return
    }
    const badge=$('.quoteBadge')
    if(!badge)return
    const missing=item.partial&&known(item.value)
    const stale=stamp&&now-stamp>15*60000
    const sold=state.online&&closedJobs.length>0
    const filling=sold&&!!closedRun
    const limited=sold&&closedMode()&&closedRetry()>Date.now()
    let label=''
    if(missing||subset)label=uiText('缺價')
    else if(status?.loading||filling)label=uiText('補價中')
    else if(status?.rateLimited||limited)label=uiText('限流')
    else if(status||sold)label=uiText('缺價')
    else if(syncing||stale)label=uiText('提醒')
    badge.hidden=!label
    badge.querySelector('span').textContent=label
    badge.classList.toggle('loading',!!status?.loading||filling)
    badge.setAttribute('aria-label',`${uiText('報價狀態')}，${label}，${uiText('查看詳情')}`)
    const line=(name,content)=>content?`<div class="quoteIssue"><small>${name}</small>${content}</div>`:''
    chartDetail.report=line(uiText('持倉估值'),missing?uiText('部分持倉未計價，合計只包含有報價的持倉。'):'')+
      line(uiText('歷史走勢'),subset?`<div id="chartCoverage">${esc(subset)}</div>`:'')+
      line(uiText('行情更新'),message?`<div id="chartStatus">${message}</div>`:'')+
      line(uiText('交易紀錄'),syncing?uiText('交易同步未完成'):'')+
      line(uiText('最近報價'),stale?dt(stamp):'')
    if(sold)chartDetail.report+=line(closedLabel(),filling?uiText('補價中'):limited?uiText('限流'):
      walletText('部分清倉代幣缺少歷史報價，當時的總額可能不完整。','部分清仓代币缺少历史报价，当时的总额可能不完整。',
        'Some sold tokens have missing prices. Historical totals may be incomplete.'))+(closedMode()?'':closedSetting())
    if(chartDetail.report&&(state.online||cache.spots))chartDetail.report+=actionRow('sourceReport','info',marketCopy().sources)
    const report=$('#quoteReport')
    if(report)report.innerHTML=chartDetail.report||note(uiText('報價已更新，目前沒有其他提醒。'))
  }
  if(tools)scrubbing=()=>{
    let custom
    const updateTools=()=>{
      const zoomed=!!range.base
      const context=$('.zoomContext')
      context.hidden=!zoomed
      if(custom!==zoomed){
        custom=zoomed
        const preset=$('.periods [data-id="'+span+'"]')
        if(preset){
          preset.classList.toggle('on',!custom)
          preset.setAttribute('aria-pressed',String(!custom))
        }
      }
      const points=range.points
      $('[data-action="chartZoom"][data-id="out"]').disabled=range.from<=timeline.from&&range.to>=timeline.to
      $('[data-action="chartZoom"][data-id="in"]').disabled=points.length<2||
        points.length===2&&points[1][0]-points[0][0]>=range.to-range.from
      $('[data-action="showHistory"]').disabled=!points.length
      $('#chartTitle').textContent=readingTitle()
      if(zoomed){
        $('#zoomPeriod').textContent=zoomPeriod(range.from,range.to)
        context.querySelector('[data-id="left"]').disabled=range.from<=timeline.earliest
        context.querySelector('[data-id="right"]').disabled=range.to>=timeline.to
      }
    }
    updateTools()
    const apply=scrub(range,(p,missing)=>{
      // A historical subtotal is not comparable to the current total. Keep
      // the latter in place and label the former beside its timestamp.
      const subtotal=!!p&&!range.base&&!!range.timeline.subset
      $('#chartTitle').textContent=readingTitle(!!p&&!subtotal||missing)
      $('#reading').innerHTML=missing?headline('—')+`<div class="gain">${uiText('此區間無資料')}</div>`:reading(p,subtotal)
      if(subtotal)return {caption:uiText('部分持倉')+' '+value(p[1])}
    },qty,(next,refreshed)=>{
      range=next
      if(next.base)route().zoom={key,from:next.from,to:next.to,days:historyPeriod(next)}
      else delete route().zoom
      repaintChart(next,qty)
      subset=chartDetail.subset=next.timeline.subset
      $('#reading').innerHTML=reading()
      if(!home){
        $('#low').textContent=value(next.low)
        $('#high').textContent=value(next.high)
        $('#chartStart').innerHTML=baseline()
      }
      if(!home)$('#chartCoverage').textContent=subset||''
      chartDetail.carry=next.carry
      chartDetail.data=next.points
      chartDetail.zoomed=!!next.base
      updateTools()
      if(!refreshed&&online)queueBackfill()
    },()=>{
      chartDetail.status()
      if(!range.base&&Date.now()-now>=60000)render()
    })
    chartDetail.defer=apply.defer
    chartDetail.rebase=()=>{
      if(!online||key!==chartKey())return
      const {page,id}=route()
      const fresh=index?feed?.quote(id):home?view().total:page==='group'?group(id):
        page==='equity'?equity(id):page==='watch'?watchItem(id):asset(id)
      if(!fresh)return
      full=makeWindow(fresh)
      timeline=full.timeline
      data=full.points
      partial=full.partial
      apply.rebase(full)
    }
    chartDetail.adjust=id=>{
      if(id==='reset')apply(resetRange(range))
      else if(id==='in'||id==='out')apply(zoomRange(range,id==='in'?2:.5))
      else apply(panRange(range,id==='left'?-.5:.5))
    }
  }
  const stockInfo=item.equity?(showTrade?asOf(info):stockStamp(item))+errorDetails(quoteErrors([item])):''
  return `<div class="hero">${prev}<div class="figure${tools?' hasTools':''}"><div id="reading">${reading()}</div>${tools}</div>${stockInfo}${chart}${controls}
    ${noBalance?'':`<div class="periods" role="group" aria-label="${uiText('圖表期間')}">${daily}${more}</div>`}${stats}
    ${!home&&yearlyLimit?`<p class="coverage">${yearlyLimit}</p>`:''}
    ${home?'':`<div id="chartStart">${baseline()}</div>
      <p id="chartCoverage" class="coverage">${subset||''}</p>
      <div id="chartStatus"></div>${showTrade?'':asOf(info)}`}</div>`
}

function historySheet(){
  const {data,subset,title,value,details}=chartDetail
  const label=title+' · '+(chartDetail.zoomed?uiText('自訂區間'):uiText(spans[span]))
  sheet(label,(details?details():'')+note((subset?subset+'。':'')+(chartDetail.carry?uiText('最早一筆為區間起點前的最後報價，作為漲跌基準。'):'')+uiText('本機時間，最新在前。共 ')+data.length+uiText(' 筆。'))+
    '<div id="observations"></div><div id="moreObservations"></div>')
  let next=data.length
  function append(){
    const end=Math.max(0,next-50)
    const rows=data.slice(end,next).reverse()
    $('#observations').insertAdjacentHTML('beforeend',rows.map(([time,v])=>
      `<div class="observation"><time>${stampFull(time)}</time><b>${value(v)}</b></div>`).join(''))
    next=end
    const more=$('#moreObservations')
    more.innerHTML=next?uiText('<button type="button" class="soft">顯示更早紀錄</button>'):''
    if(next)more.firstChild.onclick=append
  }
  append()
}
function groupCard(g){
  const text=privateText(money(g.value))
  const delta=concealed||!known(g.change)?'':pct(g.change)+(wantsStocks()?'':' <span>24h</span>')
  return btn('group',`<span class="cardHead">${ring({assets:g.positions},27)}<strong>${esc(g.name)}</strong></span>
    <b class="${text.length>12?'wideValue':''}">${text}</b>${delta?`<small>${delta}</small>`:''}`,g.id,'basket')
}
function company(a){
  const name=(a.equity||a.instrument?companies:ticker)[a.instrument?.ticker||a.symbol]
  return typeof name==='string'?name:''
}
function stockTokenBadge(a){
  if(!a.equity||!chainMode())return ''
  return `<stock-badge data-ticker="${esc(a.symbol)}"></stock-badge>`
}
function listSymbol(a){
  const badge=stockTokenBadge(a),symbol=esc(a.symbol)
  return badge?`<span class="tokenizedTicker"><span>${symbol}</span>${badge}</span>`:symbol
}
const missingTokenAverage=()=>uiText('代幣均價')+' · '+uiText('尚無報價')
function row(a,context='holdings'){
  return btn(a.publicQuote?'watch':a.equity?'equity':'asset',mark(a)+rowContent(a,context),
    a.id,'asset quoteRow'+(a.equity?' equity':''))
}
const pendingLabel=()=>walletText('待核對','待核对','Unconfirmed')
const rpcLabel=()=>walletText('節點','节点','RPC')
const baseUnits=units=>esc(units)+' '+walletText('最小單位','最小单位','base units')
const indexedAmount=info=>known(info.indexed)?amount(info.indexed):baseUnits(info.indexUnits)
function evmPending(a){
  if(!evmChain(a.chain)||a.qty!==null)return
  const info=state.nativeDetails?.[a.chain]?.discovered?.[a.mint.toLowerCase()]
  if(info?.unverified)return info
}
function rowContent(a,context){
  const preview=context==='home',market=context==='market'
  const unit=preview?(a.equity?uiText('股等值'):uiText('枚')):esc(a.symbol)
  const unlisted=evmChain(a.chain)&&a.mint!=='@native'&&!a.quoteApproved
  const pending=!market&&evmPending(a)
  if(pending){
    const comparison=pending.indexUnits?' · Blockscout '+privateText(indexedAmount(pending))+' · '+rpcLabel()+' '+privateText('0'):
      pending.units?' · '+privateText(baseUnits(pending.units)):''
    return `<div class="stretch"><strong>${listSymbol(a)}</strong>
      <small class="pendingBalance">${pendingLabel()}${comparison}</small>
      ${preview?'':`<small>${esc(short(a.mint))}</small>`}</div>${icon('right',17)}`
  }
  const desc=market?esc(watchDescription(a)):
    privateText(known(a.qty)?amount(a.qty)+' '+unit:'—')
  const series=slice(a.series,1)
  const details=market?money(a.price,true):privateText(money(a.value))
  const flags=preview?[a.excluded?uiText('未計入'):'',a.source==='fallback'?uiText('暫用均價'):'',
    a.equity&&a.source!=='stock'&&a.time&&Date.now()-a.time>15*60000?uiText('快取'):'',a.warning?warningText(a):''].filter(Boolean).join(' · '):''
  const quoteNote=market&&a.equity?(a.source==='fallback'?uiText('暫用代幣均價')+' · 24h':
    !state.equityLive&&!a.members.length?missingTokenAverage():''):''
  const prices=preview&&!known(a.value)&&!a.series.length?icon('right',17):
    spark(series.length>1?series:slice(a.series,30),a.change)+
    `<div class="right"><strong>${details}</strong><small>${pct(a.change)}</small></div>`
  return `<div class="stretch"><strong>${listSymbol(a)}</strong>
    ${preview&&!known(a.qty)?'':`<small>${desc}</small>`}${preview||market?stockStamp(a):''}${unlisted&&!market&&!preview?`<small>${esc(short(a.mint))}</small>`:''}${flags||quoteNote?`<small class="warningText">${flags||quoteNote}</small>`:''}</div>
    ${prices}`
}
function sourceLabel(a){
  return ({stock:personal()?uiText('股票報價'):uiText('示範股價'),average:uiText('代幣均價'),fallback:uiText('暫用代幣均價'),none:uiText('尚無報價')})[a.source]
}
function fxStamp(a){
  return uiText('匯率')+(a.fxDelayed?' · '+uiText('延遲'):'')+' '+dt(a.fxTime)
}
function stockState(a){
  return a.stockStatus==='closed'?uiText('休市'):a.stockStatus==='delayed'?uiText('延遲'):''
}
function streamLabel(source=stream){
  if(!source?.status)return ''
  if(source.status==='denied')return 'WebSocket · '+uiText('拒絕查詢')
  if(source.status==='retry'){
    const detail=source.error>0&&source.error<600?'HTTP '+source.error:
      source.error>0?String(source.error):uiText('暫時無法連線')
    return 'WebSocket · '+detail
  }
  if(source.status==='format')return 'WebSocket · '+uiText('回應格式錯誤')
  if(source.status==='silent')return 'WebSocket · '+uiText('尚無報價')
  if(source.status==='ticks')return 'WebSocket · '+source.coverage
  return 'WebSocket · '+uiText('更新中')
}
function stockStamp(a){
  if(a.source!=='stock'||!personal())return ''
  const status=stockState(a)
  const text=[status?status+' · '+dt(a.sourceTime):'',a.fxDelayed?fxStamp(a):''].filter(Boolean)
  return text.map(s=>`<small class="sourceText">${esc(s)}</small>`).join('')
}
const listedStock=(a,page=route().page)=>a.qty!==0||a.hasMovements||['group','equity'].includes(page)
function quoteErrors(assets){
  if(!liveStocks())return []
  const errors=new Map()
  for(const a of assets){
    if(!a.equity||!listedStock(a))continue
    for(const issue of stockIssues(cache,a.symbol,cur))errors.set(issue.code,issue)
  }
  return [...errors.values()]
}
function errorDetails(errors){
  const copy=stockText(quoteAgeDays)
  return errors.map(({code,reason,status,providerCode,retry,time,checked,cached,source})=>{
    const crypto=code.endsWith('-USD'),fx=code.endsWith('=X')
    const name=crypto?cur+'/USD · '+uiText('匯率'):fx?'USD/'+cur+' · '+uiText('匯率'):code
    const field={symbol:uiText('代號'),currency:uiText('幣別')+' ('+(fx?cur:'USD')+')',
      type:crypto?'CRYPTOCURRENCY':fx?'CURRENCY':'EQUITY / ETF',price:uiText('價格'),time:uiText('報價時間')}[reason]
    const http=status===429?uiText('行情服務暫時限制查詢'):[401,403].includes(status)?uiText('拒絕查詢'):
      status===404?uiText('尚無報價'):uiText('查詢失敗')
    const message=field?uiText('回應格式錯誤')+' · '+field:({
      http:'HTTP '+status+' · '+http,network:uiText('網路中斷或逾時'),format:uiText('回應格式錯誤')+' · JSON',
      missing:uiText('尚無報價'),provider:uiText('查詢失敗'),unsupported:uiText('缺少換算匯率'),
      expired:copy.expired,future:copy.future
    })[reason]||uiText('查詢失敗')
    const info=[time?uiText('報價時間')+' '+stampFull(time):'',cached?uiText('快取'):'',
      retry?new Date(retry).toLocaleString(locale,{hour12:false})+' '+uiText('後可重試'):''].filter(Boolean)
    return `<div class="quoteIssue"><small class="issueHead"><span>${esc(source||'Yahoo Finance')} · ${esc(name)}</span>${checked?'<time>'+dt(checked)+'</time>':''}</small>
      ${esc(message)}${providerCode?' ('+esc(providerCode)+')':''}
      ${info.length?`<small>${esc(info.join(' · '))}</small>`:''}</div>`
  }).join('')
}
function stockReport(){
  const current=route().page==='group'?group(route().id):view().total
  const details=errorDetails(quoteErrors(current.assets))
  if(!details)return note(uiText('報價已更新，目前沒有其他提醒。'))
  return (streamLabel()?note(streamLabel()):'')+details
}
function priceSwitch(){
  const selected=state.equityLive?'stock':'mean'
  return `<div class="quoteSwitch"><span>${uiText('估值依據')}</span><div role="group" aria-label="${uiText('股票估值依據')}">${
    [['stock',uiText('股票報價')],['mean',uiText('代幣均價')]].map(([id,name])=>
      `<button ${attr('priceSource',id)} aria-pressed="${selected===id}">${name}</button>`).join('')
  }</div></div>`
}
function viewSwitch(compact=false){
  const market=route().page==='market'
  const stock=market?watch.mode==='stock':!!state.stockView
  const stockMenu=compact&&route().page==='home'&&state.stockView
  const label=market?watchText().title:uiText('持倉顯示模式')
  return `<div class="tabs viewMode${compact?' compact':''}" role="group" aria-label="${label}">${
    [['token',uiText('代幣'),'coins'],['stock',uiText('股票'),'building']].map(([id,name,glyph])=>{
      if(stockMenu&&id==='stock'){
        const source=wantsStocks()?uiText('股價'):uiText('均價')
        return `<button type="button" class="on stockMenu" ${attr('quoteMenu')} aria-pressed="true" aria-haspopup="dialog"
          aria-label="${uiText('股票模式')}，${wantsStocks()?uiText('股票報價'):uiText('代幣均價')}，${uiText('切換估值依據')}">${uiText('股票')} · ${source}${icon('down',14)}</button>`
      }
      const text=name+(market&&!locale.startsWith('zh')?'':uiText('模式'))
      return toggle('viewMode',id,compact?name:icon(glyph,17)+text,(id==='stock')===stock,text)
    }).join('')
  }</div>`+(!compact&&stock?priceSwitch():'')
}
function quoteMenu(){
  const tail=selected=>selected?icon('check',20):''
  sheet(uiText('股票估值依據'),
    actionRow('priceSource','trend',uiText('股票報價'),personal()?uiText('使用 Yahoo Finance 股價，無法取得時暫用代幣均價。'):uiText('使用示範股票報價。'),'stock',tail(wantsStocks()))+
    actionRow('priceSource','coins',uiText('代幣均價'),uiText('取各發行商報價的算術平均。'),'mean',tail(!wantsStocks())))
}
function metricSwitch(modes){
  return uiText('<div class="tabs metric" role="group" aria-label="圖表內容">')+
    modes.map(([k,s])=>toggle('metric',k,s,k===metric)).join('')+'</div>'
}
function warningText(a){
  const spread=a.spread>=spreadLimit-1e-9?uiText('發行商價差 ')+pc(a.spread,false):''
  const drift=a.divergence>=spreadLimit-1e-9?uiText('偏離股價 ')+pc(a.divergence,false):''
  return [spread,drift].filter(Boolean).join(' · ')
}
function viewNotice(assets,compact=false){
  if(!state.stockView)return ''
  const stocks=assets.filter(a=>a.equity&&listedStock(a))
  if(!stocks.length)return note(compact?uiText('尚無可合併的股票代幣'):uiText('目前沒有可合併的股票代幣，其他資產保留原樣。'))
  const warnings=stocks.filter(a=>a.warning)
  const unavailable=stocks.filter(a=>a.source==='fallback')
  const missing=stocks.filter(a=>a.source==='none')
  const info=[]
  if(state.equityLive){
    const priced=stocks.filter(a=>a.source==='stock')
    if(priced.length){
      const [first]=priced
      const status=stockState(first)
      if(!personal())info.push(uiText('示範股票報價'))
      else if(status&&priced.every(a=>a.stockStatus===first.stockStatus)){
        info.push('Yahoo Finance',status)
        if(priced.every(a=>a.sourceTime===first.sourceTime))info.push(uiText('報價時間 ')+dt(first.sourceTime))
      }else info.push(compact?uiText('股價可能延遲'):uiText('Yahoo Finance · 報價可能延遲'))
      if(first.fxDelayed)info.push(fxStamp(first))
    }
    if(unavailable.length)info.push(unavailable.length+uiText(' 項暫用代幣均價'))
    if(streamLabel())info.push(streamLabel())
  }else if(!compact)info.push(uiText('每家發行商各計一份報價，取算術平均'))
  if(missing.length)info.push(missing.length+uiText(' 項無報價'))
  const errors=quoteErrors(stocks)
  if(errors.length&&!unavailable.length&&!missing.length)info.push(uiText('更新失敗')+' · '+uiText('快取'))
  return (warnings.length?btn('alerts',`<b aria-hidden="true">!</b><span class="stretch">${warnings.length} ${uiText('項報價偏離達')} ${spreadLimit}%</span>${icon('right',16)}`,'','priceAlert'):'')+
    (info.length?`<div class="valuationInfo"><span>${info.join(' · ')}</span>${errors.length?link('stockErrors',stockText(quoteAgeDays).details):''}</div>`:'')
}
function priceWarnings(){
  const current=route().page==='group'?group(route().id):view().total
  const rows=current.assets.filter(a=>a.warning)
  sheet(uiText('報價偏離警示'),note(uiText('發行商最高價與最低價之差除以均價，或任一代幣報價相對股價的偏離達 ')+spreadLimit+uiText('% 時提醒。均價仍納入所有有效報價。'))+
    rows.map(a=>actionRow('equity','market',a.symbol,warningText(a),a.id,stockTokenBadge(a)+icon('right',18))).join(''))
}
function equityRow(a,allocation=false,showChange=false){
  const holding=privateText(amount(a.qty)+uiText(' 股等值'))
  const value=privateText(money(a.value))
  const weight=a.excluded?uiText('未計入'):privateText(pc(a.actual_pct,false)+' / '+pc(a.target_pct,false))
  const source=sourceLabel(a)
  const stale=a.source!=='stock'&&a.time&&Date.now()-a.time>15*60000
  const info=[source,stale?uiText('快取'):'',a.excluded?uiText('未計入'):''].filter(Boolean).join(' · ')
  return btn('equity',`${mark(a)}<div class="stretch"><strong>${listSymbol(a)}</strong>
    <small>${holding}</small><small class="sourceText">${info}</small>${stockStamp(a)}
    ${a.warning?`<small class="warningText">! ${warningText(a)}</small>`:''}</div>
    <div class="right"><strong>${value}</strong><small>${money(a.price,true)} / ${uiText('股')}</small>
    <small>${allocation?weight+(showChange?' · '+pct(a.change):''):pct(a.change)}</small></div>${allocation?weightBar(a):''}`,a.id,'asset equity'+(allocation?' weightRow':''))
}
function issuerPrices(a){
  if(!a.issuers.length)return ''
  const quotes=a.issuers.map(r=>`<div class="observation"><span>${esc(r.issuer)}<small>${r.time?stampFull(r.time):uiText('尚無有效時間')}</small></span>
      <strong>${money(r.price,true)}</strong></div>`).join('')
  return title(uiText('發行商報價'),`<small>${a.available} / ${a.issuers.length} ${uiText('家')} · ${uiText('每股')}</small>`)+quotes+
    `<div class="observation meanLine"><span>${uiText('算術平均')}</span><strong>${money(a.average,true)}</strong></div>`+
    note(uiText('每家取一份最新有效報價，依換股比例換算。價差或相對股價偏離達 ')+spreadLimit+uiText('% 會提醒。'))
}
const stockTokens=stockTokenFeed(call)
const routeSync=stockRouteSync(call,stockTokens,{
  enabled:chainMode,fail,
  paint(s,restoring){
    paintQuoteProgress(s,true)
    if(!document.hidden)paintStockTokens()
    if(restoring&&window.Luma.openRoutes?.())window.showRoutes()
  },
  finish(s,cancelled){
    const expanded=!!$('#routeProgress')
    if(expanded)close()
    $('#routeDock').hidden=true
    document.body.classList.remove('hasRoutes')
    if(!document.hidden)paintStockTokens()
    if(!chainMode()||cancelled||s?.reason==='cancel'||!s)return
    if(s.reason)notify(quoteFailure(s.reason),5000)
    else if(s.errors||expanded)notify(routeCount(s))
  }
})
function tokenMarket(ticker){
  const offline=navigator.onLine===false
  const market=stockTokens.view(ticker,offline)
  if(!offline&&routeSync.pending(ticker))return {...market,rows:market?.rows||[],expired:false,loading:true}
  return market
}
let tokenExpiry
const tokenText=walletText
const tokenTitle=()=>tokenText('可交易股票代幣','可交易股票代币','Tradable stock tokens')
const tokenCacheLabel=market=>market.session?tokenText('盤中快取','盘中缓存','Regular session cache'):
  tokenText('盤外快取','盘外缓存','Outside regular hours · cached')
const tokenCacheStamp=market=>tokenCacheLabel(market)+' · '+stampFull(market.start)
const outsideSession=()=>tokenText('美股盤外試算','美股盘外试算','Outside regular US hours')
const tokenCacheHint=()=>tokenText('這是當時以 1 USDC 試算的結果。請重新查詢以確認目前的買賣路徑。',
  '这是当时以 1 USDC 试算的结果。请重新查询以确认当前的买卖路径。',
  'These estimates used 1 USDC at the time shown. Refresh to check current routes.')
const liquidityLabel=()=>tokenText('流動性','流动性','Liquidity')+' (USD)'
// Observe badges for incremental painting and ad-hoc search results. The
// actual saved stock list is queued from the model, independent of scrolling.
const visibleBadges=new Set()
let badgeTimer,badgeDue
function scheduleBadges(delay=150){
  // Streaming quotes can rebuild the rows every 250 ms. Keep the earlier wake.
  const due=Date.now()+delay
  if(badgeTimer&&badgeDue<=due)return
  clearTimeout(badgeTimer)
  badgeDue=due
  badgeTimer=setTimeout(checkBadges,delay)
}
const badgeObserver=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
    if(isIntersecting&&target.isConnected){
      visibleBadges.add(target)
      target.paint()
    }else visibleBadges.delete(target)
  }
  scheduleBadges()
})
customElements.define('stock-badge',class extends HTMLElement{
  connectedCallback(){
    this.paint()
    badgeObserver.observe(this)
  }
  disconnectedCallback(){
    badgeObserver.unobserve(this)
    if(visibleBadges.delete(this))scheduleBadges()
  }
  paint(){
    const market=chainMode()&&tokenMarket(this.dataset.ticker)
    const key=market?.rows?.length?market.cached?market.start:'live':null
    if(key===this.badgeKey)return
    this.badgeKey=key
    const label=esc(tokenTitle()+(market?.cached?' · '+tokenCacheStamp(market):''))
    this.innerHTML=key?`<span class="stockTokenBadge${market.cached?' cached':''}" role="img" aria-label="${label}" title="${label}">${icon('coins',16)}</span>`:''
  }
})
function checkBadges(force=false){
  clearTimeout(badgeTimer)
  badgeTimer=null
  if($('#stockTokens')||!chainMode()||document.hidden||navigator.onLine===false||window.Luma?.quoteReturnPending?.())return
  const {page,id}=route()
  const tickers=new Set()
  if(page==='market'&&watchStock()){
    for(const item of watchItems())tickers.add(item.symbol)
  }else if(state.stockView&&['home','holdings','pie','group'].includes(page)){
    const items=page==='group'?group(id)?.assets:view().assets
    for(const item of items||[])if(item.equity&&listedStock(item,page))tickers.add(item.symbol)
  }
  for(const badge of visibleBadges){
    badge.paint()
    if(!badge.closest('[inert]'))tickers.add(badge.dataset.ticker)
  }
  if(tickers.size)scheduleBadges(routeSync.request(tickers,false,force))
}
const tokenBasis=()=>tokenText(
  `App 會在背景檢查股票清單和搜尋結果中已收錄的代幣。未收錄的股票可手動將代號送至 Jupiter 搜尋。App 會核對 mint 和發行商，並以 1 USDC 試算買入及賣回。檢查結果會加密快取在裝置上，最多沿用 ${quoteAgeDays} 天。灰色雙幣圖示代表過去有雙向報價，交易前請確認最新報價。`,
  `App 会在后台检查股票列表和搜索结果中已收录的代币。未收录的股票可手动将代码发送至 Jupiter 搜索。App 会核对 mint 和发行商，并以 1 USDC 试算买入及卖回。检查结果会加密缓存在设备上，最多沿用 ${quoteAgeDays} 天。灰色双币图标代表过去有双向报价，交易前请确认最新报价。`,
  `The app checks tokens in its directory for your stock list and visible search results in the background. You can manually send other tickers to Jupiter to search for tokens. The app verifies the issuer and mint. It quotes a 1 USDC purchase and sale, then reuses encrypted results on this device for up to ${quoteAgeDays} days. A gray coin icon indicates past quotes. Check current quotes before trading.`)
const usdValue=value=>!known(value)?uiText('未提供'):value<.01?'<0.01':fmt(value)
const roundTripLabel=loss=>loss<0?tokenText('往返收益','往返收益','Round-trip gain'):
  tokenText('往返損失','往返损失','Round-trip loss')
const roundTripPercent=loss=>`<bdi class="${dir(-loss)}">${fmt(Math.abs(loss),2,4)}%</bdi>`
function tokenPanel(ticker){
  const section=title(tokenTitle())
  if(!personal())return section+note(tokenText('示範帳戶不查詢交易路徑。請在個人錢包開啟分鏈報價。','示范账户不查询交易路径。请在个人钱包开启分链报价。','Route checks are off in the demo. Enable chain pricing in a personal wallet.'))
  if(!chainMode())return section+btn('routePrices',icon('shield',18)+
    tokenText('開啟分鏈報價以查詢已驗證代幣','开启分链报价以查询已验证代币','Enable chain pricing to check verified tokens'),'','watchAccess')
  const unlisted=!hasStockMint(ticker)
  const market=tokenMarket(ticker),offline=navigator.onLine===false
  const refresh=unlisted?'':ib('refreshStockTokens','refresh',tokenText('重新查詢股票代幣','重新查询股票代币','Refresh stock tokens'))
  const head=title(tokenTitle(),'<span class="tokenNetwork">'+icon('shield',15)+'Solana'+(market?.loading||offline?'':refresh)+'</span>')
  if(offline&&!market?.cached)return head+note(uiText('網路中斷或逾時'))
  const rows=market?.rows||[]
  const cached=market?.cached
  const banner=cached?`<div class="tokenCache">${icon('history',16)}<span>${esc(tokenCacheStamp(market))}</span></div>`:''
  const check=unlisted&&!offline&&!market?.loading&&!(market?.retry>Date.now())?btn('refreshStockTokens',icon('refresh',18)+
    tokenText('手動檢查 Jupiter','手动检查 Jupiter','Check Jupiter manually'),'','watchAccess'):''
  const status=unlisted&&(!market||market.expired)?tokenText(
    '內建清單尚未收錄。可用股票代號向 Jupiter 查詢代幣，並檢查買賣路徑。',
    '内置列表尚未收录。可用股票代码向 Jupiter 查询代币，并检查买卖路径。',
    'This stock is outside the built-in directory. Search Jupiter by ticker to check tokens and routes.'):
    !market||market.expired?tokenText('請重新查詢以確認買賣路徑。','请重新查询以确认买卖路径。','Refresh to check buy and sell routes.'):
    market.loading?tokenText('正在確認買賣路徑…','正在确认买卖路径…','Checking buy and sell routes…'):
    market.retry>Date.now()?stampFull(market.retry)+' '+uiText('後可重試'):
    market.retry?tokenText('可重新查詢買賣路徑。','可重新查询买卖路径。','You can check routes again.'):
    market.failed?tokenText('部分資料無法驗證，請稍後重試。','部分数据无法验证，请稍后重试。','Some checks failed. Try again later.'):
    market.noRoute?tokenText('這次查無雙向報價，保留盤中紀錄。','这次查无双向报价，保留盘中记录。','No two-way quote this time. Showing the regular session record.'):
    market.matches===0?tokenText('上次查詢未找到通過驗證且有近期價格的代幣。','上次查询未找到通过验证且有近期价格的代币。','The last check found no verified tokens with a recent price.'):
    market.matches&&!rows.length?tokenText('上次查詢找到已驗證代幣，但查無雙向報價。','上次查询找到已验证代币，但查无双向报价。','The last check found verified tokens but no two-way quotes.'):
    cached&&!rows.length?tokenText('上次檢查時沒有符合條件的雙向報價。','上次检查时没有符合条件的双向报价。','No qualifying two-way quotes at the last check.'):
    !rows.length?tokenText('目前沒有已驗證且可雙向交易的代幣。','目前没有已验证且可双向交易的代币。','No verified tokens with two-way quotes right now.'):''
  const columns='<div class="between tokenColumns"><span>'+tokenText('代幣 / 發行商','代币 / 发行商','Token / issuer')+
    '</span><span>'+liquidityLabel()+'</span></div>'
  const hint=offline?uiText('網路中斷或逾時'):
    !rows.length&&market?.session===0&&!market.loading&&!market.failed&&!market.retry?
      unlisted?tokenText('尚無盤中紀錄。可在美股開盤時再手動檢查。','尚无盘中记录。可在美股开盘时再手动检查。','Check manually during US market hours to save a regular session result.'):
      tokenText('尚無盤中紀錄。美股開盤時查看這檔股票，App 就會記錄當時的結果。',
        '尚无盘中记录。美股开盘时查看这只股票，App 就会记录当时的结果。',
        'No regular session record yet. View this stock during US market hours to save a check.'):
    cached&&rows.length?tokenCacheHint():
    rows.length?(market.session?'':outsideSession()+' · ')+
      tokenText('Jupiter 已驗證 · 1 USDC 雙向報價','Jupiter 已验证 · 1 USDC 双向报价','Verified by Jupiter · 1 USDC two-way quotes')+
      ' · '+new Date(rows[0].checked).toLocaleTimeString(locale,{hour:'2-digit',minute:'2-digit',hour12:false}):''
  return head+banner+(rows.length?columns:'')+rows.map(r=>btn('stockTokenInfo',mark({symbol:r.symbol,instrument:{ticker,issuer:r.issuer}})+
    `<div class="stretch"><strong>${esc(r.symbol)} ${cached?'':icon('check',15)}</strong><small>${esc(r.issuer)}</small></div>
    <div class="right"><strong>${esc(usdValue(r.liquidity))}</strong>
      <small>${roundTripLabel(r.lossPct)} ${roundTripPercent(r.lossPct)}</small></div>${icon('right',16)}`,r.mint,'asset stockToken')).join('')+
    (status?`<p class="note" role="status">${status}</p>`:'')+
    (hint?note(hint):'')+check
}
function tradableTokens(a){
  return `<section id="stockTokens" data-ticker="${esc(a.symbol)}">${tokenPanel(a.symbol)}</section>`
}
function paintStockTokens(){
  clearTimeout(tokenExpiry)
  const panel=$('#stockTokens')
  if(!panel){
    for(const badge of visibleBadges)badge.paint()
    if(visibleBadges.size)scheduleBadges()
    return
  }
  const ticker=panel.dataset.ticker
  renderWithLogos(panel,tokenPanel(ticker))
  const market=tokenMarket(ticker)
  if(market&&!market.expired){
    const now=Date.now(),boundary=nextStockBoundary(now)
    const next=Math.min(boundary,market.expires??Infinity,market.retry>now?market.retry:Infinity)
    tokenExpiry=setTimeout(next===boundary?()=>refreshStockTokens():paintStockTokens,Math.max(0,next-now))
  }
}
function refreshStockTokens(force=false){
  const panel=$('#stockTokens')
  if(!chainMode()||document.hidden||navigator.onLine===false||window.Luma?.quoteReturnPending?.()){
    clearTimeout(badgeTimer)
    badgeTimer=null
    if(!chainMode())stockTokens.stop()
    if(!document.hidden&&(panel||visibleBadges.size))paintStockTokens()
    return
  }
  if(!panel){clearTimeout(tokenExpiry);return checkBadges(force)}
  routeSync.request([panel.dataset.ticker],true,force)
  paintStockTokens()
}
window.addEventListener('offline',()=>refreshStockTokens())
window.addEventListener('online',()=>refreshStockTokens())
function stockTokenInfo(mint){
  const ticker=$('#stockTokens')?.dataset.ticker
  const market=tokenMarket(ticker)
  const token=market?.rows.find(r=>r.mint===mint)
  if(!token||!chainMode())return paintStockTokens()
  sheet(esc(token.symbol),`<div class="observation"><span>${tokenText('發行商','发行商','Issuer')}</span><b>${esc(token.issuer)}</b></div>
    <div class="observation"><span>${uiText('代幣價格')} (USD)</span><b>${fmt(token.price,2,token.price<1?8:2)}</b></div>
    <div class="observation"><span>${liquidityLabel()}</span><b>${esc(usdValue(token.liquidity))}</b></div>
    <div class="observation"><span>${tokenText('以 1 USDC 買入再賣回','以 1 USDC 买入再卖回','Buy with 1 USDC, then sell')}</span><b dir="ltr">${fmt(token.returnedUsdc,2,6)} USDC</b></div>
    <div class="observation"><span>${roundTripLabel(token.lossPct)}</span><b>${roundTripPercent(token.lossPct)}</b></div>
    <div class="tokenMint"><small>Solana mint</small><code dir="ltr">${esc(mint)}</code></div>`+
    note('Jupiter · '+(market.cached?tokenCacheLabel(market)+' · ':market.session?'':outsideSession()+' · ')+stampFull(token.checked))+
    (market.cached?note(tokenCacheHint()):'')+note(tokenText(
      '依 Jupiter 買入及全數賣回的兩次報價試算，未扣除 Solana 網路費。交易金額和行情變動都可能影響成交結果。',
      '根据 Jupiter 买入及全部卖回的两次报价试算，未扣除 Solana 网络费。交易金额和行情变化都可能影响成交结果。',
      'Based on Jupiter quotes to buy and sell back all tokens, excluding Solana network fees. Results can vary with trade size and market conditions.'))+
    poolPanel({chain:'solana',mint,quoteApproved:true}))
}
function equityHint(a){
  const hint=a.source==='fallback'?uiText('未取得近期股價或匯率，暫用代幣均價。'):
    a.source==='stock'?personal()?uiText('使用 Yahoo Finance 最近成交價，行情可能延遲。'):uiText('此頁使用模擬股價。'):
    !a.issuers.length&&!state.equityLive?missingTokenAverage():
    a.source==='average'?uiText('採各發行商可用報價的算術平均。'):uiText('目前沒有可用報價。')
  return (a.warning?`<div class="priceAlert" role="status"><b>!</b><span>${warningText(a)}</span></div>`:'')+note(hint)
}
const pools=poolFeed(async key=>JSON.parse(await call('poolDepth',key)),paintPools)
function poolPanel(a){
  if(a.equity)return ''
  const heading=poolTitle()
  if(!personal())return '<section class="poolDepth">'+title(heading)+poolView({demo:true,rows:example.pools(a)},names)+'</section>'
  let key=poolKey(a,cfg)
  const candidate=!key&&unconfirmedPool(a,cfg)
  if(candidate&&route().confirmedPool===candidate)key=candidate
  const refresh=key&&poolsOn()?ib('refreshPools','refresh',uiText('重新下載')+' · '+heading):''
  const content=!state.online?`<small>${uiText('公開行情已關閉')}</small>`:
    !autoPools()?`<small>${tokenText('已在公開行情設定中關閉自動查詢。','已在公开行情设置中关闭自动查询。','Automatic lookups are off in public price settings.')}</small>`:
    key?`<div data-pool="${esc(key)}"></div>`:
    candidate?btn('confirmPool',icon('shield',17)+tokenText('核對合約並查詢流動池','核对合约并查询流动池','Review contract and check pools'),a.id,'watchAccess'):
    `<small>${tokenText('尚無可核對的代幣合約或交易池。','暂无可核对的代币合约或交易池。','No confirmed contract or pool available.')}</small>`
  return '<section class="poolDepth">'+title(heading,refresh)+poolQuote(a.quoteInfo)+content+'</section>'
}
const activePool=()=>$('#modal [data-pool]')||$('#main [data-pool]')
function paintPools(){
  const node=activePool()
  if(!node)return
  const view=pools.snapshot
  if(view&&node.dataset.pool!==view.key)return
  const quoted=node.parentNode.querySelector('.quotedPool')
  if(quoted)quoted.hidden=!!view?.rows?.length
  node.parentNode.querySelector('[data-action=refreshPools]').disabled=!view||!!view.loading
  node.innerHTML=poolView(view||{offline:true},names)
}
function syncPools(){
  const key=activePool()?.dataset.pool
  if(!state||!poolsOn())return pools.clear()
  const visible=!document.hidden&&navigator.onLine!==false&&!window.Luma?.quoteReturnPending?.()
  pools.watch(visible?key:null)
  if(key)paintPools()
}
window.addEventListener('online',syncPools)
window.addEventListener('offline',syncPools)
document.addEventListener('visibilitychange',syncPools)
function poolSettings(){
  if(!personal()||!state.online)return
  const enabled=autoPools()
  const label=enabled?tokenText('關閉自動查詢','关闭自动查询','Disable automatic lookups'):
    tokenText('開啟自動查詢','开启自动查询','Enable automatic lookups')
  return confirmBox(poolTitle(),poolConsent(),label,async()=>{
    await save({poolDepth:!enabled},false)
    await allowPrices()
    close()
    render()
  })
}
function confirmPool(id){
  const screen=route()
  if(!poolsOn()||screen.page!=='asset'||screen.id!==id)return
  const candidate=unconfirmedPool(asset(id),cfg)
  if(!candidate)return
  const check=note(tokenText('此合約尚未設定分鏈報價。請核對地址，只在本次檢視查詢此合約。','此合约尚未设置分链报价。请核对地址，仅在本次查看时查询此合约。','Check the address. This contract will only be queried for this visit.'))+
    '<div class="tokenMint"><code dir="ltr">'+esc(candidate)+'</code></div>'
  return sheet(poolTitle(),check+note(poolConsent()),tokenText('僅本次查詢','仅本次查询','Check this time'),()=>{
    screen.confirmedPool=candidate
    close()
    render()
  })
}
// Only the active price screen owns the book. Its updates never rebuild
// the chart, affect portfolio valuation or enter the persistent price cache.
const books=bookFeed(async key=>JSON.parse(await call('orderBook',key)),paintBook)
function bookPanel(a){
  if(route().page!=='watch'&&metric!=='price')return ''
  if(!personal())return `<section class="orderBook">${bookView(bookKey(a),{demo:true,book:example.book(a)})}</section>`
  const markets=bookMarkets(a)
  const key=markets.find(k=>k.startsWith(route().bookVenue+':'))||markets[0]||''
  if(!key||!booksOn())return `<section class="orderBook">${bookView(key,{disabled:true})}</section>`
  // Older previews only asked for the USD venues. Require confirmation
  // before sending a request to the new host, even when those books are on.
  const ask=key.startsWith('osmo:')&&state.osmosisBooks!==true
  const target=ask?'':` data-book="${esc(key)}"`
  const intro=ask?bookView(key,{disabled:true},markets.length>1):''
  if(markets.length===1)return `<section class="orderBook"${target}>${intro}</section>`
  const label=bookText().title
  const tabs=markets.map(k=>toggle('bookVenue',k.split(':')[0],k.startsWith('osmo:')?'Osmosis':'Kraken',key===k)).join('')
  return `<section class="orderBook"><div class="heading"><h2>${label}</h2>
    <div class="tabs compact" role="group" aria-label="${label}">${tabs}</div></div>
    <div class="bookMarket"${target}>${intro}</div></section>`
}
function paintBook(){
  const node=$('[data-book]')
  if(node)node.innerHTML=bookView(node.dataset.book,books.snapshot||{offline:true},node.classList.contains('bookMarket'))
}
function syncBook(){
  const key=$('[data-book]')?.dataset.book
  const visible=key&&booksOn()&&!document.hidden&&navigator.onLine!==false&&!window.Luma?.quoteReturnPending?.()
  books.watch(visible?key:null)
  if(key)paintBook()
}
window.addEventListener('online',syncBook)
window.addEventListener('offline',syncBook)
document.addEventListener('visibilitychange',syncBook)
function bookSettings(venue){
  if(!personal())return
  const copy=bookText(),enabled=booksOn()&&(venue!=='osmo'||state.osmosisBooks===true)
  const apply=async()=>{
    const opening=!state.online
    const settings={orderBooks:!enabled,osmosisBooks:!enabled}
    if(opening)settings.online=true
    await save(settings,false)
    if(opening)derive()
    await allowPrices()
    close()
    render()
    if(opening)lazyHistory()
  }
  const notice=copy.consent+' '+uiText('不會傳送錢包地址、持有數量或交易紀錄。')+publicPriceNotice()
  const disable=walletText('關閉委託簿','关闭订单簿','Disable order book')
  return confirmBox(copy.title,notice,enabled?disable:uiText('開啟並更新'),apply)
}
function equityDetail(a){
  const modes=[['price',uiText('價格')],['value',uiText('持倉市值')],['qty',uiText('股數')]]
  return instrumentHeader(a)+priceSwitch()+
    metricSwitch(modes)+graph(a,metric)+equityHint(a)+bookPanel(a)+title(uiText('合併持倉'))+
    `<div class="stats double">${stat(uiText('持倉市值'),money(a.value))}${stat(uiText('等值股數'),amount(a.qty))}${holdingCost(a)}</div>`+
    tradableTokens(a)+issuerPrices(a)+
    title(uiText('代幣明細'))+a.members.map(m=>btn('asset',mark(m)+
      `<div class="stretch"><strong>${esc(m.symbol)}</strong><small>${esc(m.instrument.issuer)} · ${esc(names[m.chain])}</small>
      <small>${uiText('每枚折合')} ${amount(m.instrument.ratio)} ${uiText('股')}</small></div><div class="right"><strong>${privateText(amount(m.qty))} ${uiText('枚')}</strong>
      <small>${money(m.price,true)} / ${uiText('枚')}</small></div>${icon('right',16)}`,m.id,'asset')).join('')+
    note(uiText('等值股數依 YML 設定換算，預設每枚折合一股。所持資產仍是代幣，點選代幣可核對實際數量與交易。'))+
    stockNews(a)
}
function searchField(text){
  return `<div class="search">${icon('search',20)}<input id="search" type="search" value="${esc(query)}" aria-label="${text}" placeholder="${text}" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false">
    <button ${attr('clearQuery')} aria-label="${uiText('清除搜尋')}" ${query?'':'hidden'}>${icon('searchClear',19)}</button></div>`
}
function matches(a,term=query){
  if(!term.trim())return true
  const alias=a.chain==='solana'?stockByMint(a.mint)?.symbol:contractMarket(a.chain,a.mint)?.symbol
  const evm=evmChain(a.chain)
  return [a.symbol,alias,evm?a.mint:'',evm&&a.coingecko?marketName(a):'',company(a),a.instrument?.issuer,a.coingecko,names[a.chain],
    ...(a.members||[]).flatMap(m=>[m.symbol,m.instrument.issuer,names[m.chain]])]
    .join(' ').toLowerCase().includes(term.trim().toLowerCase())
}
function noMatches(label){
  return emptyView(icon('search',23)+uiText('找不到符合的')+label,btn('resetFilter',uiText('清除搜尋與篩選'),'','textbtn'))
}
function holdingLookup(term){
  if(!personal()||!term)return ''
  const stock=stockMatches(term).find(a=>isXStock(a.id)&&(a.symbol.toUpperCase()===term.toUpperCase()||a.id===term))
  if(!stock)return ''
  const found=asset('solana:'+stock.id)
  if(found?.qty>0)return ''
  const label=stock.symbol+' · Solana'
  if(!endpoints(cfg).solana||!cfg.include_spl)return actionRow('edit','wallet',label,
    walletText('設定 Solana 地址並開啟 SPL 查詢','设置 Solana 地址并开启 SPL 查询','Set up Solana and enable SPL queries'),'solana')
  const status=state.splChecked&&found?.qty!==null?
    walletText('上次未查到正餘額','上次未查到正余额','No positive balance found last time'):
    walletText('餘額待核對','余额待核对','Balance unverified')
  return actionRow('repairTrades','refresh',label,status+' · '+repairTradesLabel())
}
function holdingsRows(full){
  const term=full?query.normalize('NFKC').replace(/\p{Cf}/gu,'').trim():''
  const searching=term&&!route().held
  const lookup=searching?holdingLookup(term):''
  const candidates=searching?view().assets.concat(model.journalStocks):view().assets
  const rows=candidates.filter(a=>{
    if(a.qty===0&&!a.hasMovements&&!searching)return false
    if(!full)return true
    if(!matches(a,term))return false
    if(!route().held||a.qty>0)return true
    const pending=evmPending(a)
    return pending?.indexUnits||pending?.batchPositive
  })
  if(full&&sort==='change')rows.sort((a,b)=>(b.change??-Infinity)-(a.change??-Infinity))
  if(full&&sort==='name')rows.sort((a,b)=>a.symbol.localeCompare(b.symbol))
  const items=full?rows:rows.slice(0,5)
  if(!lookup&&!items.length&&term&&personal()){
    // Searching is local. Offer discovery for any missing ERC-20, without
    // selecting one by ticker or sending the search term to the index.
    const nodes=endpoints(cfg)
    const approvals=validApprovals(cfg,state.approvals)
    return noMatches(uiText('持倉'))+Object.keys(indexHosts).filter(k=>nodes[k]).map(k=>
      actionRow('evmFullScan','search',names[k]+' · '+fullScanLabel(),evmSource(approvals[k]),k)).join('')
  }
  return lookup+items.map(a=>full&&a.equity?equityRow(a):row(a,full?'holdings':'home')).join('')||
    (full&&(query||route().held)?noMatches(uiText('持倉')):emptyView(uiText('尚無持倉'),link('wallet',uiText('管理錢包'))))
}
function holdingsTable(){
  const tracking=personal()&&!Object.keys(names).some(k=>state.holdings[k])
  return title(tracking?uiText('追蹤資產'):uiText('持有資產'),link('holdings',uiText('查看全部')))+'<div id="topHoldings">'+holdingsRows(false)+'</div>'
}
function holdings(){
  const label=({value:uiText('市值'),change:uiText('漲跌'),name:uiText('名稱')})[sort]
  return header(uiText('全部持有資產'),true)+viewSwitch()+searchField(uiText('搜尋股票、代幣或發行商'))+
    `<div id="holdingNotices">${viewNotice(view().assets)}</div><div class="listControls">
      ${toggle('held','',`<span class="tick">${route().held?icon('check',13):''}</span>${uiText('只看持有中')}`,!!route().held,uiText('只看持有中'))}
      ${privacyButton()}${btn('sort',label+uiText('排序')+icon('sort',16),'','quiet')}</div>`+
    '<div id="results">'+holdingsRows(true)+'</div>'+note(changeNote())
}
function syncActions(){
  if(!personal()||!Object.keys(endpoints(cfg)).length)return ''
  return '<div class="syncActions">'+
    btn('syncAll',icon('refresh',18)+uiText('同步全部鏈'),'','syncAll')+
    btn('syncOne',icon('layers',17)+uiText('單鏈同步')+icon('down',15),'','syncOne')+'</div>'
}
function home(){
  const groups=view().portfolios
  return header()+launchHint()+graph(view().total,'value',true)+viewNotice(view().assets,true)+syncActions()+
    (groups.length?title(uiText('投資組合'),link('pie',uiText('全部')))+`<div class="rail">${groups.map(groupCard).join('')}</div>`:'')+
    holdingsTable()
}
let feed
async function indexAccess(change=''){
  if(change==='no'||change==='yes')await stopQuotes()
  const allowed=await call('indexAccess',change)==='yes'
  const next=allowed?indexFeed(cache,async url=>JSON.parse(await call('indexPrice',url)),()=>feed===next&&!activeQuotes):null
  feed=next
  if(!feed)stopIndexStream()
}
function indexSettings(){
  if(!feed)return confirmBox(uiText('開啟美股指數？'),uiText('透過 Yahoo Finance 查詢七個固定指數。服務可看到 IP')+'。'+
    uiText('不會傳送錢包地址、持有數量或交易紀錄。')+streamNotice()+' '+uiText('報價可能延遲'),uiText('開啟行情'),async()=>{
    await indexAccess('yes')
    close();render();updateMarkets('indices')
  })
  sheet(uiText('美股指數'),(route().page==='market'?actionRow('refreshIndices','refresh',uiText('更新指數')):'')+
    actionRow('stopIndices','offline',uiText('關閉美股指數'),uiText('停止自動查詢，保留本機快取'))+
    note(uiText('資料來自 Yahoo Finance')+' · '+streamNotice()+' '+uiText('報價可能延遲')))
}
function matchingIndices(){
  const term=query.trim().toLowerCase().replace(/^\^/,'')
  return benchmarks.filter(b=>[b.id,b.title,b.name,b.alias].join(' ').toLowerCase().includes(term))
}
function indexPanel(){
  const list=matchingIndices()
  if(!list.length)return ''
  if(!feed)return btn('indexSettings',
    '<span class="between"><strong>'+icon('trend',18)+uiText('美股指數')+'</strong><span>'+uiText('開啟行情')+icon('right',16)+'</span></span>'+
    '<small>'+list.map(b=>'<span>'+esc(b.name)+'</span>').join(' · ')+'</small>','','indexIntro')
  const grid=route().expanded||query
  const cards=list.map(({name,id})=>{
    const q=feed.quote(id)
    const bars=q.series.filter(p=>p[0]>=q.time-day)
    return btn('index',`<span>${name}</span><strong>${fmt(q.price)}</strong>
      <span>${pct(q.change)}${spark(bars,q.change)}</span>
      <small>${q.status}${q.time?' · '+dt(q.time):''}</small>`,id,'indexCard')
  }).join('')
  return title(uiText('美股指數')+ib('indexSettings','sliders',uiText('指數行情設定')),
    query?'':btn('toggleIndices',grid?uiText('收合'):uiText('查看全部'), '', 'textbtn'))+
    (indexSocket?.status?`<div class="indexStream">Yahoo Finance · ${esc(streamLabel(indexSocket))}</div>`:'')+
    `<div class="${grid?'indexGrid':'rail'}">${cards}</div>`+
    (feed.blocked()?note(uiText('來源暫時限制查詢，將於 ')+dt(cache.indexRetry)+uiText(' 後再試。')):'')
}
let touchingBoard=false
document.addEventListener('touchstart',e=>{touchingBoard=route().page==='market'&&!!e.target.closest('#main')},{passive:true})
function finishBoard(){
  if(!touchingBoard)return
  touchingBoard=false
  if(route().repaint){
    const screen=route()
    delete screen.repaint
    setTimeout(()=>{if(route()===screen)renderMarket()},100)
  }
}
document.addEventListener('touchend',finishBoard,{passive:true})
document.addEventListener('touchcancel',finishBoard,{passive:true})
function paintIndices(){
  const panel=$('#indices')
  if(!panel)return
  if(touchingBoard){route().repaint=true;return}
  const left=panel.querySelector('.rail')?.scrollLeft||0
  panel.innerHTML=indexPanel()
  if(left&&panel.querySelector('.rail'))panel.querySelector('.rail').scrollLeft=left
}
function indexDetail(id){
  const item=benchmarks.find(b=>b.id===id)
  const q=feed.quote(id)
  return header(item.title,true,ib('refreshIndices','refresh',uiText('更新指數')))+
    graph(q,'index')+
    `<div class="indexMeta"><span>${uiText('前收')} <b>${fmt(q.previous)}</b></span><span>${q.status} · ^${id}</span></div>`+
    note('Yahoo Finance · '+(q.time?uiText('報價時間 ')+stampFull(q.time)+'。':'')+[streamLabel(indexSocket),uiText('報價可能延遲')].filter(Boolean).join(' · '))
}
async function refreshIndices(force=false,history=false){
  const current=feed, target=route(), single=target.page==='index'
  const visible=()=>feed===current&&route()===target&&!document.hidden&&!activeQuotes
  if(!current||!visible()||(!single&&target.page!=='market'))return
  const ids=single?[target.id]:benchmarks.map(b=>b.id)
  const days=single&&history?requestedDays():0
  try{
    const task=updateIndices(indexSocket,ids,cache,current,days,force,visible,single?undefined:paintIndices)
    const pending=current.loading(single?target.id:undefined)
    if(single&&pending)renderMarket()
    const changed=await task
    if(feed!==current||activeQuotes)return
    if(visible()&&(pending||changed||force))single?renderMarket():paintIndices()
    if(changed||current.blocked())await call('prices',JSON.stringify(cache))
  }catch(e){fail(e)}
}
function pollBulletins(){
  if($('#modal').hidden&&!document.hidden&&currentBulletin())refreshBulletins()
}
setInterval(pollBulletins,30000)
document.addEventListener('visibilitychange',pollBulletins)

const watchItems=()=>watch.current?.[watch.mode].map(id=>watch.catalog[watch.mode].get(id))||[]
// Rebuild unsaved directory hits on demand, including after a price refresh.
function watchEntry(id){
  const known=watch.catalog.stock.get(id)||watch.catalog.token.get(id)
  if(known)return known
  if(id.startsWith('stock:'))return customQuote('stock',id.slice(6))
  if(id.startsWith('coin:'))return customQuote('token',id.slice(5))
  return mintQuote(id)
}
const watchItem=id=>watchQuote(watchEntry(id),cur,cache,personal()?null:example,personal()?liveStocks():state.equityLive,state.online?chainMode():'offline')
function watchDescription(a){
  if(a.equity)return company(a)||marketName(a)||uiText('股票')
  if(a.publicQuote&&a.mint)return a.name+' · '+a.issuer+' · Solana'
  if(a.publicQuote&&a.instrument)return [company(a),a.instrument.issuer].filter(Boolean).join(' · ')
  if(a.publicQuote)return marketName(a)||(a.coingecko===a.symbol?'CoinGecko':a.coingecko)
  return [a.instrument?.issuer||company(a),names[a.chain]].filter((s,i,all)=>s&&all.indexOf(s)===i).join(' · ')
}
function watchIdentity(a,{manual=false,download=false}={}){
  const detail=manual?uiText('手動')+' · '+(a.equity?'Yahoo Finance':'CoinGecko ID'):
    watchDescription(a)+(a.publicQuote&&!a.equity?' · '+(a.mint?short(a.mint):a.coingecko):'')
  return mark(a,download)+`<span class="stretch"><strong dir="auto">${listSymbol(a)}</strong><small dir="auto">${esc(detail)}</small></span>`
}
const watchLabel=mode=>mode==='stock'?uiText('股票'):uiText('代幣')
const editWatchLabel=mode=>uiText('編輯')+(locale.startsWith('zh')?'':' ')+watchLabel(mode)
const watchGlyph=saved=>icon(saved?'check':'plus',20)
function watchButton(a,copy=watchText(),target){
  // Portfolio equities share the public ticker. Tokens keep their chain or CoinGecko ID.
  const id=a.equity?'stock:'+a.symbol:a.id
  const saved=(target?.members||watch.savedIds).has(id)
  const label=target?(saved?copy.remove:copy.add)+' · '+target.name:copy.title
  const behavior=target?'':'aria-haspopup="dialog"'
  return `<button type="button" class="pickAction" ${attr('watchChoose',id)} ${behavior}
    aria-pressed="${saved}" aria-label="${esc(label+' · '+a.symbol)}">${watchGlyph(saved)}</button>`
}
function marketResult(a,copy,{quoted=false,manual=false,download=false,target}={}){
  const detail=quoted?row(a,'market'):btn(a.publicQuote?'watch':'asset',watchIdentity(a,{manual,download}),a.id,'watchChoice')
  const batch=route().batch,checked=batch?.get(a.id)??target?.members.has(a.id)??false
  const pick=batch?`<button type="button" class="batchPick" ${attr('watchPick',a.id)} aria-pressed="${checked}"
    aria-label="${esc(copy.multi+' · '+a.symbol)}">${icon('check',16)}</button>`:''
  return `<div class="marketResult">${pick}${detail}${batch&&target?'':watchButton(a,copy,target)}</div>`
}
function marketSearch(copy){
  const groups=[watch.mode,watchStock()?'token':'stock'].map(mode=>{
    const saved=new Set(watch.current?.[mode])
    const hits=searchWatch(watch.catalog[mode],mode,query,{saved,hideSaved:mode===watch.mode,limit:4,extra:matches})
    return {...hits,mode}
  })
  const selected=groups[0].matches
  const fallback=!selected.size&&!matchingIndices().length&&!groups.some(g=>g.items.length)
  const limit=groups.every(g=>g.items.length)?2:4
  const html=groups.sort((a,b)=>a.rank-b.rank).map(({items,more,mode,manual})=>{
    const choices=fallback&&manual?[manual]:items.slice(0,limit)
    if(!choices.length)return ''
    const expand=more||items.length>limit?btn('watchAdd',uiText('顯示更多')+icon('right',16),
      mode,'textbtn',uiText('顯示更多')+' · '+watchLabel(mode)):''
    return `<section class="marketChoices">${title(watchLabel(mode),expand)}`+choices.map(a=>
      marketResult(a,copy,{manual:a===manual})).join('')+'</section>'
  }).join('')
  return {selected,html}
}
const browseList=()=>route().direct&&watch.lists.find(l=>l.id===route().direct.listId)
function browseRows(){
  const {id:mode,limit=40,batch,direct}=route(),copy=watchText()
  const list=browseList(),saved=list?new Set(list[mode]):watch.savedIds
  const target=list&&{name:listName(list),members:saved}
  // Membership can also change from a detail page during selection.
  const count=batch&&target?[...batch].filter(([id,checked])=>saved.has(id)!==checked).length:batch?.size
  // Only the controls use live membership. Keep directory hits on their original
  // page and removed items in place until the user opens the editor again.
  const catalog=direct?.catalog??watch.catalog[mode]
  const {items,manual,more}=searchWatch(catalog,mode,query,{saved:direct?.pinned??saved,limit,extra:matches})
  if(manual)items.push(manual)
  const actions=`<div class="between browseActions">
    ${btn('watchBatch',batch?icon('close',17)+uiText('關閉'):copy.multi,'','textbtn')}
    ${batch?`<button type="button" ${attr('watchBatchAdd')} class="pill" ${count?'':'disabled'}>${target?uiText('完成'):uiText('編輯')} (${count})</button>`:''}</div>`
  const choices=items.map(a=>marketResult(a,copy,{target,manual:a===manual,
    download:!query.trim()&&catalog.has(a.id)})).join('')
  return actions+(choices||noMatches(uiText('標的')))+(more?btn('watchMore',uiText('顯示更多'),'','soft'):'')
}
function browse(){
  const mode=route().id,list=browseList()
  const placeholder=mode==='stock'?watchText().ticker:uiText('名稱')+' / '+uiText('代號')+' / CoinGecko ID'
  const name=list?`<span class="instrumentName">${editWatchLabel(mode)}<small dir="auto">${esc(listName(list))}</small></span>`:watchLabel(mode)
  return header(name,true)+searchField(placeholder)+`<div id="results">${browseRows()}</div>`
}
function watchAccess(items){
  if(!personal())return ''
  if(!chainMode()&&items.length&&items.every(mintPriced)){
    return btn('routePrices',icon('layers',17)+marketCopy().routed,'','watchAccess')
  }
  if(!state.equityLive&&items.some(a=>a.equity&&!a.members.length)){
    return btn('priceSource',icon('trend',17)+uiText('開啟股票報價'),'stock','watchAccess')
  }
  if(state.online||!items.some(a=>!a.equity||a.members.length))return ''
  return btn('prices',icon('trend',17)+uiText('開啟公開行情'),'','watchAccess')
}
function marketRows(){
  const copy=watchText(),stock=watchStock(),items=watchItems()
  const search=query.trim()?marketSearch(copy):null
  if(!watch.current&&!search)return emptyView(icon('list',24)+copy.empty,btn('watchNew',icon('plus',17)+copy.create,'','soft'))
  const results=items.filter(a=>!search||search.selected.has(a.id)).map(a=>watchItem(a.id))
  if(!results.length){
    if(search)return search.html||(matchingIndices().length?'':noMatches(uiText('標的')))
    return emptyView(icon('list',24)+copy.empty,btn('watchAdd',icon('pen',17)+editWatchLabel(watch.mode),'','soft'))
  }
  const quote=stock&&state.equityLive
  const change=quote?copy.close:'24h '+uiText('漲跌')
  const hint=!stock?uiText('點選標的查看歷史價格，下拉更新行情。'):quote?
    'Yahoo Finance · '+uiText('報價可能延遲'):uiText('每家發行商各計一份報價，取算術平均')
  const columns=watchAccess(results)+
    `<div class="between dim watchColumns"><span>${uiText('標的')}</span><span>${uiText('價格')} (${cur}) · ${change}</span></div>`
  if(search)return columns+results.map(a=>marketResult(a,copy,{quoted:true})).join('')+search.html
  const rows=results.map(a=>`<div class="watchRow">
    ${ib('watchRemove','delete',copy.remove+' · '+a.symbol,a.id)}
    ${row(a,'market')}
    ${ib('watchDrag','grip',uiText('排序')+' · '+a.symbol,a.id)}</div>`).join('')
  return columns+`<div class="watchRows">${rows}</div><div class="empty watchEmpty">${copy.empty}</div>`+
    `<div class="editBar">${ib('watchCancel','close',uiText('關閉'))}<strong class="stretch" dir="auto">${esc(listName(watch.current))}</strong>
      ${btn('watchDone',icon('check',17)+uiText('完成'),'','pill')}</div>`+
    note(copy.hold+' '+(personal()?hint:uiText('示範帳戶使用模擬行情')))
}
const listName=list=>list.name||watchText().title
const listCounts=list=>uiText('代幣')+' '+list.token.length+' · '+uiText('股票')+' '+list.stock.length
function watchHeader(copy){
  const tabs=watch.lists.map(list=>{
    const selected=list===watch.current,name=esc(listName(list))
    return `<button type="button" role="tab" ${attr('watchTab',list.id)} id="watchTab-${esc(list.id)}"
      aria-controls="results" aria-selected="${selected}" tabindex="${selected?0:-1}" title="${name}">
      <b dir="auto">${name}</b><span aria-hidden="true">${list[watch.mode].length}</span></button>`
  }).join('')
  return `<div class="watchHead">
    <div class="watchBar">
      <div class="watchTabs" role="tablist" aria-label="${esc(copy.title)}">${tabs}</div>
      ${ib('watchNewTab','plus',copy.create)}
    </div>
    <div class="watchTools">
      <button type="button" ${attr('watchLists')} aria-haspopup="dialog" class="quiet">${icon('list',18)}${copy.manage}</button>
      ${btn('watchAdd',icon('pen',17)+uiText('編輯'),'','pill')}
    </div>
  </div>`
}
function market(){
  const copy=watchText(),current=watch.current
  const panel=current?`role="tabpanel" aria-labelledby="watchTab-${esc(current.id)}"`:''
  return '<div class="marketHead">'+header(uiText('行情'),false,btn('chains',icon('layers',17)+uiText('區塊鏈'),'','pill')+refreshButton())+
    searchField(uiText('搜尋股票、代幣或發行商'))+
    `<section id="indices">${indexPanel()}</section>`+viewSwitch()+
    (current?watchHeader(copy):'')+`</div><div id="results" ${panel}>${marketRows()}</div>`
}
function watchDetail(a){
  return instrumentHeader(a)+(a.equity?priceSwitch():'')+watchAccess([a])+graph(a,'price')+
    (a.equity?equityHint(a):a.mint?note('Solana Mint · <bdi>'+esc(a.mint)+'</bdi>')+tokenSource(a):
      note(personal()?'CoinGecko · '+esc(a.coingecko):uiText('示範帳戶使用模擬行情')))+
    poolPanel(a)+bookPanel(a)+(a.equity?tradableTokens(a)+issuerPrices(a):'')+
    (a.members?.length?title(tokenText('估值用代幣','估值用代币','Tokens used for valuation'))+a.members.map(m=>row(m,'market')).join(''):'')+
    stockNews(a)
}
async function saveWatch(patch,{keepView=false,clearBatch=false}={}){
  const next=watchSettings(watch,patch)
  const mints=watchMints()
  const switched=watch.mode!==next.mode
  const changed=switched||next.active!==watch.current?.id||
    next.lists.find(l=>l.id===next.active)?.[next.mode]!==watch.current?.[next.mode]
  await save({watchlist:next},false)
  watch=watchlist(model.assets,next,!personal())
  // Update just the detail button, preserving focus, chart and live subscription.
  const button=$('header [data-action=watchChoose]')
  if(button){
    const saved=watch.savedIds.has(button.dataset.id)
    button.setAttribute('aria-pressed',saved)
    button.innerHTML=watchGlyph(saved)
    return
  }
  if(keepView&&!['market','browse'].includes(route().page))return
  if(clearBatch)delete route().batch
  if(watchRows.editing)watchRows.reset()
  if(changed){
    // A ticker may have been removed while the first stream frame was pending.
    ++refreshEpoch
    stopStockStream()
    if(!keepView)query=''
  }
  if((switched&&stockAccess()&&state.equityLive&&!state.stockView)||
     (changed&&(mints.length||watchMints().length)))await allowPrices()
  if(!keepView)close()
  render()
  if(changed&&route().page==='market'){
    routeSync.resume()
    refreshStockTokens()
    lazyHistory()
  }
}
function watchLists(){
  const copy=watchText()
  const actions=btn('watchNew',icon('plus',18)+copy.create,'','textbtn')+
    (watch.lists.length>1?btn('watchOrder',icon('sort',17)+uiText('排序'),'','quiet'):'')
  sheet(copy.manage,`<div class="between listActions">${actions}</div>`+
    watch.lists.map(l=>`<div class="listOption">
      <button ${attr('watchSelect',l.id)} aria-pressed="${l===watch.current}">
        <span class="tile">${icon(l===watch.current?'check':'list',20)}</span>
        <span class="stretch"><strong>${esc(listName(l))}</strong><small>${listCounts(l)}</small></span>
      </button>${ib('watchRename','pen',copy.rename+' · '+listName(l),l.id)}
      ${ib('watchDelete','delete',copy.deleteList+' · '+listName(l),l.id)}</div>`).join(''))
}
function moveWatchTab(from,to){
  if(busy)return
  const lists=[...watch.lists]
  lists.splice(to,0,...lists.splice(from,1))
  return runAction(()=>saveWatch({lists}))
}
function nameList(id){
  const copy=watchText(),current=watch.lists.find(l=>l.id===id)
  const value=current?listName(current):''
  sheet(current?copy.rename:copy.create,
    `<label>${uiText('名稱')}<input id="listName" value="${esc(value)}" maxlength="48" autocomplete="off" enterkeyhint="done"></label>`,
    uiText('儲存'),async()=>{
      const name=input.value.trim()
      if(!name)return
      if(watch.lists.some(l=>l.id!==id&&listName(l).toLowerCase()===name.toLowerCase()))throw Error(copy.duplicate)
      if(current)return saveWatch({lists:watch.lists.map(l=>l.id===id?{...l,name}:l)})
      const list=newList(watch.lists,name)
      return saveWatch({active:list.id,lists:[...watch.lists,list]})
    })
  const input=$('#listName'),ok=$('#modal [data-action=ok]')
  input.oninput=()=>{
    ok.disabled=!input.value.trim()||input.value.trim()===value
    $('#error').hidden=true
  }
  input.oninput()
  input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)ok.click()}
  input.focus()
  input.select()
}
function deleteList(id){
  const copy=watchText(),list=watch.lists.find(l=>l.id===id)
  confirmBox(copy.deleteList,`<b>${esc(listName(list))}</b><br>${listCounts(list)}<br>${copy.hint}`,copy.deleteList,
    ()=>saveWatch({lists:watch.lists.filter(l=>l.id!==id)}),'danger')
}
function orderLists(){
  const copy=watchText(),draft=[...watch.lists]
  sheet(copy.manage+' · '+uiText('排序'),'<div id="listOrder"></div>',uiText('儲存'),()=>saveWatch({lists:draft}))
  const options=$('#listOrder')
  function update(){
    options.innerHTML=draft.map((l,i)=>`<div class="watchChoice">
      <strong class="stretch">${esc(listName(l))}</strong>
      ${moveButtons(i,draft.length,listName(l),copy)}</div>`).join('')
    $('#modal [data-action=ok]').disabled=draft.every((l,i)=>l.id===watch.lists[i].id)
  }
  options.onclick=e=>{
    const button=e.target.closest('button')
    if(!button||button.disabled)return
    e.stopPropagation()
    moveItem(draft,button.dataset)
    update()
  }
  update()
}
function moveButtons(i,length,name,copy){
  return ['watchUp','watchDown'].map((key,n)=>
    `<button type="button" ${attr(key,i)} class="iconbtn" aria-label="${esc((n?copy.down:copy.up)+' '+name)}"
      ${i===(n?length-1:0)?'disabled':''}>${icon(n?'down':'chevronUp',18)}</button>`).join('')
}
function moveItem(draft,{id,action}){
  const i=Number(id),[item]=draft.splice(i,1)
  draft.splice(action==='watchUp'?i-1:i+1,0,item)
}
function chooseWatchLists(ids,clearBatch=false){
  const apply=lists=>saveWatch({lists},{keepView:true,clearBatch})
  const list=browseList()
  if(list){
    const {id:mode,batch}=route()
    const edits=clearBatch?batch:[[ids[0],!list[mode].includes(ids[0])]]
    return apply(watch.lists.map(l=>l===list?editListMembers(list,mode,edits):l))
  }
  const copy=watchText(),items=ids.map(watchEntry),mode=items[0].equity?'stock':'token'
  const subject=items.length===1?watchIdentity(items[0]):`<span class="stretch">${items.map(listSymbol).join(' · ')}</span>`
  sheet(copy.title,`<div class="watchChoice subject">${subject}</div>
    <div id="destinations"></div>
    <button type="button" class="textbtn" id="createDestination">${icon('plus',18)}${copy.create}</button>
    <form hidden>
      <label>${uiText('名稱')}<input id="destinationName" maxlength="48" autocomplete="off" enterkeyhint="done"></label>
      <button type="submit" class="primary" disabled>${copy.create}</button>
    </form>`,'',null,'destinations')
  const options=$('#destinations'),create=$('#createDestination'),input=$('#destinationName')
  const form=input.form,submit=form.querySelector('button'),error=$('#error')
  // Build each edit from the last successful write, even after a quick tap or dismissal.
  let pending=Promise.resolve()
  function enqueue(edit){
    error.hidden=true
    pending=pending.then(()=>runAction(edit))
  }
  function addOption(list){
    const label=document.createElement('label')
    label.className='destination'
    label.innerHTML=`<span class="tile">${icon('list',20)}</span>
      <span class="stretch"><strong dir="auto">${esc(listName(list))}</strong><small></small></span>
      <input type="checkbox" value="${esc(list.id)}">`
    const box=label.querySelector('input'),status=label.querySelector('small')
    function showMembership(current){
      const members=new Set(current[mode]),count=ids.filter(id=>members.has(id)).length
      box.checked=count===ids.length
      box.indeterminate=count>0&&!box.checked
      status.textContent=box.checked?copy.added:count?copy.added+' '+count+' / '+ids.length:listCounts(current)
    }
    let queued=0
    box.onchange=()=>{
      const checked=box.checked
      queued++
      label.setAttribute('aria-busy','true')
      enqueue(async()=>{
        try{
          await apply(updateMemberships(watch.lists,mode,ids,new Map([[list.id,checked]])))
        }finally{
          // Roll back a failed write without overriding a newer tap on this row.
          queued--
          if(!queued){
            showMembership(watch.lists.find(l=>l.id===list.id))
            label.removeAttribute('aria-busy')
          }
        }
      })
    }
    showMembership(list)
    options.append(label)
  }
  watch.lists.forEach(addOption)
  create.hidden=!watch.lists.length
  form.hidden=!create.hidden
  create.onclick=()=>{
    create.hidden=true
    form.hidden=false
    input.focus()
  }
  input.oninput=()=>{
    error.hidden=true
    submit.disabled=!input.value.trim()
  }
  form.onsubmit=e=>{
    e.preventDefault()
    const name=input.value.trim()
    if(!name||submit.disabled)return
    input.readOnly=true
    submit.disabled=true
    enqueue(async()=>{
      try{
        if(watch.lists.some(l=>listName(l).toLowerCase()===name.toLowerCase()))throw Error(copy.duplicate)
        const list={...newList(watch.lists,name),[mode]:ids}
        await apply([...watch.lists,list])
        addOption(list)
        input.value=''
        form.hidden=true
        create.hidden=false
        create.focus()
      }finally{
        input.readOnly=false
        submit.disabled=!input.value.trim()
      }
    })
  }
}
function cancelWatchEdit(){
  watchRows.reset()
  render()
}
function saveWatchOrder(){
  const {current,lists,mode}=watch,ids=watchRows.ids
  if(ids.length===current[mode].length&&ids.every((id,i)=>id===current[mode][i]))return cancelWatchEdit()
  return saveWatch({lists:lists.map(list=>list===current?{...list,[mode]:ids}:list)})
}

function slicesOf(g){
  return g.positions.filter(a=>a.value>0&&!a.excluded)
}
function allocation(g){
  const slices=slicesOf(g)
  if(!slices.length)return emptyView(uiText('尚無可估值持倉'),personal()&&!state.online?link('prices',uiText('開啟公開行情')):'')
  const legend=slices.slice(0,4).map((a,i)=>btn('openSlice',
    `<i style="background:${colors[i]}"></i><span class="stretch">${listSymbol(a)}</span><b>${privateText(pc(a.actual_pct,false))}</b>`,a.id,'legend'))
  if(slices.length>4){
    const rest=slices.slice(4).reduce((sum,a)=>known(sum)&&known(a.actual_pct)?sum+a.actual_pct:null,0)
    legend.push(btn('allocation',`<i></i><span class="stretch">${uiText('其他')} ${slices.length-4} ${uiText('項')}</span><b>${privateText(pc(rest,false))}</b>`,'','legend'))
  }
  return `<div class="distribution">
    <div class="allocationRing">${ring({assets:slices},132)}<div><b>${slices.length}</b><small>${uiText('項資產')}</small></div></div>
    <div class="stretch">${legend.join('')}</div></div>`
}
function issuerHoldings(a,showChange=false){
  return a.issuerAssets.map(token=>btn('asset',`${mark(token)}<div class="stretch"><strong>${esc(token.symbol)}</strong>
    <small>${esc(token.instrument.issuer)} · ${privateText(amount(token.qty))}</small></div>
    <div class="right"><b>${privateText(money(token.value))}</b>${showChange?`<small>${pct(token.change)}</small>`:''}</div>${icon('right',16)}`,token.id,'asset issuerHolding')).join('')
}
function showAllocation(id){
  const current=route().page==='group'?group(route().id):view().total
  if(id){
    const position=current.positions.find(a=>a.id===id)
    if(position?.issuerAssets)sheet(position.symbol,issuerHoldings(position))
    return
  }
  sheet(uiText('資產分布'),slicesOf(current).map(a=>btn(a.issuerAssets?'openSlice':a.equity?'equity':'asset',
    `${positionMark(a)}<div class="stretch"><strong>${listSymbol(a)}</strong><small>${positionValue(a)}</small></div><b>${privateText(pc(a.actual_pct,false))}</b>${icon('right',16)}`,a.id,'asset')).join(''))
}
function changeNote(){
  return (wantsStocks()?uiText('股票漲跌依前收盤價，代幣依 24 小時變化。'):uiText('右側百分比為 24 小時價格變化。'))+uiText('市值變化包含資金進出。')
}
function portfolioChange(g){
  if(known(g.change))return pct(g.change)
  const estimate=unheldChange(g)
  return known(estimate)?'≈ '+pct(estimate):pct(null)
}
function pies(){
  const g=view().total
  return header(uiText('投資組合'))+viewSwitch()+viewNotice(view().assets)+
    `<section class="composition"><div class="between"><h2>${uiText('資產分布')}</h2>${privacyButton()}</div>
      <strong class="allocationTotal">${privateText(money(g.value))}</strong>${g.partial?uiText('<small>僅計入已報價部位</small>'):''}${allocation(g)}</section>`+
    title(uiText('我的組合'),personal()?btn('basket',icon('plus',17)+uiText('新增'),'','textbtn'):'')+
    (view().portfolios.map(g=>btn('group',`${ring({assets:g.positions},48)}<div class="stretch"><strong>${esc(g.name)}</strong><small>${g.positions.length} ${uiText('項資產')}${known(g.score)?uiText(' · 平衡 ')+fmt(g.score,1)+'/10':''}</small></div><div class="right"><b>${privateText(money(g.value))}</b><small>${privateText(portfolioChange(g))}</small></div>${icon('right',16)}`,g.id,'asset portfolioRow')).join('')||emptyView(uiText('建立組合，追蹤多項股票與代幣。'),link('basket',uiText('新增投資組合'))))+
    note(uiText('跨組合的相同代幣只計入總資產一次。')+changeNote())
}
function weightBar(a){
  if(concealed||a.excluded||!known(a.actual_pct))return ''
  const target=known(a.target_pct)&&a.target_pct>=0&&a.target_pct<=100?`<i style="left:${a.target_pct}%"></i>`:''
  return `<span class="weightBar" aria-hidden="true"><span style="width:${Math.min(100,a.actual_pct)}%"></span>${target}</span>`
}
const targetConflict=()=>walletText('同一檔股票的目標比重不同，請在編輯組合時重新設定共用比重。','同一只股票的目标比重不同，请在编辑组合时重新设置共用比重。','Conflicting targets for one stock. Edit the portfolio to set a shared target.')
const positionMark=a=>mark(a.issuerAssets?{symbol:a.symbol,equity:true}:a)
const positionValue=a=>privateText(money(a.value))+(a.partial&&known(a.value)?uiText('（部分）'):'')
function positionRow(a,showChange){
  if(a.equity)return equityRow(a,true,showChange)
  const amountText=a.issuerAssets?'':privateText(amount(a.qty))+' '+uiText('單位')+' · '
  const weight=a.excluded?uiText('未計入'):privateText(pc(a.actual_pct,false)+' / '+pc(a.target_pct,false))
  const body=`${positionMark(a)}<span class="stretch"><strong>${esc(a.symbol)}</strong><small>${amountText}${positionValue(a)}${showChange&&!a.issuerAssets?' · '+pct(a.change):''}</small></span><b>${weight}</b>${weightBar(a)}`
  return a.issuerAssets?`<div class="asset weightRow">${body}</div><div class="issuerHoldings">${issuerHoldings(a,showChange)}</div>`:btn('asset',body,a.id,'asset weightRow')
}
function overview(g){
  const missing=g.assets.filter(a=>!a.excluded&&incompleteCost(a))
  const showChange=!concealed&&g.assets.every(a=>a.excluded||a.qty===0)
  const rows=g.positions.map(a=>positionRow(a,showChange)).join('')
  return header(esc(g.name),true)+graph(g)+viewNotice(g.assets)+
    title(uiText('組合概況'),btn('scoreInfo',icon('info',18),'','quiet',uiText('了解平衡分數')))+
    `<div class="stats">${stat(uiText('總成本')+(g.costPartial?uiText('（部分）'):''),money(g.cost))}${stat(uiText('未實現損益')+(g.pnlPartial?uiText('（部分）'):''),`<span class="${dir(g.pnl)}">${money(g.pnl)}</span>`)}${stat(uiText('平衡分數'),known(g.score)?fmt(g.score,1)+'/10':'—')}</div>`+
    (missing.length?`<div class="priceAlert costSummary" role="status"><b aria-hidden="true">!</b><span>${costWarning()} · ${missing.map(a=>esc(a.symbol)).join(' / ')}</span></div>`:'')+
    (personal()?btn('tradeGroup',icon('pie',18)+walletText('整個組合交易','整个组合交易','Trade portfolio'),g.id,'soft'):'')+
    title(uiText('持倉配置'),personal()?link('basket',uiText('編輯組合'),g.id):'')+allocation(g)+
    (g.targetConflict?note(g.positions.filter(a=>a.targetConflict).map(a=>esc(a.symbol)).join(' / ')+' · '+targetConflict()):'')+
    `<div class="between dim"><span>${uiText('資產')}</span><span>${uiText('實際比重')} / ${uiText('目標')}</span></div>`+rows+
    note(uiText('市值變化包含資金進出。藍條顯示目前比重，標記為目標比重。'))
}
function stockStatus(a,hasHistory){
  if(!personal()||a.chain!=='solana'||a.mint==='@native')return ''
  const enabled=cfg.include_spl&&endpoints(cfg).solana
  const label=!enabled?uiText('設定查詢'):activeSync?uiText('查看進度'):uiText('核對持倉')
  const checkBtn=enabled?btn('recheck',label,'','textbtn'):link('edit',label,'solana')
  const stamp=state.splChecked?uiText('鏈上核對 ')+dt(state.splChecked):uiText('尚未核對鏈上數量')
  let reason=''
  if(!enabled)reason=uiText('請確認地址並開啟 SPL 查詢。目前只顯示本機資料。')
  else if(a.qty==null)reason=uiText('尚未取得可靠的代幣餘額。')
  else if(!a.qty&&hasHistory)reason=state.splChecked?
    uiText('最近查詢未找到正餘額。請核對錢包地址與代幣 mint。'):uiText('有交易紀錄，建議重新核對持倉。')
  else if(a.qty>0&&a.value==null)reason=uiText('尚無報價，已顯示持有數量。')
  return `<div class="positionStatus"><span class="stretch"><small>${esc(stamp)} · ${esc(short(a.mint))}</small>${esc(reason)}</span>${checkBtn}</div>`
}
function deltaLabel(n){
  return privateText((n>0?'+':'')+amount(n))
}
function tradeRow(t,mint){
  const badge=excludedReceipts.get(mint)?.has(t.signature)?
    `<small class="excludedReceipt">${receiptText().excluded}</small>`:''
  const label=t.delta===0?uiText('地址間增減 · 淨額為零'):t.delta>0?uiText('數量增加'):uiText('數量減少')
  return btn('movement',`<span class="tradeMark ${dir(t.delta)}">${icon(t.delta===0?'layers':t.delta>0?'up':'fall',17)}</span><div class="stretch">${label}<small>${dt(t.time)} · ${t.legs.size} ${uiText('個地址')}</small>${badge}</div>
    <b class="${dir(t.delta)}">${deltaLabel(t.delta)}</b>${icon('right',16)}`,t.signature,'trade')
}
function canExclude(a,t,payment){
  return personal()&&a?.stock&&!a.hideCost&&!a.costInfo?.manual&&t?.delta>0&&payment.reason==='payment'
}
function confirmReceipt(id,restore){
  const [mint,signature]=JSON.parse(id)
  const item=asset('solana:'+mint)
  const t=tokenMovements(state.rows,mint).find(r=>r.signature===signature)
  if(!item||!t)return notify(uiText('找不到這筆交易'))
  const copy=receiptText()
  const label=restore?copy.restore:copy.exclude
  sheet(label,note(esc(item.symbol)+' · '+stampFull(t.time)+' · '+esc(short(signature)))+
    `<div class="observation"><span>${uiText('數量增加')}</span><b>${deltaLabel(t.delta)}</b></div>`+
    note(copy.explanation),uiText('確認更新'),async()=>{
      // A foreground sync may have found a payment since the sheet opened.
      const latest=tokenMovements(state.rows,mint).find(r=>r.signature===signature)
      if(!latest||latest.delta!==t.delta||!!excludedReceipts.get(mint)?.has(signature)!==restore||
        !restore&&!canExclude(asset('solana:'+mint),latest,transactionPayment(state.rows,signature)))
        throw Error(uiText('付款紀錄已變更，請重新核對'))
      const old=state.costExclusions||[]
      const costExclusions=restore?old.filter(([m,s])=>m!==mint||s!==signature):[...old,[mint,signature]]
      await save({costExclusions})
      close()
      notify(uiText('已儲存變更'))
    })
}
function tradeSheet(mint,signature){
  const t=tokenMovements(personal()?state.rows:example.rows,mint).find(r=>r.signature===signature)
  if(!t)return notify(uiText('找不到這筆交易'))
  const review=state.review?.signature===signature&&state.review.mint===mint?state.review:null
  const name=asset('solana:'+mint)?.symbol||short(mint)
  const lines=pairs=>pairs.map(([owner,delta])=>
    `<div class="observation"><span>${esc(short(owner)||uiText('本機匯入'))}</span><b class="${dir(delta)}">${deltaLabel(delta)}</b></div>`).join('')
  const canVerify=personal()&&cfg.include_spl&&endpoints(cfg).solana&&
    solSignature(signature)&&solKey(mint)
  const query=canVerify?btn('verifyTrade',icon('refresh',17)+uiText('核對這筆交易'),signature,'soft'):''
  const payment=transactionPayment(personal()?state.rows:example.rows,signature)
  const cashLines=({usdc,usdt})=>[['USDC',usdc],['USDT',usdt]].filter(([,n])=>n)
    .map(([unit,n])=>`<div class="observation"><span>${unit} ${n>0?uiText('淨支出'):uiText('淨收入')}</span><b>${privateText(amount(Math.abs(n)))}</b></div>`).join('')
  const item=asset('solana:'+mint)
  const showCash=t.delta>0&&item?.stock&&!item.hideCost
  const marked=excludedReceipts.get(mint)?.has(signature)
  const copy=receiptText()
  const decision=marked||canExclude(item,t,payment)?
    btn(marked?'restoreReceipt':'excludeReceipt',marked?copy.restore:copy.exclude,JSON.stringify([mint,signature]),'soft'):''
  const comparison=review?title(uiText('鏈上核對 · ')+dt(review.at))+
    (lines(review.legs.map(r=>[r.owner,r.delta]))||note(uiText('已設定地址沒有淨變化。')))+
    (review.payments?note(uiText('數量一致，鏈上另有本機缺少的付款。'))+
      (showCash?cashLines(transactionPayment(applyReview(state.rows,review),signature)):'')+
      btn('applyReview',uiText('補回付款紀錄'),'','primary'):
    review.different?note(uiText('鏈上與本機紀錄不同。套用後只更新這筆交易中此代幣的變化，其他代幣和目前餘額會保留。'))+
      btn('applyReview',uiText('採用鏈上紀錄'),'','primary'):note(uiText('與本機紀錄一致。'))):''
  sheet(name+uiText(' · 代幣變化'),note(stampFull(t.time)+' · '+esc(short(signature)))+
    title(uiText('本機紀錄'),`<b class="${dir(t.delta)}">${uiText('合計')} ${deltaLabel(t.delta)}</b>`)+lines([...t.legs])+
    (showCash?cashLines(payment)||(marked?'':note(uiText('同一筆交易未記錄 USDC／USDT 付款。'))):'')+
    (marked?note(copy.excluded+' · '+uiText('成本')+' / '+uiText('未實現損益')):'')+decision+
    (showCash?'':note(uiText('這是交易前後的數量差。轉帳、存入其他帳戶或兌換都可能讓數量減少，無法單憑負數判定賣出。')))+
    comparison+query)
  const verify=$('#modal [data-action="verifyTrade"]')
  if(verify)verify.onclick=e=>{
    e.stopPropagation()
    if(activeSync)return activeSync.open()
    approve('solana',undefined,{review:{signature,mint}}).catch(fail)
  }
}
function instrumentHeader(a){
  const subtitle=a.publicQuote?(a.equity||a.mint?watchDescription(a):a.coingecko):
    [company(a),a.equity?uiText('合併持倉'):a.instrument?.issuer||names[a.chain]].filter(Boolean).join(' · ')
  const name=mark(a)+`<span class="instrumentName">${esc(a.symbol)}<small>${esc(subtitle)}</small></span>`
  return header(name,true,(personal()?refreshButton():'')+watchButton(a))
}
const notices={chain:null,stock:null}
const currentBulletin=()=>$('#bulletins')?.dataset.key
const noticesFor=k=>isStockNews(k)?notices.stock:notices.chain
async function bulletinAccess(kind,change=''){
  const allowed=await call(kind==='stock'?'stockNewsAccess':'bulletinAccess',change)==='yes'
  const next=allowed?bulletinFeed(cache,key=>call('bulletin',key),()=>notices[kind]===next):null
  notices[kind]=next
}
function bulletinSettings(kind){
  const stock=kind==='stock',copy=stockNewsText()
  if(!notices[kind])return confirmBox(stock?copy.enable:uiText('開啟各鏈新聞與治理公告？'),
    stock?copy.consent+' '+uiText('不會傳送錢包地址、持有數量或交易紀錄。'):
      uiText('瀏覽鏈詳情時，會向 Google 新聞、GitHub、公開治理論壇、Snapshot 或各鏈公開節點查詢。服務可看到 IP 和鏈別，不會收到錢包地址、交易紀錄或持倉。'),uiText('開啟並更新'),async()=>{
    await bulletinAccess(kind,'yes')
    close();render();refreshBulletins(true)
  })
  sheet(stock?copy.name:uiText('新聞與治理公告'),
    (currentBulletin()?actionRow('reloadNews','refresh',stock?uiText('更新資料'):uiText('更新這條鏈的消息')):'')+
    actionRow('stopNews','offline',stock?copy.disable:uiText('停止查詢新聞與治理'),uiText('只保留本機快取'),kind)+
    note(stock?copy.consent:uiText('新聞和社群討論僅供參考。請透過治理入口確認提案內容、投票資格與截止時間。')))
}
function bulletinRows(k,section){
  const {items,time,failed,loading}=noticesFor(k).view(k,section)
  const votes=section==='votes',now=Date.now()
  const head=isStockNews(k)?title(stockNewsText().name+' · '+esc(k.slice(6)),
    '<div class="between">'+ib('reloadNews','refresh',uiText('更新資料'))+ib('newsSettings','sliders',uiText('新聞與公告設定'),'stock')+'</div>'):
    section==='news'?title(uiText('最新消息'),ib('reloadNews','refresh',uiText('更新此鏈消息'))):
    section==='forum'?uiText('<h3>提案與討論</h3>'):section==='sgp'?uiText('<h3>Solana 治理提案</h3>'):''
  const unavailable=failed?(time?uiText('更新失敗 · 快取'):uiText('無法取得，請稍後再試')):loading?uiText('正在更新…'):''
  const status=[unavailable,time?uiText('更新於 ')+dt(time):''].filter(Boolean).join(' · ')
  const none=votes?(k==='arbitrum'?uiText('Snapshot 暫無進行中的投票'):uiText('目前沒有進行中的投票')):
    section==='news'?uiText('暫無消息'):uiText('暫無新的治理討論')
  return head+items.map(item=>{
    const state=now>=item.end?uiText('已截止'):now<item.start?uiText('尚未開始'):uiText('投票中')
    const meta=votes?item.source+' · '+state+' · '+stampFull(item.end)+uiText(' 截止'):esc(item.source)+(item.time?' · '+dt(item.time):'')
    const label=votes&&now>=item.start&&now<item.end?(k==='arbitrum'?uiText('前往 Snapshot 投票'):uiText('前往提案與投票')):''
    return btn('publicLink',`<span class="stretch"><small>${meta}</small><b>${esc(item.title)}</b>${label?'<em>'+label+'</em>':''}</span>${icon('arrowRight',17)}`,item.url,'headline')
  }).join('')+(status||!items.length?note((!items.length&&!unavailable&&time?none+' · ':'')+(status||uiText('正在更新…'))):'')
}
function bulletinContent(k){
  if(isStockNews(k))return notices.stock?bulletinRows(k,'news'):
    actionRow('newsSettings','list',stockNewsText().enable,k.slice(6)+' · '+uiText('Google 新聞'),'stock')
  const tip=k==='ethereum'?uiText('Ethereum 協議透過社群共識決策，沒有全體 ETH 持有人的投票入口。'):
    k==='solana'?uiText('提案文件不代表正在表決。請到官方投票頁確認期限與質押者或驗證者資格。'):
    k==='arbitrum'?uiText('此處列出 Snapshot 表決。請另到鏈上投票頁確認正式提案。'):uiText('使用 Keplr 參與治理，或開啟提案查看詳情。')
  return title(uiText('治理投票'),notices.chain?ib('newsSettings','sliders',uiText('新聞與公告設定')):'')+
    `<div class="portals">${portals(k).map(([text,url])=>btn('publicLink',text+icon('arrowRight',15),url,'pill')).join('')}</div>`+note(tip)+
    (notices.chain?notices.chain.sections(k).map(s=>bulletinRows(k,s)).join(''):
      actionRow('newsSettings','list',uiText('開啟新聞與治理公告'),uiText('查看最新消息、公開提案與投票期限')))
}
const bulletins=k=>`<section id="bulletins" data-key="${esc(k)}">${bulletinContent(k)}</section>`
function stockNews(a){
  const k='stock:'+(a.equity?a.symbol:a.instrument?.ticker)
  return isStockNews(k)?bulletins(k):''
}
async function refreshBulletins(force=false){
  const k=currentBulletin(),f=noticesFor(k)
  if(!k||!f||document.hidden)return
  const paintBulletins=()=>{
    if(currentBulletin()===k)$('#bulletins').innerHTML=bulletinContent(k)
  }
  try{
    const task=f.refresh(k,force,paintBulletins)
    paintBulletins()
    if(await task&&f===noticesFor(k)){
      // A bulletin may finish alongside a service checkpoint in the same
      // encrypted file. Write only after adopting the service's last prices.
      while(activeQuotes)await activeQuotes.task
      if(f===noticesFor(k))await call('prices',JSON.stringify(cache))
    }
  }catch(e){fail(e)}
}
function openPublic(url){
  const target=new URL(url)
  const news=target.hostname==='news.google.com'
  return confirmBox(uiText('開啟外部網站？'),esc(target.hostname)+(news?uiText(' 將轉往新聞媒體網站。'):uiText(' 將在外部開啟。'))+
    uiText('Luma 不會帶入錢包資料或代你投票。請核對網址與簽署內容，切勿輸入助記詞或私鑰。'),uiText('前往網站'),async()=>{
      await call('openPublic',url)
      close()
    })
}
const symbols={solana:'SOL',ethereum:'ETH',arbitrum:'ETH',tia:'TIA',sei:'SEI',osmosis:'OSMO'}
const evmChain=k=>k==='ethereum'||k==='arbitrum'
function nativeCard(k){
  const d=state.nativeDetails?.[k]||{},sol=k==='solana',evm=evmChain(k)
  const extra=state.supplement?.[k]
  const unit=symbols[k]
  const labels=[['liquid',uiText('錢包餘額')],['staked',uiText('質押中')],['rewards',sol?uiText('上期獎勵'):uiText('待領獎勵')],['unbonding',sol?uiText('解綁中／待提領'):uiText('解綁中')],
    ['reserve',uiText('質押帳戶未委託餘額')],['stakeAccounts',uiText('質押帳戶合計')]]
  const rows=labels.map(([key,label],i)=>{
    const manual=evm&&!known(d[key])&&known(extra?.[key])
    const value=manual?extra[key]:d[key]
    if(i>3&&!known(value))return ''
    return `<div><span>${label}${manual?uiText(' · 手動'):''}</span><b>${known(value)?privateText(amount(value)):'—'}</b></div>`
  }).join('')
  const reason=evm?(k==='arbitrum'?uiText('Arbitrum 的原生幣是 ETH，沒有原生委託機制。'):uiText('ETH 執行層地址無法確認驗證者質押與退出狀態。'))+uiText('可手動記錄額外部位，僅供參考，不加入持倉總額。'):
    sol&&!cfg.include_sol_stake?uiText('在錢包的 Solana 設定開啟「計入 SOL 質押」並同步，即可查詢。'):
    sol&&known(d.stakeAccounts)?uiText('資料僅有質押帳戶總額，無法拆分委託與解綁。'):
    sol&&known(d.staked)?uiText('獎勵自動再投入，已包含在帳戶總額。解綁欄含已解除委託、尚未提領的金額。')+(d.epoch!=null?uiText('上期為 Epoch ')+d.epoch+'。':d.rewards==null?uiText('節點未提供完整獎勵。'):''):
    !d.time?uiText('同步餘額後可查看明細。'):sol?uiText('節點未提供完整的質押資料。'):uiText('原生幣總額已包含質押、解綁與待領獎勵。')
  const action=evm?link('supplement',uiText('手動記錄'),k):sol&&!cfg.include_sol_stake?link('edit',uiText('設定'),k):
    endpoints(cfg)[k]?link('approve',uiText('同步'),k):''
  return title(unit+uiText(' 資產明細'),action)+`<div class="nativeCard">${rows}</div>`+
    (d.unlockAt?note(uiText('下一筆預計解綁時間 ')+stampFull(d.unlockAt)):'')+
    note((d.time?(d.imported?uiText('匯入於 '):uiText('同步於 '))+dt(d.time)+' · ':'')+reason+(extra?.time?uiText(' 手動紀錄於 ')+dt(extra.time)+'。':''))
}
function supplement(k){
  if(!evmChain(k)||!personal())return
  const inputs={staked:uiText('質押中'),rewards:uiText('待領獎勵'),unbonding:uiText('解綁中')}
  sheet(names[k]+' · ETH',note(uiText('僅供本機參考，不加入總資產。清空欄位即可移除紀錄。'))+
    Object.entries(inputs).map(([key,label])=>`<label>${label}<input id="${key}" inputmode="decimal" value="${state.supplement?.[k]?.[key]??''}" placeholder="${uiText('未提供')}"></label>`).join(''),
    uiText('儲存'),async()=>{
      const patch={},supplement={...state.supplement}
      for(const key of Object.keys(inputs)){
        const v=$('#'+key).value.trim()
        if(!v)continue
        if(!/^\d+(\.\d+)?$/.test(v)||!known(+v))throw Error(uiText('請輸入有效數量'))
        patch[key]=+v
      }
      if(Object.keys(patch).length)supplement[k]={...patch,time:Date.now()}
      else delete supplement[k]
      await save({supplement})
      close()
    })
}
function chainList(){
  return header(uiText('區塊鏈'),true)+note(uiText('選擇網路查看原生幣明細、治理投票與最新消息。'))+
    Object.keys(names).map(k=>{
      const a=asset(k+':@native')
      const qty=personal()&&known(a?.qty)?privateText(amount(a.qty))+' '+symbols[k]:symbols[k]
      return btn('chain',mark(k==='arbitrum'?'ARB':symbols[k])+`<span class="stretch">${names[k]}</span><small>${qty}</small>`+icon('right',17),k,'actionrow')
    }).join('')
}
function osmosisView(){
  return orderView(state.nativeDetails?.osmosis,{assets:model.assets,fmt,money,privateText,dt,stampFull,btn,note,toggle})
}
function orderRefresh(){
  return endpoints(cfg).osmosis?btn('ordersSync',icon('refresh',16)+uiText('同步掛單'),'','pill'):link('edit',uiText('設定地址'),'osmosis')
}
function orderPanel(){
  const view=osmosisView()
  return title(uiText('Osmosis 限價單'),orderRefresh())+view.summary(true)+
    (view.count?btn('orders',uiText('查看全部 ')+view.count+uiText(' 筆訂單')+icon('right',16),'','soft'):'')
}
function orders(){
  const view=osmosisView()
  return header(uiText('Osmosis 掛單'),true,privacyButton())+
    btn('tradeOrders',icon('trade',18)+tradeLabel(),'','soft')+title(uiText('限價單')+(view.count?' · '+view.count+uiText(' 筆'):''),orderRefresh())+
    view.summary()+view.list(route().orderFilter,route().limit)
}
const discoverLabel=()=>walletText('自動偵測 ERC-20 代幣','自动检测 ERC-20 代币','Discover ERC-20 tokens')
const evmSource=job=>job?.blockscout?'RPC + Blockscout':'RPC'
const fullScanLabel=()=>walletText('立即完整掃描','立即完整扫描','Run full scan')
function scanSchedule(chain,approval){
  if(approval&&!approval.discoverTokens)return walletText(
    '自動偵測已關閉，可單次掃描','自动检测已关闭，可单次扫描','Discovery is off. Scan once.')
  const at=state.nativeDetails?.[chain]?.lastFullScan?.at
  const last=at&&at<=Date.now()?walletText('上次完整掃描','上次完整扫描','Last full scan')+' '+stampFull(at)+'\n':''
  return last+(scanDue(at)?walletText('下次同步時完整掃描','下次同步时完整扫描','Full scan at next sync'):
    walletText('只更新持倉，滿 24 小時後同步時重掃','只更新持仓，满 24 小时后同步时重扫',
      'Holdings only until the first sync after 24 hours.'))
}
function erc20Panel(chain){
  const items=model.assets.filter(a=>a.chain===chain&&a.mint!=='@native')
  const details=state.nativeDetails?.[chain]?.discovered||{}
  const configured=new Set(Object.keys(cfg[chain].tokens||{}).map(id=>id.toLowerCase()))
  const hidden=Object.entries(details).filter(([id,info])=>info.spam&&!configured.has(id))
  const ready=endpoints(cfg)[chain]
  const sync=ready?link('approve',uiText('同步'),chain):
    link('edit',cfg[chain].addresses?.length?walletText('HTTPS / WSS 節點','HTTPS / WSS 节点','HTTPS / WSS endpoint'):uiText('設定地址'),chain)
  const approval=validApprovals(cfg,state.approvals)[chain]
  const setting=ready?actionRow('evmScan','search',discoverLabel(),
    (approval?approval.discoverTokens?walletText('已開啟','已开启','Enabled'):walletText('已關閉','已关闭','Disabled'):
      walletText('同步時確認','同步时确认','Confirm on sync'))+' · '+evmSource(approval),chain):''
  const manual=ready?actionRow('evmFullScan','refresh',fullScanLabel(),scanSchedule(chain,approval),chain):''
  const spam=hidden.length?`<details class="nodeReview"><summary><span class="stretch">${walletText(
    '疑似垃圾代幣','疑似垃圾代币','Possible spam')} · ${hidden.length}</span>${icon('down',17)}</summary>`+
    note(walletText('可切換持倉顯示。疑似垃圾代幣不會自動查價。','可切换持仓显示。疑似垃圾代币不会自动查价。',
      'Toggle visibility in holdings. Possible spam is never automatically priced.'))+
    hidden.map(([id,info])=>{
      const qty=state.holdings[chain]?.[id]
      const toggle=info.visible?walletText('隱藏','隐藏','Hide'):walletText('顯示於持倉','显示于持仓','Show in holdings')
      return actionRow('toggleEvmToken',info.visible?'eye':'plus',(info.symbol||short(id))+' · '+privateText(known(qty)?amount(qty):'—'),
        toggle+' · '+short(id),chain+':'+id)
    }).join('')+'</details>':''
  const recovery=state.nativeDetails?.[chain]?.recovery
  const status=recovery?.message?note(esc(uiText(recovery.message))):''
  const failed=(recovery?.unresolved||[]).filter(id=>contractMarket(chain,id))
  const missing=failed.length?`<details class="nodeReview"><summary><span class="stretch">${walletText(
    '單獨補查未完成','单独补查未完成','Unresolved after individual checks')} · ${failed.length}</span>${icon('down',17)}</summary>`+
    note(walletText('節點未回覆有效餘額，無法判定是否持有。','节点未返回有效余额，无法判断是否持有。',
      'The node returned no valid balance. Ownership is unknown.'))+
    failed.map(id=>`<div class="singleReview"><strong>${esc(contractMarket(chain,id).symbol)}</strong><small dir="ltr" class="evmAddress">${esc(id)}</small></div>`).join('')+'</details>':''
  return title('ERC-20 '+uiText('代幣'),sync)+setting+manual+status+missing+items.map(a=>row(a)).join('')+spam
}
function chainSection(k){
  if(!personal()||!cfg[k])return bulletins(k)
  return (evmChain(k)?erc20Panel(k):'')+nativeCard(k)+(k==='osmosis'?orderPanel():'')+bulletins(k)
}
function chainDetail(k){
  const native=personal()&&evmChain(k)&&asset(k+':@native')
  return header(names[k],true,native?privacyButton():'')+
    (native?row(native):'')+
    (personal()&&!cfg[k]?actionRow('edit','plus',uiText('新增 ')+symbols[k]+uiText(' 公開地址'),uiText('同步後即可查看原生幣與質押明細'),k):'')+
    chainSection(k)
}
const costReasons={
  fx:['缺少換算匯率','目前沒有可用的幣別換算報價。請下拉更新行情，或匯入相同時段的兩種幣別報價。'],
  balance:['數量與交易對不上','回推這筆入帳前的數量會小於零。請同步 Solana，核對最新餘額及有無漏掉的交易。'],
  opening:['缺少期初成本','目前持有的數量超過交易紀錄可回推的數量。請同步 Solana 或補入較早的交易。'],
  empty:['缺少入帳紀錄','請同步 Solana 或匯入包含取得成本的交易紀錄。'],
  payment:['未找到對應付款','請核對這筆入帳的 USDC／USDT 支出。若付款與入帳分屬不同交易，可依成交紀錄設定總成本。'],
  multiple:['同筆收到多種代幣','同一筆付款收到多種代幣，無法確認各自的成交金額。'],
  mixed:['同筆付出多種資產','這筆交易除了 USDC／USDT，還有其他代幣支出，無法確認完整成本。']
}
function incompleteCost(a){
  return personal()&&a.stock&&!a.hideCost&&(a.costQty>0||a.members?.some(m=>m.costQty>0))&&!known(a.cost)
}
function excludedText(a){
  if(!(a.ignoredQty>0))return ''
  return receiptText().excluded+' '+privateText(amount(a.ignoredQty))+' '+(a.equity?uiText('股'):uiText('枚'))
}
function coverageText(a){
  const info=a.costInfo
  if(info?.reason==='fx'&&!known(info.partCost))return ''
  const covered=info?.covered??(known(a.cost)?a.costQty:0)
  const unit=a.equity?uiText('股'):uiText('枚')
  const remaining=known(a.costQty)?Math.max(0,a.costQty-covered):null
  return uiText('已核對 ')+privateText(amount(covered)+' / '+amount(a.costQty))+' '+unit+
    (remaining>0?' · '+uiText('尚缺')+' '+privateText(amount(remaining))+' '+unit:'')
}
function holdingCost(a){
  if(a.hideCost)return ''
  const info=a.costInfo
  const partial=a.stock&&known(info?.partCost)
  const label=a.equity?(a.ignoredQty?uiText('成本'):uiText('合計成本')):
    {cache:uiText('快取成本'),manual:uiText('手動成本'),trades:uiText('推算成本')}[a.costSource]||uiText('成本')
  const partialProfit=partial&&!known(a.pnl)&&(!a.equity||!a.excludePnl)
  const profit=partialProfit?info.partPnl:a.pnl
  const figures=stat(partial?uiText('部分成本'):label,money(partial?info.partCost:a.cost))+
    stat(partialProfit?uiText('部分未實現損益'):uiText('未實現損益'),`<span class="${dir(profit)}">${money(profit)}</span>`)
  const details=personal()&&a.stock&&info?link(a.equity?'equityCost':'costInfo',uiText('成本明細'),a.id):''
  if(!incompleteCost(a))return figures+(details?
    `<div class="basisLine"><span>${excludedText(a)||uiText('持倉成本來源')}</span>${details}</div>`:'')
  const reason=uiText(costReasons[info?.reason]?.[0])||(!a.equity?uiText('缺少期初成本'):'')
  const fx=info?.missingFx||info?.covered>0&&!partial
  const warning=info?.reason==='fx'&&!partial?reason:costWarning()
  const issues=[reason,fx?uiText('缺少換算匯率'):''].filter(v=>v&&v!==warning)
  const coverage=coverageText(a)
  const excluded=a.equity&&a.members.some(m=>m.qty>0&&m.excludePnl)
  return figures+`<div class="basisLine costAlert" role="status">
    <div class="stretch"><strong><i aria-hidden="true">!</i>${warning}</strong>
    ${issues.length?`<span>${[...new Set(issues)].join(' · ')}</span>`:''}
    ${coverage?`<span>${coverage}</span>`:''}
    ${a.ignoredQty?`<span>${excludedText(a)}</span>`:''}
    ${excluded?`<span>${uiText('不納入損益小計')} · ${a.members.filter(m=>m.qty>0&&m.excludePnl).map(m=>esc(m.symbol)).join(' / ')}</span>`:''}</div>${details}</div>`
}
function equityCostSheet(a){
  if(!a?.costInfo||a.hideCost)return
  const info=a.costInfo
  const members=a.members.filter(m=>m.qty!==0)
  sheet(a.symbol+uiText(' · 成本明細'),
    note([a.costQty===0?'':coverageText(a),excludedText(a),sourceLabel(a)].filter(Boolean).join(' · '))+
    (known(info.partCost)?note(uiText('部分成本和損益只涵蓋已核對的數量，未納入組合的成本與損益合計。')):'')+
    members.map(m=>{
      const detail=uiText(costReasons[m.costInfo?.reason]?.[0])||
        (known(m.cost)?privateText(money(m.cost)):excludedText(m)||uiText('缺少期初成本'))
      return actionRow('asset','list',m.symbol,m.instrument.issuer+' · '+detail,m.id)
    }).join(''))
}
function costSheet(a){
  const info=a.costInfo
  if(!info)return
  const row=(key,v)=>`<div class="observation"><span>${key}</span><b>${privateText(v)}</b></div>`
  const coverage=info.covered??(known(a.cost)||info.reason==='fx'?a.costQty:0)
  const origin={manual:uiText('依 YML 手動總成本計算。持倉變動後請同步調整此金額。'),cache:uiText('來自本機匯入的 CLI 成本快取。')}[a.costSource]
  const issue=costReasons[info.reason]?.map(uiText)
  sheet(a.symbol+uiText(' · 成本明細'),
    (a.costQty>0?row(uiText('已核對數量'),amount(coverage)+' / '+amount(a.costQty)+uiText(' 枚')):'')+
    (a.ignoredQty?row(receiptText().excluded,amount(a.ignoredQty)+uiText(' 枚')):'')+
    (info.usd&&cur!=='USD'?row(uiText('剩餘美元成本'),'US$'+fmt(info.usd)):'')+
    (known(info.partCost)?row(uiText('部分成本'),money(info.partCost))+row(uiText('部分未實現損益'),money(info.partPnl)):known(a.cost)?row(uiText('持倉成本'),money(a.cost))+row(uiText('未實現損益'),money(a.pnl)):'')+
    (issue?title(issue[0])+note(issue[1]):'')+
    (info.signature?btn('movement',uiText('查看這筆交易')+icon('right',16),info.signature,'soft'):'')+
    (info.covered?note(uiText('部分成本和損益只涵蓋已核對的數量，未納入組合的成本與損益合計。')):'')+
    (info.covered&&info.partCost===null?note(uiText(costReasons.fx[1])):'')+
    (issue||a.costQty===0?'':note(origin||uiText('依 USDC／USDT 淨支出估算美元成本，部分轉出時按移動平均成本扣減。')))+
    (concealed?note(uiText('顯示金額後即可設定總成本。')):btn('editCost',info.manual?uiText('修改手動總成本'):uiText('設定持倉總成本'),a.id,'soft')))
}
async function saveCost(a,cost){
  if(activeSync)throw Error(uiText('同步完成後再修改成本'))
  const raw=setHoldingCost(state.raw,a.mint,cost)
  await save({raw})
  close()
  notify(cost?uiText('已儲存手動總成本'):uiText('已移除這筆手動成本'))
}
function editCost(a){
  const manual=a.costInfo?.manual
  const currency=manual?.currency.toUpperCase()||cur
  const units=[...new Set([currency,cur,...builtInUnits])]
  sheet(a.symbol+uiText(' · 持倉總成本'),
    note(uiText('填寫目前持有 ')+amount(a.qty)+uiText(' 枚的合計取得成本。請勿填單價或目前市值。'))+
    uiText('<label>幣別<select id="costUnit">')+units.map(c=>'<option>'+esc(c)+'</option>').join('')+'</select></label>'+
    `<label>${uiText('總成本')}<input id="basis" inputmode="decimal" autocomplete="off" value="${manual?.amount??''}"></label>`+
    note(uiText('存入本機 YML 的 manual_cost，匯出時會包含此金額。手動成本優先於推算值，持倉改變後需自行調整。'))+
    (manual?btn('clearCost',uiText('移除手動成本'),a.id,'remove'):''),uiText('儲存總成本'),()=>{
      const value=$('#basis').value.trim()
      if(!/^\d+(\.\d+)?$/.test(value)||!known(+value))throw Error(uiText('請填寫有效的總成本'))
      return saveCost(a,{amount:+value,currency:$('#costUnit').value})
    })
}
const repairTradesLabel=()=>walletText('補查 Solana 交易','补查 Solana 交易','Recover Solana trades')
const repairTrades=()=>approve('solana',undefined,undefined,{recent:true})
function repairOptions(){
  return note(walletText('直接留空即可。Luma 會在本機推算支援的 xStocks 與 USDC 帳戶，將公開帳戶地址送到核准的節點核對餘額，並重查每個地址最近 100 筆交易。無須簽署，不會送單。',
    '直接留空即可。Luma 会在本机推算支持的 xStocks 与 USDC 账户，将公开账户地址发送到已批准的节点核对余额，并重查每个地址最近 100 笔交易。无须签名，不会下单。',
    'Leave blank to derive supported xStocks and USDC accounts locally, check their public addresses with approved nodes and rescan the last 100 transactions per address. No signing or trading.'))+
    `<label>${walletText('Solscan 交易連結（選填）','Solscan 交易链接（选填）','Solscan transaction links (optional)')}
      <textarea id="repairLinks" dir="ltr" rows="2" maxlength="1500" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="https://solscan.io/tx/…"></textarea></label>`+
    note(walletText('每行一筆，最多 10 筆。填入後只查指定交易的明細。連結在本機解析，只將公開交易簽章送至核准的節點。',
      '每行一笔，最多 10 笔。填入后只查指定交易的明细。链接在本机解析，只将公开交易签名发送到已批准的节点。',
      'One link per line, up to 10. Only the listed trades will be checked. Links are parsed locally. Only public transaction IDs go to the approved nodes.'))
}
function linkReport(results){
  if(!results?.length)return ''
  const labels={added:walletText('已補回','已补回','Recovered'),known:walletText('已有紀錄','已有记录','Already recorded'),
    missing:walletText('節點查無完整明細，請稍後再查','节点未返回完整明细，请稍后再查','Details unavailable. Check again later.'),
    failed:walletText('鏈上交易失敗','链上交易失败','Transaction failed on-chain'),
    unrelated:walletText('追蹤的地址沒有代幣變化','跟踪的地址没有代币变化','No token changes for tracked addresses')}
  return results.map((result,i)=>`<small>${walletText('連結','链接','Link')} ${i+1} · ${esc(labels[result])}</small>`).join('')
}
function tradeHistoryActions(){
  if(!personal()||!cfg.include_spl||!endpoints(cfg).solana)return ''
  const saved=validApprovals(cfg,state.approvals).solana
  return (saved&&!saved.tx?note(walletText('目前只自動更新餘額。','目前只自动更新余额。','Automatic sync covers balances only.')):'')+
    btn('repairTrades',icon('refresh',16)+(activeSync?uiText('查看進度'):repairTradesLabel()),'','soft')
}
function evmContract(a){
  return `<div class="singleReview"><strong>${names[a.chain]} · ERC-20</strong><small dir="ltr" class="evmAddress">${esc(a.mint.slice(0,22))}<wbr>${esc(a.mint.slice(22))}</small></div>`
}
// Show the two sources separately. Keep pending quantities out of the
// portfolio, and don't prompt for a price ID to fix a balance discrepancy.
function evmBalanceDetail(a,pending){
  const chain=a.chain,endpoint=endpoints(cfg)[chain]
  const name=mark(a)+`<span class="instrumentName">${esc(a.symbol)}<small>${names[chain]}</small></span>`
  const comparison=pending?.indexUnits
  const value=pending?.units?baseUnits(pending.units):amount(a.qty)
  const stats=comparison?stat('Blockscout',indexedAmount(pending))+stat(rpcLabel(),'0'):
    stat(uiText('持有數量'),value)+stat(uiText('持倉市值'),'—')
  const reason=comparison?walletText(
    '索引和節點的餘額不同，可能有更新時間差。這筆暫不計入總資產。',
    '索引和节点的余额不同，可能有更新时间差。这笔暂不计入总资产。',
    'The index and node disagree. They may update at different times. This balance is excluded from totals.'):
    pending?.batchPositive?walletText('節點批次查到正餘額，單獨核對時回覆 0。請重新同步，這筆暫不計入總資產。',
      '节点批量查到正余额，单独核对时返回 0。请重新同步，这笔暂不计入总资产。',
      'The batch reported a positive balance, but the individual check returned zero. Sync again. This balance is excluded from totals.'):
    pending?walletText('餘額或小數位尚未核實，未計入總資產。','余额或小数位尚未核实，未计入总资产。',
      'The balance or decimals could not be verified. Excluded from totals.'):
      walletText('此合約尚未配對行情，僅顯示持有數量。','此合约尚未匹配行情，仅显示持有数量。',
        'There is no market match for this contract. Only the quantity is shown.')
  return header(name,true,privacyButton())+
    title(pending?pendingLabel():uiText('我的持倉'),state.dates?.[chain]?`<small>${dt(state.dates[chain])}</small>`:'')+
    `<div class="stats double">${stats}</div>`+note(reason)+evmContract(a)+
    (endpoint?title(rpcLabel(),link('edit',uiText('編輯'),chain))+singleReview({chain,endpoint})+
      btn('approve',icon('refresh',16)+uiText('同步')+' '+names[chain],chain,'soft'):'')+
    (pending?'':link('assetToken',tokenLabel(),a.id))
}
function detail(a){
  if(personal()&&evmChain(a.chain)&&a.mint!=='@native'){
    const pending=evmPending(a)
    if(pending||!a.quoteApproved&&!a.coingecko)return evmBalanceDetail(a,pending)
  }
  const trades=a.chain==='solana'?tokenMovements(personal()?state.rows:example.rows,a.mint):[]
  const modes=[['price',uiText('價格')],['value',uiText('持倉市值')],['qty',uiText('數量')]]
  return instrumentHeader(a)+
    metricSwitch(modes)+graph(a,metric)+poolPanel(a)+bookPanel(a)+
    (personal()&&['solana','osmosis'].includes(a.chain)?btn('tradeToken',icon('trade',18)+tradeLabel()+' '+esc(a.symbol),a.id,'soft'):'')+
    title(uiText('我的持倉'),personal()?link('quantity',uiText('編輯'),a.id):'')+
    `<div class="stats double">${stat(uiText('持倉市值'),money(a.value))}${stat(uiText('持有數量'),amount(a.qty))}
    ${holdingCost(a)}</div>`+
    (evmChain(a.chain)&&a.mint!=='@native'?evmContract(a):'')+
    (a.mint==='@native'?chainSection(a.chain):stockNews(a))+
    (a.mint!=='@native'&&a.chain==='osmosis'&&personal()?
      actionRow('orders','list',uiText('Osmosis 掛單'),uiText('查看鎖定金額與成交待領明細')):'')+
    (personal()?title(marketCopy().sources,a.mint==='@native'?'':link('assetToken',tokenLabel(),a.id))+tokenSource(a):'')+
    stockStatus(a,trades.length>0)+
    note(esc(names[a.chain])+' · '+(a.stock?uiText('股票代幣'):uiText('加密貨幣'))+(a.excluded?uiText(' · 不納入總計'):'')+(a.excludePnl?uiText(' · 不納入損益小計'):'')+(a.historyPartial?uiText(' · 歷史紀錄可能不完整'):''))+
    (a.chain!=='solana'?'':title(uiText('交易紀錄'),`<small>${trades.length} ${uiText('筆')}</small>`)+
    tradeHistoryActions()+
    (trades.slice(0,route().limit||25).map(t=>tradeRow(t,a.mint)).join('')||emptyView(uiText('尚無此代幣的交易紀錄'),personal()&&(!cfg.include_spl||!endpoints(cfg).solana)?link('refresh',uiText('更新資料')):''))+
    (trades.length>(route().limit||25)?btn('more',uiText('顯示更多'),'','soft'):''))+note(uiText('數量按交易淨變化顯示，轉帳不一定代表買賣。'))
}

function appearance(){
  sheet(uiText('外觀'),themeChoices(document.documentElement.dataset.theme))
}
const isLocal=code=>code==='zh-TW'||code==='en'||packs.cached.includes('lang-'+code)
const packLabel=code=>!isLocal(code)?uiText('下載'):code==='zh-TW'||code==='en'?uiText('內建'):uiText('已下載')
const targetLanguage=code=>code==='system'?packs.system:code
function resourceRows(){
  const requested=targetLanguage(packs.mode)
  const language=locale!==requested?uiText('下載')+' · '+languages[requested]:
    packs.mode==='system'?uiText('跟隨系統')+' · '+languages[locale]:languages[locale]
  return actionRow('languages','globe',uiText('語言')+(locale==='en'?'':' / Language'),language)+
    actionRow('logoSettings','layers',uiText('資產圖示'),packs.logos?uiText('按需下載'):uiText('只用本機圖示'))
}
function languageMenu(){
  const row=(code,name)=>{
    const target=targetLanguage(code)
    const selected=code===packs.mode&&locale===target
    const detail=code==='system'?languages[target]+' · '+packLabel(target):packLabel(target)
    return btn('setLanguage','<bdi>'+esc(name)+'</bdi><small>'+esc(detail)+'</small>'+
      (selected?icon('check',18):''),code,'localeRow'+(selected?' chosen':''))
  }
  sheet(uiText('語言'),note(uiText('僅下載選取的語言。')+' '+uiText('部分翻譯由機器產生。'))+
    row('system',uiText('跟隨系統'))+Object.entries(languages).map(([k,v])=>row(k,v)).join(''))
  for(const el of document.querySelectorAll('.localeRow'))el.setAttribute('aria-pressed',String(el.classList.contains('chosen')))
}
function downloadInfo(logos){
  if(locale.startsWith('zh'))return logos?
    'GitHub 會看到 IP 和圖示包編號，可能推測你查看的資產群組。不傳錢包地址、數量或交易紀錄。':
    'GitHub 會看到 IP 和所選語言。不傳錢包資料。'
  return logos?
    'GitHub sees your IP and the logo pack number, which can suggest a group of assets. No wallet address, amount or transaction is sent.':
    'GitHub sees your IP and language choice. No wallet data is sent.'
}
async function setLanguage(code){
  const target=targetLanguage(code)
  const apply=async()=>{
    if(!isLocal(target))notify(uiText('正在下載…'),20000)
    try{
      applyLanguage(code,JSON.parse(await call('language',code)))
    }catch{
      $('#status').hidden=true
      throw Error(isLocal(target)?uiText('操作失敗'):uiText('下載失敗，請檢查網路後再試。'))
    }
    $('#status').hidden=true
    close()
    example=null
    derive()
    $('nav').setAttribute('aria-label',uiText('主要導覽'))
    delete $('nav').dataset.tab
    render()
    activeSync?.paint()
    paintQuoteProgress(activeQuotes?.snapshot)
    paintQuoteProgress(routeSync.snapshot,true)
    if(syncResult)showDock(true)
    const setting=$('[data-action="languages"]')
    setting?.scrollIntoView({block:'nearest'})
    notify(uiText('語言')+' · '+languages[locale])
  }
  if(isLocal(target))return apply()
  confirmBox(uiText('下載語言包？'),esc(languages[target])+' · '+downloadInfo(false),uiText('下載'),apply)
}
function logoSettings(){
  const title=packs.logos?uiText('關閉自動下載'):uiText('開啟圖示下載？')
  confirmBox(title,uiText('圖示接近畫面時才下載，之後可以離線使用。')+' '+downloadInfo(true),
    packs.logos?uiText('關閉自動下載'):uiText('按需下載'),async()=>{
      await call('logoAccess',packs.logos?'no':'yes')
      packs.logos=!packs.logos
      close();render()
    })
}
const tokenLabel=()=>walletText('管理代幣','管理代币','Manage tokens')
const addTokenLabel=()=>walletText('新增代幣','添加代币','Add token')
const walletTokens=()=>tokenList(cfg,model.assets,names)
function tokenRows(){
  const sections=new Map()
  walletTokens().forEach(({chain,mint,group,rule},i)=>{
    const name=group>=0?cfg.solana.portfolios[group].name:''
    const symbol=rule?.symbol||asset(chain+':'+mint)?.symbol||short(mint)
    const gecko=rule?.coingecko||''
    if(![names[chain],name,symbol,mint,gecko].join(' ').toLowerCase().includes(query.trim().toLowerCase()))return
    const label=!rule?uiText('我的持倉'):group>=0?uiText('投資組合')+' · '+esc(name):names[chain]
    const key=!rule?'holdings':group>=0?'p'+group:chain
    if(!sections.has(key))sections.set(key,[title(label)])
    const detail=[group>=0||!rule?names[chain]:'',short(mint),gecko].filter(Boolean).join(' · ')
    sections.get(key).push(btn('editToken',mark({symbol,coingecko:gecko})+
      `<span class="stretch"><strong>${esc(symbol)}</strong><small>${esc(detail)}</small></span>`+
      icon(rule?'pen':'plus',18),i,'actionrow tokenRow'))
  })
  return [...sections.values()].flat().join('')||(query?noMatches(uiText('代幣')):
    emptyView(walletText('原生幣會自動顯示。想追蹤其他代幣，請先新增。','原生币会自动显示。可以添加其他代币。','Native coins appear automatically. Add other tokens here.'),link('editToken',addTokenLabel())))
}
function tokens(){
  return header(tokenLabel(),true,btn('editToken',icon('plus',16)+uiText('新增'),'','pill'))+
    searchField(walletText('搜尋代號、代幣地址或組合','搜索代码、代币地址或组合','Search symbol, token address or portfolio'))+
    '<div id="results">'+tokenRows()+'</div>'
}
function wallet(){
  const theme=uiText(themes[document.documentElement.dataset.theme])
  const version=window.Luma?.appVersion?.()
  const footer=note('Luma'+(version?' '+esc(version):'')+' · '+walletText('本機加密儲存，交易由外部錢包簽署。','本机加密存储，交易由外部钱包签署。','Encrypted locally. External wallet signing.'))
  const top=header(uiText('錢包'),false,btn('appearance',icon('moon',17)+theme,'','pill',uiText('外觀 · ')+theme))
  if(!personal())return top+`<section class="onboarding">
    <span class="welcomeIcon">${icon('wallet',36)}</span><h2>${uiText('加入你的錢包')}</h2>
    <p>${walletText('貼上公開地址就能開始。請勿輸入私鑰或助記詞。','粘贴公开地址即可开始。请勿输入私钥或助记词。','Start with a public address. Never enter a private key or seed phrase.')}</p>
    ${btn('add',icon('plus',18)+uiText('新增地址'),'','primary')}
    ${btn('import',icon('import',19)+uiText('匯入 YML 設定'),'','soft')}
    ${btn('new',walletText('建立空白錢包','创建空白钱包','Create empty wallet'),'','textbtn')}</section>`+
    resourceRows()+launchSwitches()+actionRow('start','shield',uiText('資料加密保存在這台裝置'),uiText('查看示範帳戶與本機資料說明'))+footer
  const eps=endpoints(cfg)
  const chains=Object.keys(names).filter(k=>cfg[k]&&(cfg[k].addresses?.length||cfg[k].endpoint||Object.keys(cfg[k].tokens||{}).length||cfg[k].portfolios?.length))
  const total=chains.reduce((n,k)=>n+(cfg[k].addresses||[]).length,0)
  const hasSPL=eps.solana&&cfg.include_spl&&watchedMints(cfg).size
  const files=btn('import',icon('import',18)+uiText('匯入 YML'),'','fileAction')+btn('export',icon('export',18)+uiText('匯出 YML'),'','fileAction')
  return top+`<section class="walletTop"><div class="walletStatus">
    <span class="tile">${icon('shield',23)}</span><div class="stretch"><strong>${uiText('本機錢包')}</strong>
    <small>${total} ${uiText('個地址')} · ${Object.keys(eps).length} ${uiText('條鏈可同步')}</small></div>
    ${ib('report','history',uiText('最近同步紀錄'))}</div>${syncActions()}</section>`+
    title(uiText('地址管理'),btn('add',icon('plus',17)+uiText('新增地址'),'','textbtn'))+
    (chains.map(key=>{
      const list=cfg[key].addresses||[]
      const stamp=state.dates[key]
      const desc=!list.length?uiText('新增地址或設定節點'):!eps[key]?
        (['ethereum','arbitrum'].includes(key)&&!cfg[key].endpoint?uiText('查詢前請指定 RPC'):uiText('請檢查地址或節點')):
        (concealed?uiText('已隱藏地址'):esc(short(list[0])))+(stamp?' · '+dt(stamp):'')
      return btn('edit',`${mark(({solana:'SOL',ethereum:'ETH',arbitrum:'ARB',tia:'TIA',sei:'SEI',osmosis:'OSMO'})[key])}
        <span class="stretch">${names[key]}<small>${desc}</small></span><small>${list.length} ${uiText('個地址')}</small>${icon('pen',17)}`,key,'actionrow chainRow')
    }).join('')||note(uiText('新增公開地址後就能查詢餘額。')))+
    title(uiText('追蹤資產'),btn('editToken',icon('plus',17)+addTokenLabel(),'','textbtn'))+
    actionRow('tokens','coins',tokenLabel(),walletText('代號、報價、成本與損益','代码、报价、成本与盈亏','Symbols, pricing, cost and P&L'))+
    actionRow('walletGroups','pie',uiText('投資組合'),cfg.solana.portfolios.map(p=>p.name).join(' · ')||uiText('新增投資組合'))+
    actionRow('trade','trade',tradeLabel(),'Solana · Osmosis')+
    actionRow('fiat','wallet',uiText('顯示幣別'),[...new Set([cur,...cfg.fiat])].join(' · '))+
    (hasSPL?actionRow('recheck','search',uiText('核對 Solana 持倉'),uiText('更新代幣餘額，保留交易快取')):'')+
    (cfg.osmosis?actionRow('orders','list',uiText('Osmosis 掛單'),uiText('查看鎖定金額、成交進度與待領明細')):'')+
    actionRow('chains','layers',uiText('區塊鏈詳情'),uiText('原生幣、質押獎勵、治理投票與新聞'))+
    title(uiText('同步與行情'))+launchSwitches()+
    actionRow('report','history',uiText('最近同步紀錄'),uiText('查看各鏈進度與節點事件'))+
    actionRow('rpcUsage','layers',usageTitle(),walletText('各鏈的連線方式、請求、重試和每日累計','各链的连接方式、请求、重试和每日累计',
      'Connection, requests, retries and daily totals by chain'))+
    actionRow('refresh','sliders',uiText('更新設定'),state.rows.length+uiText(' 筆本機交易 · 管理同步提示'))+
    actionRow('prices','market',uiText('公開行情'),state.online?uiText('已開啟 · 可查詢歷史走勢'):uiText('已關閉 · 僅使用本機價格'))+
    actionRow('newsSettings','list',uiText('新聞與治理公告'),notices.chain?uiText('已開啟 · 瀏覽時更新'):uiText('已關閉'))+
    actionRow('newsSettings','list',stockNewsText().name,notices.stock?uiText('已開啟 · 瀏覽時更新'):uiText('已關閉'),'stock')+
    actionRow('indexSettings','trend',uiText('美股指數'),feed?uiText('已開啟 · Yahoo Finance'):uiText('已關閉 · 七大指數'))+
    resourceRows()+
    title(uiText('本機資料'))+`<div class="fileActions">${files}</div>`+
    actionRow('files','folder',uiText('匯入本機資料'),uiText('CLI 餘額、交易紀錄、歷史價格'))+
    actionRow('raw','file',uiText('編輯原始 YML'),walletText('進階選項','高级选项','Advanced'))+
    btn('clear',uiText('清除本機資料'),'','remove')+footer
}
function render(enter=false){
  const {page,id}=route()
  if(enter)watchRows.reset()
  else if(watchRows.active)return
  if($('#stockReport'))$('#stockReport').innerHTML=stockReport()
  if(enter&&!indexScreen())stopIndexStream()
  const searchResults=page==='holdings'?()=>holdingsRows(true):page==='tokens'?tokenRows:page==='browse'?browseRows:marketRows
  if(!enter&&['market','browse','holdings','tokens'].includes(page)&&document.activeElement===$('#search')){
    renderWithLogos($('#results'),searchResults())
    if(page==='market')paintIndices()
    else if(page==='holdings')$('#holdingNotices').innerHTML=viewNotice(view().assets)
    return
  }
  scrubbing=null
  stopHistoryWake()
  chartDetail=null
  let html
  if(page==='index'&&feed)html=indexDetail(id)
  else if(page==='trade')html=desk.render()
  else if(page==='orders')html=orders()
  else if(page==='chains')html=chainList()
  else if(page==='chain')html=chainDetail(id)
  else if(page==='asset'&&asset(id))html=detail(asset(id))
  else if(page==='watch')html=watchDetail(watchItem(id))
  else if(page==='equity'&&equity(id))html=equityDetail(equity(id))
  else if(page==='group'&&group(id))html=overview(group(id))
  else html=({market,browse,pie:pies,wallet,holdings,tokens,notifications})[page]?.()??home()
  const rail=enter?route().rail:$('.rail')?.scrollLeft
  const tabs=$('.watchTabs'),tabLeft=tabs?.scrollLeft,tabFocus=tabs?.contains(document.activeElement)
  $('#main').dataset.page=page
  renderWithLogos($('#main'),`<div class="${enter?'enter':''}">${html}</div>`)
  if(page==='trade')desk.stocks.mount()
  syncBook()
  syncPools()
  if(enter&&currentBulletin())queueMicrotask(()=>refreshBulletins())
  if(enter){routeSync.resume();refreshStockTokens()}
  if(rail&&$('.rail'))$('.rail').scrollLeft=rail
  if(page==='market'&&watch.current)bindWatchTabs($('.watchTabs'),moveWatchTab,tabLeft,tabFocus)
  const current=page==='trade'?'trade':stack[0].page
  if(page==='trade'&&desk)desk.retry.unread=0
  $('nav').classList.toggle('retryReady',!!desk?.retry.unread)
  if($('nav').dataset.tab!==current){
    $('nav').dataset.tab=current
    $('nav').innerHTML=navs.map(([key,s])=>`<button ${attr(key)}${key===current?' class="selected" aria-current="page"':''}><span>${icon(key,23)}</span>${key==='trade'?tradeLabel():uiText(s)}</button>`).join('')
  }
  if(scrubbing)scrubbing()
  chartDetail?.status()
  scheduleClosedHistory()
  const field=$('#search')
  if(field){
    field.oninput=()=>{
      query=field.value
      if(page==='browse')route().limit=40
      $('[data-action="clearQuery"]').hidden=!query
      renderWithLogos($('#results'),searchResults())
      if(page==='market')paintIndices()
    }
    field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)field.blur()}
  }
}

// Keep the removed mint's pricing basis (or its exclusion) inside this profile.
// Never carry a token rule, a cost or a price permission into a new wallet.
function removedPrices(next){
  const removed=new Map(state.removedPrices)
  const previous=watchedMints(cfg),active=watchedMints(next)
  for(const mint of active)removed.delete(mint)
  for(const a of model.assets){
    if(a.chain!=='solana'||!previous.has(a.mint)||active.has(a.mint))continue
    const rule=archivedPrice(a)
    if(rule!==undefined)removed.set(a.mint,rule)
  }
  return [...removed]
}
async function setRaw(raw,replacing=false,{backups=state.solanaNodes,solanaAuto=state.solanaAuto??null,currency,toPie=false}={}){
  if(activeSync)throw Error(uiText('正在同步，請先暫停再修改錢包資料'))
  const next=parseConfig(raw)
  const patch=replacing?empty(raw):{raw,review:null,solanaAuto,solanaNodes:solanaBackups(next.solana?.endpoint,backups)}
  if(!replacing&&raw===state.raw&&(!currency||currency===cur&&state.customCurrencies)&&solanaAuto===(state.solanaAuto??null)&&
    JSON.stringify(patch.solanaNodes)===JSON.stringify(state.solanaNodes||[]))return close()
  if(!replacing)patch.approvals=validApprovals(withNodes(next,{...state,...patch}),state.approvals)
  const changed=Object.keys(names).filter(k=>JSON.stringify(owners(cfg,k))!==JSON.stringify(owners(next,k)))
  patch.removedPrices=replacing||changed.includes('solana')?[]:removedPrices(next)
  const affected=changed.filter(k=>state.holdings[k]||state.supplement?.[k]||(k==='solana'&&(state.rows.length||Object.keys(state.sync).length)))
  if(!replacing&&affected.length){
    patch.holdings={...state.holdings}
    patch.dates={...state.dates}
    patch.nativeDetails={...state.nativeDetails}
    patch.supplement={...state.supplement}
    for(const chain of affected){delete patch.nativeDetails[chain];delete patch.supplement[chain]}
    for(const chain of affected){delete patch.holdings[chain];delete patch.dates[chain]}
    if(affected.includes('solana')){
      const kept=new Set(owners(next,'solana'))
      const rows=state.rows.filter(r=>kept.has(r.owner))
      const sync=Object.fromEntries(Object.entries(state.sync).filter(([k])=>kept.has(k)))
      const receipts=receiptExclusions(state.costExclusions)
      const costExclusions=[]
      for(const r of rows)for(const [mint,qty] of Object.entries(r.deltas)){
        if(qty>0&&receipts.get(mint)?.delete(r.signature))costExclusions.push([mint,r.signature])
      }
      Object.assign(patch,{rows,costExclusions,splChecked:0,costs:{},sync,receipts:{},folder:''})
    }
  }
  if(!replacing)for(const chain of Object.keys(indexHosts)){
    const balances=state.holdings[chain]
    if(!balances||changed.includes(chain))continue
    const updated=editedEvmBalances(balances,cfg[chain]?.tokens,next[chain]?.tokens)
    if(updated!==balances){
      patch.holdings??={...state.holdings}
      patch.holdings[chain]=updated
    }
  }
  const currenciesChanged=JSON.stringify(cfg.fiat)!==JSON.stringify(next.fiat)
  patch.currency=currency??(replacing||(currenciesChanged&&!next.fiat.includes(cur))?'':cur)
  if(replacing||currenciesChanged||currency)patch.customCurrencies=!replacing
  const commit=async()=>{
    ++refreshEpoch
    await save(patch,false)
    await call('retain',state.folder)
    if(replacing||changed.includes('solana'))pendingFills.clear()
    if(replacing)concealed=false
    derive()
    if(replacing)desk?.disconnect()
    await allowPrices()
    if(toPie){
      navigate('pie','',true)
      return notify(uiText('已儲存投資組合'))
    }
    if(route().page==='tokens'||route().page==='chain'||route().page==='asset'&&asset(route().id)){
      close()
      render()
    }else navigate('wallet','',true)
    notify(replacing?uiText('已儲存設定。可更新地址餘額或匯入快取。'):uiText('已儲存變更'))
  }
  if(replacing&&personal()){
    return confirmBox(uiText('取代目前錢包？'),uiText('這會移除目前的設定、餘額和交易紀錄，並關閉公開行情。請先備份需要保留的資料。'),uiText('取代並匯入'),commit,'danger')
  }
  if(affected.length){
    return confirmBox(uiText('地址已變更'),uiText('為避免混用不同錢包，將清除 ')+affected.map(k=>names[k]).join('、')+uiText(' 的合計餘額及已移除地址的交易。保留地址的交易進度不變。'),uiText('清除相關快取並儲存'),commit)
  }
  await commit()
}
function walletTokenEditor(entry){
  editWalletToken({sheet,confirmBox,entry,cfg,names,cur,concealed,nativeDetails:state.nativeDetails,raw:state.raw,save:raw=>setRaw(raw)})
}
function editQty(a){
  sheet(uiText('編輯 ')+a.symbol,`<label>${uiText('目前數量')}<input id="quantity" inputmode="decimal" value="${a.qty??''}"></label>`+
    note(uiText('這是本機估值用的餘額，不會修改 YML。未列出的同鏈代幣以 0 計。下次匯入或查詢餘額時將覆蓋。')),uiText('儲存'),async()=>{
      const raw=$('#quantity').value.trim()
      if(!/^\d+(\.\d+)?$/.test(raw)||!known(+raw))throw Error(uiText('請輸入有效數量'))
      const holdings={...state.holdings,[a.chain]:{...state.holdings[a.chain],[a.mint]:+raw}}
      const costs={...state.costs}
      if(a.chain==='solana')delete costs[a.symbol]
      const nativeDetails={...state.nativeDetails}
      if(a.mint==='@native'){
        // Editing SOL invalidates the native breakdown, not the SPL snapshots.
        const {rawBalances,emptyAccounts}=nativeDetails[a.chain]||{}
        if(rawBalances||emptyAccounts)nativeDetails[a.chain]={rawBalances,emptyAccounts}
        else if(nativeDetails[a.chain]?.discovered){
          const {discovered,lastFullScan,recovery}=nativeDetails[a.chain]
          nativeDetails[a.chain]={discovered,lastFullScan,recovery}
        }
        else delete nativeDetails[a.chain]
      }else if(a.chain==='solana'&&+raw!==a.qty&&nativeDetails.solana?.rawBalances){
        const rawBalances={...nativeDetails.solana.rawBalances}
        delete rawBalances[a.mint]
        nativeDetails.solana={...nativeDetails.solana,rawBalances}
      }
      await save({holdings,costs,nativeDetails,...(a.chain==='solana'?{splChecked:0}:{}),dates:{...state.dates,[a.chain]:Date.now()}})
      close()
    })
}
function localFiles(){
  sheet(uiText('匯入本機資料'),actionRow('cache','wallet',uiText('CLI 餘額快取'),'wallet_cache.json')+
    actionRow('trades','history',uiText('加入交易檔'),uiText('CSV、JSON、JSONL · 自動去重'))+
    actionRow('folder','folder',uiText('選擇交易資料夾'),uiText('僅掃描這一層的交易檔案'))+
    (state.folder?actionRow('rescan','refresh',uiText('更新已選資料夾'),uiText('略過大小和修改時間相同的檔案')):'')+
    actionRow('pricefile','market',uiText('匯入價格歷史'),uiText('JSON · 毫秒時間戳與價格'))+
    note(uiText('交易檔僅更新歷史，請搭配同一截止時間的餘額。請選擇裝置上的本機檔案。')))
}
async function scan(folder){
  const list=JSON.parse(await call('list',folder))
  if(!list.length)throw Error(uiText('資料夾內找不到交易檔'))
  const receipts=folder===state.folder?{...state.receipts}:{}
  let rows=state.rows, files=0, added=0
  for(const file of list){
    if(file.stamp&&file.stamp===receipts[file.key])continue
    try{
      const merged=mergeTransactions(await call('file',file.key),cfg,rows)
      rows=merged.rows
      added+=merged.added
    }catch(e){throw Error(short(file.name)+' · '+e.message)}
    receipts[file.key]=file.stamp
    files++
  }
  await save({folder,receipts,rows,review:null})
  await call('retain',folder)
  close()
  notify(`${uiText('讀取')} ${files} ${uiText('檔，略過')} ${list.length-files} ${uiText('檔，加入或更新')} ${added} ${uiText('筆')}`)
}
async function fileAction(key){
  if(key==='rescan'||key==='folder'){
    try{return await scan(key==='rescan'?state.folder:await call('folder'))}
    catch(e){await call('retain',state.folder);throw e}
  }
  const raw=await call('pick')
  if(key==='import')return setRaw(raw,true)
  if(key==='cache'){
    const nativeDetails={...state.nativeDetails},holdings=cliBalances(raw,cfg,nativeDetails),costs=cliCosts(raw)
    const update=async()=>{
      const dates={...state.dates}
      for(const k in holdings)dates[k]=nativeDetails[k].time=Date.now()
      await save({holdings:{...state.holdings,...holdings},dates,nativeDetails,...(holdings.solana?{splChecked:0}:{}),costs:holdings.solana?costs:state.costs})
      close()
      notify(uiText('已匯入 ')+Object.keys(holdings).length+uiText(' 條鏈的餘額'))
    }
    if(Object.keys(holdings).some(k=>state.holdings[k]))return confirmBox(uiText('更新本機餘額？'),uiText('檔案中的鏈將取代相應的本機餘額。請確認是同一組錢包。'),uiText('更新餘額'),update)
    await update()
  }
  if(key==='trades'){
    const {rows,added,skipped}=mergeTransactions(raw,cfg,state.rows)
    await save({rows,review:null})
    close()
    notify(`${uiText('加入或更新')} ${added} ${uiText('筆，略過')} ${skipped} ${uiText('筆')}`)
  }
  if(key==='pricefile'){
    await stopQuotes()
    ++refreshEpoch
    const next=JSON.parse(JSON.stringify(cache))
    const count=mergePriceFile(raw,next)
    await call('prices',JSON.stringify(next))
    cache=next
    if(feed)await indexAccess()
    if(notices.chain)await bulletinAccess('chain')
    if(notices.stock)await bulletinAccess('stock')
    derive();render();close()
    notify(`${uiText('已匯入')} ${count} ${uiText('項價格')}`)
  }
}


function chooseChain(){
  if(!personal())return start()
  const eps=endpoints(cfg)
  const approved=validApprovals(cfg,state.approvals)
  const list=Object.entries(eps).map(([k,url])=>{
    const saved=approved[k]
    const left=k==='solana'&&(!saved||saved.tx)&&Object.values(state.sync).some(v=>!v.complete)
    const ago=state.dates[k]?dt(state.dates[k]):uiText('尚未更新')
    const mode=saved?(saved.orders?uiText(' · 含掛單'):saved.tx?uiText(' · 同步餘額與交易'):uiText(' · 僅更新餘額')):left?uiText(' · 繼續交易同步'):''
    return actionRow('approve','refresh',names[k]+mode,new URL(url).host+' · '+ago,k)
  }).join('')
  sheet(uiText('單鏈同步'),note(uiText('選擇本次要更新的鏈。只會查詢此鏈已確認的節點。'))+
    (list||actionRow('wallet','pen',uiText('設定公開地址與 HTTPS 節點'),uiText('請確認網址與每一個地址格式正確'))))
}
// The launcher event is separate from returning to an existing Activity.
// These switches never grant access or change an in-flight service.
const freshLaunch=window.Luma?.takeLauncherStart?.()??false
const launchSettings={
  launchSync:window.Luma?.launchSync?.()??true,
  launchQuotes:window.Luma?.launchQuotes?.()??true,
  returnQuotes:window.Luma?.returnQuotes?.()??true
}
let showLaunchHint=false
function launchHint(){
  return showLaunchHint?`<aside class="launchHint"><span class="stretch">${esc(launchHintText())}</span>
    ${link('launchSettings',uiText('設定'))}${ib('dismissLaunch','close',uiText('關閉'))}</aside>`:''
}
function dismissLaunch(){
  showLaunchHint=false
  $('.launchHint')?.remove()
}
const watchChains=Object.keys(names)
const balanceFeeds=Object.fromEntries(watchChains.map(chain=>[chain,balanceWatch({
  chain,listen:value=>call(chain+'Listen',value),refresh:flushBalances,
  blockedUntil:()=>isCosmos(chain)?0:state.cooldowns?.[new URL(endpoints(cfg)[chain]).origin]?.until||0,
  paint(){
    for(const row of document.querySelectorAll('.'+chain+'Watch')){
      row.setAttribute('aria-checked',String(state[chain+'Watch']===true))
      row.querySelector('small').textContent=watchHint(chain)
    }
    const totals=$('#rpcTotals')
    if(totals)totals.innerHTML=usageRows()
  }
})]))
let balancesVisible=false
function configureWatches(){
  const grants=personal()&&validApprovals(cfg,state.approvals)
  for(const chain of watchChains){
    const grant=state[chain+'Watch']===true&&grants?.[chain]
    const subscribe=!evmChain(chain)||grant?.discoverTokens||Object.keys(cfg[chain]?.tokens||{}).length>0
    const lastScan=grant?.discoverTokens?state.nativeDetails?.[chain]?.lastFullScan?.at:undefined
    const details=state.nativeDetails?.[chain]
    const options=isCosmos(chain)&&grant?.watchEndpoint?{
      endpoint:grant.watchEndpoint,unlockAt:details?.unlockAt,
      orders:chain==='osmosis'&&grant.orders&&details?.orders?.rows?.some(row=>row.locked>0)
    }:undefined
    const scope=isCosmos(chain)&&!options?'':grant?.scope||''
    balanceFeeds[chain].configure(scope,balancesVisible&&!document.hidden,subscribe,lastScan,options)
  }
}
function cosmosSchedule(chain,live=false){
  const orders=live&&state.approvals?.osmosis?.orders!==true?
    walletText('，未授權掛單查詢','，未授权挂单查询',', order checks off'):
    walletText('，有掛單時每 5 分鐘查一次','，有挂单时每 5 分钟查一次',', open orders every 5 min')
  return walletText('獎勵每 30 分鐘，解綁到期時補查','奖励每 30 分钟，解绑到期时补查','Rewards every 30 min and unbondings at maturity')+
    (chain==='osmosis'?orders:'')
}
function watchHint(chain){
  const feed=balanceFeeds[chain],evm=evmChain(chain)
  const eth=walletText('每 5 分鐘查 ETH','每 5 分钟查 ETH','Check ETH every 5 min')
  const assets=isCosmos(chain)?symbols[chain]:evm?'ERC-20':cfg.include_spl?'SOL + SPL':'SOL'
  switch(feed.phase){
    case 'connecting':return walletText('正在連線至 WebSocket…','正在连接至 WebSocket…','Connecting to WebSocket…')
    case 'live':return assets+' · '+walletText('WebSocket 監聽中','WebSocket 监听中','Listening via WebSocket')+(evm?'\n'+eth:isCosmos(chain)?'\n'+cosmosSchedule(chain,true):'')
    case 'native':return eth+' · '+walletText('未授權 ERC-20 合約','未授权 ERC-20 合约','No ERC-20 contracts approved')
    case 'paused':return walletText('已暫停，回到前景時補查','已暂停，回到前台时补查','Paused until foreground')
    case 'retry':return socketReason(feed.issue)+' · '+walletText('將自動重連','将自动重连','Will reconnect')
    case 'fallback':return socketReason(feed.issue)+' · '+(evm?
      walletText('即時監聽暫停','实时监听暂停','Live updates paused')+' · '+eth:
      walletText('已退回 HTTPS','已退回 HTTPS','Fell back to HTTPS'))
    default:return isCosmos(chain)?'WebSocket · '+cosmosSchedule(chain):evm?walletText('WebSocket 監聽 ERC-20 轉帳','WebSocket 监听 ERC-20 转账','Watch ERC-20 transfers via WebSocket')+'\n'+eth:
      assets+' · '+walletText('WebSocket 監聽，變動、重連或返回時補查餘額',
        'WebSocket 监听，变动、重连或返回时补查余额','Listen over WebSocket. Refresh on changes, reconnect and return.')
  }
}
async function toggleBalanceWatch(chain){
  const key=chain+'Watch',enable=state[key]!==true
  if(enable&&(isCosmos(chain)||!validApprovals(cfg,state.approvals)[chain]))return approve(chain,undefined,undefined,{enableWatch:true})
  await save({[key]:enable},false)
  const job=activeSync?.jobs[0]
  if(!enable&&job?.chain===chain&&job.watchOnly)await call('syncPause',activeSync.id)
}
function flushBalances(){
  if(busy||activeSync||tradeSyncs.size||document.hidden||!balancesVisible)return
  if(!$('#modal').hidden&&!$('#rpcTotals')&&!$('#modal .launchSetting'))return
  // One worker owns the encrypted profile. Drain the oldest due chain first.
  const chain=watchChains.filter(k=>balanceFeeds[k].due).sort((a,b)=>balanceFeeds[a].dueAt-balanceFeeds[b].dueAt)[0]
  if(!chain||!state[chain+'Watch'])return
  const [job]=syncPlan(cfg,state.approvals,chain)
  if(job?.remembered)runAction(()=>sync([{...job,watchOnly:balanceFeeds[chain].due}],[],false,true))
}
function launchSwitches(){
  const row=(key,glyph,label,hint='',checked=launchSettings[key])=>
    `<button class="actionrow launchSetting ${key}" data-action="${key}" role="switch" aria-checked="${checked}">
      <span class="tile">${icon(glyph,20)}</span>
      <span class="stretch">${esc(label)}${hint?'<small>'+esc(hint)+'</small>':''}</span>
      <span class="track" aria-hidden="true"></span></button>`
  const hint=state.online?'':uiText('公開行情')+' · '+uiText('尚未開啟')
  return row('launchSync','refresh',launchLabel())+
    (personal()?watchChains.filter(k=>endpoints(cfg)[k]).map(k=>row(k+'Watch','radio',
      names[k]+' '+walletText('前景即時監聽','前台实时监听','foreground monitoring'),watchHint(k),state[k+'Watch']===true)).join(''):'')+
    row('launchQuotes','market',launchQuotesLabel(),hint)+
    row('returnQuotes','trend',returnQuotesLabel(),hint)
}
async function toggleLaunch(key){
  const next=!launchSettings[key]
  await call(key,next?'on':'off')
  launchSettings[key]=next
  dismissLaunch()
  if(route().page==='notifications')render()
  document.querySelectorAll('.launchSetting[data-action="'+key+'"]').forEach(el=>el.setAttribute('aria-checked',String(next)))
}
function refreshSheet(){
  if(!personal())return start()
  const approved=validApprovals(cfg,state.approvals)
  sheet(uiText('更新資料'),launchSwitches()+actionRow('syncOne','refresh',uiText('單鏈同步'),uiText('選擇要查詢的區塊鏈'))+
    (cfg.include_spl&&endpoints(cfg).solana?actionRow('repairTrades','history',repairTradesLabel(),
      walletText('重新掃描近期交易，補回缺少的明細','重新扫描近期交易，补回缺少的明细','Rescan recent activity for missing trades')):'')+
    (Object.keys(approved).length?actionRow('resetPrompts','shield',uiText('恢復同步提示'),uiText('下次查詢各鏈時重新確認節點與範圍')):'')+
    title(uiText('價格與檔案'))+actionRow('prices','market',uiText('公開行情'),state.online?uiText('開啟中 · 更新價格與圖表'):uiText('尚未開啟'))+
    actionRow('files','folder',uiText('匯入本機資料'),uiText('餘額快取、交易檔、價格歷史'))+
    (state.folder?actionRow('rescan','refresh',uiText('更新交易資料夾')):''))
}
function approvalRow(job){
  const list=owners(cfg,job.chain)
  const mode=job.remembered?uiText('已記住 · ')+(job.orders?uiText('含掛單'):job.discoverTokens?discoverLabel()+' · '+evmSource(job):job.tx?uiText('餘額與交易'):uiText('僅餘額')):uiText('待確認')
  return `<details class="nodeReview"><summary>
    <span class="stretch"><strong>${names[job.chain]}</strong><small>${esc(new URL(job.endpoint).host)} · ${list.length} ${uiText('個地址')}</small></span>
    <small>${mode}</small>${icon('down',17)}</summary>
    <div class="addresses">${list.map(s=>`<small>${esc(short(s))}</small>`).join('')}</div></details>`
}

function singleReview(job){
  const addresses=owners(cfg,job.chain)
  const list=evmChain(job.chain)?[...new Set(addresses.map(s=>s.toLowerCase()))]:addresses
  return `<div class="singleReview"><strong>${esc(new URL(job.endpoint).host)}</strong>
    <small>${list.length} ${uiText('個公開地址')}</small>
    <div class="addresses">${list.map(s=>`<small>${esc(short(s))}</small>`).join('')}</div></div>`
}

const sourceName={live:'已更新公共清單',cache:'下載失敗，沿用上次清單',bundled:'下載失敗，使用內建清單'}

// Fetch before every Solana run, including remembered approvals and retries.
// Closing the sheet while the GET is pending must not start a wallet query.
async function approve(only,retry,inspection,{includeOrders=false,trade,recent=false,configureEvm=false,forceFullScan=false,enableWatch=false}={}){
  if(activeSync)return activeSync.open()
  if(!personal())return start()
  const all=!only
  const primary=(all||only==='solana')&&endpoints(cfg).solana
  const previous=retry?.jobs.find(j=>j.chain==='solana'&&j.phase!=='done')
  const saved=validApprovals(cfg,state.approvals).solana
  let source
  if(primary&&cfg.solanaAuto&&(!retry||previous)){
    sheet(uiText('更新 Solana 節點'),uiText('<progress id="directoryLoading" class="chainMeter" aria-label="更新節點清單"></progress>')+
      note(uiText('正在下載公共主網節點清單，不會傳送地址或交易紀錄。')))
    const loading=$('#directoryLoading')
    const fresh=await refreshDirectory(call,state.solanaDirectory,primary)
    if(!loading.isConnected)return
    source=fresh.source
    if(JSON.stringify(fresh.urls)!==JSON.stringify(state.solanaDirectory)){
      const patch={solanaDirectory:fresh.urls}
      const next=withNodes(parseConfig(state.raw),{...state,...patch})
      patch.approvals=validApprovals(next,state.approvals)
      await save(patch,false)
      cfg=next
      if(!loading.isConnected)return
    }
  }
  const plan=syncPlan(cfg,state.approvals,only)
  if(!plan.length)return refreshSheet()
  const jobs=retry?.jobs||plan
  if(trade)Object.assign(jobs[0],trade)
  const skipped=retry?.skipped||(only?[]:Object.keys(names).filter(k=>cfg[k]?.addresses?.length&&!jobs.some(j=>j.chain===k)))
  if(includeOrders&&only==='osmosis'&&!jobs[0].orders){
    jobs[0].orders=true
    jobs[0].remembered=false
  }
  if(recent){
    if(only!=='solana'||!cfg.include_spl)throw Error(uiText('請確認 Solana 地址並啟用 SPL 查詢'))
    Object.assign(jobs[0],{remembered:false,tx:true,recent:true})
  }
  const socket=enableWatch&&isCosmos(only)&&watchEndpoint(cfg,only)
  if(socket==='')throw Error(walletText('請在錢包設定有效的 WSS 監聽節點。','请在钱包设置有效的 WSS 监听节点。','Enter a valid WSS monitoring endpoint in Wallet.'))
  if(socket||configureEvm&&evmChain(only))jobs[0].remembered=false
  if(forceFullScan&&evmChain(only)){
    const job=jobs[0]
    // Even a one-time scan must get consent if discovery was declined.
    if(!job.discoverTokens)job.remembered=false
    job.discoverTokens=true
    job.forceFullScan=true
  }
  const pending=retry?[]:jobs.filter(j=>!j.remembered)
  const evmPending=pending.filter(job=>evmChain(job.chain))
  const osmo=pending.find(j=>j.chain==='osmosis')
  const solana=jobs.find(j=>j.chain==='solana'&&j.phase!=='done')
  if(solana){
    solana.source=source
    if(previous){
      const next=plan.find(j=>j.chain==='solana')
      if(JSON.stringify(previous.backups)!==JSON.stringify(next.backups)){
        previous.backups=next.backups
        previous.remembered=false
        pending.push(previous)
      }
    }else if(saved&&!solana.remembered&&!recent)solana.tx=saved.tx
  }
  if(inspection){
    if(!solana||!cfg.include_spl)throw Error(uiText('請確認 Solana 地址並啟用 SPL 查詢'))
    Object.assign(solana,{remembered:false,tx:!!inspection.review,reviewing:!!inspection.review,...inspection})
  }
  if(!pending.length&&!inspection)return sync(jobs,skipped,all)
  const sol=cfg.include_spl&&pending.find(j=>j.chain==='solana')
  const backups=solana?.backups||[]
  const fallback=backups.length?`<section class="backupReview"><strong>Solana ${uiText('備援順序')} · ${backups.length} ${uiText('個')}</strong>
    ${source?`<small class="directoryStatus">${uiText(sourceName[source])}</small>`:''}
    <ol>${backups.map(url=>`<li>${esc(new URL(url).host)}</li>`).join('')}</ol>
    ${note(uiText('遇到限流、連線錯誤、持倉缺漏、交易清單查詢失敗或缺少明細時會切換節點。只向已核准的節點查詢。'))}</section>`:''
  const mintNote=solana&&cfg.include_spl&&watchedMints(cfg).size?
    note(uiText('代幣清單缺漏時，會用原始帳戶資料核對。節點可能收到公開代幣帳戶地址及待查的 mint 識別碼。')):''
  const stakeNote=solana&&cfg.include_sol_stake?note(uiText('SOL 質押查詢包含質押帳戶公開地址及上期獎勵。')):''
  const evmNote=!evmPending.length?'':note(walletText(
    '首次和滿 24 小時後的第一次同步會完整掃描行情目錄，增加 RPC 用量。平常只更新 ETH 和已持有的代幣。關閉偵測後只查 ETH 和自訂合約。',
    '首次和满 24 小时后的第一次同步会完整扫描行情目录，增加 RPC 用量。平时只更新 ETH 和已持有的代币。关闭检测后只查 ETH 和自定义合约。',
    'The first sync and the first sync after 24 hours scan the full market directory, increasing RPC usage. Other syncs refresh ETH and held tokens. Turn off discovery for ETH and configured contracts only.'))+
    evmPending.map(({chain,discoverTokens,blockscout})=>
      `<section class="evmConsent"><label class="check"><input id="discover-${chain}" type="checkbox" ${discoverTokens?'checked':''}>${names[chain]} · ${discoverLabel()}</label>`+
      `<label class="check"><input id="blockscout-${chain}" type="checkbox" ${blockscout?'checked':''} ${discoverTokens?'':'disabled'}>${walletText(
        'Blockscout 補查（選用）','Blockscout 补查（可选）','Blockscout lookup (optional)')}</label>`+
      note(walletText('補查目錄外代幣時，IP 和該鏈的公開地址會傳給 ','补查目录外代币时，IP 和该链的公开地址会发送给 ',
        'If selected, your IP and public addresses on this chain go to ')+indexHosts[chain])+'</section>').join('')
  if(inspection){
    const review=inspection.review
    return sheet(review?uiText('核對這筆交易'):uiText('核對 Solana 持倉'),
      note(review?uiText('只向節點查詢這筆交易的公開簽章。比對結果存於本機，套用前會再次確認。'):
        uiText('查詢所有已設定的 Solana 地址，核對 SPL 與 Token-2022 帳戶，並逐項確認清單缺少的代幣。這次不下載交易紀錄。'))+
      (review?note(esc(short(review.signature))+' · '+esc(new URL(solana.endpoint).host)):singleReview(solana)+stakeNote+mintNote)+fallback,
      uiText('開始核對'),()=>sync(jobs,skipped,false))
  }
  const startLabel=forceFullScan?fullScanLabel():recent?repairTradesLabel():all?uiText('同步 ')+jobs.length+uiText(' 條鏈'):uiText('同步 ')+names[only]
  sheet(recent?repairTradesLabel():all?uiText('同步全部鏈'):uiText('單鏈同步 · ')+names[only],
    note(uiText('各節點會收到你的 IP、該鏈的公開地址及查詢所需的代幣合約、帳戶或交易簽章。請確認你信任這些節點。'))+
    (all?jobs.map(approvalRow).join('')+skippedNote(skipped):singleReview(jobs[0]))+stakeNote+mintNote+evmNote+fallback+
    (recent?repairOptions():
    sol?`<label class="check"><input id="tx" type="checkbox" ${sol.tx?'checked':''}>${uiText('同步')} Solana SPL ${uiText('交易紀錄')}</label>`+
      note(uiText('自動分批讀取，個別失敗的明細會稍後補查。')):'')+
    (osmo?`<label class="check"><input id="syncOrders" type="checkbox" ${osmo.orders?'checked':''}>${uiText('查詢 Osmosis 限價單')}</label>`+
      note(uiText('sqs.osmosis.zone 會收到 Osmosis 公開地址。osmosis-rest.publicnode.com 只會收到訂單簿合約地址，用於查詢費率。取消勾選時，這次同步的持倉不含掛單與待領成交。')):'')+
    (enableWatch?note(socket?'<b>WebSocket · '+esc(new URL(socket).host)+'</b><br>'+walletText(
      '前景監聽會記住授權。此節點會收到你的 IP 與公開地址。變動、重連或回到前景時會透過 HTTPS 補查。',
      '前台监听会记住授权。此节点会收到你的 IP 与公开地址。变动、重连或回到前台时会通过 HTTPS 补查。',
      'Monitoring saves this permission. This node receives your IP and public addresses. HTTPS refreshes on changes, reconnect and return. ')+cosmosSchedule(only):
      evmChain(only)?walletText(
      '前景監聽需記住這次授權。節點會收到已授權地址的 ERC-20 轉帳篩選條件。轉帳時核對餘額，每 5 分鐘查 ETH，重連或回到前景時補查。',
      '前台监听需记住本次授权。节点会收到已授权地址的 ERC-20 转账筛选条件。转账时核对余额，每 5 分钟查 ETH，重连或回到前台时补查。',
      'Monitoring requires saved permission. The node receives ERC-20 transfer filters for approved addresses. Check balances on transfers, ETH every 5 minutes and catch up on reconnect or return.'):
      walletText('前景監聽需記住這次授權。將透過 WebSocket 訂閱主節點，回到前景、重連或變動時以 HTTPS 補查餘額。',
      '前台监听需记住本次授权。将通过 WebSocket 订阅主节点，回到前台、重连或变动时以 HTTPS 补查余额。',
      'Monitoring requires saved permission. Subscribe to the primary node via WebSocket and refresh balances via HTTPS on return, reconnect or change.')):'')+
    `<label class="check"><input id="remember" type="checkbox" ${enableWatch?'checked disabled':''}>${recent?walletText(
      '記住節點，允許自動同步餘額和全部 SPL 交易紀錄','记住节点，允许自动同步余额和全部 SPL 交易记录',
      'Remember these nodes and allow automatic balance and full SPL history sync'):
      uiText('下次同步')+(all?uiText('這些鏈'):uiText('此鏈'))+uiText('時不再提示')}</label>`+
    note(uiText('暫時性錯誤會自動續查，可隨時暫停。若 Android 重新交付本次工作，會依原授權接續。可在「更新資料」恢復提示。')),startLabel,async()=>{
      if(recent){
        const ids=solscanSignatures($('#repairLinks').value)
        if(!ids)throw Error(walletText('請貼上完整的 Solscan 主網交易連結，每行一筆，最多 10 筆。',
          '请粘贴完整的 Solscan 主网交易链接，每行一笔，最多 10 笔。','Enter up to 10 full Solscan mainnet transaction links, one per line.'))
        if(ids.length)sol.tradeSignatures=ids
        else delete sol.tradeSignatures
      }else if(sol)sol.tx=$('#tx').checked
      if(osmo)osmo.orders=$('#syncOrders').checked
      for(const job of evmPending){
        job.discoverTokens=$('#discover-'+job.chain).checked
        job.blockscout=job.discoverTokens&&$('#blockscout-'+job.chain).checked
      }
      const approvals={...state.approvals}
      if($('#remember').checked){
        for(const {chain,endpoint,tx,orders,discoverTokens,blockscout} of pending){
          approvals[chain]={scope:permissionScope(cfg,chain,endpoint,tx,orders,discoverTokens,blockscout),tx,
            ...(socket?{watchEndpoint:socket}:{}),...(chain==='osmosis'?{orders}:{}),...(evmChain(chain)?{discoverTokens,blockscout}:{})}
        }
        await save({approvals,...(enableWatch?{[only+'Watch']:true}:{})},false)
        for(const job of pending)job.remembered=true
      }else if(configureEvm){
        delete approvals[only]
        await save({approvals},false)
      }
      return sync(jobs,skipped,all)
    })
  for(const {chain} of evmPending){
    const scan=$('#discover-'+chain),extra=$('#blockscout-'+chain)
    if(forceFullScan)scan.disabled=true
    scan.onchange=()=>{
      extra.disabled=!scan.checked
      if(extra.disabled)extra.checked=false
    }
  }
  $('#remember').onchange=e=>$('#modal .primary').textContent=e.target.checked?(all?uiText('記住並同步'):uiText('記住並查詢')):startLabel
  if(recent)$('#repairLinks').oninput=()=>{$('#error').hidden=true}
}

function skippedNote(skipped){
  return skipped.length?note(uiText('略過 ')+skipped.map(k=>names[k]).join('、')+uiText('。請在「錢包」確認地址及 HTTPS 節點。')):''
}

const syncReasons={
  startup:'Android 無法啟動背景服務。請回到 App 再試。',
  timeout:'已達 Android 背景同步時限。請回到 App 重新開始。',
  service:'Android 已關閉同步服務，未提供進一步原因。',
  memory:'Android 因記憶體不足回收了 App。',
  unresponsive:'Android 回報 App 沒有回應。',
  crash:'Android 回報 App 發生當機。',
  stopped:'Android 回報 App 已被使用者關閉。',
  terminated:'Android 回報 App 程序已被終止。',
  resources:'Android 因資源用量過高關閉了 App。',
  interrupted:'上次同步沒有收到結束訊號。程序可能已被關閉，無法確認原因。',
  plan:'無法讀取本次同步設定。請重新選擇要查詢的鏈。',
  read:'無法讀取加密資料。請確認裝置可用空間和金鑰狀態。',
  config:'無法載入錢包設定。請檢查 YML 格式。',
  scope:'目前錢包設定與授權範圍不同。請重新確認節點及地址。',
  runtime:'無法載入 Android WebView，請檢查系統 WebView 版本。',
  worker:'同步程式執行時發生錯誤。請從上次儲存的位置再試。',
  renderer:'WebView 執行元件已停止',stalled:'同步程式超過兩分鐘沒有回應',
  process:'Android 已重新交付背景工作'
}
function recoveryText(snapshot){
  const reason=uiText(syncReasons[snapshot.recovery])
  if(!reason)return ''
  if(snapshot.resumeAt){
    const seconds=Math.max(0,Math.ceil((snapshot.resumeAt-Date.now())/1000))
    return reason+' · '+seconds+uiText(' 秒後自動恢復')
  }
  return reason+uiText(' · 已恢復 ')+snapshot.recoveries+uiText(' 次')
}
const usageTitle=()=>walletText('RPC 用量','RPC 用量','RPC usage')
const requestsLabel=()=>walletText('本次請求','本次请求','Requests')
const retriesLabel=()=>walletText('重試','重试','Retries')
const todayLabel=()=>walletText('今日累計','今日累计','Today')
const usageNumber=n=>Number.isSafeInteger(n)&&n>=0?n.toLocaleString(locale):'0'
const dailyRequests=usage=>usage?.day===localDay()?usage.today:0
function usageSummary(usage){
  if(!usage)return ''
  return 'RPC · '+requestsLabel()+' '+usageNumber(usage.requests)+' · '+retriesLabel()+' '+usageNumber(usage.retries)+
    ' · '+todayLabel()+' '+usageNumber(dailyRequests(usage))
}
function socketReason(code){
  if(typeof code==='string'&&/^HTTP_[1-5]\d\d$/.test(code)){
    const status=code.slice(5)
    return (status==='429'?walletText('節點限流','节点限流','Rate limited'):
      walletText('節點未接受 WebSocket 連線','节点未接受 WebSocket 连接','WebSocket upgrade declined'))+' (HTTP '+status+')'
  }
  switch(code){
    case 'CONNECT':return walletText('無法連上節點','无法连上节点','Could not connect to the node')
    case 'CLOSED':return walletText('WebSocket 連線中斷','WebSocket 连接中断','WebSocket disconnected')
    case 'TIMEOUT':return walletText('WebSocket 逾時','WebSocket 超时','WebSocket timed out')
    case 'TLS':return walletText('TLS 連線失敗','TLS 连接失败','TLS connection failed')
    case 'DNS':return walletText('無法解析節點網域','无法解析节点域名','DNS lookup failed')
    case 'CHAIN':return walletText('節點回覆的網路不符','节点回复的网络不符','Wrong network reported by node')
    case 'METHOD':return walletText('節點不支援此 WebSocket 方法','节点不支持此 WebSocket 方法','RPC method unavailable over WebSocket')
    case 'ENDPOINT':return walletText('節點網址無法用於 WebSocket','节点网址无法用于 WebSocket','Endpoint incompatible with WebSocket')
    case 'INVALID':return walletText('WebSocket 回覆格式或編號不符','WebSocket 回复格式或编号不符','Invalid WebSocket response or ID')
    case 'LIMITED':return walletText('節點限制訂閱頻率','节点限制订阅频率','Subscription rate limited')
    case 'REJECTED':return walletText('節點拒絕訂閱','节点拒绝订阅','Subscription rejected')
    case 'SYNCING':return walletText('節點還在同步區塊','节点还在同步区块','Node is catching up')
    case 'PENDING':return walletText('未收到有效的最終確認','未收到有效的最终确认','No matching final confirmation')
    default:return walletText('WebSocket 無法使用','WebSocket 无法使用','WebSocket unavailable')
  }
}
function transportSummary(usage,stamp=''){
  const ws=usage?.WSS,https=usage?.HTTPS
  const badge=(name,count,kind)=>Number.isSafeInteger(count)&&count>0?
    '<span class="rpcVia '+kind+'">'+name+(ws&&https?' × '+usageNumber(count):'')+'</span>':''
  let modes=badge('WebSocket',ws,'ws')+badge('HTTPS',https,'https')
  const fallback=usage?.fallback,issue=fallback||usage?.socketIssue
  if(!modes&&!issue){
    if(usage?.requests===0&&stamp)return stamp
    if(!usage?.requests&&!stamp)return ''
    modes='<small>'+walletText('未記錄連線方式','未记录连接方式','Connection not recorded')+'</small>'
  }
  const reason=issue?socketReason(issue):''
  const detail=fallback?walletText('已退回 HTTPS','已退回 HTTPS','Fell back to HTTPS')+' · '+reason:
    reason&&!reason.includes('WebSocket')?'WebSocket · '+reason:reason
  return modes+stamp+(detail?'<small class="rpcReason">'+esc(detail)+'</small>':'')
}
function usageRows(){
  const data={...state.rpcUsage}
  for(const job of activeSync?.jobs||[])if(job.usage)data[job.chain]=job.usage
  const nodes=endpoints(cfg)
  return Object.keys(names).filter(k=>nodes[k]||data[k]).map(k=>{
    const u=data[k]
    const stamp=u?.at?'<small class="rpcTime">'+esc(dt(u.at))+'</small>':''
    const transport=(transportSummary(u,stamp)||'<small>'+uiText('尚無同步紀錄')+'</small>')+
      (balanceFeeds[k]&&state[k+'Watch']&&(evmChain(k)||!u?.fallback||balanceFeeds[k].phase!=='fallback')?
        '<small class="rpcReason">'+esc(watchHint(k).replace('\n',' · '))+'</small>':'')
    return '<tr data-chain="'+k+'"><th scope="row" id="usage-'+k+'">'+names[k]+'</th><td>'+usageNumber(u?.requests)+
      '</td><td>'+usageNumber(u?.retries)+'</td><td>'+usageNumber(dailyRequests(u))+'</td></tr>'+
      '<tr data-transport="'+k+'"><td colspan="4" headers="usage-'+k+'"><div class="rpcTransport">'+transport+'</div></td></tr>'
  }).join('')||'<tr><td colspan="4">'+uiText('尚無同步紀錄')+'</td></tr>'
}
function usageSheet(){
  sheet(usageTitle(),'<table class="rpcTable"><thead><tr><th>'+walletText('區塊鏈','区块链','Chain')+
    '</th><th>'+requestsLabel()+'</th><th>'+retriesLabel()+'</th><th>'+todayLabel()+'</th></tr></thead>'+
    '<tbody id="rpcTotals"></tbody></table>'+
    note(walletText('本次為各鏈最近一次同步，請求次數已包含重試。今日累計在手機當地時間午夜歸零。',
      '本次为各链最近一次同步，请求次数已包含重试。今日累计在手机当地时间午夜归零。',
      'Requests include retries in each chain’s latest sync. Daily totals reset at local midnight.'))+
    note(walletText('只計同步時送出的 RPC 和 LCD 請求，每個批次算一次。不含行情、交易下單、Blockscout 和 SQS。',
      '只计同步时发出的 RPC 和 LCD 请求，每个批次算一次。不含行情、交易下单、Blockscout 和 SQS。',
      'Sync RPC and LCD requests only. Each batch counts once. Excludes quotes, trading, Blockscout and SQS.')))
  function refresh(){
    const table=$('#rpcTotals')
    if(!table)return
    table.innerHTML=usageRows()
    const midnight=new Date()
    midnight.setHours(24,0,0,0)
    usageTimer=setTimeout(refresh,Math.max(100,midnight-Date.now()))
  }
  refresh()
}
function syncEvents(job){
  if(!job.events?.length)return ''
  function line(e){
    const cause=({quota:uiText('限流 429'),missing:uiText('節點沒有這筆明細'),verification:uiText('主網驗證失敗'),
      offline:uiText('網路中斷或逾時'),connection:uiText('連線或驗證失敗'),format:uiText('回應格式錯誤'),
      rpc:e.code===-32015&&e.method==='getTransaction'?uiText('交易版本不相容（-32015）'):
        uiText('RPC 錯誤')+(e.code!=null?' '+e.code:''),http:'HTTP '+e.code})[e.kind]||uiText('節點暫時無法使用')
    const when=new Date(e.at).toLocaleTimeString(locale,{hour12:false})
    return `<li><b>${esc(cause)}${e.count>1?' × '+e.count:''}</b> · ${esc(when)}
      <small>${e.node?uiText('備援 ')+e.node:uiText('主節點')} · ${esc(e.method)}</small></li>`
  }
  const events=[...job.events].reverse()
  return `<details class="syncEvents"><summary>${uiText('節點事件')} ${job.issueCount} ${uiText('次')} · ${uiText('查看原因')}</summary>
    <ol>${events.map(line).join('')}</ol>
    ${events.some(e=>e.method==='getTransaction'&&e.code===-32015)?
      uiText('<small>支援至 v1。若備援節點也持續查不到，可新增支援新版交易且保留完整歷史的 Solana 節點。</small>'):''}
    <small>${uiText('保留最近 6 組事件，僅存於本機')}</small></details>`
}
function reportBody(snapshot,jobs){
  const reason=uiText(syncReasons[snapshot.reason]||syncReasons.interrupted)
  const recovery=recoveryText(snapshot)
  const head=(snapshot.failed?note(reason+uiText(' 已寫入的進度會保留。')):'')+
    (recovery?note(recovery):'')+(snapshot.reportFailed?note(uiText('無法儲存同步紀錄，請檢查裝置可用空間。')):'')
  return head+jobs.map(job=>{
    if(job.phase==='done'||job.phase==='failed'||job.phase==='partial')return syncLine(job)
    return syncLine({...job,phase:snapshot.paused?'paused':'failed',wait:null,
      error:{message:uiText('上次查詢未完成，請查看中斷原因。')}})
  }).join('')+(jobs.some(j=>j.reviewing&&j.phase==='done')&&state.review?
    actionRow('reviewResult','search',uiText('查看交易比對'),uiText('逐一查看各地址的代幣變化')):'')
}
async function recentReport(restore=false){
  if(activeSync)return restore?undefined:activeSync.open()
  const data=await call('syncLast')
  if(activeSync||!data)return restore?undefined:notify(uiText('尚無同步紀錄'))
  const snapshot=JSON.parse(data)
  const plan=JSON.parse(snapshot.plan)
  const jobs=plan.jobs.filter(j=>Object.keys(names).includes(j.chain))
  const skipped=(plan.skipped||[]).filter(k=>Object.keys(names).includes(k))
  if(!jobs.length)return restore?undefined:notify(uiText('尚無同步紀錄'))
  if(!snapshot.finished&&!snapshot.paused){
    snapshot.failed=true
    snapshot.reason=snapshot.reason||'interrupted'
    if(restore)call('syncWatch','restore:'+snapshot.id).then(data=>{
      if(!data||activeSync)return
      const current=JSON.parse(data)
      if(current.id===snapshot.id)return followSync(current,!!$(uiText('#modal [aria-label="最近同步紀錄"]')))
    }).catch(fail)
  }
  const left=jobs.filter(j=>j.phase!=='done')
  const incomplete=snapshot.failed||left.length>0
  const show=()=>sheet(uiText('最近同步紀錄'),note(uiText('最後更新 ')+dt(snapshot.updated))+
    reportBody(snapshot,jobs)+skippedNote(skipped),incomplete&&!jobs[0].reviewing?uiText('重新確認並接續'):'',
    ()=>jobs[0].recent?repairTrades():approve(left.length===1?left[0].chain:undefined,undefined,jobs[0].recheck?{recheck:true}:undefined))
  if(!restore)return show()
  if(incomplete&&!snapshot.paused){
    syncResult={show,label:()=>uiText('上次同步未完成 · 查看原因')}
    showDock(true)
  }
}

function jobDetail(job){
  if(job.needsApproval)return uiText('請重新確認節點與同步範圍')
  const {wait,phase,error,tx,added,pending,balancesSaved}=job
  if(wait){
    const seconds=Math.max(0,Math.ceil((wait.until-Date.now())/1000))
    if(wait.status==='history'){
      const next=job.nodeIndex?uiText('備援 ')+job.nodeIndex:uiText('主節點')
      return `${uiText('交易清單暫時無法取得')} · ${seconds} ${uiText('秒後從')}${next}${uiText('接續同一頁')}`
    }
    if(wait.status==='details')return `${uiText('尚缺')} ${wait.pending} ${uiText('筆交易明細')} · ${seconds} ${uiText('秒後自動補查')}`
    const reason=wait.status===429?uiText('節點限流（429）'):wait.status==='rpc'?uiText('節點回應異常'):
      wait.status>0?'HTTP '+wait.status:uiText('暫時無法連線')
    if(wait.status===429&&job.backups?.length){
      const next=job.nodeIndex?uiText('備援 ')+job.nodeIndex:uiText('主節點')
      return `429 ${uiText('限流')} · ${uiText('可用節點均在冷卻')}，${seconds} ${uiText('秒後從')}${next}${uiText('繼續')}`
    }
    const progress=phase==='transactions'&&pending!=null?uiText('新增 ')+added+uiText(' 筆 · '):''
    return progress+reason+' · '+seconds+uiText(' 秒後自動重試')+(wait.retry?uiText('（第 ')+wait.retry+uiText(' 次）'):'')
  }
  const saved=balancesSaved?uiText('餘額已更新，交易待續。'):''
  if(job.reviewing){
    if(phase==='done')return job.different?uiText('鏈上與本機紀錄不同，請查看比對'):uiText('交易數量與鏈上紀錄一致')
    if(phase==='transactions'||phase==='balances')return uiText('正在核對這筆交易的代幣變化…')
  }
  switch(phase){
    case 'balances':return job.progress?.stage==='catalog'?walletText('節點分批核對行情合約中…','节点正在分批核对行情合约…','Checking market contracts through your node…'):
      job.progress?.stage==='orders'?uiText('查詢掛單與成交待領金額…'):uiText('查詢餘額中…')
    case 'transactions':
      if(job.repairing)return `${uiText('自動補查交易明細')} · ${uiText('待查')} ${pending} ${uiText('筆')}`
      if(job.deferred)return `${uiText('繼續查詢其他交易')} · ${uiText('稍後補查')} ${job.deferred} ${uiText('筆')}`
      if(pending==null||!pending&&job.progress?.more)return uiText('正在掃描交易紀錄…')
      return `${uiText('新增')} ${added} ${uiText('筆')} · ${uiText('待查')} ${pending} ${uiText('筆')}`+(job.progress?.more?uiText(' · 尚有紀錄待掃描'):'')
    case 'done':return job.orders?uiText('已更新餘額與掛單'):(job.recheck?uiText('已核對持倉'):uiText('已更新餘額'))+(tx?uiText(' · 新增 ')+added+uiText(' 筆交易'):'')
    case 'partial':return `${uiText('新增')} ${added} ${uiText('筆交易')} · ${uiText('尚缺')} ${pending} ${uiText('筆明細，已保留待查')}`
    case 'paused':return saved+uiText('已暫停，保留進度')
    case 'failed':{
      const message=error instanceof SyntaxError||error instanceof TypeError?uiText('節點回傳資料格式有誤'):uiText(error.message||'操作失敗')
      const at=error.retryAt>Date.now()?new Date(error.retryAt).toLocaleTimeString(locale,{hour12:false}):''
      const retried=error.retries?uiText(' · 已重試 ')+error.retries+uiText(' 次'):''
      return (job.progress?.stage==='orders'?uiText('掛單未更新 · '):'')+saved+message+retried+(at?' · '+at+uiText(' 後可重試'):'')
    }
    default:return uiText('等待同步')
  }
}

function chainProgress(job){
  if(job.needsApproval)return {label:uiText('略過'),max:1,value:0}
  const {phase,progress}=job
  const {stage,current=0,total=0,more=false}=progress||{}
  if(phase==='done')return {label:uiText('完成'),max:total||1,value:total||1}
  const running=phase==='transactions'||phase==='balances'
  const unknown=!total||more&&current===total
  const label=total?`${stage==='transactions'?uiText('明細'):stage==='orders'?uiText('掛單'):uiText('餘額')} ${current} / ${total}${more?'+':''}`:
    phase==='transactions'?uiText('掃描中'):''
  return {label,max:total||1,value:unknown&&running?null:unknown?0:current}
}
function repairSummary({audit,recent,phase}){
  if(!recent||audit?.stocks==null||phase!=='done')return ''
  const count=audit.addresses||0
  const text=walletText(`批次核對 ${count} 個帳戶 · 查到 ${audit.stocks} 檔 xStocks 有餘額`,
    `批量核对 ${count} 个账户 · 查到 ${audit.stocks} 档 xStocks 有余额`,
    `Checked ${count} accounts in batches · ${audit.stocks} xStocks with balances`)
  const hint=walletText('請確認追蹤的 Solana 地址與成交錢包相同，或更換節點再查。','请确认跟踪的 Solana 地址与成交钱包相同，或更换节点再查。',
    'Check that the tracked Solana address matches your trading wallet or try a different node.')
  const receipts=walletText('補齊已有交易的收款','补齐已有交易的收款','Receipts added to existing trades')
  const countMissing=audit.missingHistory
  const history=countMissing?walletText(`其中 ${countMissing} 檔尚無收款明細，請改用保留較久交易紀錄的節點。`,
    `其中 ${countMissing} 档尚无收款明细，请改用保留较久交易记录的节点。`,
    `${countMissing} lack receipt history. Try a node with longer transaction history.`):
    walletText('這些股票都有收款紀錄。','这些股票都有收款记录。','Each of these stocks has a recorded receipt.')
  return `<small>${esc(text)}</small>`+(audit.receipts?`<small>${receipts} · ${audit.receipts}</small>`:'')+
    `<small>${esc(audit.stocks?history:hint)}</small>`
}
function syncLine(job){
  const {phase,warnings=[],wait,chain}=job
  const state=job.needsApproval?'paused':wait?'waiting':phase
  const glyph=({done:'check',failed:'info',partial:'history',paused:'history',waiting:'history',queued:'more'})[state]||'refresh'
  const {label,max,value}=chainProgress(job)
  const where=job.nodeIndex?uiText('備援 ')+job.nodeIndex:uiText('主節點')
  const changed=job.switches?` <span class="switchCount">${uiText('已切換')} ${job.switches} ${uiText('次')}</span>`:''
  const node=job.activeHost?`<small class="syncHost">${wait?uiText('接續'):''}${where} · ${esc(job.activeHost)}${changed}</small>`:''
  const source=job.source&&job.source!=='live'?`<small>${uiText(sourceName[job.source])}</small>`:''
  const pages=job.pageRetries?`<small>${uiText('交易清單重查')} ${job.pageRetries} ${uiText('次')}</small>`:''
  const unavailable=job.unavailable?`<small>${uiText('略過')} ${job.unavailable} ${uiText('個未通過主網驗證的備援')}</small>`:''
  return `<div class="syncLine ${state}" data-chain="${chain}"><span class="tile">${icon(glyph,19)}</span>
    <div class="stretch"><div class="chainHeading"><strong>${names[chain]}</strong><span>${label}</span></div>
    <progress class="chainMeter" aria-label="${names[chain]} ${uiText('同步進度')}" max="${max}" ${value==null?'':'value="'+value+'"'}></progress>
    <small class="jobDetail">${esc(jobDetail(job))}</small>${node||changed}${pages}${source}${unavailable}${syncEvents(job)}
    <small class="rpcCounts">${usageSummary(job.usage)}</small>
    <div class="rpcTransport">${transportSummary(job.usage)}</div>
    ${job.scanMode?'<small>'+(job.scanMode==='full'?walletText('完整掃描','完整扫描','Full scan'):walletText('僅更新持倉','仅更新持仓','Holdings only'))+'</small>':''}
    ${job.catalogSummary?'<small>'+esc(uiText(job.catalogSummary))+'</small>':''}
    ${job.alternateIndex?'<small>'+walletText('已改用 Blockscout 完整清單','已改用 Blockscout 完整清单','Recovered via the full Blockscout list')+'</small>':''}
    ${job.detected!=null?`<small>ERC-20 · ${walletText('自動偵測','自动检测','Detected')} ${job.detected} · ${walletText('疑似垃圾代幣','疑似垃圾代币','Possible spam')} ${job.filtered}</small>`:''}
    ${job.audit?.recovered?`<small>${uiText('已補回')} ${job.audit.recovered} ${uiText('項代幣持倉')}</small>`:''}
    ${repairSummary(job)}${linkReport(job.linkResults)}${warnings.map(w=>`<small>${esc(uiText(w))}</small>`).join('')}</div></div>`
}

// Keep the same progress element across individual details so the bar moves
// smoothly and the status icon doesn't restart its animation on each tick.
function updateMeter(row,job){
  const {label,max,value}=chainProgress(job)
  row.querySelector('.chainHeading span').textContent=label
  const bar=row.querySelector('progress')
  bar.max=max
  if(value==null)bar.removeAttribute('value')
  else bar.value=value
  row.querySelector('.jobDetail').textContent=jobDetail(job)
  row.querySelector('.rpcCounts').textContent=usageSummary(job.usage)
  row.querySelector('.rpcTransport').innerHTML=transportSummary(job.usage)
}

function clearDock(){
  syncResult=null
  $('#syncDock').hidden=true
  document.body.classList.remove('hasSync')
}
function showDock(result=false){
  const dock=$('#syncDock')
  dock.innerHTML=btn('syncShow',icon(result?'history':'refresh',19)+
    '<span class="stretch"><span id="dockLabel"></span>'+
    (result?'':'<progress class="chainMeter" aria-hidden="true"></progress>')+
    '</span>'+icon('down',18),'','dockOpen')+
    (result?ib('dismissResult','close',uiText('關閉同步結果')):'')
  if(result)$('#dockLabel').textContent=syncResult.label()
  dock.hidden=false
  document.body.classList.add('hasSync')
}
function paintDock(jobs,all,count,paused){
  const job=jobs.find(j=>['transactions','balances'].includes(j.phase)&&!j.wait)||
    jobs.find(j=>j.wait)||jobs.find(j=>j.phase==='queued')||jobs[jobs.length-1]
  const {label,max,value}=chainProgress(job)
  const total=all?` · ${count}/${jobs.length} ${uiText('鏈')}`:''
  const stage=job.wait?.status==='details'?uiText('等待補查明細'):job.wait?.status==='history'?uiText('等待續查交易清單'):job.wait?uiText('等待重試'):job.repairing?uiText('補查中'):label||uiText('同步中')
  const text=paused?uiText('正在暫停…'):`${names[job.chain]} · ${stage}${total}`
  if($('#dockLabel').textContent!==text)$('#dockLabel').textContent=text
  const meter=$('#syncDock progress')
  meter.max=max
  if(value==null)meter.removeAttribute('value')
  else meter.value=value
}

// A service already reading balances may have passed the trade's block.
// Keep one fresh request per chain and recheck the profile when it can run.
const tradeSyncs=new Map()
const pendingFills=new Map()
function onTradeConfirmed(chain,account,slot,finalized,signature,contextSlot){
  if(!personal()||!owners(cfg,chain).includes(account)){
    if(chain==='solana')return walletText('簽署地址尚未追蹤。請在「錢包」加入此公開地址，再同步 SPL 交易紀錄。',
      '签名地址尚未跟踪。请在“钱包”加入此公开地址，再同步 SPL 交易记录。',
      'The signing account is not tracked. Add its public address in Wallet and sync SPL history.')
    return
  }
  const trade=tradeSyncs.get(chain)?.trade||{}
  if(chain==='solana'){
    if(!finalized)trade.tradeAt=Date.now()
    if(typeof slot==='string'&&/^\d+$/.test(slot))slot=Number(slot)
    // A notification is a lower bound for fresh balances, never the
    // execution slot stored with the signature in the history queue.
    for(const floor of [slot,contextSlot])
      if(Number.isSafeInteger(floor)&&floor>(trade.minContextSlot||0))trade.minContextSlot=floor
    if(cfg.include_spl&&solSignature(signature)){
      pendingFills.set(account+':'+signature,{account,signature,slot})
    }
  }
  tradeSyncs.set(chain,{account,trade})
  flushTradeSyncs()
  if(chain!=='solana')return
  if(!cfg.include_spl)return walletText('請在「錢包 → Solana」開啟「查詢 SPL 代幣與股票交易」。',
    '请在“钱包 → Solana”开启“查询 SPL 代币与股票交易”。','Enable SPL tokens and stock trades in Wallet → Solana.')
  const saved=validApprovals(cfg,state.approvals).solana
  if(!saved)return walletText('請確認 Solana 同步並勾選「同步 Solana SPL 交易紀錄」。',
    '请确认 Solana 同步并勾选“同步 Solana SPL 交易记录”。','Approve Solana sync with SPL transaction history enabled.')
  if(!saved.tx)return walletText('目前只自動更新餘額。請到代幣頁點「補查 Solana 交易」。',
    '目前只自动更新余额。请到代币页点“补查 Solana 交易”。','Only balances sync automatically. Tap Recover Solana trades on the token page.')
  return walletText('已排入同步。鏈上最終確認後，可在代幣頁查看交易紀錄。',
    '已排入同步。链上最终确认后，可在代币页查看交易记录。','Sync queued. Check the token page for trades after finalization.')
}

function flushTradeSyncs(){
  if(!tradeSyncs.size||busy||activeSync||!$('#modal').hidden)return
  const [chain,{account,trade}]=tradeSyncs.entries().next().value
  tradeSyncs.delete(chain)
  runAction(()=>{
    if(!personal()||!owners(cfg,chain).includes(account))return
    const [job]=syncPlan(cfg,state.approvals,chain)
    if(!job)return
    if(job.remembered)return sync([{...job,...trade}],[],false,true)
    offerTradeSync(chain,trade)
  })
}
// Never use a signing grant as RPC consent or cover the transaction receipt.
function offerTradeSync(chain,{tradeAt,minContextSlot}){
  syncResult={label:()=>uiText('同步 ')+names[chain]+' · '+uiText('待確認'),
    show:()=>runAction(()=>approve(chain,undefined,undefined,{trade:{tradeAt,minContextSlot}}))}
  showDock(true)
}

async function sync(jobs,skipped,all,automatic=false){
  if(activeSync)return activeSync.open()
  // Keep signatures out of job snapshots, status reports and balance-only
  // requests. Save before handing profile ownership to the Android worker.
  if(pendingFills.size&&jobs.some(j=>j.chain==='solana'&&j.tx&&!j.watchOnly&&!j.reviewing&&!j.tradeSignatures&&j.phase!=='done')){
    const fills=new Map(pendingFills)
    await save({sync:queueTradeDetails(cfg,state,[...fills.values()])},false)
    for(const [key,fill] of fills)if(pendingFills.get(key)===fill)pendingFills.delete(key)
  }
  // A startup/manual sync can consume the matching initial snapshot. A
  // different one-off authorization must not inherit pending wallet filters.
  const watched=jobs.filter(j=>balanceFeeds[j.chain]&&state[j.chain+'Watch']&&!j.reviewing&&!j.balancesSaved&&
    j.phase!=='done'&&state.approvals?.[j.chain]?.scope===permissionScope(cfg,j.chain,j.endpoint,j.tx,j.orders,j.discoverTokens,j.blockscout))
  if(!jobs.some(j=>j.tradeAt||j.minContextSlot||j.watchOnly))
    await Promise.all(watched.map(j=>balanceFeeds[j.chain].opening))
  if(jobs[0].watchOnly&&(!balancesVisible||document.hidden||!watched.length))return
  for(const job of watched)Object.assign(job,balanceFeeds[job.chain].take())
  const startup=automatic&&all?startupSnapshot():!automatic&&jobs.some(j=>j.discoverTokens)?startupSnapshot(true):null
  const plan={skipped,all,automatic,startedAt:Date.now(),jobs:jobs.map(job=>({
    ...job,scope:permissionScope(cfg,job.chain,job.endpoint,job.tx,job.orders,job.discoverTokens,job.blockscout)
  }))}
  const snapshot=JSON.parse(await call('syncStart',JSON.stringify(plan)))
  // Release the click handler as soon as the service has accepted the run.
  followSync(snapshot,!automatic,startup).catch(fail)
}

// The service owns wallet data. Minimize/reopen only changes the view, never
// starts another watcher or interrupts the service's cursor and retry loop.
window.showWalletSync=()=>{
  if(activeSync)return activeSync.open()
  if(syncResult)return showSavedResult()
  recentReport().catch(fail)
}
function showSavedResult(){
  const {show}=syncResult
  clearDock()
  show()
}
async function followSync(snapshot,expand=true,startup){
  let {jobs,all,skipped,automatic}=JSON.parse(snapshot.plan)
  const previousResult=jobs[0].watchOnly&&syncResult
  // Reattaching to an active service can also precede its first balance save.
  if(automatic&&all&&startup===undefined)startup=startupSnapshot()
  const name=names[jobs[0].chain]
  const meter=()=>all?`<div id="progress"><progress id="syncMeter" max="${jobs.length}" value="0" aria-label="${uiText('已完成的鏈')}"></progress><b id="syncCount"></b></div>`:''
  const drawn=new Map()
  function open(){
    if($('#syncLines'))return
    sheet(all?uiText('正在同步全部鏈'):uiText('正在同步 ')+name,meter()+
      '<p id="recovery" class="note" hidden></p><div id="syncLines" aria-live="polite"></div><p id="syncHint" class="note"></p>')
    $('#modal .sheettitle button').outerHTML=ib('close','down',uiText('縮小同步進度'))
    $('#modal .sheet').insertAdjacentHTML('beforeend','<div class="syncControls">'+
      btn('cancel',uiText('暫停同步'),'','soft')+btn('syncMin',uiText('縮小，繼續使用'),'','primary')+'</div>'+
      btn('syncHide',uiText('在背景繼續'),'','textbtn syncHide'))
    drawn.clear()
    paint()
  }
  function showRecovery(){
    const status=$('#recovery')
    if(!status)return
    const message=[recoveryText(snapshot),snapshot.reportFailed?uiText('本次紀錄無法儲存，請檢查可用空間。'):''].filter(Boolean).join('。')
    status.hidden=!message
    status.textContent=message
  }
  function paint(){
    const count=jobs.filter(j=>j.phase==='done').length
    paintDock(jobs,all,count,snapshot.paused)
    if(snapshot.resumeAt)$('#dockLabel').textContent=uiText('正在恢復背景同步')
    showRecovery()
    const totals=$('#rpcTotals')
    if(totals)totals.innerHTML=usageRows()
    const lines=$('#syncLines')
    if(!lines)return
    if(all){
      $('#syncCount').textContent=count+' / '+jobs.length
      $('#syncMeter').value=count
    }
    for(const job of jobs){
      const key=JSON.stringify([job.phase,job.wait,job.warnings,job.error,job.activeHost,job.switches,job.unavailable,job.pageRetries,job.source,job.issueCount])
      const meter=JSON.stringify([job.progress,job.pending,job.added,job.deferred,job.repairing,job.usage])
      const last=drawn.get(job.chain)
      if(last?.key===key&&last.meter===meter)continue
      drawn.set(job.chain,{key,meter})
      const row=lines.querySelector('[data-chain="'+job.chain+'"]')
      if(!row)lines.insertAdjacentHTML('beforeend',syncLine(job))
      else if(last?.key===key)updateMeter(row,job)
      else{
        const expanded=row.querySelector('.syncEvents')?.open
        row.outerHTML=syncLine(job)
        const events=expanded&&lines.querySelector('[data-chain="'+job.chain+'"] .syncEvents')
        if(events)events.open=true
      }
    }
    $('#syncHint').textContent=snapshot.paused?uiText('正在暫停，等待目前的查詢結束…'):
      snapshot.visible?uiText('縮小後可繼續使用 App。點底部進度列或通知即可展開。'):
      uiText('縮小後可繼續使用 App。允許 Luma 顯示通知，即可在通知列查看進度。')
    $('[data-action="cancel"]').disabled=snapshot.paused
  }
  clearDock()
  activeSync={id:snapshot.id,open,paint,get jobs(){return jobs}}
  showDock()
  let expanded
  const tick=setInterval(()=>{
    if(!$('#syncLines'))return
    if(snapshot.resumeAt)showRecovery()
    for(const job of jobs){
      if(job.wait)$('#syncLines [data-chain="'+job.chain+'"] .jobDetail').textContent=jobDetail(job)
    }
  },1000)
  try{
    if(expand)open()
    else paint()
    const loaded=new Set()
    let latestAdded=0,lastRead=0
    while(!snapshot.finished){
      // The foreground service can keep looking for missing transactions
      // for hours. Read each completed balance snapshot without writing it
      // back or disturbing the active sheet or the user's display settings.
      const ready=jobs.filter(j=>j.balancesSaved&&!loaded.has(j.chain))
      // A slow archive may leave one signature pending for hours. Read
      // completed batches without waiting for every deferred transaction.
      const sol=jobs.find(j=>j.chain==='solana')
      const added=sol?.added||0
      if(ready.length||added!==latestAdded&&(!latestAdded||Date.now()-lastRead>=5000||sol.wait||sol.phase==='done')){
        try{
          const latest=JSON.parse(await call('read','profile'))
          for(const j of ready)loaded.add(j.chain)
          const {holdings,dates,costs,splChecked,nativeDetails,rows,sync,review}=latest
          state={...state,holdings,dates,costs,splChecked,nativeDetails,rows,sync,review}
          lastRead=Date.now()
          latestAdded=added
          derive()
          if(chainMode()&&ready.some(j=>j.chain==='osmosis'||evmChain(j.chain)))await allowPrices()
          if(route().page!=='trade')render()
        }catch{notify(uiText('無法讀取最新持倉，結束時會再次讀取'))}
      }
      const data=await call('syncWatch',snapshot.token)
      if(!data){snapshot={...snapshot,finished:true,failed:true,reason:'interrupted'};break}
      snapshot=JSON.parse(data)
      jobs=JSON.parse(snapshot.plan).jobs
      if(!snapshot.finished)paint()
    }
    try{
      state=JSON.parse(await call('read','profile'))
      derive()
      configureWatches()
      if(chainMode()||closedMode())await allowPrices()
    }catch{
      snapshot.failed=true
      snapshot.reason='read'
    }
    await call('syncAck',snapshot.id)
  }finally{
    clearInterval(tick)
    expanded=!!$('#syncLines')
    activeSync=null
    const totals=$('#rpcTotals')
    if(totals)totals.innerHTML=usageRows()
    if(snapshot.paused&&!jobs[0].watchOnly)tradeSyncs.clear()
    else if(tradeSyncs.size)queueMicrotask(flushTradeSyncs)
    if(watchChains.some(k=>balanceFeeds[k].due))queueMicrotask(flushBalances)
    if(expanded)close()
    clearDock()
    if(previousResult&&!expanded){syncResult=previousResult;showDock(true)}
    if(route().page!=='trade')render()
  }
  if(!automatic)lazyHistory()
  if(jobs[0].watchOnly&&snapshot.paused&&!expanded)return
  if(startup)reconcileStartup(startup).catch(fail)
  if(automatic&&!all&&jobs[0].needsApproval&&!snapshot.failed&&!snapshot.paused)
    return offerTradeSync(jobs[0].chain,jobs[0])
  const left=jobs.filter(j=>j.phase!=='done')
  if(!snapshot.failed&&!snapshot.reportFailed&&!left.length&&!skipped.length&&jobs.every(j=>j.remembered&&!j.recent&&!j.needsApproval&&!j.warnings.length)){
    if(automatic&&!expanded)return
    if(!all&&jobs[0].scanMode==='full')return notify(name+' · '+walletText('完整掃描完成','完整扫描完成','Full scan complete'))
    const sol=jobs.find(j=>j.chain==='solana')
    const switched=sol?.switches?uiText(' · 已切換 ')+sol.switches+uiText(' 次'):''
    const source=sol?.source&&sol.source!=='live'?' · '+uiText(sourceName[sol.source]):''
    const events=jobs.reduce((n,j)=>n+(j.issueCount||0),0)
    return notify((all?uiText('已同步 ')+jobs.length+uiText(' 條鏈'):uiText('已更新 ')+name+uiText(' 餘額'))+
      (sol?.tx&&!sol.watchOnly?uiText('，新增 ')+sol.added+uiText(' 筆交易'):'')+switched+source+(events?' · '+events+uiText(' 次節點事件，詳見錢包'):''))
  }
  function showResult(){
    const button=jobs[0].reviewing?'':snapshot.failed?uiText('重新確認並接續'):!left.length?'':left.every(j=>j.phase==='partial')?uiText('繼續同步交易'):
      left.length===1?uiText('重試 ')+names[left[0].chain]:uiText('重試未完成的 ')+left.length+uiText(' 條鏈')
    const result=snapshot.failed?uiText('同步中斷'):jobs[0].reviewing?uiText('交易核對結果'):jobs[0].recheck?uiText('持倉核對結果'):all?uiText('全部鏈同步結果'):name+uiText(' 同步結果')
    sheet(snapshot.paused?uiText('同步已暫停'):result,reportBody(snapshot,jobs)+skippedNote(skipped)+
      (left.some(j=>j.error?.status===429)?note(uiText('節點暫時限制查詢頻率。已保留先前的資料和同步進度，請稍後重試。')):'')+
      (skipped.length?actionRow('wallet','pen',uiText('檢查錢包設定')):'')+
      (jobs.some(j=>j.orders&&j.phase==='done')?actionRow('orders','list',uiText('查看 Osmosis 掛單')):'')+
      actionRow('prices','market',state.online?uiText('更新價格與圖表'):uiText('開啟公開行情'))+actionRow('home','home',uiText('查看總覽')),
      button,()=>jobs[0].watchOnly?approve(jobs[0].chain):jobs[0].recent?repairTrades():jobs[0].recheck?approve('solana',undefined,{recheck:true}):
        approve(all?undefined:jobs[0].chain,snapshot.failed?undefined:{jobs,skipped}))
  }
  if(expanded)return showResult()
  function label(){
    const status=snapshot.paused?uiText('同步已暫停'):snapshot.failed?uiText('同步中斷'):left.length?uiText('部分同步未完成'):
      jobs.some(j=>j.needsApproval)?uiText('待確認'):uiText('同步完成')
    return status+(snapshot.failed||left.length&&!snapshot.paused?uiText(' · 查看原因'):uiText(' · 查看結果'))
  }
  syncResult={show:showResult,label}
  showDock(true)
}
// A detail can start a pool request on its first render. Give the native
// bridge the new permissions before rendering that detail.
async function savePriceSettings(settings){
  await save(settings,false)
  derive()
  await allowPrices()
  render()
}
async function changeView(settings){
  ++refreshEpoch
  clearTimeout(pendingPrice)
  $('#status').hidden=true
  historyState=null
  close()
  if(personal()){
    await savePriceSettings(settings)
    lazyHistory()
  }else{
    Object.assign(state,settings)
    derive();render()
  }
}
function viewMode(id){
  if(route().page==='market'){
    if(id!==watch.mode)return saveWatch({mode:id})
    return
  }
  const stockView=id==='stock'
  if(stockView!==!!state.stockView)return changeView({stockView})
}
function priceSource(id){
  const equityLive=id==='stock'
  if(!stockScreen()&&route().page!=='trade')return
  if(equityLive&&personal()&&!stockAccess())return approveStocks()
  if(equityLive===!!state.equityLive)return
  return changeView({equityLive})
}
const tradeGapTitle=()=>walletText('交易價差警示','交易价差提醒','Trade price gap alert')
function editTradeGap(){
  if(!personal())return
  const value=tradeGapPercent(state.tradeGapBps)
  const label=walletText('警示門檻','提醒阈值','Alert threshold')
  const hint=walletText('請輸入 0.01% 至 100%，最多兩位小數。','请输入 0.01% 至 100%，最多两位小数。',
    'Enter 0.01% to 100% with up to two decimal places.')
  const presets=[1,spreadLimit,5].map(n=>`<button type="button" data-gap="${n}">${n}%${n===spreadLimit?
    ' · '+walletText('預設','默认','Default'):''}</button>`).join('')
  sheet(tradeGapTitle(),note(walletText(
    '每股交易價高於或低於 Yahoo Finance 股價達此比例時，單筆和組合預覽都會提醒，仍可交易。',
    '每股交易价高于或低于 Yahoo Finance 股价达到此比例时，单笔和组合预览都会提醒，仍可交易。',
    'Show a warning in single and portfolio previews when the price per share differs from Yahoo Finance by at least this percentage. You can still trade.'))+
    `<label>${label}<span class="gapInput"><input id="tradeGap" dir="ltr" inputmode="decimal" enterkeyhint="done" autocomplete="off" value="${value}" aria-label="${label} (%)" aria-describedby="gapHint"><span aria-hidden="true">%</span></span></label>
     <div class="gapPresets">${presets}</div><small id="gapHint">${hint}</small>`,
    uiText('儲存'),async()=>{
      const tradeGapBps=parseTradeGap(input.value)
      if(tradeGapBps===null)throw Error(hint)
      if(tradeGapBps/100!==value)await save({tradeGapBps},false)
      close()
      if(route().page==='trade')desk.stocks.paint()
    })
  const input=$('#tradeGap'),ok=$('#modal [data-action=ok]')
  const choices=$('#modal .gapPresets').querySelectorAll('button')
  input.oninput=()=>{
    const bps=parseTradeGap(input.value)
    $('#error').hidden=true
    ok.disabled=bps===null
    input.setAttribute('aria-invalid',String(ok.disabled))
    for(const button of choices)button.setAttribute('aria-pressed',String(bps===Number(button.dataset.gap)*100))
  }
  for(const button of choices)button.onclick=()=>{
    input.value=button.dataset.gap
    input.oninput()
  }
  input.onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing){e.preventDefault();ok.click()}
  }
  input.oninput()
  input.onfocus=()=>input.select()
}
function approveStocks(){
  return confirmBox(uiText('開啟股票報價？'),
    uiText('Yahoo Finance 會收到你的 IP、美股或 ETF 代號，以及換算所需的幣別。')+
    stockText(quoteAgeDays).consent+
    uiText('不會傳送錢包地址、持有數量或交易紀錄。')+publicPriceNotice(),uiText('開啟股票報價'),
    ()=>changeView({online:true,equityApproved:true,equityLive:true}))
}
const poolNotice=()=>autoPools()?' '+poolConsent():''
const publicPriceNotice=()=>state.online?'':' '+marketCopy().also+poolNotice()
// New provider consent must also be readable with an older offline pack.
const marketCopy=()=>{
  const zh=locale==='zh-TW',cn=locale==='zh-CN'
  return zh?{
    routed:'分鏈報價（推薦）',legacy:'僅 CoinGecko',ask:'啟用分鏈報價？',
    consent:'Jupiter 會收到 Solana mint，DEX Screener 會收到 Ethereum 或 Arbitrum 鏈別和合約地址，Osmosis SQS 會收到公開 denom。各服務能看到 IP。只查詢已設定或註冊表確認的資產，不傳送錢包地址、持有數量、交易或設定檔。缺價時用 CoinGecko 補查，設定金鑰後可用 CryptoCompare 補查部分加密貨幣。匯率使用 CoinGecko。前景約每 5 秒檢查一次。',
    only:'不提交合約地址',enable:'同意並啟用',key:'Jupiter API Key（選填）',
    publicConsent:'將透過 HTTPS 向 CoinGecko 查詢代幣識別碼和計價幣別。設定金鑰後，可用 CryptoCompare 補查部分幣價。服務會看到 IP 和查詢的幣種，無法取得你的地址、交易檔或數量。開啟後，檢視圖表時也會更新行情。',
    also:'同時啟用 CoinGecko 公開代幣行情，設定金鑰後可用 CryptoCompare 補查。',
    compareKey:'CryptoCompare API Key（選填）',noKey:'未設定，略過備援查詢',denied:'請檢查金鑰和方案權限',
    compareInfo:'用於補查部分加密貨幣的現價與走勢。股票和股票代幣不需要這把金鑰。金鑰加密保存在此裝置，只會送給 CryptoCompare。留空儲存可刪除。',
    keyInfo:'免金鑰即可查價。個人金鑰加密保存在此裝置，只會送給 Jupiter。留空儲存可刪除金鑰。',saved:'已設定',invalid:'請檢查 API Key 格式',
    sources:'報價來源',cached:'本機快取',fallback:'備援',stale:'已過期',received:'取得時間',missing:'來源未提供有效價格',older:'較舊的報價',fx:'缺少有效匯率'
  }:cn?{
    routed:'分链报价（推荐）',legacy:'仅 CoinGecko',ask:'启用分链报价？',
    consent:'Jupiter 将收到 Solana mint，DEX Screener 将收到 Ethereum 或 Arbitrum 链名和合约地址，Osmosis SQS 将收到公开 denom。服务可见 IP。仅查询已配置或注册表确认的资产，不发送钱包地址、持有量、交易或配置文件。缺价时由 CoinGecko 补充，设置密钥后可用 CryptoCompare 补查部分加密货币。汇率使用 CoinGecko。前台约每 5 秒检查一次。',
    only:'不提交合约地址',enable:'同意并启用',key:'Jupiter API Key（可选）',
    publicConsent:'将通过 HTTPS 向 CoinGecko 查询代币标识和计价币种。设置密钥后，可用 CryptoCompare 补查部分币价。服务能看到 IP 和查询的币种，无法获取你的地址、交易文件或数量。开启后，查看图表时也会更新行情。',
    also:'同时启用 CoinGecko 公开代币行情，设置密钥后可用 CryptoCompare 补查。',
    compareKey:'CryptoCompare API Key（可选）',noKey:'未设置，跳过备用查询',denied:'请检查密钥和方案权限',
    compareInfo:'用于补查部分加密货币的现价与走势。股票和股票代币无需该密钥。密钥加密保存在本机，仅发送给 CryptoCompare。留空保存可删除。',
    keyInfo:'无需密钥即可查价。个人密钥加密保存在本机，仅发送给 Jupiter。留空保存可删除密钥。',saved:'已设置',invalid:'请检查 API Key 格式',
    sources:'报价来源',cached:'本地缓存',fallback:'备用',stale:'已过期',received:'获取时间',missing:'来源未提供有效价格',older:'报价时间较早',fx:'缺少有效汇率'
  }:{
    routed:'Chain pricing (recommended)',legacy:'CoinGecko only',ask:'Enable chain pricing?',
    consent:'Jupiter receives Solana mints. DEX Screener receives the Ethereum or Arbitrum network and contract addresses. Osmosis SQS receives public denoms. Providers see your IP. Only configured or registered assets are queried. Wallet addresses, balances, trades and config files stay on this device. CoinGecko supplies missing prices and FX. CryptoCompare can fill gaps for select coins if you set a key. Quotes are checked about every 5 seconds while visible.',
    only:'Keep contract addresses private.',enable:'Allow and enable',key:'Jupiter API key (optional)',
    also:'This also enables CoinGecko prices and, if you set a key, CryptoCompare fallback. ',
    compareKey:'CryptoCompare API key (optional)',noKey:'No key configured. Fallback disabled.',denied:'Check your key and plan access',
    compareInfo:'For missing prices and history of select cryptocurrencies. Stocks and tokenized shares need no key. The key is encrypted on this device and sent only to CryptoCompare. Save an empty field to remove it.',
    keyInfo:'No key is required. Keys are encrypted on this device and sent only to Jupiter. Save an empty field to remove the key.',saved:'Configured',invalid:'Check API key format',
    sources:'Price sources',cached:'Local cache',fallback:'Fallback',stale:'Stale',received:'Fetched',missing:'No valid price from provider',older:'Older quote',fx:'Exchange rate unavailable'
  }
}
function tokenSource(a){
  if(!personal())return ''
  const copy=marketCopy(),q=a.quoteInfo
  const fields=[]
  if(!q||!a.price)fields.push(uiText('尚無報價'))
  else{
    if(!state.online||q.stale||!q.source)fields.push(copy.cached)
    if(q.source)fields.push(q.source+(q.fallback?'（'+copy.fallback+'）':''))
    if(q.stale)fields.push(copy.stale)
    if(q.observedAt)fields.push(uiText('報價時間')+' '+stampFull(q.observedAt))
    if(q.fetchedAt)fields.push(copy.received+' '+new Date(q.fetchedAt).toLocaleString(locale,{hour12:false}))
    if(q.fx){
      if(q.quoteDenom)fields.push('USDC/USD '+fmt(q.fx.usdcUsd,2,6))
      if(q.currency!=='USD')fields.push('USD/'+q.currency+' '+fmt(q.fx.rate,2,6))
      fields.push(uiText('匯率')+' · '+q.fx.source+' '+stampFull(q.fx.observedAt))
    }
  }
  const e=q?.error
  if(e){
    const reason=(r,status)=>status?'HTTP '+status:r==='network'?uiText('網路中斷或逾時'):
      r==='format'?uiText('回應格式錯誤'):r==='fx'?copy.fx:r==='older'?copy.older:copy.missing
    fields.push(e.source+' · '+reason(e.reason,e.status))
    if(e.fallbackReason)fields.push(copy.fallback+' · '+reason(e.fallbackReason,e.fallbackStatus))
    if(e.retry>Date.now())fields.push(stampFull(e.retry)+' '+uiText('後可重試'))
  }
  return '<div class="quoteIssue"><small class="issueHead">'+esc(a.symbol)+' · '+esc(names[a.chain])+'</small>'+
    esc(fields.join(' · '))+'</div>'
}
function sourceReport(){
  return model.assets.filter(a=>a.quoteInfo||a.qty||a.coingecko).map(tokenSource).join('')||note(uiText('尚無報價'))
}
async function selectProvider(chainQuotes){
  if(!personal())return
  if(chainQuotes===chainMode()&&(chainQuotes||!closedMode()))return prices()
  const apply=async()=>{
    ++refreshEpoch
    await stopQuotes()
    await routeSync.stop()
    await call('allow','no')
    await savePriceSettings({online:true,chainQuotes,...(!chainQuotes&&{closedQuotes:false})})
    if(chainQuotes){await stockTokens.load().catch(fail);routeSync.resume()}
    close()
    refreshStockTokens()
    if(route().page==='notifications')return checkLiquidity()
    updateMarkets('wallet',{checkLiquidity:chainQuotes})
  }
  const copy=marketCopy()
  if(chainQuotes)return confirmBox(copy.ask,copy.consent+' '+tokenBasis()+
    walletText('啟動時會依報價和流動性檢查所有自選清單的股票代幣，僅在原本沒有流動性的代幣首次可交易時通知一次。',
      '启动时会根据报价和流动性检查所有自选清单的股票代币，仅在原本没有流动性的代币首次可交易时通知一次。',
      ' Startup checks use price and liquidity across all watchlists. Only stock tokens initially without liquidity can trigger an alert, once, when trading becomes available.')+publicPriceNotice(),copy.enable,apply)
  return apply()
}
async function providerKey(op){
  const compare=op==='compareKey'
  if(!state.online||!compare&&!state.chainQuotes)return
  const copy=marketCopy()
  const saved=await call(op)==='yes'
  const title=compare?copy.compareKey:copy.key
  const id=compare?'compareSecret':'jupiterSecret'
  sheet(title,note(compare?copy.compareInfo:copy.keyInfo)+`<input id="${id}" type="password" autocomplete="off" autocorrect="off" spellcheck="false" maxlength="256" aria-label="${esc(title)}" placeholder="${saved?copy.saved:'API Key'}">`,uiText('儲存'),async()=>{
    const key=$('#'+id).value.trim()
    if(key&&!/^[A-Za-z0-9._~-]{8,256}$/.test(key))throw Error(copy.invalid)
    $('#'+id).value=''
    if(compare){
      ++refreshEpoch
      await stopQuotes()
    }
    const enabled=await call(op,key||'delete')==='yes'
    if(compare){
      setCompareEnabled(enabled)
      // A rejected key should not block its replacement in the service.
      // Keep rate limits independent of credential changes.
      if([401,403].includes(cache.compareStatus)){
        delete cache.compareStatus
        delete cache.compareRetry
      }
      if([401,403].includes(cache.priceLimits?.compare?.issue?.status))delete cache.priceLimits.compare.issue
      await call('prices',JSON.stringify(cache))
    }else if(cache.priceLimits)delete cache.priceLimits.jupiter
    close()
    prices()
  })
}
const closedLabel=()=>walletText('自動補抓清倉代幣','自动补抓清仓代币','Backfill sold tokens')
function closedSetting(){
  return actionRow('closedQuotes','market',closedLabel(),uiText(closedMode()?'已開啟':'已關閉')+' · CoinGecko / GeckoTerminal')
}
async function toggleClosed(){
  if(!personal()||!state.online)return prices()
  const enable=!closedMode()
  const apply=async()=>{
    await save({closedQuotes:enable})
    await allowPrices()
    close()
    if(enable&&route().page!=='home')navigate('home','',true)
  }
  if(!enable)return apply()
  return confirmBox(closedLabel(),walletText(
    '開啟後，首頁會依交易紀錄補查已清倉的 Solana 代幣，包含已從清單移除的代幣。先查 CoinGecko，缺價時再查 GeckoTerminal。服務可看到 IP、公開代幣 ID 或 mint、交易池、幣別和取整後的查詢時段，可能推知持有期間。錢包地址、數量和交易紀錄留在本機。',
    '开启后，首页会根据交易记录补查已清仓的 Solana 代币，包括已从列表移除的代币。先查 CoinGecko，缺价时再查 GeckoTerminal。服务可看到 IP、公开代币 ID 或 mint、交易池、币种和取整后的查询时段，可能推知持有期间。钱包地址、数量和交易记录留在本机。',
    'Home will look up historical prices for sold Solana tokens, including removed tokens, on CoinGecko and fill gaps with GeckoTerminal. Providers see your IP, public token ID or mint, pool, currency and rounded time ranges that may suggest when you held a token. Wallet addresses, amounts and transactions stay on this device.'
  ),marketCopy().enable,apply)
}
function prices(){
  const copy=marketCopy()
  if(!state.online)return confirmBox(uiText('開啟公開行情？'),(copy.publicConsent||uiText('將透過 HTTPS 向 CoinGecko 查詢代幣識別碼和法幣，必要時以 CryptoCompare 補充幣價。服務會看到 IP 和查詢的幣種，無法取得你的地址、交易檔或數量。開啟後，檢視圖表時也會更新行情。'))+poolNotice(),uiText('開啟並更新'),async()=>{
    await savePriceSettings({online:true})
    close()
    updateMarkets()
  })
  const routed=chainMode()
  const rejected=[401,403].includes(cache.compareStatus)&&cache.compareRetry>Date.now()
  const keyStatus=!compareEnabled?copy.noKey:rejected?'HTTP '+cache.compareStatus+' · '+copy.denied:copy.saved
  sheet(uiText('公開行情'),actionRow('fetch','refresh',uiText('更新價格與圖表'),(routed?copy.routed:'CoinGecko')+(compareEnabled?' · CryptoCompare':'')+(liveStocks()?' · Yahoo Finance':''))+
    actionRow('routePrices','layers',copy.routed,'Jupiter · DEX Screener · Osmosis SQS','',routed?icon('check'):'')+
    actionRow('legacyPrices','market',copy.legacy,poolsOn()?tokenText('代幣詳情另查流動池','代币详情另查流动池','Token details also query liquidity pools'):copy.only,'',!routed&&!closedMode()?icon('check'):'')+
    closedSetting()+
    (routed?actionRow('jupiterKey','sliders',copy.key):'')+
    actionRow('compareKey','sliders',copy.compareKey,keyStatus)+
    actionRow('poolSettings','layers',poolTitle(),uiText(poolsOn()?'已開啟':'已關閉')+' · DEX Screener / Osmosis SQS')+
    actionRow('bookSettings','list',bookText().title,uiText(booksOn()?'已開啟':'已關閉')+' · Cboe BZX / Nasdaq / Kraken / Osmosis')+
    (personal()?actionRow('tradeGap','sliders',tradeGapTitle(),'Yahoo Finance · '+tradeGapPercent(state.tradeGapBps)+'%'):'')+
    actionRow('sourceReport','info',copy.sources)+
    (state.equityApproved?actionRow('disableStocks','offline',uiText('撤回股票報價授權'),uiText('改用各發行商的代幣均價')):'')+
    actionRow('disable','offline',uiText('關閉公開行情'),uiText('保留本機價格與走勢'))+
    note(uiText('僅查詢公開價格，不會使用 YML 中自訂的報價網址或金鑰。')))
}
let activeQuotes=null
let stockPaint,indexPaint,quoteSave,quoteDirty=false
const indexScreen=()=>feed&&['index','market'].includes(route().page)
const visibleIndices=()=>route().page==='index'?[route().id]:benchmarks.map(b=>b.id)
const indexSocket=indexStream(window,()=>{
  if(!indexScreen()||document.hidden)return
  if(indexSocket.merge(cache))scheduleQuoteSave()
  if(!indexPaint)indexPaint=setTimeout(()=>{
    indexPaint=null
    if(indexScreen()&&!document.hidden)route().page==='index'?renderMarket():paintIndices()
  },250)
})
function stopIndexStream(){
  indexSocket?.stop()
  clearTimeout(indexPaint)
  indexPaint=null
  flushQuoteCache()
}
function scheduleQuoteSave(){
  quoteDirty=true
  if(!quoteSave)quoteSave=setTimeout(flushQuoteCache,5000)
}
const stream=stockStream(window,()=>{
  if(route().page==='trade'){
    if(!desk?.stocks?.current||!stockPermission()||document.hidden)return
    if(stream.merge(cache))scheduleQuoteSave()
    desk.stocks.paint()
    return
  }
  if(!liveStocks()||document.hidden)return
  if(stream.merge(cache))scheduleQuoteSave()
  if(!stockPaint)stockPaint=setTimeout(()=>{
    stockPaint=null
    if(!liveStocks()||document.hidden)return
    derive()
    if(stockScreen())renderMarket()
  },250)
})
// A quote worker is the sole writer while it owns the encrypted cache.
// Reapply any newer stream ticks when adopting its saved checkpoints.
function flushQuoteCache(){
  clearTimeout(quoteSave)
  quoteSave=null
  if(!quoteDirty||activeQuotes)return
  quoteDirty=false
  call('prices',JSON.stringify(cache)).catch(fail)
}
function stopStockStream(){
  desk?.stocks?.stop()
  stream?.stop()
  clearTimeout(stockPaint)
  stockPaint=null
  flushQuoteCache()
}
const updating=()=>!!activeQuotes
const quoteFailure=reason=>uiText(reason==='startup'?'Android 無法啟動背景服務。請回到 App 再試。':
  reason==='timeout'?'已達 Android 背景同步時限。請回到 App 重新開始。':'暫時無法取得行情')
const routeTitle=()=>tokenText('股票代幣路徑與流動性','股票代币路径与流动性','Stock token routes and liquidity')
function routeCount(s){
  const hits=tokenText(s.hits+' 檔有雙向報價',s.hits+' 只股票有双向报价',s.hits+' stocks with two-way quotes')
  return s.errors?hits+' · '+tokenText(s.errors+' 檔檢查未完成',s.errors+' 只检查未完成',s.errors+' incomplete checks'):hits
}
function paintQuoteProgress(s,routes=false){
  if(!s||s.finished)return
  const key=routes?'route':'quote'
  const count=s.done+'/'+s.total
  const label=routes?routeTitle()+' · '+count:
    s.total?uiText('正在取得歷史行情…')+' '+count:uiText('正在更新公開行情…')
  const dock=$('#'+key+'Dock')
  if(dock.hidden){
    dock.innerHTML=btn(key+'Show',icon(routes?'coins':'market',19)+
      '<span class="stretch"><span id="'+key+'Label"></span><progress class="chainMeter" aria-hidden="true"></progress></span>'+
      icon('down',18),'','dockOpen')
    dock.hidden=false
    document.body.classList.add(routes?'hasRoutes':'hasQuotes')
  }
  $('#'+key+'Label').textContent=routes?tokenText(label,label,'Stock token checks · '+count):label
  for(const meter of document.querySelectorAll('#'+key+'Dock progress,#'+key+'Progress progress')){
    if(s.total){meter.max=s.total;meter.value=s.done}
    else meter.removeAttribute('value')
  }
  if(!$('#'+key+'Progress'))return
  $('#'+key+'Stage').textContent=label
  $('#'+key+'Count').textContent=routes?routeCount(s):uiText('已取得')+' '+s.hits+' '+uiText('項報價')
  $('#'+key+'Hint').textContent=s.retry>Date.now()?stampFull(s.retry)+' '+uiText('後可重試'):
    s.visible?uiText('縮小後可繼續使用 App。點底部進度列或通知即可展開。'):
    uiText('縮小後可繼續使用 App。允許 Luma 顯示通知，即可在通知列查看進度。')
}
function showQuoteProgress(s,routes=false){
  const key=routes?'route':'quote'
  if(!s||s.finished||$('#'+key+'Progress'))return
  sheet(routes?tokenTitle():uiText('行情更新'),'<div id="'+key+'Progress"><strong id="'+key+'Stage"></strong>'+
    '<progress class="chainMeter" aria-labelledby="'+key+'Stage"></progress><small id="'+key+'Count"></small>'+
    '<p class="note" id="'+key+'Hint"></p></div>')
  $('#modal .sheettitle button').outerHTML=ib('close','down',uiText('縮小同步進度'))
  $('#modal .sheet').insertAdjacentHTML('beforeend','<div class="syncControls">'+
    btn(key+'Cancel',cancelQuoteLabel(),'','soft')+btn('close',uiText('縮小，繼續使用'),'','primary')+'</div>'+
    btn('quoteHide',uiText('在背景繼續'),'','textbtn syncHide'))
  paintQuoteProgress(s,routes)
}
window.showQuotes=()=>showQuoteProgress(activeQuotes?.snapshot)
window.showRoutes=()=>showQuoteProgress(routeSync.snapshot,true)
async function stopQuotes(){
  const run=activeQuotes
  if(!run)return
  run.cancelled=true
  await run.ready.catch(()=>{})
  if(run.snapshot&&!run.snapshot.finished)await call('quoteCancel',run.snapshot.id)
  await run.task
}
function followQuotes(start,plan){
  clearTimeout(pendingPrice)
  stopHistoryWake()
  ++refreshEpoch
  backfill=null
  const run=activeQuotes={key:chartKey(),ready:start,plan}
  historyState=plan?.charts?.length?{key:run.key,loading:true}:null
  async function follow(){
    let checkpoint=0,expanded=false
    try{
      let data=await start
      while(data){
        const s=run.snapshot=JSON.parse(data)
        if(!s.finished){
          paintQuoteProgress(s)
          if(!plan&&window.Luma.openQuotes?.()&&!run.opened){run.opened=true;window.showQuotes()}
        }
        if(s.checkpoint!==checkpoint||s.finished&&s.reason){
          const next=JSON.parse(await call('read','prices')||'{}')
          // Keep feed references stable and preserve news received by the screen.
          if(cache.bulletins)next.bulletins=cache.bulletins
          // The user can read new notifications while the worker is still
          // fetching other chains or charts from its earlier snapshot.
          mergeLiquidityReads(cache.liquidity,next.liquidity)
          for(const key of Object.keys(cache))delete cache[key]
          Object.assign(cache,next)
          // The market board normally repaints only its rows.
          if(route().page==='market'&&(!plan||plan.liquidity))$('.bell').outerHTML=liquidityButton()
          if(stream?.merge(cache))quoteDirty=true
          if(indexSocket?.merge(cache))quoteDirty=true
          checkpoint=s.checkpoint
          if(!s.finished&&!document.hidden){derive();renderMarket()}
        }
        if(s.finished)break
        data=await call('quoteWatch',s.token)
      }
    }finally{
      const s=run.snapshot
      if(s){
        if(!s.finished)await call('quoteCancel',s.id).catch(fail)
        await call('quoteAck',s.id).catch(fail)
      }
      expanded=!!$('#quoteProgress')
      if(expanded)close()
      $('#quoteDock').hidden=true
      document.body.classList.remove('hasQuotes')
      activeQuotes=null
      flushQuoteCache()
      if(run.backfill&&!run.cancelled&&customWindow())queueBackfill()
      historyState=plan?.charts?.length?{key:run.key,at:Date.now(),missing:s?.charts<s?.total}:null
      derive()
      renderMarket()
    }
    const s=run.snapshot
    if(run.cancelled||s?.reason==='cancel')return
    if(!s?.finished||s.reason){
      return notify(quoteFailure(s?.reason),5000)
    }
    if(plan?.liquidity&&!plan.assets?.length&&!plan.ids.length&&!plan.tickers.length)return
    if(s.automatic&&!expanded&&(s.hits||s.charts))return
    notify(s.hits||s.charts?uiText('已取得')+' '+s.hits+' '+uiText('項報價')+'、'+s.charts+' '+uiText('組走勢，其餘保留快取'):
      uiText('行情未更新，已保留快取。請檢查網路與代幣識別碼'))
  }
  run.task=follow().catch(fail)
  return start.catch(()=>{})
}
function checkLiquidity(){
  if(activeQuotes)return window.showQuotes()
  if(!chainMode())return
  if(navigator.onLine===false)return notify(uiText('網路中斷或逾時'))
  const liquidity=liquidityTargets(watch).assets
  if(!liquidity.length)return
  const task=startQuotePlan({unit:'USD',days:0,ids:[],indices:[],tickers:[],charts:[],liquidity,automatic:true})
  if(route().page==='notifications')render()
  return task
}
function updateMarkets(scope='wallet',{automatic=false,checkLiquidity=false}={}){
  if(activeQuotes)return window.showQuotes()
  if(navigator.onLine===false){
    if(!automatic)notify(uiText('網路中斷或逾時'))
    return
  }
  const indices=scope==='wallet'?[]:visibleIndices()
  const targets=scope==='indices'?null:quoteTargets(false,true)
  if(targets&&!liveStocks())targets.tickers.clear()
  // A return may land on one asset or group. Include other held stocks,
  // while keeping chart requests scoped to the current view.
  if(automatic&&liveStocks()&&!watchScreen())for(const a of model.assets){
    if(a.instrument?.ticker&&(a.qty!==0||a.hasMovements))targets.tickers.add(a.instrument.ticker)
  }
  const assets=targets&&(watchScreen()||closedMode()&&route().page==='home')?targets.candidates:model.assets
  const days=route().page==='market'?0:requestedDays()
  const plan=quotePlan(assets,cur,targets,days,indices,customWindow()?chartDetail.viewport:null,chainMode())
  if(checkLiquidity&&chainMode()){
    const liquidity=liquidityTargets(watch).assets
    if(liquidity.length)plan.liquidity=liquidity
  }
  if(!indices.length&&!plan.assets?.length&&!plan.liquidity&&!plan.ids.length&&!plan.tickers.length)return
  if(automatic){
    plan.automatic=true
  }
  return startQuotePlan(plan)
}
function startQuotePlan(plan,watch=plan.tickers){
  if(plan.indices.length&&indexScreen()&&!document.hidden)indexSocket?.watch(plan.indices)
  if(watch?.length&&!document.hidden&&route().page!=='trade')stream?.watch(watch,cur)
  // Drain coalesced screen writes before the service reads its snapshot.
  flushQuoteCache()
  // Register the run synchronously, even while the native bridge checks
  // the current asset grant. A concurrent sync must see this same run.
  const start=()=>call('quoteStart',JSON.stringify(plan))
  return followQuotes(plan.assets?.length||plan.liquidity?allowPrices(plan.liquidity).then(start):start(),plan)
}
// Compare the same overview before and after sync, even if the user has
// navigated elsewhere. Only public quote descriptors cross the bridge.
function overviewPlan(){
  const targets=quoteTargets(false,true,{page:'home'})
  if(!liveStocks('home'))targets.tickers.clear()
  return quotePlan(closedMode()?targets.candidates:model.assets,cur,targets,span,[],null,chainMode())
}
function startupSnapshot(manual=false){
  if((!manual&&!launchSettings.launchQuotes)||!personal()||!state.online)return null
  return {manual,plan:overviewPlan(),run:activeQuotes,stocks:liveStocks('home'),routed:chainMode()}
}
async function reconcileStartup({manual,plan,run,stocks,routed}){
  // Wait for the first worker's final encrypted checkpoint and acknowledgement.
  if(run)await run.task
  if(run&&(run.cancelled||!run.snapshot?.finished||run.snapshot.reason))return
  if(activeQuotes||(!manual&&!launchSettings.launchQuotes)||!personal()||!state.online||
     stocks!==liveStocks('home')||routed!==chainMode()||navigator.onLine===false||
     document.hidden||window.Luma?.quoteReturnPending?.())return
  const current=overviewPlan()
  const extra=addedQuotes(plan,current)
  // Keep existing stream subscriptions while the worker fills just the gaps.
  if(extra)return startQuotePlan(extra,watchScreen()?[]:current.tickers)
}
function automaticQuotes(launch=false){
  if(!personal()||!state.online)return
  if(!activeQuotes)return updateMarkets('wallet',{automatic:true,checkLiquidity:launch})
  if(liveStocks()&&route().page!=='trade')stream?.watch(quoteTargets(true,true).tickers,cur)
  if(launch&&chainMode()){
    const run=activeQuotes
    run.task.then(()=>{
      if(!run.cancelled&&!run.snapshot?.reason&&!activeQuotes&&launchSettings.launchQuotes&&
          navigator.onLine!==false)checkLiquidity()
    }).catch(fail)
  }
}
let deferredReturn=false
function onQuoteReturn(){
  // The native event stays pending until both the Activity and the WebView
  // are visible. Let an outstanding action (e.g. a file import) finish first.
  if(document.hidden){stopIndexStream();stopStockStream();refreshStockTokens();return}
  if(busy){deferredReturn=true;return}
  // Consume a disabled return too, so it cannot run when the switch is enabled later.
  if(window.Luma?.takeQuoteReturn?.()){
    syncBook()
    syncPools()
    if(launchSettings.returnQuotes){
      automaticQuotes()
      if(indexScreen())lazyHistory()
      if($('#stockTokens'))refreshStockTokens()
    }
  }
  if(!$('#stockTokens'))scheduleBadges()
  else paintStockTokens()
  if(route().page==='trade')desk.stocks.mount()
}
function finishAction(){
  busy=false
  if(deferredReturn){deferredReturn=false;onQuoteReturn()}
  flushTradeSyncs()
  flushBalances()
}
const watchRows=bindWatchRows($('#main'),()=>!busy&&$('#modal').hidden)
pullToRefresh($('#main'),$('#pull'),
  ()=>state&&!busy&&!updating()&&!watchRows.editing&&$('#modal').hidden&&!['wallet','tokens','browse','trade'].includes(route().page),
  ()=>{
    if(route().page==='notifications')return checkLiquidity()
    if(chainMode()&&($('#stockTokens')||stockScreen()))refreshStockTokens(true)
    if(currentBulletin()&&noticesFor(currentBulletin())){
      const task=refreshBulletins(true)
      if(!personal()||!state.online||route().page==='chain')return task
    }
    if(feed&&route().page==='index')return updateMarkets('indices')
    if(feed&&route().page==='market')return updateMarkets(personal()&&state.online?'both':'indices')
    if(!personal())return notify(uiText('示範帳戶使用模擬行情'))
    books.refresh()
    pools.refresh()
    if(watchStock()&&state.equityLive&&!stockAccess())return approveStocks()
    if(!state.online)return prices()
    return updateMarkets()
  })
const stockScreen=(page=route().page)=>watchScreen(page)?watchStock(page):
  state?.stockView&&['home','holdings','pie','group','equity'].includes(page)
function lazyHistory(){
  clearTimeout(pendingPrice)
  if(indexScreen()&&!document.hidden&&!window.Luma?.quoteReturnPending?.())indexSocket?.watch(visibleIndices())
  const key=chartKey()
  if(customWindow()){
    queueBackfill()
    return
  }
  const relevant=()=>key===chartKey()&&personal()&&state.online&&
    (watchScreen()||stockScreen()||['home','asset','group'].includes(route().page))&&
    !(['asset','equity'].includes(route().page)&&metric==='qty')
  if(!indexScreen()&&!relevant())return
  pendingPrice=setTimeout(async()=>{
    if(updating())await activeQuotes.task
    if(key===chartKey()&&indexScreen())refreshIndices(false,true)
    if(relevant()&&!updating()&&!customWindow())loadPrices().catch(fail)
  },indexScreen()?100:200)
}
// Only user actions change watchlist membership or search results. Keep each
// logo connected so a quote refresh never restarts lazy image loading.
const paintedQuotes=new WeakMap()
function paintMarketQuotes(){
  for(const button of document.querySelectorAll('#results .quoteRow')){
    const html=rowContent(watchItem(button.dataset.id),'market')
    if(paintedQuotes.get(button)===html)continue
    const logo=button.querySelector('.mark')
    while(logo.nextSibling)logo.nextSibling.remove()
    logo.insertAdjacentHTML('afterend',html)
    paintedQuotes.set(button,html)
  }
}
function renderMarket(){
  // A background quote update must not replace the active order form.
  if(route().page==='trade')return
  // Preserve the search field, active touch target and pull gesture while
  // prices arrive. The toolbar and mode only change on a user action.
  if(route().page==='market'){
    if(touchingBoard){route().repaint=true;return}
    if(watchRows.active)return
    paintMarketQuotes()
    paintIndices()
    return
  }
  if(chartDetail?.defer?.(render))chartDetail.rebase?.()
  else render()
}
// The encrypted price worker owns the cache during a refresh. Only run
// journal lookups on the foreground overview, between worker sessions.
const closedRetry=()=>Math.max(cache.geckoRetry||0,cache.terminalRetry||0)
const canFillClosed=()=>closedMode()&&route().page==='home'&&!document.hidden&&
  navigator.onLine!==false&&!activeQuotes&&!activeSync
function scheduleClosedHistory(){
  clearTimeout(closedTimer)
  if(closedRun||!closedJobs.length||!canFillClosed())return
  const delay=Math.max(500,Math.min(3600000,closedRetry()-Date.now()))
  closedTimer=setTimeout(()=>loadClosedHistory().catch(fail),delay)
}
async function loadClosedHistory(){
  if(!canFillClosed()||!closedJobs.length)return
  if(closedRetry()>Date.now())return scheduleClosedHistory()
  const storage=cache,unit=cur,screen=route(),{rows,holdings,raw}=state
  const valid=()=>canFillClosed()&&storage===cache&&unit===cur&&screen===route()&&
    rows===state.rows&&holdings===state.holdings&&raw===state.raw
  const get=async url=>{
    if(!valid())throw Error('cancel')
    const byMint=url.startsWith('https://api.geckoterminal.com/')||url.includes('/coins/solana/contract/')
    const data=await call(byMint?'closedPrice':'price',url)
    if(!valid())throw Error('cancel')
    return JSON.parse(data)
  }
  closedRun=true
  chartDetail?.status()
  try{
    const changed=await fillClosedHistory(closedJobs,unit,storage,get,valid,()=>{
      scheduleQuoteSave()
      derive()
      renderMarket()
    })
    if(valid()&&(changed||closedRetry()>Date.now())){
      scheduleQuoteSave()
      flushQuoteCache()
    }
  }finally{
    closedRun=false
    chartDetail?.status()
    if(!valid()||closedRetry()>Date.now())scheduleClosedHistory()
  }
}
document.addEventListener('visibilitychange',scheduleClosedHistory)
window.addEventListener('online',scheduleClosedHistory)
// Advancing the time axis needs no network request. Leave a custom window
// fixed, even when the app is resumed hours later.
function rollChartClock(){
  const range=chartDetail?.viewport
  if(document.hidden||!$('#modal').hidden)return
  if(route().page==='notifications')return render()
  if(indexSocket?.status&&route().page==='market')paintIndices()
  if(stream?.status&&stockScreen())derive()
  if(range&&!range.base&&
      Math.abs(Date.now()-range.to)>=60000)renderMarket()
}
setInterval(rollChartClock,60000)
document.addEventListener('visibilitychange',rollChartClock)
for(const event of ['online','offline'])window.addEventListener(event,()=>{
  if(route().page==='notifications')render()
})

// Read the newest viewport once per frame. Unlike a trailing debounce,
// continuous motion cannot postpone the first request. At most one batch
// per chart runs at a time, with only the latest position waiting behind it.
const pendingHistory=new Map()
function queueBackfill(force=false){
  if(activeQuotes){activeQuotes.backfill=true;return}
  const screen=route(),key=chartKey()
  if(!screen.zoom){
    backfill=null
    if(chartDetail?.viewport.partial||chartDetail?.subset)lazyHistory()
    return
  }
  // Cancel the pending preset even for a complete local hit. Otherwise its
  // delayed load interprets a 60-day zoom as a new three-month preset.
  clearTimeout(pendingPrice)
  if(backfill?.key!==key||backfill.screen!==screen||backfill.storage!==cache||backfill.indices!==feed){
    backfill={key,screen,storage:cache,indices:feed,attempts:new Map()}
  }
  const job=backfill
  job.force||=force
  job.dirty=true
  if(job.loading||job.frame)return
  job.frame=requestAnimationFrame(()=>{
    job.frame=null
    fillWindow(job).catch(fail)
  })
}
function currentWindow(job){
  if(activeQuotes||job!==backfill||job.screen!==route()||job.key!==chartKey()||
      job.storage!==cache||!chartDetail?.viewport.base)return false
  return job.screen.page==='index'?!!feed&&job.indices===feed:
    personal()&&state.online&&!(['asset','equity'].includes(job.screen.page)&&metric==='qty')
}
async function fillWindow(job){
  if(!currentWindow(job)||document.hidden)return
  const {screen,storage}=job
  const force=job.force
  job.force=job.dirty=false
  const range=chartDetail.viewport
  const {from,to,timeline}=range
  const days=historyPeriod(range)
  const index=screen.page==='index'
  job.message=''
  job.retry=false
  job.missing=false
  const gap=historyGap(timeline.points,from,to,Date.now(),timeline.exchange)
  if(!force&&!gap&&!chartDetail.subset&&!chartDetail.partial){
    chartDetail.status()
    return
  }
  // A new pan must not lose its request if the prior preset is still
  // being fetched. Its reply will be merged independently by timestamp.
  job.loading=true
  chartDetail.status()
  const valid=()=>currentWindow(job)&&!document.hidden
  let wrote=false,unresolved=false
  const unit=cur
  const get=async url=>{
    if(!valid())throw Error('cancel')
    const result=JSON.parse(await call('price',url))
    if(!currentWindow(job))throw Error('cancel')
    return result
  }
  // Exchange feeds have fixed lookback buckets. Avoid repeatedly asking
  // for the same session during weekends, holidays or an empty response.
  const exchangeRequest=symbol=>{
    const k=symbol+':'+days
    if(!force&&job.attempts.get(k)>Date.now())return false
    job.attempts.set(k,Date.now()+60000)
    return true
  }
  let redraw
  const received=()=>{
    wrote=true
    if(!redraw)redraw=requestAnimationFrame(()=>{
      redraw=null
      if(valid()){derive();renderMarket()}
    })
  }
  try{
    if(index){
      if(exchangeRequest(screen.id)){
        wrote=await job.indices.refresh([screen.id],days,true,valid)
      }
    }else{
      const {history,tickers,stocks}=quoteTargets(false)
      if(stocks&&liveStocks()){
        const needed=[...tickers].filter(ticker=>{
          const q=stockQuote(storage,ticker,unit)
          return (!q||historyGap(q.series,from,to,Date.now(),true))&&exchangeRequest(ticker)
        })
        if(needed.length){
          await refreshStocks(needed,unit,storage,get,days,true,
            ()=>valid()&&liveStocks(),true)
          if(valid())received()
        }
      }
      let cursor=0
      async function worker(){
        while(valid()&&cursor<history.length){
          const a=history[cursor++]
          const ticker=a.instrument?.ticker
          if(stocks&&liveStocks()&&ticker&&stockQuote(storage,ticker,unit))continue
          // A wider preset request may already cover the pan. Give it
          // first use of the provider's quota and recheck the local gap.
          const pending=pendingHistory.get(unit+':'+canonicalId(a.coingecko))
          if(pending)await pending
          if(!valid())return
          const previous=getQuote(a,unit,storage,chainMode()).series
          if(!await backfillHistory(a,unit,storage,get,chartDetail.viewport,force,valid))unresolved=true
          const updated=getQuote(a,unit,storage,chainMode()).series
          if(valid()&&updated.length&&previous!==updated)received()
        }
      }
      await Promise.all([worker(),worker()])
    }
    if(redraw){cancelAnimationFrame(redraw);redraw=null}
    if(!currentWindow(job))return
    if(wrote){
      if(!index)derive()
      renderMarket()
    }
    if(!currentWindow(job))return
    const active=chartDetail.viewport
    const missing=historyGap(active.timeline.points,active.from,active.to,Date.now(),active.timeline.exchange)
    job.missing=!!(missing||chartDetail.subset||unresolved)
    if(job.missing&&!job.dirty){
      job.retry=true
      job.message=!active.timeline.exchange&&active.from<Date.now()-365*day-3600000?
          uiText('CoinGecko 最多提供 365 天，尚無更早的報價。可匯入本機行情。'):
        active.timeline.exchange?uiText('此時段可能休市或缺少歷史報價，已保留快取'):
          uiText('這段期間的歷史報價不完整，已保留快取')
    }
    if(wrote||historyLimit(index))await call('prices',JSON.stringify(storage))
  }finally{
    if(redraw)cancelAnimationFrame(redraw)
    job.loading=false
    if(currentWindow(job)){
      chartDetail.status()
      if(job.dirty)queueBackfill()
    }
  }
}
let pollingTokens=false
async function refreshVisibleTokens(){
  // Visibility may change before Android has confirmed focus after unlock.
  const visible=()=>!document.hidden&&!window.Luma?.quoteReturnPending?.()
  if(pollingTokens||!model||!chainMode()||!visible()||navigator.onLine===false||
    activeQuotes||busy||!$('#modal').hidden||!['home','market','watch','holdings','asset','group','equity','pie'].includes(route().page))return
  const screen=route(),storage=cache,unit=cur,epoch=refreshEpoch
  const valid=()=>epoch===refreshEpoch&&storage===cache&&!activeQuotes&&chainMode()&&unit===cur&&
    visible()&&route()===screen&&navigator.onLine!==false
  // Only the visible wallet is eligible. No timer or wallet access is
  // installed in the background worker.
  const targets=priceTargets(quoteTargets(true).candidates,true)
  if(!targets.assets?.length&&!targets.ids.length)return
  pollingTokens=true
  let sent=false
  try{
    const get=async url=>{
      if(!valid())throw Error('cancel')
      sent=true
      return JSON.parse(await call('price',url))
    }
    const paint=()=>{if(valid()){derive();renderMarket()}}
    await refreshTokens(targets,unit,storage,get,false,{valid,progress:paint,routed:true})
    if(valid()&&sent){
      await call('prices',JSON.stringify(storage))
      paint()
    }
  }catch(e){if(valid())fail(e)}
  finally{pollingTokens=false}
}
setInterval(refreshVisibleTokens,5000)
document.addEventListener('visibilitychange',refreshVisibleTokens)
window.addEventListener('online',refreshVisibleTokens)
function quoteTargets(spotOnly,manualUpdate=false,{page,id}=route()){
  if(page==='market')return watchTargets(watchItems(),false,liveStocks(page))
  if(page==='watch')return watchTargets([watchEntry(id)],!spotOnly,liveStocks(page))
  const focus=page==='equity'?equity(id):null
  const stocks=stockScreen(page)||manualUpdate&&liveStocks(page)
  let basis=page==='group'?model.portfolios.find(g=>g.id===id)?.assets||[]:
    page==='asset'?[asset(id)]:focus?focus.members:model.assets
  if(closedMode()&&page==='home'&&!stocks){
    const sold=new Set(model.closedHistory.map(a=>a.mint))
    basis=basis.filter(a=>a.chain!=='solana'||!sold.has(a.mint))
  }
  // Enabling public prices from the wallet loads the same holdings as home.
  const basket=page!=='asset'&&page!=='equity'
  const tracked=a=>!basket||!a.excluded&&(a.qty!==0||a.historyMode==='trades')
  // Excluding a displayed position from totals does not exclude its price.
  const tickers=new Set(basis.filter(stocks?a=>listedStock(a,page):tracked).map(a=>a?.instrument?.ticker).filter(Boolean))
  const candidates=(stocks?[...basis,...model.assets.filter(a=>tickers.has(a.instrument?.ticker))]:basis)
    .filter(a=>a&&(chainMode()||canonicalId(a.coingecko)))
  const history=spotOnly||['holdings','pie'].includes(page)?[]:
    [...new Map(candidates.filter(a=>canonicalId(a.coingecko)&&(page==='asset'||stocks&&tickers.has(a.instrument?.ticker)||
      tracked(a)&&(a.qty!==0||a.historyMode==='trades')))
    .map(a=>[canonicalId(a.coingecko),a])).values()]
  return {history,tickers,candidates,stocks,basket}
}
async function loadPrices(force=false){
  if(navigator.onLine===false)return
  if(activeQuotes)return window.showQuotes()
  const epoch=++refreshEpoch
  const board=route().page==='market'
  const unit=cur,days=board?0:requestedDays(),key=chartKey()
  const custom=customWindow()
  const {history,tickers,candidates,stocks,basket}=quoteTargets(custom)
  const screen=route(),initialZoom=screen.zoom
  const local=cache
  const valid=()=>epoch===refreshEpoch&&state.online&&unit===cur&&navigator.onLine!==false
  const current=()=>valid()&&chartKey()===key
  const mintDetail=chainMode()&&['watch','asset'].includes(screen.page)&&candidates.some(mintPriced)
  if(!history.length&&!stocks&&!mintDetail&&!(board&&candidates.length))return
  let requests=0,ok=0,next=0
  const get=async url=>{
    if(!valid())throw Error('cancel')
    requests++
    if(history.length&&current()&&historyState?.epoch!==epoch){
      historyState={key,days,loading:true,epoch}
      if($('#reading'))renderMarket()
    }
    const data=await call('price',url)
    if(!valid())throw Error('cancel')
    return JSON.parse(data)
  }
  let lastPaint=0
  async function worker(){
    while(next<history.length&&current()&&route()===screen&&screen.zoom===initialZoom){
      const item=history[next++]
      const id=unit+':'+canonicalId(item.coingecko)
      const pending=pendingHistory.get(id)
      if(pending)await pending
      if(!current()||route()!==screen||screen.zoom!==initialZoom)return
      const task=refreshHistory(item,unit,local,get,days,force,basket)
      pendingHistory.set(id,task)
      try{
        const found=await task
        ok+=found
        if(found&&basket&&requests&&current()&&Date.now()-lastPaint>=300){
          lastPaint=Date.now()
          derive()
          renderMarket()
        }
      }finally{
        if(pendingHistory.get(id)===task)pendingHistory.delete(id)
      }
    }
  }
  try{
    if(stocks||board||mintDetail){
      // A slow token provider must not hold back an available stock quote.
      let waitingForTokens=true
      async function loadStocks(){
        if(!stocks||!liveStocks()||!tickers.size||document.hidden||window.Luma?.quoteReturnPending?.())return 0
        const count=await updateStocks(stream,[...tickers],unit,local,get,days,force,
          ()=>current()&&liveStocks()&&!document.hidden,history.length>0||screen.page==='watch')
        if(waitingForTokens&&requests&&current()){derive();renderMarket()}
        return count
      }
      await Promise.all([
        refreshTokens(priceTargets(candidates,chainMode()),unit,local,get,false,{valid:()=>valid()&&!document.hidden})
          .finally(()=>{waitingForTokens=false}),
        loadStocks()
      ])
      if(valid()&&(!board||requests)){
        if(requests)await call('prices',JSON.stringify(local))
        if(valid()){derive();renderMarket()}
      }
      if(stocks&&liveStocks()){
        // Stock bars already include history. Do not request N additional
        // issuer histories just to show a valid underlying quote.
        for(let i=history.length-1;i>=0;i--){
          const key=history[i].instrument?.ticker
          if(key&&stockQuote(local,key,unit))history.splice(i,1)
        }
      }
    }
    await Promise.all([worker(),worker()])
    if(!valid())return
    if(requests&&history.length)await call('prices',JSON.stringify(local))
  }finally{
    if(valid()){
      const redraw=!board&&(requests||historyState?.loading||historyState?.missing!==(ok<history.length))
      historyState={key,days,at:Date.now(),missing:ok<history.length}
      if(redraw){derive();renderMarket()}
    }
  }
}
function start(){
  sheet(uiText('示範帳戶'),note(uiText('數值、價格及交易均為示範資料。建立自己的帳戶後，資料將加密保存在此裝置。'))+
    actionRow('add','plus',uiText('新增地址'),uiText('貼上公開地址'))+
    actionRow('import','import',uiText('匯入 YML'),uiText('沿用原本的 CLI 設定'))+actionRow('new','plus',uiText('手動建立錢包')))
}
async function action(key,id){
  if(key==='trade')return trading()
  if(key==='tradeGroup'&&personal())return trading(null,false,model.portfolios.find(g=>g.id===id))
  if(key==='tradeToken')return trading(asset(id))
  if(key==='tradeOrders')return trading(null,true)
  if(navs.some(([k])=>k===key))return navigate(key,'',true)
  if(['cache','trades','pricefile','folder','rescan','import'].includes(key))return fileAction(key)
  switch(key){
    case 'newsSettings':return bulletinSettings(id||'chain')
    case 'stopNews':await bulletinAccess(id,'no');close();render();break
    case 'reloadNews':close();refreshBulletins(true);break
    case 'publicLink':return openPublic(id)
    case 'orders':return navigate(key)
    case 'ordersSync':return approve('osmosis',null,null,{includeOrders:true})
    case 'orderFilter':route().orderFilter=id;route().limit=25;render();break
    case 'orderDetail':return sheet(uiText('限價單明細'),osmosisView().detail(Number(id)))
    case 'chains':return navigate(key)
    case 'chain':
      if(personal()&&evmChain(id))return navigate('chain',id)
      return asset(id+':@native')?navigate('asset',id+':@native'):navigate('chain',id)
    case 'supplement':return supplement(id)
    case 'indexSettings':return indexSettings()
    case 'index':if(feed)return navigate(key,id)
      break
    case 'toggleIndices':route().expanded=!route().expanded;paintIndices();break
    case 'refreshIndices':close();updateMarkets('indices');break
    case 'stopIndices':await indexAccess('no');close();render();break
    case 'start':return start()
    case 'notifications':return navigate(key)
    case 'liquidityRefresh':return checkLiquidity()
    case 'liquidityDetail':{
      const row=liquidityInbox(liquidityTargets(watch),cache).rows.find(r=>r.key===id)
      if(row)return sheet(row.token.symbol,liquidityDetail(row,{names,stampFull,note})+
        poolPanel({...row.token,quoteApproved:true}))
      break
    }
    case 'watchAdd':{
      // "Show more" passes a mode and has no fixed destination or ordering.
      const {current,mode,catalog}=watch
      const direct=!id&&current?{listId:current.id,catalog:catalog[mode],pinned:new Set(current[mode])}:null
      return navigate('browse',id||mode,false,{direct})
    }
    case 'watchChoose':return chooseWatchLists([id])
    case 'watchMore':
      route().limit=(route().limit||40)+40
      renderWithLogos($('#results'),browseRows())
      break
    case 'watchBatch':
      route().batch=route().batch?null:new Map()
      renderWithLogos($('#results'),browseRows())
      break
    case 'watchPick':{
      const {batch,id:mode}=route()
      const member=browseList()?.[mode].includes(id)??false
      const checked=batch.get(id)??member
      if(checked===member)batch.set(id,!checked)
      else batch.delete(id)
      renderWithLogos($('#results'),browseRows())
      break
    }
    case 'watchBatchAdd':return chooseWatchLists([...route().batch.keys()],true)
    case 'watchCancel':return cancelWatchEdit()
    case 'watchDone':return saveWatchOrder()
    case 'watchLists':return watchLists()
    case 'watchTab':
    case 'watchSelect':return id===watch.current?.id?close():saveWatch({active:id})
    case 'watchNewTab':
    case 'watchNew':return nameList()
    case 'watchRename':return nameList(id)
    case 'watchDelete':return deleteList(id)
    case 'watchOrder':return orderLists()
    case 'watch':return navigate(key,id)
    case 'quickSearch':
      navigate('market','',true)
      $('#search').focus({preventScroll:true})
      break
    case 'clearQuery':{
      const field=$('#search')
      field.value=''
      field.oninput()
      field.focus({preventScroll:true})
      break
    }
    case 'resetFilter':
      query=''
      route().held=false
      render()
      break
    case 'held':route().held=!route().held;render();break
    case 'openSlice':return id.startsWith('issuers:')?showAllocation(id):navigate(id.startsWith('equity:')?'equity':'asset',id)
    case 'allocation':return showAllocation()
    case 'chartZoom':return chartDetail?.adjust?.(id)
    case 'retryWindow':return queueBackfill(true)
    case 'scoreInfo':return sheet(uiText('平衡分數'),note(uiText('分數越接近 10，表示持倉比重越接近目標。每個有目標的標的都會計入差距，同一股票的發行商部位會合併計算。'))+note(uiText('尚未設定目標、同一標的的目標互相衝突或市值不完整時，分數顯示「—」。')))
    case 'languages':return languageMenu()
    case 'setLanguage':return setLanguage(id)
    case 'logoSettings':return logoSettings()
    case 'appearance':return appearance()
    case 'theme':
      await call('appearance',id)
      document.documentElement.dataset.theme=id
      close();render();break
    case 'dismissLaunch':return dismissLaunch()
    case 'launchSettings':
      dismissLaunch()
      if(personal())return refreshSheet()
      navigate('wallet','',true)
      return $('.launchSync')?.scrollIntoView({block:'center'})
    case 'launchSync':case 'launchQuotes':case 'returnQuotes':return toggleLaunch(key)
    case 'tiaWatch':case 'seiWatch':case 'osmosisWatch':
    case 'solanaWatch':case 'ethereumWatch':case 'arbitrumWatch':return toggleBalanceWatch(key.slice(0,-5))
    case 'resetPrompts':
      await save({approvals:{}})
      refreshSheet()
      notify(uiText('已恢復所有鏈的同步提示'))
      break
    case 'close':return close()
    case 'ok':if(sheetAction)return sheetAction();break
    case 'back':return window.goBack()
    case 'new':return setRaw(blank,true)
    case 'asset':case 'group':case 'holdings':case 'equity':return navigate(key,id)
    case 'viewMode':return viewMode(id)
    case 'quoteMenu':return quoteMenu()
    case 'quoteStatus':return sheet(uiText('報價狀態'),`<div id="quoteReport" aria-live="polite">${chartDetail.report}</div>`)
    case 'stockErrors':return sheet(stockText(quoteAgeDays).details,`<div id="stockReport" aria-live="polite">${stockReport()}</div>`)
    case 'refreshStockTokens':return refreshStockTokens(true)
    case 'stockTokenInfo':return stockTokenInfo(id)
    case 'priceSource':close();return priceSource(id)
    case 'tradeGap':return editTradeGap()
    case 'alerts':return priceWarnings()
    case 'quantity':return editQty(asset(id))
    case 'equityCost':return equityCostSheet(equity(id))
    case 'costInfo':return costSheet(asset(id))
    case 'editCost':return editCost(asset(id))
    case 'clearCost':return confirmBox(uiText('移除手動成本？'),uiText('移除這筆設定，恢復使用其他適用的成本資料。'),uiText('確認移除'),()=>saveCost(asset(id),null))
    case 'showHistory':return historySheet()
    case 'loadHistory':clearTimeout(pendingPrice);loadPrices(true).catch(fail);break
    case 'metric':delete route().zoom;metric=id;render();lazyHistory();break
    case 'eye':concealed=!concealed;render();break
    case 'span':delete route().zoom;span=+id;render();lazyHistory();break
    case 'more':route().limit=(route().limit||25)+50;render();break
    case 'sort':return sheet(uiText('持倉排序'),[['value',uiText('市值由高到低')],['change',uiText('漲幅由高到低')],['name',uiText('資產名稱')]].map(([k,s])=>actionRow('sorted','sort',s,'',k,sort===k?icon('check'):'')).join(''))
    case 'sorted':sort=id;close();render();break
    case 'currency':{
      if(!personal())return start()
      const options=[...new Set([cur,...quickCurrencies()])].filter(v=>/^[A-Z]{3,5}$/.test(v))
      return sheet(uiText('顯示幣別'),options.map(v=>actionRow('unit','wallet',v,'',v,cur===v?icon('check'):'')).join(''))
    }
    case 'unit':await save({currency:id});close();if(state.online)updateMarkets();break
    case 'add':return addAddress({sheet,names,raw:state.raw||blank,cfg:personal()?cfg:parseConfig(blank),
      save:raw=>setRaw(raw,!personal())})
    case 'edit':return editAddresses({sheet,names,chain:id,cfg,raw:state.raw,nodes:state.solanaNodes||[],
      save:(raw,backups,solanaAuto)=>setRaw(raw,false,{backups,solanaAuto})})
    case 'tokens':return navigate(key)
    case 'toggleEvmToken':{
      const [chain,mint]=id.split(':')
      const current=state.nativeDetails?.[chain],info=current?.discovered?.[mint]
      if(!evmChain(chain)||!info?.spam)return
      const discovered={...current.discovered,[mint]:{...info,visible:!info.visible}}
      return save({nativeDetails:{...state.nativeDetails,[chain]:{...current,discovered}}})
    }
    case 'editToken':return walletTokenEditor(id===''?undefined:walletTokens()[Number(id)])
    case 'assetToken':{
      if(!asset(id))return navigate('tokens')
      const matches=walletTokens().filter(e=>e.chain+':'+e.mint===id)
      if(matches.length===1)return walletTokenEditor(matches[0])
      navigate('tokens')
      $('#search').value=asset(id).mint
      $('#search').oninput()
      break
    }
    case 'fiat':return editCurrencies({sheet,units:quickCurrencies(),builtInUnits,raw:state.raw,cur,save:(raw,currency)=>setRaw(raw,false,{currency})})
    case 'walletGroups':
      if(!cfg.solana.portfolios.length)return editBasket('')
      return sheet(uiText('投資組合'),actionRow('basket','plus',uiText('新增投資組合'))+
        cfg.solana.portfolios.map((p,i)=>actionRow('basket','pen',p.name,Object.keys(p.tokens).length+' '+uiText('項資產'),'p'+i)).join(''))
    case 'basket':return editBasket(id)
    case 'raw':
      sheet(uiText('編輯 YML'),'<textarea id="yaml" autocorrect="off" autocapitalize="off" spellcheck="false"></textarea>'+note(uiText('可修改代幣、權重和手動成本。儲存前會檢查格式。')),uiText('檢查並儲存'),()=>setRaw($('#yaml').value),'source')
      $('#yaml').value=state.raw
      return
    case 'export':return sheet(uiText('匯出 YML'),note(uiText('匯出的原始設定未加密，可能包含公開地址和節點金鑰。請選擇本機儲存空間。交易和價格快取不會寫入 YML。'))+
      (cfg.solana.portfolios.length>1?uiText('<label class="check"><input type="checkbox" id="portable">將重複的 portfolio 合併為清單</label>')+note(uiText('預設保留原格式。若其他 YAML 工具不接受重複欄位，可勾選此項。')):''),
      uiText('選擇儲存位置'),async()=>{await call('export',$('#portable')?.checked?portableConfig(state.raw):state.raw);close();notify(uiText('已匯出 YML'))})
    case 'files':return localFiles()
    case 'rpcUsage':return usageSheet()
    case 'report':return recentReport()
    case 'recheck':return approve('solana',undefined,{recheck:true})
    case 'evmFullScan':return approve(id,undefined,undefined,{forceFullScan:true})
    case 'evmScan':return approve(id,undefined,undefined,{configureEvm:true})
    case 'repairTrades':return repairTrades()
    case 'movement':return tradeSheet(asset(route().id).mint,id)
    case 'excludeReceipt':case 'restoreReceipt':return confirmReceipt(id,key==='restoreReceipt')
    case 'reviewResult':if(state.review)return tradeSheet(state.review.mint,state.review.signature)
      break
    case 'applyReview':{
      const review=state.review
      if(!review?.different)return
      return confirmBox(review.payments?uiText('補回這筆交易的付款？'):uiText('更新這筆代幣紀錄？'),
        review.payments?uiText('只加入這筆交易缺少的 USDC／USDT 變化，並重新推算成本。持倉餘額不變。'):
        uiText('將以剛才核對的結果取代這筆交易中此代幣的本機紀錄，包含手動匯入的變化。目前持倉不變。'),uiText('確認更新'),async()=>{
        await save({rows:applyReview(state.rows,review),review:null})
        close();notify(uiText('已更新交易紀錄，持倉餘額不變'))
      })
    }
    case 'refresh':return refreshSheet()
    case 'approve':return approve(id)
    case 'syncAll':return approve()
    case 'syncOne':return chooseChain()
    case 'prices':return prices()
    case 'poolSettings':return poolSettings()
    case 'confirmPool':return confirmPool(id)
    case 'refreshPools':pools.refresh();break
    case 'closedQuotes':return toggleClosed()
    case 'bookSettings':return bookSettings(id)
    case 'bookVenue':route().bookVenue=id;render();break
    case 'refreshBook':books.refresh();break
    case 'routePrices':return selectProvider(true)
    case 'legacyPrices':return selectProvider(false)
    case 'jupiterKey':case 'compareKey':return providerKey(key)
    case 'sourceReport':return sheet(marketCopy().sources,sourceReport())
    case 'fetch':close();updateMarkets();break
    case 'disableStocks':return changeView({equityLive:false,equityApproved:false})
    case 'disable':await routeSync.stop();stockTokens.stop();await stopQuotes();++refreshEpoch;await call('allow','no');await save({online:false,equityLive:false,equityApproved:false,chainQuotes:false,closedQuotes:false,orderBooks:false,osmosisBooks:false});close();notify(uiText('公開行情已關閉'));break
    case 'clear':return confirmBox(uiText('清除本機資料？'),uiText('將永久刪除設定、持倉、交易紀錄和價格快取。已匯出的檔案不受影響。'),uiText('永久清除'),async()=>{
      await routeSync.stop();stockTokens.stop();stopIndexStream();stopStockStream();await stopQuotes();++refreshEpoch;await call('syncForget')
      feed=null;notices.chain=notices.stock=null;await call('clear');setCompareEnabled(false);clearDock()
      pendingFills.clear();state=empty('');cache={};derive();configureWatches();desk?.disconnect();navigate('home','',true)
    },'danger')
  }
}
document.addEventListener('click',async e=>{
  if(e.target===$('#modal')&&canDismissSheet())return close()
  const button=e.target.closest('button[data-action]')
  if(!button)return
  const key=button.dataset.action
  if(key==='routeShow')return window.showRoutes()
  if(key==='routeCancel')return routeSync.stop().catch(fail)
  if(key==='quoteShow')return window.showQuotes()
  if(key==='quoteHide')return call('syncHide').catch(fail)
  if(key==='quoteCancel')return stopQuotes().catch(fail)
  if(activeSync){
    if(key==='cancel')return call('syncPause',activeSync.id).catch(fail)
    if(key==='syncHide')return call('syncHide').catch(fail)
    if(key==='syncMin')return close()
    if(['syncShow','syncAll','syncOne','approve','recheck','repairTrades'].includes(key))return activeSync.open()
    if(['new','applyReview','editCost','clearCost','supplement','quantity','add','edit','toggleEvmToken','editToken','assetToken','walletGroups','fiat','basket','raw','clear','import','cache','trades','folder','rescan','resetPrompts'].includes(key))
      return notify(uiText('正在同步，請先暫停再修改錢包資料'))
  }
  if(key==='dismissResult')return clearDock()
  if(key==='syncShow'&&syncResult)return showSavedResult()
  if(busy&&!['back','home','pie','wallet','market','asset','group','watch','notifications','eye','span','metric','more','close'].includes(key)){
    notify(uiText('正在處理，請稍候'));return
  }
  await runAction(()=>action(key,button.dataset.id))
})
async function runAction(run){
  const outer=!busy
  if(outer)busy=true
  try {await run()}
  catch(e){fail(e)}
  finally{if(outer)finishAction()}
}
async function init(){
  $('nav').setAttribute('aria-label',uiText('主要導覽'))
  try{
    state=JSON.parse(await call('read','profile')||'null')||empty('')
    cache=JSON.parse(await call('read','prices')||'{}')
    if(personal())setCompareEnabled(await call('compareKey').catch(()=>'no')==='yes')
    await indexAccess()
    await bulletinAccess('chain')
    await bulletinAccess('stock')
    derive()
    await allowPrices()
    if(chainMode())await stockTokens.load().catch(fail)
    const session=await call('syncWatch')
    const quotes=await call('quoteWatch')
    const routes=chainMode()&&await call('quoteRoutesWatch')
    const startChains=freshLaunch&&launchSettings.launchSync
    showLaunchHint=startChains&&window.Luma?.takeLaunchHint?.()
    render()
    if(quotes)followQuotes(Promise.resolve(quotes))
    if(routes)routeSync.restore(routes)
    window.onQuoteReturn=onQuoteReturn
    document.addEventListener('visibilitychange',onQuoteReturn)
    window.onBalanceEvent=(chain,...args)=>balanceFeeds[chain]?.event(...args)
    window.onBalanceVisibility=visible=>{balancesVisible=visible;configureWatches()}
    document.addEventListener('visibilitychange',configureWatches)
    window.onBalanceVisibility(window.Luma?.balancesVisible?.()??true)
    const returning=window.Luma?.quoteReturnPending?.()
    if(returning)onQuoteReturn()
    else if(freshLaunch&&launchSettings.launchQuotes)automaticQuotes(true)
    // Keep trading lazy for users without monitors. Never start wallet login,
    // strategy workers or a recurring job from the normal quote service.
    if(personal())call('strategies').then(async text=>{
      if(text&&JSON.parse(text).entries?.some(e=>e.monitor&&!e.paused)){
        const trading=await tradingDesk()
        await trading.strategies.refreshActive()
      }
    }).catch(()=>{})
    if(session)return await followSync(JSON.parse(session),!!window.Luma?.openSync?.())
    if(!freshLaunch&&!returning){
      if(!quotes)lazyHistory()
      else if(liveStocks()&&!document.hidden&&route().page!=='trade')stream?.watch(quoteTargets(true,true).tickers,cur)
    }
    if(!personal())return
    // Only a manual sync may request consent. One unapproved chain must
    // never block other chains or open a review sheet at startup.
    const jobs=startChains?syncPlan(cfg,state.approvals).filter(j=>j.remembered):[]
    if(!jobs.length)return recentReport(true).catch(fail)
    busy=true
    try{await sync(jobs,[],true,true)}
    catch(e){fail(e)}
    finally{finishAction()}
  }catch(e){
    $('#main').innerHTML=emptyView(uiText('暫時無法開啟本機資料，請重新啟動 App。')+esc(uiText(e.message)))
  }
}
observeLogos()
init()


// A basket edits only its own YAML rules. Removing a row does not remove
// the on-chain holding or transaction history.
function editBasket(id){
  const index=id===''?-1:Number(id.slice(1))
  editPortfolio({sheet,cfg,index,assets:model.assets,targetConflict,
    save:(name,tokens)=>setRaw(upsertPortfolio(state.raw,index,name,tokens),false,{toPie:route().page!=='wallet'})})
}
