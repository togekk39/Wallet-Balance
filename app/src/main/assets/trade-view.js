import {eventLines,orderEvents,providerState} from './order-history.js'
import {stockByMint} from './stock-identity.js'
import {esc as e,icon,mark} from './icons.js'
import {button,note,section,bar,field,select,facts,idCard,main,tokenMark} from './trade-controls.js'
import {basketForm,basketPanel,basketTitles,reviewSwitch,deferredPanel,retryControls} from './basket-view.js'
import {strategyView,strategyTitles} from './strategy-view.js'
import {hotWallets,salmonPackages,salmonEditions,walletRoute} from './wallet-session.js'
import {SOL,OSMO,t,qr,short,units,coins,mints,osmoAssets} from './trade-core.js'

const name=chain=>chain===SOL?'Solana':chain===OSMO?'Osmosis':chain
const connectLabel=()=>t('連結錢包','Connect wallet')
const WC=`<svg width="20" height="18" viewBox="0 0 32 22" aria-hidden="true"><path d="M2 7Q16 -7 30 7l-3 3Q16 -1 5 10zm2 6 3-3 5 5 4-4 4 4 5-5 3 3-8 8-4-4-4 4z" fill="currentColor"/></svg>`
export const modes=()=>({market:t('市價','Market'),limit:t('限價','Limit'),trigger:t('美元觸發','USD trigger'),dca:t('定期定額','DCA')})
const directions=()=>({buy:t('買入','Buy'),sell:t('賣出','Sell')})
const optional=()=>t('選填','Optional')
const chainTabs=(s)=>bar('chain',[[SOL,mark('SOL')+'Solana'],[OSMO,mark('OSMO')+'Osmosis']],s.f.chain,'deskChain')
const tokenButton=(key,a)=>button('pick:'+key,tokenMark(a)+`<b>${e(a.symbol)}</b>`+icon('down',16),'deskToken')
function extras(f){
  const limit=f.mode==='limit',trigger=f.mode==='trigger',dca=f.mode==='dca'
  const entry=(name,k,unit,ph)=>field(name,k,f[k],unit,ph)
  let text=''
  if(trigger){
    const types=[['single',t('單一觸發','Single trigger')],['trail',t('移動觸發','Trailing')],
      f.side==='buy'?['otoco',t('進場後停利停損 · OTOCO','Entry + TP / SL · OTOCO')]:['oco',t('停利停損 · OCO','TP / SL · OCO')]]
    text+=select('variant',f.variant,types,t('策略','Strategy'))
    if(f.variant==='trail')text+=entry(t('追蹤距離（50–9000）','Trail (50–9000)'),'trail','bps')
    else if(f.variant!=='oco')text+='<div class="deskGrid">'+
      select('condition',f.condition,[['below',t('跌至','Falls to')],['above',t('升至','Rises to')]],t('條件','Condition'))+
      entry(t('觸發價','Trigger'),'price','USD')+'</div>'
    if(['oco','otoco'].includes(f.variant))text+='<div class="deskGrid">'+entry(t('停利','Take profit'),'tp','USD')+entry(t('停損','Stop loss'),'sl','USD')+'</div>'
  }
  if(limit)text+=entry(t('限價','Limit price')+' · 1 '+f.base.symbol,'price',f.quote.symbol)
  if(dca){
    text+=`<div class="deskGrid">${entry(t('執行次數','Rounds'),'count','')}${entry(t('間隔','Interval'),'interval',t('分鐘','min'))}</div>`+
      bar('interval',[['60',t('每小時','Hourly')],['1440',t('每天','Daily')],['10080',t('每週','Weekly')]],f.interval,'deskFractions')+
      `<div class="deskGrid">${entry(t('下限','Min'),'min','USD',optional())}${entry(t('上限','Max'),'max','USD',optional())}</div>`+
      field(t('首次執行（留空立即開始）','First round (blank for now)'),'start',f.start,'','','datetime-local','text')
  }
  if((trigger||limit)&&f.chain===SOL)text+=select('days',f.days,['1','7','30','90','365'].map(d=>[d,d+t(' 天',' days')]),t('有效期限','Good for'))
  if(trigger||f.mode==='market')text+=select('bps',f.bps,['10','30','50','100','200','300','500'].map(n=>[n,+n/100+'%']),t('滑價上限','Max slippage'))
  return text
}
function orderForm(s){
  const {f,wallet,balance}=s
  const buy=f.side==='buy',input=buy?f.quote:f.base,out=buy?f.base:f.quote
  const sol=f.chain===SOL,market=f.mode==='market',custody=sol&&['trigger','dca'].includes(f.mode)
  const type=Object.entries(modes()).filter(([k])=>sol||['market','limit'].includes(k))
  return `<div class="deskPair">${tokenButton('base',f.base)}<span>/</span>${tokenButton('quote',f.quote)}
    ${button('reverse',icon('sort',19),'deskFlip',t('交換交易對','Flip pair'))}</div>
    <div class="deskMeta">${sol?'Jupiter':'Osmosis'} · ${t('主網','Mainnet')} <span>${e(short(f.base.id))}</span></div>`+
    bar('side',Object.entries(directions()),f.side,'deskSides '+f.side)+
    bar('mode',type,f.mode,'deskTypes')+
    field(f.mode==='dca'?t('總投入金額','Total budget'):t('支付數量','You pay'),'amount',f.amount,input.symbol)+
    (wallet?`<div class="deskInline"><small>${t('可用','Available')} · ${balance==null?'—':e(units(balance,input.d))} ${e(input.symbol)}</small>
      ${button('balance',icon('refresh',14)+t('查餘額','Balance'),'textbtn')}</div>`+
      (balance>0n?bar('pct',['25','50','75','100'].map(n=>[n,n+'%']),'','deskFractions'):''):'')+
    extras(f)+
    (market?`<div class="deskQuote"><div><small>${s.quote?.scaledOut?t('預估收到（鏈上）','Est. on-chain'):t('預估收到','Est. proceeds')}</small><b id="deskOutput">${s.quote?e(units(s.quote.out,out.d)):'—'} ${e(out.symbol)}</b></div>
      ${button('quote',icon('refresh',16)+t('試算','Quote'),'pill')}</div>`:'')+
    (s.quote?`<div id="quoteDetails">${sol?'<div data-trade-stock="quote"></div>':''}${facts(s.quote.lines.slice(1))}${note(t('試算報價，確認前會重新取得。','Indicative only. Refreshed before review.'))}</div>`:'')+
    (s.ticketRetry?button('ticketRetryStart',t('在背景繼續重試','Keep retrying in background'),'soft'):'')+
    (f.mode==='limit'?`<div class="deskQuote"><div><small>${t('依限價估計收到（未扣費）','At limit, before fees')}</small><b id="deskLimit">${e(s.limitOutput())}</b></div></div>`:'')+
    (custody?note(t('Jupiter V2 將全額存入 Privy 託管金庫。美元條件只決定何時執行，成交價不保證。','Jupiter V2 deposits the full budget into a Privy custodial vault. USD triggers do not guarantee the fill price.')+
       (f.mode==='dca'?t(' 每期至少 10 美元。',' Minimum $10 per round.'):t(' 最低 10 美元。',' Minimum $10.'))):'')+
    (f.mode==='limit'&&sol?note(t('固定兌換比率使用即將停用的 Jupiter Trigger V1。若不支援此幣對，可改用美元觸發。','Fixed rate via legacy Jupiter Trigger V1, scheduled for retirement. USD triggers are also available.')):'')+
    (f.base.stock||f.quote.stock?note(t('股票代幣按未套用倍率的代幣單位委託。請核對發行商、換股倍率及所在地交易資格。','Stock tokens use unscaled token units. Check issuer, conversion ratio and eligibility.')):'')+
    (custody&&wallet&&!wallet.methods.includes('solana_signMessage')?
      note(t('此錢包無法簽署登入訊息。可使用市價或固定限價，或切換錢包。','This wallet cannot sign login messages. Use market or fixed limits, or switch wallets.'))+
        main('accounts',t('切換錢包','Switch wallet')):
      wallet?main('preview',t('預覽','Review ')+directions()[f.side]+' '+e(f.base.symbol),f.side):main('connect',icon('wallet',19)+connectLabel()))+
    (custody?note(t('首次預覽會查詢或建立金庫。每筆訂單另行確認。','First preview checks or registers your vault. Confirm each order separately.')):'')+
    (s.quote||wallet?'':`<div class="deskFoot">${icon('shield',16)}${t('由你的錢包簽署每筆主網交易','Sign every mainnet transaction in your wallet')}</div>`)
}

