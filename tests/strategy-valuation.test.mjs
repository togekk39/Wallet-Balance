import {test} from 'node:test'
import assert from 'node:assert/strict'
import {gap,day,formulas,valuation,tokenValue,returnPrice,consensusChange,ages,dec,quoteDecimal} from '../app/src/main/assets/strategy-valuation.js'
import {emptyMonitor,refreshMonitor,manualSnapshot,monitorStrategy,checkMonitor} from '../app/src/main/assets/strategy-monitor.js'
import {monitorFields} from '../app/src/main/assets/strategy-monitor-view.js'
import {returnBasis,returnWindow,marketPeriod,performancePct} from '../app/src/main/assets/strategy-returns.js'
import {dividendSnapshot,stockBars,refreshSaved,historySnapshot,feed} from '../app/src/main/assets/strategy-feed.js'
import {applyTick,equityVenue} from '../app/src/main/assets/equities.js'
import {StrategyStore,decodeStore,newEntry,ForegroundCoordinator} from '../app/src/main/assets/strategy-store.js'
import {compile,evaluate,modes,capturePrice} from '../app/src/main/assets/strategy.js'
import {mints} from '../app/src/main/assets/trade-core.js'
const at=Date.parse,now=at('2026-11-27T17:00:00Z'),id='XNAS:NVDA'
const fields={...monitorFields(),template:'valuation',assetId:'stock:NVDA',direction:'below',days:'30',threshold:'20'}
const make=(more={},key='alert')=>monitorStrategy({...fields,...more},now,key)
const rule=make().conditions
const snap=(values,more={})=>({underlyingId:id,source:'test',url:'https://example.test/doc',unit:'perShare',
  currency:'USD',period:'TTM',asOf:now-1000,publishedAt:now-1000,availableAt:now-500,fetchedAt:now,
  expiresAt:now+day,quality:'verified',version:'1',adjustment:'perCurrentShare',values,...more})
const price={assetId:id,usd:'80',asOf:now,source:'Yahoo Finance',closed:false}
const solRule=direction=>make({template:'rolling',assetId:mints[0].id,basis:'d7',mode:'dynamic',
  window:'7',threshold:'5',direction,age:'1'})
