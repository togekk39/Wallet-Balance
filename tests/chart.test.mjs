import test from 'node:test'
import assert from 'node:assert/strict'
import {chartWindow, periodStart, plot, scrub, zoomRange, resetRange, panRange, restoreRange, historyPeriod} from '../app/src/main/assets/chart.js'
import {chartHoldings, buildPortfolio} from '../app/src/main/assets/portfolio.js'
import {getQuote, historicalPriceIds} from '../app/src/main/assets/quotes.js'
import {priceTargets} from '../app/src/main/assets/price-router.js'
import {stable} from '../app/src/main/assets/chain.js'

const now=Date.UTC(2026,1,10,12), day=86400000
const lengths={1:1,7:7,30:31,90:92,365:365}

test('a cached day cannot fill the x-axis or masquerade as a year',()=>{
  const series=[[now-day,91],[now-day/2,105],[now,92]]
  const daily=chartWindow(series,1,now)
  const annual=chartWindow(series,365,now)
  assert.equal(daily.low,91)
  assert.equal(daily.high,105)
  assert.equal(daily.partial,false)
  assert.equal(annual.partial,true)
  assert.equal(annual.to-annual.from,365*day)
  assert.deepEqual(annual.points,series)
  assert.match(plot(daily,false),/d="M0,/)
  assert.match(plot(annual,false),/d="M359\.01,/)
  assert.notEqual(plot(daily,false),plot(annual,false))
  assert.equal(chartWindow(series,999,now).from,series[0][0])
})

test('all fixed windows omit stale observations and bound the high and low to that period',()=>{
  const spans=[1,7,30,90,365]
  const series=[...spans].reverse().map(days=>[now-lengths[days]*day,days])
  series.push([now,0.5])
  for(const [i,days] of spans.entries()){
    const range=chartWindow(series,days,now)
    assert.equal(range.points.length,i+2)
    assert.equal(range.high,days)
    assert.equal(range.low,0.5)
    assert.equal(range.to-range.from,lengths[days]*day)
    assert.equal(range.partial,false)
  }
  assert.equal(chartWindow(series,1,now+2*day).points.length,0)
})

test('a single current quote cannot destroy the history of a priced basket or enter its historic value',()=>{
  const solana={tokens:{X:{symbol:'NVDAx',coingecko:'nvidia-xstock'}}}
  const model=buildPortfolio({solana},{solana:{'@native':3,X:2}},[],a=>({
    series:a.stock?[[now-day,100],[now,110]]:[[now,50]]
  }),'USD',now)
  const plot=chartHoldings(model.total,now-day,now)
  assert.equal(model.total.value,370)
  assert.match(plot.subset,/1 \/ 2/)
  assert.deepEqual(plot.series,[[now-day,200],[now,220]])
})

const at=d=>now+d*day
const bars=(start,end=0,price=100)=>Array.from({length:(end-start)*4+1},(_,i)=>[at(start+i/4),price])
function twoAssets(balances,quotes,rows=[]){
  const tokens={A:{symbol:'NVDAx',coingecko:'nvidia-xstock'},B:{symbol:'AAPLx',coingecko:'apple-xstock'}}
  const solana={portfolios:[{name:'pair',tokens}]}
  const market=a=>({series:quotes[a.mint]})
  const stock={requested:true,get:symbol=>{
    const series=quotes[symbol==='NVDA'?'A':'B']
    const [time,price]=series.at(-1)
    return {time,price,series}
  }}
  return buildPortfolio({solana},{solana:balances},rows,market,'USD',now,{},stock)
}
const swap={time:at(-2),signature:'swap',owner:'owner',deltas:{A:-10,B:10}}

test('a sold mint absent from both balance and configuration still funds the other side of a swap',()=>{
  const sold='Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'
  const config={solana:{portfolios:[{name:'current',tokens:{B:{symbol:'B',coingecko:'bravo'}}}]}}
  const cache={entries:{'USD:nvidia-xstock':{series:bars(-30,-2.25)},'USD:bravo':{series:bars(-2)}}}
  const row={...swap,deltas:{[sold]:-10,B:10}}
  const book=buildPortfolio(config,{solana:{B:10}},[row,row],(a,c)=>getQuote(a,c,cache),'USD',now,{}, {requested:false})
  for(const view of [book,book.stockView]){
    assert.equal(view.total.value,1000)
    assert.equal(view.total.partial,false)
    assert.equal(view.total.historyMode,'trades')
    assert.deepEqual(view.total.valueSeries,bars(-30,0,1000))
    assert.deepEqual(chartHoldings(view.total,at(-30),now).series,bars(-30,0,1000))
    assert.equal(chartHoldings(view.total,at(-1),now).subset,'')
    assert(!view.assets.some(a=>a.mint===sold))
    assert(!view.total.positions.some(a=>a.mint===sold))
    assert(!view.portfolios[0].valueSeries.some(([t,v])=>t<at(-2)&&v>0))
  }
})

test('closed positions use historical mint prices only while held, including a sale and repurchase',()=>{
  const events=[[-5,2],[-4,-2],[-3,1],[-2,-1]].map(([d,n])=>({...swap,time:at(d),signature:String(d),deltas:{A:n}}))
  const quote=a=>({series:a.mint==='A'?bars(-6,0,30):a.mint==='@native'?bars(-6,0,10):[]})
  const {total}=buildPortfolio({solana:{}},{solana:{'@native':1}},events,quote,'USD',now)
  assert.equal(total.value,10)
  assert.equal(total.historyMode,'mixed')
  assert.deepEqual(total.valueSeries.filter(([t])=>t%day===now%day).map(([,v])=>v),[10,70,10,40,10,10,10])
  assert.deepEqual(total.assets.map(a=>a.mint),['@native'])
})

test('an old stablecoin payment uses cached prices in the selected currency, not a fixed dollar peg',()=>{
  const cache={entries:{'TWD:usd-coin':{series:[[at(-3),31],[at(-2.5),32]]},'USD:usd-coin':{series:bars(-3,0,1)}}}
  const row={...swap,deltas:{[stable.USDC]:-5}}
  const {total}=buildPortfolio({solana:{}},{solana:{}},[row],(a,c)=>getQuote(a,c,cache),'TWD',now)
  assert.deepEqual(total.valueSeries,[[at(-3),155],[at(-2.5),160],[at(-2),0]])
  assert.equal(total.value,0)
})

test('an earlier window keeps the closed mint when its only in-range quote is still valid',()=>{
  const quote=a=>({series:a.mint==='A'?[[at(-5),5],[at(-4),10]]:bars(-6,0,100)})
  const {total}=buildPortfolio({solana:{}},{solana:{'@native':1}},[{...swap,deltas:{A:-10}}],quote,'USD',now)
  const earlier=chartHoldings(total,at(-4),at(-3))
  assert.equal(earlier.subset,'')
  assert.deepEqual(earlier.series.find(([t])=>t===at(-3)),[at(-3),200])
  assert(!earlier.series.some(([t])=>t===at(-2.25))) // the carry expires after 36 hours
  assert.deepEqual(earlier.series.find(([t])=>t===at(-2)),[at(-2),100])
})

test('cached mint bindings are local, respect exclusions and never add a current price target',()=>{
  const mint='T'.repeat(44)
  const cache={entries:{'USD:custom':{series:bars(-3,0,4)}},
    spots:{['TWD:solana:'+mint]:{chain:'solana',assetId:mint,currency:'TWD',coingecko:'custom'}}}
  const row={...swap,deltas:{[mint]:-5}}
  const run=ids=>buildPortfolio({solana:{}},{solana:{}},[row],(a,c)=>getQuote(a,c,cache),'USD',now,{},null,{},new Map(),ids)
  const held=run(historicalPriceIds(cache))
  assert.equal(held.total.valueSeries[0][1],20)
  assert.equal(held.total.valueSeries.at(-1)[1],0)
  assert.deepEqual(priceTargets(held.assets,true),priceTargets(run().assets,true))
  assert.deepEqual(run(historicalPriceIds(cache,[[mint,null]])).total.valueSeries,[])
  cache.spots['EUR:solana:'+mint]={chain:'solana',assetId:mint,currency:'EUR',coingecko:'other'}
  assert.deepEqual(run(historicalPriceIds(cache)).total.valueSeries,[])
  assert.equal(run(historicalPriceIds(cache,[[mint,'custom']])).total.valueSeries[0][1],20)
})

test('missing balances, incomplete SPL scans, internal moves and post-sale quotes cannot invent a closed position',()=>{
  const row={...swap,deltas:{A:-10}}
  const quote=a=>({series:a.mint==='A'?bars(-3,0,40):[]})
  const run=(holdings,rows=[row],cfg={solana:{}},q=quote)=>buildPortfolio(cfg,holdings,rows,q,'USD',now).total
  assert.deepEqual(run({}).valueSeries,[])
  assert.deepEqual(run({solana:{}},[row],{solana:{},include_spl:false}).valueSeries,[])
  assert.deepEqual(run({solana:{A:null}}).valueSeries,[])
  assert.deepEqual(run({solana:{A:7}}).valueSeries,[])
  assert.deepEqual(run({solana:{}},[row,{...row,owner:'second',deltas:{A:10}}]).valueSeries,[])
  assert.deepEqual(run({solana:{}},[row],{solana:{}},a=>({series:a.mint==='A'?bars(-1):[]})).valueSeries,[])
  const token={symbol:'A',coingecko:'alpha'}
  const configured=rule=>run({solana:{}},[row],{solana:{tokens:{A:rule}}})
  assert.deepEqual(configured({...token,exclude_from_subtotal_and_total:true}).valueSeries,[])
  assert.equal(configured(token).valueSeries[0][1],400)
  assert.equal(run({solana:{A:0}}).valueSeries[0][1],400)
})

test('a slightly later start keeps the large holding and uses the first common quote',()=>{
  const {total}=twoAssets({A:1,B:10},{A:bars(-30),B:bars(-29.5)})
  const view=chartHoldings(total,at(-30),now)
  assert.equal(view.subset,'')
  assert.deepEqual(view.series[0],[at(-29.5),1100])
  assert.deepEqual(view.series.at(-1),[now,total.value])
})

test('a delayed token quote still covers the end while it remains valid',()=>{
  const {total}=twoAssets({A:1,B:10},{A:bars(-1),B:bars(-1,-.25)})
  const view=chartHoldings(total,at(-1),now)
  assert.equal(view.subset,'')
  assert.deepEqual(view.series.at(-1),[now,1100])
})

test('a swap needs prices only while each side is held, including before its first quote and after its sale',()=>{
  const book=twoAssets({A:0,B:10},{A:bars(-30,-2),B:bars(-2.25)},[swap])
  for(const model of [book,book.stockView])for(const item of [model.total,model.portfolios[0]]){
    const view=chartHoldings(item,at(-30),now)
    assert.equal(view.subset,'')
    assert.equal(item.value,1000)
    assert.deepEqual(view.series,bars(-30,0,1000))
  }
})

test('buying into a quote outage invalidates the old zero until a new price arrives',()=>{
  const book=twoAssets({A:0,B:10},{A:bars(-30),B:[...bars(-30,-7),...bars(-1)]},[swap])
  for(const model of [book,book.stockView]){
    const expected=[...bars(-30,-2.25,1000),...bars(-1,0,1000)]
    assert.deepEqual(model.total.valueSeries,expected)
    const view=chartHoldings(model.total,at(-30),now)
    assert.equal(view.subset,'')
    assert.deepEqual(view.series,expected)
    const range=chartWindow(view.series,7,now,0,false,(from,to)=>chartHoldings(model.total,from,to))
    const line=plot(range).match(/<path d="([^"]+)" stroke="#1570ff"/)[1]
    assert.equal(line.split('M').length-1,2)
    assert(range.partial)
  }
})

test('a long history for a position sold before the window cannot replace a live holding with a zero line',()=>{
  const {total}=twoAssets({A:0,B:10},{A:bars(-40),B:bars(-10)},
    [{...swap,time:at(-35),deltas:{A:-10}}])
  const view=chartHoldings(total,at(-30),now)
  assert.equal(view.subset,'')
  assert.deepEqual(view.series,bars(-10,0,1000))
})

test('missing all quotes for either side of a tracked swap does not make the other side a deposit or withdrawal',()=>{
  const solana={tokens:{A:{symbol:'A',coingecko:'alpha'},B:{symbol:'B',coingecko:'bravo'}}}
  for(const quoted of ['A','B']){
    const {total}=buildPortfolio({solana},{solana:{A:0,B:10}},[swap],
      a=>({series:a.mint===quoted?bars(-30):[]}),'USD',now)
    const view=chartHoldings(total,at(-30),now)
    assert.deepEqual(view.series,quoted==='A'?bars(-30,-2.25,1000):bars(-2,0,1000))
  }
})

test('a nonzero opening quantity or an unreconciled journal never gets a free zero before its first quote',()=>{
  const series={A:bars(-30),B:bars(-2.25)}
  for(const qty of [11,9]){
    const {total}=twoAssets({A:0,B:qty},series,[swap])
    assert.deepEqual(chartHoldings(total,at(-30),now).series,total.valueSeries)
    assert(total.valueSeries.every(([t])=>t>=at(qty===11?-2.25:-2)))
    assert.deepEqual(total.valueSeries.at(-1),[now,qty*100])
  }
})

test('a real transfer and a sharp price move remain visible, with the latest total in sync',()=>{
  const {total}=twoAssets({A:1,B:10},{A:bars(-3),B:[[at(-2.5),100],[at(-1),500],[now,100]]},
    [{...swap,deltas:{B:10}}])
  const {series,subset}=chartHoldings(total,at(-3),now)
  assert.equal(subset,'')
  assert.deepEqual(series.filter(([t])=>t%day===now%day),[
    [at(-3),100],[at(-2),1100],[at(-1),5100],[now,total.value]
  ])
})

test('panning past a purchase updates coverage even when the priced subset stays the same',()=>{
  const tokens={A:{symbol:'A',coingecko:'alpha'},B:{symbol:'B',coingecko:'bravo'},C:{symbol:'C',coingecko:'charlie'}}
  const quotes={A:bars(-20),B:bars(-2),C:[[now,100]]}
  const {total}=buildPortfolio({solana:{tokens}},{solana:{A:1,B:1,C:1}},
    [{...swap,time:at(-8),deltas:{C:1}}],a=>({series:quotes[a.mint]}),'USD',now)
  const earlier=chartHoldings(total,at(-18),at(-10))
  const later=chartHoldings(total,at(-7),now)
  assert.equal(earlier.count,'1 / 2')
  assert.equal(later.count,'1 / 3')
  assert.equal(earlier.series,later.series)
})

test('mixed stock and crypto charts keep the last trade over a market holiday, but not an expired price',()=>{
  const friday=Date.UTC(2026,11,18,21), tuesday=friday+4*day
  const config={solana:{tokens:{X:{symbol:'NVDAx',coingecko:'nvidia-xstock'}}}}
  const coins=Array.from({length:25},(_,i)=>[friday+(i-4)*day/4,10+i])
  const series=[[friday-day,80],[friday,100],[tuesday,120]]
  const model=buildPortfolio(config,{solana:{'@native':1,X:2}},[],a=>({series:a.stock?series:coins}),
    'EUR',tuesday+day,{}, {requested:true,get:()=>({price:120,time:tuesday,series})})
  const all=model.stockView.total
  const weekend=chartHoldings(all,friday+day,friday+2*day)
  assert.equal(weekend.subset,'')
  assert.deepEqual(weekend.series.find(([t])=>t===friday+2*day),[friday+2*day,222])
  assert.equal(chartHoldings(all,friday-day,tuesday).subset,'')
  assert(!model.total.valueSeries.some(([t])=>t===friday+2*day))
  const expired=buildPortfolio(config,{solana:{'@native':1,X:2}},[],()=>({series:coins}),
    'EUR',tuesday+day,{}, {requested:true,get:()=>({price:100,time:friday,series:series.slice(0,2)})})
  assert(!expired.stockView.total.valueSeries.some(([t])=>t>tuesday))
})

// Exercise the actual input handlers with a fixed 374 px strip. The final
// 14 px contain the endpoint halo rather than another slice of market time.
function fixture(t,days=1){
  const points=[[now-day,11],[now-day/2,20],[now,13]]
  const range=chartWindow(points,days,now)
  const attrs={},samples=[]
  const marker={style:{setProperty(k,v){this[k]=v}},classList:{toggle(){}},setAttribute(){}}
  const chart={
    querySelector:()=>marker,setAttribute:(key,value)=>{attrs[key]=String(value)},
    getBoundingClientRect:()=>({left:12,width:374}),setPointerCapture(){}
  }
  const save=globalThis.document
  globalThis.document={getElementById:()=>chart,querySelector:()=>({textContent:'••••'})}
  t.after(()=>{if(save)globalThis.document=save;else delete globalThis.document})
  scrub(range,p=>samples.push(p),false)
  const pointer=(x,y=0,id=1)=>({clientX:x+12,clientY:y,pointerId:id,pointerType:'touch',button:0})
  return {chart,samples,marker,points,pointer,range,attrs}
}

test('scrubbing picks the last true observation over the endpoint halo, keeps gaps blank and resets on release',t=>{
  const {chart,samples,marker,points,pointer}=fixture(t,365)
  chart.onpointerdown(pointer(100))
  assert.deepEqual(samples,[])
  chart.onpointermove(pointer(374))
  assert.deepEqual(samples,[points[2]])
  assert.equal(marker.hidden,false)
  assert.match(marker.textContent,/^\d{4}\/\d+\/\d+ \d\d:\d\d$/)
  chart.onpointermove(pointer(410))
  assert.equal(samples.length,1)
  chart.onpointerup(pointer(410))
  assert.equal(marker.hidden,true)
  assert.equal(samples.at(-1),null)
})

test('a portfolio preset separates the current total from stale history without filling the gap or moving the last quote',t=>{
  const {chart,marker,points,pointer,attrs}=fixture(t)
  const series=points.slice(0,2)
  const preset=chartWindow(series,1,now,0,false,()=>({series}))
  const samples=[]
  function show(point,missing){
    samples.push(missing?'missing':point)
    if(point)return {caption:'部分持倉 ••••'}
  }
  scrub(preset,show,false)
  assert.match(plot(preset),/data-points="2".*aria-valuemax="2"/s)
  chart.onpointerdown(pointer(180))
  assert.deepEqual(samples.at(-1),series[1])
  assert.match(attrs['aria-valuetext'],/部分持倉 ••••$/)
  chart.onpointermove(pointer(300))
  assert.equal(samples.at(-1),'missing')
  chart.onpointermove(pointer(360))
  assert.equal(samples.at(-1),null)
  assert.equal(marker.hidden,false)
  assert.equal(attrs['aria-valuenow'],'2')
  assert.match(attrs['aria-valuetext'],/ · ••••$/)
  chart.onpointerup(pointer(374))
  assert.equal(marker.hidden,true)
  const key=key=>chart.onkeydown({key,preventDefault(){}})
  key('ArrowLeft')
  assert.deepEqual(samples.at(-1),series[1])
  key('End')
  assert.equal(samples.at(-1),null)
  assert.deepEqual(preset.points,series)
  assert.equal(preset.high,20)

  const past=restoreRange(preset,now-day,now-day/2)
  scrub(past,show,false)
  assert.match(plot(past),/aria-valuemax="1"/)
  chart.onpointerdown(pointer(374))
  assert.deepEqual(samples.at(-1),series[1])
})

test('vertical drags stop scrubbing, horizontal drags ignore later vertical drift and unrelated pointers',t=>{
  const {chart,samples,pointer,points}=fixture(t)
  chart.onpointerdown(pointer(0))
  chart.onpointermove(pointer(1,30))
  chart.onpointermove(pointer(180,40))
  assert.deepEqual(samples,[points[0],null])
  chart.onpointerdown(pointer(0))
  chart.onpointermove(pointer(18,1))
  chart.onpointermove(pointer(180,250))
  chart.onpointermove(pointer(360,200,2))
  assert.deepEqual(samples.at(-1),points[1])
  chart.onpointercancel(pointer(180))
  assert.equal(samples.at(-1),null)
})

test('keyboard steps through exact observations, reading only the visible masked label and restoring on blur',t=>{
  const {chart,samples,points,attrs,range}=fixture(t)
  assert.match(plot(range,false),/role="slider"/)
  const key=key=>chart.onkeydown({key,preventDefault(){}})
  key('ArrowLeft')
  assert.equal(attrs['aria-valuenow'],'1')
  assert.match(attrs['aria-valuetext'],/ · ••••$/)
  key('Home')
  key('ArrowLeft')
  key('End')
  chart.onblur()
  assert.deepEqual(samples,[points[1],points[0],points[2],null])
  assert.equal(attrs['aria-valuenow'],'2')
})

const dense=chartWindow(Array.from({length:25},(_,i)=>[now-day+i*day/24,i]),1,now)
const archive=Array.from({length:401},(_,i)=>[now-(400-i)*day,400-i])
test('presets select the initial viewport without limiting panning or zoom-out',()=>{
  for(const days of [1,7,30,90,365]){
    const preset=chartWindow([...archive,[now+day,777]],days,now)
    const earlier=panRange(preset,-1)
    const duration=lengths[days],oldest=Math.min(400,duration*2)
    assert.equal(earlier.from,now-oldest*day)
    assert.equal(earlier.to-earlier.from,duration*day)
    assert.equal(earlier.low,oldest-duration)
    assert.equal(earlier.high,oldest)
    assert.equal(panRange(earlier,10),preset)
    assert.equal(resetRange(earlier),preset)
    const wider=zoomRange(preset,.5)
    assert.equal(wider.from,now-oldest*day)
    assert.equal(wider.to,now)
    assert.deepEqual(wider.points,archive.slice(-oldest-1))
    const all=zoomRange(wider,.001)
    assert.deepEqual(all.points,archive)
    assert.equal(all.high,400)
    assert.equal(zoomRange(all,.5),all)
    assert.equal(resetRange(all),preset)
  }
})

test('a magnified chart moves past the starting day, retaining absolute times across updates',()=>{
  const hourly=Array.from({length:241},(_,i)=>[now-(240-i)*day/24,i])
  const preset=chartWindow(hourly,1,now)
  const shifted=panRange(zoomRange(preset,4),-8)
  assert(shifted.to<preset.from)
  assert.equal(shifted.to-shifted.from,day/4)
  assert.equal(shifted.points.length,7)
  assert.equal(shifted.points[0],hourly[177])
  const expanded=zoomRange(shifted,.25)
  assert.equal(expanded.to-expanded.from,day)
  assert.equal(expanded.to,now-2*day)
  const next=chartWindow([...hourly,[now+300000,999]],1,now+300000)
  const restored=restoreRange(next,expanded.from,expanded.to)
  assert.deepEqual(restored.points,expanded.points)
  assert.equal(resetRange(restored),next)
  assert.equal(panRange(restored,100),next)
})

test('a missing interval can be navigated before data arrives, without fabricated observations',()=>{
  const preset=chartWindow(dense.points,1,now,365)
  const prev=panRange(preset,-2)
  assert.equal(historyPeriod(prev),7)
  assert.deepEqual(prev.points,[])
  assert.equal(prev.high,null)
  assert.equal(prev.low,null)
  assert.doesNotMatch(plot(prev,false),/NaN|undefined|Infinity/)
  assert.equal(zoomRange(prev,2),prev)
  const earlier=panRange(prev,-10)
  assert.equal(historyPeriod(earlier),30)
  assert.equal(historyPeriod(panRange(prev,-45)),90)
  const first=panRange(prev,-1000)
  assert.equal(first.from,now-365*day)
  assert.equal(historyPeriod(first),365)
  const filled=restoreRange(chartWindow(archive,1,now,365),prev.from,prev.to)
  assert.deepEqual(filled.points,archive.slice(-4,-2))
  assert.equal(zoomRange(preset,.001).from,now-365*day)
  assert.equal(panRange(dense,-2),dense)
  assert.equal(zoomRange(dense,.5),dense)
})

test('gestures start from a preset and only settle once, keyboard and reset share the same domain',t=>{
  const {chart,pointer}=fixture(t)
  const preset=chartWindow(archive,7,now)
  let active=preset,ends=0
  scrub(active,()=>{},false,next=>{active=next},()=>ends++)
  const input=(event,x,timeStamp)=>chart['on'+event]({...pointer(x),timeStamp,type:event})
  input('pointerdown',30,50)
  input('pointermove',90,80)
  input('pointermove',210,140)
  assert.equal(active.from,preset.from-3.5*day)
  assert.equal(ends,0)
  input('pointerup',210,160)
  assert.equal(ends,1)
  const key=(key,shiftKey=false)=>chart.onkeydown({key,shiftKey,preventDefault(){}})
  key('0')
  assert.equal(active,preset)
  key('ArrowLeft',true)
  assert.equal(active.from,preset.from-3.5*day)
  key('-')
  assert.equal(active.from,preset.from-day*7)
  assert.equal(active.to,now)
  key('0')
  assert.equal(active,preset)
})

test('right always moves to earlier prices even after a left swipe at the live edge',t=>{
  const {chart,pointer}=fixture(t)
  const preset=chartWindow(archive,7,now)
  let view=preset
  const apply=scrub(preset,()=>{},false,next=>{view=next})
  const drag=(x,to)=>{
    chart.onpointerdown({...pointer(x),timeStamp:20})
    chart.onpointermove({...pointer(to),timeStamp:60})
    chart.onpointerup({...pointer(to),timeStamp:80,type:'pointerup'})
  }
  drag(270,90)
  assert.equal(view,preset)
  drag(90,180)
  assert.equal(view.from,preset.from-7*day/4)
  drag(180,135)
  assert.equal(view.from,preset.from-7*day/8)
  drag(180,45)
  assert.equal(view,preset)
  apply(zoomRange(view,2))
  const zoomed=view
  drag(45,135)
  assert.equal(view.from,zoomed.from-7*day/8)
  drag(135,45)
  assert.equal(view.from,zoomed.from)
  apply(resetRange(view))
  drag(100,190)
  assert.equal(view.from,preset.from-7*day/4)
})

test('reversing at either time boundary moves at once without lifting or retracing excess drag',t=>{
  const {chart,pointer,marker}=fixture(t)
  const preset=chartWindow(archive.slice(-3),1,now)
  let view=preset
  scrub(preset,()=>{},false,next=>{view=next})
  const move=x=>chart.onpointermove({...pointer(x),timeStamp:120})
  chart.onpointerdown({...pointer(200),timeStamp:100})
  move(90)
  assert.equal(view,preset)
  assert.match(marker.textContent,/最新/)
  move(126)
  assert.equal(view.from,preset.from-day/10)
  move(500)
  assert.equal(view.from,now-2*day)
  assert.match(marker.textContent,/最早/)
  move(464)
  assert.equal(view.from,now-2*day+day/10)
  move(0)
  assert.equal(view,preset)
  chart.onpointercancel(pointer(0))
  assert(marker.hidden)
})

test('zoom keeps its anchor, recomputes extremes, and resets to the original observations',()=>{
  const zoom=zoomRange(dense,2,.25)
  assert.equal(zoom.from,dense.from+day/8)
  assert.equal(zoom.to,dense.to-day*3/8)
  assert.deepEqual(zoom.points,dense.points.slice(3,16))
  assert.equal(zoom.low,3)
  assert.equal(zoom.high,15)
  assert.equal(zoom.points[0],dense.points[3])
  const closer=zoomRange(zoom,2)
  assert.equal(resetRange(closer),dense)
  assert.equal(zoomRange(closer,.01),dense)
  assert.equal(zoomRange(zoom,0),zoom)
  assert.equal(zoomRange(zoom,NaN),zoom)
  assert.equal(zoomRange(zoom,2,0).from,zoom.from)
  assert.equal(zoomRange(zoom,2,1).to,zoom.to)
})

test('panning preserves scale at both boundaries and cannot extend a sparse time axis',()=>{
  const zoom=zoomRange(dense,4)
  const next=panRange(zoom,.5)
  assert.equal(next.from,zoom.from+day/8)
  assert.equal(next.to,zoom.to+day/8)
  assert.equal(panRange(next,100).to,dense.to)
  assert.equal(panRange(next,-100).from,dense.from)
  const sparse=chartWindow(dense.points.slice(20),365,now)
  const small=zoomRange(sparse,100000,0)
  assert.equal(small.points.length,2)
  assert.equal(small.low,20)
  assert.equal(small.high,21)
  assert.equal(zoomRange(small,2),small)
  assert.equal(panRange(small,-1000),small)
  assert.equal(resetRange(small),sparse)
})

test('pinch, horizontal pan, long press and double tap use the same chart and preserve vertical scroll',t=>{
  const {chart,pointer,samples}=fixture(t)
  let view=dense,prevented=0
  scrub(view,p=>samples.push(p),false,next=>{view=next})
  const touch=(...xs)=>({touches:xs.map(x=>pointer(x)),cancelable:true,preventDefault(){prevented++}})
  chart.ontouchstart(touch(80))
  chart.ontouchmove(touch(82))
  assert.equal(prevented,0)
  chart.ontouchstart(touch(120,240))
  chart.ontouchmove(touch(60,300))
  assert.equal(prevented,2)
  assert.equal(view.to-view.from,day/2)
  chart.ontouchend(touch())
  const input=(event,x,timeStamp)=>chart['on'+event]({...pointer(x),timeStamp,type:event})
  input('pointerdown',180,100)
  input('pointermove',90,160)
  input('pointerup',90,200)
  assert.equal(view.from,dense.from+3*day/8)
  const moved=view
  input('pointerdown',180,300)
  input('pointermove',360,610)
  assert.equal(view,moved)
  assert.deepEqual(samples.at(-1),view.points.at(-1))
  input('pointerup',360,620)
  const doubleTap=time=>{
    input('pointerdown',180,time)
    input('pointerup',180,time+40)
    input('pointerdown',180,time+120)
    input('pointerup',180,time+160)
  }
  doubleTap(800)
  assert.equal(view,dense)
  doubleTap(1100)
  assert.equal(view.to-view.from,day/2)
})

test('all rolling presets carry the actual quote just before the start, not the first quote today',()=>{
  const days=[1,7,30,90,365]
  const values=[...days].reverse().map(d=>[now-lengths[d]*day-5000,d]).concat([[now-day/2,11],[now,15]])
  for(const d of days){
    const view=chartWindow(values,d,now)
    assert.equal(view.from,now-lengths[d]*day)
    assert(view.carry&&!view.partial)
    assert.deepEqual(view.points[0],[view.from-5000,d])
    assert.match(plot(view),/d="M0,/)
  }
  const exact=chartWindow([[now-day-1,10],[now-day,11],[now,17]],1,now)
  assert.equal(exact.carry,false)
  assert.equal(exact.low,11)
  const gap=chartWindow([[now-3*day,10],[now-day/2,11],[now,17]],1,now)
  assert(gap.partial&&gap.lateStart&&!gap.carry)
  assert.equal(gap.low,11)
  const closed=chartWindow([[now-3*day,10],[now-day/2,11],[now,17]],1,now,365,true)
  assert(closed.carry&&!closed.partial)
  assert.deepEqual(restoreRange(closed,now-day*2.3,now-day*1.3).points,[])
})

test('a late holding with multiple quotes today cannot shorten the entire history of a portfolio',()=>{
  const solana={tokens:{X:{symbol:'NVDAx',coingecko:'nvidia-xstock'}}}
  for(const d of [1,7,30,90,365]){
    const start=now-d*day
    const model=buildPortfolio({solana},{solana:{'@native':3,X:2}},[],a=>({
      series:a.stock?[[start-1000,100],[now-day/3,106],[now,110]]:
        [[now-day/2,48],[now-day/4,49],[now,50]]
    }),'USD',now)
    const view=chartHoldings(model.total,start,now)
    assert.equal(model.total.value,370)
    assert.match(view.subset,/1 \/ 2/)
    assert.deepEqual(view.series,[[start-1000,200],[now-day/3,212],[now,220]])
  }
})

test('calendar presets clamp to a valid local date and preserve time even in leap years',()=>{
  const local=(year,month,d)=>new Date(year,month-1,d,14,35,27,125).getTime()
  for(const [at,preset,start] of [
    [local(2024,3,31),30,local(2024,2,29)],
    [local(2025,3,31),30,local(2025,2,28)],
    [local(2026,1,31),30,local(2025,12,31)],
    [local(2026,5,31),90,local(2026,2,28)],
    [local(2024,2,29),365,local(2023,2,28)],
    [local(2024,12,16),365,local(2023,12,16)]
  ]){
    const range=chartWindow([[start,21],[at-3600000,22]],preset,at)
    assert.equal(periodStart(preset,at),start)
    assert.deepEqual([range.from,range.to],[start,at])
  }
})
test('all ends now, never at the last cached quote, and does not fabricate a current value',()=>{
  const prices=[[now-31*day,11],[now-3*day,12]]
  const all=chartWindow([...prices,[now+1,13]],999,now)
  assert.deepEqual([all.from,all.to],[now-31*day,now])
  assert.deepEqual(all.points,prices)
})

test('pan chooses a constant subset at both visible boundaries even without a network reply',()=>{
  const portfolio={tokens:{X:{symbol:'NVDAx',coingecko:'nvidia-xstock'}}}
  const config={solana:{portfolios:[portfolio]}}
  const points=(d,p)=>Array.from({length:d*24+1},(_,i)=>[now-(d*24-i)*3600000,p])
  const model=buildPortfolio(config,{solana:{'@native':2,X:3}},[],a=>({
    series:a.stock?points(95,50):points(32,10)
  }),'USD',now)
  const home=model.total
  const holdings=(from,to)=>chartHoldings(home,from,to)
  const base=chartWindow(home.valueSeries,30,now,365,false,holdings)
  const wider=zoomRange(base,.5)
  const past=panRange(wider,-.5)
  assert.equal(base.high,170)
  assert.match(past.timeline.subset,/1 \/ 2/)
  assert.equal(past.points[0][0],past.from)
  assert.equal(past.points.at(-1)[0],past.to)
  assert.equal(past.points.length,62*24+1)
  assert(past.points.every(([,v])=>v===150))
  assert.equal(restoreRange(past,now-20*day,now-10*day).high,170)
  assert.equal(resetRange(past).high,170)
  assert.equal(home.value,170)
})
test('a stale isolated point cannot hide another holding’s continuous prices',()=>{
  const series=Array.from({length:151},(_,i)=>[now-(150-i)*day/5,10])
  const model=buildPortfolio({solana:{tokens:{X:{symbol:'NVDAx',coingecko:'nvidia-xstock'}}}},
    {solana:{'@native':4,X:2}},[],a=>({series:a.stock?series:[series[0],...series.slice(-4)]}),'USD',now)
  const actual=chartHoldings(model.total,now-30*day,now)
  assert.match(actual.subset,/1 \/ 2/)
  assert.deepEqual(actual.series,series.map(([time])=>[time,20]))
  assert.equal(model.total.value,60)
})