const copyAccount=wallet=>'copy:'+wallet.chain+':'+wallet.account
function funding(s){
  const {f,wallet}=s,deposit=f.flow==='deposit',a=f.fund
  const route=coins.find(c=>c.id===a.id&&c.to),ibc=route&&f.path==='ibc'
  const from=deposit&&ibc?route.chain:OSMO
  return bar('flow',[['deposit',t('存入','Deposit')],['withdraw',t('提領','Withdraw')]],f.flow,'deskSides buy')+
    `<div class="deskPair">${tokenButton('fund',a)}</div>`+
    (route?bar('path',[['local','Osmosis'],['ibc','IBC · '+route.chain]],f.path,'deskTypes'):'')+
    (!wallet?main('connect',icon('wallet',19)+connectLabel()):deposit&&!ibc?
      note(t('僅接收 Osmosis 網路資產。其他網路請先確認跨鏈通道。','Only send assets on Osmosis. For other networks verify the IBC channel.'))+
      `<div class="deskQr">${qr(wallet.account)}</div>`+idCard(t('Osmosis 收款地址','Osmosis receiving address'),wallet.account)+
      button(copyAccount(wallet),t('複製地址','Copy address'),'soft'):
      (deposit?idCard(t('存入目前的 Osmosis 錢包','Deposit to this Osmosis wallet'),wallet.account):
        field(t('收款地址','Recipient'),'recipient',f.recipient,'',(ibc?route.prefix:'osmo')+'1…','text','text'))+
      field(t('轉帳數量','Amount'),'fundAmount',f.fundAmount,a.symbol)+
      field('Memo','memo',f.memo,'',t('選填，交易所可能要求填寫','Optional, exchanges may require it'),'text','text')+
      note(ibc?from+' → '+(deposit?OSMO:route.chain)+' · '+t('請預留來源鏈手續費。','Reserve source-chain fees.'):'Osmosis · MsgSend')+
      (deposit&&!s.sessions.has(from)?main('source',WC+t('連結來源錢包 ','Connect source ')+from):main('preview',deposit?t('預覽存入','Review deposit'):t('預覽提領','Review withdrawal'))))
}
function orderStatus(state){
  const status=String(state).toLowerCase()
  const text={pending:'等待確認',open:'掛單中',active:'執行中',executing:'成交處理中',filled:'已成交',
    depositing:'存入中',deposit_failed:'存入失敗',completed:'已完成',cancelled:'已取消',canceled:'已取消',partially_filled:'部分成交',partial:'部分成交',
    expired:'已到期',failed:'失敗',closed:'已結束',pending_withdraw:'待退款',ready_to_cancel:'待退款',withdrawing:'提款中'}
  return t(Object.hasOwn(text,status)?text[status]:state,state)
}
function showOrder(s,r,i){
  const osmo=s.f.chain===OSMO
  const list=osmo?osmoAssets:s.solAssets
  const asset=k=>list.find(a=>a.id===k)
  const symbol=k=>asset(k)?.symbol||short(k)
  const format=(n,k)=>n==null?'—':asset(k)?units(n,asset(k).d)+' '+symbol(k):n+' '+t('最小單位','atomic units')
  const key=osmo?r.base:r.inputMint,other=osmo?r.quote:r.outputMint
  const direction=osmo?(r.side==='bid'?directions().buy:directions().sell):(r.kind==='recurring'?'DCA V1':modes()[r.kind])
  const lifecycle=r.rawState==='ready_expire'?t('到期處理中','Expiry in progress'):
    r.kind==='trigger'&&providerState(r)==='partial'?orderStatus('partial'):orderStatus(r.state)
  const status=osmo?(r.locked<=0?t('待領取','Claimable'):r.filled>0?t('部分成交','Partial'):t('掛單中','Open')):lifecycle
  const lines=osmo?[[t('限價','Price'),r.price+' '+symbol(other)],
    [t('已成交 / 委託','Filled / placed'),r.filled+' / '+r.placed+' '+symbol(r.input)],
    [t('鎖定','Locked'),r.locked+' '+symbol(r.input)],[t('待領','Claimable'),r.claimable+' '+symbol(r.output)]]:
    [[t('投入','Input'),format(r.inputAmountInitial??r.initialInputAmount??r.rawMakingAmount,key)],
      [t('剩餘','Remaining'),format(r.inputAmountRemaining??r.remainingInputAmount??r.rawRemainingMakingAmount,key)]]
  if(r.kind==='trigger'&&r.orderType==='otoco')lines.push([t('子單','Exit orders'),t('父單成交後生效','Active after entry fills')])
  if(r.kind==='dca')lines.push([t('已完成','Filled'),r.roundsFilled+' / '+r.numberOfRounds],
    [t('下次執行','Next round'),r.nextFillAt?new Date(r.nextFillAt).toLocaleString():'—'])
  if(r.kind==='recurring')lines.push([t('間隔（秒）','Interval (s)'),r.cycleFrequency],[t('每期投入','Per round'),format(r.rawInAmountPerCycle,key)])
  if(r.minPriceUsd||r.maxPriceUsd)lines.push(['USD',(r.minPriceUsd||'—')+' – '+(r.maxPriceUsd||'—')])
  if(r.expiresAt||r.expiredAt)lines.push([t('到期','Expires'),new Date(r.expiresAt||r.expiredAt).toLocaleString()])
  if(r.trailingBps)lines.push([t('追蹤距離','Trail'),r.trailingBps/100+'%'])
  if(r.triggerPriceUsd)lines.push([r.triggerCondition==='below'?t('跌至','Below'):t('升至','Above'),r.triggerPriceUsd+' USD'])
  if(r.tpPriceUsd)lines.push(['TP / SL',r.tpPriceUsd+' / '+r.slPriceUsd+' USD'])
  if(r.rawTakingAmount)lines.push([t('指定收款量','Target output'),format(r.rawTakingAmount,other)])
  if(r.outputAmountTotal||r.outputAmount)lines.push([t('累計收到','Received'),format(r.outputAmountTotal??r.outputAmount,other)])
  const history=['dca','trigger'].includes(r.kind)?eventLines(orderEvents(r)):[]
  const cancel=osmo?r.locked>0&&!r.claimable:r.canCancel
  return `<article class="deskCard"><div class="deskInline"><b>${e(symbol(key))} ${osmo?'/':'→'} ${e(symbol(other))}</b><small>${e(direction+' · '+status)}</small></div>
    ${facts(lines)}${history.length?'<details><summary>'+t('執行與退款紀錄','Execution and refund history')+'</summary>'+facts(history)+'</details>':''}
    <details><summary>${t('委託明細','Order details')}</summary>${idCard(t('訂單編號','Order ID'),r.id)}
    ${idCard(symbol(key),key)}${idCard(symbol(other),other)}${osmo?idCard('Sumtree',r.book+' · '+r.tick):''}</details>
    ${osmo&&r.claimable>0?button('claim:'+i,t('領取成交款','Claim proceeds'),'soft')+
      (r.locked>0?note(t('請先領取，再重新查詢並取消剩餘掛單。','Claim first, then refresh to cancel the remainder.')):''):''}
    ${r.kind==='trigger'&&r.state==='open'?button('edit:'+i,t('修改委託','Edit order'),'soft'):''}
    ${cancel?button('cancel:'+i,['pending_withdraw','ready_to_cancel','withdrawing'].includes(r.state)?
      t('繼續退款','Resume withdrawal'):t('取消委託','Cancel order'),'soft neg'):''}</article>`
}
function recheck(r,i){
  return r.pending?button('receipt:'+i,icon('refresh',16)+t('查詢鏈上狀態','Check on-chain status'),'soft'):''
}
function orderList(s){
  const sol=s.f.chain===SOL,{orders,page,more}=s.history||{}
  return (sol?select('kind',s.f.kind,[['limit','Jupiter · '+t('固定比率 V1','Fixed rate V1')],['trigger','Jupiter · '+t('美元觸發 V2','USD trigger V2')],['dca','Jupiter · DCA V2'],['recurring','Jupiter · DCA V1']],t('委託類型','Order type'))+
    bar('history',[['active',t('未結委託','Open')],['past',t('歷史委託','History')]],s.f.history,'deskTypes'):'')+
    (!s.wallet?main('connect',icon('wallet',19)+connectLabel()):section(sol?'Jupiter':'Osmosis · Sumtree',button('orders',icon('refresh',16)+t('查詢委託','Refresh'),'pill'))+
      (!orders?note(t('查詢已連結帳戶的委託。','Fetch orders for the connected account.')):
        (orders.map((r,i)=>showOrder(s,r,i)).join('')||note(t('沒有符合的委託。','No matching orders.')))+
        `<div class="deskInline">${page>1?button('prev',t('上一頁','Previous'),'textbtn'):''}${more?button('next',t('下一頁','Next'),'textbtn'):''}</div>`))+
    (s.receipts.length?section(t('本次回報','Session activity'))+s.receipts.map((r,i)=>idCard(r.label+' · '+r.status,r.id)+recheck(r,i)).join(''):'')
}

