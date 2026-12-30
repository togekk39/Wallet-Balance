import {uiText,locale,watchText} from './language.js'
import {esc,icon,mark} from './icons.js'

const t=(tw,cn,en)=>locale==='zh-TW'?tw:locale==='zh-CN'?cn:en
const notificationTitle=()=>t('通知','通知','Notifications')
const heading=()=>t('股票代幣流動性','股票代币流动性','Stock token liquidity')
const liquidity=()=>t('流動性','流动性','Liquidity')
const checking=()=>t('正在檢查流動性…','正在检查流动性…','Checking liquidity…')
const stamp=()=>t('上次檢查','上次检查','Last checked')
const rule=()=>t('只在原本沒有流動性的代幣首次可交易時通知一次。',
  '只在原本没有流动性的代币首次可交易时通知一次。',
  'Only tokens first seen without liquidity can trigger an alert, once, when trading becomes available.')
const risk=()=>t('報價與流動性可能隨時變動，實際成交以交易平台為準。',
  '报价与流动性可能随时变化，实际成交以交易平台为准。',
  'Prices and liquidity can change. Check the trading venue before placing an order.')

export function bell(count,btn){
  const label=notificationTitle()+(count?' · '+count+' '+t('則未讀','条未读','unread'):'')
  const badge=count?'<b aria-hidden="true">'+(count>99?'99+':count)+'</b>':''
  return btn('notifications',icon('bell',21)+badge,'','iconbtn bell',label)
}

const dollars=value=>'$'+value.toLocaleString('en-US',value<0.01?
  {maximumSignificantDigits:4}:{minimumFractionDigits:2,maximumFractionDigits:value<1?6:2})

const source=chain=>chain==='solana'?'Jupiter':'DEX Screener'
function failureText({reason,status}){
  if(status){
    const message=status===429?uiText('行情服務暫時限制查詢'):
      [401,403].includes(status)?uiText('拒絕查詢'):
      status>=500?t('報價服務暫時無法使用','报价服务暂时不可用','Pricing service unavailable'):uiText('查詢失敗')
    return 'HTTP '+status+' · '+message
  }
  switch(reason){
    case 'network':return uiText('網路中斷或逾時')
    case 'format':return uiText('回應格式錯誤')
    case 'block':return t('區塊高度無效','区块高度无效','Invalid block number')
    case 'older':return t('收到較舊的區塊資料','收到较旧的区块数据','Outdated block data')
    case 'price':return t('缺少有效的代幣價格','缺少有效的代币价格','Missing or invalid token price')
    case 'liquidity':return t('缺少有效的流動性資料','缺少有效的流动性数据','Missing or invalid liquidity data')
    default:return uiText('查詢失敗')
  }
}

function errorGroup(group,names,dt){
  const {chain,tokens,at,retry}=group
  const symbols=tokens.map(token=>'<bdi>'+esc(token.symbol)+'</bdi>')
  const rest=symbols.length>5?'<details><summary>'+t('其他代幣','其他代币','More tokens')+
    ' ('+(symbols.length-5)+')</summary>'+symbols.slice(5).join(' · ')+'</details>':''
  const next=retry>Date.now()?new Date(retry).toLocaleString(locale,
    {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}):''
  return '<div class="liquidityError"><div class="between"><strong>'+esc(names[chain])+' · '+source(chain)+
    '</strong>'+(at?'<time>'+dt(at)+'</time>':'')+'</div>'+
    '<div class="liquidityReason">'+icon('info',17)+'<span>'+esc(failureText(group))+'</span></div>'+
    '<div class="liquiditySymbols">'+symbols.slice(0,5).join(' · ')+rest+'</div>'+
    (next?'<small>'+t(next+' 後可重試',next+' 后可重试','Retry after '+next)+'</small>':'')+'</div>'
}

