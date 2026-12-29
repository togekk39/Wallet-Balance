import {positionAssets,positionKey,tickerOf,tokenCount,tracked} from './basket-assets.js'
import {stockByMint} from './stock-identity.js'
import {esc as e,icon,colors,ring,mark} from './icons.js'
import {t,units,short} from './trade-core.js'
import {weights} from './basket.js'
import {splitBudget,strategies,nextLeg,reviewGroups} from './basket-orders.js'
import {button,bar,field,section,select,note,facts,idCard,main,tokenMark} from './trade-controls.js'

export const basketTitles=retrying=>({
  basketLibrary:t('選擇組合','Choose portfolio'),basketSave:t('儲存配置','Save allocation'),
  basketDelete:t('刪除配置','Delete allocation'),basketReplace:t('更新配置','Replace allocation'),
  basketPaste:t('貼上配置','Paste allocation'),basketImport:t('核對配置','Check allocation'),
  basketShare:t('複製配置','Copy allocation'),batch:t('批次交易','Batch review'),
  basketSkipped:t('待重試','Skipped orders'),basketDeleteSaved:t('移除待重試項目','Remove skipped order'),
  basketSkipReview:t('選擇要略過的項目','Choose orders to skip'),
  basketRoutes:retrying?t('重新查價中','Retrying quotes'):t('暫無交易路徑','No route available')
})
const periods=()=>[['1440',t('每天','Daily')],['10080',t('每週','Weekly')],['20160',t('每兩週','Biweekly')],['43200',t('每 30 天','30 days')]]
const usdc=n=>units(n,6)+' USDC'
const direction=side=>side==='sell'?t('賣出','Sell'):t('買入','Buy')
const target=()=>t('目標比重','Target weights')
function allocation(f){
  let plan,error=''
  try{
    weights(f.rows)
    if(f.mode!=='rebalance'&&f.amount)plan=splitBudget(f)
  }catch(err){error=err.message}
  const assets=f.rows.map(r=>({value:/^\d{1,3}(\.\d{1,2})?$/.test(r.weight)?Number(r.weight):0}))
  const total=Number(assets.reduce((sum,a)=>sum+a.value,0).toFixed(2))
  const summary=plan&&f.mode==='dca'?t('全期預算 ','Total budget ')+usdc(plan.total):''
  return {plan,chart:ring({assets},76)+`<b class="${total!==100?'neg':''}">${total}%</b>`,
    message:error?`<span class="neg">${e(error)}</span>`:e(summary)}
}

// Update dependent values without replacing the focused number field.
export function refreshBasket(f){
  const {plan,chart,message}=allocation(f)
  document.querySelector('#basketRing').innerHTML=chart
  document.querySelector('#basketHint').innerHTML=message
  document.querySelectorAll('.basketShareValue').forEach((el,i)=>{
    el.textContent=plan?usdc(plan.legs[i].perRound):'—'
  })
}
const positionMark=row=>row.others?
  mark({symbol:tickerOf(row.asset),equity:true,instrument:{ticker:tickerOf(row.asset)}}):tokenMark(row.asset)
