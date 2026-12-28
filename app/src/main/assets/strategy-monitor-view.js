import {t,mints} from './trade-core.js'
import {esc} from './icons.js'
import {field,select,note,main,button,facts} from './trade-controls.js'
import {strategyAssets,evaluate} from './strategy.js'
import {formulas,isDiscount,day,dec,equityId,gap,quoteId,estimate} from './strategy-valuation.js'
import {streaks,extremes,intraday,elapsed,performancePct} from './strategy-returns.js'

const date=n=>n?new Date(n).toLocaleString():'—'
const utcDate=n=>new Date(n).toISOString().slice(0,10)+' UTC'
const asOf=s=>s.source==='Nasdaq'||s.source==='manual'?utcDate(s.asOf):date(s.asOf)
const metrics=()=>({
  pe:'Trailing P/E',forward:'Forward P/E',ps:'P/S',pb:'P/B',pfcf:'P/FCF',yield:t('股息殖利率','Dividend yield'),
  peg:'PEG',ev:'EV/EBITDA',cap:t('目標股權市值','Target equity cap'),consensus:t('共識目標價折價','Consensus discount'),
  dcf:t('DCF 安全邊際','DCF margin of safety'),historical:t('歷史本益比','Historical P/E'),
  industry:t('產業平均本益比','Industry P/E'),peer:t('同業本益比','Peer P/E')
})
export const bases=()=>({
  h24:t('滾動 24 小時','Rolling 24 hours'),d7:t('滾動 7 日（168 小時）','Rolling 7 days (168h)'),
  d30:t('滾動 30 日（720 小時）','Rolling 30 days (720h)'),sessions:t('前 N 個交易日收盤','Close N sessions ago'),
  today:t('今日開盤','Today’s open'),previous:t('昨日收盤','Previous close'),week:t('本週開盤','Weekly open'),
  month:t('本月開盤','Monthly open'),high:t('已完成 N 日最高','High over N complete days'),
  low:t('已完成 N 日最低','Low over N complete days'),rising:t('連續 N 日上漲','N rising closes'),
  falling:t('連續 N 日下跌','N falling closes'),breakout:t('連續 N 日收盤突破','N closes above'),
  pullback:t('盤中高點回落','Intraday pullback'),rebound:t('盤中低點反彈','Intraday rebound')
})
const labels=()=>({
  eps:t('稀釋 EPS（依指定期間）','Diluted EPS for period'),sales:t('每股營收','Sales per share'),
  book:t('每股淨值','Book value per share'),fcf:t('每股自由現金流','FCF per share'),
  dividend:t('年化每股普通股息','Annual regular dividend per share'),status:t('股息狀態','Dividend status'),
  growth:t('EPS 成長率（百分點）','EPS growth in points'),growthBasis:t('成長期間及口徑','Growth period & basis'),
  growthSource:t('成長率來源','Growth source'),ebitda:'EBITDA',debt:t('淨債務','Net debt'),
  preferred:t('優先權益','Preferred equity'),minority:t('少數股權','Minority interest'),
  adjustments:t('其他淨調整（可負）','Other net adjustments (signed)'),shares:t('對應稀釋股數','Diluted shares'),
  bridgePeriod:t('財務調整對應期','Bridge period'),target:t('共識每股目標價','Consensus per share'),
  statistic:t('統計口徑','Statistic'),intrinsic:t('每股內在價值','Intrinsic value per share'),
  assumptions:t('折現率、成長等假設','Discount, growth assumptions'),ratios:t('有效 P/E 樣本，以逗號分隔','Valid P/E samples, comma-separated'),
  window:t('歷史期間（如 5y）','History window, e.g. 5y'),members:t('成員市場與代號，以逗號分隔','Venue:symbol list, comma-separated'),
  sector:t('產業定義','Industry definition'),exclusion:t('異常值剔除規則','Outlier exclusions'),
  peerId:t('同業市場與代號','Peer venue:symbol'),peerEps:t('同業 TTM 稀釋 EPS','Peer TTM diluted EPS'),
  peerPrice:t('同業每股市價','Peer price per share'),peerAsOf:t('同業報價時間','Peer quote time'),
  price:t('基準價','Reference price'),start:t('窗口起點','Window starts'),closes:t('完成收盤序列','Completed closes')
})
const words=()=>({
  stale:t('資料已過期，保留上次試算。','Data expired. Last calculation retained.'),
  future:t('請核對資料日期，不可使用未來資料。','Check the date. Future data is unavailable.'),
  no_price:t('缺少有效現價或最近收盤價，無法判斷是否達標。','Missing current price or confirmed close. Match unknown.'),
  no_permission:t('請核對股票報價權限、自選清單及來源限制。','Check stock access, watchlist and source limits.'),
  identity:t('無法確認標的、交易所或單位相符，請核對行情來源。','Check the quote source. The asset, exchange or unit could not be matched.'),
  history_gap:t('指定時點缺少有效歷史行情。','Missing history at the requested time.'),
  closed:t('基準時點不在正常交易時段或本期已結束。','Reference outside regular hours or period ended.'),
  offline:t('離線，僅保留上次結果。','Offline. Last result only.'),
  rate_limit:t('來源限流，請稍後再試。','Source rate limit. Retry later.'),
  no_snapshot:t('沒有可用的已核對快照。','No usable snapshot.'),
  provider:t('來源無回應或無法核對。','Provider unavailable or unverifiable.'),
  unsupported_history:t('此基準需要 SOL 及已設定的 CryptoCompare 金鑰。','This reference needs SOL and a CryptoCompare key.'),
  dividend:t('缺少可核對的正常股息，或有停配、特別股息、頻率異常。','Unverified, suspended, special or irregular dividend.'),
  eps:t('缺少正稀釋 EPS。','Positive diluted EPS required.'),fcf:t('每股自由現金流須為正。','FCF per share must be positive.'),
  period:t('會計期間不一致。','Reporting period mismatch.'),currency:t('幣別不一致。','Currency mismatch.'),
  expired:t('策略已到期。','Strategy expired.'),restatement:t('同期間資料已重編，請重新核對。','Restated data. Review again.'),
  split:t('拆股或調整基礎已變更。','Split or adjustment basis changed.'),
  correction:t('來源更正，請重新核對。','Source corrected. Review again.'),
  material:t('重大公告使資料失效。','Invalidated by a material event.'),
  discount:t('折價請填 0 至未滿 100%。','Discount must be 0 to under 100%.'),
  window:t('請核對期間、筆數或固定／滾動模式。','Check period, sample count and mode.'),
  decimal:t('請填寫十進位數值。','Enter decimal values.'),positive:t('請輸入正數。','Enter a positive number.'),
  inputs:t('請填妥各項資料及來源。','Complete the inputs and sources.'),
  peer:t('同業須為不同公司，報價時間相差最多 60 秒。','Use a different peer with a quote within 60 seconds.'),
  shares:t('請填正的公司稀釋股數。','Enter a positive diluted company share count.'),
  book:t('每股淨值須為正。','Book value per share must be positive.'),
  sales:t('每股營收須為正。','Sales per share must be positive.'),
  growth:t('請填正成長率、口徑與來源。','Enter positive growth, its basis and source.'),
  ebitda:t('指定期間的 EBITDA 須為正。','EBITDA must be positive for this period.'),
  bridge:t('優先權益和少數股權不可為負。','Preferred equity and minority interest cannot be negative.'),
  equity:t('調整後每股價值須為正。','Adjusted equity per share must be positive.'),
  samples:t('請提供 2 至 30 筆有效正本益比。','Provide 2–30 positive P/E samples.'),
  members:t('請核對產業成員、樣本數及異常值剔除規則。','Check peers, sample count and outlier rules.'),
  assumptions:t('請保留 DCF 的計算假設。','Include the DCF assumptions.'),
  statistic:t('請核對統計口徑。','Check the choice of statistic.'),
  adjustment:t('每股調整基礎不一致。','Share adjustment bases differ.'),
  old_revision:t('來源回傳較舊的版本，保留原試算。','An older revision was returned. Prior calculation retained.'),
  provenance:t('無法核對來源、時間或資料權限。','Unable to verify source, timestamps or access.'),
  precision:t('無法精確換算為有效價格。','The conversion cannot produce an exact valid price.'),
  invalid_data:t('資料不完整或格式不符。','Data incomplete or malformed.')
})
export const explain=code=>words()[code]||t('條件或資料未通過核對','Check inputs and source')+' · '+code
const options=(...values)=>values.map(k=>[k,k])
const grid=html=>'<div class="deskGrid">'+html+'</div>'
const assetName=id=>strategyAssets.find(a=>a.id===id)?.symbol||id
const heading=c=>assetName(c.underlyingId)+' · '+(c.kind==='valuation'?metrics():bases())[c.metric]
const modeName=m=>m==='fixed'?t('固定快照','Fixed snapshot'):t('前景重算','Foreground refresh')
const blocked=c=>equityId(c.underlyingId)?
  t('僅每股試算。代幣發行人、每枚股數、拆股、溢折價與交易資格未核實，無法下單或自動改價。',
    'Per share only. Issuer, shares per token, splits, premium and eligibility unverified. No orders or automatic edits.'):
  t('前景提醒。Jupiter 無法持續追蹤此窗口，既有單不會自動改價或續期。',
    'Foreground alert. Jupiter cannot track this window continuously. No automatic edits or renewals.')
