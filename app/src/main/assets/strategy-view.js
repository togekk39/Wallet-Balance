import {canArchive} from './strategy-store.js'
import {eventLines} from './order-history.js'
import {esc as e,icon} from './icons.js'
import {button,note,section,field,select,facts,idCard,main,tokenMark} from './trade-controls.js'
import {t,units,short} from './trade-core.js'
import {strategyAssets,compile,evaluate,modes,targetPrice} from './strategy.js'
import {monitorKind} from './strategy-monitor.js'
import {monitorEditor,monitorView,explain,bases} from './strategy-monitor-view.js'
import {pendingEdit,updateCandidate} from './strategy-update.js'
import {dec,percent} from './strategy-valuation.js'

const templates=()=>({
  valuation:t('估值','Valuation'),rolling:t('滾動漲跌幅','Rolling return'),
  spot:t('固定漲跌幅','Fixed return'),week:t('本週開盤漲跌幅','From weekly open'),
  month:t('本月開盤漲跌幅','From monthly open'),cost:t('持有成本報酬率','Return on cost'),
  price:t('美元觸發','USD trigger'),ladder:t('分批掛單','Fixed ladder'),
  trail:t('移動觸發','Trailing'),oco:t('停利停損 · OCO','TP / SL · OCO'),
  otoco:t('進場後停利停損 · OTOCO','Entry + TP / SL · OTOCO'),dca:t('定期定額','DCA'),
  dcaBand:t('定期定額 · 固定漲跌幅區間','DCA · Fixed % range')
})
export const strategyTitles=()=>({strategyEdit:t('建立策略','New strategy'),strategyPreview:t('預覽策略','Strategy preview'),
  strategyCapture:t('另建固定價格單','Separate fixed order'),
  strategyPermission:t('更新範圍','Price edit limits')})
const buySell=side=>side==='buy'?t('買入','Buy'):t('賣出','Sell')
const time=ms=>new Date(ms).toLocaleString()
const utc=ms=>new Date(ms).toISOString().slice(0,16).replace('T',' ')+' UTC'
const custody=()=>t('每筆須在錢包另行簽署，預存全額至 Privy 託管金庫。Jupiter 在關閉 Luma 後仍可執行，觸發價不保證成交。','Sign each deposit separately in your wallet. Privy holds the full deposit. Jupiter may execute with Luma closed. Fill price is not guaranteed.')
const pauseNote=()=>t('暫停只阻止後續送單。已送出的委託仍有效，請至「委託」撤單並確認退款。','Pause blocks new submissions. Existing orders may still fill. Cancel and verify refunds in Orders.')
const titleOf=s=>templates()[s.conditions.reference?.basis||s.conditions.kind]
const status=state=>({
  submitting:t('送出待核對','Check submission'),unverified:t('結果未明','Unverified'),pending:t('待查單','Check order'),
  open:t('掛單中','Open'),active:t('執行中','Active'),partial:t('部分成交','Partial'),filled:t('已成交','Filled'),
  cancelled:t('已取消，請核對退款','Cancelled, verify refund'),expired:t('已到期','Expired'),
  pending_withdraw:t('待退款','Refund pending'),withdrawing:t('提款中','Withdrawing'),failed:t('失敗','Failed'),
  executing:t('執行處理中','Processing'),mismatch:t('與核准條件不符，已停止','Terms changed, stopped'),
  unknown:t('狀態不明','Unknown')
})[state]
const auditText=event=>({
  saved:t('儲存草稿','Draft saved'),paused:t('暫停','Paused'),resumed:t('繼續','Resumed'),checked:t('核對委託','Orders checked'),
  archived:t('已歸檔','Archived'),changed:t('查單與原核准內容不符','Order differs from approval'),recovered:t('已核對鏈上預存與訂單','Deposit reconciled'),
  chain_failed:t('鏈上預存失敗，可重新預覽','Deposit failed on-chain, review again'),
  fee_changed:t('簽署前網路費有變，未送單','Network fee changed before signing'),
  preflight_failed:t('簽署前檢查失敗，未送單','Pre-sign checks failed, not submitted'),
  approved:t('確認本筆預存','Deposit approved'),rejected:t('拒絕簽署','Signature rejected'),
  unverified:t('結果未明','Outcome unknown'),submitted:t('已送出，待核對','Submitted, verify status'),failed:t('失敗','Failed')
})[event]

