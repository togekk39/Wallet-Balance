import {pullToRefresh} from './pull.js'
import {call} from './bridge.js'
import {buildPortfolio, chartHoldings, tokenMovements} from './portfolio.js'
import {stockQuote,refreshStocks,spreadLimit} from './equities.js'
import {parseConfig, editConfig, upsertPortfolio, portableConfig} from './config.js'
import {getQuote, refreshPrices, refreshHistory, mergePriceFile, canonicalId} from './quotes.js'
import {cliBalances, cliCosts, mergeTransactions} from './chain.js'
import {solKey,watchedMints} from './spl.js'
import {endpoints, solanaBackups, applyReview} from './rpc.js'
import {owners, permissionScope, validApprovals, syncPlan} from './sync.js'
import {automaticSolana,withNodes,refreshDirectory} from './solana-directory.js'
import {demo} from './demo.js'
import {esc, icon, mark, brand, ring, colors} from './icons.js'
import {chartWindow, plot, scrub, spark} from './chart.js'

const names={solana:'Solana',ethereum:'Ethereum',arbitrum:'Arbitrum',tia:'Celestia',sei:'Sei',osmosis:'Osmosis',ux:'UX / Umee'}
const ticker={NVDA:'NVIDIA',AAPL:'Apple',TSLA:'Tesla',MSFT:'Microsoft',AMZN:'Amazon',ASML:'ASML',INTC:'Intel',SOL:'Solana',ETH:'Ethereum',BTC:'Bitcoin',GOOGL:'Alphabet',META:'Meta',AMD:'AMD',TSM:'TSMC',PLTR:'Palantir'}
const $=s=>document.querySelector(s)
const day=86400000, spans={1:'1日',7:'1週',30:'1月',90:'3月',365:'1年',999:'全部'}
const blank='fiat: [USD, TWD, EUR]\ninclude_sol_stake: false\ninclude_spl: true\nsolana:\n  addresses: []\n  tokens: {}\n'
const empty=raw=>({raw,solanaNodes:[],solanaAuto:null,solanaDirectory:[],approvals:{},cooldowns:{},rows:[],review:null,splChecked:0,holdings:{},costs:{},sync:{},dates:{},receipts:{},folder:'',online:false,stockView:false,equityLive:false,equityApproved:false})
const known=Number.isFinite
let state, cache, cfg, model, example, cur, stack=[{page:'home'}], span=30, metric='price', sort='value', filter='all', query='', concealed=false
let sheetAction, busy=false, activeSync, syncResult, timer, scrubbing, refreshEpoch=0, pendingPrice=null
const route=()=>stack[stack.length-1]
const personal=()=>!!state.raw
const asset=id=>model.assets.find(a=>a.id===id)
const view=()=>model.stockView||model
const group=id=>view().portfolios.find(p=>p.id===id)
const equity=id=>{
  const parent=stack[stack.length-2]
  return (parent?.page==='group'?group(parent.id)?.assets:view().assets)?.find(a=>a.id===id)
}
const wantsStocks=()=>state.stockView&&state.equityLive
const liveStocks=()=>wantsStocks()&&state.online&&state.equityApproved&&personal()
const allowPrices=()=>call('allow',!state.online?'no':liveStocks()?'stocks':'yes')
const fmt=(v,min=2,max=min)=>known(v)?v.toLocaleString('en-US',{minimumFractionDigits:min,maximumFractionDigits:max}):'—'
const amount=v=>known(v)&&v!==0&&Math.abs(v)<1e-8?v.toLocaleString('en-US',{maximumSignificantDigits:6}):fmt(v,0,9)
const prefix=()=>({USD:'$',EUR:'€',TWD:'NT$',HKD:'HK$',GBP:'£',JPY:'¥',CNY:'¥'})[cur]||cur+' '
const money=(v,price=false)=>known(v)?(v<0?'−':'')+prefix()+fmt(Math.abs(v),2,price&&Math.abs(v)<1?8:2):'—'
const privateText=s=>concealed?'••••':s
const pc=(v,sign=true)=>known(v)?(sign&&v>0?'+':'')+fmt(v)+'%':'—'
const dir=v=>!known(v)?'muted':v<0?'neg':'pos'
const pct=v=>`<span class="${dir(v)}">${pc(v)}</span>`
const short=s=>s.length>20?s.slice(0,9)+'…'+s.slice(-7):s
const dt=t=>t?new Date(t).toLocaleString('zh-TW',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}):'—'
const attr=(action,data='')=>`data-action="${action}" data-id="${esc(data)}"`
const btn=(key,body,data='',cls='',label='')=>`<button type="button" class="${cls}" ${attr(key,data)} ${label?'aria-label="'+esc(label)+'"':''}>${body}</button>`
const ib=(key,glyph,label,id='')=>btn(key,icon(glyph),id,'iconbtn',label)
const title=(s,right='')=>`<div class="heading"><h2>${s}</h2>${right}</div>`
const note=s=>`<p class="note">${s}</p>`
const emptyView=(text,button='')=>`<div class="empty">${text}${button}</div>`
const actionRow=(key,glyph,label,detail='',data='',tail=icon('right',18))=>btn(key,`<span class="tile">${icon(glyph,20)}</span><span class="stretch">${esc(label)}${detail?`<small>${esc(detail)}</small>`:''}</span>${tail}`,data,'actionrow')
const link=(key,text,id='')=>btn(key,esc(text)+icon('right',16),id,'textbtn')
const stat=(name,v)=>`<div><small>${name}</small><b>${privateText(v)}</b></div>`
const navs=[['home','總覽'],['market','行情'],['pie','組合'],['wallet','錢包']]
const latest=series=>series.length?series[series.length-1][0]:0
function slice(series,days){
  const after=latest(series)-days*day
  return series.filter(pt=>pt[0]>=after)
}
function derive(){
  const now=Date.now()
  const choice=state.stockView?{requested:state.equityLive,get:symbol=>{
    if(!personal())return example.stock(symbol)
    if(liveStocks())return stockQuote(cache,symbol,cur,now)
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
    model=buildPortfolio(cfg,state.holdings,state.rows,(a,c)=>getQuote(a,c,cache),cur,now,state.costs,choice)
  }
}
async function save(patch,repaint=true){
  const displayOnly=Object.keys(patch).every(k=>['currency','online','stockView','equityLive','equityApproved'].includes(k))
  if(activeSync&&displayOnly){
    // Patch the latest encrypted snapshot without writing stale wallet data.
    await call('display',JSON.stringify(patch))
    state={...state,...patch}
  }else{
    const next={...state,...patch}
    await call('profile',JSON.stringify(next))
    state=next
    if('raw' in patch)await call('syncForget')
    if(!displayOnly)clearDock()
  }
  if(repaint){derive();render()}
}
function notify(msg,ms=3800){
  const node=$('#status')
  clearTimeout(timer)
  node.textContent=msg
  node.hidden=false
  timer=setTimeout(()=>node.hidden=true,ms)
}
function fail(e){
  if(e.message==='cancel')return
  const text=e instanceof TypeError||e instanceof SyntaxError?'資料格式無效，請檢查檔案':e.message||'操作失敗'
  const err=$('#error')
  if(err){err.textContent=text;err.hidden=false}
  else notify(text,5200)
}
function close(){
  $('#modal').hidden=true
  $('#modal').innerHTML=''
  document.body.classList.remove('locked')
  sheetAction=null
}
function sheet(name,content,ok='',action=null,style=''){
  $('#status').hidden=true
  sheetAction=action
  document.body.classList.add('locked')
  $('#modal').innerHTML=`<section class="sheet ${style}" role="dialog" aria-modal="true" aria-label="${esc(name)}">
    <div class="sheettitle"><h2>${esc(name)}</h2>${ib('close','close','關閉')}</div>
    <div class="body">${content}</div><p id="error" hidden></p>
    ${ok?btn('ok',esc(ok),'','primary') : ''}</section>`
  $('#modal').hidden=false
}
function confirmBox(name,text,ok,action,style=''){
  sheet(name,note(text),ok,action,style)
}
function navigate(page,id='',root=false){
  const current=route()
  current.scroll=scrollY
  if(root) stack=[]
  stack.push({page,id})
  if(page==='asset'||page==='equity')metric='price'
  query=''
  close()
  render(true)
  scrollTo(0,0)
  lazyHistory()
}
window.goBack=()=>{
  if(!$('#modal').hidden){close();return true}
  if(stack.length>1){stack.pop();render(true);scrollTo(0,route().scroll||0);lazyHistory();return true}
  if(route().page!=='home'){navigate('home','',true);return true}
  return false
}

function header(name='',sub=false){
  const badge=personal()?ib('refresh','more','更新資料'):
    btn('import',icon('import',16)+'匯入 YML','','pill')
  const logo=`<span class="brand">${brand}Luma</span>${personal()?'':btn('start','示範帳戶','','sample')}`
  return `<header>${sub?ib('back','back','返回'):''}<div class="stretch">${name?`<h1>${name}</h1>`:logo}</div>
  ${sub&&personal()?btn('currency',cur+icon('down',16),'','currency'):''}${badge}</header>`
}
function summary(current,initial,t,kind,shortRange=false,end=current){
  const price=kind==='price', quantity=kind==='qty'
  const format=v=>quantity?amount(v):money(v,price)
  const change=known(end)&&known(initial)?end-initial:null
  const ratio=known(change)&&initial>0?100*change/initial:null
  const label=t?dt(t):end!==current?'部分持倉':shortRange?'可用期間':({1:'近 24 小時',7:'近 1 週',30:'近 1 個月',90:'近 3 個月',365:'近 1 年',999:'全部期間'})[span]
  const diff=known(change)?`<b class="${dir(change)}">${icon(change<0?'fall':'up',16)}${format(Math.abs(change))}${known(ratio)?' ('+pc(ratio,false).replace('-','')+')':''}</b>`:''
  return `<div class="big">${price?format(current):privateText(format(current))}</div>
    <div class="gain">${!price&&concealed?'':diff}<span>${diff?label:t?dt(t):'尚無足夠歷史資料'}</span></div>`
}
const chartKey=()=>JSON.stringify([route().page,route().id,cur,span,state.stockView,state.equityLive])
const stampFull=t=>new Date(t).toLocaleString('zh-TW',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
let historyState, chartDetail
function graph(item,kind='value',home=false){
  const price=kind==='price', qty=kind==='qty'
  const now=Date.now()
  const {series,subset}=price?{series:item.series}:qty?{series:item.qtySeries}:
    chartHoldings(item,span===999?0:now-span*day,now)
  const range=chartWindow(series,span,now)
  const {points:data,partial,low,high}=range
  const first=data.length>1?data[0][1]:null
  const prev=`<div class="label">${home?'總資產':price?(item.equity?sourceLabel(item):'代幣價格'):qty?(item.equity?'等值股數':'持有數量'):'持倉市值'}
    ${home?btn('currency',cur+icon('down',14),'','currency'):''}
    ${!price?btn('eye',icon(concealed?'hide':'eye',18),'','quiet','顯示或隱藏金額'):''}</div>`
  const pending=historyState?.key===chartKey()&&historyState.loading&&!qty
  const unavailable=historyState?.key===chartKey()&&historyState.missing&&!qty
  const noBalance=home&&!Object.keys(state.holdings).length
  const noId=price&&!item.equity&&!canonicalId(item.coingecko)
  const limited=state.online&&cache.geckoRetry>now&&!liveStocks()
  const incomplete=partial||subset||data.length<2||unavailable
  const canLoad=!qty&&!noBalance&&!noId&&personal()
  const help=noBalance?'匯入餘額快取，或查詢公開地址':noId?'請在錢包設定這個代幣的 CoinGecko ID':
    qty?'沒有這段期間的持倉紀錄':pending?'正在取得歷史行情…':
    !state.online?'尚無此期間的歷史價格':limited?'行情服務暫時限制查詢':'此期間的歷史報價不足'
  const retry=canLoad&&!pending&&!limited?(state.online?btn('loadHistory','重新下載','','textbtn'):btn('prices','開啟公開行情','','textbtn')):''
  const chart=data.length>1?plot(range,qty):emptyView(help,noBalance||noId?link('wallet','管理錢包'):retry)
  const daily=Object.keys(spans).map(n=>btn('span',spans[n],n,span===+n?'on':'')).join('')
  const original=summary(item[kind],first,0,kind,partial,subset?data[data.length-1][1]:undefined)
  scrubbing=()=>scrub(range,p=>{$('#reading').innerHTML=p?summary(p[1],first,p[0],kind):original},qty)
  const mode=({current:'依目前數量回推',mixed:'依交易及目前數量推估',trades:'依交易回推持倉'})[item.historyMode]
  const stamp=price?item.sourceTime||item.time:latest(data)
  const syncing=Object.values(state.sync).some(s=>!s.complete)
  const info=[item.partial?'僅計入有報價的持倉':'',!price&&mode?mode:'',!price&&syncing?'交易尚未同步完成':'',stamp?'截至 '+dt(stamp):'',
    price&&item.source==='stock'?'Yahoo Finance':'',price&&item.fxTime?'匯率 '+dt(item.fxTime):''].filter(Boolean)
  const title=price?'歷史價格':qty?'持倉紀錄':'歷史市值'
  const value=v=>price?money(v,true):privateText(qty?amount(v):money(v))
  chartDetail={data,subset,title,value:price?v=>prefix()+fmt(v,2,8):value}
  const stats=data.length?btn('showHistory',
    `<span><small>區間最低</small><strong>${value(low)}</strong></span><span><small>區間最高</small><strong>${value(high)}</strong></span>`+
    `<span>${title}${icon('right',15)}</span>`,'','rangeSummary'):''
  const status=!canLoad?'':pending?'正在載入'+spans[span]+'走勢…':incomplete&&limited?'行情服務暫停查詢至 '+dt(cache.geckoRetry):
    unavailable?'部分歷史報價未能取得，已保留快取':partial&&data.length>1?'僅有 '+dt(data[0][0])+' 起的部分資料':''
  return `<div class="hero">${prev}<div id="reading">${original}</div>${chart}
    <div class="periods">${daily}</div>${stats}
    ${subset?`<p class="coverage">${subset}</p>`:''}
    ${status?`<div class="historyStatus" role="status">${status}${data.length>1?retry:''}</div>`:''}
    ${personal()&&info.length?`<div class="asof">${info.join(' · ')}</div>`:''}</div>`
}

function historySheet(){
  const {data,subset,title,value}=chartDetail
  const label=title+' · '+spans[span]
  sheet(label,note((subset?subset+'。':'')+'本機時間，最新在前。共 '+data.length+' 筆。')+
    '<div id="observations"></div><div id="moreObservations"></div>')
  let next=data.length
  function append(){
    const end=Math.max(0,next-50)
    const rows=data.slice(end,next).reverse()
    $('#observations').insertAdjacentHTML('beforeend',rows.map(([time,v])=>
      `<div class="observation"><time>${stampFull(time)}</time><b>${value(v)}</b></div>`).join(''))
    next=end
    const more=$('#moreObservations')
    more.innerHTML=next?'<button type="button" class="soft">顯示更早紀錄</button>':''
    if(next)more.firstChild.onclick=append
  }
  append()
}
function groupCard(g){
  return btn('group',`${ring(g)}<div class="stretch"><strong>${esc(g.name)}</strong><b>${privateText(money(g.value))}</b>
    <small>${privateText(pct(g.change))} <span>${wantsStocks()?'漲跌':'24h'}</span></small></div>`,g.id,'basket')
}
function row(a,market=false){
  const name=ticker[a.symbol.replace(/x$|on$/,'')]
  const label=typeof name==='string'?name:names[a.chain]
  const desc=market?label+(a.stock?' · 股票代幣':label===names[a.chain]?'':' · '+names[a.chain]):privateText((known(a.qty)?amount(a.qty):'—')+' '+esc(a.symbol))
  const secondary=market?esc(desc):desc
  const series=slice(a.series,1)
  const details=market?money(a.price,true):privateText(money(a.value))
  return btn('asset',`${mark(a.symbol)}<div class="stretch"><strong>${esc(a.symbol)}</strong><small>${secondary}</small></div>
    ${spark(series.length>1?series:slice(a.series,30),a.change)}
    <div class="right"><strong>${details}</strong><small>${pct(a.change)}</small></div>`,a.id,'asset')
}
function sourceLabel(a){
  return ({stock:personal()?'股票報價':'示範股價',average:'代幣均價',fallback:'暫用代幣均價',none:'尚無報價'})[a.source]
}
function priceSwitch(){
  const selected=state.equityLive?'stock':'mean'
  return `<div class="quoteSwitch"><span>估值依據</span><div role="group" aria-label="股票估值依據">${
    [['stock','股票報價'],['mean','代幣均價']].map(([id,name])=>
      `<button ${attr('priceSource',id)} aria-pressed="${selected===id}">${name}</button>`).join('')
  }</div></div>`
}
function viewSwitch(){
  return `<div class="tabs viewMode" role="group" aria-label="持倉顯示模式">${
    [['token','代幣模式'],['stock','股票模式']].map(([id,name])=>{
      const selected=(id==='stock')===!!state.stockView
      return `<button ${attr('viewMode',id)} aria-pressed="${selected}" class="${selected?'on':''}">${name}</button>`
    }).join('')
  }</div>`+(state.stockView?priceSwitch():'')
}
function warningText(a){
  const spread=a.spread>=spreadLimit-1e-9?'發行商價差 '+pc(a.spread,false):''
  const drift=a.divergence>=spreadLimit-1e-9?'偏離股價 '+pc(a.divergence,false):''
  return [spread,drift].filter(Boolean).join(' · ')
}
function viewNotice(assets){
  if(!state.stockView)return ''
  const stocks=assets.filter(a=>a.equity)
  if(!stocks.length)return note('目前沒有可合併的股票代幣，其他資產保留原樣。')
  const warnings=stocks.filter(a=>a.warning)
  const unavailable=stocks.filter(a=>a.source==='fallback')
  const missing=stocks.filter(a=>a.source==='none')
  const quote=state.equityLive?[
    stocks.some(a=>a.source==='stock')?(personal()?'Yahoo Finance · 報價可能延遲':'示範股票報價'):'',
    unavailable.length?unavailable.length+' 項暫用代幣均價':''
  ].filter(Boolean).join(' · '):'每家發行商各計一份報價，取算術平均'
  return (warnings.length?btn('alerts',`<b aria-hidden="true">!</b><span class="stretch">${warnings.length} 項報價偏離達 ${spreadLimit}%</span>${icon('right',16)}`,'','priceAlert'):'')+
    `<div class="valuationInfo">${[quote,missing.length?missing.length+' 項無報價':''].filter(Boolean).join(' · ')}</div>`
}
function priceWarnings(){
  const current=route().page==='group'?group(route().id):view().total
  const rows=current.assets.filter(a=>a.warning)
  sheet('報價偏離警示',note('發行商最高價與最低價之差除以均價，或任一代幣報價相對股價的偏離達 '+spreadLimit+'% 時提醒。均價仍納入所有有效報價。')+
    rows.map(a=>actionRow('equity','market',a.symbol,warningText(a),a.id)).join(''))
}
function equityRow(a,allocation=false){
  const holding=privateText(amount(a.qty)+' 股等值')
  const value=privateText(money(a.value))
  const weight=a.excluded?'未計入':privateText(pc(a.actual_pct,false)+' / '+pc(a.target_pct,false))
  const source=sourceLabel(a)
  const stale=a.time&&Date.now()-a.time>15*60000
  const info=[source,stale?'快取':'',a.excluded?'未計入':''].filter(Boolean).join(' · ')
  return btn('equity',`${mark(a.symbol)}<div class="stretch"><strong>${esc(a.symbol)}</strong>
    <small>${holding}</small><small class="sourceText">${info}</small>
    ${a.warning?`<small class="warningText">! ${warningText(a)}</small>`:''}</div>
    <div class="right"><strong>${value}</strong><small>${money(a.price,true)} / 股</small>
    <small>${allocation?weight:pct(a.change)}</small></div>`,a.id,'asset equity')
}
function equityDetail(a){
  const modes=[['price','價格'],['value','市值'],['qty','股數']]
  const quotes=a.issuers.map(r=>`<div class="observation"><span>${esc(r.issuer)}<small>${r.time?stampFull(r.time):'尚無有效時間'}</small></span>
      <strong>${money(r.price,true)}</strong></div>`).join('')
  const hint=a.source==='fallback'?'未取得近期股價或匯率，暫用代幣均價。':
    a.source==='stock'?personal()?'使用 Yahoo Finance 最近成交價，行情可能延遲。':'此頁使用模擬股價。':
    a.source==='average'?'採各發行商可用報價的算術平均。':'目前沒有可用報價。'
  const valuation=a.hideCost?'':stat('合計成本',money(a.cost))+stat('未實現損益',money(a.pnl))
  return header(mark(a.symbol)+esc(a.symbol),true)+priceSwitch()+
    `<div class="tabs">${modes.map(([k,s])=>btn('metric',s,k,k===metric?'on':'')).join('')}</div>`+graph(a,metric)+
    (a.warning?`<div class="priceAlert" role="status"><b>!</b><span>${warningText(a)}</span></div>`:'')+
    note(hint)+title('合併持倉')+
    `<div class="stats double">${stat('持倉市值',money(a.value))}${stat('等值股數',amount(a.qty))}${valuation}</div>`+
    title('發行商報價',`<small>${a.available} / ${a.issuers.length} 家 · 每股</small>`)+quotes+
    `<div class="observation meanLine"><span>算術平均</span><strong>${money(a.average,true)}</strong></div>`+
    note('每家取一份最新有效報價，依換股比例換算。價差或相對股價偏離達 '+spreadLimit+'% 會提醒。')+
    title('代幣明細')+a.members.map(m=>btn('asset',mark(m.symbol)+
      `<div class="stretch"><strong>${esc(m.symbol)}</strong><small>${esc(m.instrument.issuer)} · ${esc(names[m.chain])}</small>
      <small>每枚折合 ${amount(m.instrument.ratio)} 股</small></div><div class="right"><strong>${privateText(amount(m.qty))} 枚</strong>
      <small>${money(m.price,true)} / 枚</small></div>${icon('right',16)}`,m.id,'asset')).join('')+
    note('等值股數依 YML 設定換算，預設每枚折合一股。所持資產仍是代幣，點選代幣可核對實際數量與交易。')
}
function holdingsRows(full){
  const match=query.trim().toLowerCase()
  const rows=view().assets.filter(a=>(a.qty!==0||a.hasMovements)&&(!full||!match||
    [a.symbol,ticker[a.symbol],a.coingecko,names[a.chain],...(a.members||[]).flatMap(m=>[m.symbol,m.instrument.issuer])]
      .join(' ').toLowerCase().includes(match)))
  if(full&&sort==='change')rows.sort((a,b)=>(b.change??-Infinity)-(a.change??-Infinity))
  if(full&&sort==='name')rows.sort((a,b)=>a.symbol.localeCompare(b.symbol))
  const items=full?rows:rows.slice(0,5)
  return items.map(a=>a.equity?equityRow(a):row(a)).join('')||
    (full&&match?emptyView('找不到符合的持倉'):emptyView('尚無持倉',link('wallet','管理錢包')))
}
function holdingsTable(){
  return title('持有資產',link('holdings','查看全部'))+'<div id="topHoldings">'+holdingsRows(false)+'</div>'
}
function holdings(){
  const label=({value:'市值',change:'漲跌',name:'名稱'})[sort]
  return header('全部持有資產',true)+viewSwitch()+
    `<label class="search">${icon('search',20)}<input id="search" value="${esc(query)}" placeholder="搜尋股票、代幣或發行商" type="search"></label>`+
    viewNotice(view().assets)+title('持有資產',btn('sort',label+icon('sort',16),'','quiet'))+
    '<div id="results">'+holdingsRows(true)+'</div>'+note('含持有數量尚待確認和留有交易的資產。')
}
function syncActions(){
  if(!personal()||!Object.keys(endpoints(cfg)).length)return ''
  return '<div class="syncActions">'+
    btn('syncAll',icon('refresh',18)+'同步全部鏈','','syncAll')+
    btn('syncOne','單鏈同步'+icon('down',17),'','syncOne')+'</div>'
}
function home(){
  const groups=view().portfolios
  return header()+syncActions()+viewSwitch()+graph(view().total,'value',true)+viewNotice(view().assets)+
    (groups.length?title('投資組合',link('pie','全部組合'))+`<div class="rail">${groups.map(groupCard).join('')}</div>`:'')+
    holdingsTable()+note(changeNote())
}
function marketRows(){
  const items=model.assets.filter(a=>(filter==='all'||(filter==='stock')===a.stock)&&
    [a.symbol,a.coingecko,names[a.chain]].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return items.map(a=>row(a,true)).join('')||emptyView('找不到符合的項目')
}
function market(){
  return header('行情')+`<label class="search">${icon('search',20)}<input id="search" value="${esc(query)}" placeholder="搜尋代幣、股票或鏈" type="search"></label>
  <div class="chips">${[['all','全部'],['stock','股票代幣'],['coin','加密貨幣']].map(([k,s])=>btn('filter',s,k,k===filter?'on':'')).join('')}</div>
  <div class="between dim"><span>追蹤清單</span><span>價格 · 24h 漲跌</span></div>
  <div id="results">${marketRows()}</div>`+note(personal()?'追蹤 YML 內的資產。點選資產即可查看歷史價格。':'目前是離線示範資料。匯入 YML 可查看自己的追蹤清單。')
}
function allocation(g){
  const slices=g.assets.filter(a=>a.value>0&&!a.excluded)
  return `<div class="distribution">${ring(g,106)}<div class="stretch">${slices.slice(0,4).map((a,i)=>`<div class="legend"><i style="background:${colors[i]}"></i><span class="stretch">${esc(a.symbol)}</span><b>${privateText(pc(a.actual_pct,false))}</b></div>`).join('')||'尚無可估值持倉'}</div></div>`
}
function changeNote(){
  return (wantsStocks()?'股票漲跌依前收盤價，代幣依 24 小時變化。':'右側百分比為 24 小時價格變化。')+'市值變化包含資金進出。'
}
function pies(){
  return header('投資組合')+viewSwitch()+viewNotice(view().assets)+title('資產分布')+allocation(view().total)+title('我的組合',personal()?btn('basket',icon('plus',17)+'新增','','textbtn'):'')+
    (view().portfolios.map(g=>btn('group',`${ring(g,58)}<div class="stretch"><strong>${esc(g.name)}</strong><small>${g.assets.length} 項資產 · 平衡分數 ${fmt(g.score,1)}</small></div><div class="right"><b>${privateText(money(g.value))}</b><small>${pct(g.change)}</small></div>`,g.id,'asset')).join('')||emptyView('在 YML 的 solana.portfolio 設定股票組合',link('raw','編輯 YML')))+
    note('同一代幣可出現在不同組合，總資產只計一次。'+changeNote())
}
function overview(g){
  return header(esc(g.name),true)+viewSwitch()+graph(g)+viewNotice(g.assets)+
    `<div class="stats">${stat('總成本'+(g.costPartial?'（部分）':''),money(g.cost))}${stat('未實現損益'+(g.pnlPartial?'（部分）':''),`<span class="${dir(g.pnl)}">${money(g.pnl)}</span>`)}${stat('平衡分數',fmt(g.score,1)+'/10')}</div>`+
    title('持倉配置',personal()?link('basket','編輯組合',g.id):'')+allocation(g)+
    `<div class="between dim"><span>資產</span><span>實際比重 / 目標</span></div>`+
    g.assets.map(a=>a.equity?equityRow(a,true):btn('asset',`${mark(a.symbol)}<span class="stretch"><strong>${esc(a.symbol)}</strong><small>${privateText(amount(a.qty))} 單位 · ${privateText(money(a.value))}</small></span><b>${a.excluded?'未計入':privateText(pc(a.actual_pct,false)+' / '+pc(a.target_pct,false))}</b>`,a.id,'asset')).join('')+
    note('市值變化包含資金進出。平衡分數反映實際比重與目標的差距，最高 10 分。')
}
function stockStatus(a,hasHistory){
  if(!personal()||a.chain!=='solana'||a.mint==='@native')return ''
  const enabled=cfg.include_spl&&endpoints(cfg).solana
  const label=!enabled?'設定查詢':activeSync?'查看進度':'核對持倉'
  const checkBtn=enabled?btn('recheck',label,'','textbtn'):link('edit',label,'solana')
  const stamp=state.splChecked?'鏈上核對 '+dt(state.splChecked):'尚未核對鏈上數量'
  let reason=''
  if(!enabled)reason='請確認地址並開啟 SPL 查詢。目前只顯示本機資料。'
  else if(a.qty==null)reason='尚未取得可靠的代幣餘額。'
  else if(!a.qty&&hasHistory)reason=state.splChecked?
    '最近查詢未找到正餘額。請核對錢包地址與代幣 mint。':'有交易紀錄，建議重新核對持倉。'
  else if(a.qty>0&&a.value==null)reason='尚無報價，已顯示持有數量。'
  return `<div class="positionStatus"><span class="stretch"><small>${esc(stamp)} · ${esc(short(a.mint))}</small>${esc(reason)}</span>${checkBtn}</div>`
}
function deltaLabel(n){
  return privateText((n>0?'+':'')+amount(n))
}
function tradeRow(t){
  const label=t.delta===0?'地址間增減 · 淨額為零':t.delta>0?'數量增加':'數量減少'
  return btn('movement',`<div class="stretch">${label}<small>${dt(t.time)} · ${t.legs.size} 個地址</small></div>
    <b class="${dir(t.delta)}">${deltaLabel(t.delta)}</b>${icon('right',16)}`,t.signature,'trade')
}
function tradeSheet(mint,signature){
  const t=tokenMovements(personal()?state.rows:example.rows,mint).find(r=>r.signature===signature)
  if(!t)return notify('找不到這筆交易')
  const review=state.review?.signature===signature&&state.review.mint===mint?state.review:null
  const name=asset('solana:'+mint)?.symbol||short(mint)
  const lines=pairs=>pairs.map(([owner,delta])=>
    `<div class="observation"><span>${esc(short(owner)||'本機匯入')}</span><b class="${dir(delta)}">${deltaLabel(delta)}</b></div>`).join('')
  const canVerify=personal()&&cfg.include_spl&&endpoints(cfg).solana&&
    /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)&&solKey(mint)
  const query=canVerify?btn('verifyTrade',icon('refresh',17)+'核對這筆交易',signature,'soft'):''
  const comparison=review?title('鏈上核對 · '+dt(review.at))+
    (lines(review.legs.map(r=>[r.owner,r.delta]))||note('已設定地址沒有淨變化。'))+
    (review.different?note('鏈上與本機紀錄不同。套用後只更新這筆交易中此代幣的變化，其他代幣和目前餘額會保留。')+
      btn('applyReview','採用鏈上紀錄','','primary'):note('與本機紀錄一致。')):''
  sheet(name+' · 代幣變化',note(stampFull(t.time)+' · '+esc(short(signature)))+
    title('本機紀錄',`<b class="${dir(t.delta)}">合計 ${deltaLabel(t.delta)}</b>`)+lines([...t.legs])+
    note('這是交易前後的數量差。轉帳、存入其他帳戶或兌換都可能讓數量減少，無法單憑負數判定賣出。')+
    comparison+query)
  const verify=$('#modal [data-action="verifyTrade"]')
  if(verify)verify.onclick=e=>{
    e.stopPropagation()
    if(activeSync)return activeSync.open()
    approve('solana',undefined,{review:{signature,mint}}).catch(fail)
  }
}
function detail(a){
  const trades=a.chain==='solana'?tokenMovements(personal()?state.rows:example.rows,a.mint):[]
  const modes=[['price','價格'],['value','市值'],['qty','數量']]
  const costLabel={cache:'快取成本',manual:'手動成本',trades:'推算成本'}[a.costSource]||'成本'
  return header(`${mark(a.symbol)}${esc(a.symbol)}`,true)+
    `<div class="tabs">${modes.map(([k,s])=>btn('metric',s,k,k===metric?'on':'')).join('')}</div>`+graph(a,metric)+
    title('我的持倉',personal()?link('quantity','編輯',a.id):'')+
    `<div class="stats double">${stat('持倉市值',money(a.value))}${stat('持有數量',amount(a.qty))}
    ${a.hideCost?'':stat(costLabel,money(a.cost))+stat('未實現損益',`<span class="${dir(a.pnl)}">${money(a.pnl)}</span>`)}</div>`+
    stockStatus(a,trades.length>0)+
    note(esc(names[a.chain])+' · '+(a.stock?'股票代幣':'加密貨幣')+(a.excluded?' · 不納入總計':'')+(a.excludePnl?' · 不納入損益小計':'')+(a.historyPartial?' · 歷史紀錄可能不完整':''))+
    (a.chain!=='solana'?'':title('交易紀錄',`<small>${trades.length} 筆</small>`)+
    (trades.slice(0,route().limit||25).map(tradeRow).join('')||emptyView('尚無此代幣的交易紀錄',personal()?link('refresh','更新資料'):''))+
    (trades.length>(route().limit||25)?btn('more','顯示更多','','soft'):''))+note('數量按交易淨變化顯示，轉帳不一定代表買賣。')
}

const themes={light:'淺色',dark:'深色',oled:'OLED 純黑'}
function appearance(){
  const current=document.documentElement.dataset.theme
  sheet('外觀',Object.entries(themes).map(([id,name])=>
    `<button class="themeChoice" ${attr('theme',id)} aria-pressed="${id===current}">
      <span class="swatch ${id}"></span>${name}<span class="stretch"></span>${id===current?icon('check'):''}
    </button>`).join(''))
}
function wallet(){
  const display=actionRow('appearance','moon','外觀',themes[document.documentElement.dataset.theme])
  const add=ib('add','plus','新增鏈或地址')
  const intro=`<div class="safe">${icon('shield',30)}<div class="stretch"><strong>${personal()?'資料保存在此裝置':'建立你的本機錢包'}</strong>
    <small>${personal()?'只有主動查詢時才會將公開地址送至指定節點。':'匯入 CLI 設定或手動建立。請勿填寫私鑰或助記詞。'}</small></div></div>`
  if(!personal())return header('錢包')+intro+btn('import','匯入 YML 設定','','primary')+btn('new','手動建立','','soft')+note('示範帳戶的價格和交易皆為模擬資料，不會混入你的錢包。')+display
  const eps=endpoints(cfg)
  return header('錢包')+syncActions()+intro+display+title('地址管理',add)+
    Object.entries(names).filter(([k])=>cfg[k]).map(([key,name])=>{
      const list=cfg[key].addresses||[]
      return actionRow('edit','wallet',name+' · '+list.length+' 個地址',list.length?
        short(list[0])+(eps[key]?'':' · 請檢查地址或節點'):'新增地址或設定節點',key)
    }).join('')+title('資料管理')+
    (eps.solana&&cfg.include_spl&&watchedMints(cfg).size?actionRow('recheck','search','核對 Solana 持倉','查詢 SPL 與 Token-2022 餘額，保留交易快取'):'')+
    actionRow('report','history','最近同步紀錄','各鏈進度、節點切換與錯誤原因')+
    actionRow('refresh','shield','更新設定',state.rows.length+' 筆本機交易紀錄 · 管理同步提示')+
    actionRow('prices','market','公開行情',state.online?'已開啟 · 可查詢歷史走勢':'已關閉 · 僅使用本機價格')+
    actionRow('files','folder','匯入本機資料','CLI 餘額、交易紀錄、歷史價格')+
    title('YML 設定')+
    actionRow('raw','pen','編輯原始 YML','代幣、投資組合、成本與進階設定')+
    actionRow('import','import','匯入新的 YML')+actionRow('export','export','匯出 YML')+
    btn('clear','清除本機資料','','remove')+note('Luma 1.3.6 · 唯讀資產追蹤工具，無交易或簽章功能。')
}
function render(enter=false){
  const {page,id}=route()
  const searchResults=page==='holdings'?()=>holdingsRows(true):marketRows
  if(!enter&&['market','holdings'].includes(page)&&document.activeElement===$('#search')){
    $('#results').innerHTML=searchResults()
    return
  }
  scrubbing=null
  let html
  if(page==='asset'&&asset(id))html=detail(asset(id))
  else if(page==='equity'&&equity(id))html=equityDetail(equity(id))
  else if(page==='group'&&group(id))html=overview(group(id))
  else html=({market,pie:pies,wallet,holdings})[page]?.()??home()
  $('#main').innerHTML=`<div class="${enter?'enter':''}">${html}</div>`
  $('nav').innerHTML=navs.map(([key,s])=>btn(key,icon(key,24)+s,'',key===stack[0].page?'selected':'')).join('')
  if(scrubbing)scrubbing()
  if($('#search'))$('#search').oninput=e=>{query=e.target.value;$('#results').innerHTML=searchResults()}
}

async function setRaw(raw,replacing=false,backups=state.solanaNodes,solanaAuto=state.solanaAuto??null){
  const next=parseConfig(raw)
  const patch=replacing?empty(raw):{raw,review:null,solanaAuto,solanaNodes:solanaBackups(next.solana?.endpoint,backups)}
  if(!replacing)patch.approvals=validApprovals(withNodes(next,{...state,...patch}),state.approvals)
  const changed=Object.keys(names).filter(k=>JSON.stringify(owners(cfg,k))!==JSON.stringify(owners(next,k)))
  const affected=changed.filter(k=>state.holdings[k]||(k==='solana'&&(state.rows.length||Object.keys(state.sync).length)))
  if(!replacing&&affected.length){
    patch.holdings={...state.holdings}
    patch.dates={...state.dates}
    for(const chain of affected){delete patch.holdings[chain];delete patch.dates[chain]}
    if(affected.includes('solana')){
      const kept=new Set(owners(next,'solana'))
      const rows=state.rows.filter(r=>kept.has(r.owner))
      const sync=Object.fromEntries(Object.entries(state.sync).filter(([k])=>kept.has(k)))
      Object.assign(patch,{rows,splChecked:0,costs:{},sync,receipts:{},folder:''})
    }
  }
  patch.currency=replacing||!next.fiat.includes(cur)?'':cur
  const commit=async()=>{
    ++refreshEpoch
    await save(patch,false)
    await call('retain',state.folder)
    await allowPrices()
    concealed=false
    derive()
    navigate('wallet','',true)
    notify(replacing?'已儲存設定。可更新地址餘額或匯入快取。':'已儲存變更')
  }
  if(replacing&&personal()){
    return confirmBox('取代目前錢包？','這會移除目前的設定、餘額和交易紀錄，並關閉公開行情。請先備份需要保留的資料。','取代並匯入',commit,'danger')
  }
  if(affected.length){
    return confirmBox('地址已變更','為避免混用不同錢包，將清除 '+affected.map(k=>names[k]).join('、')+' 的合計餘額及已移除地址的交易。保留地址的交易進度不變。','清除相關快取並儲存',commit)
  }
  await commit()
}
function editor(key){
  const item=cfg[key]||{}
  const list=item.addresses||[]
  const toggle=(id,text)=>`<label class="check"><input type="checkbox" id="${id}" ${cfg[id]?'checked':''}>${text}</label>`
  const backups=key==='solana'?toggle('solanaAuto','同步前自動更新公共備援')+
    note('從 GitHub 下載 Solana 主網節點清單，不附帶錢包資料。新節點會先請你確認。')+
    `<label>手動備援（選填）<textarea id="backups" rows="2" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="每行一個 HTTPS RPC 網址">${esc((state.solanaNodes||[]).join('\n'))}</textarea></label>`+
    note('遇到限流、連線失敗或缺少交易資料時，依序切到手動備援、公共備援，再輪回主節點。備援清單只存本機。'):''
  sheet(names[key],`<label>公開地址，每行一個<textarea id="addresses" rows="4" spellcheck="false" placeholder="貼上公開地址">${esc(list.join('\n'))}</textarea></label>
    <label>${key==='solana'?'主節點（HTTPS）':'HTTPS 節點'}<input id="endpoint" type="url" value="${esc(item.endpoint)}" placeholder="${['ethereum','arbitrum'].includes(key)?'查詢前請指定 RPC':'留空使用預設節點'}"></label>
    ${backups}
    ${key==='solana'?toggle('include_spl','查詢 SPL 代幣與股票交易')+toggle('include_sol_stake','計入 SOL 質押'):''}`+
    note('移除地址時請刪除該行。儲存設定不會立即連線。'),'儲存',async()=>{
      const entries=$('#addresses').value.split(/\n/).map(t=>t.trim()).filter(Boolean)
      if(new Set(entries).size!==entries.length)throw Error('請移除重複地址')
      if(entries.some(s=>/\s/.test(s))) throw Error('地址不能含空格，請勿輸入助記詞')
      const endpoint=$('#endpoint').value.trim()
      if(endpoint&&!/^https:\/\/[^\s]+$/i.test(endpoint))throw Error('請使用 HTTPS 節點')
      const ops=[{path:[key,'addresses'],value:entries}]
      if(endpoint!== (item.endpoint||''))ops.push({path:[key,'endpoint'],value:endpoint,remove:!endpoint})
      if(key==='solana')for(const k of ['include_spl','include_sol_stake']){
        if(cfg[k]!==$('#'+k).checked) ops.push({path:[k],value:!cfg[k]})
      }
      const nodes=key==='solana'?$('#backups').value.split(/\n/).map(s=>s.trim()).filter(Boolean):state.solanaNodes
      await setRaw(editConfig(state.raw,ops),false,nodes,$('#solanaAuto')?.checked)
    })
  if(key==='solana'){
    const checkbox=$('#solanaAuto')
    let touched=false
    checkbox.onchange=()=>{touched=true}
    $('#endpoint').oninput=()=>{
      if(!touched)checkbox.checked=automaticSolana({solanaNodes:state.solanaNodes},$('#endpoint').value.trim())
    }
  }
}
function editQty(a){
  sheet('編輯 '+a.symbol,`<label>目前數量<input id="quantity" inputmode="decimal" value="${a.qty??''}"></label>`+
    note('這是本機估值用的餘額，不會修改 YML。未列出的同鏈代幣以 0 計。下次匯入或查詢餘額時將覆蓋。'),'儲存',async()=>{
      const raw=$('#quantity').value.trim()
      if(!/^\d+(\.\d+)?$/.test(raw)||!known(+raw))throw Error('請輸入有效數量')
      const holdings={...state.holdings,[a.chain]:{...state.holdings[a.chain],[a.mint]:+raw}}
      const costs={...state.costs}
      if(a.chain==='solana')delete costs[a.symbol]
      await save({holdings,costs,...(a.chain==='solana'?{splChecked:0}:{}),dates:{...state.dates,[a.chain]:Date.now()}})
      close()
    })
}
function localFiles(){
  sheet('匯入本機資料',actionRow('cache','wallet','CLI 餘額快取','wallet_cache.json')+
    actionRow('trades','history','加入交易檔','CSV、JSON、JSONL · 自動去重')+
    actionRow('folder','folder','選擇交易資料夾','僅掃描這一層的交易檔案')+
    (state.folder?actionRow('rescan','refresh','更新已選資料夾','略過大小和修改時間相同的檔案'):'')+
    actionRow('pricefile','market','匯入價格歷史','JSON · 毫秒時間戳與價格')+
    note('交易檔僅更新歷史，請搭配同一截止時間的餘額。請選擇裝置上的本機檔案。'))
}
async function scan(folder){
  const list=JSON.parse(await call('list',folder))
  if(!list.length)throw Error('資料夾內找不到交易檔')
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
  notify(`讀取 ${files} 檔，略過 ${list.length-files} 檔，加入或更新 ${added} 筆`)
}
async function fileAction(key){
  if(key==='rescan'||key==='folder'){
    try{return await scan(key==='rescan'?state.folder:await call('folder'))}
    catch(e){await call('retain',state.folder);throw e}
  }
  const raw=await call('pick')
  if(key==='import')return setRaw(raw,true)
  if(key==='cache'){
    const holdings=cliBalances(raw,cfg),costs=cliCosts(raw)
    const update=async()=>{
      const dates={...state.dates}
      for(const k in holdings)dates[k]=Date.now()
      await save({holdings:{...state.holdings,...holdings},dates,...(holdings.solana?{splChecked:0}:{}),costs:holdings.solana?costs:state.costs})
      close()
      notify('已匯入 '+Object.keys(holdings).length+' 條鏈的餘額')
    }
    if(Object.keys(holdings).some(k=>state.holdings[k]))return confirmBox('更新本機餘額？','檔案中的鏈將取代相應的本機餘額。請確認是同一組錢包。','更新餘額',update)
    await update()
  }
  if(key==='trades'){
    const {rows,added,skipped}=mergeTransactions(raw,cfg,state.rows)
    await save({rows,review:null})
    close()
    notify(`加入或更新 ${added} 筆，略過 ${skipped} 筆`)
  }
  if(key==='pricefile'){
    ++refreshEpoch
    const next=JSON.parse(JSON.stringify(cache))
    const count=mergePriceFile(raw,next)
    await call('prices',JSON.stringify(next))
    cache=next
    derive();render();close()
    notify(`已匯入 ${count} 項價格`)
  }
}


function chooseChain(){
  if(!personal())return start()
  const eps=endpoints(cfg)
  const approved=validApprovals(cfg,state.approvals)
  const list=Object.entries(eps).map(([k,url])=>{
    const saved=approved[k]
    const left=k==='solana'&&(!saved||saved.tx)&&Object.values(state.sync).some(v=>!v.complete)
    const ago=state.dates[k]?dt(state.dates[k]):'尚未更新'
    const mode=saved?(saved.tx?' · 同步餘額與交易':' · 僅更新餘額'):left?' · 繼續交易同步':''
    return actionRow('approve','refresh',names[k]+mode,new URL(url).host+' · '+ago,k)
  }).join('')
  sheet('單鏈同步',note('選擇本次要更新的鏈。只會查詢此鏈已確認的節點。')+
    (list||actionRow('wallet','pen','設定公開地址與 HTTPS 節點','請確認網址與每一個地址格式正確')))
}
function refreshSheet(){
  if(!personal())return start()
  const approved=validApprovals(cfg,state.approvals)
  sheet('更新資料',actionRow('syncOne','refresh','單鏈同步','選擇要查詢的區塊鏈')+
    (Object.keys(approved).length?actionRow('resetPrompts','shield','恢復同步提示','下次查詢各鏈時重新確認節點與範圍'):'')+
    title('價格與檔案')+actionRow('prices','market','公開行情',state.online?'開啟中 · 更新價格與圖表':'尚未開啟')+
    actionRow('files','folder','匯入本機資料','餘額快取、交易檔、價格歷史')+
    (state.folder?actionRow('rescan','refresh','更新交易資料夾'):''))
}
function approvalRow(job){
  const list=owners(cfg,job.chain)
  const mode=job.remembered?'已記住 · '+(job.tx?'餘額與交易':'僅餘額'):'待確認'
  return `<details class="nodeReview"><summary>
    <span class="stretch"><strong>${names[job.chain]}</strong><small>${esc(new URL(job.endpoint).host)} · ${list.length} 個地址</small></span>
    <small>${mode}</small>${icon('down',17)}</summary>
    <div class="addresses">${list.map(s=>`<small>${esc(short(s))}</small>`).join('')}</div></details>`
}

function singleReview(job){
  const list=owners(cfg,job.chain)
  return `<div class="singleReview"><strong>${esc(new URL(job.endpoint).host)}</strong>
    <small>${list.length} 個公開地址</small>
    <div class="addresses">${list.map(s=>`<small>${esc(short(s))}</small>`).join('')}</div></div>`
}

const sourceName={live:'已更新公共清單',cache:'下載失敗，沿用上次清單',bundled:'下載失敗，使用內建清單'}

// Fetch before every Solana run, including remembered approvals and retries.
// Closing the sheet while the GET is pending must not start a wallet query.
async function approve(only,retry,inspection){
  if(activeSync)return activeSync.open()
  if(!personal())return start()
  const all=!only
  const primary=(all||only==='solana')&&endpoints(cfg).solana
  const previous=retry?.jobs.find(j=>j.chain==='solana'&&j.phase!=='done')
  const saved=validApprovals(cfg,state.approvals).solana
  let source
  if(primary&&cfg.solanaAuto&&(!retry||previous)){
    sheet('更新 Solana 節點','<progress id="directoryLoading" class="chainMeter" aria-label="更新節點清單"></progress>'+
      note('正在下載公共主網節點清單，不會傳送地址或交易紀錄。'))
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
  const skipped=retry?.skipped||(only?[]:Object.keys(names).filter(k=>cfg[k]?.addresses?.length&&!jobs.some(j=>j.chain===k)))
  const pending=retry?[]:jobs.filter(j=>!j.remembered)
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
    }else if(saved&&!solana.remembered)solana.tx=saved.tx
  }
  if(inspection){
    if(!solana||!cfg.include_spl)throw Error('請確認 Solana 地址並啟用 SPL 查詢')
    Object.assign(solana,{remembered:false,tx:!!inspection.review,reviewing:!!inspection.review,...inspection})
  }
  if(!pending.length&&!inspection)return sync(jobs,skipped,all)
  const sol=cfg.include_spl&&pending.find(j=>j.chain==='solana')
  const backups=solana?.backups||[]
  const fallback=backups.length?`<section class="backupReview"><strong>Solana 備援順序 · ${backups.length} 個</strong>
    ${source?`<small class="directoryStatus">${sourceName[source]}</small>`:''}
    <ol>${backups.map(url=>`<li>${esc(new URL(url).host)}</li>`).join('')}</ol>
    ${note('遇到限流、連線錯誤、持倉缺漏、交易清單查詢失敗或缺少明細時會切換節點。只向已核准的節點查詢。')}</section>`:''
  const mintNote=solana&&cfg.include_spl&&watchedMints(cfg).size?
    note('代幣清單缺漏時，會用原始帳戶資料核對。節點可能收到公開代幣帳戶地址及待查的 mint 識別碼。'):''
  if(inspection){
    const review=inspection.review
    return sheet(review?'核對這筆交易':'核對 Solana 持倉',
      note(review?'只向節點查詢這筆交易的公開簽章。比對結果存於本機，套用前會再次確認。':
        '查詢所有已設定的 Solana 地址，核對 SPL 與 Token-2022 帳戶，並逐項確認清單缺少的代幣。這次不下載交易紀錄。')+
      (review?note(esc(short(review.signature))+' · '+esc(new URL(solana.endpoint).host)):singleReview(solana)+mintNote)+fallback,
      '開始核對',()=>sync(jobs,skipped,false))
  }
  const startLabel=all?'同步 '+jobs.length+' 條鏈':'同步 '+names[only]
  sheet(all?'同步全部鏈':'單鏈同步 · '+names[only],
    note('各節點會收到你的 IP、該鏈的公開地址及查詢所需的代幣合約、帳戶或交易簽章。請確認你信任這些節點。')+
    (all?jobs.map(approvalRow).join('')+skippedNote(skipped):singleReview(jobs[0]))+mintNote+fallback+
    (sol?`<label class="check"><input id="tx" type="checkbox" ${sol.tx?'checked':''}>同步 Solana SPL 交易紀錄</label>`+
      note('自動分批讀取，個別失敗的明細會稍後補查。'):'')+
    `<label class="check"><input id="remember" type="checkbox">下次同步${all?'這些鏈':'此鏈'}時不再提示</label>`+
    note('暫時性錯誤會自動續查，可隨時暫停。若 Android 重新交付本次工作，會依原授權接續。可在「更新資料」恢復提示。'),startLabel,async()=>{
      if(sol)sol.tx=$('#tx').checked
      if($('#remember').checked){
        const approvals={...state.approvals}
        for(const {chain,endpoint,tx} of pending){
          approvals[chain]={scope:permissionScope(cfg,chain,endpoint,tx),tx}
        }
        await save({approvals},false)
        for(const job of pending)job.remembered=true
      }
      return sync(jobs,skipped,all)
    })
  $('#remember').onchange=e=>$('#modal .primary').textContent=e.target.checked?(all?'記住並同步':'記住並查詢'):startLabel
}

function skippedNote(skipped){
  return skipped.length?note('略過 '+skipped.map(k=>names[k]).join('、')+'。請在「錢包」確認地址及 HTTPS 節點。'):''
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
  const reason=syncReasons[snapshot.recovery]
  if(!reason)return ''
  if(snapshot.resumeAt){
    const seconds=Math.max(0,Math.ceil((snapshot.resumeAt-Date.now())/1000))
    return reason+' · '+seconds+' 秒後自動恢復'
  }
  return reason+' · 已恢復 '+snapshot.recoveries+' 次'
}
function syncEvents(job){
  if(!job.events?.length)return ''
  function line(e){
    const cause=({quota:'限流 429',missing:'節點沒有這筆明細',verification:'主網驗證失敗',
      offline:'網路中斷或逾時',connection:'連線或驗證失敗',format:'回應格式錯誤',
      rpc:'RPC 錯誤'+(e.code!=null?' '+e.code:''),http:'HTTP '+e.code})[e.kind]||'節點暫時無法使用'
    const when=new Date(e.at).toLocaleTimeString('zh-TW',{hour12:false})
    return `<li><b>${esc(cause)}${e.count>1?' × '+e.count:''}</b> · ${esc(when)}
      <small>${e.node?'備援 '+e.node:'主節點'} · ${esc(e.method)}</small></li>`
  }
  const events=[...job.events].reverse()
  return `<details class="syncEvents"><summary>節點事件 ${job.issueCount} 次 · 查看原因</summary>
    <ol>${events.map(line).join('')}</ol><small>保留最近 6 組事件，僅存於本機</small></details>`
}
function reportBody(snapshot,jobs){
  const reason=syncReasons[snapshot.reason]||syncReasons.interrupted
  const recovery=recoveryText(snapshot)
  const head=(snapshot.failed?note(reason+' 已寫入的進度會保留。'):'')+
    (recovery?note(recovery):'')+(snapshot.reportFailed?note('無法儲存同步紀錄，請檢查裝置可用空間。'):'')
  return head+jobs.map(job=>{
    if(job.phase==='done'||job.phase==='failed'||job.phase==='partial')return syncLine(job)
    return syncLine({...job,phase:snapshot.paused?'paused':'failed',wait:null,
      error:{message:'上次查詢未完成，請查看中斷原因。'}})
  }).join('')+(jobs.some(j=>j.reviewing&&j.phase==='done')&&state.review?
    actionRow('reviewResult','search','查看交易比對','逐一查看各地址的代幣變化'):'')
}
async function recentReport(restore=false){
  if(activeSync)return restore?undefined:activeSync.open()
  const data=await call('syncLast')
  if(activeSync||!data)return restore?undefined:notify('尚無同步紀錄')
  const snapshot=JSON.parse(data)
  const {jobs,skipped=[]}=JSON.parse(snapshot.plan)
  if(!snapshot.finished&&!snapshot.paused){
    snapshot.failed=true
    snapshot.reason=snapshot.reason||'interrupted'
    if(restore)call('syncWatch','restore:'+snapshot.id).then(data=>{
      if(!data||activeSync)return
      const current=JSON.parse(data)
      if(current.id===snapshot.id)return followSync(current,!!$('#modal [aria-label="最近同步紀錄"]'))
    }).catch(fail)
  }
  const left=jobs.filter(j=>j.phase!=='done')
  const incomplete=snapshot.failed||left.length>0
  const show=()=>sheet('最近同步紀錄',note('最後更新 '+dt(snapshot.updated))+
    reportBody(snapshot,jobs)+skippedNote(skipped),incomplete&&!jobs[0].reviewing?'重新確認並接續':'',
    ()=>approve(left.length===1?left[0].chain:undefined,undefined,jobs[0].recheck?{recheck:true}:undefined))
  if(!restore)return show()
  if(incomplete&&!snapshot.paused){
    syncResult=show
    showDock(true)
    $('#dockLabel').textContent='上次同步未完成 · 查看原因'
  }
}

function jobDetail(job){
  const {wait,phase,error,tx,added,pending,balancesSaved}=job
  if(wait){
    const seconds=Math.max(0,Math.ceil((wait.until-Date.now())/1000))
    if(wait.status==='history'){
      const next=job.nodeIndex?'備援 '+job.nodeIndex:'主節點'
      return `交易清單暫時無法取得 · ${seconds} 秒後從${next}接續同一頁`
    }
    if(wait.status==='details')return `尚缺 ${wait.pending} 筆交易明細 · ${seconds} 秒後自動補查`
    const reason=wait.status===429?'節點限流（429）':wait.status==='rpc'?'節點回應異常':
      wait.status>0?'HTTP '+wait.status:'暫時無法連線'
    if(wait.status===429&&job.backups?.length){
      const next=job.nodeIndex?'備援 '+job.nodeIndex:'主節點'
      return `429 限流 · 可用節點均在冷卻，${seconds} 秒後從${next}繼續`
    }
    const progress=phase==='transactions'&&pending!=null?'新增 '+added+' 筆 · ':''
    return progress+reason+' · '+seconds+' 秒後自動重試'+(wait.retry?'（第 '+wait.retry+' 次）':'')
  }
  const saved=balancesSaved?'餘額已更新，交易待續。':''
  if(job.reviewing){
    if(phase==='done')return job.different?'鏈上與本機紀錄不同，請查看比對':'交易數量與鏈上紀錄一致'
    if(phase==='transactions'||phase==='balances')return '正在核對這筆交易的代幣變化…'
  }
  switch(phase){
    case 'balances':return '查詢餘額中…'
    case 'transactions':
      if(job.repairing)return `自動補查交易明細 · 待查 ${pending} 筆`
      if(job.deferred)return `繼續查詢其他交易 · 稍後補查 ${job.deferred} 筆`
      if(pending==null||!pending&&job.progress?.more)return '正在掃描交易紀錄…'
      return `新增 ${added} 筆 · 待查 ${pending} 筆`+(job.progress?.more?' · 尚有紀錄待掃描':'')
    case 'done':return (job.recheck?'已核對持倉':'已更新餘額')+(tx?' · 新增 '+added+' 筆交易':'')
    case 'partial':return `新增 ${added} 筆交易 · 尚缺 ${pending} 筆明細，已保留待查`
    case 'paused':return saved+'已暫停，保留進度'
    case 'failed':{
      const message=error instanceof SyntaxError||error instanceof TypeError?'節點回傳資料格式有誤':error.message
      const at=error.retryAt>Date.now()?new Date(error.retryAt).toLocaleTimeString('zh-TW',{hour12:false}):''
      const retried=error.retries?' · 已重試 '+error.retries+' 次':''
      return saved+message+retried+(at?' · '+at+' 後可重試':'')
    }
    default:return '等待同步'
  }
}

function chainProgress(job){
  const {phase,progress}=job
  const {stage,current=0,total=0,more=false}=progress||{}
  if(phase==='done')return {label:'完成',max:total||1,value:total||1}
  const running=phase==='transactions'||phase==='balances'
  const unknown=!total||more&&current===total
  const label=total?`${stage==='transactions'?'明細':'餘額'} ${current} / ${total}${more?'+':''}`:
    phase==='transactions'?'掃描中':''
  return {label,max:total||1,value:unknown&&running?null:unknown?0:current}
}
function syncLine(job){
  const {phase,warnings=[],wait,chain}=job
  const state=wait?'waiting':phase
  const glyph=({done:'check',failed:'info',partial:'history',paused:'history',waiting:'history',queued:'more'})[state]||'refresh'
  const {label,max,value}=chainProgress(job)
  const where=job.nodeIndex?'備援 '+job.nodeIndex:'主節點'
  const changed=job.switches?` <span class="switchCount">已切換 ${job.switches} 次</span>`:''
  const node=job.activeHost?`<small class="syncHost">${wait?'接續':''}${where} · ${esc(job.activeHost)}${changed}</small>`:''
  const source=job.source&&job.source!=='live'?`<small>${sourceName[job.source]}</small>`:''
  const pages=job.pageRetries?`<small>交易清單重查 ${job.pageRetries} 次</small>`:''
  const unavailable=job.unavailable?`<small>略過 ${job.unavailable} 個未通過主網驗證的備援</small>`:''
  return `<div class="syncLine ${state}" data-chain="${chain}"><span class="tile">${icon(glyph,19)}</span>
    <div class="stretch"><div class="chainHeading"><strong>${names[chain]}</strong><span>${label}</span></div>
    <progress class="chainMeter" aria-label="${names[chain]} 同步進度" max="${max}" ${value==null?'':'value="'+value+'"'}></progress>
    <small class="jobDetail">${esc(jobDetail(job))}</small>${node||changed}${pages}${source}${unavailable}${syncEvents(job)}
    ${job.audit?.recovered?`<small>已補回 ${job.audit.recovered} 項代幣持倉</small>`:''}
    ${warnings.map(w=>`<small>${esc(w)}</small>`).join('')}</div></div>`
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
    (result?ib('dismissResult','close','關閉同步結果'):'')
  dock.hidden=false
  document.body.classList.add('hasSync')
}
function paintDock(jobs,all,count,paused){
  const job=jobs.find(j=>['transactions','balances'].includes(j.phase)&&!j.wait)||
    jobs.find(j=>j.wait)||jobs.find(j=>j.phase==='queued')||jobs[jobs.length-1]
  const {label,max,value}=chainProgress(job)
  const total=all?` · ${count}/${jobs.length} 鏈`:''
  const stage=job.wait?.status==='details'?'等待補查明細':job.wait?.status==='history'?'等待續查交易清單':job.wait?'等待重試':job.repairing?'補查中':label||'同步中'
  const text=paused?'正在暫停…':`${names[job.chain]} · ${stage}${total}`
  if($('#dockLabel').textContent!==text)$('#dockLabel').textContent=text
  const meter=$('#syncDock progress')
  meter.max=max
  if(value==null)meter.removeAttribute('value')
  else meter.value=value
}

async function sync(jobs,skipped,all){
  if(activeSync)return activeSync.open()
  const plan={skipped,all,jobs:jobs.map(job=>({
    ...job,scope:permissionScope(cfg,job.chain,job.endpoint,job.tx)
  }))}
  const snapshot=JSON.parse(await call('syncStart',JSON.stringify(plan)))
  // Release the click handler as soon as the service has accepted the run.
  followSync(snapshot).catch(fail)
}

// The service owns wallet data. Minimize/reopen only changes the view, never
// starts another watcher or interrupts the service's cursor and retry loop.
window.showWalletSync=()=>{
  if(activeSync)return activeSync.open()
  if(syncResult)return showSavedResult()
  recentReport().catch(fail)
}
function showSavedResult(){
  const show=syncResult
  clearDock()
  show()
}
async function followSync(snapshot,expand=true){
  let {jobs,all,skipped}=JSON.parse(snapshot.plan)
  const name=names[jobs[0].chain]
  const meter=all?`<div id="progress"><progress id="syncMeter" max="${jobs.length}" value="0" aria-label="已完成的鏈"></progress><b id="syncCount"></b></div>`:''
  const drawn=new Map()
  function open(){
    if($('#syncLines'))return
    sheet(all?'正在同步全部鏈':'正在同步 '+name,meter+
      '<p id="recovery" class="note" hidden></p><div id="syncLines" aria-live="polite"></div><p id="syncHint" class="note"></p>')
    $('#modal .sheettitle button').outerHTML=ib('close','down','縮小同步進度')
    $('#modal .sheet').insertAdjacentHTML('beforeend','<div class="syncControls">'+
      btn('cancel','暫停同步','','soft')+btn('syncMin','縮小，繼續使用','','primary')+'</div>'+
      btn('syncHide','在背景繼續','','textbtn syncHide'))
    drawn.clear()
    paint()
  }
  function showRecovery(){
    const status=$('#recovery')
    if(!status)return
    const message=[recoveryText(snapshot),snapshot.reportFailed?'本次紀錄無法儲存，請檢查可用空間。':''].filter(Boolean).join('。')
    status.hidden=!message
    status.textContent=message
  }
  function paint(){
    const count=jobs.filter(j=>j.phase==='done').length
    paintDock(jobs,all,count,snapshot.paused)
    if(snapshot.resumeAt)$('#dockLabel').textContent='正在恢復背景同步'
    showRecovery()
    const lines=$('#syncLines')
    if(!lines)return
    if(all){
      $('#syncCount').textContent=count+' / '+jobs.length
      $('#syncMeter').value=count
    }
    for(const job of jobs){
      const key=JSON.stringify([job.phase,job.wait,job.warnings,job.error,job.activeHost,job.switches,job.unavailable,job.pageRetries,job.source,job.issueCount])
      const meter=JSON.stringify([job.progress,job.pending,job.added,job.deferred,job.repairing])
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
    $('#syncHint').textContent=snapshot.paused?'正在暫停，等待目前的查詢結束…':
      snapshot.visible?'縮小後可繼續使用 App。點底部進度列或通知即可展開。':
      '縮小後可繼續使用 App。允許 Luma 顯示通知，即可在通知列查看進度。'
    $('[data-action="cancel"]').disabled=snapshot.paused
  }
  clearDock()
  activeSync={id:snapshot.id,open}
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
    while(!snapshot.finished){
      // The foreground service can keep looking for missing transactions
      // for hours. Read each completed balance snapshot without writing it
      // back or disturbing the active sheet or the user's display settings.
      const ready=jobs.filter(j=>j.balancesSaved&&!loaded.has(j.chain))
      if(ready.length){
        try{
          const latest=JSON.parse(await call('read','profile'))
          for(const j of ready)loaded.add(j.chain)
          const {holdings,dates,costs,splChecked}=latest
          state={...state,holdings,dates,costs,splChecked}
          derive()
          render()
        }catch{notify('無法讀取最新持倉，結束時會再次讀取')}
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
    }catch{
      snapshot.failed=true
      snapshot.reason='read'
    }
    await call('syncAck',snapshot.id)
  }finally{
    clearInterval(tick)
    expanded=!!$('#syncLines')
    activeSync=null
    if(expanded)close()
    clearDock()
    render()
  }
  lazyHistory()
  const left=jobs.filter(j=>j.phase!=='done')
  if(!snapshot.failed&&!snapshot.reportFailed&&!left.length&&!skipped.length&&jobs.every(j=>j.remembered&&!j.warnings.length)){
    const sol=jobs.find(j=>j.chain==='solana')
    const switched=sol?.switches?' · 已切換 '+sol.switches+' 次':''
    const source=sol?.source&&sol.source!=='live'?' · '+sourceName[sol.source]:''
    const events=jobs.reduce((n,j)=>n+(j.issueCount||0),0)
    return notify((all?'已同步 '+jobs.length+' 條鏈':'已更新 '+name+' 餘額')+
      (sol?.tx?'，新增 '+sol.added+' 筆交易':'')+switched+source+(events?' · '+events+' 次節點事件，詳見錢包':''))
  }
  const button=jobs[0].reviewing?'':snapshot.failed?'重新確認並接續':!left.length?'':left.every(j=>j.phase==='partial')?'繼續同步交易':
    left.length===1?'重試 '+names[left[0].chain]:'重試未完成的 '+left.length+' 條鏈'
  const result=snapshot.failed?'同步中斷':jobs[0].reviewing?'交易核對結果':jobs[0].recheck?'持倉核對結果':all?'全部鏈同步結果':name+' 同步結果'
  const showResult=()=>sheet(snapshot.paused?'同步已暫停':result,reportBody(snapshot,jobs)+skippedNote(skipped)+
    (left.some(j=>j.error?.status===429)?note('節點暫時限制查詢頻率。已保留先前的資料和同步進度，請稍後重試。'):'')+
    (skipped.length?actionRow('wallet','pen','檢查錢包設定'):'')+
    actionRow('prices','market',state.online?'更新價格與圖表':'開啟公開行情')+actionRow('home','home','查看總覽'),
    button,()=>jobs[0].recheck?approve('solana',undefined,{recheck:true}):
      approve(all?undefined:jobs[0].chain,snapshot.failed?undefined:{jobs,skipped}))
  if(expanded)return showResult()
  syncResult=showResult
  showDock(true)
  const status=snapshot.paused?'同步已暫停':snapshot.failed?'同步中斷':left.length?'部分同步未完成':'同步完成'
  $('#dockLabel').textContent=status+(snapshot.failed||left.length&&!snapshot.paused?' · 查看原因':' · 查看結果')
}
async function changeView(settings){
  ++refreshEpoch
  clearTimeout(pendingPrice)
  $('#status').hidden=true
  historyState=null
  query=''
  close()
  if(personal()){
    await save(settings)
    await allowPrices()
    lazyHistory()
  }else{
    Object.assign(state,settings)
    derive();render()
  }
}
function viewMode(id){
  const stockView=id==='stock'
  if(stockView!==!!state.stockView)return changeView({stockView})
}
function priceSource(id){
  const equityLive=id==='stock'
  if(!state.stockView||equityLive===!!state.equityLive)return
  if(equityLive&&personal()&&(!state.equityApproved||!state.online)){
    return confirmBox('開啟股票報價？',
      'Yahoo Finance 會收到你的 IP、美股或 ETF 代號，以及換算所需的幣別。'+
      '股票模式顯示期間會每分鐘檢查報價，價格可能延遲。休市或缺少近期報價時暫用代幣均價。'+
      (!state.online?'同時啟用 CoinGecko 與 CryptoCompare 公開代幣行情。':'')+
      '不會傳送錢包地址、持有數量或交易紀錄。','開啟股票報價',
      ()=>changeView({online:true,equityApproved:true,equityLive:true}))
  }
  return changeView({equityLive})
}
function prices(){
  if(!state.online)return confirmBox('開啟公開行情？','將透過 HTTPS 向 CoinGecko 查詢代幣識別碼和法幣，必要時以 CryptoCompare 補充幣價。服務會看到 IP 和查詢的幣種，無法取得你的地址、交易檔或數量。開啟後，檢視圖表時也會更新行情。','開啟並更新',async()=>{
    await save({online:true})
    await allowPrices()
    close()
    updateMarkets()
  })
  sheet('公開行情',actionRow('fetch','refresh','更新價格與圖表','CoinGecko · CryptoCompare'+(liveStocks()?' · Yahoo Finance':''))+
    (state.equityApproved?actionRow('disableStocks','offline','撤回股票報價授權','改用各發行商的代幣均價'):'')+
    actionRow('disable','offline','關閉公開行情','保留本機價格與走勢')+
    note('僅查詢公開價格，不會使用 YML 中自訂的報價網址或金鑰。'))
}
let manual=null
function updating(){
  return manual?.epoch===refreshEpoch && manual.unit===cur
}
function updateMarkets(pulling=false){
  clearTimeout(pendingPrice)
  if(updating())return manual.task
  if(!pulling)notify('正在更新公開行情…',30000)
  const task=loadPrices(true).catch(fail).finally(()=>{
    if(manual?.task===task)manual=null
  })
  manual={task,epoch:refreshEpoch,unit:cur}
  return task
}
pullToRefresh($('#main'),$('#pull'),
  ()=>state&&!busy&&!updating()&&$('#modal').hidden&&route().page!=='wallet',
  ()=>{
    if(!personal())return notify('示範帳戶使用模擬行情')
    if(!state.online)return prices()
    return updateMarkets(true)
  })
const stockScreen=()=>state?.stockView&&['home','holdings','pie','group','equity'].includes(route().page)
function lazyHistory(){
  clearTimeout(pendingPrice)
  const key=chartKey()
  const relevant=()=>key===chartKey()&&personal()&&state.online&&
    (stockScreen()||['home','asset','group'].includes(route().page))&&
    !(['asset','equity'].includes(route().page)&&metric==='qty')
  if(!relevant())return
  pendingPrice=setTimeout(async()=>{
    if(updating())await manual.task
    if(relevant()&&!updating())loadPrices(false).catch(fail)
  },200)
}
function refreshVisibleStocks(){
  if(document.hidden||!stockScreen()||!liveStocks()||busy||updating()||historyState?.loading||!$('#modal').hidden)return
  derive()
  render()
  loadPrices(false,false,true).catch(fail)
}
setInterval(refreshVisibleStocks,60000)
document.addEventListener('visibilitychange',refreshVisibleStocks)
async function loadPrices(explicit,force=false,spotOnly=false){
  const epoch=++refreshEpoch
  const unit=cur,days=span,key=chartKey()
  const {page,id}=route()
  const local=cache
  const focus=page==='equity'?equity(id):null
  const stocks=stockScreen()
  const basis=page==='group'?model.portfolios.find(g=>g.id===id)?.assets||[]:
    page==='asset'?[asset(id)]:focus?focus.members:model.assets
  const tickers=new Set(basis.map(a=>a?.instrument?.ticker).filter(Boolean))
  const candidates=(stocks?[...basis,...model.assets.filter(a=>tickers.has(a.instrument?.ticker))]:basis)
    .filter(a=>canonicalId(a?.coingecko))
  const history=spotOnly||['holdings','pie'].includes(page)?[]:
    [...new Map(candidates.filter(a=>page==='asset'||stocks&&a.instrument||a.qty!==0||a.historyMode==='trades')
    .map(a=>[canonicalId(a.coingecko),a])).values()]
  const valid=()=>epoch===refreshEpoch&&state.online&&unit===cur
  const current=()=>valid()&&chartKey()===key
  if(!explicit&&!history.length&&!stocks)return
  let requests=0,hits=0,ok=0,next=0
  const get=async url=>{
    if(!valid())throw Error('cancel')
    requests++
    if(history.length&&current()&&historyState?.epoch!==epoch){
      historyState={key,loading:true,epoch}
      if($('#reading'))render()
    }
    return JSON.parse(await call('price',url))
  }
  async function worker(){
    while(next<history.length&&current()){
      const item=history[next++]
      const found=await refreshHistory(item,unit,local,get,days,force)
      ok+=found
    }
  }
  try{
    if(explicit||stocks){
      const results=await Promise.all([
        refreshPrices(explicit?model.assets:candidates,unit,local,get,explicit),
        stocks&&liveStocks()?refreshStocks([...tickers],unit,local,get,days,explicit||force,
          ()=>current()&&liveStocks()&&!document.hidden):0
      ])
      hits=results[0]+results[1]
      if(explicit&&unit!=='USD'&&valid())await refreshPrices(model.assets,'USD',local,get,true)
      if(valid()){
        if(requests)await call('prices',JSON.stringify(local))
        if(valid()){derive();render()}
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
    if(current()&&explicit)notify(hits||ok?`已取得 ${hits} 項報價、${ok} 組走勢，其餘保留快取`:'行情未更新，已保留快取。請檢查網路與代幣識別碼')
  }finally{
    if(valid()){
      const redraw=requests||historyState?.loading||historyState?.missing!==(ok<history.length)
      historyState={key,missing:ok<history.length}
      if(redraw){derive();render()}
    }
  }
}
function start(){
  sheet('示範帳戶',note('數值、價格及交易均為示範資料。建立自己的帳戶後，資料將加密保存在此裝置。')+
    actionRow('import','import','匯入 YML','沿用原本的 CLI 設定')+actionRow('new','plus','手動建立錢包'))
}
async function action(key,id){
  if(navs.some(([k])=>k===key))return navigate(key,'',true)
  if(['cache','trades','pricefile','folder','rescan','import'].includes(key))return fileAction(key)
  switch(key){
    case 'start':return start()
    case 'appearance':return appearance()
    case 'theme':
      await call('appearance',id)
      document.documentElement.dataset.theme=id
      close();render();break
    case 'resetPrompts':
      await save({approvals:{}})
      refreshSheet()
      notify('已恢復所有鏈的同步提示')
      break
    case 'close':return close()
    case 'ok':if(sheetAction)return sheetAction();break
    case 'back':return window.goBack()
    case 'new':return setRaw(blank,true)
    case 'asset':case 'group':case 'holdings':case 'equity':return navigate(key,id)
    case 'viewMode':return viewMode(id)
    case 'priceSource':return priceSource(id)
    case 'alerts':return priceWarnings()
    case 'quantity':return editQty(asset(id))
    case 'showHistory':return historySheet()
    case 'loadHistory':clearTimeout(pendingPrice);loadPrices(false,true).catch(fail);break
    case 'metric':metric=id;render();lazyHistory();break
    case 'eye':concealed=!concealed;render();break
    case 'span':span=+id;render();lazyHistory();break
    case 'filter':filter=id;render();break
    case 'more':route().limit=(route().limit||25)+50;render();break
    case 'sort':return sheet('持倉排序',[['value','市值由高到低'],['change','漲幅由高到低'],['name','資產名稱']].map(([k,s])=>actionRow('sorted','sort',s,'',k,sort===k?icon('check'):'')).join(''))
    case 'sorted':sort=id;close();render();break
    case 'currency':{
      if(!personal())return start()
      const options=[...new Set([cur,...cfg.fiat.map(s=>s.toUpperCase()),'USD','TWD'])].filter(v=>/^[A-Z]{3,5}$/.test(v))
      return sheet('顯示幣別',options.map(v=>actionRow('unit','wallet',v,'',v,cur===v?icon('check'):'')).join(''))
    }
    case 'unit':await save({currency:id});close();if(state.online)updateMarkets();break
    case 'add':return sheet('選擇區塊鏈',Object.entries(names).map(([k,s])=>actionRow('edit','wallet',s,'',k)).join(''))
    case 'edit':return editor(id)
    case 'basket':return editBasket(id)
    case 'appendRule':return addRule()
    case 'raw':
      sheet('編輯 YML','<textarea id="yaml" autocorrect="off" autocapitalize="off" spellcheck="false"></textarea>'+note('可修改代幣、權重和手動成本。儲存前會檢查格式。'),'檢查並儲存',()=>setRaw($('#yaml').value),'source')
      $('#yaml').value=state.raw
      return
    case 'export':return sheet('匯出 YML',note('匯出的原始設定未加密，可能包含公開地址和節點金鑰。請選擇本機儲存空間。交易和價格快取不會寫入 YML。')+
      (cfg.solana.portfolios.length>1?'<label class="check"><input type="checkbox" id="portable">將重複的 portfolio 合併為清單</label>'+note('預設保留原格式。若其他 YAML 工具不接受重複欄位，可勾選此項。'):''),
      '選擇儲存位置',async()=>{await call('export',$('#portable')?.checked?portableConfig(state.raw):state.raw);close();notify('已匯出 YML')})
    case 'files':return localFiles()
    case 'report':return recentReport()
    case 'recheck':return approve('solana',undefined,{recheck:true})
    case 'movement':return tradeSheet(asset(route().id).mint,id)
    case 'reviewResult':if(state.review)return tradeSheet(state.review.mint,state.review.signature)
      break
    case 'applyReview':{
      const review=state.review
      if(!review?.different)return
      return confirmBox('更新這筆代幣紀錄？','將以剛才核對的結果取代這筆交易中此代幣的本機紀錄，包含手動匯入的變化。目前持倉不變。','確認更新',async()=>{
        await save({rows:applyReview(state.rows,review),review:null})
        close();notify('已更新交易紀錄，持倉餘額不變')
      })
    }
    case 'refresh':return refreshSheet()
    case 'approve':return approve(id)
    case 'syncAll':return approve()
    case 'syncOne':return chooseChain()
    case 'prices':return prices()
    case 'fetch':close();updateMarkets();break
    case 'disableStocks':return changeView({equityLive:false,equityApproved:false})
    case 'disable':++refreshEpoch;await call('allow','no');await save({online:false,equityLive:false,equityApproved:false});close();notify('公開行情已關閉');break
    case 'clear':return confirmBox('清除本機資料？','將永久刪除設定、持倉、交易紀錄和價格快取。已匯出的檔案不受影響。','永久清除',async()=>{
      ++refreshEpoch;await call('syncForget');await call('clear');clearDock();state=empty('');cache={};derive();navigate('home','',true)
    },'danger')
  }
}
document.addEventListener('click',async e=>{
  if(e.target===$('#modal')&&!busy)return close()
  const button=e.target.closest('button[data-action]')
  if(!button)return
  const key=button.dataset.action
  if(key==='dropRule'){button.closest('.rule').remove();return}
  if(activeSync){
    if(key==='cancel')return call('syncPause',activeSync.id).catch(fail)
    if(key==='syncHide')return call('syncHide').catch(fail)
    if(key==='syncMin')return close()
    if(['syncShow','syncAll','syncOne','approve','recheck'].includes(key))return activeSync.open()
    if(['new','applyReview','quantity','add','edit','basket','raw','clear','import','cache','trades','folder','rescan','resetPrompts'].includes(key))
      return notify('正在同步，請先暫停再修改錢包資料')
  }
  if(key==='dismissResult')return clearDock()
  if(key==='syncShow'&&syncResult)return showSavedResult()
  if(busy&&!['back','home','pie','wallet','market','asset','group','filter','eye','span','metric','more','close'].includes(key)){
    notify('正在處理，請稍候');return
  }
  const outer=!busy
  if(outer)busy=true
  try {await action(key,button.dataset.id)}
  catch(e){fail(e)}
  finally{if(outer)busy=false}
})
async function init(){
  try{
    state=JSON.parse(await call('read','profile')||'null')||empty('')
    cache=JSON.parse(await call('read','prices')||'{}')
    await allowPrices()
    const session=await call('syncWatch')
    derive()
    render()
    if(session)await followSync(JSON.parse(session))
    else{lazyHistory();if(personal())recentReport(true).catch(fail)}
  }catch(e){
    $('#main').innerHTML=emptyView('暫時無法開啟本機資料，請重新啟動 App。'+esc(e.message))
  }
}
init()


// A basket edits only its own YAML rules. Removing a row does not remove
// the on-chain holding or transaction history.
function editBasket(id){
  const index=id===''?-1:Number(id.slice(1))
  const current=cfg.solana.portfolios[index]
  const reusable=model.assets.filter(a=>a.chain==='solana'&&a.mint!=='@native'&&a.coingecko)
  const picker=reusable.length?`<label>加入既有代幣<select id="reuse"><option value="">選擇代幣</option>${reusable.map((a,i)=>`<option value="${i}">${esc(a.symbol)} · ${esc(short(a.mint))}</option>`).join('')}</select></label>`:''
  sheet(index<0?'新增投資組合':'編輯投資組合',`<label>組合名稱<input id="basketName" value="${esc(current?.name)}" placeholder="例如，科技龍頭"></label>
    <div id="rules"></div>${picker}${btn('appendRule',icon('plus',18)+'手動新增代幣','','soft')}`+
    note('目標比重可留空。移除成分只改變這個組合。匯出時會保留未修改的其他欄位。'),'儲存組合',async()=>{
    const tokens=Object.create(null)
    for(const el of document.querySelectorAll('.rule')){
      const mint=el.querySelector('.mint').value.trim()
      const symbol=el.querySelector('.symbol').value.trim()
      const coingecko=el.querySelector('.gecko').value.trim()
      const target=el.querySelector('.weight').value.trim()
      if(!mint||!symbol||!coingecko||/\s/.test(mint))throw Error('請填寫代幣代號、Mint 和 CoinGecko ID')
      if(!canonicalId(coingecko))throw Error('請填入有效的 CoinGecko ID')
      if(['__proto__','prototype','constructor','@native','portfolio'].includes(mint)||tokens[mint])throw Error('代幣重複或 Mint 格式有誤')
      if(target&&(!/^\d+(\.\d+)?$/.test(target)||+target>100))throw Error('目標比重請填 0 到 100')
      tokens[mint]={symbol,coingecko,...(target!==''?{target_pct:+target}:{})}
    }
    if(!Object.keys(tokens).length)throw Error('請加入至少一種代幣')
    const name=$('#basketName').value.trim()
    if(!name)throw Error('請輸入組合名稱')
    const raw=upsertPortfolio(state.raw,index,name,tokens)
    await save({raw,approvals:validApprovals(withNodes(parseConfig(raw),state),state.approvals)},false)
    derive()
    navigate('pie','',true)
    notify('已儲存投資組合')
  })
  if(current) for(const [mint,rule] of Object.entries(current.tokens))addRule({...rule,mint})
  if(!current&&!reusable.length)addRule()
  if($('#reuse'))$('#reuse').onchange=e=>{
    if(!e.target.value)return
    const {coingecko,mint,symbol}=reusable[Number(e.target.value)]
    addRule({coingecko,mint,symbol})
    e.target.value=''
  }
}
function addRule(a={}){
  const node=document.createElement('div')
  node.className='rule'
  node.innerHTML=`<div class="fields">
    <label>代號<input class="symbol" placeholder="NVDAx" value="${esc(a.symbol)}"></label>
    <label>目標 %<input class="weight" placeholder="選填" inputmode="decimal" value="${esc(a.target_pct)}"></label>
    ${ib('dropRule','delete','移除成分')}</div>
    <label>Solana Mint<input class="mint" placeholder="代幣鑄造地址" value="${esc(a.mint)}"></label>
    <label>CoinGecko ID<input class="gecko" placeholder="nvidia-xstock" value="${esc(a.coingecko)}"></label>`
  $('#rules').appendChild(node)
  if(!a.mint)node.scrollIntoView({block:'nearest'})
}