function settings(s){
  const {config}=s
  return field('Jupiter API key · '+t('Trigger V2 必填','Required for Trigger V2'),'key','','',config.hasKey?t('已加密儲存，留空保留','Saved. Leave blank to keep'):'','password','text')+
    (config.hasKey?`<label class="check"><input type="checkbox" data-field="removeKey">${t('移除已存金鑰','Remove saved key')}</label>`:'')+
    note(t('金鑰由 Android 加密保存，僅送往 api.jup.ag。美元觸發與 DCA 的建單、查單及提款都需要個人 API 金鑰。切勿輸入私鑰或助記詞。','Android encrypts the key and only sends it to api.jup.ag. Trigger V2 and DCA require a personal key to create, view and withdraw orders. Never enter a private key or seed phrase.'))+
    main('save',t('儲存設定','Save settings'))+
    button('restore',t('恢復預設設定','Restore defaults'),'soft')+
    note(t('恢復預設會移除 Jupiter 金鑰。','Restoring defaults removes the Jupiter key.'))
}
const customTitle=()=>t('自訂連線服務','Custom connection services')
const signerTitle=()=>t('簽署憑證 SHA-256','Signing certificate SHA-256')
function salmonIdentity(s){
  const kind=s.identityKind
  const status=s.options[kind]
  const saved=s.options[kind+'Fingerprint']
  const info=idCard(t('Android 套件','Android package'),salmonPackages[kind])+
    (saved?idCard(t('已信任的簽署憑證 SHA-256','Trusted signing certificate SHA-256'),saved):'')
  if(s.sessions.size)return info+note(t('變更憑證前請先中斷錢包連線。','Disconnect wallets before changing the certificate.'))
  const remove=saved?button('clearFingerprint',t('移除指定憑證','Remove pinned certificate'),'soft'):''
  if(status==='missing'||status==='installed')return info+note(status==='missing'?
    t('尚未偵測到此版本。請先安裝，再重新開啟設定。','This edition was not detected. Install it and reopen settings.'):
    t('已安裝，但未偵測到 MWA 入口。','Installed, but no MWA handler was found.'))+remove
  if(saved&&status==='mwa')return info+note(t('已安裝的版本符合這個指紋。','The installed app matches this fingerprint.'))+remove
  return info+note(saved?
      t('無法確認原有憑證。如果你沒有更換簽署金鑰，請勿信任新的憑證。','Could not verify the saved certificate. Do not trust a new one unless you changed signing keys.'):
      t('Luma 會在手機上顯示已安裝版本的 SHA-256 指紋。只有你確認後才會儲存，不會自動連線。','Review the installed app’s SHA-256 certificate fingerprint on this device. Only your confirmation saves it. No wallet connection will start.'))+
    main('trustInstalled',t('讀取並核對憑證','Review installed certificate'))+
    `<details class="manualFingerprint" ${s.manualSigner?'open':''}><summary>${t('手動核對指紋','Verify fingerprint manually')}</summary>`+
    note(t('請使用簽署工具或可信發行者提供的憑證指紋。勿填 APK 檔案雜湊、私鑰或助記詞。','Use the certificate fingerprint from your signing tool or a trusted publisher. Never enter the APK hash, a private key or a seed phrase.'))+
    field(signerTitle(),'fingerprint','','',t('64 位十六進位字元','64 hexadecimal digits'),'text','text')+
    button('saveFingerprint',t('核對並儲存憑證','Verify and save certificate'),'soft')+'</details>'+remove
}
const choice=(id,title,detail,glyph='wallet')=>button(id,`<i>${glyph==='gem'?gemIcon:icon(glyph,21)}</i><span><b>${e(title)}</b><small>${e(detail)}</small></span>${icon('right',17)}`,'deskChoice')
const mainnet=chain=>name(chain)+' Mainnet'
const gemIcon=`<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M6 4h12l4 6-10 11L2 10zM2 10h20M9 4l-2 6 5 11 5-11-2-6"/></svg>`
function connect(s){
  const editions=salmonEditions(s.options)
  const row=kind=>{
    const status=s.options[kind]
    const detail=walletRoute(kind,s.options,s.target)?
      kind==='salmonTest'?t('已安裝 · 非官方測試版','Installed · Unofficial test build'):t('在手機直接授權 · MWA','Approve on this phone · MWA'):
      s.target!==SOL?t('僅支援 Solana 直連','Direct connection for Solana only'):
      status==='unverified'?(kind==='gem'?t('無法驗證官方版本','Cannot verify installation'):
        t('已安裝 · 核對簽署憑證','Installed · Verify certificate')):
      status==='missing'?t('尚未安裝','Not installed'):
      t('已安裝 · 未偵測到 MWA','Installed · MWA unavailable')
    return choice('wallet:'+kind,hotWallets[kind],detail,kind==='gem'?'gem':'wallet')
  }
  const available=Object.keys(hotWallets).some(k=>walletRoute(k,s.options,s.target))
  return `<div class="deskNetwork">${icon('globe',16)} ${e(mainnet(s.target))}</div>`+
    editions.map(row).join('')+row('gem')+
    note(available?t('請在錢包內選擇熱錢包帳戶並核准。每筆交易需另外簽署。','Choose a hot wallet account and approve. Each transaction needs a separate signature.'):
      s.target===SOL&&editions.some(k=>s.options[k]==='unverified')?t('點選錢包即可查看簽署憑證，確認信任後再連線。','Select a wallet to review its signing certificate before connecting.'):
      t('目前無法從這支手機直接授權此主網。仍可查行情與試算。','Neither wallet offers a direct app connection to this mainnet here. Quotes are available.'))+
    button('refreshWallets',t('重新偵測錢包','Check for wallets again'),'textbtn')+
    `<details class="deskPrivacy"><summary>${t('連線隱私','Connection privacy')}</summary>`+
    note(t('連線只在本次使用期間有效。查詢及交易時，節點或交易服務會收到公開地址與請求內容。','The session is temporary. Nodes and trading APIs receive public addresses and query details when used.'))+'</details>'
}
function panel(s){
  const {screen,plan,options:o}=s
  if(screen==='ticketRetry')return facts([[t('支付','You pay'),s.f.amount+' '+s.input.symbol],
    [t('收取資產','Receive'),s.output.symbol]])+retryControls(s,s.ticketRetry==='review')
  if(screen==='batch'||screen.startsWith('basket'))return basketPanel(s)
  if(screen.startsWith('strategy'))return strategyView(s)
  if(screen==='settings')return facts([
    [t('錢包連線','Wallet connection'),t('直接授權','Direct approval')],
    ['Jupiter',s.config.hasKey?t('自訂','Custom'):t('未設金鑰，Trigger V2 不可用','No key, Trigger V2 unavailable')]])+
    choice('custom',customTitle(),'Jupiter API key','sliders')+
    Object.keys(salmonPackages).filter(k=>k==='salmon'||o[k+'Fingerprint']||o[k]&&o[k]!=='missing')
      .map(k=>choice(k==='salmon'?'salmonIdentity':'salmonIdentity:'+k,hotWallets[k],signerTitle()+' · '+(o[k+'Fingerprint']?t('已指定','Pinned'):optional()))).join('')
  if(screen==='salmonIdentity')return salmonIdentity(s)
  if(screen==='custom')return settings(s)
  if(screen==='connect')return connect(s)
  if(screen==='walletInfo'){
    const kind=s.pairKind
    if(s.target!==SOL)return note(t('目前無法直接授權 Osmosis 或 IBC 來源鏈。你仍可查行情及試算。','Direct approval is unavailable for Osmosis and IBC source chains. You can still get quotes.'))
    if(o[kind]==='unverified')return note(t('無法驗證錢包來源，已停止連線。','Wallet identity could not be verified. Connection stopped.'))
    if(kind==='salmonTest'&&o[kind]==='mwa')return idCard(t('Android 套件','Android package'),salmonPackages[kind])+
      note(t('非官方測試版。請只使用全新、無資產的測試帳戶，勿匯入現有助記詞或核准主網交易。','Unofficial test build. Use a fresh, empty test account. Never import an existing seed phrase or approve mainnet transactions.'))+
      note(t('在 Salmon 切換至 Devnet 後測試。只會請求公開地址，不會簽署或連結交易帳戶。','Switch Salmon to Devnet first. This check requests a public address only, with no signing or trading session.'))+
      main('probeSalmon',t('測試 Devnet 連線','Test Devnet connection'))+
      button('confirmSalmon',t('連結 Solana 主網帳戶','Connect a Solana mainnet account'),'soft')
    if(kind==='salmonCommunity'||kind==='salmonTest')return idCard(t('Android 套件','Android package'),salmonPackages[kind])+
      note(t('此版本未提供 MWA 入口。請核對建置版本與安裝狀態。','No MWA handler found. Check this build and installation.'))
    const missing=o[kind]==='missing'
    const reason=kind==='salmon'?
      t('請安裝或更新至支援 MWA 的 Salmon Wallet Android 1.4.0 或更新版本。','Install or update to Salmon Wallet 1.4.0 or later for Android with MWA support.'):
      t('請安裝支援 MWA 的 Gem Wallet Android 版本。仍可在 Luma 追蹤及試算。','A version of Gem Wallet for Android with MWA is required. Tracking and quotes are still available.')
    return note(reason)+(missing||kind==='salmon'?button('download',t('取得 ','Get ')+hotWallets[kind],'soft'):'')
  }
  if(screen==='probeResult')return section(t('Devnet 連線成功','Devnet connected'))+
    idCard('Solana Devnet',s.probeAccount)+note(t('測試已結束。未建立主網連線，也未要求簽署。','Check complete. No mainnet session or signature was requested.'))
  if(screen==='pair')return `<div class="deskWait" role="status">${e(s.pairStatus)}</div>`+
    (s.probing?note(t('請在 Salmon 確認 Devnet 和測試帳戶。','Check Devnet and the test account in Salmon.')):
    note(t('請在錢包中核對主網及帳戶，再核准連線。','Check the mainnet and account in your wallet before approving.')))
  if(screen==='accounts')return [...s.sessions.values()].map(w=>
    section(w.name,button('switch:'+w.chain,t('切換帳戶','Switch account'),'pill'))+
    idCard(mainnet(w.chain)+' · '+short(w.account),w.account)+
    button(copyAccount(w),t('複製完整地址','Copy full address'),'textbtn')+
    (w.chain===SOL&&!w.methods.includes('solana_signMessage')?note(t('可簽署交易。此錢包未授權登入訊息。','Can sign transactions. Login messages unavailable.')):'')).join('')+
    note(t('僅在本次使用期間連線。中斷連線不會取消已送出的訂單。','Sessions are temporary. Disconnecting does not cancel orders.'))+
    main('disconnect',t('中斷全部連線','Disconnect all'))
  if(screen==='picker')return field(t('搜尋代號或識別碼','Search symbol or address'),'search',s.search,'',s.sol?'SOL, NVDAx, Mint':'ATOM, ibc/…','text','search')+
    (s.sol?button('remote',icon('search',17)+t('在 Jupiter 搜尋已驗證代幣','Search verified tokens on Jupiter'),'soft'):'')+
    `<div id="tokenResults">${pickerRows(s)}</div>`
  if(screen==='auth')return idCard('Solana',s.wallet.account)+note(t('Jupiter 要求簽署登入訊息來驗證持有權。請確認訊息包含此地址、到期時間與一次性驗證碼。此步驟不會轉帳。','Sign the Jupiter login challenge with this address, expiry and nonce. This step transfers no funds.'))+
    main('authenticate',t('前往錢包驗證','Authenticate in wallet'))
  if(screen==='edit'){
    const r=s.editRow,v=s.edit
    return idCard(t('訂單編號','Order ID'),r.id)+idCard(t('觸發資產','Trigger mint'),r.triggerMint)+
      (r.orderType==='oco'?'':r.trailingBps?field(t('追蹤距離','Trail'),'trail',v.trail,'bps'):
        field(t('觸發價','Trigger'),'price',v.price,'USD'))+
      (r.orderType==='single'?field(t('滑價上限（1–500，留空不變）','Slippage (1–500, blank to keep)'),'bps',v.bps,'bps',optional()):
        field(t('停利','Take profit'),'tp',v.tp,'USD')+field(t('停損','Stop loss'),'sl',v.sl,'USD'))+
      main('amend',t('預覽修改','Review changes'))
  }
  if(screen==='cancel')return idCard(t('訂單編號','Order ID'),s.cancelRow.id)+
    note(t('開始撤單後會停止執行，無法恢復。接著請簽署退款交易。若中途離開，請再查詢委託並完成退款。','Starting cancellation stops execution irreversibly. Sign the withdrawal next. If interrupted, reopen orders to finish the refund.'))+
    main('initCancel',t('開始撤單','Start cancellation'),'sell')
  if(screen==='review'){
    const direct=s.canSkipReview&&s.batch.skipReview
    const stale=plan.renewal&&(plan.renewing||plan.till<=Date.now())
    const sign=(label,disabled=false)=>button('sign',label,'primary '+plan.side,'',disabled||stale?'disabled':'')
    const details=facts(plan.lines)+idCard(t('簽署帳戶','Signing account')+' · '+name(plan.wallet.chain),plan.wallet.account)+
      plan.ids.map(([label,id])=>idCard(label,id)).join('')
    const skip=plan.leg&&s.batch?.mode!=='dca'?button('basketPickSkip',t('略過這檔或選擇多檔','Skip this or select several'),'soft'):''
    const label=direct?(s.batch.legs.indexOf(plan.leg)+1)+' / '+s.batch.legs.length+' · '+
      directions()[plan.side]+' '+plan.leg.asset.symbol:plan.label
    const heading=deferredPanel(s)+`<div class="deskReview">${e(label)}</div><div id="deskExpiry"></div>`+
      (plan.trade?'<div data-trade-stock="review"></div>':'')+
      (plan.signedNotSent||plan.previousSignatureExpired?note(t('上次簽署時報價已過期，舊交易未送出。新交易需要重新簽署。',
        'The quote expired while signing. Nothing was sent. The replacement needs a new signature.')):'')+
      (plan.renewed&&!stale?note(t('已更新本筆報價和交易，請核對最新金額與費用。','Swap refreshed. Check the latest amounts and fees.')):'')+
      (plan.renewAfter&&!plan.renewing?button('refreshRetry',t('立即重新取價並核對','Refresh and review now'),'soft'):'')+
      (plan.minimumChange?'<p class="minimumChange" role="status">'+e(plan.minimumChange)+'</p>':'')+reviewSwitch(s)
    if(direct){
      const {leg:{amount,asset,side},minimum}=plan
      const [input,output]=side==='buy'?[mints[1],asset]:[asset,mints[1]]
      return heading+facts([[t('支付','You pay'),units(amount,input.d)+' '+input.symbol],
        [t('最低收到（鏈上）','Minimum on-chain'),units(minimum,output.d)+' '+output.symbol]])+
        note(t('請在錢包核對金額、收款人、費用及權限。','Verify amounts, recipients, fees and permissions in your wallet.'))+
        sign(icon('wallet',18)+t('前往錢包簽署','Sign in wallet'))+skip+
        '<details class="deskCard"><summary>'+t('查看本筆明細','View order details')+'</summary>'+details+'</details>'
    }
    return heading+
    (plan.rfqReceiver?'<div class="deskError" role="alert">'+t(
      '單筆模擬失敗。報價商的股票代幣不足，可能到結算時才補足。已保留本筆 JupiterZ 固定價，簽署後仍可能交易失敗。',
      'Simulation failed. The maker lacks stock tokens and may supply them at settlement. The same JupiterZ price applies if filled. The trade can still fail after signing.')+'</div>'+
      idCard(t('你的收款代幣帳戶','Your receiving token account'),plan.rfqReceiver):'')+
    details+
    (s.section==='strategy'?note(t('本次只授權這一筆預存。Privy 託管全額，Jupiter 在關閉 Luma 後仍可執行。費用與最終成交價可能改變。','Approve only this deposit. Privy holds the funds. Jupiter can execute with Luma closed. Fees and fill price may change.')):'')+
    (plan.update?note(t('修改後可能立即成交。確認後直接透過 Jupiter 登入更新，不再要求錢包簽署。','Changes may trigger an immediate fill. Confirmation updates the order using your Jupiter login without a new signature.'))+
      main('sign',t('確認修改','Confirm changes')):
    note(t('請在錢包再次核對金額、收款人、費用及權限。若與上方不符或無法辨識，請拒絕簽署。','Verify amounts, recipients, fees and approvals in your wallet. Reject any mismatch or unknown operation.'))+
    (plan.rfqReceiver?
      button('rfqAccept',(plan.rfqAccepted?'✓ ':'')+t('我了解本筆模擬失敗，仍願承擔風險','I accept the risk of this failed simulation'),
        'soft','','aria-pressed="'+!!plan.rfqAccepted+'"'+(stale?' disabled':''))+
      sign(icon('lock',17)+t('以本筆固定價請求錢包簽署','Request signature at this fixed price'),!plan.rfqAccepted)+
      (stale?'':button('rfqRefresh',t('放棄本筆，重新取得 JupiterZ 固定價','Discard and refresh JupiterZ price'),'soft'))+
      (plan.leg?button('basketRetryStart',t('在背景繼續重試','Keep retrying in background'),'soft'):''):
      sign(icon('lock',17)+t('確認並請求簽署','Confirm and request signature'))))+
    skip
  }
  if(screen==='result'){
    const r=s.receipts[0]
    return section(r.status)+note(r.label)+idCard(r.updated?t('訂單編號','Order ID'):t('交易識別碼','Transaction ID'),r.id)+recheck(r,0)+
      (r.order?idCard(t('訂單編號','Order ID'),r.order):'')+
      note(t('請查驗鏈上紀錄及委託狀態。跨鏈到帳需另外核對，請勿重複送出。','Verify on-chain status and orders before retrying. Confirm IBC receipt separately.'))+
      (r.syncHint?note(r.syncHint):r.tradeAccount&&!r.failed&&!r.pending?note(t('若已追蹤簽署帳戶並記住同步授權，交易確認後會自動同步該鏈。','Once confirmed, trades sync this chain automatically if you track the signing account and have saved sync approval.')):'')+
      main('return',t('返回交易','Back to trading'))
  }
}
export function pickerRows(s){
  const rows=s.filtered()
  return rows.slice(0,s.limit).map((a,i)=>button('choose:'+i,tokenMark(a)+
    `<span class="stretch"><b>${e(a.symbol)}</b><small>${e(stockByMint(a.id)?stockByMint(a.id).issuer+' · ':a.stock?t('股票代幣 · ','Stock token · '):'')}${e(a.id)}</small></span>${icon('right',16)}`,'deskOption')).join('')+
    (rows.length>s.limit?button('more',t('顯示更多','Show more'),'soft'):'')+
    (!rows.length?note(t('找不到代幣，請核對識別碼。','No matching tokens. Check the address.')):'')
}
export function tradeView(s){
  const {screen,task}=s
  const titles={...basketTitles(s.retry?.job),edit:t('修改委託','Edit order'),settings:t('進階設定','Advanced settings'),custom:customTitle(),salmonIdentity:hotWallets[s.identityKind],walletInfo:hotWallets[s.pairKind],probeResult:hotWallets.salmonTest,picker:t('選擇資產','Select asset'),connect:connectLabel(),accounts:t('已連結帳戶','Accounts'),pair:hotWallets[s.pairKind],
    auth:t('驗證帳戶','Verify wallet'),review:t('核對委託','Review'),result:t('交易回報','Receipt'),cancel:t('確認撤單','Cancel order')}
  const pages=[['ticket',s.sol?t('單筆','Single'):t('下單','Trade')],['orders',t('委託','Orders')]]
  Object.assign(titles,strategyTitles())
  titles.ticketRetry=s.ticketRetry==='quote'?t('重試試算','Retry quote'):t('重試核對','Retry review')
  if(screen==='basketRoutes'&&!s.baskets.routes?.missing.length)titles.basketRoutes=basketTitles().basketSkipReview
  if(screen==='review'&&s.canSkipReview&&s.batch.skipReview)titles.review=t('準備簽署','Ready to sign')
  if(s.sol){
    pages.unshift(['basket',t('組合','Portfolio')])
    pages.splice(2,0,['strategy',t('策略單','Strategies')])
  }
  if(!s.sol)pages.push(['funds',t('存提款','Funds')])
  const contentView=()=>s.section==='strategy'?strategyView(s):s.section==='basket'?basketForm(s):s.section==='ticket'?orderForm(s):s.section==='orders'?orderList(s):funding(s)
  const message=s.error?`<div class="deskError" role="alert">${e(s.error)}</div>`:
    s.notice?`<div class="deskNotice" role="status">${e(s.notice)}</div>`:''
  if(['walletInfo','connect','pair','probeResult'].includes(screen)){
    const content=panel(s)
    return `<section class="desk"><div inert aria-hidden="true">${chainTabs(s)}${bar('section',pages,s.section,'deskSections')}${contentView()}</div>
      <div class="deskShade"><div class="deskSheet" role="dialog" aria-modal="true" aria-labelledby="walletTitle">
        <div class="heading"><h2 id="walletTitle">${titles[screen]}</h2>
        ${button('return',screen==='pair'?t('取消','Cancel'):t('返回','Back'),'textbtn')}</div>
        ${message}${content}</div></div></section>`
  }
  const step=task&&s.baskets.step
  const wait=step?'<div class="deskWait basketCheck"><span class="stretch" data-progress role="status">'+
    e(step.skip?t('正在停止本次檢查…','Stopping this check…'):task)+'</span>'+
    button('basketInterrupt',t('選擇略過','Skip items'),'textbtn','',step.skip?'disabled':'')+'</div>':''
  return wait+`<section class="desk" dir="ltr" ${task?'inert aria-busy="true"':''}><header>${screen?
    button('return',icon('back'),'iconbtn',t('返回','Back'))+'<h1>'+titles[screen]+'</h1>':
    '<h1 class="stretch">'+(s.section==='basket'?t('組合交易','Portfolio'):t('交易','Trade'))+'</h1>'+
    button(s.wallet?'accounts':'connect',icon('wallet',17)+(s.wallet?e(short(s.wallet.account)):connectLabel()),'pill')+
    button('settings',icon('sliders',20),'iconbtn',titles.settings)}</header>
    ${task&&!step?'<div class="deskWait" role="status"><span data-progress>'+e(task)+'</span></div>':''}
    ${message}
    ${screen?panel(s):chainTabs(s)+bar('section',pages,s.section,'deskSections')+contentView()}
    ${!screen&&s.sessions.size&&!s.wallet?button('accounts',titles.accounts,'soft'):''}</section>`
}