function referenceHint(f){
  const r=f.reference
  const text=f.pending?t('正在查詢美元價格…','Looking up the USD price…'):
    r?(r.closed?t('最近收盤價','Last close'):t('現價','Current price'))+' · '+r.source+' · '+time(r.asOf):
    f.usd?t('手動輸入','Manual entry'):
    f.canQuote?t('查無可用報價，請重試或手動輸入。','Price unavailable. Retry or enter it manually.'):
      t('開啟公開行情可自動帶入價格，也可手動輸入。','Enable public quotes to fill the price or enter it manually.')
  return '<div class="deskInline"><div class="stretch">'+note(text)+'</div>'+
    (f.canQuote&&!f.pending?button('strategyRefresh',t('重新查價','Refresh price'),'textbtn'):'')+'</div>'+
    (f.refreshFailed?note(t('更新失敗，已保留原值。','Refresh failed. Kept the existing value.')):'')
}

function stockTarget(f){
  if(!f.usd||!f.pct)return '—'
  const invalid=t('請核對價格與幅度','Check price and magnitude')
  if(f.pct.startsWith('-'))return invalid
  try{
    return targetPrice(f.usd,(f.direction==='below'?'-':'')+f.pct)+' USD'
  }catch{return invalid}
}

// Update only the derived fields so an arriving price never interrupts typing.
export function updateReference(f,fill=false){
  const hint=document.querySelector('.desk #strategyReference')
  if(!hint)return
  if(fill)document.querySelector('.desk [data-field="strategy.usd"]').value=f.usd
  hint.innerHTML=referenceHint(f)
  const target=document.querySelector('.desk #stockTarget')
  if(target)target.textContent=stockTarget(f)
}

