import {positionAssets,tickerOf,tokenCount,tracked} from './basket-assets.js'
import {themes} from './appearance.js'
import {uiText} from './language.js'
import {stockByMint} from './stock-identity.js'
import {esc as e,icon,colors,ring,mark} from './icons.js'
import {t,units,short} from './trade-core.js'
import {weights} from './basket.js'
import {splitBudget,strategies,nextLeg} from './basket-orders.js'
import {button,bar,field,section,select,note,facts,idCard,main,tokenMark} from './trade-controls.js'

export const basketTitles=()=>({
  basketLibrary:t('選擇組合','Choose portfolio'),basketSave:t('儲存配置','Save allocation'),
  basketDelete:t('刪除配置','Delete allocation'),basketReplace:t('更新配置','Replace allocation'),
  basketPaste:t('貼上配置','Paste allocation'),basketImport:t('核對配置','Check allocation'),
  basketShare:t('複製配置','Copy allocation'),batch:t('批次交易','Batch review')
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
    bar('basketMode',Object.entries(strategies()),f.mode,'basketModes')+
    (rebalance?note(rebalanceNotice()):amount+timing)+omitted+
    editor(f,plan)+`<div id="basketHint" aria-live="polite">${message}</div>`+
    (f.rows.some(r=>r.others)?note(t('同一股票共用比重。買入只用所選發行商，再平衡時合併估值，超配才按各代幣持倉等比例賣出。','One target per stock. Buys go to the selected issuer. Rebalancing combines their values and sells proportionally only when overweight.')):'')+
    (f.rows.some(r=>r.asset.stock)?note(t('股票代幣按鏈上原始單位下單。請核對發行商、換股倍率與交易資格。','Stock tokens trade in unscaled units. Check the issuer, conversion ratio and eligibility.')):'')+
    (dca?note(custody()):select('basketBps',f.bps,['10','30','50','100','200','300','500'].map(n=>[n,+n/100+'%']),t('滑價上限','Max slippage')))+
    (s.wallet?main('basketPreview',rebalance?t('計算再平衡','Calculate rebalance'):t('預覽整批交易','Review batch')):
      main('connect',icon('wallet',18)+t('連結錢包','Connect wallet')))+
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

function batchReview(s){
  const b=s.batch,{form,legs,mode}=b,dca=mode==='dca',rebal=mode==='rebalance'
  const next=nextLeg(b),done=legs.filter(l=>l.receipt&&!l.receipt.pending&&!l.receipt.failed&&!l.receipt.unverified).length
  const summary=[[rebal?t('目前估值','Current value'):t('總投入','Total budget'),(rebal?'≈ ':'')+usdc(b.total)]]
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
    const hint=dca?usdc(l.perRound)+' × '+form.count:l.estimate?'≈ '+l.estimate:weight
    return `<div class="basketRow">${tokenMark(asset)}<div class="stretch"><b class="${sell?'neg':'pos'}">${i+1}. ${direction(side)} ${e(asset.symbol)}${!rebal?' · '+e(weight):''}</b>
      <small>${e(r?.status||(l.skipped?t('金額過小，已略過','Too small, skipped'):l===next?t('待核對','Next to review'):t('未送出','Not submitted')))}</small></div>
      <div class="right"><b>${e(detail)}</b><small>${e(hint)}</small></div></div>`+
      (r?`<details class="basketReceipt"><summary>${t('交易回報','Receipt')} · ${e(short(r.id))}</summary>`+
        idCard(t('交易識別碼','Transaction ID'),r.id)+(r.order?idCard(t('訂單編號','Order ID'),r.order):'')+'</details>':'')
  }).join('')
  let action=''
  if(!legs.length)action=note(b.total?t('沒有可執行的差額。','No actionable difference.'):t('這些資產沒有可用持倉。','No available holdings in these assets.'))
  else if(!next)action=`<div class="deskNotice" role="status">${dca?t('已完成排程設定，請至委託查詢各期成交。','Schedules submitted. Check Orders for fills.'):t('批次交易已完成。','Batch complete.')}</div>`
  else if(b.stopped||next.receipt?.failed)action=note(t('已停止，請核對委託與鏈上紀錄，切勿重複送單。','Stopped. Verify orders and chain activity before trying again.'))
  else if(next.receipt?.pending)action=note(t('等待確認期間暫停後續交易。','Remaining orders are paused until confirmation.'))+
    button('receipt:'+s.receipts.indexOf(next.receipt),t('查詢鏈上狀態','Check on-chain status'),'soft')
  else if(next.receipt?.unverified)action=note(t('未收到排程編號，已停止。請至「委託」核對 DCA 和金庫存款，切勿重複送出。','Missing schedule ID. Batch stopped. Check DCA orders and vault deposits before trying again.'))
  else action=main('basketNext',t('核對第 ','Review ')+(legs.indexOf(next)+1)+' / '+legs.length+t(' 筆','')+' · '+direction(next.side)+' '+e(next.asset.symbol))
  return `<div class="deskReview">${e(b.name)} · ${strategies()[mode]}</div>`+
    facts(summary)+positions+(legs.length?section(t('交易明細','Orders'),`<small>${t('已確認 ','Confirmed ')}${done} / ${legs.length}</small>`)+orders:'')+
    (rebal&&legs.length?note(t('買入金額以已確認賣單的最低收款為上限，保留原有 USDC。成交後比重可能略有偏差。','Purchases are capped at confirmed sales’ minimum proceeds. Existing USDC is reserved. Final weights may vary.')):'')+
    (dca?note(custody()):'')+
    idCard(t('簽署帳戶','Signing account')+' · Solana',b.wallet.account)+
    (legs.length&&next?note(t('請預留 SOL 支付費用。逐筆核對並簽署，成交可能與試算不同。中途停止不會撤銷已送出的交易。','Reserve SOL for fees. Review and sign each order. Fills may differ from estimates. Stopping leaves submitted orders in place.')):'')+
    action+button('return',next&&done?t('停止並返回組合','Stop and return'):t('返回組合','Back to portfolio'),'soft')
}