const issuer=a=>stockByMint(a.id)?.issuer||t('自訂對應','Custom mapping')
const positionLabel=row=>row.others?tickerOf(row.asset):row.asset.symbol
function issuers(row,i){
  if(!row.others)return ''
  const choices=positionAssets(row).sort((a,b)=>a.symbol.localeCompare(b.symbol)).map(a=>{
    const active=a===row.asset
    return '<div>'+button('basketBuy:'+i+':'+a.id,
      '<span class="issuerRadio"></span><span class="stretch"><b>'+e(a.symbol)+' · '+e(issuer(a))+'</b><small>'+e(short(a.id))+'</small></span>',
      'issuerPick','',`aria-pressed="${active}"`)+
      button('basketExclude:'+i+':'+a.id,icon('close',15),'issuerRemove',t('移除 ','Remove ')+a.symbol)+'</div>'
  }).join('')
  return '<div class="basketIssuers"><b>'+t('買入發行商','Buy issuer')+'</b>'+choices+'</div>'
}
function editor(f,plan){
  const equal=button('basketEqual',t('平均分配','Equal split'),'textbtn')
  const add=button('pick:basket',icon('plus',16)+t('新增資產','Add asset'),'textbtn')
  const header=`<div class="deskInline basketTools"><b>${target()}</b><div>${f.rows.length>1?equal:''}${tokenCount(f.rows)<12?add:''}</div></div>`
  const rows=f.rows.map((row,i)=>{
    const {asset,weight,others,conflict}=row
    const symbol=e(positionLabel(row))
    const sub=others?positionAssets(row).length+t(' 家發行商',' issuers'):short(asset.id)
    const warning=conflict?`<p class="neg basketConflict" id="conflict${i}">${t('發行商原有的目標不同，請重新設定共用比重。','Issuer targets differ. Enter a shared weight.')}</p>`:''
    const value=f.mode==='rebalance'?'':`<span class="basketShareValue">${plan?usdc(plan.legs[i].perRound):'—'}</span>`
    return `<div class="basketPosition"><div class="basketRow">
      <i style="background:${colors[i%colors.length]}"></i>${positionMark(row)}
      <div class="stretch"><b>${symbol}</b><small>${e(sub)}</small></div>${value}
      <label class="basketWeight"><input data-field="weight:${i}" aria-label="${symbol} ${target()}" value="${e(weight)}" inputmode="decimal" autocomplete="off" maxlength="6" placeholder="—">%</label>
      ${button('basketRemove:'+i,icon('close',16),'quiet',t('移除 ','Remove ')+positionLabel(row))}</div>${warning}${issuers(row,i)}</div>`
  }).join('')
  return header+rows
}
const custody=()=>t('每項資產每期至少 10 USDC。每筆排程需將全期預算存入 Privy 託管金庫，Jupiter 決定每期滑價。',
  'At least 10 USDC per asset per round. Each schedule deposits its entire budget in a Privy custodial vault. Jupiter sets slippage per round.')
const rebalanceNotice=()=>t('僅計入已連結帳戶中這些資產的全部可用餘額，含其他組合共用的持倉。先賣出超配部分，再用所得 USDC 買入低配資產。',
  'Uses all available holdings of these assets in the connected account, including positions shared with other portfolios. Sell overweight assets first, then buy underweight assets with the USDC proceeds.')
export function basketForm(s){
  const f=s.baskets.draft,dca=f.mode==='dca',rebalance=f.mode==='rebalance'
  const {chart,plan,message}=allocation(f)
  const title=button('basketLibrary',`<b>${e(f.name)}</b>`+icon('down',16),'basketTitle')
  const tools=button('basketSave',icon('folder',15)+t('儲存','Save'),'textbtn')+button('basketShare',icon('export',15)+t('複製配置','Copy allocation'),'textbtn')
  const amount=field(dca?t('每期投入','Per round'):t('投入金額','Investment amount'),'basketAmount',f.amount,'USDC')
  const timing=dca?bar('basketPeriod',periods(),f.interval,'deskFractions')+
    `<div class="deskGrid basketTiming">${field(t('期數','Rounds'),'basketCount',f.count,'','4','text','numeric')}
    ${field(t('首次執行（留空立即）','Start (blank for now)'),'basketStart',f.start,'','','datetime-local','text')}</div>`:''
  const omitted=f.omitted.length?note(t('已略過 USDC、排除或不支援的項目，請核對目標比重。','Skipped USDC, excluded or unsupported holdings. Check the weights. ')+f.omitted.join(' / ')):''
  return `<div class="basketHead"><div id="basketRing">${chart}</div>
    <div class="stretch">${title}<div class="basketActions">${tools}</div></div></div>`+
    (s.wallet?button('basketSkipped',t('待重試 · 已略過的交易','Skipped orders'),'soft'):'')+
    bar('basketMode',Object.entries(strategies()),f.mode,'basketModes')+
    (rebalance?note(rebalanceNotice()):amount+timing)+omitted+
    editor(f,plan)+`<div id="basketHint" aria-live="polite">${message}</div>`+
    (f.rows.some(r=>r.others)?note(t('同一股票共用比重。買入只用所選發行商，再平衡時合併估值，超配才按各代幣持倉等比例賣出。','One target per stock. Buys go to the selected issuer. Rebalancing combines their values and sells proportionally only when overweight.')):'')+
    (f.rows.some(r=>r.asset.stock)?note(t('股票代幣按鏈上原始單位下單。請核對發行商、換股倍率與交易資格。','Stock tokens trade in unscaled units. Check the issuer, conversion ratio and eligibility.')):'')+
    (dca?note(custody()):select('basketBps',f.bps,['10','30','50','100','200','300','500'].map(n=>[n,+n/100+'%']),t('滑價上限','Max slippage')))+
    (s.wallet?main('basketPreview',rebalance?t('計算再平衡','Calculate rebalance'):t('預覽整批交易','Review batch')):
      main('connect',icon('wallet',18)+t('連結錢包','Connect wallet')))+
    (s.wallet&&!dca?
      button('basketFast',t('略過試算與逐筆核對','Skip estimates and individual reviews'),'soft')+
      button('basketPickRoutes',t('查價前選擇要略過的項目','Skip items before quoting'),'soft'):'')+
    `<div class="deskFoot">${icon('shield',15)}${t('Solana 主網 · 每筆交易分別確認','Solana mainnet · Approve each transaction')}</div>`
}