function editor(f){
  const kind=f.template,stock=kind==='spot'&&f.stocks.includes(f.assetId)
  const base=strategyAssets.find(a=>a.id===f.assetId),input=f.side==='buy'?'USDC':base?.symbol
  const assets=strategyAssets.map(a=>[a.id,a.symbol+' / USDC'])
  if(kind==='spot')for(const id of f.stocks)assets.push([id,id.slice(6)+t(' · 美股試算',' · US stock preview')])
  const fixed=['spot','week','month','cost'].includes(kind),ladder=kind==='ladder',dca=kind==='dca'||kind==='dcaBand'
  const entry=(label,key,unit,ph)=>field(label,'strategy.'+key,f[key],unit,ph)
  const choice=(label,key,items)=>select('strategy.'+key,f[key],items,label)
  const grid=html=>'<div class="deskGrid">'+html+'</div>'
  const dir=choice(t('條件','Direction'),'direction',[['below',t('跌至','Below')],['above',t('升至','Above')]])
  const amount=entry(ladder?t('總支付上限','Total cap'):dca?t('全期預存','Total deposit'):t('支付數量','You pay'),'amount',input)
  const pair=choice(kind==='spot'&&f.stocks.length?t('標的','Asset'):t('交易對','Pair'),'assetId',assets)
  let form=choice(t('策略類型','Template'),'template',Object.entries(templates()))
  if(monitorKind(kind))return form+monitorEditor(f)
  form+=(stock?pair:grid(pair+(['cost','oco','otoco'].includes(kind)?facts([[t('方向','Side'),buySell(f.side)]]):
        choice(t('方向','Side'),'side',['buy','sell'].map(key=>[key,buySell(key)])))))
  if(fixed){
    const label=kind==='cost'?t('每枚平均成本（自行含入費用）','Average unit cost including fees'):
      f.periodStart?t('本期開盤價','Opening price'):t('設定當下的參考價','Reference price now')
    form+=entry(label,'usd','USD')+
      (kind==='spot'?'<div id="strategyReference" role="status">'+referenceHint(f)+'</div>'+
        note(t('可修改參考價。設定後價格固定，不隨行情變動。','You can edit this price. It stays fixed as the market moves.')):
        note((f.periodStart?utc(f.periodStart)+' · ':'')+
          t('手動輸入並核對資料。價格固定，不隨市場滾動。','Verify your manual input. This snapshot does not roll.')))+
      grid(dir+entry(t('幅度（正數）','Magnitude'),'pct','%'))
    if(stock)return form+section(t('每股試算價','Price per share'),'<output id="stockTarget">'+e(stockTarget(f))+'</output>')+
      note(t('美股僅供試算，無法建立委託。','US stocks are for calculation only. Orders are unavailable.'))
  }else if(kind==='trail'){
    form+=entry(t('追蹤距離（50–9000）','Trail (50–9000)'),'trail','bps')+
      note(f.side==='buy'?t('從建單後的最低價反彈時買入。','Buy a rebound from the low since creation.'):
        t('從建單後的最高價回落時賣出。','Sell a pullback from the high since creation.'))
  }else if(dca){
    const band=kind==='dcaBand'
    const limit=(label,key)=>field(label,'strategy.'+key,f[key],band?'%':'USD',t('選填','Optional'),'text',band?'text':'decimal')
    form+=grid(entry(t('期數','Rounds'),'count','')+entry(t('間隔','Interval'),'interval',t('分鐘','min')))+
      (band?entry(t('固定參考價','Fixed reference'),'usd','USD')+
        note(t('輸入相對基準的百分比，例如下限 -5、上限 10。至少填一側，之後不會滾動。','Use signed percentages such as -5 and 10. Set one or both bounds. The reference stays fixed.')):'')+
      grid(limit(t('價格下限','Minimum'),'min')+limit(t('價格上限','Maximum'),'max'))+
      field(t('首次執行（留空立即開始）','First round (blank for now)'),'strategy.start',f.start,'','','datetime-local','text')+
      note(t('價格區間外可能跳期。每期滑價由 Jupiter 決定。','Rounds may be skipped outside the band. Jupiter sets slippage each round.'))
  }else if(ladder){
    form+=dir+f.steps.map((step,i)=>grid(
      field('#'+(i+1)+' '+t('觸發價','Trigger'),'strategy.price.'+i,step.price,'USD')+
      field(t('支付','Pay'),'strategy.amount.'+i,step.amount,input))+
      (f.steps.length>2?button('strategyDrop:'+i,t('移除第 ','Remove #')+(i+1)+t(' 階',''),'textbtn neg'):'')).join('')+
      (f.steps.length<8?button('strategyAdd',t('新增一階','Add step'),'soft'):'')+
      note(t('每階獨立簽署與成交，無法保證全部成交或互相取消。','Each step is separate. Fills are independent and do not cancel other steps.'))
  }else{
    if(kind!=='oco')form+=grid(dir+entry(t('觸發價','Trigger'),'price','USD'))
    if(kind!=='price')form+=grid(entry(t('停利','Take profit'),'tp','USD')+entry(t('停損','Stop loss'),'sl','USD'))
  }
  form+=amount
  if(!dca){
    if(!f.periodStart)form+=choice(t('有效期限','Good for'),'days',['1','7','30','90','365'].map(d=>[d,d+t(' 天',' days')]))
    else form+=note(t('本期結束到期，不會自動重建。','Expires at period end without renewal.'))
    form+=choice(t('滑價上限','Max slippage'),'bps',['10','30','50','100','200','300','500'].map(n=>[n,+n/100+'%']))
  }
  return form+note(t('每單或每期至少約 10 美元，實際依 Jupiter 審核。','About $10 minimum per order or round, subject to Jupiter checks.'))+
    main('strategyPreview',t('試算並預覽','Calculate and preview'))
}