const solMarket=(spot,get,time=now)=>({online:true,assets:[],stocks:[],get,cache:{entries:{
  'USD:solana':{time,spotChecked:time,observedAt:time,spotSource:'CoinGecko',series:[[time,spot]]}
}}})
test('P3 uses full provider precision on both sides of a trigger including equality',async t=>{
  t.mock.timers.enable({apis:['Date'],now})
  assert.equal(quoteDecimal(1.23456e-7),'0.000000123456')
  assert.equal(quoteDecimal(1.23456e-15),null)
  const rule=solRule('below')
  const high=solMarket(150,async()=>({prices:[[now-7*day,110.000000000003]]}))
  const monitor=await feed(()=>high,()=>{})(rule)
  assert.equal(monitor.current.target,'104.50000000000285')
  assert.throws(()=>capturePrice(newEntry(rule,now,monitor),{acceptFixed:true,amount:'25',bps:'50',side:'buy'},now,'precise'))
  for(const [direction,historical,target,crossed,safe] of [
    ['below',110.000007,'104.50000665',104.500006,104.500007],
    ['above',110.000002,'115.5000021',115.500003,115.500002]
  ]){
    const s=solRule(direction)
    for(const spot of [crossed,Number(target),safe]){
      const market=solMarket(spot,async()=>({prices:[[now-7*day,historical]]}))
      const m=await feed(()=>market,()=>{})(s)
      assert.equal(m.price.usd,String(spot))
      assert.equal(m.current.target,target)
      const result=evaluate(s.conditions,{assetId:s.assetId,now,basis:m.current.snapshot,price:m.price})
      assert.equal(result.result,spot===safe?'not_matched':'matched')
      const capture=()=>capturePrice(newEntry(s,now,m),{acceptFixed:true,amount:'25',bps:'50',
        side:direction==='below'?'buy':'sell'},now,'fixed')
      if(spot===safe)assert.equal(compile(capture()).orders[0].body.triggerPriceUsd,Number(target))
      else assert.throws(capture)
    }
  }
})
test('stock comparisons require matching venue on chart, stream and early close, including legacy caches',async t=>{
  t.mock.timers.enable({apis:['Date'],now})
  const s=make(),manual={values:{eps:'5'},asOf:now-day}
  const cache={stocks:{NVDA:{time:now,price:70}}}
  let requests=0
  const market={online:true,assets:[],stocks:['stock:NVDA'],cache,get:async()=>{
    requests++
    return {chart:{result:[{meta:{symbol:'NVDA',instrumentType:'EQUITY',exchangeName:'NMS',
      currency:'USD',regularMarketTime:now/1000,regularMarketPrice:80}}]}}
  }}
  const read=()=>feed(()=>market,()=>{})(s,emptyMonitor(),manual)
  const m=await read()
  assert.equal(requests,1)
  assert.equal(m.price.assetId,id)
  assert.equal(cache.stocks.NVDA.exchange,'XNAS')
  assert.equal(m.price.usd,'80')
  const saved={...decodeStore(''),entries:[newEntry(s,now,m)]}
  m.price.assetId='stock:NVDA'
  const restored=decodeStore(JSON.stringify(saved)).entries[0].monitor
  assert.equal(restored.price,null)
  assert.equal(restored.current.target,'100')
  assert.equal(restored.reason,'identity')
  m.price.extra='bad'
  assert.throws(()=>decodeStore(JSON.stringify(saved)))
  for(const code of ['NYQ','NCM',undefined]){
    assert.ok(applyTick(cache,{code:'NVDA',exchangeName:code,time:now,price:81},now))
    assert.equal(cache.stocks.NVDA.exchange,equityVenue(code))
    if(!code)market.get=async()=>({chart:{result:[]}})
    const tick=await read()
    assert.equal(tick.current.target,'100')
    if(code==='NCM')assert.equal(tick.price.assetId,id)
    else assert.equal(tick.price,null)
  }
  const close=at('2026-11-27T18:00:00Z')
  t.mock.timers.setTime(close+60000)
  for(const exchange of ['XNAS','XNYS']){
    cache.stocks.NVDA={price:82,time:close,closed:true,exchange}
    const end=await read()
    if(exchange==='XNAS')assert.equal(end.price.closed,true)
    else assert.deepEqual([end.price,end.reason],[null,'identity'])
  }
})
test('history 429 preserves the provider deadline across refresh and storage, then expires',async t=>{
  t.mock.timers.enable({apis:['Date'],now})
  const s=solRule('below')
  let reads=0
  const market=solMarket(125,async()=>{
    if(++reads===1)throw Object.assign(Error('HTTP 429'),{status:429,retryAfterMs:90000})
    return {prices:[[Date.now()-7*day,110]]}
  })
  const refresh=old=>feed(()=>market,()=>{})(s,old)
  const m=await refresh()
  assert.deepEqual([m.reason,m.retryAt,m.lastAlert],['rate_limit',now+90000,null])
  const saved=decodeStore(JSON.stringify({...decodeStore(''),entries:[newEntry(s,now,m)]}))
  t.mock.timers.setTime(now+50000)
  const blocked=await refresh(saved.entries[0].monitor)
  assert.deepEqual([reads,blocked.reason,blocked.retryAt],[1,'rate_limit',now+90000])
  t.mock.timers.setTime(now+90000)
  market.cache.entries=solMarket(125,null,Date.now()).cache.entries
  const next=await refresh(blocked)
  assert.deepEqual([reads,next.reason,next.retryAt,next.current.target],[2,null,undefined,'104.5'])
})
const scenarios={
  pe:['20',{eps:'5'},'100',{eps:'0'}],
  forward:['20',{eps:'6'},'120',{eps:'-1'}],
  ps:['2',{sales:'7.35'},'14.7',{sales:'-0.1'}],
  pb:['2',{book:'9'},'18',{book:'0'}],
  pfcf:['2',{fcf:'7'},'14',{fcf:'-0.2'}],
  yield:['2.5',{dividend:'2',status:'regular'},'80',{status:'special'}],
  peg:['1.5',{eps:'5',growth:'10',growthBasis:'3y CAGR',growthSource:'analyst'},'75',{growth:'0'}],
  ev:['10',{ebitda:'100',debt:'100',preferred:'50',minority:'25',adjustments:'-25',shares:'10',bridgePeriod:'TTM'},'80',{bridgePeriod:'FY1'}],
  cap:['9007199254740993',{shares:'3'},'3002399751580331',{shares:'0'}],
  consensus:['20',{target:'100',statistic:'median'},'80',{statistic:'unspecified'}],
  dcf:['25',{intrinsic:'120',assumptions:'WACC 8%, growth 3%'},'90',{assumptions:''}],
  historical:['10',{eps:'4',window:'5y',statistic:'median',ratios:'10,12,14,88'},'46.8',{ratios:'10,-2,14'}],
  industry:['10',{eps:'5',ratios:'10,20',sector:'chips',members:'XNAS:AVGO,XNAS:AMD',exclusion:'exclude PE over 100'},'67.5',{members:'XNAS:AVGO,XNAS:AVGO'}],
  peer:['5',{eps:'5',peerId:'XNAS:AMD',peerEps:'3',peerPrice:'60',peerAsOf:String(now)},'95',{peerId:id}]
}
for(const [metric,config] of Object.entries(formulas))test('valuation '+metric+' validates its own denominator, period, units and evidence',()=>{
  const [threshold,values,target,invalid]=scenarios[metric]
  const period=config.periods[0],c={...rule,metric,period,threshold}
  const data=snap(values,{unit:config.unit,period})
  assert.equal(valuation(c,data,now).target,target)
  for(const wrong of [{values:{...values,...invalid}},{unit:'incorrect'},{currency:'EUR'},{period:'wrong'},
    {asOf:now-200*day},{availableAt:now+1},{expiresAt:now},{underlyingId:'XNYS:NVDA'},{adjustment:'pre-split'}]){
    assert.throws(()=>valuation(c,{...data,...wrong},now),JSON.stringify(wrong))
  }
})
test('no TTM / FY1 / NTM substitution, lookahead, negative EPS, invalid yield, or early rounding',()=>{
  for(const eps of ['-1','0','','0.0','1e2',undefined])assert.throws(()=>valuation(rule,snap({eps}),now))
  assert.throws(()=>valuation({...rule,metric:'forward',period:'FY1'},snap({eps:'5'},{period:'NTM'}),now))
  assert.equal(valuation({...rule,metric:'forward',period:'NTM'},snap({eps:'5'},{period:'NTM'}),now).target,'100')
  assert.throws(()=>valuation({...rule,metric:'yield',threshold:'0',period:'annual'},snap({dividend:'1',status:'regular'},{period:'annual'}),now))
  assert.throws(()=>valuation({...rule,metric:'consensus',threshold:'100',period:'12M'},snap({target:'125',statistic:'mean'},{period:'12M'}),now))
  assert.equal(dec('0.1').plus(dec('0.2')).format(),'0.3')
  assert.deepEqual(gap('100','80'),{discount:'20',upside:'25'})
  assert.equal(returnPrice('110','-5'),'104.5')
  assert.equal(performancePct('110','100'),'10')
  const c=snap({target:'100',statistic:'mean'},{period:'12M'}),next={...c,asOf:now,version:'2',values:{...c.values,target:'110'}}
  assert.equal(consensusChange(c,next,now),'10')
  assert.throws(()=>consensusChange(c,{...next,values:{...next.values,statistic:'low'}},now))
})
test('FX, fractional shares, split, inverse, simultaneous premium and freshness are independent of per-share valuation',()=>{
  const base={share:'100',now,limit:'5',price:snap({price:'100'},{currency:'EUR'}),
    token:snap({price:'55',chain:'solana',mint:'stock'}),
    mapping:snap({chain:'solana',mint:'stock',issuer:'issuer',dividend:'reinvested',split:'included',rebasing:'included',sharesPerToken:'0.5'}),
    fx:snap({rate:'1.1'},{unit:'USDPerUnit',currency:'EUR'})}
  assert.equal(tokenValue(base).targetUsd,'55')
  const split=structuredClone(base)
  split.share=split.price.values.price='50'
  split.mapping.values.sharesPerToken='1'
  assert.equal(tokenValue(split).targetUsd,'55')
  const inverse=structuredClone(base)
  inverse.fx.unit='unitsPerUSD'
  inverse.fx.values.rate='2'
  assert.equal(tokenValue(inverse).targetUsd,'25')
  const premium=tokenValue({...base,fx:{...base.fx,values:{rate:'1'}}})
  assert.deepEqual([premium.marketUsd,premium.premium,premium.eligible,premium.reason,premium.share],['50','10',false,'premium','100'])
  for(const key of ['mapping','fx','price','token']){
    const bad=structuredClone(base)
    bad[key].asOf=now-(ages[key]||ages.quote)-1
    assert.equal(tokenValue(bad).reason,'stale')
  }
  assert.equal(tokenValue({...base,price:{...base.price,asOf:now-2000}}).reason,'mapping')
})
test('20 × diluted EPS 5 → 6 is immutable or revised with evidence, never a stock order',()=>{
  for(const mode of ['fixed','dynamic']){
    const s=make({mode,source:'verified'}),first=snap({eps:'5'}),second=snap({eps:'6'},{asOf:now,version:'2'})
    const one=refreshMonitor(s,emptyMonitor(),{basis:first,price},now)
    const two=refreshMonitor(s,one,{basis:second,price},now+1)
    checkMonitor(s,two)
    assert.equal(one.current.target,'100')
    assert.equal(two.current.target,mode==='fixed'?'100':'120')
    assert.equal(two.previous?.target,mode==='fixed'?undefined:'100')
    assert.equal(two.lastAlert,now)
    assert.deepEqual(compile(s).orders,[])
    assert.equal(compile(s).mode,modes.M)
    assert.equal(evaluate(s.conditions,{assetId:id,basis:first,price,now}).result,'matched')
    assert.equal(evaluate(s.conditions,{assetId:id,basis:first,price,now:now+day}).result,'unknown')
    const old=refreshMonitor(s,two,{basis:{...two.current.snapshot,fetchedAt:now+day,expiresAt:now+2*day},price},now+day)
    assert.equal(old.reason,'stale')
    assert.deepEqual(old.current,two.current)
    for(const invalidation of ['correction','material','split','restatement']){
      const bad=refreshMonitor(s,two,{invalidation},now+5)
      assert.equal(refreshMonitor(s,bad,{basis:second,price},now+6).reason,invalidation)
    }
    if(mode==='dynamic')assert.equal(refreshMonitor(s,one,{basis:{...second,asOf:first.asOf},price},now+1).reason,'restatement')
  }
  const input=manualSnapshot(rule,{eps:'5'},now-day,now)
  assert.equal(refreshMonitor(make(),emptyMonitor(),{basis:input,price},now).lastAlert,null)
  assert.throws(()=>make({mode:'dynamic'}))
})
const roll=(basis,extra={})=>make({template:'rolling',basis,age:'1',mode:'dynamic',threshold:'5',...extra}).conditions
test('US first session after holiday, early close, month, DST and seven trading days differ from elapsed hours',()=>{
  const holiday=at('2026-09-08T14:00:00Z')
  assert.equal(marketPeriod('week',holiday,true).start,at('2026-09-08T13:30:00Z'))
  assert.equal(marketPeriod('week',now,true).end,at('2026-11-27T18:00:00Z'))
  assert.equal(marketPeriod('month',now,true).start,at('2026-11-02T14:30:00Z'))
  assert.equal(returnWindow(roll('previous'),now).at,at('2026-11-25T21:00:00Z'))
  assert.equal(returnWindow(roll('sessions'),now).at,at('2026-11-17T21:00:00Z'))
  assert.equal(returnWindow(roll('d7'),now).at,now-7*day)
  assert.throws(()=>returnWindow(roll('h24'),now),/closed/)
  const monday=at('2026-03-09T14:00Z')
  assert.equal(returnWindow(roll('week'),monday).at,at('2026-03-09T13:30Z'))
  assert.equal(returnWindow(roll('previous'),monday).at,at('2026-03-06T21:00Z'))
  assert.throws(()=>returnWindow(roll('d7'),monday),/closed/)
  const utc=marketPeriod('week',now,false)
  assert.equal(utc.start,at('2026-11-23T00:00Z'))
  assert.equal(utc.end,at('2026-11-30T00:00Z'))
})
test('fixed weekly 95 and rolling 104.50, cross-week expiry, missing, duplicate, future or misidentified bars',async()=>{
  const c=roll('week',{mode:'fixed',age:'168'}),d=roll('d7')
  const start=returnWindow(c,now).at
  const data={chart:{result:[{meta:{currency:'USD',symbol:'NVDA',exchangeName:'NMS',exchangeTimezoneName:'America/New_York',
    dataGranularity:'1d',instrumentType:'EQUITY'},timestamp:[start/1000],indicators:{quote:[{open:[100]}]}}]}}
  const read=async()=>data
  const fixed=await historySnapshot(c,{cache:{}},now,()=>true,read)
  const report=evaluate(c,{assetId:id,price,basis:fixed,now})
  assert.equal(report.evidence.target,'95')
  assert.equal(evaluate(c,{assetId:id,price,basis:fixed,now:fixed.expiresAt}).result,'unknown')
  assert.throws(()=>stockBars({...c,underlyingId:'XNAS:AAPL'},data,'1d',now))
  const point={at:now-7*day,price:'110'}
  const observed=returnBasis(d,[point],now)
  assert.equal(returnPrice(observed.price,'-5'),'104.5')
  for(const rows of [[],[point,point],[{...point,at:point.at+1}],[{...point,at:point.at-300001}]]){
    assert.throws(()=>returnBasis(d,rows,now))
  }
  const history=await historySnapshot({...d,underlyingId:mints[0].id,period:'UTC'},
    {cache:{},get:async()=>({prices:[[point.at,110]]})},now,()=>true,(key,read)=>read())
  assert.equal(history.values.price,'110')
  assert.equal(history.publishedAt,null)
  assert.equal(history.asOf,point.at)
})
test('confirmed daily extremes, consecutive closes and exact intraday windows require complete bars',()=>{
  for(const metric of ['high','low','rising','falling','breakout']){
    const c=roll(metric,{window:'3',mode:['high','low'].includes(metric)?'fixed':'dynamic'})
    const rows=returnWindow(c,now).dates.map((end,i)=>({end,close:String(10+i),high:String(20+i),low:String(8+i)}))
    const b=returnBasis(c,rows,now)
    if(metric==='high'||metric==='low')assert.equal(b.price,metric==='high'?'22':'8')
    else{
      const basis=snap({price:b.price,start:String(b.start),closes:b.closes},{period:'US',unit:'price'})
      assert.equal(evaluate(c,{assetId:id,basis,now}).result,metric==='falling'?'not_matched':'matched')
    }
    assert.throws(()=>returnBasis(c,rows.slice(1),now))
  }
  const start=at('2026-11-27T14:30Z'),c=roll('pullback')
  const row={end:start+60000,high:'120'}
  assert.equal(returnBasis(c,[row],row.end).price,'120')
  assert.throws(()=>returnBasis(c,[row],row.end+60000))
})
const summary={status:{rCode:200},data:{assetClass:'STOCKS',symbol:'NVDA',summaryData:{
  Exchange:{value:'NASDAQ-GS'},ExDividendDate:{value:'Nov 4, 2026'},AnnualizedDividend:{value:'$4.00'}}}}