function library(s){
  const row=(id,name,count,remove='')=>`<div class="basketList">`+
    button(id,icon('pie',20)+`<span class="stretch">${e(name)}<small>${count+t(' 項資產',' assets')}</small></span>`+icon('right',16),'deskOption')+remove+'</div>'
  const portfolios=s.getPortfolios(),saved=s.baskets.saved
  return button('basketNew',icon('plus',18)+t('建立新組合','New portfolio'),'soft')+
    button('basketPaste',icon('import',18)+t('貼上 Luma 配置','Paste Luma allocation'),'soft')+
    (portfolios.length?section(t('追蹤中的組合','Tracked portfolios'))+portfolios.map((g,i)=>row('basketTracked:'+i,g.name,tracked(g).rows.length)).join(''):'')+
    section(t('本機已儲存','Saved on this device'))+
    (saved.length?saved.map((g,i)=>row('basketLoad:'+i,g.name,g.rows.length,
      button('basketDelete:'+i,icon('delete',18),'iconbtn neg',t('刪除 ','Delete ')+g.name))).join(''):
      note(t('編輯資產與比重後，點「儲存」即可重複使用。','Edit assets and weights, then tap Save to use them again.')))
}

function skippedLabel(item){
  if(item.mode==='invest')return item.amount+' USDC → '+item.rows[0].asset.symbol
  return item.rows.filter(r=>item.targets.includes(positionKey(r.asset))).map(positionLabel).join(' / ')
}
function skippedOrders(s){
  const items=s.baskets.skipped.filter(r=>r.account===s.wallet?.account)
  if(!items.length)return note(t('這個錢包沒有待重試的交易。','No skipped orders for this wallet.'))
  return note(t('只顯示目前錢包在此裝置略過的項目。重試會重新查價，請先確認尚未在別處成交。',
    'Skipped on this device for the connected wallet. Check for fills elsewhere before getting a new quote.'))+
    items.map(row=>'<section class="basketPosition">'+
      section(e(skippedLabel(row)),button('basketDeleteSaved:'+row.id,t('移除','Remove'),'textbtn'))+
      note(row.name+' · '+strategies()[row.mode]+' · '+new Date(row.created).toLocaleString())+
      (row.mode==='rebalance'?note(t('按目前持倉和原配置重算整組，交易方向與數量可能改變。',
        'Recalculate the whole allocation using current holdings. Sides and amounts can change.')):
        note(short(row.rows[0].asset.id)+' · '+t('滑價上限 ','Max slippage ')+(row.bps/100)+'%'))+
      (row.locked?note(t('送出狀態待核對。請先查錢包紀錄，切勿重複下單。','Submission unresolved. Check wallet history. Do not resubmit.')):
        button('basketRetrySaved:'+row.id,row.mode==='rebalance'?t('重新計算整組','Recalculate portfolio'):t('重新預覽這筆','Review this order'),'soft'))+
      '</section>').join('')
}
const pauseMessage=()=>t('Android 已暫停背景重試，回到前景後會繼續。','Android paused background checks. They resume on return.')
export function retryControls(s,simulation){
  const job=s.retry?.job
  if(!job)return note(simulation?
    t('約每 30 秒用目前錢包地址重新取價並模擬，直到通過或你取消。通過時通知你簽署。','Requote and simulate with this wallet about every 30 seconds until ready or cancelled. You’ll be notified when ready. Sign each swap yourself.'):
    t('約每 30 秒重查缺價項目，直到取得報價或你取消。每檔恢復時通知你，報價齊全後自動用目前錢包地址重新預覽並模擬。逐筆由你簽署。','Check missing quotes about every 30 seconds until available or cancelled. Get notified for each recovery. Once all are available, refresh and simulate with this wallet. You sign each swap.'))+
    button('basketRetryStart',t('在背景繼續重試','Keep retrying in background'),'soft')
  const missing=job.routes?job.routes.missing.length-job.quoted.size:0
  const rows=job.routes?.missing.map(({asset})=>{
    const ok=job.quoted.has(asset.id)
    return '<div class="basketRow">'+tokenMark(asset)+'<b class="stretch">'+e(asset.symbol)+'</b>'+
      (ok?'<b class="pos">'+t('已取得報價','Quote available')+'</b>':'<small>'+t('等待報價','Waiting for quote')+'</small>')+'</div>'
  }).join('')
  return '<div role="status">'+e(t('背景重試中 · 已檢查 ','Checking in background · Attempts ')+job.attempts)+
    (missing?e(t(' · 仍有 '+missing+' 檔缺價',' · Missing '+missing+' quotes')):'')+'</div>'+
    (rows||'')+
    note(s.retry.paused?pauseMessage():t('約每 30 秒檢查一次，直到成功或你取消。不會自動簽署或送單。',
      'Checks about every 30 seconds until ready or cancelled. No automatic signatures or submissions.'))+
    (job.detail?note(job.detail):'')+
    (job.single?'':button('basketRetrySkip',t('停止重試並選擇要略過的項目','Stop and choose items to skip'),'soft'))+
    button('basketRetryStop',t('停止背景重試','Stop background checks'),'soft')
}
function routeChoices(b){
  if(b.desk.retry?.job)return retryControls(b.desk,false)
  const {missing,selected,excluded}=b.routes
  const {rows,mode}=b.routes.draft
  const labels=new Map(rows.map(row=>[positionKey(row.asset),positionLabel(row)]))
  const budget=mode==='invest'?splitBudget(b.routes.draft):null
  const all=selected.size+excluded.size===rows.length
  const list=rows.filter(row=>!excluded.has(positionKey(row.asset))).map(row=>{
    const {asset}=row,key=positionKey(asset)
    const failed=missing.find(m=>m.key===key)
    const detail=failed?t('缺價 · ','No quote · ')+failed.stage+' · '+failed.pair:
      (budget?usdc(budget.legs[rows.indexOf(row)].amount)+' · ':'')+target()+' '+row.weight+'%'
    const checked=selected.has(key)
    return button('basketToggleSkip:'+asset.id,positionMark(row)+
      '<span class="stretch"><b>'+e(labels.get(key))+'</b><small>'+e(detail)+'</small></span>'+
      '<span class="skipMark" aria-hidden="true">'+(checked?'✓':'')+'</span>',
      'issuerPick routePick','','aria-pressed="'+checked+'"')
  }).join('')
  return note(t('略過的項目會存到「待重試」。其餘項目會重新查價，原組合不變。','Skipped items are saved for later. Unselected routes will be checked again. Your allocation stays unchanged.'))+
    (excluded.size?note(t('本次已略過 ','Already skipped ')+[...excluded].map(k=>labels.get(k)).join(' / ')):'')+
    '<div class="basketIssuers">'+list+'</div>'+
    note(mode==='rebalance'?t('略過的股票包含所有發行商，持倉不動。其餘項目按原比例重算，再核對新明細。','Skipped holdings stay untouched across all issuers. Review the remaining positions rebalanced in their original proportions.'):
      t('略過的預算保留為 USDC，其他買入金額不變。','Skipped funds remain in USDC. Other purchase amounts stay the same.'))+
    (selected.size?main('basketSkipRoutes',all?t('全部略過並返回','Skip all and return'):
      t('略過 '+selected.size+' 檔並繼續','Skip '+selected.size+' and continue')):'')+
    (missing.length?button('basketRetryRoutes',t('重新查價','Retry quotes'),selected.size?'soft':'primary')+
      retryControls(b.desk,false):'')+
    button('return',t('返回組合','Back to portfolio'),'soft')
}