export function strategySummary(s){
  const plan=compile(s),{form}=plan.orders[0],asset=s.action.type==='buy'?form.quote:form.base
  const r=s.conditions.reference,amount=n=>units(n,asset.d)+' '+asset.symbol
  return [[titleOf(s),buySell(form.side)+' '+form.base.symbol+' / USDC'],
    ...(s.capture?[[t('已固定基準','Captured basis'),s.capture.snapshot.source+' · '+s.capture.snapshot.values.price+' USD · '+time(s.capture.snapshot.asOf)],
      [t('獨立固定單','Independent fixed order'),form.price+' USD · '+t('每週最多一次，不續期','Once per week, no renewal')],
      [t('本期識別碼','Period ID'),s.capture.runId]]:[]),
    [t('執行方式','Execution'),plan.mode===modes.C?t('固定換算 → Jupiter','Fixed → Jupiter'):t('Jupiter 原生','Jupiter native')],
    ...(r?[[r.source==='manual'?t('手動基準','Manual reference'):r.source+' · '+t('固定基準','Fixed reference'),r.usd+' USD · '+(s.conditions.kind==='dcaBand'?
      [s.conditions.min,s.conditions.max].map(v=>v?v+'%':'—').join(' / '):s.conditions.pct+'%')],
      [t('基準時間','As of'),r.source==='manual'?utc(r.asOf):time(r.asOf)]]:[]),
    [t('合計預存 / 上限','Deposit / cap'),amount(plan.total)+' / '+amount(s.budget.total)],
    [form.mode==='dca'?t('最晚建單時間','Submit by'):t('到期時間','Expires'),time(s.expiresAt)]]
}
function describe(s){
  return facts(strategySummary(s))+compile(s).orders.map(({form,lines},i)=>
    facts([['#'+(i+1)+' · '+t('預存','Deposit'),form.amount+' '+(form.side==='buy'?form.quote:form.base).symbol],
      ...lines.filter(([label])=>label!==t('到期','Expires'))])).join('')+
    (s.walletId?idCard(t('綁定帳戶','Bound account'),s.walletId):note(t('首次核對時綁定簽署帳戶。','The first review binds the account.')))
}

function legDetails(leg,form){
  const d=leg.detail
  if(!d)return ''
  const asset=form.side==='buy'?form.quote:form.base
  const lines=[]
  if(d.initial!==null)lines.push([t('查單投入','Reported input'),units(d.initial,asset.d)+' '+asset.symbol])
  if(d.remaining!==null)lines.push([t('查單剩餘','Reported remainder'),units(d.remaining,asset.d)+' '+asset.symbol])
  if(d.price!==null)lines.push([t('目前觸發價','Current trigger'),d.price+' USD'])
  if(d.rounds!==null)lines.push([t('已完成期數','Rounds filled'),d.rounds+' / '+form.count])
  if(d.next!==null)lines.push([t('下次執行','Next round'),time(d.next)])
  if(d.expiring)lines.push([t('到期處理中','Expiry in progress'),t('請核對退款','Check refund')])
  lines.push(...eventLines(d.events))
  return lines.length?facts(lines):''
}