export function notificationPage(targets,inbox,{personal,enabled,automatic,running,offline,fresh,names,
    btn,ib,emptyView,note,dt,trades=''}){
  const {rows,latest,failed,checked,errors}=inbox
  const refresh=enabled&&targets.tokens.size&&!running?
    btn('liquidityRefresh',icon('refresh',17)+t('重新檢查','重新检查','Check now'),'','pill'):''
  const header='<header>'+ib('back','back',uiText('返回'))+'<div class="stretch"><h1>'+
    notificationTitle()+'</h1></div>'+refresh+'</header>'+trades
  const scope=personal?t('全部清單','全部清单','All lists')+' · '+uiText('股票')+' '+targets.stocks+' · '+
    t('追蹤合約','跟踪合约','Contracts')+' '+targets.tokens.size:uiText('示範帳戶')
  const intro='<div class="liquidityIntro"><span class="tile">'+icon('coins')+'</span><div>'+
    '<h2>'+heading()+'</h2><small>'+scope+'</small></div></div>'
  const setup=(text,key,label)=>header+intro+emptyView(text,btn(key,label,'','soft'))
  if(!personal)return setup(t('示範帳戶不查詢流動性。請先建立或匯入錢包。','示范账户不查询流动性。请先创建或导入钱包。',
    'Liquidity checks are off in the demo. Create or import a wallet to get started.'),'start',uiText('設定地址或匯入資料'))
  if(!targets.stocks)return setup(t('將股票加入自選清單，就能追蹤相關代幣。','将股票加入自选清单，即可跟踪相关代币。',
    'Add stocks to a watchlist to track their tokens.'),'market',watchText().title)
  if(!targets.tokens.size)return setup(t('目前沒有可核對的股票代幣合約。','目前没有可核实的股票代币合约。',
    'No matching stock token contracts yet.'),'market',watchText().title)
  if(!enabled)return setup(t('開啟分鏈報價後，就能檢查清單中股票的代幣流動性。','开启分链报价后，即可检查清单中股票的代币流动性。',
    'Enable chain pricing to check token liquidity for your watchlists.'),'routePrices',
    t('啟用分鏈報價','启用分链报价','Enable chain pricing'))
  const status=running?checking():offline?uiText('網路中斷或逾時'):failed&&!checked?
    t('全部查詢失敗','全部查询失败','All checks failed'):
    latest?stamp()+' '+dt(latest):t('尚未檢查','尚未检查','Not checked yet')
  const available=rows.filter(row=>!row.stale).length
  const info='<div class="liquidityStatus" role="status"><span>'+status+
    (!running&&failed&&!offline?(checked?' · '+t('部分查詢失敗','部分查询失败','Some checks failed'):'')+
      ' ('+failed+'/'+(failed+checked)+')':'')+'</span>'+
    (available&&!offline?'<b>'+t('首次可交易','首次可交易','First available')+' '+available+'</b>':'')+'</div>'
  const issues=errors.map(group=>errorGroup(group,names,dt)).join('')
  const schedule=automatic?t('每次啟動時自動檢查','每次启动时自动检查','Checks at startup'):
    btn('launchQuotes',t('開啟「啟動時更新報價」','开启“启动时更新报价”','Enable price updates at startup'),'','textbtn')
  function item({key,token,price,liquidity,stale}){
    const badge=stale||offline?uiText('快取'):fresh.has(key)?t('新增','新增','New'):''
    return btn('liquidityDetail',mark(token)+'<span class="stretch"><strong><bdi>'+esc(token.symbol)+'</bdi>'+
      (badge?'<span class="liquidityTag'+(stale||offline?' cached':'')+'">'+badge+'</span>':'')+'</strong>'+
      '<small>'+esc(token.instrument.ticker)+' · '+names[token.chain]+'</small></span>'+
      '<span class="right"><strong>'+dollars(liquidity)+'</strong><small>'+dollars(price)+'</small></span>'+
      icon('right',15),key,'asset liquidityItem')
  }
  const columns='<div class="between dim"><span>'+uiText('代幣')+' / '+uiText('股票')+'</span><span>'+
    liquidity()+' / '+uiText('代幣價格')+' (USD)</span></div>'
  const empty=running||offline||!checked?'':emptyView(icon('bell',24)+(failed?
    t('已完成的查詢中沒有新通知。請稍後重新檢查。','已完成的查询中没有新通知。请稍后重新检查。',
      'No new alerts in the completed checks. Try again later.'):
    t('目前沒有新通知。','目前没有新通知。','No new alerts.')))
  const missing=targets.stocks-targets.covered
  const hint=missing?note(t('尚無對應合約的股票','暂无对应合约的股票','Stocks without matching contracts')+' · '+missing):''
  return header+intro+info+issues+(rows.length?columns+rows.map(item).join(''):empty)+
    '<div class="liquiditySchedule">'+icon('history',16)+schedule+'</div>'+note(rule())+hint+(rows.length?note(risk()):'')
}