export function basketPanel(s){
  const {screen,baskets:b}=s
  switch(screen){
    case 'batch':return batchReview(s)
    case 'basketLibrary':return library(s)
    case 'basketSave':return `<label>${t('組合名稱','Portfolio name')}<input data-field="basketName" maxlength="32" autocomplete="off" value="${e(b.saveName)}"></label>`+
      note(t('只儲存名稱、代幣與比重。此裝置的配置與追蹤組合分開，金額與授權不會儲存。','Only names, tokens and weights are saved here. Tracked portfolios stay separate. No amounts or authorizations are saved.'))+
      main('basketStore',t('儲存配置','Save allocation'))
    case 'basketReplace':return note(t('要覆蓋同名的本機配置嗎？','Replace this saved allocation? ')+b.saveName)+main('basketReplace',t('確認更新','Replace'))
    case 'basketDelete':return note(t('刪除本機配置不影響持倉或已建立的排程。','Removing this allocation leaves holdings and schedules in place. ')+b.pending.name)+
      main('basketErase',t('確認刪除','Delete'),'sell')
    case 'basketShare':return note(s.webWallet?t('只包含名稱、代幣與比重。','Only the name, tokens and weights are included.'):
      t('包含名稱、代幣、比重與 App 外觀。複製後，在 OneKey 交易頁點組合名稱，選擇「貼上 Luma 配置」。','Includes the name, tokens, weights and app theme. On the OneKey trading page, tap the portfolio name and choose Paste Luma allocation.'))+
      `<textarea readonly rows="6" aria-label="Luma">${e(b.shared)}</textarea>`+main('basketCopy',t('複製配置','Copy allocation'))
    case 'basketPaste':return `<label>${t('貼上 Luma 配置','Paste Luma allocation')}<textarea data-field="basketPaste" rows="6" maxlength="4096" placeholder="Luma/1 … · Luma/2 …" spellcheck="false">${e(b.paste)}</textarea></label>`+
      note(t('請勿貼上私鑰、助記詞或錢包資料。','Never paste a private key, seed phrase or wallet data.'))+main('basketRead',t('核對配置','Check allocation'))
    case 'basketImport':return section(b.pending.name)+note(t('請向可信來源核對每個 mint。代號與圖示可能被冒用。','Verify each mint with a trusted source. Symbols and icons can be imitated.'))+
      (s.webWallet&&b.pending.theme?note(t('隨附的 Luma 外觀 · ','Included Luma theme · ')+uiText(themes[b.pending.theme])):'')+
      b.pending.rows.map(r=>r.others||r.asset.manualTicker?
        section(tickerOf(r.asset)+' · '+r.weight+'%')+positionAssets(r).map(a=>
          idCard(a.symbol+' · '+issuer(a)+(a===r.asset?t(' · 買入',' · Buy'):''),a.id)).join(''):
        idCard(r.asset.symbol+' · '+r.weight+'%',r.asset.id)).join('')+main('basketImport',t('使用配置','Use allocation'))
  }
}