function skipReview(batch){
  const {selection,mode}=batch
  const list=[...reviewGroups(batch)].map(([key,items])=>{
    const {asset}=items[0],checked=selection.has(key)
    const detail=items.map(l=>direction(l.side)+' '+l.asset.symbol+' · '+
      (l.side==='buy'?usdc(l.amount):units(l.amount,l.asset.d))).join(' / ')
    const status=items.some(l=>l.noQuote)?t('暫無報價','No quote'):
      items.some(l=>l.unavailable)?t('核對未通過','Review failed'):t('尚未送出','Not submitted')
    return button('basketSelectLeg:'+asset.id,tokenMark(asset)+
      '<span class="stretch"><b>'+e(detail)+'</b><small>'+e(status)+'</small></span>'+
      '<span class="skipMark" aria-hidden="true">'+(checked?'✓':'')+'</span>',
      'issuerPick routePick','','aria-pressed="'+checked+'"')
  }).join('')
  return note(t('勾選要存到「待重試」的項目。已送出的交易不受影響。','Choose orders to save for later. Submitted orders are unaffected.'))+
    '<div class="basketIssuers">'+list+'</div>'+
    note(mode==='rebalance'?t('同檔未送出的訂單會一併略過。只用已確認的賣款買入，下次重試會重新計算。','All unsubmitted issuers of the selected stocks are skipped. Only confirmed sales fund purchases. Retrying recalculates the rebalance.'):
      t('略過的預算保留為 USDC，其他買入金額不變。','Skipped funds remain in USDC. Other purchases keep their amounts.'))+
    (selection.size?main('basketSaveSelection',t('略過 '+selection.size+' 檔並繼續','Skip '+selection.size+' and continue')):'')+
    button('return',t('返回核對','Back to review'),'soft')
}