function permissionView(desk){
  const {permission:p,bounds,data}=desk.strategies
  const entry=data.entries.find(e=>e.strategy.id===p.id),s=entry.strategy,leg=entry.legs[0]
  const signal=data.entries.find(e=>e.strategy.id===p.signalId),m=signal.monitor,cur=m.current
  const from=String(leg.detail?.price??s.conditions.price),to=cur?.target
  const now=Date.now(),c=signal.strategy.conditions
  const result=evaluate(c,{now,assetId:s.assetId,price:m.price,basis:cur?.snapshot,invalidated:m.invalidated})
  const reason=m.reason||m.invalidated||(result.result==='unknown'?result.reason:null)
  const crossed=result.result==='matched'
  const canEdit=desk.wallet?.account===s.walletId&&desk.jup?.auth&&desk.jup.pricePermission&&
    leg.state==='open'&&!reason&&!crossed&&cur?.snapshot.quality==='verified'&&!signal.paused&&!entry.paused&&
    s.expiresAt>now+60000&&s.expiresAt<=Math.min(cur.snapshot.expiresAt,now+3600000,signal.strategy.expiresAt)
  const input=(label,key,unit)=>field(label,'strategy.'+key,bounds[key],unit)
  return facts(strategySummary(s))+idCard(t('訂單','Order'),leg.orderId)+idCard(t('錢包','Wallet'),s.walletId)+
    facts([[t('原授權基準','Original trigger'),s.conditions.price+' USD'],
      [t('舊價 → 新價','Old → new'),from+' → '+(to||'—')+' USD'],
      [t('價差','Change'),to?percent(dec(to).minus(dec(from)),dec(from)).format(4)+'%':'—'],
      [t('移動基準','Rolling source'),cur?bases()[c.metric]+' · '+cur.snapshot.source+' · '+time(cur.snapshot.asOf):'—'],
      [t('滑價上限','Slippage cap'),s.action.bps+' bps']])+
    (reason?note(explain(reason)):crossed?note(t('新價可能立即觸發，已停止改價。請到委託頁刷新後重新核對。','The new price may trigger immediately. Edits blocked. Refresh and review in Orders.')):'')+
    note(t('只改此單的固定價格，不改投入、方向、mint、滑價或期限。每期一筆。關閉 App 或資料過時仍可能成交，費用、路由與成交價可能改變。','One funded fill. Only the fixed price can change. Amount, side, mints, slippage and expiry stay unchanged. Orders may fill after exit or stale data. Fees, routes and prices may vary.'))+
    (canEdit?input(t('最低觸發價','Minimum trigger'),'min','USD')+input(t('最高觸發價','Maximum trigger'),'max','USD')+
      input(t('單次偏移上限','Change per edit'),'stepPct','%')+input(t('相對原價累計上限','Change from original'),'totalPct','%')+
      input(t('改價冷卻','Cooldown'),'cooldown','min')+
      main('strategyPermit:'+s.id,t('允許前景有限更新此單','Allow bounded foreground edits')):
      note(t('僅供預覽。需有明確的資料與帳戶更新資格、未成交普通單和一小時內有效期。請核對委託，或保留提醒。','Preview only. Requires verified data and account permissions, an unfilled single order and expiry within one hour. Review Orders or keep the alert.')))
}
function updateControls(desk,entry){
  const {strategy:s,update:u,legs}=entry
  if(s.conditions.kind!=='price'||!legs[0]?.orderId)return ''
  const a=u?.grant
  const choices=desk.strategies.data.entries.filter(signal=>updateCandidate(entry,signal))
  return (pendingEdit(entry)?note(t('改價結果待核對，已鎖定。請核對狀態，勿重送。','Price edit locked. Check status. Do not resubmit.')):'')+
    (a?facts([[t('授權區間','Trigger range'),a.min+' – '+a.max+' USD'],
      [t('單次／累計上限','Per edit / total'),a.stepPct+'% / '+a.totalPct+'%']])+
      button('strategyRevoke:'+s.id,t('撤銷更新授權','Revoke edits'),'textbtn neg'):
      !pendingEdit(entry)&&legs[0].state==='open'?choices.map(w=>button('strategyBounds:'+s.id+':'+w.strategy.id,
        t('核對改價範圍','Review edit limits')+' · '+e(bases()[w.strategy.conditions.metric])+' · '+e(w.monitor.current?.target||'—'),'textbtn')).join(''):'')+
    (u?.history.length?facts(u.history.slice(-3).map(r=>[time(r.at)+' · '+r.status,r.from+' → '+r.target+' USD'])):'')
}