export function liquidityDetail(row,{names,stampFull,note}){
  const {token,price,liquidity:amount,notifiedAt,checkedAt}=row
  const field=(label,value)=>'<div class="observation"><span>'+label+'</span><strong>'+esc(value)+'</strong></div>'
  return field(uiText('股票'),token.instrument.ticker)+field(t('發行商','发行商','Issuer'),token.instrument.issuer)+
    field(uiText('區塊鏈'),names[token.chain])+field(liquidity()+' (USD)',dollars(amount))+
    field(uiText('代幣價格')+' (USD)',dollars(price))+field(t('首次可交易','首次可交易','First detected'),stampFull(notifiedAt))+
    field(stamp(),stampFull(checkedAt))+field(t('資料來源','数据来源','Source'),source(token.chain))+
    '<dl class="orderIds"><dt>'+(token.chain==='solana'?'Mint':t('合約地址','合约地址','Contract'))+
    '</dt><dd dir="ltr">'+esc(token.mint)+'</dd></dl>'+note(risk())
}

export const poolTitle=()=>t('流動性與池子深度','流动性与池子深度','Liquidity and pool depth')
export const poolConsent=()=>t(
  '代幣詳情會自動查詢流動性和池子深度。DEX Screener 會收到鏈別和公開合約或 mint，必要時會以代幣 ID 向 CoinGecko 查詢合約。Osmosis 交易池清單由 SQS 提供。服務可看到 IP，不會收到錢包地址、持有數量或交易紀錄。',
  '代币详情会自动查询流动性和池子深度。DEX Screener 会收到链名和公开合约或 mint，必要时会以代币 ID 向 CoinGecko 查询合约。Osmosis 交易池列表由 SQS 提供。服务可看到 IP，不会收到钱包地址、持有数量或交易记录。',
  'Token details automatically load liquidity and pool depth. DEX Screener receives the network and public contract or mint. CoinGecko can receive a coin ID to find its contract. SQS supplies Osmosis pools. These services see your IP. Wallet addresses, balances and trades stay on this device.')

function poolRow({venue,usd,sides}){
  const quantity=n=>Number.isFinite(n)&&n>=0?n.toLocaleString('en-US',{maximumSignificantDigits:8}):uiText('未提供')
  return `<div class="poolRow">
    <div class="poolValue"><span>${venue?'<bdi>'+esc(venue)+'</bdi> · ':''}${liquidity()} (USD)</span><strong dir="ltr">${Number.isFinite(usd)?dollars(usd):uiText('未提供')}</strong></div>
    <div class="poolSides">${sides.map(s=>`<div><small><bdi>${esc(s.symbol)}</bdi> ${t('儲備','储备','reserve')}</small>
      <bdi>${quantity(s.amount)}</bdi></div>`).join('')}</div></div>`
}

export function poolView(view,names){
  const {rows,target,time,loading,error,status,retry,offline,demo}=view
  const chain=target?.split(':')[0]
  const provider=demo?uiText('示範'):chain==='osmosis'?'Osmosis SQS':chain==='coin'?'CoinGecko':
    target?'DEX Screener · '+names[chain]:''
  const clock=ms=>new Date(ms).toLocaleTimeString(locale,{hour12:false})
  const info=[provider,time&&clock(time)].filter(Boolean).join(' · ')
  const wait=retry>Date.now()
  const message=offline?uiText('網路中斷或逾時'):loading?checking():wait?uiText('限流')+' · '+clock(retry)+' '+uiText('後可重試'):
    error==='failed'?uiText('暫時無法取得行情')+(status?' · HTTP '+status:''):
    !rows?.length?t('查無對應的流動池資料。','查无对应的流动池数据。','No matching pool data available.'):''
  return (message?`<small role="status">${message}</small>`:'')+
    (rows?.length?rows.map(poolRow).join('')+`<small>${t('雙邊儲備不代表可成交數量。','双边储备不代表可成交数量。','Reserves do not guarantee trade size.')}</small>`:'')+
    (info?`<small>${esc(info)}</small>`:'')
}

export function poolQuote(q){
  const available=!q?.fallback&&Number.isFinite(q?.liquidity)&&q.liquidity>=0
  if(!available)return ''
  const label=[q.source,q.stale?uiText('快取'):''].filter(Boolean).join(' · ')
  return q.pool?`<div class="quotedPool">${poolRow(q.pool)}<small>${esc(label)}</small></div>`:
    `<div class="poolValue"><span>${esc(label)} · ${liquidity()} (USD)</span><strong dir="ltr">${dollars(q.liquidity)}</strong></div>`
}