export function reviewSwitch(s){
  if(!s.canSkipReview)return ''
  const enabled=!!s.batch.skipReview
  const hint=t('僅略過本批明細頁。每筆成交後自動準備下一筆，仍須在錢包逐筆簽署。',
    'Skip detail screens for this batch. Each fill prepares the next swap. Sign each swap in your wallet.')
  return button('basketToggleReview','<span class="stretch">'+t('略過逐筆核對','Skip individual reviews')+
    '<small>'+hint+'</small></span><span class="track" aria-hidden="true"></span>',
    'actionrow launchSetting reviewSwitch','','role="switch" aria-checked="'+enabled+'"')
}

export function deferredPanel(s){
  const watch=s.retry?.watch
  if(!watch)return s.batch?.retryNote?note(s.batch.retryNote):''
  const {batch,items}=watch
  const open=s.screen==='batch'&&!nextLeg(batch)&&!s.retry.job&&!batch.stopped
  const ready=items.filter(item=>item.review)
  const waiting=items.filter(item=>!item.review)
  const names=group=>e(group.map(i=>i.leg.asset.symbol).join('、'))
  const heading=t('已自動略過 ','Auto-skipped ')+items.length+t(' 筆',' swaps')
  if(s.screen!=='batch')return '<p class="deferredSummary">'+heading+
    (waiting.length?t(' · 背景重試中 ',' · Retrying ')+names(waiting):'')+
    (ready.length?t(' · 已通過模擬 ',' · Simulation passed ')+names(ready):'')+'</p>'
  const buttons=ready.map(({leg,slot})=>{
    const order=direction(leg.side)+' '+e(leg.asset.symbol)
    return open?main('basketOpenDeferred:'+slot,t('查看簽署明細 · ','Review and sign · ')+order,leg.side):
      '<p class="pos">'+order+' · '+t('已通過模擬','Simulation passed')+'</p>'
  }).join('')
  return '<section class="deferredPanel" aria-live="polite">'+
    '<div class="deskInline"><b>'+heading+'</b>'+
    button('basketStopDeferred',t('停止重試','Stop retrying'),'textbtn')+'</div>'+
    (waiting.length?'<b>'+names(waiting)+'</b>'+note(s.retry.paused?pauseMessage():t('約每 30 秒重試一次，直到成功或你取消。通過模擬後會通知你簽署。',
      'Checking about every 30 seconds until ready or cancelled. You’ll be notified when simulation passes.')):'')+
    (ready.length?note(open?t('已通過模擬，尚未送單。報價過期會重新取單。','Simulation passed. Nothing sent. Expired quotes will be refreshed.'):
      t('請先處理目前的交易，再查看下列明細。','Finish the current swaps before reviewing these.')):'')+
    buttons+note(t('可切到其他分頁。停止重試後仍保留在「待重試」。','You can switch tabs. Stopping keeps these orders saved.'))+'</section>'
}