function card(desk,entry,archived=false){
  if(entry.monitor)return monitorView(entry)
  const {strategy:s,paused,legs,syncedAt,audit}=entry
  const {orders}=compile(s),{form}=orders[0]
  const pending=legs.some(l=>!l.orderId)
  const expired=Date.now()>=Math.min(s.expiresAt,s.conditions.start??Infinity)
  const mismatch=legs.some(l=>l.state==='mismatch')
  const next=legs.length<orders.length&&!pending&&!expired&&!mismatch
  const label=archived?t('已歸檔','Archived'):mismatch?status('mismatch'):paused?t('本機暫停','Locally paused'):pending?t('請先核對','Verify outcome'):
    expired&&legs.length<orders.length?t('建單已過期','Submission expired'):
    legs.length?t('已確認送單','Approved')+' '+legs.length+'/'+orders.length:t('草稿','Draft')
  const same=!s.walletId||desk.wallet?.account===s.walletId
  const action=(key,title,cls='soft')=>button('strategy'+key+':'+s.id,title,cls)
  const sign=desk.wallet?same?action('Review',t('核對第 ','Review #')+(legs.length+1)+t(' 筆預存',' deposit'),'primary'):
    note(t('請切換至原帳戶。','Switch to the original account.')):main('connect',t('連結錢包','Connect wallet'))
  return `<article class="deskCard strategyCard"><div class="deskInline">${tokenMark(form.base)}
    <b class="stretch">${e(form.base.symbol+' · '+titleOf(s))}</b><small>${e(label)}</small></div>
    ${facts(strategySummary(s).slice(-2))}
    <details><summary>${t('條件與紀錄','Terms and activity')}</summary>${describe(s)}
    ${facts(audit.slice().reverse().flatMap(r=>{
      const lines=[[(r.index<orders.length&&r.event!=='saved'?'#'+(r.index+1)+' · ':'')+auditText(r.event),time(r.at)]]
      if(r.quote){
        const output=form.side==='buy'?form.base:form.quote
        lines.push([t('Jupiter 試算最低收取','Jupiter quoted minimum'),units(r.quote.minimum,output.d)+' '+output.symbol],
          [t('報價時段及滑價','Quote window and slippage'),time(r.quote.at)+' – '+time(r.quote.expires)+' · '+r.quote.bps/100+'%'])
      }
      return lines
    }))}</details>
    ${legs.map((l,i)=>idCard('#'+(i+1)+' · '+status(l.state),l.orderId||l.tx||'—')+
      (l.tx&&l.orderId?idCard(t('交易識別碼','Transaction ID'),l.tx):'')+legDetails(l,orders[i].form)).join('')}
    ${pending?note(t('請用原帳戶核對狀態。須等鏈上最終結果與預存紀錄相符，勿重送。','Refresh with the original account. Wait for final chain and deposit records. Do not resubmit.')):''}
    ${syncedAt?note(t('上次查單 ','Last checked ')+time(syncedAt)):''}
    ${legs.length&&!archived?'<div class="deskInline">'+action('Orders',t('查看委託','Orders'),'textbtn')+
      (desk.wallet&&same?action('Sync',t('核對狀態','Refresh status'),'textbtn'):'')+'</div>':''}
    ${!archived?updateControls(desk,entry):''}
    ${!archived&&canArchive(entry)?action('Archive',t('歸檔已結案紀錄','Archive closed record'),'textbtn'):''}
    ${next&&!paused?sign:''}
    <div class="deskInline">${next||!archived&&entry.update?.grant?action('Pause',paused?t('恢復','Resume'):t('暫停','Pause'),'textbtn'):''}
    ${!legs.length?action('Remove',t('刪除草稿','Delete draft'),'textbtn neg'):''}</div></article>`
}