const rows=[11,8,5,2].map(n=>({type:'Cash',currency:'USD',amount:'$1',exOrEffDate:n+'/4/2026',
  declarationDate:n+'/2/2026',paymentDate:n+'/10/2026'}))
const hist={status:{rCode:200},data:{dividends:{rows},annualizedDividend:'4',
  exDividendDate:rows[0].exOrEffDate,dividendPaymentDate:rows[0].paymentDate}}
const div={metric:'yield',period:'annual',threshold:'2',source:'nasdaq',mode:'dynamic'}
test('Nasdaq annualized cash dividend requires a matching exchange, dates, recurring USD history and amount',()=>{
  const c=make(div).conditions
  const s=dividendSnapshot(c,summary,hist,now)
  assert.equal(s.asOf,at('2026-11-02'))
  assert.equal(valuation(c,s,now).target,'200')
  for(const patch of [{type:'Special'},{amount:'$0'},{currency:'EUR'},{declarationDate:'12/1/2026'}]){
    const bad=structuredClone(hist)
    Object.assign(bad.data.dividends.rows[0],patch)
    assert.throws(()=>dividendSnapshot(c,summary,bad,now))
  }
  assert.throws(()=>dividendSnapshot({...c,underlyingId:'XNYS:NVDA'},summary,hist,now))
})
test('foreground merges sources, preserves successful cursors offline and never commits aborted work',async()=>{
  let text='',calls=0
  const store=new StrategyStore(async(op,value)=>{
    if(!value)return text
    assert.equal(JSON.parse(value).revision,decodeStore(text).revision+1)
    text=value
    return 'ok'
  })
  await store.change(await store.read(),list=>{
    for(const name of ['first','second'])list.push(newEntry(make(div,name),now,emptyMonitor()))
  })
  const market={online:true,assets:[],stocks:['stock:NVDA'],cache:{stocks:{NVDA:{time:now,price:80,exchange:'XNAS'}}},
    fundamental:async key=>{calls++;return key.startsWith('summary')?summary:hist}}
  const saved=await refreshSaved(store,()=>market,()=>{},null,()=>now)
  assert.equal(calls,2)
  assert.equal(saved.entries[0].monitor.successful,now)
  assert.equal(saved.entries[1].monitor.current.target,'200')
  market.online=false
  const offline=await refreshSaved(store,()=>market,()=>{},null,()=>now+120000)
  assert.equal(offline.entries[0].monitor.reason,'offline')
  assert.equal(offline.entries[0].monitor.successful,now)
  market.online=true
  const coord=new ForegroundCoordinator()
  market.fundamental=async()=>{coord.setVisible(false);return summary}
  await assert.rejects(coord.run('test',guard=>refreshSaved(store,()=>market,guard,null,()=>now+240000)))
  assert.equal((await store.read()).revision,offline.revision)
})