function batchReview(s){
  const b=s.batch,{form,legs,mode}=b,dca=mode==='dca',rebal=mode==='rebalance'
  const next=nextLeg(b),done=legs.filter(l=>l.receipt&&!l.receipt.pending&&!l.receipt.failed&&!l.receipt.unverified).length
  const summary=[[rebal?t('目前估值','Current value'):t('總投入','Total budget'),(rebal?'≈ ':'')+usdc(b.total)]]
  if(b.unspent)summary.push([t('略過保留','Left unspent'),usdc(b.unspent)])
  const skipped=legs.filter(l=>l.skipped).length
  if(dca)summary.push([periods().find(([n])=>n===form.interval)?.[1],usdc(b.perRound)+' × '+form.count],
    [t('開始','Start'),form.start?.replace('T',' ')||t('逐筆建立後開始','As each order opens')])
  else summary.push([t('滑價上限','Max slippage'),Number(form.bps)/100+'%'])
  const positions=rebal?section(t('目前比重 → 目標','Current → target'))+
    b.positions.map(({asset,value,balance,members},i)=>{
      const pct=b.total?units((value*10000n+b.total/2n)/b.total,2)+'%':'—'
      if(members){
        const row=b.rows[i]
        return `<div class="basketPosition"><div class="basketRow">${positionMark(row)}
          <div class="stretch"><b>${e(tickerOf(asset))}</b><small>≈ ${usdc(value)}</small></div><b>${pct} → ${e(row.weight)}%</b></div>
          <div class="issuerValues">${members.map(m=>`<div><span>${units(m.balance,m.asset.d)} ${e(m.asset.symbol)}</span><span>≈ ${usdc(m.value)}</span></div>`).join('')}</div></div>`
      }
      return `<div class="basketRow">${tokenMark(asset)}<div class="stretch"><b>${e(asset.symbol)}</b>
        <small>${units(balance,asset.d)} · ≈ ${usdc(value)}</small></div><b>${pct} → ${e(b.rows[i].weight)}%</b></div>`
    }).join(''):''
  const orders=legs.map((l,i)=>{
    const {asset,side,amount,receipt:r}=l,sell=side==='sell'
    const detail=sell?units(amount,asset.d)+' '+asset.symbol:usdc(amount)
    const weight=b.rows.find(row=>positionAssets(row).some(a=>a.id===asset.id)).weight+'%'
    const pending=s.retry?.watch?.items.find(item=>item.leg===l)
    const hint=dca?usdc(l.perRound)+' × '+form.count:pending?.review?t('待簽署','Awaiting signature'):
      pending?t('背景重試中','Retrying'):l.noQuote?t('暫無報價','No quote'):
      l.estimate?(l.scaledEstimate?t('鏈上 ≈ ','On-chain ≈ '):'≈ ')+l.estimate:
      b.skipQuotes&&!r&&!l.skipped?t('尚未取價','Not quoted yet'):weight
    const scaled=l.scaledEstimate?'<small>'+e(t('顯示 ≈ ','Display ≈ ')+l.scaledEstimate)+'</small>':''
    return `<div class="basketRow">${tokenMark(asset)}<div class="stretch"><b class="${sell?'neg':'pos'}">${i+1}. ${direction(side)} ${e(asset.symbol)}${!rebal?' · '+e(weight):''}</b>
      <small>${e(r?.status||(l.userSkipped?t('已略過','Skipped'):l.skipped?t('可用賣款不足，已略過','Insufficient proceeds, skipped'):l===next?(b.skipReview?t('下一筆','Up next'):t('待核對','Next to review')):t('未送出','Not submitted')))}</small></div>
      <div class="right"><b>${e(detail)}</b><small>${e(hint)}</small>${scaled}</div></div>`+
      (!r&&!l.skipped?`<div data-trade-stock="${i}"></div>`:'')+
      (r?`<details class="basketReceipt"><summary>${t('交易回報','Receipt')} · ${e(short(r.id))}</summary>`+
        idCard(t('交易識別碼','Transaction ID'),r.id)+(r.order?idCard(t('訂單編號','Order ID'),r.order):'')+'</details>':'')
  }).join('')
  let action='',skip=''
  if(!legs.length)action=note(b.total?t('沒有可執行的差額。','No actionable difference.'):t('這些資產沒有可用持倉。','No available holdings in these assets.'))
  else if(!next)action=`<div class="deskNotice" role="status">${skipped?t('已確認 '+done+' 筆，略過 '+skipped+' 筆。','Confirmed '+done+', skipped '+skipped+'.'):dca?t('已完成排程設定，請至委託查詢各期成交。','Schedules submitted. Check Orders for fills.'):t('批次交易已完成。','Batch complete.')}</div>`
  else if(b.stopped||next.receipt?.failed)action=note(t('已停止，請核對委託與鏈上紀錄，切勿重複送單。','Stopped. Verify orders and chain activity before trying again.'))
  else if(next.receipt?.pending)action=note(t('等待確認期間暫停後續交易。','Remaining orders are paused until confirmation.'))+
    button('receipt:'+s.receipts.indexOf(next.receipt),t('查詢鏈上狀態','Check on-chain status'),'soft')
  else if(next.receipt?.unverified)action=note(t('未收到排程編號，已停止。請至「委託」核對 DCA 和金庫存款，切勿重複送出。','Missing schedule ID. Batch stopped. Check DCA orders and vault deposits before trying again.'))
  else if(s.retry?.job)action=retryControls(s,true)
  else {
    const order=direction(next.side)+' '+e(next.asset.symbol)
    const direct=main('basketDirect',icon('wallet',18)+(next.noQuote?
      t('重取交易並簽署 · ','Retry in wallet · '):t('取單並前往錢包簽署 · ','Get swap and sign · '))+order,next.side)
    const retryFirst=b.skipReview&&next.noQuote
    action=reviewSwitch(s)+(b.skipReview?(retryFirst?'':direct):
      main('basketNext',t('核對第 ','Review ')+(legs.indexOf(next)+1)+' / '+legs.length+t(' 筆','')+' · '+order))
    const pick=button('basketPickSkip',t('選擇要略過的項目','Choose orders to skip'),'soft')
    if(next.unavailable&&!dca){
      const names=legs.filter(l=>!l.receipt&&!l.skipped&&positionKey(l.asset)===positionKey(next.asset)).map(l=>l.asset.symbol)
      skip=(retryFirst?direct:'')+note(next.side==='sell'?t('略過後只用已確認的賣款買入，買入金額可能減少至零。','Only confirmed sales fund purchases. Skipping may reduce buys to zero.'):
        t('略過後會存到「待重試」，這筆 USDC 會留在錢包。','Saved for later. Skipped USDC stays in the wallet.'))+
        button('basketSkipLeg:'+next.asset.id,t('略過 ','Skip ')+e(names.join(' / '))+t(' 並繼續',' and continue'),'soft')+
        (reviewGroups(b).size>1?pick:'')+retryControls(s,true)
    }else if(!dca)action+=pick
  }
  const syncHint=legs.reduce((hint,leg)=>leg.receipt?.syncHint||hint,'')
  return skip+deferredPanel(s)+`<div class="deskReview">${e(b.name)} · ${strategies()[mode]}</div>`+
    facts(summary)+(b.omitted?.length?note(t('本次已略過 ','Skipped this time ')+b.omitted.map(positionLabel).join(' / ')):'')+
    positions+(legs.length?section(t('交易明細','Orders'),skipped===legs.length?'':`<small>${t('已確認 ','Confirmed ')}${done} / ${legs.length-skipped}</small>`)+orders:'')+
    (rebal&&legs.length?note(t('買入金額以已確認賣單的最低收款為上限，保留原有 USDC。成交後比重可能略有偏差。','Purchases are capped at confirmed sales’ minimum proceeds. Existing USDC is reserved. Final weights may vary.')):'')+
    (dca?note(custody()):'')+
    idCard(t('簽署帳戶','Signing account')+' · Solana',b.wallet.account)+
    (legs.length&&next?note(b.skipQuotes?
      t('已略過交易試算。每筆向 Jupiter 取單並模擬後才會開啟錢包。請確認收款量和費用。後續缺價不會撤銷已成交的交易。',
        'Estimates skipped. Each swap needs a Jupiter order and simulation. Verify proceeds and fees. A later missing quote cannot undo earlier fills.'):
      b.skipReview?
      t('試算只是估價。仍須向 Jupiter 取單並模擬，新報價可能少很多。請在錢包確認收款量、費用和權限。',
        'Estimates can change substantially. Each swap needs a Jupiter order and simulation. Check proceeds, fees and permissions in your wallet.'):
      t('請預留 SOL 支付費用。逐筆核對並簽署，成交可能與試算不同。中途停止不會撤銷已送出的交易。','Reserve SOL for fees. Review and sign each order. Fills may differ from estimates. Stopping leaves submitted orders in place.')):'')+
    (syncHint?note(syncHint):'')+action+button('return',s.retry?.watch?t('停止重試並返回組合','Stop retrying and return'):
      next&&done?t('停止並返回組合','Stop and return'):t('返回組合','Back to portfolio'),'soft')
}