const textFields=['growthBasis','growthSource','assumptions','ratios','window','members','sector','exclusion','peerId']
const emptyValues=()=>({...Object.fromEntries(Object.values(formulas).flatMap(m=>m.fields).map(k=>[k,''])),
  statistic:'mean',status:'regular',bridgePeriod:'TTM'})
export const monitorFields=()=>({metric:'pe',period:'TTM',mode:'fixed',source:'manual',exchange:'XNAS',
  threshold:'',basis:'d7',window:'7',age:'2160',cooldown:'60',asOf:'',values:emptyValues()})

export function changeMonitor(f,key){
  if(key==='template'){
    Object.assign(f,monitorFields())
    f.direction='below'
    if(f.template==='valuation'&&!f.stocks.includes(f.assetId))f.assetId=f.stocks[0]||''
    if(f.template==='rolling'){
      f.mode='dynamic'
      f.age='1'
    }
  }
  if(key==='assetId'||key==='metric'||key==='exchange'){
    f.values=emptyValues()
    f.asOf=f.threshold=''
    if(f.template==='rolling'&&key==='assetId'){
      f.basis='d7'
      f.mode='dynamic'
      f.age='1'
    }
    if(key==='metric'){
      f.period=formulas[f.metric].periods[0]
      f.source='manual'
      f.mode='fixed'
    }
  }
  if(key==='source')f.mode=f.source==='manual'?'fixed':'dynamic'
  if(key==='period'||key==='metric'||key==='source'){
    f.age=estimate(f)?'720':'2160'
    if(key==='period')f.values=emptyValues()
    f.values.bridgePeriod=f.period
  }
  if(key==='basis'){
    f.mode=streaks.includes(f.basis)||intraday.includes(f.basis)||Object.hasOwn(elapsed,f.basis)||f.basis==='sessions'?'dynamic':'fixed'
    f.direction=f.basis==='rebound'?'above':'below'
    f.age=f.mode==='dynamic'?'1':'168'
    f.threshold=''
  }
}
function manualForm(f){
  const names=labels()
  const fields=formulas[f.metric].fields.map(k=>{
    const key='strategy.values.'+k,v=f.values[k]
    if(k==='status')return select(key,v,[['regular',t('正常配息','Regular')],['special',t('特別股息','Special')],['suspended',t('停配','Suspended')]],names[k])
    if(k==='bridgePeriod')return select(key,v,options('TTM','FY1','NTM'),names[k])
    if(k==='statistic')return select(key,v,[[ 'mean',t('平均','Mean')],['median',t('中位數','Median')],
      ...(f.metric==='consensus'?[['high',t('最高','High')],['low',t('最低','Low')]]:[])],names[k])
    if(k==='peerAsOf')return field(names[k],key,v,'','','datetime-local','text')
    if(textFields.includes(k))return field(names[k],key,v,'',k==='peerId'?'XNAS:…':'','text','text')
    return field(names[k],key,v,k==='shares'?'':k==='growth'?'pp':'USD','0','text',
      ['adjustments','debt'].includes(k)?'text':'decimal')
  }).join('')
  return note(t('手填只供固定試算，無自動更新。請使用同幣別、同期間及同一拆股基礎，金額與股數均填完整單位。','Manual inputs are for fixed calculations only. Use consistent periods, currency and split basis, in full units.'))+
    field(t('資料截至日期（UTC）','As of (UTC date)'),'strategy.asOf',f.asOf,'','','date','text')+fields
}
export function monitorEditor(f){
  const value=f.template==='valuation',stock=f.stocks.includes(f.assetId),key=value?f.metric:f.basis
  const choose=(name,k,items)=>select('strategy.'+k,f[k],items,name)
  const input=(name,k,unit='')=>field(name,'strategy.'+k,f[k],unit,'')
  const assets=value?[]:strategyAssets.map(a=>[a.id,a.symbol+' / USD'])
  for(const id of f.stocks)assets.push([id,id.slice(6)+t(' · 每股',' · Per share')])
  if(!assets.length)return note(t('請在行情加入自選美股並開啟股票報價。','Add a US stock to Markets and enable stock quotes.'))
  const asset=choose(t('標的','Asset'),'assetId',assets)
  let form=stock?grid(asset+choose(t('交易所','Exchange'),'exchange',[['XNAS','Nasdaq'],['XNYS','NYSE'],['ARCX','NYSE Arca'],['XASE','NYSE American']])):asset
  let unit='%',name=t('幅度（正數）','Magnitude')
  if(value){
    form+=choose(t('估值指標','Metric'),'metric',Object.entries(metrics()))+
      choose(t('期間','Period'),'period',options(...formulas[key].periods))
    if(key==='yield')form+=choose(t('資料來源','Data source'),'source',[['manual',t('手動試算','Manual')],['nasdaq',t('Nasdaq 公開股息','Nasdaq dividends')]])
    if(f.source==='manual')form+=manualForm(f)+note(t('目前可查 Nasdaq 季配股息。其他指標缺少可核對的期間、調整或公布時間，暫限手填。','Nasdaq quarterly dividends are available under Dividend yield. Other inputs lack verified periods, adjustments or publication times. Enter them manually.'))
    else form+=note(t('試算將把公開代號傳給 Nasdaq，核對近四季現金股息。僅供有權使用資料的個人查閱。','Send the public symbol to Nasdaq to check four quarterly cash dividends. For permitted personal use only.'))
    name=isDiscount(key)?t('折價幅度','Discount'):key==='yield'?t('目標殖利率','Target yield'):key==='cap'?t('目標股權市值','Target equity value'):t('目標倍數','Multiple')
    unit=key==='cap'?'USD':key==='yield'||isDiscount(key)?'%':'×'
  }else{
    form+=choose(t('漲跌基準','Reference'),'basis',Object.entries(bases()).filter(([k])=>stock||
      Object.hasOwn(elapsed,k)||f.assetId===mints[0].id&&k!=='sessions'&&!intraday.includes(k)))+
      note(stock?t('美東正常交易時段。滾動小時不順延休市缺口，交易日採已完成的收盤。','US regular hours. Elapsed windows never bridge closures. Sessions use confirmed closes.'):
        t('24/7 UTC。滾動採 CoinGecko 時間點，SOL 日線需 CryptoCompare 金鑰。','24/7 UTC. Rolling samples use CoinGecko. SOL daily bars require a CryptoCompare key.'))
    if([...extremes,...streaks,'sessions'].includes(key))form+=input(t('N 天（最多 60）','N days (up to 60)'),'window')
  }
  if(!streaks.includes(key)&&!intraday.includes(key))form+=grid(
    choose(t('市價條件','Market price'),'direction',[['below',t('跌至或低於','At or below')],['above',t('升至或高於','At or above')]])+
    input(name,'threshold',unit))
  else if(key==='breakout'||intraday.includes(key))form+=input(key==='breakout'?t('突破價','Breakout price'):name,'threshold',key==='breakout'?'USD':unit)
  const modes=value&&f.source==='manual'||extremes.includes(key)?['fixed']:
    streaks.includes(key)||intraday.includes(key)?['dynamic']:['fixed','dynamic']
  const age=value?estimate(f)?['24','168','720']:['168','720','2160','2760','3600']:['1','6','24','168','720']
  form+=choose(t('更新方式','Mode'),'mode',modes.map(m=>[m,modeName(m)]))+
    grid(choose(t('資料最長效期','Data life'),'age',age.map(n=>[n,+n<24?n+t(' 小時',' h'):+n/24+t(' 天',' d')]))+
      choose(t('策略期限','Expires in'),'days',['1','7','30','90','365'].map(n=>[n,n+t(' 天',' d')])))
  if(!value||f.source!=='manual')form+=choose(t('提醒冷卻','Alert cooldown'),'cooldown',['0','60','1440','10080'].map(n=>[n,n+t(' 分鐘',' min')]))
  return form+note(blocked({underlyingId:stock?f.exchange+':'+f.assetId.slice(6):f.assetId}))+
    main('strategyPreview',t('試算並預覽','Calculate and preview'))
}