function analysisStatus(){
  return `<details class="deskCard strategySignals"><summary class="deskInline">
    <b>${t('情緒提醒','Sentiment alerts')}</b><span>${t('資料不足','No verified data')}</span></summary>
    ${note(t('只在前景提醒。現有新聞沒有已核驗的事件及完整時間窗口，無法計分或判斷估值。','Foreground alerts only. The current news feed lacks verified events and complete windows for scoring or valuation.'))}
    ${facts([[t('新聞 · 7 / 30 日','News · 7 / 30 days'),t('未知','Unknown')],
      [t('社群 · 7 / 30 日','Social · 7 / 30 days'),t('未知','Unknown')],
      [t('投資論點','Thesis'),t('尚未建立','Not set')]])}
    ${note(t('不會建立、修改或取消委託，也不會要求簽署。此版本未載入 AI 模型。','No orders, edits, cancellations or wallet requests. No AI model is loaded.'))}
  </details>`
}
export function strategyView(desk){
  const {draft,preview,data}=desk.strategies
  if(desk.screen==='strategyCapture'){
    const f=desk.strategies.fixed,entry=data.entries.find(e=>e.strategy.id===f.id)
    const base=strategyAssets.find(a=>a.id===entry.strategy.assetId)
    return section(base.symbol+' / USDC · '+entry.monitor.current.target+' USD')+
      note(t('此單只看每枚固定美元價格。後續重算、暫停提醒或關閉 Luma 都不會改價或撤單。每項提醒每個 UTC 週最多一單，最長一小時，並受資料與策略期限限制。','This order uses a fixed USD price per token. Recalculating, pausing or leaving Luma cannot edit or cancel it. One per alert per UTC week. Expires within one hour or earlier with the data or strategy.'))+
      select('strategy.side',f.side,['buy','sell'].map(v=>[v,buySell(v)]),t('方向','Side'))+
      field(t('單次及本期預算','Order and period budget'),'strategy.amount',f.amount,f.side==='buy'?'USDC':base.symbol)+
      select('strategy.bps',f.bps,['10','30','50','100','200','300','500'].map(n=>[n,+n/100+'%']),t('滑價上限','Max slippage'))+
      note(custody())+main('strategyAcceptFixed:'+f.id,t('接受固定價格並預覽','Accept fixed price and preview'))
  }
  if(desk.screen==='strategyPermission')return permissionView(desk)
  if(desk.screen==='strategyEdit')return editor(draft)
  if(desk.screen==='strategyPreview'){
    if(monitorKind(preview.conditions.kind))return monitorView({strategy:preview,monitor:desk.strategies.calculation},true)
    const {form}=compile(preview).orders[0]
    const heading=form.price?buySell(form.side)+' '+form.base.symbol+' · '+
      (form.condition==='below'?t('跌至 ','Below '):t('升至 ','Above '))+form.price+' USD':titleOf(preview)
    return section(heading)+describe(preview)+idCard(form.base.symbol,form.base.id)+idCard('USDC',form.quote.id)+
      note(custody())+note(t('尚未查詢路由或費用。儲存後逐筆核對，簽署前另計網路費與租金。','Routes and fees unchecked. Review each deposit, network fees and rent separately after saving.'))+
      main('strategySave',t('儲存草稿','Save draft'))
  }
  const entries=data?.entries||[]
  return section(t('我的策略','My strategies'),button('strategyLoad',icon('refresh',16)+t('重新讀取','Reload'),'pill'))+
    (data?main('strategyNew',t('建立策略','New strategy')):'')+
    note(custody())+
    note(t('查單、建單及退款需要 Jupiter API key，可在進階設定加入。每個錢包最多 10 張進行中的 DCA。','Add a Jupiter API key in Advanced settings to view, create or withdraw orders. Up to 10 active DCA orders per wallet.'))+
    (entries.length?note(pauseNote())+entries.map(entry=>card(desk,entry)).join(''):
      note(t('可先試算固定漲跌幅、停利停損、階梯與定期定額。儲存草稿不會送單。','Preview fixed returns, exits, ladders and DCA. Saving a draft submits nothing.')))+
    (data?.archived?.length?'<details class="deskCard strategyArchive"><summary>'+t('已歸檔','Archived')+' ('+data.archived.length+')</summary>'+
      data.archived.map(entry=>card(desk,entry,true)).join('')+'</details>':'')+
    analysisStatus()+
    '<details class="deskCard"><summary>'+t('可用範圍及限制','Availability and limits')+'</summary>'+
      note(t('此處限 Solana 的 SOL、JUP、WBTC 對 USDC。其他代幣及鏈尚未核實策略交易資格。','Only SOL, JUP and WBTC against USDC on Solana. Other assets and networks are unverified for strategies.'))+
      note(t('估值與滾動漲跌幅可在前景試算。資料失效或關閉 App 不會停止 Jupiter 既有單。無自動補款或循環網格。','Valuation and rolling returns run in the foreground. Stale data and closing Luma do not stop Jupiter orders. No auto-funding or repeating grid.'))+
      note(t('尚無可核對的共識修訂、營收年增、利潤率變化、FCF 轉正、EPS 上修或財報驚喜事件。','Verified consensus revisions, revenue growth, margin changes, FCF turnarounds, EPS upgrades and earnings surprises are unavailable.'))+
      note(t('尚未支援美元損益、含費保本賣出、代幣目標市值與完全稀釋估值（FDV）。股票股權市值僅按公司股數試算。','USD profit and loss, break-even sales after fees, token market cap and FDV are unavailable. Equity cap calculations use company shares.'))+
      note(t('共識變化、營收年增、利潤率、FCF 轉正、EPS 上修及財報驚喜缺少已核實的事件來源，暫停提醒。','Consensus changes, revenue growth, margins, FCF turns, EPS revisions and surprises lack a verified event feed. Alerts unavailable.'))+
      note(t('今日開盤、昨日收盤與歷史高低點需完整行情。指定時刻交易及一次性網格尚未支援。','Today’s open, previous close and historical extremes require complete data. Scheduled trades and one-time grids are unavailable.'))+
      note(t('請自行核對所在地及資產資格。授權金庫前可改用單筆市價交易。','Check regional and asset eligibility. Market swaps are available without a vault.'))+'</details>'
}