export function basketPanel(s){
  const {screen,baskets:b}=s
  switch(screen){
    case 'basketSkipReview':return skipReview(s.batch)
    case 'basketSkipped':return skippedOrders(s)
    case 'basketDeleteSaved':return note(skippedLabel(b.pending))+
      note(t('只移除此裝置上的待重試紀錄，已送出的交易不受影響。','Only remove the saved entry. Submitted transactions are unaffected.'))+
      main('basketEraseSaved:'+b.pending.id,t('確認移除','Remove entry'),'sell')
    case 'batch':return batchReview(s)
    case 'basketRoutes':return routeChoices(b)
    case 'basketLibrary':return library(s)
    case 'basketSave':return `<label>${t('組合名稱','Portfolio name')}<input data-field="basketName" maxlength="32" autocomplete="off" value="${e(b.saveName)}"></label>`+
      note(t('只儲存名稱、代幣與比重。此裝置的配置與追蹤組合分開，金額與授權不會儲存。','Only names, tokens and weights are saved here. Tracked portfolios stay separate. No amounts or authorizations are saved.'))+
      main('basketStore',t('儲存配置','Save allocation'))
    case 'basketReplace':return note(t('要覆蓋同名的本機配置嗎？','Replace this saved allocation? ')+b.saveName)+main('basketReplace',t('確認更新','Replace'))
    case 'basketDelete':return note(t('刪除本機配置不影響持倉或已建立的排程。','Removing this allocation leaves holdings and schedules in place. ')+b.pending.name)+
      main('basketErase',t('確認刪除','Delete'),'sell')
    case 'basketShare':return note(t('只包含名稱、代幣與比重。請核對內容，再複製到剪貼簿。','Only the name, tokens and weights are included. Verify before copying to the clipboard.'))+
      `<textarea readonly rows="6" aria-label="Luma">${e(b.shared)}</textarea>`+main('basketCopy',t('複製配置','Copy allocation'))
    case 'basketPaste':return `<label>${t('貼上 Luma 配置','Paste Luma allocation')}<textarea data-field="basketPaste" rows="6" maxlength="4096" placeholder="Luma/1 … · Luma/2 …" spellcheck="false">${e(b.paste)}</textarea></label>`+
      note(t('請勿貼上私鑰、助記詞或錢包資料。','Never paste a private key, seed phrase or wallet data.'))+main('basketRead',t('核對配置','Check allocation'))
    case 'basketImport':return section(b.pending.name)+note(t('請向可信來源核對每個 mint。代號與圖示可能被冒用。','Verify each mint with a trusted source. Symbols and icons can be imitated.'))+
      b.pending.rows.map(r=>r.others||r.asset.manualTicker?
        section(tickerOf(r.asset)+' · '+r.weight+'%')+positionAssets(r).map(a=>
          idCard(a.symbol+' · '+issuer(a)+(a===r.asset?t(' · 買入',' · Buy'):''),a.id)).join(''):
        idCard(r.asset.symbol+' · '+r.weight+'%',r.asset.id)).join('')+main('basketImport',t('使用配置','Use allocation'))
  }
}