export function monitorView(entry,preview=false){
  const {strategy:s,monitor:m,paused}=entry,c=s.conditions,now=Date.now(),stock=equityId(s.assetId)
  const cur=m.current,p=m.price,snap=cur?.snapshot,manual=c.source==='manual'
  const result=evaluate(c,{assetId:s.assetId,now,price:p,basis:snap,invalidated:m.invalidated})
  const expired=now>=s.expiresAt
  const error=expired?'expired':m.reason||(result.result==='unknown'?result.reason:null)
  const state=paused?t('已暫停','Paused'):error?'UNKNOWN':manual?t('手動試算','Manual'):
    result.result==='matched'?t('已達標','Matched'):t('未達標','Not met')
  const info=[[t('方式','Mode'),modeName(c.mode)+' · '+(c.period==='annual'?t('年化','Annual'):c.period)],
    [t('設定值','Input'),streaks.includes(c.metric)?c.window+t(' 日',' days')+(c.metric==='breakout'?' > '+c.threshold+' USD':''):
      (c.kind==='rolling'&&c.direction==='below'?'−':'')+c.threshold+(c.kind==='rolling'||isDiscount(c.metric)||c.metric==='yield'?'%':c.metric==='cap'?' USD':'×')]]
  if(c.kind==='rolling'&&[...extremes,'sessions'].includes(c.metric))info.push([t('期間','Window'),c.window+t(' 日',' days')])
  if(!streaks.includes(c.metric))info.push([t('市價條件','Market price'),c.direction==='below'?t('低於或等於目標','At or below target'):t('高於或等於目標','At or above target')])
  if(cur){
    if(cur.target)info.push([stock?t('每股目標','Target per share'):t('每枚目標','Per token'),cur.target+' USD'])
    info.push([t('計算式','Calculation'),cur.formula])
    if(m.previous){
      const old=m.previous
      info.push([t('上次目標與時間','Previous target'),(old.target??'—')+' · '+date(old.at)],
        [t('重算原因','Recalculated for'),m.change==='rolling'?t('窗口移動','Rolling window'):m.change==='reset'?t('基準重設','Period reset'):t('來源更新','Source update')])
      if(cur.target&&old.target)info.push([t('價差','Change'),dec(cur.target).minus(dec(old.target)).format()+' USD'])
    }
    if(p&&!error){
      if(cur.target&&c.kind==='valuation'){
        const g=gap(cur.target,p.usd)
        info.push([t('估值折價率','Discount'),g.discount+'%'],[t('上行差幅','Upside'),g.upside+'%'])
      }else if(c.kind==='rolling')info.push([t('區間報酬','Return'),performancePct(p.usd,snap.values.price)+'%'])
    }
    info.push([t('來源與截至時間','Source & as of'),(manual?t('手動','Manual'):snap.source)+' · '+asOf(snap)])
  }
  if(p)info.push([p.closed?t('最近收盤，非即時','Last close, not live'):t('參考市價','Market reference'),p.usd+' USD · '+p.source+' · '+date(p.asOf)])
  const details=[[t('資料最長效期','Data life'),c.maxAge/3600000+t(' 小時',' h')],
    ...(!manual?[[t('提醒冷卻','Alert cooldown'),c.cooldown/60000+t(' 分鐘',' min')]]:[]),
    [t('策略到期','Expires'),date(s.expiresAt)],[t('上次檢查','Last checked'),date(m.checked)],
    [t('上次同步成功','Last success'),date(m.successful)]]
  if(snap){
    const names=labels()
    details.push(...Object.entries(snap.values).filter(([,v])=>v).map(([k,v])=>[names[k],['start','peerAsOf'].includes(k)?date(+v):v]),
      [t('公布／可用','Published / available'),(snap.source==='Nasdaq'?utcDate(snap.publishedAt):date(snap.publishedAt))+' / '+date(snap.availableAt)],
      [t('取得／計算','Fetched / calculated'),date(snap.fetchedAt)+' / '+date(cur.at)],
      [t('資料到期','Data expires'),date(snap.expiresAt)],[t('口徑','Basis'),(stock?t('當前每股','Current share'):t('每枚','Per token'))+' · '+snap.quality],
      [t('資料版本','Version'),snap.version])
    if(snap.url)details.push([t('核對連結','Source URL'),snap.url])
    if(m.previous)details.push([t('上次來源／截至','Previous source / as of'),m.previous.snapshot.source+' · '+asOf(m.previous.snapshot)],
      [t('上次計算式','Previous calculation'),m.previous.formula])
  }
  if(m.lastAlert)info.push([t('上次提醒','Last alert'),date(m.lastAlert)])
  const action=(key,label,cls='textbtn')=>button('strategy'+key+':'+s.id,label,cls)
  return '<article class="deskCard strategyCard monitorCard"><div class="deskInline"><b class="stretch">'+esc(heading(c))+
    '</b><small>'+esc(state)+'</small></div>'+(error?note(explain(error)):'')+
    (error==='rate_limit'&&m.retryAt>now?note(t('可重試時間 ','Retry after ')+date(m.retryAt)):'')+facts(info)+
    '<details><summary>'+t('資料與計算紀錄','Data and calculation record')+'</summary>'+facts(details)+'</details>'+
    note(blocked(c))+(manual?note(t('手填值只供試算，不能授權更新。','Manual inputs cannot authorize edits.')):'')+
    (preview?(c.mode==='dynamic'||cur?main('strategySave',manual?t('儲存試算','Save calculation'):t('儲存提醒','Save alert')):''):
      (!paused&&!expired?action('Recalculate',manual?t('重新核對市價','Refresh market price'):t('刷新並重算','Refresh and calculate'),'soft'):'')+
      (!stock&&!paused&&!error&&cur?.target&&result.result==='not_matched'&&snap.quality==='reported'?
        action('Capture',t('採用此價另建固定單','Use price in a separate fixed order')):'')+
      '<div class="deskInline">'+(!expired?action('Pause',paused?t('恢復','Resume'):t('暫停','Pause')):'')+
      action('Copy',t('另存試算','New copy'))+action('Remove',t('移除','Remove'),'textbtn neg')+'</div>')+'</article>'
}

export function copyMonitor(entry,stocks){
  const {strategy:s,monitor:m}=entry,c=s.conditions,snap=m.current?.snapshot
  const f={...monitorFields(),template:c.kind,assetId:quoteId(c.underlyingId),stocks,source:c.source,
    exchange:equityId(s.assetId)?s.assetId.split(':')[0]:'XNAS',mode:c.mode,period:c.period,threshold:c.threshold,
    direction:c.direction,age:String(c.maxAge/3600000),cooldown:String(c.cooldown/60000),days:String((s.expiresAt-s.createdAt)/day)}
  if(c.kind==='valuation'){
    f.metric=c.metric
    if(snap&&c.source==='manual'){
      Object.assign(f.values,snap.values)
      f.asOf=new Date(snap.asOf).toISOString().slice(0,10)
      if(c.metric==='peer')f.values.peerAsOf=''
    }
  }else Object.assign(f,{basis:c.metric,window:String(c.window)})
  return f
}
