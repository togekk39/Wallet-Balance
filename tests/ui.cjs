/* Browser smoke suite. All requests are intercepted, no real wallet data. */
const {chromium}=require('playwright')
const batchReply=require('./evm-batch.cjs')
const path=require('path'),fs=require('fs'),assert=require('node:assert/strict')
const root=path.join(__dirname,'..')
const text=p=>fs.readFileSync(path.join(root,p),'utf-8')
const store={},records=[]
const consent={}
let evmReply,balancesReply,indexReply,bulletinReply,ordersReply,bookReply,poolReply,stockTokenReply
const owner='A'.repeat(44), mint='M'.repeat(44),sig='B'.repeat(88)
let batch=null,directoryData="",marketReply=null
let picker='',saved='',now=Date.now(),calls=0,photo=process.env.SCREENS
async function run(){
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined})
 const p=await browser.newPage({viewport:{width:400,height:860},isMobile:true,hasTouch:true,locale:'zh-TW',reducedMotion:'reduce',deviceScaleFactor:2})
 try {
 p.setDefaultTimeout(3800)
 const errors=[]
 p.on('pageerror',e=>{errors.push(e.message);console.log(e.message)})
 p.on('console',msg=>{if(msg.type()==='error')console.log(msg.text())})
 const assets=r=>{
   let url=new URL(r.request().url())
   if(url.origin!=='https://appassets.androidplatform.net')throw Error('external request: '+url)
   const file=path.join(root,'app/src/main/assets',url.pathname)
   return fs.existsSync(file)?r.fulfill({path:file}):r.abort()
 }
 await p.route('**/*',assets)
 const intervalReply=url=>{
   const request=new URL(url),params=request.searchParams
   assert.equal(request.hostname,'api.coingecko.com')
   assert.deepEqual([...params.keys()],['vs_currency','from','to'])
   const from=+params.get('from')*1000,to=+params.get('to')*1000
   assert(from<to&&to-from<=365*86400000)
   const step=to-from>90*86400000?86400000:3600000
   return {prices:Array.from({length:1+Math.floor((to-from)/step)},(_,i)=>[from+i*step,88+i*.012+Math.sin(i/7)])}
 }
 const native=async(op,v)=>{
   records.push([op,v])
   if(['solanaListen','ethereumListen','arbitrumListen','tiaListen','seiListen','osmosisListen'].includes(op))return v?'ok':''
   if(op==='stockTokens'||op==='stockTokenRoute')return stockTokenReply?stockTokenReply(op,v):'[]'
   if(op==='stockRoutes'){
     if(v)store.stockRoutes=v
     return store.stockRoutes||''
   }
   if(op==='compareKey'){
     if(v)consent.compareKey=v==='delete'?'no':'yes'
     return consent.compareKey||'no'
   }
   if(op==='indexAccess'||op==='bulletinAccess'||op==='stockNewsAccess'){
     if(v)consent[op]=v
     return consent[op]||'no'
   }
   if(op==='indexPrice'){
     assert.equal(consent.indexAccess,'yes')
     return JSON.stringify(indexReply(v))
   }
   if(op==='bulletin'){
     assert.equal(consent[v.startsWith('stock:')?'stockNewsAccess':'bulletinAccess'],'yes')
     return bulletinReply(v)
   }
   if(op==='openPublic')return ''
   if(op==='evmTokens'){
     const reply=evmReply?evmReply(JSON.parse(v)):{items:[],next_page_params:null}
     return reply.status?reply:JSON.stringify(reply)
   }
   if(op==='evmTransfers')return {reply:JSON.stringify({id:1,result:[]}),transport:{via:'WSS'}}
   if(op==='evmBalances')return JSON.stringify(balancesReply(JSON.parse(v)))
   if(op==='orders')return JSON.stringify(ordersReply(v))
   if(op==='poolDepth'){
     const grant=records.findLast(([name])=>name==='allow')[1]
     assert.equal(JSON.parse(grant).poolDepth,true)
     assert(!v.includes(owner))
     const reply=poolReply?await poolReply(v):v.startsWith('coin:')?{id:v.slice(5),platforms:{}}:[]
     return reply.status?reply:JSON.stringify(reply)
   }
   if(op==='orderBook'){
     const grant=records.findLast(([name])=>name==='allow')[1]
     assert.equal(JSON.parse(grant).orderBooks,true)
     if(v.startsWith('osmo:'))assert.equal(JSON.parse(grant).osmosisBooks,true)
     const reply=await bookReply(v)
     return reply.status?reply:JSON.stringify(reply)
   }
   if(op==='solanaDirectory')return directoryData
   if(op==='read')return store[v]||''
   if(op==='pick')return picker
   if(op==='prices'||op==='profile')store[op]=v
   if(op==='clear') for(let k of Object.keys(store))delete store[k]
   if(op==='export')saved=v
   if(op==='folder')return 'local'
   if(op==='list')return JSON.stringify([{key:'sample',stamp:'20251009',name:'sample.csv'}])
   if(op==='file')return text('examples/trades/01-buy.csv')
   if(op==='closedPrice'){
     const scope=JSON.parse(records.findLast(([name])=>name==='allow')[1])
     assert(scope.historyMints.length&&!v.includes(owner)&&!v.includes(sig))
     assert(!scope.assets)
     return JSON.stringify(await marketReply(v))
   }
   if(op==='price'){
     assert(!v.includes(owner)&&!v.includes(mint))
     if(marketReply){
       const reply=await marketReply(v)
       return reply?.status===429?reply:JSON.stringify(reply)
     }
     if(v.includes('market_chart/range?'))return JSON.stringify(intervalReply(v))
     const days=Number(new URL(v).searchParams.get('days'))
     const steps=days===90?90*24:100
     const prices=Array.from({length:steps+1},(_,i)=>[now-(steps-i)*86400000*days/steps,100+i*10/steps])
     return JSON.stringify(v.includes('market_chart')?{prices}:{'nvidia-xstock':{usd:110},solana:{usd:110}})
   }
   if(op==='query'){
     const {body,url}=JSON.parse(v)
     if(batch)return batch(url,body)
     assert.equal(url,'https://node.test/')
     const {method,params}=JSON.parse(body)
     let result
     if(method==='getBalance')result={value:3500000000}
     else if(method==='getTokenAccountsByOwner')result={value:params[1].programId.startsWith('Tokenkeg')?[{pubkey:'Y'.repeat(44),account:{data:{parsed:{info:{owner,mint,tokenAmount:{amount:'2000000',decimals:6}}}}}}]:[]}
     else if(method==='getSignaturesForAddress')result=params[1].until?[]:[{signature:sig,blockTime:1700000000,slot:1,err:null}]
     else if(method==='getTransaction'){calls++;result={blockTime:1700000000,slot:1,transaction:{signatures:[sig]},meta:{err:null,preTokenBalances:[],postTokenBalances:[{owner,mint,accountIndex:1,uiTokenAmount:{amount:'2000000',decimals:6}}]}}}
     else throw Error('Unexpected RPC')
     return JSON.stringify({result})
   }
   return ''
 }
 // Model the Android main-looper session and run the actual service modules
 // on a separate page. The screen can be destroyed while the worker continues.
 const worker=await browser.newPage()
 worker.on('pageerror',e=>errors.push(e.message))
 await worker.route('**/*',assets)
 let session,watcher,restoreListener,display,last,failWorker=false,serial=0,visible=true
 const publish=changes=>{
   Object.assign(session,changes,{token:String(++serial),updated:Date.now()})
   const report=JSON.parse(session.plan)
   for(const job of report.jobs)for(const key of ['scope','accounts','activeHost','endpoint','backups','review','tradeSignatures'])delete job[key]
   last={...session,plan:JSON.stringify(report)}
   if(watcher){watcher(JSON.stringify(session));watcher=null}
 }
 const pause=async()=>{
   publish({paused:true})
   await worker.evaluate(()=>window.pauseSync())
 }
 await worker.exposeFunction('workerEvent',(plan,done,waiting,finished,reason)=>{
   if(!plan)return publish({failed:true,finished:true,reason})
   publish({plan,done,waiting,finished})
 })
 await worker.exposeFunction('workerCall',async(op,value)=>{
   if(op==='plan')return session.plan
   if(op==='read')return failWorker?'{':store.profile
   if(op==='delay'){
     await new Promise(resolve=>setTimeout(resolve,Number(value)))
     return ''
   }
   if(op==='profile'&&display){
     const patch=display
     display=null
     await native(op,JSON.stringify({...JSON.parse(value),...patch}))
     return JSON.stringify(patch)
   }
   assert(['profile','node','query','orders','evmTokens','evmBalances','evmTransfers','solanaDirectory'].includes(op))
   return native(op,value)
 })
 const cosmosDefaults={tia:'wss://celestia-rpc.polkachu.com/websocket',sei:'wss://rpc.sei-apis.com/websocket',osmosis:'wss://rpc.osmosis.zone/websocket'}
 await worker.addInitScript(defaults=>{
   window.Luma={
     cosmosEndpoint:chain=>defaults[chain]||'',
     post:async(id,op,v)=>{
       const data=await window.workerCall(op,v)
       if(data.status)window.receive(id,false,btoa('HTTP '+data.status),data.status,data.retryAfterMs,data.transport)
       else window.receive(id,true,btoa(unescape(encodeURIComponent(data.reply??data))),0,0,data.transport)
     },
     paused:()=>false,
     failed:reason=>window.workerEvent(null,0,false,true,reason),
     progress:(...args)=>window.workerEvent(...args)
   }
 },cosmosDefaults)
 // The quote service owns its own WebView and price cache even when the
 // screen and chain worker are busy. Key availability is read-only here.
 const quotesPage=await browser.newPage()
 await quotesPage.route('**/*',assets)
 quotesPage.on('pageerror',e=>errors.push(e.message))
 let quoteRun,quoteListener,quoteSerial=0,quoteStarts=0,quoteHides=0
 const publishQuotes=patch=>{
   Object.assign(quoteRun,patch,{token:String(++quoteSerial)})
   const reply=quoteListener
   quoteListener=null
   reply?.(JSON.stringify(quoteRun))
 }
 await quotesPage.exposeFunction('quoteCall',async(id,op,value)=>{
   const current=quoteRun
   if(current?.id!==id||current.finished)return null
   if(op==='plan')return current.plan
   if(op==='cache')return store.prices||''
   if(op==='compareKey'){
     assert.equal(value,'')
     assert(JSON.parse(current.plan).unit)
     return native(op,value)
   }
   if(op==='save'){
     store.prices=value
     current.checkpoint++
     return ''
   }
   assert(['price','indexPrice'].includes(op),op)
   const result=await native(op,value)
   return current===quoteRun&&!current.finished?result:null
 })
 await quotesPage.exposeFunction('quoteEvent',(id,patch)=>{
   if(quoteRun?.id===id&&!quoteRun.finished)publishQuotes(patch)
 })
 await quotesPage.addInitScript(()=>{
   const task=location.hash.slice(1)
   window.Luma={
     post:async(id,op,value)=>{
       const data=await window.quoteCall(task,op,value)
       if(data==null)return
       if(data.status)window.receive(id,false,btoa('HTTP '+data.status),data.status,data.retryAfterMs)
       else window.receive(id,true,btoa(unescape(encodeURIComponent(data))))
     },
     progress:(hits,charts,done,total)=>window.quoteEvent(task,{hits,charts,done,total}),
     finish:ok=>window.quoteEvent(task,{finished:true,reason:ok?'':'worker'})
   }
 })
 let routeTime=0,routeHides=0
 const routeService=await require('./route-service.cjs')(browser,assets,native,errors,()=>routeTime)
 await p.exposeFunction('native',async(op,value)=>{
   if(op.startsWith('quoteRoutes'))return routeService(op,value)
   if(op==='allow'&&(!value.startsWith('{')||!JSON.parse(value).assets))await routeService('revoke')
   assert(!['node','query','delay','orders','evmTokens','evmBalances'].includes(op),'only the foreground service may issue RPCs')
   if(op==='quoteStart'){
     assert(!quoteRun,'only one market update')
     assert(!value.includes(owner)&&!value.includes(mint)&&!value.includes('https://'))
     const id=String(++quoteSerial)
     quoteStarts++
     quoteRun={id,plan:value,automatic:!!JSON.parse(value).automatic,checkpoint:0,hits:0,charts:0,total:0,done:0,visible,finished:false}
     publishQuotes({})
     const snapshot=JSON.stringify(quoteRun)
     await quotesPage.goto('https://appassets.androidplatform.net/quote-worker.html?task='+id+'#'+id)
     return snapshot
   }
   if(op==='quoteWatch'){
     if(!quoteRun)return ''
     if(quoteRun.finished||quoteRun.token!==value)return JSON.stringify(quoteRun)
     return new Promise(resolve=>quoteListener=resolve)
   }
   if(op==='quoteCancel'){
     assert.equal(value,quoteRun.id)
     publishQuotes({finished:true,reason:'cancel'})
     return ''
   }
   if(op==='quoteAck'){
     assert.equal(value,quoteRun.id)
     assert(quoteRun.finished)
     quoteRun=null
     return ''
   }
   if(op==='prices'||op==='clear')assert(!quoteRun,'service owns market cache')
   if(op==='syncStart'){
     assert(!session)
     session={id:String(++serial),plan:value,visible}
     publish({})
     const snapshot=JSON.stringify(session)
     await worker.goto('https://appassets.androidplatform.net/sync-worker.html')
     return snapshot
   }
   if(op==='syncWatch'){
     if(!session&&value.startsWith('restore:'))return new Promise(resolve=>{restoreListener=resolve})
     if(!session)return ''
     if(session.finished||value!==session.token)return JSON.stringify(session)
     return new Promise(resolve=>watcher=resolve)
   }
   if(op==='syncPause'){assert.equal(session.id,value);await pause();return ''}
   if(op==='syncAck'){assert.equal(session.id,value);assert(session.finished);session=null;return ''}
   if(op==='syncLast')return last?JSON.stringify(last):''
   if(op==='syncForget'){last=null;return ''}
   if(op==='syncHide'){if(quoteRun)quoteHides++;else routeHides++;return ''}
   if(op==='display'){
     assert(session)
     display={...display,...JSON.parse(value)}
     assert(Object.keys(display).every(k=>['currency','online','stockView','equityLive','equityApproved','tradeGapBps','chainQuotes','closedQuotes','orderBooks','osmosisBooks','poolDepth','costExclusions','watchlist','solanaWatch','ethereumWatch','arbitrumWatch','tiaWatch','seiWatch','osmosisWatch'].includes(k)))
     store.profile=JSON.stringify({...JSON.parse(store.profile),...display})
     return ''
   }
   if(op==='profile'||op==='clear'){
     assert(!session,'screen must not overwrite a worker checkpoint')
     display=null
   }
   return native(op,value)
 })
 const betaVersion=text('build.gradle').match(/versionName = '([^']+)'/)[1]+'-beta.1234'
 await p.addInitScript(({version,defaults})=>{window.Luma={cosmosEndpoint:chain=>defaults[chain]||'',appVersion:()=>version,appearance:()=>localStorage.theme||'light',
    ...(location.protocol==='https:'&&sessionStorage.mockSocket==='yes'?{
      streamStocks:(token,symbols)=>{(window.stockRequests??=[]).push({token,symbols});return true},
      streamIndices:(token,symbols)=>{(window.indexRequests??=[]).push({token,symbols});return true}
    }:{}),
    takeLaunchHint:()=>{
      if(localStorage.launchHintShown)return false
      localStorage.launchHintShown='yes'
      return true
    },
    openSync:()=>sessionStorage.notification==='yes',
    openQuotes:()=>sessionStorage.notification==='quotes',
    openRoutes:()=>sessionStorage.notification==='routes',
    launchSync:()=>localStorage.launchSync!=='off',
    launchQuotes:()=>localStorage.launchQuotes!=='off',
    returnQuotes:()=>localStorage.returnQuotes!=='off',
    quoteReturnPending:()=>!!sessionStorage.quoteReturn,
    takeQuoteReturn:()=>{
      if(sessionStorage.quoteReturn!=='ready')return false
      delete sessionStorage.quoteReturn
      return true
    },
    takeLauncherStart:()=>{
      const first=sessionStorage.fresh==='yes'
      delete sessionStorage.fresh
      return first
    },post:async(id,op,v)=>{
    if(['launchSync','launchQuotes','returnQuotes'].includes(op))localStorage[op]=v
    if(op==='appearance')localStorage.theme=v
    const data=await window.native(op,v)
    if(data.status)window.receive(id,false,btoa('HTTP '+data.status),data.status,data.retryAfterMs)
    else window.receive(id,true,btoa(unescape(encodeURIComponent(data))))
 }}},{version:betaVersion,defaults:cosmosDefaults})
 const click=async(action,id)=>{const selector='[data-action="'+action+'"]'+(id===undefined?'':'[data-id="'+id+'"]')
    await p.locator(selector).filter({visible:true}).first().click()
    await p.waitForTimeout(60)
 }
 const screen=async name=>{
   const overflow=await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth)
   assert(!overflow,'overflow '+name)
   if(photo)await p.screenshot({path:path.join(photo,name+'.png')})
 }
 const load=async()=>{await p.goto('https://appassets.androidplatform.net/index.html'); await p.waitForSelector('nav button');await p.waitForTimeout(200)}
 const cdp=await p.context().newCDPSession(p)
 const touch=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:y?[{x,y}]:[]})
 const pull=async(distance=112,photoName='',y=100)=>{
   await touch('touchStart',180,y)
   for(let i=1;i<=5;i++)await touch('touchMove',180,y+Math.round(distance*i/5))
   if(photoName)await screen(photoName)
   await touch('touchEnd')
   // Wait for the gesture to hand off the request even on a slow worker.
   // Some tests keep that worker running to exercise its progress controls.
   await p.locator('#pull').waitFor({state:'hidden'})
   await p.waitForTimeout(120)
 }
 const count=op=>records.filter(r=>r[0]===op).length
 // The gesture can end before the separate quote WebView is ready. Check
 // actual bridge calls, including for the test that deliberately blocks one.
 const waitForRequests=async(op,expected,finished=true)=>{
   for(let i=0;i<80&&(count(op)<expected||finished&&quoteRun);i++)await p.waitForTimeout(50)
   assert(count(op)>=expected,op+' did not reach the worker')
   if(finished)assert(!quoteRun,'quote worker did not finish')
 }
 const returnToApp=()=>p.evaluate(()=>{
   sessionStorage.quoteReturn='ready'
   window.onQuoteReturn()
   document.dispatchEvent(new Event('visibilitychange'))
   window.onQuoteReturn()
 })
 const background=selector=>p.locator(selector).evaluate(el=>getComputedStyle(el).backgroundColor)
 await load()
 await screen('home')
 assert.equal(await p.locator('#main .rangeSummary,#main #chartStart,#main .asof').count(),0)
 assert.equal(await p.locator('.periods [data-action=span]').count(),6)
 assert.equal(await p.innerText('.periods [data-action=showHistory]'),'明細')
 assert((await p.locator('#topHoldings .asset').first().boundingBox()).y<(await p.locator('nav').boundingBox()).y)
 // Exercise two-finger zoom, panning and inspection on the same live chart.
 const chartRange=()=>p.locator('#chart').evaluate(c=>[+c.dataset.from,+c.dataset.to,+c.dataset.points])
 const full=await chartRange()
 const ticks=await p.innerText('#chart .axis')
 const yChart=Math.round((await p.locator('#chart').boundingBox()).y+84)
 const two=(type,distance)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:distance?
   [{x:200-distance,y:yChart,id:0},{x:200+distance,y:yChart,id:1}]:[]})
 await two('touchStart',48)
 for(const d of [60,75,90,108])await two('touchMove',d)
 await two('touchEnd')
 const zoomed=await chartRange()
 assert(zoomed[1]-zoomed[0]<(full[1]-full[0])*.55&&zoomed[2]<full[2])
 assert.notEqual(await p.innerText('#chart .axis'),ticks)
 assert(await p.isVisible('#zoomPeriod'))
 assert(!await p.isVisible('.chartStamp'))
 assert.equal(await p.evaluate(()=>window.visualViewport.scale),1)
 await touch('touchStart',240,yChart)
 await touch('touchMove',210,yChart)
 await touch('touchMove',170,yChart)
 await touch('touchEnd')
 const panned=await chartRange()
 assert(panned[0]>zoomed[0])
 await touch('touchStart',120,yChart)
 await p.waitForTimeout(315)
 await touch('touchMove',190,yChart)
 assert(await p.isVisible('.chartStamp'))
 assert.deepEqual(await chartRange(),panned)
 await touch('touchEnd')
 await click('chartZoom','reset')
 assert.deepEqual(await chartRange(),full)
 await click('chartZoom','in')
 await click('chartZoom','in')
 await click('chartZoom','out')
 await click('chartZoom','right')
 await click('chartZoom','left')
 await screen('zoom')
 const endValue=await p.innerText('#reading .big')
 await click('showHistory')
 assert((await p.innerText('.sheet')).includes('自訂區間'))
 assert((await p.innerText('.sheet')).includes('共 '+(await chartRange())[2]+' 筆'))
 assert.equal(await p.locator('.observation b').first().innerText(),endValue)
 await click('close')
 const doubleTap=async()=>{
   for(let i=0;i<2;i++){
     await touch('touchStart',196,yChart)
     await touch('touchEnd')
   }
 }
 await doubleTap()
 assert.deepEqual(await chartRange(),full)
 await doubleTap()
 assert(await p.isVisible('#zoomPeriod'))
 await two('touchStart',120)
 for(const d of [98,70,50,40])await two('touchMove',d)
 await two('touchEnd')
 const wider=await chartRange()
 assert(wider[0]<full[0]&&wider[1]===full[1]&&wider[2]>full[2])
 assert.equal(await p.locator('.periods .on').count(),0)
 await click('chartZoom','reset')
 assert.deepEqual(await chartRange(),full)
 // The preset is a shortcut. Pan without magnifying first, cross its
 // boundary while magnified, or zoom out directly from the 24-hour chart.
 await click('span','1')
 const oneDay=await chartRange()
 // The first drag at the live edge cannot choose a different mapping.
 // Reverse part of that drag without crossing the original touch point.
 await touch('touchStart',300,yChart)
 await touch('touchMove',105,yChart)
 await p.locator('.chartStamp').filter({hasText:'已到最新'}).waitFor()
 assert.deepEqual(await chartRange(),oneDay)
 await screen('latest-edge')
 await touch('touchMove',160,yChart)
 await p.waitForFunction(t=>+document.querySelector('#chart').dataset.from<t,oneDay[0])
 const reversed=await chartRange()
 assert.equal(reversed[1]-reversed[0],86400000)
 assert(!await p.isVisible('.chartStamp'))
 await touch('touchEnd')
 await click('showHistory')
 await p.locator('.chartGuide summary').click()
 assert.match(await p.innerText('.chartGuide'),/右拖看較早，左拖看較新/)
 await click('close')
 assert.deepEqual(await chartRange(),reversed)
 // A left drag returns to later prices and stops at the present.
 await touch('touchStart',280,yChart)
 await touch('touchMove',120,yChart)
 await touch('touchEnd')
 assert.deepEqual(await chartRange(),oneDay)
 assert(!await p.isVisible('.chartStamp'))
 const swipeBack=async()=>{
   await touch('touchStart',64,yChart)
   for(const x of [104,156,228,310])await touch('touchMove',x,yChart)
   await touch('touchEnd')
 }
 await swipeBack()
 const translated=await chartRange()
 assert(translated[0]<oneDay[0]&&translated[1]<oneDay[1])
 assert.equal(translated[1]-translated[0],86400000)
 await click('eye')
 assert.deepEqual(await chartRange(),translated)
 assert.equal(await p.innerText('#reading .big'),'••••')
 await click('showHistory')
 assert(!/\$/.test(await p.innerText('#modal')))
 assert.equal(await p.innerText('#modal #high'),'••••')
 assert.equal(await p.innerText('#modal #chartStart b'),'••••')
 await click('close')
 await click('eye')
 assert.deepEqual(await chartRange(),translated)
 await swipeBack()
 assert((await chartRange())[0]<translated[0])
 await click('chartZoom','reset')
 const anchored=await chartRange()
 await click('chartZoom','in')
 await swipeBack()
 assert((await chartRange())[0]<anchored[0])
 await click('chartZoom','reset')
 await click('chartZoom','out')
 const twoDays=await chartRange()
 assert.equal(twoDays[1]-twoDays[0],2*86400000)
 assert(twoDays[0]<anchored[0]&&twoDays[2]>anchored[2])
 await click('chartZoom','left')
 await click('chartZoom','left')
 const previousDays=await chartRange()
 assert(previousDays[1]<anchored[0])
 await screen('earlier')
 await click('showHistory')
 assert((await p.innerText('.sheet')).includes('共 '+previousDays[2]+' 筆'))
 const visibleValues=await p.locator('.observation b').allTextContents()
 const amounts=visibleValues.map(v=>Number(v.replace(/[$,]/g,'')))
 assert.equal(await p.innerText('#reading .big'),visibleValues[0])
 assert.equal(await p.innerText('#low'),visibleValues[amounts.indexOf(Math.min(...amounts))])
 assert.equal(await p.innerText('#high'),visibleValues[amounts.indexOf(Math.max(...amounts))])
 await click('close')
 await doubleTap()
 assert.deepEqual(await chartRange(),anchored)
 assert.equal(await p.innerText('.periods .on'),'1日')
 await click('chartZoom','in')
 await click('span','7')
 assert(!await p.isVisible('#zoomPeriod'))
 await click('span','30')
 assert(!await p.isVisible('#zoomPeriod'))
 assert.equal(count('price'),0)
 assert.equal(count('query'),0)
 // Search from home and return to the same list.
 await click('quickSearch')
 assert(await p.locator('#search').evaluate(el=>el===document.activeElement))
 await p.fill('#search','NVIDIA')
 assert.equal(await p.locator('#results .asset').count(),1)
 await p.locator('#results .asset').first().click()
 // A held stock token retains its chain ID.
 await click('watchChoose','solana:demo0')
 assert(await p.isChecked('.destination input:enabled'))
 await click('close')
 await click('back')
 assert.equal(await p.inputValue('#search'),'NVIDIA')
 await click('clearQuery')
 assert.equal(await p.inputValue('#search'),'')
 await click('home')
 // End chart and search interactions.
 assert.equal(await p.locator('#topHoldings .asset').count(),5)
 await click('holdings')
 assert.equal(await p.locator('#results .asset').count(),7)
 await p.fill('#search','TSLA')
 assert.equal(await p.locator('#results .asset').count(),1)
 await click('held')
 await p.fill('#search','nothing matches')
 await click('resetFilter')
 assert.equal(await p.locator('#results .asset').count(),7)
 await click('viewMode','stock')
 await click('priceSource','stock')
 assert((await p.innerText('#results')).includes('示範股價'))
 await click('priceSource','mean')
 await click('viewMode','token')
 await click('back')
 await p.evaluate(()=>scrollTo(0,0))
 await pull()
 assert.equal(count('price'),0)
 assert.equal(count('query'),0)
 await click('span','7')
 await p.mouse.move(40,260);await p.mouse.down();await p.waitForTimeout(300);await p.mouse.move(210,260);await screen('scrub')
 assert.equal(await p.locator('#cursor').evaluate(e=>e.style.display),'')
 await p.mouse.up()
 await click('group','p0')
 await screen('group')
 const groupWindow=await chartRange()
 await click('chartZoom','out')
 assert((await chartRange())[0]<groupWindow[0])
 await click('asset','solana:demo0')
 assert.equal(await p.innerText('.periods .on'),'1日')
 await click('span','30')
 assert.equal(await p.innerText('.periods .on'),'1月')
 await click('back')
 await click('asset','solana:demo0')
 assert.equal(await p.innerText('.periods .on'),'1日')
 await screen('stock')
 assert.match(await p.innerText('.poolDepth'),/流動性與池子深度.*示範.*NVDAx 儲備.*USDC 儲備/s)
 assert.equal(count('poolDepth'),0)
 assert.equal(await p.locator('.orderBook tbody tr').count(),5)
 assert.match(await p.innerText('.orderBook'),/示範/)
 assert.equal(count('orderBook'),0)
 const tokenWindow=await chartRange()
 await click('chartZoom','out')
 assert((await chartRange())[0]<tokenWindow[0])
 assert(await p.isVisible('#zoomPeriod'))
 await click('metric','value')
 assert(!await p.isVisible('#zoomPeriod'))
 await click('metric','qty')
 assert(await p.locator('.big').innerText()==='48')
 const qtyWindow=await chartRange()
 await click('chartZoom','out')
 assert((await chartRange())[0]<qtyWindow[0])
 await click('market')
 await screen('market')
 await p.fill('#search','nvda')
 assert.equal(await p.locator('#results .asset').count(),1)
 await click('pie')
 await screen('pies')
 await click('allocation')
 assert.equal(await p.locator('.sheet .asset').count(),7)
 await click('close')
 await click('openSlice','solana:demo0')
 await click('back')
 assert(await p.isVisible('.composition'))
 await click('wallet')
 await screen('start')
 assert((await p.innerText('#main')).includes('Luma '+betaVersion))
 // Build a local wallet without an import, then reload and export it.
 {
   const {parseConfig}=await import('../app/src/main/assets/config.js')
   const profile=()=>JSON.parse(store.profile)
   const config=()=>parseConfig(profile().raw)
   const submit=p.locator('#modal [data-action=ok]')
   await click('add')
   await p.fill('#newAddress','invalid seed words')
   assert(await submit.isDisabled())
   await p.fill('#newAddress',owner)
   assert.match(await p.innerText('.networkMatch'),/Solana/)
   await screen('wallet-add')
   await click('ok')
   assert.deepEqual(config().solana.addresses,[owner])
   await click('edit','solana')
   await p.fill('#addresses',owner+'\n'+owner)
   assert.equal(await p.locator('.addressRow').count(),2)
   await click('ok')
   assert(await p.isVisible('#error'))
   await p.locator('.addressRow button').last().click()
   await p.click('#appendAddress')
   const second='B'.repeat(44)
   await p.locator('.addressRow textarea').last().fill(second)
   await p.locator('.walletForm summary').click()
   await p.fill('#backups','https://backup.test')
   assert(await p.isChecked('#solanaAuto'))
   await click('ok')
   assert.deepEqual(config().solana.addresses,[owner,second])
   assert.equal(profile().solanaAuto,true)
   assert.equal(profile().solanaNodes.length,1)
   await click('add')
   const address='0x'+'aB'.repeat(20)
   await p.fill('#newAddress',address)
   assert(await submit.isDisabled())
   await p.click('button[value=arbitrum]')
   assert.match(await p.innerText('#modal'),/HTTPS \/ WSS RPC/)
   await p.fill('#endpoint','http://node.test')
   await click('ok');assert(await p.isVisible('#error'))
   await p.fill('#endpoint','ws://node.test')
   await click('ok');assert(await p.isVisible('#error'))
   await p.fill('#endpoint','wss://node.test/ws/v3')
   await click('ok')
   assert.deepEqual(config().arbitrum,{addresses:[address],endpoint:'wss://node.test/ws/v3'})
   await click('edit','arbitrum')
   await p.fill('#endpoint','https://node.test')
   await click('ok')
   assert.deepEqual(config().arbitrum,{addresses:[address],endpoint:'https://node.test'})
   assert(!config().ethereum)
   await click('add')
   await p.fill('#newAddress',address.toLowerCase())
   await p.click('button[value=arbitrum]')
   await click('ok');assert(await p.isVisible('#error'))
   await click('close')
   await click('editToken')
   await p.fill('#tokenId',owner)
   await click('ok')
   assert.equal(await p.getAttribute('#tokenId','aria-invalid'),'true')
   await p.locator('.quickTokens button').first().click()
   assert.equal(await p.inputValue('#tokenGecko'),'usd-coin')
   const usdc=await p.inputValue('#tokenId')
   await p.selectOption('#tokenChain','arbitrum')
   assert.equal(await p.locator('.quickTokens button').count(),0)
   await p.fill('#tokenId','0xaf88d065e77c8cc2239327c5edb3a432268e5831')
   assert.equal(await p.inputValue('#tokenGecko'),'usd-coin')
   assert.equal(await p.inputValue('#tokenSymbol'),'USDC')
   assert.equal(await p.inputValue('#decimals'),'')
   await p.selectOption('#tokenChain','solana')
   assert.equal(await p.inputValue('#tokenId'),usdc)
   await screen('wallet-preset')
   await click('ok')
   await click('tokens')
   await p.fill('#search','usd-coin')
   await click('editToken','0')
   await p.locator('#tokenFields summary').first().click()
   await p.fill('#costAmount','25.5')
   await p.locator('#tokenFields summary').nth(1).click()
   await p.check('#exclude_from_pnl')
   await click('ok')
   assert.equal(await p.inputValue('#search'),'usd-coin')
   assert.deepEqual(config().solana.tokens[usdc],{symbol:'USDC',coingecko:'usd-coin',
     manual_cost:{amount:25.5,currency:'USD'},exclude_from_pnl:true})
   await click('back')
   await click('fiat')
   await p.fill('#extraUnit','99');await p.click('#addUnit')
   assert(await p.isVisible('#error'))
   await p.fill('#extraUnit','cad');await p.click('#addUnit')
   await p.selectOption('#displayUnit','CAD')
   for(const code of ['TWD','TIA','SOL','ATOM','OSMO']){
     assert.equal(await p.getAttribute('#fiatChoices button[value='+code+']','aria-pressed'),'true')
     await p.click('#fiatChoices button[value='+code+']')
   }
   await click('ok')
   assert.equal(profile().currency,'CAD')
   assert.deepEqual(config().fiat,['CAD','USD','EUR'])
   const raw=profile().raw
   await load();await click('currency')
   assert.equal(await p.locator('[data-action=unit][data-id=TWD]').count(),0)
   assert.equal(await p.locator('[data-action=unit][data-id=CAD]').count(),1)
   await click('close');await click('wallet')
   await click('export');await click('ok')
   assert.equal(saved,raw)
   await click('tokens');await click('editToken','0')
   await p.click('#removeToken');await click('close')
   assert.equal(profile().raw,raw)
   await click('editToken','0');await p.click('#removeToken');await click('ok')
   assert.deepEqual(config().solana.tokens,{})
   await click('editToken')
   await p.fill('#tokenId',mint)
   await p.fill('#tokenSymbol','NVDAx')
   await p.click('#useGecko')
   assert.equal(await p.inputValue('#tokenGecko'),'nvidia-xstock')
   await click('close')
   assert.equal(config().solana.tokens[mint],undefined)
   assert.equal(count('query')+count('price'),0)
   await click('back')
   console.log('PASS: guided wallet setup, duplicate and RPC checks, token cost, display currency, reload, export and removal')
   // A draft can hold several issuers, even without balances or public prices.
   const search=term=>p.fill('#basketSearch',term)
   const pick=symbol=>p.locator('.basketResult').filter({hasText:symbol})
   const nvda='Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'
   const apple='123mYEnRLM2LLYsJW3K6oyYh8uP1fngj732iG638ondo'
   const initial=store.profile
   await click('walletGroups')
   await p.fill('#basketName','科技龍頭')
   await p.setViewportSize({width:340,height:400}) // WebView with a soft keyboard
   await search('輝達')
   assert.equal(await p.locator('.basketResult').count(),2)
   assert(await pick('NVDAon').evaluate(el=>el.getBoundingClientRect().bottom<=
     document.querySelector('.basketForm .body').getBoundingClientRect().bottom+1))
   await p.setViewportSize({width:400,height:860})
   assert.match(await pick('NVDAx').innerText(),/xStocks/)
   assert.match(await pick('NVDAon').innerText(),/Ondo/)
   await pick('NVDAx').click()
   await pick('NVDAx').dispatchEvent('click')
   assert.equal(await p.innerText('#ruleCount'),'1')
   await p.fill('.weight','40')
   await pick('NVDAon').click()
   assert.equal(await p.innerText('#ruleCount'),'2')
   await p.locator('.rule .iconbtn').last().click()
   assert.equal(await pick('NVDAon').getAttribute('aria-pressed'),'false')
   await search('Apple')
   await pick('AAPLon').click()
   await p.locator('.weight').last().fill('25')
   await search('NVDA')
   assert.equal(await pick('NVDAx').getAttribute('aria-pressed'),'true')
   assert.equal(await p.locator('.weight').first().inputValue(),'40')
   await screen('basket-search')
   await p.click('#clearBasketSearch')
   await p.click('#basketMore')
   await p.locator('.basketResult').last().scrollIntoViewIfNeeded()
   await search('台積電')
   await pick('TSMx').first().waitFor({state:'visible'})
   assert(await pick('TSMx').evaluate(el=>el.getBoundingClientRect().top>=
     document.querySelector('.portfolioSearchBar').getBoundingClientRect().bottom-1))
   await search('ZZZZZZZZZ')
   assert.equal(await p.locator('.basketResult').count(),0)
   assert.match(await p.innerText('#basketEmpty'),/手動新增/)
   await p.click('#appendRule')
   const manual=p.locator('.rule').last()
   await manual.locator('.symbol').fill('TEST')
   await manual.locator('.gecko').fill('test')
   await manual.locator('.mint').fill(nvda)
   await click('ok')
   assert.equal(await manual.locator('.mint').getAttribute('aria-invalid'),'true')
   await manual.locator('.iconbtn').click()
   assert.equal(store.profile,initial)
   await click('ok')
   assert.deepEqual(config().solana.portfolios,[{name:'科技龍頭',tokens:{
     [nvda]:{symbol:'NVDAx',coingecko:'nvidia-xstock',target_pct:40},
     [apple]:{symbol:'AAPLon',coingecko:'apple-ondo-tokenized-stock',target_pct:25}
   }}])
   const persisted=store.profile
   await click('walletGroups');await click('basket','p0')
   assert.equal(await p.innerText('#ruleCount'),'2')
   await p.locator('.ruleInfo').first().click()
   assert.equal(await p.locator('.rule .mint:visible').inputValue(),nvda)
   await search('TSM')
   await pick('TSMx').click()
   await click('close')
   assert.equal(store.profile,persisted)
   assert.equal(count('query')+count('price'),0)
   await click('clear');await click('ok');await click('wallet')
   console.log('PASS: offline portfolio search, issuer selection, duplicate checks, targets, save and cancel')
 }
 await click('appearance');await click('theme','dark')
 assert.equal(await background('body'),'rgb(13, 20, 33)')
 await click('home');await screen('dark')
 await click('wallet');await click('appearance');await screen('themes')
 await click('theme','oled')
 await load()
 assert.equal(await background('body'),'rgb(0, 0, 0)')
 assert.equal(await background('nav'),'rgb(0, 0, 0)')
 await screen('oled')
 await click('wallet')
 picker=text('examples/config.yml')
 await click('import')
 assert.equal(JSON.parse(store.profile).raw,picker)
 assert.equal(await background('body'),'rgb(0, 0, 0)')
 await screen('wallet')
 assert((await p.innerText('#main')).includes('Luma '+betaVersion))
 await click('appearance')
 assert.equal(await background('.sheet'),'rgb(0, 0, 0)')
 await click('theme','light')
 assert.equal(await background('body'),'rgb(255, 255, 255)')
 await click('export');await click('ok')
 assert.equal(saved,picker)
 await click('home')
 assert.match(await p.innerText('#main'),/追蹤資產/)
 assert(!await p.isVisible('#reading .big'))
 assert(!await p.isVisible('.periods'))
 await click('wallet')
 await click('files');picker=text('examples/wallet_cache.json');await click('cache')
 await click('home')
 assert.equal(await p.locator('[data-action=prices]').count(),1)
 assert(!await p.isVisible('#reading .gain'))
 assert(!await p.isVisible('[data-action=showHistory]'))
 await click('wallet')
 for(let file of ['01-buy.csv','02-sell.jsonl','03-same-buy.json']){
    await click('files');picker=text('examples/trades/'+file);await click('trades')
 }
 assert.equal(JSON.parse(store.profile).rows.length,2)
 await click('files');await click('folder')
 await click('files');await click('rescan')
 assert.equal(records.filter(r=>r[0]==='file').length,1)
 await click('files')
 picker=JSON.stringify({currency:'USD',prices:{'nvidia-xstock':[[now-86400000,130],[now-1000,150]]}})
 await click('pricefile');await click('home')
 await screen('imported')
 assert.equal(await p.locator('.big').textContent(),'$300.00')
 await load()
 assert.equal(await p.locator('.big').textContent(),'$300.00')
 await click('wallet');await click('edit','solana')
 await p.locator('.walletForm summary').click()
 await p.fill('#addresses',owner);await p.fill('#endpoint','https://node.test');await click('ok');await click('ok')
 assert.equal(JSON.parse(store.profile).rows.length,0)
 await click('raw')
 const yaml=await p.inputValue('#yaml')
 await p.fill('#yaml','[bad')
 await click('ok');assert(await p.locator('#error').isVisible())
 await p.fill('#yaml',yaml.replace(/MINT_ADDR_NVDAx/g,mint));await click('ok')
 assert.equal(records.filter(r=>['query','price'].includes(r[0])).length,0)
 for(let i=0;i<2;i++){
   await click('syncOne');await click('approve','solana')
   assert.equal(await p.locator('#modal .nodeReview').count(),0)
   assert.equal(await p.locator('.singleReview').count(),1)
   assert((await p.innerText('.sheettitle')).includes('單鏈同步'))
   if(i===0)await screen('approval')
   await click('ok')
   await p.getByText('Solana 同步結果').waitFor()
   await click('close'); await load()
 }
 assert.equal(JSON.parse(store.profile).rows.length,1)
 assert.equal(calls,1)
 await pull()
 assert(await p.getByText('開啟公開行情？').isVisible())
 assert.equal(count('price'),0)
 await click('close')
 await click('syncOne');await click('approve','solana')
 assert(!await p.isChecked('#remember'))
 await p.uncheck('#tx');await p.check('#remember');await click('ok')
 assert.equal(JSON.parse(store.profile).approvals.solana.tx,false)
 await load()
 const before=records.length
 await click('syncOne');await click('approve','solana')
 await p.waitForSelector('#modal',{state:'hidden'})
 const methods=records.slice(before).filter(r=>r[0]==='query').map(r=>JSON.parse(JSON.parse(r[1]).body).method)
 assert(methods.includes('getBalance')&&!methods.includes('getSignaturesForAddress'))
 await click('refresh');await click('resetPrompts');await click('close');await click('syncOne');await click('approve','solana')
 assert(await p.isVisible('#remember'))
 await p.check('#remember');await click('ok')
 assert.equal(JSON.parse(store.profile).approvals.solana.tx,true)
 await click('wallet');await click('edit','solana')
 await p.fill('#endpoint','https://node.test/other');await click('ok')
 assert.deepEqual(JSON.parse(store.profile).approvals,{})
 await click('syncOne');await click('approve','solana')
 assert(await p.isVisible('#remember'));await click('close')
 await click('edit','solana');await p.fill('#endpoint','https://node.test');await click('ok')
 await click('syncOne');await click('approve','solana')
 await p.check('#remember');await click('ok')
 const approvedYaml=JSON.parse(store.profile).raw
 await click('walletGroups');await click('basket','p0')
 await p.fill('#basketName','股票組合');await click('ok')
 assert(JSON.parse(store.profile).raw.includes('股票組合'))
 assert(JSON.parse(store.profile).approvals.solana.tx)
 await click('tokens');await click('editToken','0')
 await p.fill('#tokenId','D'.repeat(44));await click('ok');await click('back')
 assert.deepEqual(JSON.parse(store.profile).approvals,{})
 await click('raw');await p.fill('#yaml',approvedYaml);await click('ok')
 await click('syncOne');await click('approve','solana')
 await p.check('#remember');await click('ok')
 await click('wallet');await click('prices');await click('ok');await waitForRequests('price',1)
 await click('home')
 await screen('synced')
 assert.equal(await p.locator('.big').textContent(),'$605.00')
 assert(await p.isVisible('header [data-action=eye]'))
 assert(await p.isVisible('#main .syncAll')&&await p.isVisible('#main .syncOne'))
 await click('showHistory')
 assert.match(await p.innerText('#modal .asof'),/截至/)
 await screen('home-details')
 await click('close')
 const rpcCount=count('query'),spotCount=count('price')
 await touch('touchStart',90,245)
 await touch('touchMove',175,248)
 await touch('touchMove',200,350)
 await touch('touchEnd')
 await pull(30)
 await p.waitForTimeout(420)
 // A month opens with extra cached hourly history. Moving beyond the month
 // should reuse those prices without triggering a second download.
 const olderRequests=records.filter(r=>r[0]==='price').slice(spotCount)
 assert.deepEqual(olderRequests,[])
 assert((await chartRange())[0]<now-30*86400000)
 assert((await chartRange())[2]>600)
 assert.equal(records.filter(([op,url])=>op==='price'&&url.endsWith('days=90')).length,2)
 assert.equal(count('query'),rpcCount)
 const beforeRefresh=count('price')
 await pull(112,'pull')
 await waitForRequests('price',beforeRefresh+1)
 await p.waitForSelector('#quoteDock',{state:'hidden'})
 assert(count('price')>beforeRefresh)
 assert(records.filter(r=>r[0]==='price').slice(beforeRefresh).some(r=>r[1].includes('/simple/price')))
 assert.equal(count('query'),rpcCount)
 const period=async days=>{
   await click('span',String(days))
   await p.waitForFunction(days=>{
     const chart=document.querySelector('#chart')
     return chart&&Number(chart.dataset.to)-Number(chart.dataset.from)===days*86400000&&
       !document.querySelector('.historyStatus')&&Number(chart.dataset.points)>10
   },days)
   return await p.locator('#chart .curve>path[stroke="#1570ff"]').getAttribute('d')
 }
 const daily=await period(1)
 const annual=await period(365)
 assert.notEqual(daily,annual)
 await screen('total-year')
 await click('group','p0')
 assert.notEqual(await period(1),await period(365))
 await click('asset','solana:'+mint)
 await click('assetToken')
 assert.equal(await p.inputValue('#tokenId'),mint)
 assert.match(await p.innerText('.scope'),/美股範例/)
 await click('close')
 const firstPrice=await period(1)
 await screen('price-day')
 const yearPrice=await period(365)
 assert.notEqual(firstPrice,yearPrice)
 await screen('price-year')
 await click('showHistory')
 assert.equal(await p.locator('.observation').count(),50)
 assert((await p.innerText('.sheettitle')).includes('歷史價格'))
 await screen('price-history')
 await p.locator('#moreObservations button').click()
 assert.equal(await p.locator('.observation').count(),100)
 await click('close')
 const priceCalls=count('price')
 await click('span','1');await click('span','365');await p.waitForTimeout(350)
 assert.equal(count('price'),priceCalls)
 assert.equal(count('query'),rpcCount)
 await click('wallet');await click('edit','solana')
 await p.fill('#addresses',owner+'\n'+'C'.repeat(44));await click('ok');await click('ok')
 const updated=JSON.parse(store.profile)
 assert.deepEqual(updated.approvals,{})
 assert.equal(updated.rows.length,1)
 assert.equal(updated.rows[0].owner,owner)
 assert(updated.sync[owner].complete)
 assert(!updated.holdings.solana)
 await click('wallet');await click('clear');await click('ok')
 assert.equal(store.profile,undefined)
 await p.setViewportSize({width:320,height:680});await screen('narrow')
 picker=text('tests/fixtures/config.sample.yaml')
 await click('wallet')
 await click('import');await click('export');await click('ok');assert.equal(saved,picker)
 await click('tokens')
 await p.fill('#search','AAPLx')
 assert.equal(await p.locator('.tokenRow').count(),2)
 await p.locator('.tokenRow').last().click()
 assert.match(await p.innerText('.scope'),/US Tech Basket/)
 await p.fill('#target_pct','42');await click('ok')
 assert.equal(await p.inputValue('#search'),'AAPLx')
 await p.locator('.tokenRow').first().click()
 assert.equal(await p.inputValue('#target_pct'),'')
 await click('close');await click('back')
 assert.match(JSON.parse(store.profile).raw,/target_pct: 42/)
 await click('edit','solana');await p.fill('#addresses',owner);await click('ok')
 await click('export');await click('ok')
 assert(saved.includes(owner)&&saved.includes('US Tech Basket2')&&saved.includes('permit.json'))
 await click('export');await p.check('#portable');await click('ok')
 assert.equal(saved.match(/^  portfolio:/mg).length,1)
 await click('pie');assert.equal(await p.locator('.asset').count(),2)
 await click('group','p0');await click('basket','p0')
 await p.fill('#basketName','科技投資');await p.locator('.weight').first().fill('25')
 await click('ok')
 assert(JSON.parse(store.profile).raw.includes('科技投資'))
 await click('basket','');await p.fill('#basketName','第三組')
 await p.locator('.basketResult').first().click()
 await p.locator('.basketResult').first().dispatchEvent('click')
 assert.equal(await p.locator('#rules .rule').count(),1)
 assert.match(await p.inputValue('.rule .mint'),/^MINT_ADDR_/)
 await click('ok')
 assert.equal(await p.locator('.asset').count(),3)
 await p.setViewportSize({width:400,height:860})
 await click('group','p2');await click('basket','p2');await screen('editor')
 const literal='<img src=x onerror="alert(1)">'
 await p.fill('#basketName',literal);await click('ok')
 assert.equal(await p.locator('img').count(),0)
 assert((await p.locator('body').textContent()).includes(literal))
 await click('group','p2')
 assert.equal(await p.locator('h1').textContent(),literal)
 assert.equal(await p.locator('h1 img, img[onerror], img:not(.mark > img)').count(),0)
 assert(await p.locator('.mark img').evaluateAll(imgs=>imgs.length>0&&imgs.every(i=>
   i.src.startsWith('data:image/')&&i.complete&&i.naturalWidth>0)))
 // Exercise batch review, actual HTTP error bridge, timers and manual retry.
 const eth='0x'+'a'.repeat(40)
 const config=`include_spl: true
solana:
  addresses: [${owner}]
  endpoint: https://sol.test/secret-path?key=hidden
ethereum:
  addresses: ["${eth}"]
  endpoint: https://eth.test/
arbitrum:
  addresses: ["${eth}"]
  endpoint: https://arb.test/
`
 picker=config
 await click('wallet');await click('import');await click('ok')
 await click('appearance');await click('theme','dark')
 await click('home')
 const startCount=count('query')
 const launch=async()=>{
   await p.evaluate(()=>{sessionStorage.fresh='yes'})
   await load()
 }
 // A fresh start must never manufacture wallet approvals.
 const offlineStarts=quoteStarts
 await launch()
 await returnToApp()
 assert.equal(quoteStarts,offlineStarts)
 assert(!await p.isVisible('#modal'))
 assert(await p.isVisible('.launchHint'))
 assert.equal(count('query'),startCount)
 await screen('launch-hint')
 await click('launchSettings')
 assert.equal(await p.getAttribute('#modal .launchSync','aria-checked'),'true')
 assert.equal(await p.getAttribute('#modal .launchQuotes','aria-checked'),'true')
 assert.equal(await p.getAttribute('#modal .returnQuotes','aria-checked'),'true')
 assert.match(await p.innerText('#modal .launchQuotes'),/啟動時更新報價[\s\S]*尚未開啟/)
 assert.match(await p.innerText('#modal .returnQuotes'),/切回或解鎖時更新報價[\s\S]*尚未開啟/)
 await click('launchSync')
 await click('close')
 await launch()
 assert(!await p.isVisible('#modal'))
 assert(!await p.isVisible('.launchHint'))
 assert.equal(count('query'),startCount)
 await click('wallet')
 assert.equal(await p.getAttribute('#main .launchSync','aria-checked'),'false')
 await click('launchSync')
 await click('home')
 await click('refresh')
 assert.equal(await p.getAttribute('#modal .launchSync','aria-checked'),'true')
 await screen('launch-settings')
 await click('close')
 await click('syncOne')
 assert.equal(await p.locator('#modal [data-action=syncAll]').count(),0)
 assert.equal(await p.locator('#modal [data-action=approve]').count(),3)
 assert.equal(await p.locator('.sheettitle h2').innerText(),'單鏈同步')
 await screen('single-chooser')
 await click('close')
 await click('syncAll')
 assert.equal(await p.locator('#modal [data-action=approve]').count(),0)
 assert.equal(await p.locator('.nodeReview').count(),3)
 assert(!(await p.innerText('#modal')).includes('secret-path'))
 assert(!(await p.innerText('#modal')).includes('hidden'))
 await p.locator('.nodeReview summary').first().click()
 assert((await p.innerText('#modal')).includes(owner.slice(0,9)))
 await screen('bulk-review')
 await click('close')
 assert.equal(count('query'),startCount)
 const hits={sol:0,eth:0,arb:0}
 let limited=1,deny=true
 batch=(url,body)=>{
   const host=new URL(url).hostname.split('.')[0]
   if(host==='sol'&&JSON.parse(body).method==='getTokenAccountsByOwner'){
     return JSON.stringify({result:{value:[]}})
   }
   if(host==='arb'&&JSON.parse(body).method==='eth_chainId')return JSON.stringify({result:'0xa4b1'})
   if(host==='eth'&&JSON.parse(body).method==='eth_chainId')return JSON.stringify({result:'0x1'})
   if(host==='eth'&&JSON.parse(body).method==='eth_call')return JSON.stringify({result:'0x'+'0'.repeat(64)})
   hits[host]++
   if(host==='sol'){
     if(limited-->0)return {status:429,retryAfterMs:3000}
     assert.equal(JSON.parse(body).method,'getBalance')
     return JSON.stringify({result:{value:1000000000}})
   }
   if(host==='arb'&&deny)return {status:403}
   return JSON.stringify({result:'0xde0b6b3a7640000'})
 }
 await click('syncAll')
 // This timing test needs native-only EVM reads to finish inside the SOL cooldown.
 await p.uncheck('#discover-ethereum');await p.uncheck('#discover-arbitrum')
 await p.uncheck('#tx');await p.check('#remember');await click('ok')
 await p.locator('[data-chain=solana].waiting').waitFor()
 await p.locator('[data-chain=ethereum].done').waitFor()
 await p.locator('[data-chain=arbitrum].failed').waitFor()
 assert((await p.innerText('#syncLines')).includes('429'))
 assert.equal(hits.sol,1)
 assert.deepEqual(await p.locator('#syncLines .chainMeter').evaluateAll(bars=>bars.map(b=>[b.value,b.max])),[[0,3],[2,2],[1,2]])
 assert.equal(await p.locator('#syncMeter').evaluate(b=>b.value),1)
 await screen('bulk-wait')
 assert.equal(await p.evaluate(()=>goBack()),true)
 assert(await p.isVisible('#syncDock'))
 assert((await p.innerText('#syncDock')).includes('1/3 鏈'))
 const bulkId=session.id
 await click('syncShow')
 assert.equal(await p.locator('#syncCount').innerText(),'1 / 3')
 await click('syncHide')
 await launch()
 assert.equal(session.id,bulkId)
 assert(!await p.isVisible('#modal'))
 await click('syncShow')
 await p.locator('[data-chain=solana].waiting').waitFor()
 assert.equal(await p.locator('#syncCount').innerText(),'1 / 3')
 await p.getByText('全部鏈同步結果').waitFor({timeout:6500})
 assert.deepEqual(hits,{sol:2,eth:1,arb:1})
 assert.equal(await p.locator('#modal .primary').textContent(),'重試 Arbitrum')
 await screen('bulk-result')
 assert((await p.innerText('#modal')).includes('403'))
 await p.locator('#modal .failed .syncEvents summary').click()
 assert((await p.innerText('#modal .failed')).includes('eth_getBalance'))
 assert(!(await p.innerText('#modal')).includes('secret-path'))
 deny=false
 await click('ok')
 await p.waitForSelector('#modal',{state:'hidden'})
 assert.deepEqual(hits,{sol:2,eth:1,arb:2})
 assert.deepEqual(Object.keys(JSON.parse(store.profile).holdings).sort(),['arbitrum','ethereum','solana'])
 // Remembered scopes start one batch, minimized, on a fresh launch only.
 const originalPrices=store.prices
 store.profile=JSON.stringify({...JSON.parse(store.profile),online:true})
 store.prices='{}'
 let finishPrices
 marketReply=url=>url.includes('/simple/price')?new Promise(resolve=>{
   finishPrices=()=>resolve({solana:{usd:125},ethereum:{usd:150}})
 }):{}
 const beforeLaunch={...hits}
 const priorBatch=batch
 let finishLaunch
 const waiting=new Promise(resolve=>{finishLaunch=resolve})
 batch=async(url,body)=>{await waiting;return priorBatch(url,body)}
 await launch()
 await p.waitForSelector('#syncDock')
 await p.waitForSelector('#quoteDock')
 assert.equal(quoteStarts,offlineStarts+1)
 assert(quoteRun.automatic)
 assert.deepEqual(JSON.parse(quoteRun.plan).tickers,[])
 await screen('launch-both')
 assert(!await p.isVisible('#modal'))
 assert(JSON.parse(session.plan).automatic)
 assert(!await p.isVisible('.launchHint'))
 const batchId=session.id
 await returnToApp()
 assert.equal(session.id,batchId)
 assert.equal(quoteStarts,offlineStarts+1)
 assert(!await p.isVisible('#modal'))
 assert.deepEqual(JSON.parse(session.plan).jobs.map(j=>j.chain),['solana','ethereum','arbitrum'])
 assert(!JSON.parse(session.plan).jobs.find(j=>j.chain==='solana').tx)
 await click('wallet')
 await click('launchSync')
 assert.equal(await p.getAttribute('#main .launchSync','aria-checked'),'false')
 assert.equal(await p.getAttribute('#main .launchQuotes','aria-checked'),'true')
 finishPrices()
 await p.waitForSelector('#quoteDock',{state:'hidden'})
 assert.equal(JSON.parse(store.prices).entries['USD:solana'].series.at(-1)[1],125)
 assert(!await p.isVisible('#status'))
 finishLaunch()
 await p.waitForSelector('#syncDock',{state:'hidden'})
 for(const key of Object.keys(hits))assert.equal(hits[key],beforeLaunch[key]+1)
 batch=priorBatch
 const afterLaunch=count('query')
 await launch()
 assert.equal(count('query'),afterLaunch)
 // Quotes work with chain startup off. Returning to an active worker
 // and changing the device setting must neither replace nor cancel it.
 await p.waitForSelector('#quoteDock')
 const priceId=quoteRun.id
 await launch()
 assert.equal(quoteRun.id,priceId)
 assert.equal(quoteStarts,offlineStarts+2)
 await click('refresh');await click('launchQuotes')
 assert.equal(await p.getAttribute('#modal .launchSync','aria-checked'),'false')
 assert.equal(await p.getAttribute('#modal .launchQuotes','aria-checked'),'false')
 assert.equal(await p.getAttribute('#modal .returnQuotes','aria-checked'),'true')
 await click('returnQuotes')
 assert.equal(await p.getAttribute('#modal .returnQuotes','aria-checked'),'false')
 assert.equal(quoteRun.id,priceId)
 await click('close')
 finishPrices()
 await p.waitForSelector('#quoteDock',{state:'hidden'})
 marketReply=null
 const beforeDisabled=count('price')
 store.prices='{}'
 await launch()
 await returnToApp()
 await p.waitForTimeout(350)
 assert.equal(count('price'),beforeDisabled)
 assert.equal(count('query'),afterLaunch)
 assert.equal(quoteStarts,offlineStarts+2)
 await pull()
 await p.waitForSelector('#quoteDock',{state:'hidden'})
 assert.equal(quoteStarts,offlineStarts+3)
 // The return switch alone must not start pricing on a cold launch.
 await click('refresh');await click('launchSync');await click('returnQuotes');await click('close')
 await load()
 assert.equal(count('query'),afterLaunch)
 const verified=JSON.parse(store.profile)
 store.profile=JSON.stringify({...verified,raw:verified.raw.replace('eth.test','new.test')})
 store.prices='{}'
 const beforeChainsOnly=count('price'),beforeSync=last?.id
 await launch()
 // The dock can still be hidden while the launch request is being accepted.
 for(let i=0;i<200&&(last?.id===beforeSync||session);i++)await p.waitForTimeout(50)
 assert(last?.id!==beforeSync&&last.finished&&!session)
 await p.waitForSelector('#syncDock',{state:'hidden'})
 assert.equal(count('price'),beforeChainsOnly)
 assert.equal(quoteStarts,offlineStarts+3)
 assert.equal(JSON.parse(store.profile).online,true)
 assert(!await p.isVisible('#modal'))
 assert(!await p.isVisible('.launchHint'))
 assert.deepEqual(hits,{sol:beforeLaunch.sol+2,eth:beforeLaunch.eth+1,arb:beforeLaunch.arb+2})
 assert.deepEqual(JSON.parse(last.plan).jobs.map(j=>j.chain),['solana','arbitrum'])
 assert(!(await p.innerText('body')).includes('已同步 2 條鏈'))
 await click('wallet')
 assert.equal(await p.getAttribute('#main .launchQuotes','aria-checked'),'false')
 assert.equal(await p.getAttribute('#main .returnQuotes','aria-checked'),'true')
 assert.equal(await p.getAttribute('#main .launchSync','aria-checked'),'true')
 // An unlocked return to the wallet must refresh prices even when no
 // chart is visible. Chain approvals and the enabled sync switch stay idle.
 const priorQueries=count('query'),priorSyncs=serial,priorQuotes=quoteStarts
 marketReply=url=>url.includes('/simple/price')?new Promise(resolve=>{
   finishPrices=()=>resolve({solana:{usd:141},ethereum:{usd:160}})
 }):{}
 await p.evaluate(()=>{
   sessionStorage.quoteReturn='locked'
   document.dispatchEvent(new Event('visibilitychange'))
 })
 assert.equal(quoteStarts,priorQuotes)
 await returnToApp()
 await p.waitForSelector('#quoteDock')
 assert(quoteRun.automatic)
 assert.equal(quoteStarts,priorQuotes+1)
 assert(!await p.isVisible('#modal'))
 await returnToApp()
 assert.equal(quoteStarts,priorQuotes+1)
 assert(!await p.isVisible('#modal'))
 finishPrices()
 await p.waitForSelector('#quoteDock',{state:'hidden'})
 assert.equal(JSON.parse(store.prices).entries['USD:solana'].series.at(-1)[1],141)
 await p.evaluate(()=>window.onQuoteReturn())
 assert.equal(quoteStarts,priorQuotes+1)
 marketReply=null
 // If Android destroyed the screen while we were away, its pending
 // event must survive initialization without becoming a launcher start.
 await p.evaluate(()=>{sessionStorage.quoteReturn='ready'})
 await load()
 await p.waitForSelector('#quoteDock',{state:'hidden'})
 assert.equal(quoteStarts,priorQuotes+2)
 assert.equal(count('query'),priorQueries)
 assert.equal(serial,priorSyncs)
 // The opposite combination persists across a fresh launch. A skipped
 // return must not be replayed when the user later enables that switch.
 await click('wallet');await click('launchSync');await click('launchQuotes');await click('returnQuotes')
 assert.equal(await p.getAttribute('#main .launchQuotes','aria-checked'),'true')
 assert.equal(await p.getAttribute('#main .returnQuotes','aria-checked'),'false')
 await launch()
 await waitForRequests('price',1)
 await p.waitForSelector('#quoteDock',{state:'hidden'})
 assert.equal(quoteStarts,priorQuotes+3)
 const beforeSkipped=count('price')
 await returnToApp()
 assert.equal(await p.evaluate(()=>window.Luma.quoteReturnPending()),false)
 await click('refresh')
 assert.equal(await p.getAttribute('#modal .launchQuotes','aria-checked'),'true')
 assert.equal(await p.getAttribute('#modal .returnQuotes','aria-checked'),'false')
 assert.equal(await p.getAttribute('#modal .launchSync','aria-checked'),'false')
 await click('returnQuotes');await click('launchSync');await click('close')
 await p.evaluate(()=>window.onQuoteReturn())
 assert.equal(count('price'),beforeSkipped)
 assert.equal(quoteStarts,priorQuotes+3)
 assert.equal(serial,priorSyncs)
 console.log('PASS: independent launch and return quote switches, both settings surfaces and no replay')
 console.log('PASS: foreground quotes, duplicate callbacks, active worker and restored screen without new chain sync')
 // A zero-balance stock can become eligible after the startup snapshot.
 {
   const original={batch,marketReply,last}
   const existing='N'.repeat(44)
   const endpoint='https://node.test/'
   const scope=JSON.stringify(['solana',endpoint,[owner],[mint,existing],true,false,'spl-balance-v1',false])
   const profile={
     raw:'fiat: [USD]\ninclude_spl: true\ninclude_sol_stake: false\nsolana:\n  addresses: ['+owner+']\n  endpoint: '+endpoint+
       '\n  tokens:\n    '+mint+': {symbol: SPCXx, coingecko: spcxx}\n    '+existing+': {symbol: NVDAx, coingecko: nvdax}\n',
     approvals:{solana:{scope,tx:false}},online:true,stockView:true,equityApproved:true,equityLive:true,
     holdings:{solana:{'@native':0,[mint]:0,[existing]:1}},rows:[],sync:{},dates:{},costs:{},nativeDetails:{}
   }
   await p.evaluate(()=>{sessionStorage.mockSocket='yes'})
   for(const mode of ['quotes first','sync first','routed','unchanged','disabled','turned off','cancelled']){
     const before=quoteStarts,urls=[]
     let releaseChain,releasePrices
     const delayChain=new Promise(resolve=>{releaseChain=resolve})
     const delayPrices=new Promise(resolve=>{releasePrices=resolve})
     const held=mode==='unchanged'?1:0
     store.profile=JSON.stringify({...profile,chainQuotes:mode==='routed',holdings:{solana:{...profile.holdings.solana,[mint]:held}}})
     store.prices='{}'
     batch=async(url,body)=>{
       await delayChain
       const {method,params}=JSON.parse(body)
       if(method==='getBalance')return JSON.stringify({result:{value:0}})
       assert.equal(method,'getTokenAccountsByOwner')
       const value=params[1].programId.startsWith('Tokenkeg')?[mint,existing].map((token,i)=>({
         pubkey:(i?'Z':'Y').repeat(44),account:{data:{parsed:{info:{owner,mint:token,tokenAmount:{amount:'1000000',decimals:6}}}}}
       })):[]
       return JSON.stringify({result:{value}})
     }
     marketReply=async url=>{
       urls.push(url)
       if(url.includes('jup.ag'))return {So11111111111111111111111111111111111111112:{usdPrice:80,blockId:1,liquidity:50000}}
       if(url.includes('dexscreener.com'))return []
       if(url.includes('/simple/price')){
         await delayPrices
         return {solana:{usd:80},'spacex-xstocks':{usd:10},'nvidia-xstock':{usd:20}}
       }
       const symbol=new URL(url).pathname.split('/').at(-1)
       assert(['SPCX','NVDA'].includes(symbol),url)
       const t=Math.floor(Date.now()/1000)-10
       return {chart:{result:[{meta:{symbol,currency:'USD',instrumentType:'EQUITY',regularMarketTime:t,
         regularMarketPrice:symbol==='SPCX'?125:75,dataGranularity:'1h'},timestamp:[t-86400,t],indicators:{quote:[{close:[60,70]}]}}]}}
     }
     await p.evaluate(disabled=>{localStorage.launchQuotes=disabled?'off':'on'},mode==='disabled')
     await launch()
     assert(session&&JSON.parse(session.plan).automatic)
     // The background worker can start before its dock is first painted.
     await p.waitForSelector('#syncDock')
     if(mode!=='disabled'){
       assert(quoteRun?.automatic)
       const plan=JSON.parse(quoteRun.plan)
       if(mode==='routed')assert.deepEqual(plan.assets,[{chain:'solana',assetId:'@native',coingecko:'solana'}])
       assert.equal(plan.tickers.includes('SPCX'),!!held)
       assert.equal(plan.charts.some(([,ticker])=>ticker==='SPCX'),!!held)
     }
     if(mode==='cancelled'){await click('quoteShow');await click('quoteCancel')}
     if(mode!=='sync first'){
       releasePrices()
       await p.waitForSelector('#quoteDock',{state:'hidden'})
     }
     if(mode==='turned off'){await click('wallet');await click('launchQuotes')}
     if(mode==='quotes first')await click('wallet')
     // The dock is also hidden before the startup worker attaches.
     await p.waitForSelector('#syncDock')
     releaseChain()
     await p.waitForSelector('#syncDock',{state:'hidden'})
     assert.equal(JSON.parse(store.profile).holdings.solana[mint],1)
     if(mode==='sync first'){
       assert.equal(quoteStarts,before+1)
       releasePrices()
     }
     if(mode==='quotes first'||mode==='sync first'||mode==='routed'){
       for(let n=0;n<80&&!JSON.parse(store.prices).stocks?.SPCX;n++)await p.waitForTimeout(50)
       const spcx=JSON.parse(store.prices).stocks?.SPCX
       assert.equal(spcx?.price,125,mode)
       assert(spcx.series.length>1)
       assert.deepEqual(await p.evaluate(()=>JSON.parse(stockRequests.at(-1).symbols)),['NVDA','SPCX'])
       assert.equal(urls.filter(url=>url.includes('/SPCX?')).length,1)
       assert.equal(urls.filter(url=>url.includes('/NVDA?')).length,1)
       assert.equal(urls.filter(url=>url.includes('/simple/price')).length,1)
       assert.equal(urls.filter(url=>url.includes('jup.ag')).length,mode==='routed'?1:0)
       if(mode==='quotes first')await click('home')
       await p.locator('.big').filter({hasText:'$200.00'}).waitFor()
     }else{
       await p.waitForTimeout(350)
       assert.equal(quoteStarts,before+(mode==='disabled'?0:1))
       if(mode==='disabled')assert.equal(urls.length,0)
       if(mode==='cancelled'||mode==='turned off')assert(!urls.some(url=>url.includes('/SPCX?')))
     }
     await p.waitForSelector('#quoteDock',{state:'hidden'})
   }
   await p.evaluate(()=>{delete sessionStorage.mockSocket})
   ;({batch,marketReply,last}=original)
   console.log('PASS: newly held stocks and history after startup sync in either order, no repeat or disabled/cancelled work')
 }
 store.profile=JSON.stringify({...verified,online:false})
 store.prices=originalPrices
 Object.assign(hits,beforeLaunch)
 await load()
 console.log('PASS: four independent startup settings, minimized parallel jobs, cache, single worker and manual override')
 console.log('PASS: fresh launch consent, settings persistence, minimized all-chain sync, service reattachment, disable during sync, changed endpoints')
 await p.setViewportSize({width:320,height:680})
 await screen('bulk-narrow')
 limited=1
 await click('syncAll')
 await p.locator('[data-chain=solana].waiting').waitFor()
 await p.locator('[data-chain=arbitrum].done').waitFor()
 await p.locator('[data-chain=ethereum].done').waitFor()
 assert((await p.locator('[data-action=cancel]').boundingBox()).width>=100)
 await click('cancel')
 await p.getByText('同步已暫停').waitFor()
 assert.equal(hits.sol,3)
 await screen('bulk-pause')
 await click('ok')
 await p.waitForSelector('#modal',{state:'hidden',timeout:6500})
 assert.deepEqual(hits,{sol:4,eth:2,arb:3})
 // Changing only one endpoint requires consent again. No calls until approved.
 await click('wallet');await click('edit','ethereum')
 await p.fill('#endpoint','https://eth.test/other');await click('ok')
 await click('home')
 await click('syncAll')
 assert.equal(await p.locator('.nodeReview:has-text("待確認")').count(),1)
 assert.equal(await p.locator('#tx').count(),0)
 await click('close')
 assert.deepEqual(hits,{sol:4,eth:2,arb:3})
 await click('wallet');await click('raw')
 await p.fill('#yaml',config+'sei:\n  addresses: [invalid]\n');await click('ok')
 await click('home');await click('syncAll')
 assert((await p.innerText('#modal')).includes('略過 Sei'))
 for(const input of await p.locator('input[id^=discover-]').all())await input.uncheck()
 await click('ok')
 await p.getByText('全部鏈同步結果').waitFor()
 assert.equal(await p.locator('#modal .done').count(),3)
 assert((await p.innerText('#modal')).includes('略過 Sei'))
 assert.deepEqual(hits,{sol:5,eth:3,arb:4})
 // Pause via notification with the activity gone, then complete the retry
 // without any visible screen. Reopening must not submit an extra request.
 await click('close')
 limited=1
 visible=false
 await click('syncOne');await click('approve','solana')
 await p.locator('[data-chain=solana].waiting').waitFor()
 assert.equal(await p.locator('#syncCount').count(),0)
 assert.equal(await p.locator('#syncLines .chainMeter').count(),1)
 assert.equal(await p.locator('#syncLines .chainMeter').evaluate(b=>b.max),3)
 assert((await p.innerText('#syncHint')).includes('允許'))
 assert.equal(JSON.parse(session.plan).all,false)
 await screen('single-wait')
 await p.goto('about:blank')
 await pause()
 await worker.waitForTimeout(200)
 assert.equal(session.finished,true)
 await load()
 assert(!await p.isVisible('#modal'))
 await click('syncShow')
 await p.getByText('同步已暫停',{exact:true}).waitFor()
 assert.equal(session,null)
 assert.deepEqual(hits,{sol:6,eth:3,arb:4})
 await click('ok')
 await p.locator('[data-chain=solana].waiting').waitFor()
 await p.goto('about:blank')
 await worker.waitForTimeout(3400)
 assert.equal(session.finished,true)
 assert.deepEqual(hits,{sol:7,eth:3,arb:4})
 await load()
 assert.equal(session,null)
 assert.deepEqual(hits,{sol:7,eth:3,arb:4})
 // Verify an in-flight detail survives an entire circuit of throttled providers.
 await click('wallet');await click('edit','solana')
 await p.fill('#backups','https://sol.test/duplicate')
 await click('ok');assert(await p.isVisible('#error'))
 await p.fill('#backups','https://backup.test/token?key=privateKey')
 await screen('backup-edit')
 await click('ok')
 const localProfile=JSON.parse(store.profile)
 assert(!localProfile.approvals.solana)
 assert(!localProfile.raw.includes('backup.test'))
 assert.deepEqual(localProfile.solanaNodes,['https://backup.test/token?key=privateKey'])
 await click('export');await click('ok')
 assert(!saved.includes('backup.test'))
 await click('syncOne');await click('approve','solana')
 assert((await p.innerText('#modal')).includes('backup.test'))
 assert(!(await p.innerText('#modal')).includes('privateKey'))
 await screen('backup-consent')
 assert(await p.isChecked('#tx'))
 const signatures=Array.from({length:42},(_,i)=>'s'.repeat(86)+'123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[i]+'T')
 const resolved=new Set()
 let heads=0,throttled=0
 visible=true
 const hosts=[]
 batch=(url,body)=>{
   const {method,params}=JSON.parse(body)
   hosts.push(new URL(url).host)
   if(method==='getBalance')return JSON.stringify({result:{value:1e9}})
   if(method==='getTokenAccountsByOwner')return JSON.stringify({result:{value:[]}})
   if(method==='getSignaturesForAddress'){
     heads++
     return JSON.stringify({result:signatures.map(signature=>({signature}))})
   }
   assert.equal(method,'getTransaction')
   if(resolved.size===3&&throttled++<2)return {status:429,retryAfterMs:3200}
   assert(!resolved.has(params[0]))
   resolved.add(params[0])
   return JSON.stringify({result:{transaction:{signatures:[params[0]]},blockTime:1700000000,
      meta:{err:null,preTokenBalances:[],postTokenBalances:[]}}})
 }
 await click('ok')
 await p.locator('[data-chain=solana].waiting').waitFor()
 assert((await p.innerText('#syncLines')).includes('主節點'))
 assert(!(await p.innerText('#syncLines')).includes('privateKey'))
 assert(!(await p.innerText('#syncLines')).includes('secret-path'))
 assert.deepEqual(await p.locator('#syncLines .chainMeter').evaluate(b=>[b.value,b.max]),[3,42])
 await screen('spl-cycle')
 await p.goto('about:blank')
 await worker.waitForTimeout(4250)
 await load()
 assert(!await p.isVisible('#modal'))
 await p.evaluate(()=>{sessionStorage.notification='yes'})
 await load()
 await p.evaluate(()=>{delete sessionStorage.notification})
 const meter=await p.locator('#syncLines .chainMeter').evaluate(b=>[b.value,b.max])
 assert(meter[0]>3&&meter[0]<42)
 assert.equal(meter[1],42)
 await screen('spl-progress')
 await click('syncMin')
 await click('market')
 await p.fill('#search','bitcoin')
 await click('watchChoose','coin:bitcoin')
 await p.locator('.destination input').first().check()
 await p.waitForSelector('.destination[aria-busy]',{state:'detached'})
 assert(JSON.parse(store.profile).watchlist.lists[0].token.includes('coin:bitcoin'))
 await click('close')
 await p.fill('#search','SOL')
 await screen('sync-mini')
 await p.getByText('同步完成 · 查看結果').waitFor({timeout:36000})
 assert(await p.isHidden('#modal'))
 assert(JSON.parse(store.profile).watchlist.lists[0].token.includes('coin:bitcoin'))
 assert.equal(await p.inputValue('#search'),'SOL')
 assert.equal(await p.evaluate(()=>document.activeElement.id),'search')
 await click('syncShow')
 await p.getByText('Solana 同步結果').waitFor()
 assert.deepEqual(await p.locator('.done .chainMeter').evaluate(b=>[b.value,b.max]),[42,42])
 assert.deepEqual(hosts.slice(0,8),Array(8).fill('sol.test'))
 assert.equal(hosts[8],'backup.test')
 assert(hosts.slice(9).every(h=>h==='sol.test'))
 assert.equal(resolved.size,42)
 assert.equal(heads,1)
 assert.equal(JSON.parse(store.profile).sync[owner].complete,true)
 // Upgrade a profile that had the default mainnet, no manual backup, and
 // "don't ask again" enabled on 1.3.2. No live wallet or providers involved.
 const mainnet='https://api.mainnet-beta.solana.com/'
 const primaryOnly='include_spl: true\nsolana:\n  addresses: ['+owner+']\n'
 const old=JSON.parse(store.profile)
 delete old.solanaAuto
 delete old.solanaDirectory
 Object.assign(old,{raw:primaryOnly,solanaNodes:[],cooldowns:{},sync:{},rows:[],approvals:{
   solana:{tx:true,scope:JSON.stringify(['solana',mainnet,[owner],[],true,false])}
 }})
 store.profile=JSON.stringify(old)
 const publicNode='https://solana-rpc.publicnode.com/'
 const official='https://api.mainnet.solana.com/'
 const tatum='https://solana-mainnet.gateway.tatum.io/'
 const catalog=(...list)=>JSON.stringify({endpoints:list.map(http=>({network:'mainnet',http,auth:null}))})
 directoryData=catalog(official,mainnet,publicNode,tatum,'https://not-a-node.org/?key=secret')
 const fetched=()=>count('solanaDirectory')
 const baseFetch=fetched()
 const rpcEvents=[]
 let primaryLimit=0,switched=0,releaseTx,failScan=false
 const detailIds=[]
 batch=async(url,body)=>{
   const {method,params,id}=JSON.parse(body)
   rpcEvents.push([url,method])
   if(method==='getGenesisHash'){
     assert.deepEqual(params,[])
     switched=Date.now()
     return JSON.stringify({id,result:'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'})
   }
   if(method==='getBalance')return JSON.stringify({result:{value:1e9}})
   if(method==='getTokenAccountsByOwner')return JSON.stringify({result:{value:[]}})
   if(method==='getSignaturesForAddress'){
     if(failScan==='once'&&url===mainnet)return {status:429,retryAfterMs:60000}
     if(failScan==='once'&&url===publicNode)return JSON.stringify({id,error:{code:-32011,message:'PRIVATE_RESPONSE'}})
     if(failScan==='all')return JSON.stringify({id,error:{code:-32004,message:'PRIVATE_RESPONSE'}})
     return JSON.stringify({result:params[1].until?[]:signatures.slice(0,3).map(signature=>({signature}))})
   }
   assert.equal(method,'getTransaction')
   if(!primaryLimit){
     primaryLimit=Date.now()
     return {status:429,retryAfterMs:60000}
   }
   detailIds.push(signatures.indexOf(params[0]))
   assert.equal(params[1].maxSupportedTransactionVersion,1)
   assert.equal(params[1].encoding,detailIds.length===4?'json':'jsonParsed')
   if(detailIds.length===1)return JSON.stringify({id,error:{code:-32015,message:'do not expose node error'}})
   if(detailIds.length===2)await new Promise(resolve=>{releaseTx=resolve})
   return JSON.stringify({id,result:{transaction:{signatures:[params[0]]},blockTime:1700000000,
     meta:{err:null,preTokenBalances:[],postTokenBalances:[]}}})
 }
 await load()
 assert.equal(fetched(),baseFetch)
 await click('syncOne');await click('approve','solana')
 assert.equal(fetched(),baseFetch+1)
 assert.equal(rpcEvents.length,0)
 assert.deepEqual(await p.locator('.backupReview li').allTextContents(),[publicNode,tatum,official].map(url=>new URL(url).host))
 assert(await p.isChecked('#tx'))
 assert(!await p.isChecked('#remember'))
 await screen('auto-review')
 await p.check('#remember')
 await click('ok')
 await p.getByText(/稍後補查 1 筆/).waitFor()
 assert((await p.innerText('#syncLines')).includes('備援 1 · solana-rpc.publicnode.com'))
 assert(!(await p.innerText('#syncLines')).includes('do not expose'))
 assert(switched>=primaryLimit&&switched-primaryLimit<3000)
 await screen('auto-switch')
 await p.locator('#syncLines .syncEvents summary').click()
 assert((await p.innerText('#syncLines .syncEvents')).includes('交易版本不相容（-32015）'))
 assert((await p.innerText('#syncLines .syncEvents')).includes('支援至 v1'))
 assert((await p.innerText('#syncLines .syncEvents')).includes('限流 429'))
 assert(!(await p.innerText('#syncLines')).includes('do not expose'))
 await screen('sync-events')
 // The first event is visible before the next paced detail has been sent.
 for(let i=0;i<80&&!releaseTx;i++)await p.waitForTimeout(50)
 assert.equal(typeof releaseTx,'function')
 const runId=session.id
 await click('syncMin')
 assert(await p.isHidden('#modal'))
 assert(await p.isVisible('#syncDock'))
 await click('pie')
 await click('wallet')
 for(const key of ['edit','add','editToken','walletGroups','fiat']){
   await click(key,key==='edit'?'solana':undefined)
   assert(await p.isHidden('#modal'))
   assert((await p.innerText('#status')).includes('請先暫停'))
 }
 await click('appearance');await click('theme','oled')
 await click('prices');await click('ok')
 await click('prices')
 assert.match(await p.innerText('[data-action=tradeGap]'),/Yahoo Finance · 3%/)
 await click('tradeGap')
 await p.fill('#tradeGap','2.75')
 await click('ok')
 assert.equal(display.tradeGapBps,275)
 assert.equal(session.id,runId)
 await click('home')
 await click('span','365')
 await click('currency')
 for(const unit of ['EUR','TIA','SOL','ATOM','OSMO'])assert.equal(await p.locator('[data-action="unit"][data-id="'+unit+'"]').count(),1)
 const currencyRequests=count('price')
 await click('unit','TWD')
 // Pull-to-refresh stays disabled until the background currency update ends.
 await waitForRequests('price',currencyRequests+1)
 await p.waitForSelector('#quoteDock',{state:'hidden'})
 const beforePull=count('price')
 let resumePrices
 marketReply=url=>url.includes('/simple/price')?new Promise(resolve=>{resumePrices=()=>resolve({})}):{}
 await pull()
 await waitForRequests('price',beforePull+1,false)
 assert(count('price')>beforePull)
 assert.equal(await p.innerText('.periods .on'),'1年')
 await p.locator('#quoteDock').waitFor()
 assert(await p.evaluate(()=>document.querySelector('#quoteDock').getBoundingClientRect().bottom<=
   document.querySelector('#syncDock').getBoundingClientRect().top))
 await screen('sync-mini-home')
 await click('quoteShow')
 assert(await p.isVisible('#quoteProgress'))
 assert(await p.evaluate(()=>goBack()))
 await click('syncAll')
 assert(await p.isVisible('#syncLines'))
 assert.equal(await p.evaluate(()=>goBack()),true)
 await p.evaluate(()=>window.showWalletSync())
 assert(await p.isVisible('#syncLines'))
 await click('close')
 assert.equal(session.id,runId)
 assert.equal(fetched(),baseFetch+1)
 await click('wallet');await click('appearance')
 marketReply=null
 resumePrices()
 await p.waitForFunction(()=>document.querySelector('#quoteDock').hidden)
 assert.equal(await p.innerText('#modal h2'),'外觀')
 assert.equal(session.id,runId)
 releaseTx()
 await p.waitForFunction(()=>document.querySelector('#syncDock').hidden)
 assert.equal(await p.innerText('#modal h2'),'外觀')
 assert.equal(await p.innerText('nav button.selected'),'錢包')
 assert.equal(JSON.parse(store.profile).currency,'TWD')
 assert.equal(JSON.parse(store.profile).online,true)
 assert.equal(JSON.parse(store.profile).tradeGapBps,275)
 await click('close');await click('home')
 assert.deepEqual(detailIds,[0,1,2,0])
 assert.equal(JSON.parse(store.profile).sync[owner].complete,true)
 assert.deepEqual(rpcEvents.slice(4,7),[[mainnet,'getTransaction'],[publicNode,'getGenesisHash'],[publicNode,'getTransaction']])
 const beforePageFailure=rpcEvents.length
 failScan='once'
 await click('syncAll')
 await p.waitForSelector('#modal',{state:'hidden'})
 assert.deepEqual(rpcEvents.slice(beforePageFailure).filter(e=>e[1]==='getSignaturesForAddress').slice(-2),
   [[publicNode,'getSignaturesForAddress'],[tatum,'getSignaturesForAddress']])
 assert.equal(JSON.parse(store.profile).sync[owner].complete,true)
 assert.equal(fetched(),baseFetch+2)
 assert.equal(detailIds.length,4)
 const beforeChanged=rpcEvents.length
 directoryData=catalog(publicNode,official)
 await launch()
 await p.locator('#dockLabel').filter({hasText:'待確認'}).waitFor()
 assert(!await p.isVisible('#modal'))
 assert.equal(rpcEvents.length,beforeChanged)
 assert.equal(fetched(),baseFetch+3)
 await click('syncShow')
 assert((await p.innerText('#modal')).includes('請重新確認節點與同步範圍'))
 await click('close')
 await click('syncAll')
 await p.locator('.backupReview').waitFor()
 assert.equal(fetched(),baseFetch+4)
 assert.equal(await p.locator('.backupReview li').count(),2)
 assert.equal(rpcEvents.length,beforeChanged)
 assert((await p.innerText('.backupReview')).includes('交易清單查詢失敗'))
 failScan='all'
 await click('ok')
 await p.getByText(/交易清單暫時無法取得/).waitFor()
 assert((await p.innerText('#syncLines')).includes('接續同一頁'))
 assert(!(await p.innerText('#syncLines')).includes('PRIVATE_RESPONSE'))
 assert((await p.innerText('#syncLines')).includes('交易清單重查 2 次'))
 await screen('history-wait')
 await click('cancel')
 await p.getByText('同步已暫停').waitFor()
 const beforeRetry=rpcEvents.length
 directoryData=catalog(publicNode,tatum,official)
 await click('ok')
 await p.locator('.backupReview').waitFor()
 assert.equal(fetched(),baseFetch+5)
 assert.equal(rpcEvents.length,beforeRetry)
 assert.equal(await p.locator('.backupReview li').count(),3)
 failScan=false
 await click('ok')
 await p.getByText('全部鏈同步結果').waitFor()
 assert(!rpcEvents.slice(beforeRetry).some(e=>e[1]==='getBalance'))
 await click('close')
 directoryData='invalid'
 await click('syncOne');await click('approve','solana')
 assert.equal(fetched(),baseFetch+6)
 assert((await p.innerText('.directoryStatus')).includes('沿用上次清單'))
 await click('close')
 await click('wallet');await click('edit','solana')
 await p.locator('.walletForm summary').click()
 assert(await p.isChecked('#solanaAuto'))
 assert.equal(await p.inputValue('#backups'),'')
 await screen('auto-preferences')
 await p.uncheck('#solanaAuto')
 await click('ok')
 await click('export');await click('ok')
 assert.equal(saved,primaryOnly)
 await click('syncAll')
 assert.equal(fetched(),baseFetch+6)
 assert.equal(await p.locator('.backupReview').count(),0)
 await click('close')
 assert(records.filter(([op])=>op==='solanaDirectory').every(([,value])=>value===''))
 // A worker startup failure must survive closing the sheet and a cold launch.
 failWorker=true
 const beforeFailure=rpcEvents.length
 await click('syncAll');await click('ok')
 await p.getByText('同步中斷',{exact:true}).waitFor()
 assert((await p.innerText('#modal')).includes('無法讀取加密資料'))
 await click('close')
 failWorker=false
 await load()
 assert((await p.innerText('#syncDock')).includes('查看原因'))
 await click('syncShow')
 assert((await p.innerText('#modal')).includes('最近同步紀錄'))
 assert((await p.innerText('#modal')).includes('無法讀取加密資料'))
 assert(!JSON.stringify(last).includes(owner))
 await screen('saved-failure')
 await click('close')
 last.finished=false
 last.failed=false
 last.reason=''
 await load()
 await click('wallet');await click('report')
 assert((await p.innerText('#modal')).includes('沒有收到結束訊號'))
 assert.equal(rpcEvents.length,beforeFailure)
 await click('close')
 // The user can reopen the app before Android redelivers the original request.
 assert.equal(typeof restoreListener,'function')
 session={...last,failed:false,reason:'',recovery:'process',recoveries:1,token:String(++serial)}
 restoreListener(JSON.stringify(session))
 await p.locator('#syncDock progress').waitFor()
 await click('syncShow')
 assert(await p.isVisible('#syncLines'))
 assert((await p.innerText('#recovery')).includes('已恢復 1 次'))
 publish({finished:true,failed:true,reason:'timeout'})
 await p.getByText('同步中斷',{exact:true}).waitFor()
 assert((await p.innerText('#modal')).includes('已達 Android 背景同步時限'))
 await click('close')
 assert.equal(rpcEvents.length,beforeFailure)
 // Use a fresh synthetic run without the earlier provider's 60 second
 // Retry-After. Actual retries must not bypass a saved cooldown.
 store.profile=JSON.stringify({...JSON.parse(store.profile),cooldowns:{}})
 await load()
 // Missing details must remain visible, recover automatically and preserve the cursor.
 let attempts=0
 const missing=signatures[3]
 batch=async(url,body)=>{
   const {id,method}=JSON.parse(body)
   if(method==='getBalance')return JSON.stringify({result:{value:1e9}})
   if(method==='getTokenAccountsByOwner')return JSON.stringify({result:{value:[]}})
   if(method==='getSignaturesForAddress')return JSON.stringify({result:[{signature:missing}]})
   assert.equal(method,'getTransaction')
   if(++attempts===1)return JSON.stringify({id,result:null})
   return JSON.stringify({id,result:{transaction:{signatures:[missing]},blockTime:1700000000,
       meta:{err:null,preTokenBalances:[],postTokenBalances:[]}}})
 }
 await click('syncAll');await click('ok')
 await p.getByText(/尚缺 1 筆交易明細/).waitFor()
 assert(await p.isVisible('#syncLines .waiting'))
 await p.getByText('全部鏈同步結果').waitFor({timeout:6000})
 assert.equal(attempts,2)
 await click('close');await load()
 await click('wallet');await click('report')
 await p.locator('#modal .syncEvents summary').click()
 assert((await p.innerText('#modal')).includes('節點沒有這筆明細'))
 assert((await p.innerText('#modal')).includes('已更新餘額'))
 assert(!JSON.stringify(last).includes(missing))
 await screen('saved-recovery')
 // A previous version recorded a negative transfer leg but omitted the
 // balance. Index queries on this mock provider silently omit the position.
 await click('close')
 const bob='C'.repeat(44)
 const configReview=`include_spl: true
solana:
  endpoint: https://verify.test/
  addresses: [${owner}, ${bob}]
  portfolio:
    name: Portfolio
    tokens:
      ${mint}: {symbol: TESTx, coingecko: test-xstock}
`
 const oldRow={signature:sig,owner,slot:123,time:1700000000000,deltas:{[mint]:-2}}
 const oldState={...JSON.parse(store.profile),solanaAuto:false,solanaNodes:[],solanaDirectory:[],raw:configReview,
   holdings:{solana:{'@native':0}},currency:'USD',rows:[oldRow],sync:{},approvals:{},cooldowns:{},online:false,splChecked:0,review:null}
 // A balance-only grant and a newer cached head must not hide earlier
 // purchases. Repair is one-shot unless the user asks to remember it.
 {
   const ge='XsfsBjSZoXXKJsxoSt8TyLYsjhBAKFaDPZTCQbFRirP',tdg='XsaY4eSxkNswy2kg8j7CWS7v154y5kkxYRiqX2ffpVZ'
   const usdc='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
   const raw=`include_spl: true
include_sol_stake: false
solana:
  addresses: [${owner}]
  endpoint: https://verify.test/
  tokens:
    ${ge}: {symbol: GEx, coingecko: ge-xstock}
    ${tdg}: {symbol: TDGx, coingecko: tdg-xstock}
`
   const approvals={solana:{tx:false,scope:JSON.stringify(['solana','https://verify.test/',[owner],[ge,tdg].sort(),true,false,'spl-balance-v1',false])}}
   const buys=['G'.repeat(88),'T'.repeat(88)],holdings={solana:{[ge]:0.05307875,[tdg]:0.02}}
   const sync={[owner]:{cursors:{[owner]:{head:sig,ranges:[]}},checked:[sig],complete:true}}
   store.profile=JSON.stringify({...oldState,raw,holdings,rows:[],sync,approvals,stockView:false})
   let details=0,reads=0,direct=false
   batch=async(url,body)=>{
     const {id,method,params}=JSON.parse(body)
     const reply=result=>JSON.stringify({id,result})
     reads++
     if(method==='getBalance')return reply({value:1e9})
     const token=i=>({owner,mint:[ge,tdg][i],uiTokenAmount:{amount:i?'2000000':'5307875',decimals:8}})
     if(method==='getMultipleAccounts')return reply({context:{slot:120},value:params[0].map(()=>null)})
     if(method==='getTokenAccountsByOwner')return reply({value:params[1].programId.startsWith('Tokenz')?[0,1].map(i=>{
       const info={...token(i),tokenAmount:token(i).uiTokenAmount}
       return {pubkey:(i?'R':'S').repeat(44),account:{data:{parsed:{info}}}}
     }):[]})
     if(method==='getSignaturesForAddress'){
       assert(!direct)
       return reply(params[0]===owner&&!params[1].until?[sig,...buys].map(signature=>({signature})):[])
     }
     assert.equal(method,'getTransaction')
     if(params[0]===sig)return reply({transaction:{signatures:[sig]},slot:105,blockTime:1700000005,
       meta:{err:null,preTokenBalances:[],postTokenBalances:[]}})
     const i=buys.indexOf(params[0])
     assert(i>=0)
     details++
     return reply({transaction:{signatures:[params[0]]},slot:100+i,blockTime:1700000000+i,
       meta:{err:null,preTokenBalances:[{owner,mint:usdc,uiTokenAmount:{amount:'19213800',decimals:6}}],postTokenBalances:[token(i)]}})
   }
   await load()
   await click('asset','solana:'+ge)
   assert.match(await p.innerText('#main'),/目前只自動更新餘額/)
   await click('repairTrades')
   assert.match(await p.innerText('#modal'),/最近 100 筆交易/)
   assert.equal(reads,0)
   assert.equal(await p.isChecked('#remember'),false)
   await click('ok')
   await p.getByText('Solana 同步結果',{exact:true}).waitFor({timeout:9000})
   assert.equal(details,2)
   assert.deepEqual(JSON.parse(store.profile).approvals,approvals)
   assert.equal(JSON.parse(store.profile).rows.length,2)
   await click('close')
   assert.equal(await p.locator('.trade').count(),1)
   await click('movement')
   assert.match(await p.innerText('#modal'),/USDC 淨支出\s*19\.2138/)
   await click('close')
   await load()
   await click('asset','solana:'+tdg)
   assert.equal(await p.locator('.trade').count(),1)
   // Test a completely unavailable index and one previously recorded buy.
   direct=true
   const restored=JSON.parse(store.profile)
   store.profile=JSON.stringify({...restored,rows:restored.rows.filter(r=>r.signature===buys[0])})
   await load()
   await click('asset','solana:'+tdg)
   await click('repairTrades')
   const before=reads
   await p.fill('#repairLinks','https://example.com/tx/'+buys[1])
   await click('ok')
   assert.match(await p.innerText('#error'),/完整的 Solscan/)
   assert.equal(reads,before)
   await p.fill('#repairLinks',buys.map(key=>'https://solscan.io/tx/'+key).join('\n'))
   await screen('repair-links')
   await click('ok')
   await p.getByText('Solana 同步結果',{exact:true}).waitFor({timeout:9000})
   assert.match(await p.innerText('#modal'),/連結 1 · 已有紀錄\s*連結 2 · 已補回/)
   assert(!JSON.stringify(last).includes(buys[0]))
   assert.equal(JSON.parse(store.profile).rows.length,2)
   assert.deepEqual(JSON.parse(store.profile).approvals,approvals)
   await click('close')
   assert.equal(await p.locator('.trade').count(),1)
   await click('movement')
   assert.match(await p.innerText('#modal'),/USDC 淨支出\s*19\.2138/)
   await click('close')
   console.log('PASS: recovered GEx and TDGx behind a newer head without extending a balance-only grant')
   // Neither mint is configured, and both owner indexes return nothing.
   // Only the stock accounts themselves have a balance and transaction index.
   const sources=['Dnh5dSHBkcv4eF1TMxKnwqJmhNyuTq7gGxjxUtrk3Kn3','CP4rsMAQujhqE1eM2eyH56RBqYkz9SXKH1G2umQ9WdRr']
   const {base58}=await import('../app/src/main/assets/vendor/protocol.js')
   const amounts=['5307875','2000000']
   const record=i=>{
     const bytes=Buffer.alloc(109)
     bytes.set(base58.decode([ge,tdg][i]))
     bytes.set(base58.decode(owner),32)
     bytes.writeBigUInt64LE(BigInt(amounts[i]),64)
     bytes[108]=1
     return {owner:'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',data:[bytes.toString('base64'),'base64']}
   }
   const previous=batch
   let batches=0
   direct=false
   batch=(url,body)=>{
     const {id,method,params}=JSON.parse(body)
     const reply=value=>JSON.stringify({id,result:{context:{slot:123},value}})
     if(method==='getTokenAccountsByOwner')return reply([])
     if(method==='getMultipleAccounts'){
       batches++
       assert(body.length<=4096&&params[0].length<=80)
       assert.deepEqual(params[1].dataSlice,{offset:0,length:109})
       return reply(params[0].map(key=>sources.includes(key)?record(sources.indexOf(key)):null))
     }
     const i=sources.indexOf(params[0])
     if(method==='getTokenAccountBalance'){
       assert(i>=0)
       return reply({amount:amounts[i],decimals:8})
     }
     if(method==='getSignaturesForAddress')return JSON.stringify({id,result:i<0?[]:[{signature:buys[i],slot:100+i}]})
     return previous(url,body)
   }
   store.profile=JSON.stringify({...oldState,raw:raw.split('  tokens:')[0],holdings:{solana:{'@native':1}},stockView:false,
     rows:[{owner,signature:buys[1],time:1700000001000,slot:101,deltas:{[usdc]:-19.2138}}],
     sync:{[owner]:{checked:[buys[0]],complete:true}},approvals:{}})
   await load()
   await click('holdings')
   for(const name of ['TDGx','GEx']){
     await p.fill('#search',name)
     assert.match(await p.innerText('#results'),/補查 Solana 交易/)
     assert.equal(await p.locator('#results .asset').count(),0)
   }
   await click('repairTrades')
   assert.equal(await p.inputValue('#repairLinks'),'')
   assert.equal(batches,0)
   await click('ok')
   await p.getByText('Solana 同步結果',{exact:true}).waitFor({timeout:20000})
   assert(batches>1)
   assert.match(await p.innerText('#modal'),/查到 2 檔 xStocks 有餘額/)
   assert.match(await p.innerText('#modal'),/補齊已有交易的收款 · 1/)
   assert.match(await p.innerText('#modal'),/這些股票都有收款紀錄/)
   const repaired=JSON.parse(store.profile)
   assert.equal(repaired.rows.length,2)
   assert.equal(repaired.holdings.solana[ge],0.05307875)
   assert.equal(repaired.holdings.solana[tdg],0.02)
   assert.deepEqual(repaired.approvals,{})
   await click('close')
   for(const [name,id] of [['GEx',ge],['TDGx',tdg]]){
     await load()
     await click('holdings')
     await p.fill('#search',name)
     await click('asset','solana:'+id)
     assert.equal(await p.locator('.trade').count(),1)
     await click('movement')
     assert.match(await p.innerText('#modal'),/USDC 淨支出\s*19\.2138/)
     await click('close')
   }
   console.log('PASS: blank repair from search discovered unconfigured GEx and TDGx despite empty wallet indexes')
   // Removing a fully sold xStock keeps its receipts searchable without
   // putting it back into the current portfolio or granting live quotes.
   const sale={signature:'S'.repeat(88),owner,time:1700000009000,slot:109,deltas:{[ge]:-0.05307875,[usdc]:20}}
   delete repaired.holdings.solana[ge]
   store.profile=JSON.stringify({...repaired,rows:[sale,...repaired.rows]})
   await load()
   await click('holdings')
   const geResult=p.locator('#results [data-action=asset][data-id="solana:'+ge+'"]')
   assert.equal(await geResult.count(),0)
   await p.fill('#search','GEx')
   await geResult.click()
   await p.locator('.trade').nth(1).waitFor()
   assert.equal(await p.locator('.trade').count(),2)
   console.log('PASS: closed GEx stays out of current holdings but both transactions are searchable')
 }
 store.profile=JSON.stringify(oldState)
 last=null
 const checks=[]
 let releaseIndex
 batch=async(url,body)=>{
   assert.equal(url,'https://verify.test/')
   const {id,method,params}=JSON.parse(body)
   checks.push(method)
   if(method==='getBalance')return JSON.stringify({id,result:{value:0}})
   if(method==='getTokenAccountsByOwner'){
     const hit=params[1].mint===mint&&params[0]===bob
     const info={owner:bob,mint,tokenAmount:{amount:'2500000',decimals:6}}
     return JSON.stringify({id,result:{value:hit?[{pubkey:'J'.repeat(44),account:{data:{parsed:{info}}}}]:[]}})
   }
   if(method==='getSignaturesForAddress'){
     if(!releaseIndex)await new Promise(resolve=>{releaseIndex=resolve})
     return JSON.stringify({id,result:[]})
   }
   assert.equal(method,'getTransaction')
   assert.equal(params[0],sig)
   const leg=(w,i)=>({accountIndex:i,owner:w,mint,uiTokenAmount:{amount:'2',decimals:0}})
   return JSON.stringify({id,result:{slot:123,transaction:{signatures:[sig]},blockTime:1700000000,
     meta:{err:null,preTokenBalances:[leg(owner,0)],postTokenBalances:[leg(bob,1)]}}})
 }
 await load()
 await click('asset','solana:'+mint)
 assert((await p.innerText('.stats.double')).includes('持有數量\n0'))
 assert((await p.innerText('.trade')).includes('數量減少'))
 await click('recheck')
 assert((await p.innerText('#modal')).includes('mint'))
 assert.equal(checks.length,0)
 await click('ok')
 await p.getByText('持倉核對結果',{exact:true}).waitFor({timeout:7000})
 assert((await p.innerText('#modal')).includes('已補回 1 項代幣持倉'))
 assert(!checks.includes('getTransaction')&&!checks.includes('getSignaturesForAddress'))
 await click('close')
 assert((await p.innerText('.stats.double')).includes('持有數量\n2.5'))
 await screen('restored-holding')
 await click('movement')
 assert((await p.innerText('#modal')).includes('無法單憑負數判定賣出'))
 await click('verifyTrade')
 assert((await p.innerText('#modal')).includes('公開簽章'))
 const startAudit=checks.length
 await click('ok')
 await p.getByText('交易核對結果',{exact:true}).waitFor()
 assert.deepEqual(checks.slice(startAudit),['getTransaction'])
 assert.deepEqual(JSON.parse(store.profile).rows,[oldRow])
 assert(!JSON.stringify(last).includes(sig))
 await click('reviewResult')
 assert((await p.innerText('#modal')).includes('鏈上與本機紀錄不同'))
 await screen('trade-review')
 await click('applyReview');await click('ok')
 assert.equal(JSON.parse(store.profile).rows.length,2)
 assert((await p.innerText('.trade')).includes('淨額為零'))
 assert((await p.innerText('.stats.double')).includes('持有數量\n2.5'))
 await click('back');await click('group','p0')
 assert((await p.innerText('[data-action="asset"]')).includes('2.5 單位'))
 await screen('group-unpriced')
 const fixed=JSON.parse(store.profile)
 // A regular sync must also check the receiving address when a legacy cache
 // only contains a decrease on the sending address.
 store.profile=JSON.stringify({...fixed,rows:[oldRow],holdings:{solana:{'@native':0}},splChecked:0})
 await load()
 await click('syncOne');await click('approve','solana');await click('ok')
 await p.getByText('掃描中',{exact:true}).waitFor({timeout:7000})
 await click('syncMin')
 await p.locator('#topHoldings [data-action="asset"]').filter({hasText:'TESTx'}).filter({hasText:'2.5 枚'}).waitFor()
 assert(!session.finished&&typeof releaseIndex==='function')
 await click('viewMode','stock')
 assert.equal(JSON.parse(store.profile).stockView,true)
 releaseIndex()
 await p.getByText('同步完成 · 查看結果').waitFor()
 assert.equal(JSON.parse(store.profile).stockView,true)
 assert.equal(JSON.parse(store.profile).holdings.solana[mint],2.5)
 await click('syncShow');await click('close')

 // SPCXx with a legacy stock-only journal entry. No network before review.
 {
 const usdc='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
 const raw=`fiat: [TWD, USD]
include_spl: true
solana:
  endpoint: https://verify.test/
  addresses: [${owner}]
  portfolio:
    name: 科技股
    tokens:
      ${mint}: {symbol: SPCXx, coingecko: spcxx, target_pct: 100}
`
 const stamp=Date.now()-1000
 const rows=[{signature:sig,owner,slot:123,time:stamp-3600000,deltas:{[mint]:1}},
   {signature:'D'.repeat(88),owner,slot:100,time:stamp-86400000,deltas:{[mint]:1,[usdc]:-100}}]
 const profile={raw,holdings:{solana:{[mint]:2}},currency:'TWD',rows,dates:{},sync:{},receipts:{},costs:{},
   approvals:{},cooldowns:{},solanaAuto:false,online:false}
 store.profile=JSON.stringify(profile)
 store.prices=JSON.stringify({entries:Object.fromEntries([['TWD',4800],['USD',150]].map(([unit,price])=>
   [unit+':spacex-xstocks',{time:stamp,series:[[stamp-86400000,price*.9],[stamp,price]]}]))})
 last=null
 let checks=0
 batch=async(url,body)=>{
   assert.equal(url,'https://verify.test/')
   const {id,method,params}=JSON.parse(body)
   assert.equal(method,'getTransaction')
   assert.equal(params[0],sig)
   checks++
   const leg=(key,n)=>({owner,accountIndex:1,mint:key,uiTokenAmount:{amount:String(n),decimals:6}})
   return JSON.stringify({id,result:{slot:123,transaction:{signatures:[sig]},blockTime:Math.floor(rows[0].time/1000),
     meta:{err:null,preTokenBalances:[leg(usdc,120000000)],postTokenBalances:[{...leg(mint,1000000),accountIndex:2}]}}})
 }
 await load()
 const stats=()=>p.innerText('.stats.double')
 const partial=async unit=>{
   assert.match(await stats(),/部分成本\s*NT\$3,200.00/)
   assert.match(await stats(),/部分未實現損益\s*NT\$1,600.00/)
   const warning=await p.innerText('.costAlert')
   assert(warning.includes('成本尚未完全核對'))
   assert(warning.includes('已核對 1 / 2 '+unit))
   assert(warning.includes('尚缺 1 '+unit))
   assert(warning.includes('未找到對應付款'))
 }
 await click('viewMode','stock')
 await click('equity','equity:SPCX')
 await partial('股')
 await p.locator('.costAlert').evaluate(el=>el.scrollIntoView({block:'center'}))
 await screen('spcx-stock-coverage')
 await click('equityCost')
 assert.match(await p.innerText('#modal'),/SPCXx[\s\S]*未找到對應付款/)
 await p.click('#modal [data-action=asset]')
 await partial('枚')
 await click('pie')
 await click('group','p0')
 assert.match(await p.innerText('.costSummary'),/SPCX/)
 await click('equity','equity:SPCX')
 await partial('股')
 await click('home')
 await click('eye')
 await click('equity','equity:SPCX')
 assert(!/[0-9]/.test(await stats()))
 assert(await p.isVisible('.costAlert'))
 await click('home')
 await click('eye')
 await click('viewMode','token')
 await click('market')
 await click('asset','solana:'+mint)
 await partial('枚')
 await p.locator('.basisLine').evaluate(el=>el.scrollIntoView({block:'center'}))
 await screen('spcx-partial')
 await click('costInfo')
 assert.match(await p.innerText('#modal'),/未找到對應付款/)
 await screen('spcx-cost')
 await p.click('#modal [data-action=movement]')
 assert.equal(checks,0)
 await click('excludeReceipt')
 await screen('exclude-confirm')
 await click('close')
 await partial('枚')
 assert.equal((JSON.parse(store.profile).costExclusions||[]).length,0)
 await click('movement',rows[1].signature)
 assert.equal(await p.locator('[data-action=excludeReceipt]').count(),0)
 await click('close')
 await click('movement',sig)
 await click('excludeReceipt')
 await click('ok')
 const marked=JSON.parse(store.profile)
 assert.deepEqual(marked.costExclusions,[[mint,sig]])
 assert.deepEqual(marked.rows,rows)
 assert.deepEqual(marked.holdings,profile.holdings)
 assert.equal(marked.raw,raw)
 const excluded=async unit=>{
   assert.equal(await p.locator('.costAlert').count(),0)
   assert.match(await stats(),/NT\$9,600.00/)
   assert.match(await stats(),/成本\s*NT\$3,200.00/)
   assert.match(await stats(),/未實現損益\s*NT\$1,600.00/)
   assert((await stats()).includes('已排除 1 '+unit))
 }
 await excluded('枚')
 assert.equal(await p.locator('.excludedReceipt').count(),1)
 await p.locator('.basisLine').evaluate(el=>el.scrollIntoView({block:'center'}))
 await screen('excluded-token')
 // An outstanding second receipt must keep its own alert until confirmed.
 store.profile=JSON.stringify({...marked,rows:[rows[0],{...rows[1],deltas:{[mint]:1}}]})
 await load()
 await click('asset','solana:'+mint)
 assert.match(await p.innerText('.costAlert'),/已核對 0 \/ 1 枚/)
 await click('costInfo')
 await p.click('#modal [data-action=movement]')
 await click('excludeReceipt');await click('ok')
 assert.equal(await p.locator('.costAlert').count(),0)
 assert.match(await stats(),/已排除 2 枚/)
 assert.match(await stats(),/未實現損益\s*—/)
 await click('movement',sig)
 assert(!(await p.innerText('#modal')).includes('未記錄 USDC'))
 await click('close')
 await click('home')
 await click('viewMode','stock')
 await click('equity','equity:SPCX')
 assert.equal(await p.locator('.costAlert').count(),0)
 assert.match(await stats(),/已排除 2 股/)
 assert.match(await stats(),/成本\s*—/)
 store.profile=JSON.stringify(marked)
 await load()
 await click('viewMode','stock')
 await click('equity','equity:SPCX')
 await excluded('股')
 await click('pie');await click('group','p0')
 assert.equal(await p.locator('.costSummary').count(),0)
 assert.match(await p.innerText('.stats'),/NT\$3,200.00/)
 assert.match(await p.innerText('.stats'),/NT\$1,600.00/)
 await click('equity','equity:SPCX')
 await excluded('股')
 await click('home')
 await click('viewMode','token')
 await click('asset','solana:'+mint)
 await click('movement',sig)
 await click('restoreReceipt');await click('ok')
 assert.deepEqual(JSON.parse(store.profile).costExclusions,[])
 await partial('枚')
 assert.equal(checks,0)
 console.log('PASS: exclude one unpaid receipt, cancel, reprice, retain balance, reload, undo and warn again')
 await click('movement',sig)
 await click('verifyTrade')
 await click('ok')
 await p.getByText('交易核對結果',{exact:true}).waitFor()
 assert.equal(checks,1)
 assert.deepEqual(JSON.parse(store.profile).rows,rows)
 await click('reviewResult')
 assert.match(await p.innerText('#modal'),/USDC 淨支出\s*120/)
 await screen('spcx-payment')
 await click('applyReview'); await click('ok')
 assert.deepEqual(JSON.parse(store.profile).holdings,profile.holdings)
 assert.equal(JSON.parse(store.profile).rows[0].deltas[usdc],-120)
 assert.equal(await p.locator('.costAlert').count(),0)
 assert.match(await stats(),/推算成本\s*NT\$7,040.00/)
 assert.match(await stats(),/未實現損益\s*NT\$2,560.00/)
 await click('costInfo');await click('editCost')
 await p.fill('#basis','8000');await click('ok')
 assert.match(await stats(),/手動成本\s*NT\$8,000.00/)
 assert.match(JSON.parse(store.profile).raw,/manual_cost/)
 await load()
 await click('asset','solana:'+mint)
 await click('costInfo');await click('editCost');await click('clearCost');await click('ok')
 assert.equal(await p.locator('.costAlert').count(),0)
 assert.match(await stats(),/推算成本\s*NT\$7,040.00/)
 await click('back');await click('currency');await click('unit','USD')
 await click('asset','solana:'+mint)
 assert.match(await stats(),/推算成本\s*\$220.00/)
 await p.setViewportSize({width:320,height:680})
 await click('costInfo');await screen('spcx-usd-narrow')
 await click('close')
 await click('back');await click('eye');await click('asset','solana:'+mint)
 await click('costInfo')
 assert(!/220|\$80/.test(await p.innerText('#modal')))
 assert.equal(await p.locator('[data-action="editCost"]').count(),0)
 await click('close')
 await p.setViewportSize({width:400,height:860})
 assert.deepEqual(errors,[])
 // Cost is available after a checkpoint while a different transaction is still in flight.
 let release
 const confirmed=Array.from({length:6},(_,i)=>'G'.repeat(87)+'123456'[i])
 batch=async(url,body)=>{
   const {id,method,params}=JSON.parse(body)
   const reply=result=>JSON.stringify({id,result})
   if(method==='getBalance')return reply({value:0})
   if(method==='getTokenAccountsByOwner'){
     const info={owner,mint,tokenAmount:{amount:'200000000',decimals:8,uiAmountString:'2'}}
     return reply({value:params[1].programId.startsWith('Tokenz')?[{pubkey:'J'.repeat(44),account:{data:{parsed:{info}}}}]:[]})
   }
   if(method==='getSignaturesForAddress')return reply(params[0]===owner?confirmed.map(signature=>({signature})):[])
   assert.equal(method,'getTransaction')
   if(params[0]===confirmed[5])await new Promise(resolve=>{release=resolve})
   const buy=params[0]===confirmed[0]
   const leg=(mint,n)=>({owner,mint,uiTokenAmount:{amount:String(n),decimals:6}})
   return reply({transaction:{signatures:[params[0]]},slot:123,blockTime:Math.floor(stamp/1000),
     meta:{err:null,preTokenBalances:buy?[leg(usdc,240000000)]:[],postTokenBalances:buy?[leg(mint,2000000)]:[]}})
 }
 store.profile=JSON.stringify({...profile,rows:[]})
 last=null
 await load()
 await click('asset','solana:'+mint)
 assert.match(await stats(),/缺少入帳紀錄/)
 await click('back')
 await click('syncOne');await click('approve','solana');await click('ok')
 await click('syncMin')
 await click('asset','solana:'+mint)
 await p.locator('.stats').filter({hasText:'NT$7,680.00'}).waitFor({timeout:10000})
 assert(session&&!session.finished)
 await p.waitForTimeout(650)
 assert.equal(typeof release,'function')
 release()
 await p.getByText('同步完成 · 查看結果').waitFor()
 await click('syncShow');await click('close')
 assert.match(await stats(),/未實現損益\s*NT\$1,920.00/)
 console.log('PASS: live cost from completed Solana batch before last pending transaction')
 console.log('PASS: SPCXx TWD partial coverage, missing payment review, local cost edit, reload, USD, masking')

 // A SOL balance edit must not discard the raw snapshot for a different mint.
 const rawBalances={[mint]:2}
 store.profile=JSON.stringify({...profile,holdings:{solana:{[mint]:2.1,'@native':1}},
   nativeDetails:{solana:{liquid:1,rawBalances}},
   rows:[{...rows[0],deltas:{[mint]:2,[usdc]:-240}}]})
 await load()
 await click('market')
 await click('asset','solana:@native')
 await click('quantity');await p.fill('#quantity','3');await click('ok')
 assert.deepEqual(JSON.parse(store.profile).nativeDetails.solana,{rawBalances})
 await load()
 const checkScaledHistory=async()=>{
   await click('span','7')
   await click('metric','qty')
   await click('showHistory')
   const values=await p.locator('#observations b').allTextContents()
   assert.equal(values.at(-1),'0')
   assert.equal(values[0],'2.1')
   await click('close')
   await click('metric','value')
   await click('showHistory')
   assert.equal(await p.locator('#observations b').last().innerText(),'NT$0.00')
   assert.equal(await p.locator('#observations b').first().innerText(),'NT$10,080.00')
   await click('close')
 }
 await click('asset','solana:'+mint)
 await checkScaledHistory()
 await click('home');await click('viewMode','stock')
 await click('equity','equity:SPCX')
 await checkScaledHistory()
 console.log('PASS: token and stock history in display units after editing SOL and reopening the app')
 }

 // Stock valuation flow with asymmetric quantities, two issuers and one ticker.
 const secondaryMint='T'.repeat(44)
 const eqConfig=`fiat: [USD, TWD]
include_spl: true
solana:
  addresses: [${owner}]
  portfolio:
    name: 科技股
    tokens:
      ${mint}: {symbol: NVDAx, coingecko: nvidia-xstock, target_pct: 100}
      ${secondaryMint}: {symbol: NVDAon, coingecko: nvidia-ondo-tokenized-stock, target_pct: 100}
`
 const eqProfile={raw:eqConfig,holdings:{solana:{'@native':0,[mint]:9,[secondaryMint]:1}},
   dates:{},sync:{},costs:{},rows:[],receipts:{},currency:'USD',online:false,approvals:{},solanaAuto:false}
 // Inspect a token swap on the actual overview, including an outage between
 // the swap and the first quote for the new position.
 {
   const time=Date.now()-1000,hour=3600000
   const series=(from,to)=>Array.from({length:to-from+1},(_,i)=>[time+(from+i)*hour,100])
   const entries={'USD:nvidia-xstock':{series:series(-32*24,0)},
     'USD:nvidia-ondo-tokenized-stock':{series:series(-6,0)}}
   last=null
   store.profile=JSON.stringify({...eqProfile,holdings:{solana:{[secondaryMint]:10}},
     rows:[{signature:sig,owner,time:time-12*hour,deltas:{[mint]:-10,[secondaryMint]:10}}]})
   store.prices=JSON.stringify({entries})
   await load()
   await click('span','1')
   const chart=await p.locator('#chart').boundingBox()
   const inspect=(type,x)=>touch(type,chart.x+chart.width*x,chart.y+70)
   const reading=()=>p.innerText('#reading .big')
   assert.equal(await reading(),'$1,000.00')
   await inspect('touchStart',.25)
   await p.waitForTimeout(320)
   assert.equal(await p.innerText('#chartTitle'),'歷史市值')
   assert.equal(await reading(),'$1,000.00')
   await inspect('touchMove',.6)
   await p.locator('#reading').filter({hasText:'此區間無資料'}).waitFor()
   assert.equal(await reading(),'—')
   await inspect('touchMove',.98)
   await p.locator('.chartStamp:visible').waitFor()
   assert.equal(await reading(),'$1,000.00')
   await touch('touchEnd')
   assert.equal(await p.innerText('#chartTitle'),'總資產')
   await click('showHistory')
   assert((await p.locator('.observation b').allTextContents()).every(v=>v==='$1,000.00'))
   await click('close')

   // Remove the old issuer's last rule. Only the journal and local chart
   // know about it after a restart. Its mint has no built-in price mapping.
   const beforeRemoval=records.length
   await click('wallet');await click('raw')
   await p.fill('#yaml',eqConfig.split('\n').filter(row=>!row.includes(mint)).join('\n'))
   await click('ok')
   assert(!JSON.parse(store.profile).raw.includes(mint))
   store.prices=JSON.stringify({entries:{...entries,'USD:nvidia-xstock':{
     series:series(-32*24,-13).map(([t])=>[t,120])}}})
   await load()
   await click('span','1')
   assert.equal(await reading(),'$1,000.00')
   assert.doesNotMatch(await p.innerText('#topHoldings'),/NVDAx/)
   await inspect('touchStart',.25)
   await p.waitForTimeout(320)
   assert.equal(await reading(),'$1,200.00')
   await inspect('touchMove',.6)
   await p.locator('#reading').filter({hasText:'此區間無資料'}).waitFor()
   await inspect('touchMove',.98)
   await p.locator('#chart[aria-valuetext*="$1,000.00"]').waitFor()
   await touch('touchEnd')
   assert.equal(await reading(),'$1,000.00')
   await click('showHistory')
   const history=await p.locator('.observation b').allTextContents()
   assert.equal(history.at(-1),'$1,200.00')
   assert.equal(history[0],'$1,000.00')
   await click('close')
   assert(!records.slice(beforeRemoval).some(([op])=>['price','query'].includes(op)))
   console.log('PASS: a removed custom mint still contributes to past values after restart, without extra requests or a current holding')

   // A spot-only position belongs to the current total, never to the curve.
   store.profile=JSON.stringify(eqProfile)
   entries['USD:nvidia-ondo-tokenized-stock'].series=[[time,1000]]
   entries['USD:nvidia-xstock'].series.forEach(point=>{if(point[0]<time-24*hour)point[1]=90})
   store.prices=JSON.stringify({entries})
   await load()
   const current=await reading()
   assert.equal(current,'$1,900.00')
   await inspect('touchStart',.35)
   await p.waitForTimeout(320)
   assert.equal(await p.innerText('#chartTitle'),'總資產')
   assert.equal(await reading(),current)
   assert.match(await p.innerText('.chartStamp'),/部分持倉 \$810\.00/)
   assert.match(await p.getAttribute('#chart','aria-valuetext'),/部分持倉 \$810\.00/)
   assert.match(await p.innerText('#reading .gain'),/1 \/ 2 項資產/)
   await screen('partial-history')
   await inspect('touchMove',.95)
   await p.locator('.chartStamp').filter({hasText:'部分持倉 $900.00'}).waitFor()
   assert.equal(await reading(),current)
   await inspect('touchMove',.98)
   await p.locator('#chart[aria-valuetext*="$1,900.00"]').waitFor()
   assert.equal(await p.innerText('#chartTitle'),'總資產')
   const held=await p.innerText('#reading')
   assert.equal(await reading(),current)
   assert.match(held,/\+\$90\.00/)
   await screen('partial-now')
   await touch('touchEnd')
   assert.equal(await p.innerText('#reading'),held)
   assert.equal(await p.innerText('#chartTitle'),'總資產')
   await click('showHistory')
   assert.doesNotMatch(await p.innerText('#observations'),/1,900/)
   assert.equal(await p.locator('.observation b').first().innerText(),'$900.00')
   await click('close')
   await click('eye')
   await inspect('touchStart',.35)
   assert.match(await p.innerText('.chartStamp'),/部分持倉 ••••/)
   assert.doesNotMatch(await p.getAttribute('#chart','aria-valuetext'),/\$/)
   await touch('touchEnd')
   await click('eye')
   await click('chartZoom','in')
   await inspect('touchStart',.98)
   assert.equal(await p.innerText('#chartTitle'),'部分持倉')
   assert.equal(await reading(),'$810.00')
   await touch('touchEnd')
   assert.equal(await reading(),'$810.00')
   assert.deepEqual(errors,[])
   console.log('PASS: overview tracks swaps, leaves gaps blank and keeps the current total separate from partial history during inspection')
 }
 {
   const oldMint='1'.repeat(31)+'2',pool='1'.repeat(31)+'3'
   const h=3600000,start=Math.floor(Date.now()/h)*h-10*h
   const rows=[{signature:sig,owner,time:start,deltas:{[oldMint]:10}},
     {signature:'sold',owner,time:start+6*h,deltas:{[oldMint]:-10}}]
   const raw=`fiat: [USD]\ninclude_spl: true\nsolana:\n  addresses: [${owner}]\n  tokens: {}\n`
   store.profile=JSON.stringify({...eqProfile,raw,rows,online:true,holdings:{solana:{'@native':0}}})
   store.prices='{}'
   const initial=count('closedPrice')
   marketReply=url=>{
     if(url.includes('/contract/'+oldMint+'/market_chart/range?'))return {prices:[]}
     if(url.endsWith('/tokens/'+oldMint+'/pools?page=1'))return {data:[{id:'solana_'+pool,attributes:{address:pool},
       relationships:{quote_token:{data:{id:'solana_'+oldMint}}}}]}
     if(url.includes('/pools/'+pool+'/ohlcv/hour?')&&url.endsWith('&token=quote'))
       return {data:{attributes:{ohlcv_list:[[start/1000,120,125,119,123,100]]}}}
     return {}
   }
   await load()
   await p.waitForTimeout(700)
   assert.equal(count('closedPrice'),initial)
   await click('wallet');await click('prices');await click('closedQuotes')
   assert.match(await p.innerText('#modal'),/GeckoTerminal/)
   assert.equal(count('closedPrice'),initial)
   await click('ok')
   await waitForRequests('closedPrice',initial+3)
   await p.locator('[data-action="showHistory"]:visible').waitFor()
   assert.equal(await p.innerText('#reading .big'),'$0.00')
   await click('showHistory')
   assert((await p.locator('.observation b').allTextContents()).includes('$1,200.00'))
   await click('close')
   assert.equal(JSON.parse(store.profile).closedQuotes,true)
   assert.deepEqual(JSON.parse(store.prices).closedPrices['USD:'+oldMint+':'].series,[[start,120],[start+h,123]])
   await load()
   await p.waitForTimeout(700)
   assert.equal(count('closedPrice'),initial+3)
   await click('wallet');await click('prices');await click('closedQuotes')
   assert.equal(JSON.parse(store.profile).closedQuotes,false)
   assert.deepEqual(JSON.parse(records.findLast(([op])=>op==='allow')[1]),
     {stocks:false,poolDepth:true,orderBooks:false,osmosisBooks:false})
   await click('home');await click('showHistory')
   assert((await p.locator('.observation b').allTextContents()).includes('$1,200.00'))
   await click('close')
   marketReply=null
   assert.deepEqual(errors,[])
   console.log('PASS: Home backfills a removed mint after consent, persists history and revokes access without losing local prices')

   const pegged=raw.replace('tokens: {}','tokens:\n    '+oldMint+': {symbol: double, peg: {base: SOL, ratio: 2}}')
   store.profile=JSON.stringify({...eqProfile,raw:pegged,rows,holdings:{solana:{'@native':0}}})
   store.prices=JSON.stringify({entries:{'USD:solana':{series:[[start,100],[start+h,110]]}}})
   await load()
   await click('showHistory')
   const before=await p.locator('.observation b').allTextContents()
   assert(before.includes('$2,000.00'))
   await click('close')
   await click('wallet');await click('raw')
   await p.fill('#yaml',raw)
   await click('ok')
   assert.deepEqual(JSON.parse(store.profile).removedPrices,[[oldMint,{coingecko:'solana',pegged:true,multiplier:2}]])
   await load()
   await click('showHistory')
   assert.deepEqual(await p.locator('.observation b').allTextContents(),before)
   await click('close')
   console.log('PASS: removing a 2 SOL peg preserves the exact historical valuation after reload')
 }
 const marketTime=Math.floor(Date.now()/1000)-5
 const issuers={'nvidia-xstock':100,'nvidia-ondo-tokenized-stock':110}
 const points=Array.from({length:241},(_,i)=>marketTime-(240-i)*10800)
 const historyFor=price=>points.map((time,i)=>[time*1000,
   i===240?price:price-8+8*i/240+Math.sin(i/8)*1.6+.6*Math.cos(i/2.3)+.4*Math.sin(i*1.31)])
 store.profile=JSON.stringify(eqProfile)
 store.prices=JSON.stringify({entries:Object.fromEntries(Object.entries(issuers).map(([id,price])=>
   ['USD:'+id,{time:marketTime*1000,series:historyFor(price)}]))})
 last=null
 const stockCalls=[]
 let delayed=false
 marketReply=url=>{
   stockCalls.push(url)
   assert(!url.includes(secondaryMint))
   const request=new URL(url)
   if(request.hostname==='query1.finance.yahoo.com'){
     assert.equal(request.pathname,'/v8/finance/chart/NVDA')
     return {chart:{error:null,result:[{meta:{symbol:'NVDA',currency:'USD',instrumentType:'EQUITY',
       regularMarketTime:marketTime,regularMarketPrice:99,previousClose:98,exchangeDataDelayedBy:delayed?15:0},
       timestamp:points,indicators:{quote:[{close:historyFor(99).map(p=>p[1])}]}}]}}
   }
   if(url.includes('market_chart')){
     const value=issuers[request.pathname.split('/')[4]]
     return {prices:historyFor(value)}
   }
   return Object.fromEntries(Object.entries(issuers).map(([id,price])=>[id,{usd:price,last_updated_at:marketTime}]))
 }
 await p.setViewportSize({width:360,height:800})
 await load()
 await click('viewMode','stock')
 assert.equal(await p.locator('#topHoldings .equity .stockTokenBadge').count(),0)
 await click('currency')
 for(const unit of ['EUR','TIA','SOL','ATOM','OSMO'])
   assert.equal(await p.locator('[data-action="unit"][data-id="'+unit+'"]').count(),1)
 await click('close')
 await click('quoteMenu')
 await click('priceSource','stock')
 assert.match(await p.innerText('#modal'),/開啟股票報價/)
 assert.equal(stockCalls.length,0)
 await click('close')
 assert.match(await p.innerText('.stockMenu'),/均價/)
 await click('viewMode','token')
 await click('holdings')
 assert.equal(await p.locator('#results .asset').count(),2)
 await click('viewMode','stock')
 assert.equal(await p.locator('#results .equity').count(),1)
 assert.equal(await p.locator('#results .equity .stockTokenBadge').count(),0)
 assert.match(await p.innerText('#results'),/10 股等值/)
 assert.match(await p.innerText('#results'),/\$1,050.00/)
 assert.match(await p.innerText('#results'),/發行商價差 9.52%/)
 await screen('stock-list')
 await click('alerts')
 assert.match(await p.innerText('#modal'),/報價偏離警示/)
 assert.equal(await p.locator('#modal .stockTokenBadge').count(),0)
 await p.locator('#modal [data-action="equity"][data-id="equity:NVDA"]').click()
 assert.match(await p.innerText('.meanLine'),/\$105.00/)
 assert.equal(await p.locator('[data-action="asset"]').count(),2)
 await screen('issuer-detail')
 await click('watchChoose','stock:NVDA')
 assert(await p.isChecked('.destination input:enabled'))
 await click('close')
 await click('priceSource','stock')
 assert.equal(stockCalls.length,0)
 assert.match(await p.innerText('#modal'),/Yahoo Finance/)
 await click('ok')
 await p.locator('.big').filter({hasText:'$99.00'}).waitFor()
 await screen('stock-reference')
 assert.equal(stockCalls.filter(url=>url.includes('yahoo.com')).length,1)
 assert.equal(JSON.parse(store.profile).equityLive,true)
 await click('span','1')
 const equityDay=await chartRange()
 await click('chartZoom','out')
 assert((await chartRange())[0]<equityDay[0])
 assert((await chartRange())[2]>equityDay[2])
 await click('span','30')
 await click('back')
 assert.match(await p.innerText('#results'),/\$990.00/)
 await click('pie')
 await click('group','p0')
 assert.match(await p.innerText('.big'),/\$990.00/)
 assert.equal(await p.locator('.equity').count(),1)
 await screen('merged-group')
 await click('priceSource','mean')
 assert.match(await p.innerText('.big'),/\$1,050.00/)
 const startMean=stockCalls.length
 await p.waitForTimeout(500)
 assert(!stockCalls.slice(startMean).some(url=>url.includes('yahoo.com')))
 await click('viewMode','token')
 assert.match(await p.innerText('.big'),/\$1,010.00/)
 assert.equal(await p.locator('.equity').count(),0)
 assert.equal(await p.locator('[data-action="asset"]').count(),2)
 await click('viewMode','stock');await click('priceSource','stock')
 await p.waitForTimeout(410)
 delayed=true
 await p.evaluate(()=>scrollTo(0,0))
 await pull()
 await p.locator('.sourceText').filter({hasText:/延遲 · .*\d+:\d+/}).waitFor()
 assert.match(await p.innerText('.big'),/\$990.00/)
 assert(!/暫用代幣均價/.test(await p.innerText('#main')))
 await screen('quote-delayed')
 await click('priceSource','mean')
 await load()
 assert.equal(await p.locator('.stockMenu').getAttribute('aria-pressed'),'true')
 assert.match(await p.innerText('.stockMenu'),/均價/)
 assert.match(await p.innerText('#topHoldings .equity'),/10 股等值/)
 assert.match(await p.innerText('#topHoldings .equity'),/發行商價差 9.52%/)
 assert(await p.isVisible('.priceAlert'))
 await p.setViewportSize({width:320,height:740})
 const beforeZoom=(await p.locator('#chart').boundingBox()).y
 await click('chartZoom','in')
 assert.equal((await p.locator('#chart').boundingBox()).y,beforeZoom)
 await click('chartZoom','reset')
 await screen('home-stock')
 await click('quoteMenu')
 await click('priceSource','mean')
 assert(!await p.isVisible('#modal'))
 await click('quoteMenu')
 await click('priceSource','stock')
 assert.match(await p.innerText('.stockMenu'),/股價/)
 await click('quoteMenu')
 await click('priceSource','mean')
 assert.match(await p.innerText('.stockMenu'),/均價/)
 await click('viewMode','token')
 assert.equal(await p.locator('#topHoldings .asset').count(),2)
 await click('viewMode','stock')
 assert.match(await p.innerText('.stockMenu'),/均價/)
 await click('wallet');await click('appearance');await click('theme','oled')
 await click('home');await click('holdings')
 await p.setViewportSize({width:320,height:740})
 await screen('stock-oled')
 assert.deepEqual(JSON.parse(store.profile).holdings,eqProfile.holdings)

 // Orders are independent of both the chart price and any wallet orders.
 {
   const saved={...store}
   const calls=[]
   let blocked=false
   bookReply=key=>{
     calls.push(key)
     if(key==='nasdaq:NVDA'&&blocked==='bzx')return {data:{symbol:'NVDA',primaryData:{
       bidPrice:'$139.99',askPrice:'$140.02',bidSize:'100',askSize:'1,000'}}}
     if(blocked)return {status:403}
     if(key==='stock:NVDA')return {success:true,data:{symbol:'NVDA',bids:[[300,140]],asks:[[150,140.05]]}}
     const symbol=key==='token:NVDAx'?'NVDAxUSD':'XXBTZUSD'
     return {error:[],result:{[symbol]:{bids:[['113.05','2.014',1]],asks:[['113.09','3.52',1]]}}}
   }
   store.profile=JSON.stringify({...eqProfile,currency:'TWD',watchlist:{token:['coin:bitcoin'],stock:['stock:NVDA']}})
   store.prices='{}'
   await load()
   await click('asset','solana:'+mint)
   await click('bookSettings')
   assert.match(await p.innerText('#modal'),/Cboe BZX.*Kraken.*Osmosis.*Nasdaq.*IP.*CoinGecko/)
   await click('close')
   assert.deepEqual(calls,[])
   await click('bookSettings');await click('ok')
   await p.waitForSelector('.bookDepth')
   assert.deepEqual(calls,['token:NVDAx'])
   assert.equal(JSON.parse(store.profile).equityApproved,undefined)
   assert.match(await p.innerText('.orderBook'),/NVDAx \/ USD/)
   assert.deepEqual(await p.locator('.bookDepth td').allTextContents(),['2.014','113.05','113.09','3.52'])
   await click('span','1')
   assert.equal(calls.length,1)
   await click('metric','qty')
   assert.equal(await p.locator('.orderBook').count(),0)
   await click('back')
   await click('asset','solana:'+secondaryMint)
   assert.match(await p.innerText('.orderBook'),/此標的暫無委託簿/)
   assert.equal(calls.length,1)
   await click('back');await click('viewMode','stock');await click('equity','equity:NVDA')
   assert.deepEqual(await p.locator('.bookDepth td').allTextContents(),['300','140.00','140.05','150'])
   assert.match(await p.innerText('.bookSpread'),/0\.05 USD/)
   assert.equal(await p.locator('.poolDepth').count(),0)
   await screen('equity-book')
   await click('market');await click('watch','coin:bitcoin')
   assert.equal(await p.innerText('.periods .on'),'1日')
   assert.match(await p.innerText('.orderBook'),/BTC \/ USD/)
   await click('back');await click('viewMode','stock');await click('watch','stock:NVDA')
   assert.deepEqual(calls,['token:NVDAx','stock:NVDA','token:BTC','stock:NVDA'])
   blocked='bzx'
   await click('refreshBook')
   await p.locator('.orderBook').filter({hasText:'Nasdaq'}).waitFor()
   assert.deepEqual(calls.slice(-2),['stock:NVDA','nasdaq:NVDA'])
   assert.deepEqual(await p.locator('.bookDepth td').allTextContents(),['100','139.99','140.02','1000'])
   blocked=true
   await click('refreshBook')
   assert.match(await p.innerText('.orderBook'),/HTTP 403/)
   assert.equal(await p.locator('.bookDepth').count(),0)
   assert(!store.prices.includes('140.05'))
   assert.equal(calls.length,7)
   await click('wallet');await click('prices');await click('bookSettings');await click('ok')
   assert.equal(JSON.parse(store.profile).orderBooks,false)
   assert.equal(JSON.parse(store.profile).osmosisBooks,false)
   await load();await click('market');await click('watch','stock:NVDA')
   assert.equal(calls.length,7)
   assert.deepEqual(errors,[])
   Object.assign(store,saved)
   console.log('PASS: consent, revocation, token and equity books, watch details, unsupported asset, failure and cache isolation')
 }
 {
   const saved={...store},calls=[],personalOrders=count('orders')
   const {usdcDenoms}=await import('../app/src/main/assets/price-assets.js')
   const tick=(tick_id,bid,ask)=>({tick_id,tick_state:{
     bid_values:{total_amount_of_liquidity:bid},ask_values:{total_amount_of_liquidity:ask}}})
   bookReply=key=>{
     calls.push(key)
     if(key==='osmo:markets')return [{base:'uosmo',quote:usdcDenoms[0],pool_id:999}]
     if(key==='osmo:999')return {ticks:[tick(-9000000,'350000','0'),tick(-8000000,'0','1234567'),tick(-7000000,'0','5300000')]}
     if(key==='token:OSMO')return {error:[],result:{OSMOUSD:{bids:[['0.15','2']],asks:[]}}}
     throw Error(key)
   }
   // A profile from the previous preview has not approved SQS market data.
   const profile={...eqProfile,online:true,orderBooks:true,holdings:{osmosis:{'@native':27}},
     raw:'fiat: [USD]\nosmosis:\n  addresses: [osmo1'+'q'.repeat(38)+']\n',
     watchlist:{token:['coin:osmosis'],stock:[]}}
   store.profile=JSON.stringify(profile)
   store.prices='{}'
   await load();await click('asset','osmosis:@native')
   await click('bookSettings','osmo')
   assert.match(await p.innerText('#modal'),/Osmosis.*allUSDC.*IP/)
   assert.deepEqual(calls,[])
   await click('close');await click('bookVenue','token')
   assert.deepEqual(calls,['token:OSMO'])
   await click('bookVenue','osmo');await click('bookSettings','osmo')
   assert.deepEqual(calls,['token:OSMO'])
   await click('ok');await p.waitForSelector('.bookDepth')
   assert.deepEqual(calls,['token:OSMO','osmo:markets','osmo:999'])
   assert.match(await p.innerText('.orderBook'),/OSMO \/ allUSDC/)
   assert.deepEqual(await p.locator('.bookDepth td').allTextContents(),['3.5','0.10','0.20','1.234567','—','—','0.30','5.3'])
   assert.match(await p.innerText('.bookSpread'),/0\.10 allUSDC/)
   await screen('osmosis-book')
   await click('bookVenue','token')
   assert.match(await p.innerText('.orderBook'),/OSMO \/ USD/)
   await click('span','1')
   assert.deepEqual(calls,['token:OSMO','osmo:markets','osmo:999','token:OSMO'])
   await click('market');await click('watch','coin:osmosis')
   await p.waitForSelector('.bookDepth')
   assert.equal(calls.at(-1),'osmo:999')
   assert.equal(calls.filter(key=>key==='osmo:markets').length,1)
   assert.equal(count('orders'),personalOrders)
   assert.deepEqual(JSON.parse(store.profile).holdings,profile.holdings)
   assert(!store.prices.includes('1.234567'))
   assert.deepEqual(errors,[])
   Object.assign(store,saved)
   console.log('PASS: Osmosis real ticks, independent consent, venue switch, holdings and public search identity')
 }

 // Stock and currency responses can fail independently. Start each failure
 // without a valid cached trade, then recover with a real last-trade timestamp.
 {
   const profile={...eqProfile,stockView:true,equityLive:true,equityApproved:true,online:true,
     currency:'TWD',raw:eqConfig.replace('NVDAx','SPCXx').replace('nvidia-xstock','spcxx')
       .replace(/.*NVDAon.*\n/,''),
     holdings:{solana:{'@native':0,[mint]:2}}}
   const close=marketTime-2*86400
   let mode='fx',releaseTokens
   marketReply=url=>{
     if(!url.includes('yahoo.com')){
       if(mode==='slow')return new Promise(resolve=>{releaseTokens=()=>resolve({})})
       if(mode==='limited')return {}
       if(url.includes('market_chart'))return {prices:historyFor(4800)}
       return {'spacex-xstocks':{usd:150,twd:4800,last_updated_at:marketTime}}
     }
     const code=new URL(url).pathname.split('/').at(-1)
     const fx=code==='USDTWD=X'
     assert(fx||code==='SPCX')
     if(mode==='limited')return {status:429,retryAfterMs:120000}
     if(mode==='fx'&&fx)return {chart:{error:{code:'Not Found',description:'private details'}}}
     const time=fx?marketTime:mode==='old'?marketTime-6*86400:close
     return {chart:{result:[{meta:{symbol:fx?'TWD=X':code,currency:fx?'TWD':'USD',
       instrumentType:fx?'CURRENCY':'EQUITY',regularMarketPrice:fx?32:mode==='return'?126:125,regularMarketTime:time,
       currentTradingPeriod:{regular:{start:time-23400,end:time}}},
       timestamp:[time-86400,time],indicators:{quote:[{close:fx?[31,32]:[120,125]}]}}]}}
   }
   store.profile=JSON.stringify(profile)
   store.prices='{}'
   const beforeStockStart=quoteStarts,beforeRequests=count('price')
   await launch()
   await p.locator('[data-action=stockErrors]').waitFor()
   assert.equal(quoteStarts,beforeStockStart+1)
   const requestedCodes=records.filter(([op])=>op==='price').slice(beforeRequests)
     .map(([,url])=>new URL(url).pathname.split('/').at(-1))
   for(const code of ['SPCX','USDTWD=X'])assert.equal(requestedCodes.filter(c=>c===code).length,1)
   assert.match(await p.innerText('.valuationInfo'),/暫用代幣均價/)
   assert.match(await p.innerText('.big'),/NT\$9,600.00/)
   await click('stockErrors')
   assert.match(await p.innerText('#stockReport'),/USD\/TWD · 匯率[\s\S]*尚無報價 \(Not Found\)/)
   assert(!/private details/.test(await p.innerText('#modal')))
   await screen('stock-fx-error')
   await click('close')
   mode='closed'
   await p.evaluate(()=>scrollTo(0,0))
   await pull()
   await p.locator('#topHoldings .sourceText').filter({hasText:'休市'}).waitFor()
   assert.match(await p.innerText('.big'),/NT\$8,000.00/)
   assert.equal(await p.locator('[data-action=stockErrors]').count(),0)
   const date=await p.evaluate(t=>new Date(t*1000).toLocaleString('zh-TW',
     {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}),close)
   assert((await p.innerText('#topHoldings')).includes(date))
   await screen('spcx-closed')
   await click('equity','equity:SPCX')
   assert.match(await p.innerText('.big'),/NT\$4,000.00/)
   assert((await p.innerText('.asof')).includes('休市 · 報價時間 '+date+' · 匯率'))
   await screen('spcx-closed-detail')
   const beforeReturn=count('price'),beforeReturnJobs=quoteStarts
   mode='return'
   await returnToApp()
   await p.locator('.big').filter({hasText:'NT$4,032.00'}).waitFor()
   await p.waitForSelector('#quoteDock',{state:'hidden'})
   assert.equal(quoteStarts,beforeReturnJobs+1)
   const resumedCodes=records.filter(([op])=>op==='price').slice(beforeReturn)
     .map(([,url])=>new URL(url).pathname.split('/').at(-1))
   for(const code of ['SPCX','USDTWD=X'])assert.equal(resumedCodes.filter(c=>c===code).length,1)
   mode='old'
   store.prices='{}'
   await load()
   await p.locator('[data-action=stockErrors]').waitFor()
   await click('holdings')
   await p.locator('.sourceText').filter({hasText:'暫用代幣均價'}).waitFor()
   await click('equity','equity:SPCX')
   assert.match(await p.innerText('.quoteIssue'),/SPCX[\s\S]*報價已超過 5 天[\s\S]*報價時間/)
   await screen('quote-fallback')
   await p.goto('about:blank') // retire pending chart writes before replacing the test cache
   mode='limited'
   store.profile=JSON.stringify({...profile,currency:'USD'})
   store.prices='{}'
   await load()
   await p.locator('[data-action=stockErrors]').waitFor()
   assert.match(await p.innerText('.valuationInfo'),/項無報價/)
   await click('stockErrors')
   assert.match(await p.innerText('#stockReport'),/SPCX[\s\S]*HTTP 429[\s\S]*後可重試/)
   await screen('stock-limit')
   await click('close')
   await click('quoteMenu')
   await click('priceSource','mean')
   assert.equal(await p.locator('[data-action=stockErrors]').count(),0)
   mode='slow'
   store.profile=JSON.stringify({...profile,currency:'USD'})
   store.prices='{}'
   await load()
   try{
     await p.locator('.big').filter({hasText:'$250.00'}).waitFor()
     assert.match(await p.innerText('.valuationInfo'),/休市 · 報價時間/)
     assert(releaseTokens)
   }finally{mode='closed';releaseTokens?.()}
   await p.waitForFunction(()=>!document.querySelector('.quoteBadge.loading'))
   console.log('PASS: SPCX close, stock and FX timestamps, fallback, no quote, HTTP error details and recovery')
   // A slow response survives leaving the page and destroying the screen.
   // Tapping its notification must reattach to the same service, not resubmit.
   const normal=marketReply
   const starts=quoteStarts,hides=quoteHides
   let releaseQuote,requested=0
   marketReply=async url=>{
     const data=await normal(url)
     if(url.includes('/SPCX?')){
       requested++
       await new Promise(resolve=>{releaseQuote=resolve})
       data.chart.result[0].meta.regularMarketPrice=137
     }
     return data
   }
   await pull()
   await p.locator('#quoteDock').waitFor()
   assert.equal(quoteStarts,starts+1)
   assert.deepEqual(JSON.parse(quoteRun.plan).tickers,['SPCX'])
   await click('quoteShow')
   await p.locator('#quoteProgress').waitFor()
   assert.match(await p.innerText('#quoteHint'),/進度列|通知/)
   await screen('quotes-running')
   await click('quoteHide')
   assert.equal(quoteHides,hides+1)
   assert(await p.evaluate(()=>goBack()))
   await click('wallet');await click('prices');await click('fetch')
   assert(await p.isVisible('#quoteProgress'))
   await p.locator('.syncControls [data-action=close]').click()
   await screen('quotes-dock')
   await p.evaluate(()=>{sessionStorage.notification='quotes'})
   await load()
   await p.evaluate(()=>{delete sessionStorage.notification})
   assert(await p.isVisible('#quoteProgress'))
   assert.equal(quoteStarts,starts+1)
   assert.equal(requested,1)
   await p.goto('about:blank')
   releaseQuote()
   for(let i=0;i<60&&!quoteRun.finished;i++)await quotesPage.waitForTimeout(40)
   assert(quoteRun.finished)
   assert.equal(JSON.parse(store.prices).stocks.SPCX.price,137)
   await load()
   assert.equal(quoteRun,null)
   assert.equal(requested,1)
   assert.equal(await p.innerText('.big'),'$274.00')
   assert(await p.isHidden('#quoteDock'))

   // Cancelling stops this job only. A late reply may not overwrite the
   // saved checkpoint; revoking stock consent also stops its in-flight job.
   const previousPrice=store.prices
   await pull()
   await click('quoteShow');await click('quoteCancel')
   await p.waitForSelector('#quoteProgress',{state:'hidden'})
   assert(!quoteRun)
   releaseQuote()
   await p.waitForTimeout(100)
   assert.equal(store.prices,previousPrice)
   assert(await p.isHidden('#quoteDock'))
   await click('wallet');await click('prices');await click('fetch')
   await p.locator('#quoteDock').waitFor()
   await click('prices');await click('disableStocks')
   assert.equal(quoteRun,null)
   assert.equal(JSON.parse(store.profile).equityApproved,false)
   releaseQuote()
   marketReply=normal
   console.log('PASS: background SPCX update, dock, notification, screen replacement, cancellation and revocation')
   // Substitute only the native subscription transport. The screen owns the
   // quote cache, history merge, valuation, navigation and consent checks.
   store.profile=JSON.stringify(profile)
   store.prices='{}'
   mode='closed'
   await p.evaluate(()=>{sessionStorage.mockSocket='yes'})
   await load()
   await p.waitForFunction(()=>window.stockRequests?.length)
   const subscribed=await p.evaluate(()=>window.stockRequests.at(-1))
   assert.deepEqual(JSON.parse(subscribed.symbols),['SPCX','USDTWD=X'])
   assert.equal(await p.evaluate(()=>window.indexRequests),undefined)
   const tick=async(code,price)=>p.evaluate(({token,code,price})=>{
     window.onStockEvent(token,'ticks',0,[{code,price,time:Date.now()-500}])
   },{token:subscribed.token,code,price})
   await tick('SPCX',135)
   await tick('USDTWD=X',32)
   const total=amount=>p.locator('.big').filter({hasText:'NT$'+amount+'.00'}).waitFor()
   await total('8,640')
   const beforePush=count('price')
   await tick('SPCX',136)
   await total('8,704')
   await tick('USDTWD=X',33)
   await total('8,976')
   assert.match(await p.innerText('.valuationInfo'),/WebSocket/)
   await screen('spcx-stream')
   assert.equal(count('price'),beforePush)
   await p.evaluate(()=>window.onStockEvent(window.stockRequests.at(-1).token,'retry',403,[]))
   await p.locator('.valuationInfo').filter({hasText:'WebSocket · HTTP 403'}).waitFor()
   await total('8,976')
   const beforeResume=count('query')
   await p.evaluate(token=>window.onStockEvent(token,'stopped',0,[]),subscribed.token)
   await returnToApp()
   await p.waitForFunction(()=>window.stockRequests.length===2)
   const resumed=await p.evaluate(()=>window.stockRequests.at(-1))
   assert.equal(resumed.symbols,subscribed.symbols)
   assert.notEqual(resumed.token,subscribed.token)
   for(let i=0;i<60&&quoteRun;i++)await p.waitForTimeout(40)
   assert(!quoteRun)
   await total('8,976')
   assert.equal(count('query'),beforeResume)

   // Navigate with stock consent still on. The separate index subscription
   // follows the visible page and receives only fixed symbols.
   consent.indexAccess='yes'
   await load()
   await p.waitForFunction(()=>window.stockRequests?.length)
   await click('market')
   await p.waitForFunction(()=>window.indexRequests?.length)
   const indices=await p.evaluate(()=>window.indexRequests.at(-1))
   const ids=['^DJI','^GSPC','^IXIC','^NDX','^RUT','^SOX','^VIX']
   assert.deepEqual(JSON.parse(indices.symbols),ids)
   const http=count('indexPrice')
   await p.evaluate(({ids,token})=>{
     const prices=[44721,6201,20530,22840,2230,5250,16.32]
     const time=Date.now()-500
     for(let m=16;m>=0;m--)window.onIndexEvent(token,'ticks',0,ids.map((code,i)=>{
       const trend=i%3===2?-1:1
       const price=prices[i]*(1+trend*(Math.sin(m*.8+i)*.001-m*.0002))
       return {code,price:m?price:prices[i],time:time-m*60000,previous:prices[i]*(1-trend*.003)}
     }))
   },{ids,token:indices.token})
   await p.waitForSelector('.indexCard strong:text("6,201")')
   assert.match(await p.innerText('.indexStream'),/WebSocket · 7\/7/)
   assert.equal(await p.locator('.indexCard').count(),7)
   assert(await p.evaluate(()=>document.querySelector('#indices').getBoundingClientRect().bottom<=
     document.querySelector('.watchHead').getBoundingClientRect().top))
   await screen('market-indices')
   assert.equal(count('indexPrice'),http)
   await p.evaluate(token=>window.onIndexEvent(token,'ticks',0,[{code:'^GSPC',price:6212.5,time:Date.now()}]),indices.token)
   await p.waitForSelector('.indexCard strong:text("6,212.5")')
   assert.equal(count('indexPrice'),http)
   await click('toggleIndices')
   await screen('indices-stream')
   indexReply=()=>({chart:{result:[{meta:{symbol:'^GSPC',currency:'USD',instrumentType:'INDEX',
     regularMarketPrice:6100,regularMarketTime:Math.floor(Date.now()/1000)-600}}]}})
   await click('index','GSPC')
   const detail=await p.evaluate(()=>window.indexRequests.at(-1))
   assert.deepEqual(JSON.parse(detail.symbols),['^GSPC'])
   await p.evaluate(token=>window.onIndexEvent(token,'ticks',0,[{code:'^GSPC',price:6350.25,time:Date.now()}]),detail.token)
   await p.locator('.big').filter({hasText:'6,350.25'}).waitFor()
   // Only opening a detail chart needs history, not the live board.
   assert.equal(count('indexPrice'),http+1)
   assert.match(records.filter(([op])=>op==='indexPrice').at(-1)[1],/%5EGSPC\?interval=1m&range=5d$/)
   assert(await p.evaluate(()=>goBack()))
   assert.deepEqual(JSON.parse(await p.evaluate(()=>window.indexRequests.at(-1).symbols)),ids)
   await click('indexSettings')
   await click('stopIndices')
   assert.equal(await p.evaluate(()=>window.indexRequests.at(-1).symbols),'')
   await click('home')
   await click('quoteMenu')
   await click('priceSource','mean')
   assert.equal(await p.evaluate(()=>window.stockRequests.at(-1).symbols),'')
   await p.evaluate(()=>{delete sessionStorage.mockSocket})
   console.log('PASS: WebSocket SPCX, FX, errors, all seven indices, independent revocation and no spot polling')


 }

 // A month shared by all positions hides older prices in a longer holding.
 // Reproduce the 1.5.2 failure on the home and group charts while throttled.
 {
   const h=3600000
   const points=n=>Array.from({length:n*24+1},(_,i)=>[Date.now()-1500-(n*24-i)*h,100+Math.sin(i/14)])
   const historyCalls=[]
   const baseQueries=count('query')
   // 27 assets have a spot value, 8 have a full history, and one more
   // holding is unpriced. The three notices should share one control.
   const tokens={},holdings={'@native':0},entries={}
   for(let i=0;i<28;i++){
     const id='test-'+i
     tokens[id]={symbol:'TEST'+i,coingecko:id}
     holdings[id]=1
     if(i<27)entries['USD:'+id]={series:points(i<8?40:1)}
   }
   store.profile=JSON.stringify({...eqProfile,online:true,holdings:{solana:holdings},
     raw:JSON.stringify({fiat:['USD'],solana:{addresses:[owner],tokens}})})
   store.prices=JSON.stringify({entries,geckoStatus:429,geckoRetry:Date.now()+600000})
   const beforePrices=count('price')
   await load()
   await p.waitForTimeout(300)
   assert.equal(await p.innerText('.quoteBadge'),'缺價')
   assert.doesNotMatch(await p.innerText('#main'),/8 \/ 27|429|部分持倉未計價|自動補價/)
   const initial=await chartRange()
   await click('quoteStatus')
   const report=await p.innerText('#quoteReport')
   assert.match(report,/8 \/ 27/)
   assert.match(report,/CoinGecko 限流（429） · \d+:\d+:\d+ 自動補價/)
   assert.match(report,/部分持倉未計價/)
   await click('close')
   assert.deepEqual(await chartRange(),initial)
   assert.deepEqual(records.filter(([op])=>op==='price').slice(beforePrices),[])
   for(const page of ['home','group']){
     const stockView=page==='group',stamp=Date.now()
     const profile={...eqProfile,stockView,online:true,raw:eqProfile.raw
       .replace('NVDAon','AAPLx').replace('nvidia-ondo-tokenized-stock','apple-xstock')}
     const cached=n=>({spotChecked:stamp,series:points(n),history:{30:stamp}})
     const existing={'USD:nvidia-xstock':cached(100),'USD:apple-xstock':cached(32),
       'USD:solana':{spotChecked:stamp,series:[[stamp,1]]}}
     store.profile=JSON.stringify(profile)
     store.prices=JSON.stringify({entries:existing})
     historyCalls.length=0
     marketReply=async url=>{
       assert(url.includes('/coins/apple-xstock/market_chart/range?'),url)
       historyCalls.push({url,at:Date.now()})
       if(historyCalls.length===1)return {status:429,retryAfterMs:1800}
       return intervalReply(url)
     }
     await load()
     if(page==='group')await click('group','p0')
     await p.waitForTimeout(240)
     if(page==='home')assert(!await p.isVisible('.quoteBadge'))
     else assert.equal(await p.innerText('#chartCoverage'),'')
     await click('chartZoom','out')
     if(page==='home')await click('quoteStatus')
     await p.locator('#chartStatus').filter({hasText:'限流（429）'}).waitFor()
     assert.match(await p.innerText('#chartStatus'),/自動補價/)
     assert.match(await p.innerText('#chartCoverage'),/1 \/ 2/)
     if(page==='home')await click('close')
     const atLeft=async()=>assert.match(await p.locator('.curve path[stroke="#1570ff"]').getAttribute('d'),/^M0,/)
     await atLeft()
     await click('chartZoom','left')
     await atLeft()
     const target=await chartRange()
     assert(target[2]>1200)
     assert.equal(historyCalls.length,1)
     await screen('limited-'+page)
     if(page==='home'){
       await click('quoteStatus')
       await p.locator('#quoteReport').filter({hasText:'報價已更新'}).waitFor({timeout:6500})
       assert(!await p.isVisible('.quoteBadge'))
       assert.doesNotMatch(await p.innerText('#quoteReport'),/429|自動補價|1 \/ 2/)
       await click('close')
     }else await p.waitForFunction(()=>document.querySelector('#chartCoverage')?.textContent===''&&
       document.querySelector('#chartStatus')?.textContent==='',null,{timeout:6500})
     assert.equal(historyCalls.length,2)
     assert(historyCalls[1].at-historyCalls[0].at>=1750)
     assert(+new URL(historyCalls[1].url).searchParams.get('from')*1000<target[0])
     assert.deepEqual((await chartRange()).slice(0,2),target.slice(0,2))
     await atLeft()
     await click('chartZoom','right')
     await click('chartZoom','left')
     assert.equal(historyCalls.length,2)
     await screen('resumed-'+page)
     // The same local history is navigable with all price access turned off.
     store.profile=JSON.stringify({...profile,online:false})
     store.prices=JSON.stringify({entries:existing})
     await load()
     if(page==='group')await click('group','p0')
     await click('chartZoom','out')
     if(page==='home')await click('quoteStatus')
     assert.match(await p.innerText('#chartCoverage'),/1 \/ 2/)
     if(page==='home')await click('close')
     await atLeft()
     await click('chartZoom','reset')
     if(page==='home')assert(!await p.isVisible('.quoteBadge'))
     else assert.equal(await p.innerText('#chartCoverage'),'')
     assert.equal(historyCalls.length,2)
   }
   assert.equal(count('query'),baseQueries)
   assert.deepEqual(errors,[])
   console.log('PASS: portfolio local redraw during 429, latest interval auto-resume, token and stock mode, offline reset')
 }
 {
   // A preset can hit a quota before the first price is displayed.
   // Expiry must work without a gesture and stop after leaving the chart.
   const stockOnly={...eqProfile,online:true,holdings:{solana:{'@native':0,[mint]:1}}}
   store.profile=JSON.stringify(stockOnly)
   store.prices='{}'
   let attempts=0
   marketReply=url=>{
     assert(url.includes('/nvidia-xstock/market_chart?vs_currency=usd&days=90'))
     if(++attempts!==2)return {status:429,retryAfterMs:1200}
     const stamp=Date.now()
     return {prices:Array.from({length:2161},(_,i)=>[stamp-(2160-i)*3600000,i+1])}
   }
   await load()
   await p.locator('.quoteBadge').filter({hasText:'限流'}).waitFor()
   await click('quoteStatus')
   assert.match(await p.innerText('#chartStatus'),/自動補價/)
   await click('close')
   await p.waitForFunction(()=>Number(document.querySelector('#chart')?.dataset.points)>600)
   assert.equal(attempts,2)
   await click('span','7')
   await p.waitForTimeout(330)
   assert.equal(attempts,2)
   store.prices='{}'
   await load()
   await p.locator('.quoteBadge').filter({hasText:'限流'}).waitFor()
   await click('wallet')
   await p.waitForTimeout(1600)
   assert.equal(attempts,3)

   // When the asset's USD page is throttled after a successful denominator
   // request, show the retry time and resume without reloading that page.
   const now=Date.now(),seen=[]
   store.profile=JSON.stringify({...stockOnly,currency:'ATOM'})
   store.prices=JSON.stringify({entries:{'ATOM:nvidia-xstock':{series:[[now,30]],time:now,spotChecked:now}}})
   marketReply=url=>{
     const u=new URL(url),coin=u.pathname.split('/')[4]
     assert.equal(u.searchParams.get('vs_currency'),'usd')
     seen.push(coin)
     if(seen.length===2)return {status:429,retryAfterMs:1200}
     return {prices:Array.from({length:2161},(_,i)=>[now-(2160-i)*3600000,coin==='cosmos'?4:100+i/108])}
   }
   await load()
   await p.locator('#main').filter({hasText:'自動補價'}).waitFor()
   assert.match(await p.innerText('#main'),/CoinGecko 限流（429）/)
   assert.equal(await p.locator('#chart').count(),0)
   await p.waitForFunction(()=>Number(document.querySelector('#chart')?.dataset.points)>600)
   assert.deepEqual(seen,['cosmos','nvidia-xstock','nvidia-xstock'])
   assert.doesNotMatch(await p.innerText('#main'),/自動補價/)
   console.log('PASS: single ATOM spot shows the retry time and resumes the missing USD history')
 }

 // Only one day is cached. Move to a completely earlier interval, then
 // make sure a single authorised price fetch fills that exact interval.
 const priceProfile={...eqProfile,online:true,holdings:{solana:{'@native':1}},
   raw:`fiat: [USD]\nsolana:\n  addresses: [${owner}]\n`}
 const localDay=Array.from({length:25},(_,i)=>[Date.now()-(24-i)*3600000-5000,10+i])
 const dayCache=()=>JSON.stringify({entries:{'USD:solana':{series:localDay}}})
 store.profile=JSON.stringify(priceProfile)
 store.prices=dayCache()
 const chainCalls=count('query')
 const loadedPeriods=[]
 let acceptHistory
 marketReply=async url=>{
   if(url.startsWith('https://min-api.cryptocompare.com/data/v2/histohour?fsym=SOL&tsym=USD&'))return {}
   if(url.includes('/coins/solana/market_chart/range?')){
     loadedPeriods.push('range')
     await new Promise(resolve=>{acceptHistory=resolve})
     return intervalReply(url)
   }
   assert(url.includes('/coins/solana/market_chart?'))
   const days=Number(new URL(url).searchParams.get('days'))
   loadedPeriods.push(days)
   return {prices:localDay}
 }
 await load()
 await click('span','1')
 await p.waitForTimeout(450)
 const hours=await chartRange()
 const startRequests=loadedPeriods.length
 await click('chartZoom','out')
 await click('chartZoom','left')
 await click('chartZoom','left')
 const requested=await chartRange()
 assert(requested[1]<hours[0])
 await p.locator('.quoteBadge.loading').waitFor()
 const yEarlier=Math.round((await p.locator('#chart').boundingBox()).y+78)
 await touch('touchStart',66,yEarlier)
 await touch('touchMove',102,yEarlier)
 await p.waitForFunction(start=>+document.querySelector('#chart').dataset.from<start,requested[0])
 const beforeReply=await chartRange()
 assert(beforeReply[0]<requested[0])
 acceptHistory()
 await p.waitForFunction(()=>Number(document.querySelector('#chart')?.dataset.points)>30)
 assert(JSON.parse(store.prices).entries['USD:solana'].series[0][0]<requested[0])
 assert.deepEqual((await chartRange()).slice(0,2),beforeReply.slice(0,2))
 await touch('touchMove',170,yEarlier)
 await p.waitForFunction(start=>+document.querySelector('#chart').dataset.from<start,beforeReply[0])
 const resting=await chartRange()
 assert(resting[0]<beforeReply[0])
 await touch('touchEnd')
 await p.waitForFunction(()=>Number(document.querySelector('#chart')?.dataset.points)>30)
 assert.deepEqual(loadedPeriods.slice(startRequests),['range'])
 assert.deepEqual((await chartRange()).slice(0,2),resting.slice(0,2))
 await screen('history-loaded')
 await click('chartZoom','right')
 await click('chartZoom','left')
 await p.waitForTimeout(420)
 assert.deepEqual(loadedPeriods.slice(startRequests),['range'])
 assert.equal(count('query'),chainCalls)
 const afterExtension=count('price')
 store.profile=JSON.stringify({...priceProfile,online:false})
 await load()
 await click('span','1')
 await click('chartZoom','out')
 await click('chartZoom','left')
 assert((await chartRange())[0]<hours[0])
 await p.waitForTimeout(420)
 assert.equal(count('price'),afterExtension)
 assert.equal(count('query'),chainCalls)

 // An old isolated quote and a fresh 30-day cache flag used to hide this
 // hole. Both a right drag and a pinch must fetch and repaint before lift.
 {
   const hour=3600000, day=24*hour, stamp=Date.now()
   const sparse=()=>JSON.stringify({entries:{'USD:solana':{
     history:{1:stamp,30:stamp},series:[[stamp-30*day,37],...localDay]}}})
   store.profile=JSON.stringify(priceProfile)
   store.prices=sparse()
   const ranged=[]
   let release
   marketReply=async url=>{
     assert(url.includes('/coins/solana/market_chart/range?'),url)
     ranged.push(url)
     await new Promise(resolve=>{release=resolve})
     // Simulate a provider returning partial pages even though the app
     // asks for a much longer buffer. Each gesture reaches another hole.
     const depth=[3,10,31,80][ranged.length-1]||365
     return {prices:intervalReply(url).prices.filter(([at])=>at>=stamp-depth*day)}
   }
   await load()
   await click('span','1')
   await p.waitForTimeout(260)
   const before=await chartRange()
   const y=Math.round((await p.locator('#chart').boundingBox()).y+64)
   // A left swipe at the live edge should not even start a history request.
   await touch('touchStart',255,y)
   await touch('touchMove',155,y)
   await p.locator('.chartStamp').filter({hasText:'已到最新'}).waitFor()
   await touch('touchEnd')
   assert.deepEqual(await chartRange(),before)
   assert.equal(ranged.length,0)
   await touch('touchStart',65,y)
   await touch('touchMove',160,y)
   await p.locator('.quoteBadge.loading').waitFor()
   assert.equal(ranged.length,1)
   const dragged=await chartRange()
   assert(dragged[0]<before[0])
   await touch('touchMove',215,y)
   await p.waitForFunction(t=>+document.querySelector('#chart').dataset.from<t,dragged[0])
   const held=await chartRange()
   assert(held[0]<dragged[0])
   assert.equal(ranged.length,1)
   release()
   await p.waitForFunction(n=>+document.querySelector('#chart').dataset.points>n,held[2])
   assert.deepEqual((await chartRange()).slice(0,2),held.slice(0,2))
   await touch('touchMove',259,y)
   await p.waitForFunction(t=>+document.querySelector('#chart').dataset.from<t,held[0])
   assert((await chartRange())[0]<held[0])
   assert((await chartRange())[2]>=23)
   await touch('touchEnd')
   await p.waitForTimeout(100)
   assert.equal(ranged.length,1)
   await click('chartZoom','reset')
   const pair=(type,d)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:d?
     [{x:160-d,y,id:1},{x:160+d,y,id:2}]:[]})
   await pair('touchStart',135)
   await pair('touchMove',24)
   await p.locator('.quoteBadge.loading').waitFor()
   assert.equal(ranged.length,2)
   const pinched=await chartRange()
   release()
   await p.waitForFunction(n=>+document.querySelector('#chart').dataset.points>n,pinched[2])
   assert.deepEqual((await chartRange()).slice(0,2),pinched.slice(0,2))
   await pair('touchMove',19)
   await p.waitForFunction(t=>+document.querySelector('#chart').dataset.from<t,pinched[0])
   assert((await chartRange())[0]<pinched[0])
   await pair('touchEnd')
   await p.waitForTimeout(110)
   assert.equal(ranged.length,2)
   await screen('moving-history')
   // Even within the same preset there can be an internal gap between
   // the old observation and the refreshed prices. Test the zoom control.
   await click('span','30')
   await p.waitForTimeout(300)
   await click('chartZoom','in')
   await p.locator('.quoteBadge.loading').waitFor()
   assert.equal(ranged.length,3)
   const inside=await chartRange()
   release()
   await p.waitForFunction(n=>+document.querySelector('#chart').dataset.points>n,inside[2])
   assert.deepEqual((await chartRange()).slice(0,2),inside.slice(0,2))
   assert.equal(count('query'),chainCalls)
   // Move beyond the first pending window. Only the newest viewport is
   // queued, and switching pages while it is pending cannot replace it.
   await click('chartZoom','out')
   await click('chartZoom','out')
   await p.locator('.quoteBadge.loading').waitFor()
   const initial=ranged.length
   await click('chartZoom','left')
   await click('chartZoom','left')
   await click('chartZoom','left')
   const latest=await chartRange()
   assert.equal(ranged.length,initial)
   release()
   await p.waitForFunction(()=>document.getElementById('chart')?.dataset.points==='0')
   for(let tries=0;tries<30&&ranged.length===initial;tries++)await p.waitForTimeout(40)
   assert.equal(ranged.length,initial+1)
   assert(+new URL(ranged.at(-1)).searchParams.get('from')*1000<latest[0])
   await click('wallet')
   release()
   await p.waitForTimeout(160)
   assert.equal(await p.locator('#main').getAttribute('data-page'),'wallet')
   assert.equal(count('query'),chainCalls)
   assert.deepEqual(errors,[])
   console.log('PASS: consistent pan direction, live right drag and pinch, missing interior prices, latest viewport and stale replies')
 }

 // Provider opt-in is separate from the existing public price permission.
 {
   const wrapped='So11111111111111111111111111111111111111112'
   const configured='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
   const other='Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'
   store.profile=JSON.stringify({raw:'fiat: [USD]\nsolana:\n  addresses: ['+owner+']\n  tokens:\n    '+configured+': {symbol: USDC, coingecko: usd-coin}\n',
     currency:'USD',online:true,rows:[],dates:{},holdings:{solana:{'@native':2,[configured]:3,[other]:1}},
     nativeDetails:{},costs:{},receipts:{},sync:{},approvals:{}})
   store.prices='{}'
   const sent=[]
   marketReply=url=>{
     sent.push(url)
     assert(!url.includes(other)&&!url.includes(owner))
     if(url.includes('/price/v3?'))return {
       [wrapped]:{usdPrice:80,liquidity:50000,blockId:1},
       [configured]:{usdPrice:1,liquidity:25000,priceChange24h:.02,blockId:2}}
     if(url.includes('market_chart'))return {prices:[[Date.now()-86400000,1],[Date.now()-10000,1]]}
     return {solana:{usd:70},'usd-coin':{usd:1}}
   }
   await load()
   await click('wallet');await click('prices')
   await p.locator('[data-action=routePrices]').waitFor()
   assert(!sent.some(url=>url.includes(configured)||url.includes('jup.ag')))
   const compareRow=p.locator('[data-action=compareKey]')
   assert.match(await compareRow.innerText(),/未設定/)
   await click('compareKey')
   assert.equal(await p.locator('#compareSecret').getAttribute('type'),'password')
   await p.locator('#compareSecret').fill('bad key')
   await click('ok')
   assert.match(await p.innerText('#error'),/API Key/)
   await p.locator('#compareSecret').fill('test-compare-fixture')
   await click('ok')
   assert.match(await compareRow.innerText(),/已設定/)
   assert(!JSON.stringify(store).includes('test-compare-fixture'))
   await click('compareKey')
   assert.equal(await p.locator('#compareSecret').inputValue(),'')
   await click('ok')
   assert.match(await compareRow.innerText(),/未設定/)
   assert(!sent.some(url=>url.includes('test-compare-fixture')||url.includes('cryptocompare')))
   await click('routePrices')
   assert.match(await p.innerText('#modal'),/Jupiter[\s\S]*DEX Screener[\s\S]*Osmosis SQS/)
   await screen('chain-consent')
   await click('close')
   assert(!JSON.parse(store.profile).chainQuotes)
   await click('prices');await click('routePrices');await click('ok')
   for(let i=0;i<80&&(!sent.some(u=>u.includes('jup.ag'))||quoteRun);i++)await p.waitForTimeout(50)
   assert(JSON.parse(store.profile).chainQuotes)
   const requested=sent.filter(url=>url.includes('jup.ag'))
   assert.equal(requested.length,1)
   assert.deepEqual(new URL(requested[0]).searchParams.get('ids').split(',').sort(),[configured,wrapped])
   assert.equal(JSON.parse(store.prices).spots['USD:solana:@native'].price,80)
   await click('prices');await screen('chain-settings')
   await click('sourceReport')
   assert.match(await p.innerText('#modal'),/Jupiter[\s\S]*取得時間/)
   await screen('chain-sources')
   await click('close');await click('prices');await click('jupiterKey')
   await p.locator('#jupiterSecret').fill('test-public-fixture')
   await click('ok')
   await p.locator('[data-action=legacyPrices]').waitFor()
   assert(records.some(([op,key])=>op==='jupiterKey'&&key==='test-public-fixture'))
   assert(!JSON.stringify(store).includes('test-public-fixture'))
   await click('close');await click('home')
   await p.locator('.big').filter({hasText:'$163.00'}).waitFor()
   await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
   await p.waitForTimeout(200)
   assert.equal(sent.filter(u=>u.includes('jup.ag')).length,1)
   for(let i=0;i<115&&sent.filter(u=>u.includes('jup.ag')).length<2;i++)await p.waitForTimeout(100)
   const visible=sent.filter(u=>u.includes('jup.ag')).length
   assert.equal(visible,2)
   assert(!sent.some(u=>u.includes('test-public-fixture')))
   // Android can restore WebView visibility while the lock screen still has focus.
   await p.evaluate(()=>{sessionStorage.quoteReturn='pending'})
   await p.waitForTimeout(5200)
   assert.equal(sent.filter(u=>u.includes('jup.ag')).length,visible)
   // An automatic plan with only routed assets has no legacy IDs or tickers.
   const starts=quoteStarts,queries=count('query'),requests=count('price')
   await returnToApp()
   await waitForRequests('price',requests+1)
   assert.equal(quoteStarts,starts+1)
   assert.equal(count('query'),queries)
   assert.equal(sent.filter(u=>u.includes('jup.ag')).length,visible+1)
   await click('wallet');await click('prices')
   await click('legacyPrices')
   for(let i=0;i<80&&quoteRun;i++)await p.waitForTimeout(50)
   assert.equal(JSON.parse(store.profile).chainQuotes,false)
   assert.equal(sent.filter(u=>u.includes('jup.ag')).length,visible+1)
   await click('prices');await click('disable')
   const disabled=sent.length
   await click('home')
   await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
   await p.waitForTimeout(400)
   assert.equal(sent.length,disabled)
   assert(!JSON.parse(store.profile).online)
   assert.deepEqual(errors,[])
   marketReply=null
   console.log('PASS: routing opt-in, scoped worker, unknown mint exclusion, sources and revocation')
 }


 // Visible stocks share verified routes with details. A mint alone cannot show a badge.
 {
   delete store.stockRoutes
   const {NVDA,AAPL,FTNT,CIBR}=JSON.parse(text('app/src/main/assets/stock-mints.json')).tickers
   const start=count('stockTokens')
   const seen=[]
   let liquid=true
   stockTokenReply=(op,key)=>{
     seen.push([op,key])
     if(op==='stockTokenRoute'){
       if(key===NVDA.ondo)return 'no'
       if(key===CIBR.ondo)return '601700'
       return key===NVDA.backpack?'1000200':'999500'
     }
     if(!key)return ''
     if(!liquid)return '[]'
     if(key==='FTNT')return JSON.stringify([{mint:FTNT.xstocks,symbol:'FTNTx',issuer:'xStocks',price:75,liquidity:0}])
     if(key==='CIBR')return JSON.stringify([{mint:CIBR.ondo,symbol:'CIBRon',issuer:'Ondo',price:117.54}])
     if(key==='AAPL')return JSON.stringify([{mint:AAPL.xstocks,symbol:'AAPLx',issuer:'xStocks',price:225,liquidity:501000}])
     assert.equal(key,'NVDA')
     return JSON.stringify([
       {mint:NVDA.ondo,symbol:'NVDAon',issuer:'Ondo',price:145,liquidity:2400},
       {mint:NVDA.backpack,symbol:'NVDA',issuer:'Backpack Securities',price:144,liquidity:1200000},
       {mint:NVDA.xstocks,symbol:'NVDAx',issuer:'xStocks',price:144.25,liquidity:2650000}])
   }
   store.profile=JSON.stringify({...eqProfile,stockView:true,watchlist:{mode:'stock',stock:['stock:FTNT','stock:AAPL','stock:CIBR']}})
   store.prices='{}'
   marketReply=url=>url.includes('market_chart')?{prices:[]}:
     {'nvidia-xstock':{usd:100},'nvidia-ondo-tokenized-stock':{usd:110}}
   await p.setViewportSize({width:320,height:680})
   await load()
   await click('equity','equity:NVDA')
   assert.equal(count('stockTokens'),start)
   await click('routePrices')
   assert.match(await p.innerText('#modal'),/Jupiter.*1 USDC/s)
   assert.equal(count('stockTokens'),start)
   await click('ok')
   await p.waitForSelector('#stockTokens .stockToken')
   await p.locator('.meanLine').filter({hasText:'105.00'}).waitFor()
   await p.waitForSelector('#quoteDock',{state:'hidden'})
   assert.deepEqual(await p.locator('#stockTokens .stretch small').allTextContents(),['xStocks','Backpack Securities'])
   assert.deepEqual(seen,[['stockTokens','NVDA'],...['xstocks','backpack','ondo'].map(tag=>['stockTokenRoute',NVDA[tag]])])
   assert.match(await p.innerText('#stockTokens'),/2,650,000.00/)
   assert.deepEqual(await p.locator('#stockTokens .right small').allTextContents(),['往返損失 0.05%','往返收益 0.02%'])
   assert.doesNotMatch(await p.innerText('#stockTokens'),/NVDAon/)
   assert.match(await p.innerText('.meanLine'),/105.00/)
   assert.equal(await p.locator('[data-action=asset]').count(),2)
   await p.locator('#stockTokens').evaluate(panel=>panel.scrollIntoView({block:'center'}))
   await screen('verified-stock-tokens')
   await click('stockTokenInfo',NVDA.xstocks)
   assert.equal(await p.innerText('.tokenMint code'),NVDA.xstocks)
   assert.match(await p.innerText('#modal'),/xStocks[\s\S]*144.25/)
   assert.equal(await p.getAttribute('#modal [data-pool]','data-pool'),'solana:'+NVDA.xstocks)
   assert.equal(records.findLast(([op])=>op==='poolDepth')[1],'solana:'+NVDA.xstocks)
   await screen('verified-stock-mint')
   await click('close')
   assert(!store.profile.includes(NVDA.backpack)&&!store.prices.includes(NVDA.backpack))
   assert(store.stockRoutes.includes(NVDA.backpack)&&!store.stockRoutes.includes(owner))
   await click('back')
   assert.equal(await p.locator('#topHoldings .stockTokenBadge').count(),1)
   await click('holdings')
   assert.equal(await p.locator('#results .stockTokenBadge').count(),1)
   await click('pie')
   await click('group','p0')
   assert.equal(await p.locator('.equity.weightRow .stockTokenBadge').count(),1)
   assert.equal(await p.locator('.legend .stockTokenBadge').count(),1)
   await click('market')
   const badge=code=>p.locator('.watchRow [data-id="stock:'+code+'"] .stockTokenBadge')
   await p.locator('.watchRow').last().evaluate(row=>row.scrollIntoView({block:'center'}))
   await badge('AAPL').waitFor()
   await badge('CIBR').waitFor()
   assert.equal(await badge('FTNT').count(),0)
   assert(seen.some(([op,id])=>op==='stockTokens'&&id==='FTNT'))
   assert(!seen.some(([,id])=>id===FTNT.xstocks))
   await screen('verified-stock-badges')
   await p.fill('#search','AAPL')
   assert(await p.isVisible('.marketResult [data-id="stock:AAPL"] .stockTokenBadge'))
   await click('clearQuery')
   await click('watch','stock:FTNT')
   await p.waitForSelector('#routeDock',{state:'hidden'})
   assert.match(await p.innerText('#stockTokens'),/目前沒有已驗證/)
   await click('back')
   await click('watch','stock:CIBR')
   assert.match(await p.innerText('#stockTokens .stockToken'),/CIBRon.*Ondo.*未提供.*往返損失 39\.83%/s)
   await p.locator('#stockTokens').evaluate(panel=>panel.scrollIntoView({block:'center'}))
   await screen('cibr-round-trip')
   await click('stockTokenInfo',CIBR.ondo)
   assert.equal(await p.innerText('.tokenMint code'),CIBR.ondo)
   assert.match(await p.innerText('#modal'),/117\.54.*流動性 \(USD\).*未提供.*1 USDC 買入再賣回.*0\.6017 USDC.*往返損失.*39\.83%/s)
   assert.equal(seen.filter(([op,id])=>op==='stockTokenRoute'&&id===CIBR.ondo).length,1)
   await screen('cibr-round-trip-detail')
   await click('close')
   await click('back')
   await click('watch','stock:AAPL')
   assert.equal(seen.filter(([op,id])=>op==='stockTokens'&&id==='AAPL').length,1)
   await p.waitForSelector('#stockTokens .stockToken')
   assert.match(await p.innerText('#stockTokens'),/AAPLx/)
   assert.doesNotMatch(await p.innerText('#stockTokens'),/NVDA/)
   liquid=false
   await click('refreshStockTokens')
   await p.waitForSelector('[data-action=refreshStockTokens]')
   assert.match(await p.innerText('#stockTokens'),/目前沒有已驗證/)
   assert.equal(await p.locator('#stockTokens .stockToken').count(),0)
   await click('back')
   assert.equal(await badge('AAPL').count(),0)
   await click('watchAdd')
   await p.fill('#search','NVDA')
   assert(await p.isVisible('.watchChoice[data-id="stock:NVDA"] .stockTokenBadge'))
   await p.fill('#search','FTNT')
   assert.equal(await p.locator('.watchChoice[data-id="stock:FTNT"] .stockTokenBadge').count(),0)
   await click('back')
   await click('wallet')
   // Replay the persisted checks from a regular session, then launch after the close.
   const checked=Date.parse('2026-12-23T18:27:00Z')
   store.stockRoutes=JSON.stringify(JSON.parse(store.stockRoutes).map(item=>({
     ...item,start:checked,rows:item.rows.map(row=>({...row,checked}))
   })))
   await p.addInitScript(()=>{
     if(sessionStorage.afterClose)Date.now=()=>Date.parse('2026-12-23T23:00:00Z')
   })
   routeTime=Date.parse('2026-12-23T23:00:00Z')
   await p.evaluate(()=>sessionStorage.afterClose='yes')
   const saved=store.stockRoutes,checks=seen.length
   await load()
   await p.waitForSelector('#topHoldings .stockTokenBadge.cached')
   await click('market')
   await badge('CIBR').waitFor()
   assert.match(await badge('CIBR').getAttribute('aria-label'),/盤中快取.*2026/)
   assert.equal(await badge('AAPL').count(),0)
   await click('watch','stock:CIBR')
   assert.match(await p.innerText('#stockTokens'),/盤中快取.*2026.*CIBRon.*未提供.*39\.83%/s)
   assert.equal(seen.length,checks)
   await p.locator('#stockTokens').evaluate(panel=>panel.scrollIntoView({block:'center'}))
   await screen('cibr-session-cache')
   await click('stockTokenInfo',CIBR.ondo)
   assert.match(await p.innerText('#modal'),/0\.6017 USDC.*盤中快取/s)
   await click('close')
   await click('refreshStockTokens')
   await p.waitForSelector('[data-action=refreshStockTokens]')
   assert.match(await p.innerText('#stockTokens'),/39\.83%.*這次查無雙向報價/s)
   assert.deepEqual(seen.slice(checks),[['stockTokens','CIBR']])
   assert.equal(store.stockRoutes,saved)
   routeTime=0
   await p.evaluate(()=>delete sessionStorage.afterClose)
   await p.setViewportSize({width:400,height:860})
   marketReply=null
   stockTokenReply=null
   console.log('PASS: verified stock tokens, route filtering, issuer and mint details, stock and watchlist separation')
 }

 // Keep the first route pending while the user leaves this tab. No scrolling
 // or opening details is needed to check the stock at the bottom of the list.
 {
   const {tickers}=JSON.parse(text('app/src/main/assets/stock-mints.json'))
   const codes='AAPL AMD COST NVDA AMZN PLTR TSLA MSFT COIN NFLX GOOG META SPY QQQ CIBR'.split(' ')
   const list=(id,items)=>({id,name:id,stock:items.map(t=>'stock:'+t),token:[]})
   const watchlist={mode:'stock',active:'Tech',lists:[list('Tech',codes),list('Other',['NVDA','MSTR'])]}
   store.profile=JSON.stringify({...eqProfile,online:true,chainQuotes:true,stockView:false,watchlist})
   delete store.stockRoutes
   store.prices='{}'
   marketReply=()=>({})
   let unblock,hold='AAPL'
   const lookups=[],swaps=[]
   stockTokenReply=async(op,id)=>{
     if(op==='stockTokenRoute'){
       swaps.push(id)
       return '999500'
     }
     assert(tickers[id],id)
     lookups.push(id)
     if(id===hold)await new Promise(resolve=>{unblock=resolve})
     return JSON.stringify([{mint:tickers[id].ondo,symbol:id+'on',issuer:'Ondo',price:123,liquidity:125000}])
   }
   await p.setViewportSize({width:360,height:700})
   await load()
   assert.equal(lookups.length,0)
   await click('market')
   await p.locator('#routeLabel').filter({hasText:'0/15'}).waitFor()
   assert(await p.locator('.watchRow').last().evaluate(row=>row.getBoundingClientRect().top>innerHeight))
   await click('routeShow')
   assert.match(await p.innerText('#routeProgress'),/股票代幣路徑與流動性.*0\/15.*0 檔有雙向報價/s)
   await click('close')
   await click('watch','stock:NVDA')
   assert.match(await p.innerText('#stockTokens'),/正在確認買賣路徑/)
   await click('back')
   await click('watchTab','Other')
   await p.locator('#routeLabel').filter({hasText:'0/16'}).waitFor()
   assert.deepEqual(lookups,['AAPL'])
   hold='COST'
   unblock()
   await p.locator('#routeLabel').filter({hasText:'3/16'}).waitFor()
   assert.deepEqual(lookups.slice(0,3),['AAPL','NVDA','AMD'])
   await p.waitForSelector('[data-id="stock:NVDA"] .stockTokenBadge')
   await click('watchTab','Tech')
   await p.setViewportSize({width:400,height:860})
   await p.evaluate(()=>scrollTo(0,0))
   await screen('stock-route-dock')
   await click('routeShow')
   await screen('stock-route-progress')
   const hides=routeHides
   await click('quoteHide')
   assert.equal(routeHides,hides+1)
   await p.evaluate(()=>sessionStorage.notification='routes')
   await load()
   await p.evaluate(()=>delete sessionStorage.notification)
   await p.locator('#routeProgress').filter({hasText:'3/16'}).waitFor()
   await click('close')
   await click('wallet')
   // Both jobs can run together. Cancelling prices leaves routes alone.
   let releasePrice
   const blocked=new Promise(resolve=>{releasePrice=resolve})
   marketReply=async()=>{await blocked;return {}}
   await click('prices')
   await click('fetch')
   await p.waitForSelector('#quoteDock')
   assert(await p.locator('#routeDock').evaluate(el=>el.getBoundingClientRect().bottom<=
     document.querySelector('#quoteDock').getBoundingClientRect().top+1))
   await click('quoteShow')
   await click('quoteCancel')
   releasePrice()
   marketReply=()=>({})
   assert(await p.isVisible('#routeDock'))
   hold=null
   unblock()
   await p.waitForSelector('#routeDock',{state:'hidden'})
   assert.equal(lookups.length,16)
   assert.deepEqual(new Set(lookups),new Set([...codes,'MSTR']))
   assert.equal(swaps.length,16)
   assert.equal(JSON.parse(store.stockRoutes).length,16)
   await click('market')
   await click('watch','stock:CIBR')
   assert.match(await p.innerText('#stockTokens'),/CIBRon.*125,000.00.*0\.05%/s)
   assert.equal(lookups.length,16)
   // The manual refresh can be cancelled without losing prior checks or
   // reviving a late worker response on the next screen paint.
   hold='CIBR'
   const saved=store.stockRoutes
   await click('refreshStockTokens')
   await p.waitForSelector('#routeDock')
   for(let i=0;i<60&&lookups.length===16;i++)await p.waitForTimeout(50)
   assert.equal(lookups.length,17)
   await click('routeShow')
   await click('routeCancel')
   await p.waitForSelector('#routeDock',{state:'hidden'})
   unblock()
   await p.waitForTimeout(300)
   assert.equal(swaps.length,16)
   assert.equal(store.stockRoutes,saved)
   assert.equal(lookups.length,17)
   assert.match(await p.innerText('#stockTokens'),/CIBRon/)
   assert.doesNotMatch(await p.innerText('#stockTokens'),/正在確認買賣路徑/)
   await click('refreshStockTokens')
   await p.waitForSelector('#routeDock')
   for(let i=0;i<60&&lookups.length===17;i++)await p.waitForTimeout(50)
   assert.equal(lookups.length,18)
   await click('wallet')
   await click('prices')
   await click('disable')
   await p.waitForSelector('#routeDock',{state:'hidden'})
   unblock()
   await click('market')
   assert.equal(await p.locator('.stockTokenBadge').count(),0)
   assert.equal(swaps.length,16)
   assert.equal(store.stockRoutes,saved)
   await p.setViewportSize({width:400,height:860})
   stockTokenReply=null
   marketReply=null
   console.log('PASS: full offscreen route batch, detail priority, independent progress, continuation across tabs and reload, cancellation')
 }

 // An unlisted stock needs an explicit detail check, including after a reload.
 {
   const ticker='QATEST',id='stock:'+ticker,tokenMint='1'.repeat(31)+'2'
   const token={mint:tokenMint,symbol:'QATESTon',issuer:'Ondo',price:33.42}
   const seen=[]
   let tokens=[],output='no'
   stockTokenReply=(op,key)=>{
     seen.push([op,key])
     if(op==='stockTokens'){assert.equal(key,ticker);return JSON.stringify(tokens)}
     assert.equal(key,tokenMint)
     return output
   }
   store.profile=JSON.stringify({...eqProfile,online:true,chainQuotes:true,stockView:false,
     watchlist:{mode:'stock',stock:[id]}})
   delete store.stockRoutes
   store.prices='{}'
   marketReply=()=>({})
   await p.setViewportSize({width:360,height:740})
   await load()
   await click('market')
   await click('watch',id)
   const check=p.locator('#stockTokens [data-action=refreshStockTokens]')
   await check.waitFor()
   assert.equal(await check.innerText(),'手動檢查 Jupiter')
   assert.deepEqual(seen,[])
   await p.locator('#stockTokens').evaluate(panel=>panel.scrollIntoView({block:'center'}))
   await screen('stock-manual-check')
   await click('refreshStockTokens')
   await check.waitFor()
   assert.match(await p.innerText('#stockTokens'),/未找到通過驗證且有近期價格/)
   tokens=[token]
   await click('refreshStockTokens')
   await check.waitFor()
   assert.match(await p.innerText('#stockTokens'),/找到已驗證代幣，但查無雙向報價/)
   assert.equal(await p.locator('#stockTokens .stockToken').count(),0)
   output='999500'
   await click('refreshStockTokens')
   await p.waitForSelector('#stockTokens .stockToken')
   assert.match(await p.innerText('#stockTokens'),/QATESTon.*Ondo.*未提供.*0\.05%/s)
   await click('stockTokenInfo',tokenMint)
   assert.equal(await p.innerText('.tokenMint code'),tokenMint)
   await click('close')
   await click('back')
   await p.waitForSelector('.watchRow .stockTokenBadge')
   assert(store.stockRoutes.includes(tokenMint)&&!store.profile.includes(tokenMint)&&!store.prices.includes(tokenMint))
   await load()
   await click('market')
   await p.waitForSelector('.watchRow .stockTokenBadge.cached')
   await click('watch',id)
   await check.waitFor()
   assert.match(await p.innerText('#stockTokens'),/快取.*QATESTon/s)
   assert.deepEqual(seen.map(([,key])=>key),[ticker,ticker,tokenMint,ticker,tokenMint])
   await p.setViewportSize({width:400,height:860})
   stockTokenReply=null
   marketReply=null
   console.log('PASS: manual Jupiter discovery, missing verification vs missing route, encrypted cache and stock badge')
 }

 // Public indices and bulletin feeds have independent consent and never use wallet queries.
 const baseRequests=count('query'),basePrices=count('price'),baseIndices=count('indexPrice')
 const profile={raw:`fiat: [TWD]\ninclude_sol_stake: true\nsolana:\n  addresses: [${owner}]\ntia:\n  addresses: [celestia1${'x'.repeat(38)}]\nethereum:\n  addresses: [0x${'a'.repeat(40)}]\n`,
    rows:[],dates:{},holdings:{tia:{'@native':142.37},solana:{'@native':2.8},ethereum:{'@native':1.1}},
    nativeDetails:{tia:{liquid:30,staked:100,unbonding:10,rewards:2.37,time:Date.now(),unlockAt:Date.now()+7*86400000},
      solana:{liquid:1,staked:1.5,unbonding:0.29,rewards:0.012345,reserve:0.01,epoch:101,time:Date.now()},
      ethereum:{liquid:1.1,time:Date.now()}},costs:{},receipts:{},sync:{},approvals:{},online:false}
 store.profile=JSON.stringify(profile)
 store.prices='{}'
 indexReply=url=>{
   assert(!url.includes(owner)&&!url.includes('TWD'))
   const id=url.split('%5E')[1].split('?')[0]
   const ts=Math.floor(Date.now()/1000)-8
   const n=url.endsWith('1d')?90:url.endsWith('5d')?145:url.endsWith('2y')?732:230
   const step=n===90?60:n===145?1200:86400
   const level=({GSPC:6280.42,DJI:44720.6,IXIC:20530.14,NDX:22840.1,SOX:5250.25,RUT:2230.3,VIX:16.32})[id]
   const movement=['SOX','VIX'].includes(id)?-1:1
   return {chart:{result:[{meta:{symbol:'^'+id,currency:'USD',instrumentType:'INDEX',regularMarketTime:ts,
     regularMarketPrice:level,previousClose:level*(1-movement*(0.006+level%1/100)),exchangeDataDelayedBy:id==='SOX'?15:0,
     currentTradingPeriod:{regular:{start:ts-6500,end:ts+6000}}},
     timestamp:Array.from({length:n},(_,i)=>ts-(n-i)*step),
     indicators:{quote:[{close:Array.from({length:n},(_,i)=>level*(1+movement*((i-n)/12000+Math.sin(i*.21)*.002+Math.cos(i*1.8)*.0005)))}]}}]}}
 }
 bulletinReply=key=>{
   if(key==='solana:sgp')return JSON.stringify([{type:'file',name:'sgp-0001-solana-constitution.md'}])
   if(key.endsWith(':news'))return `<rss><channel><item><title>生態系開發團隊公布技術藍圖 - 測試新聞</title><pubDate>${new Date().toUTCString()}</pubDate><source>測試新聞</source><link>https://news.google.com/rss/articles/CBM-testlink?oc=5</link></item><item><title>偽造連結</title><link>https://evil.test/</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`
   if(key.endsWith(':forum'))return `<rss><channel><item><title>Proposal &amp; voting</title><pubDate>${new Date().toUTCString()}</pubDate><link>https://forum.solana.com/t/simd/142</link></item></channel></rss>`
   return JSON.stringify({proposals:[{id:82,status:2,title:'社群提案範例 · 升級網路參數',metadata:'https://evil.test/',voting_end_time:new Date(Date.now()+86400000).toISOString()}]})
 }
 await p.setViewportSize({width:320,height:740})
 await load()
 await click('market')
 assert.equal(count('indexPrice'),baseIndices)
 assert.equal(count('bulletin'),0)
 await click('indexSettings');await click('ok')
 await p.waitForSelector('.indexCard strong:text("6,280.42")')
 assert.equal(count('indexPrice'),baseIndices+7)
 await click('toggleIndices')
 await screen('indices-oled')
 await p.fill('#search','費半')
 assert.equal(await p.locator('.indexCard').count(),1)
 assert.match(await p.innerText('.indexCard'),/延遲/)
 await click('clearQuery')
 await click('wallet');await click('appearance');await click('theme','light')
 await p.setViewportSize({width:400,height:860})
 await click('market');await screen('benchmarks')
 await click('index','GSPC')
 await p.waitForFunction(()=>document.querySelector('#reading').innerText.includes('近 24 小時'))
 assert.equal((await chartRange())[1]-(await chartRange())[0],86400000)
 assert.match(await p.innerText('.indexMeta'),/前收/)
 assert(records.some(([op,url])=>op==='indexPrice'&&url.endsWith('range=5d')))
 assert(!/NT\$|\$/.test(await p.innerText('#reading')))
 await screen('index')
 const singleIndex=count('indexPrice')
 for(let i=0;i<3;i++)await click('chartZoom','out')
 await p.waitForFunction(()=>+document.getElementById('chart').dataset.points>146)
 assert.equal(count('indexPrice'),singleIndex+1)
 assert(records.some(([op,url])=>op==='indexPrice'&&url.endsWith('range=1mo')))
 await click('span','365')
 await p.waitForTimeout(360)
 assert(records.some(([op,url])=>op==='indexPrice'&&url.endsWith('range=2y')))
 await click('chartZoom','out')
 assert((await chartRange())[1]-(await chartRange())[0]>=729*86400000)
 assert((await chartRange())[2]>700)
 await click('chartZoom','in')
 assert(await p.isVisible('#zoomPeriod'))
 await click('back')
 await p.evaluate(()=>scrollTo(0,0))
 const beforeIndexPull=count('indexPrice')
 // Start above the search field, where pull-to-refresh is enabled.
 await pull(112,'',38)
 await waitForRequests('indexPrice',beforeIndexPull+7)
 await p.waitForSelector('#quoteDock',{state:'hidden'})
 assert.equal(count('indexPrice'),beforeIndexPull+7)
 await click('indexSettings');await click('stopIndices')
 assert.equal(consent.indexAccess,'no')
 await click('chains')
 assert.equal(await p.locator('[data-action="chain"]').count(),6)
 await click('chain','tia')
 assert.match(await p.innerText('.nativeCard'),/質押中\n100/)
 assert.equal(count('bulletin'),0)
 await click('newsSettings');await click('ok')
 await p.waitForSelector('.headline')
 assert.equal(await p.locator('.headline').count(),2)
 assert(!/偽造連結|evil/.test(await p.innerText('#bulletins')))
 await p.locator('.nativeCard').evaluate(x=>window.scrollBy(0,x.getBoundingClientRect().top-60))
 await screen('chain')
 const proposal='https://www.mintscan.io/celestia/proposals/82'
 await click('publicLink',proposal)
 assert.match(await p.innerText('#modal'),/www.mintscan.io/)
 assert.equal(count('openPublic'),0)
 await click('close')
 await click('publicLink',proposal)
 await click('ok')
 assert(records.some(([op,url])=>op==='openPublic'&&url===proposal))
 await click('back');await click('chain','solana')
 assert.match(await p.innerText('.nativeCard'),/0\.012345/)
 assert.match(await p.innerText('#bulletins'),/Proposal & voting/)
 assert.match(await p.innerText('#bulletins'),/SGP-0001/)
 assert(await p.isVisible('[data-id="https://governance.solana.com/proposals"]'))
 await click('metric','qty');await click('eye')
 assert(!/1\.5|0\.012345/.test(await p.innerText('.nativeCard')))
 await click('back');await click('chain','ethereum')
 assert.match(await p.innerText('#bulletins'),/社群共識/)
 await click('supplement','ethereum')
 await p.fill('#staked','4.02')
 await click('ok')
 assert.equal(JSON.parse(store.profile).supplement.ethereum.staked,4.02)
 assert.equal(JSON.parse(store.profile).holdings.ethereum['@native'],1.1)
 await click('newsSettings');await click('stopNews')
 assert.equal(consent.bulletinAccess,'no')
 const sent=count('bulletin')
 await click('back')
 assert.equal(await p.locator('[data-action="chain"][data-id="ux"]').count(),0)
 await click('chain','sei')
 assert.equal(await p.locator('#bulletins .portals button').count(),2)
 assert.equal(count('bulletin'),sent)
 assert.equal(count('query'),baseRequests)
 assert.equal(count('price'),basePrices)
 // Chain consent from an earlier installation must never disclose a ticker.
 {
   consent.bulletinAccess='yes'
   store.profile=JSON.stringify({...profile,stockView:true,
     raw:`fiat: [USD]\ninclude_spl: true\nsolana:\n  addresses: [${owner}]\n  tokens:\n    ${mint}: {symbol: NVDAx, coingecko: nvidia-xstock}\n`,
     holdings:{solana:{[mint]:2}},watchlist:{mode:'stock',stock:['stock:NVDA','stock:BRK-B','stock:AAPL'],token:['coin:bitcoin']}})
   const requests=[]
   let late
   bulletinReply=key=>{
     requests.push(key)
     if(key==='stock:AAPL:news')return new Promise(resolve=>late=resolve)
     if(key==='stock:BRK-B:news')return '<rss><channel/></rss>'
     assert.equal(key,'stock:NVDA:news')
     if(requests.length===2)return '<invalid/>'
     return `<rss><channel><item><title>NVDA 公布財報 - 測試新聞</title><pubDate>${new Date().toUTCString()}</pubDate><source>測試新聞</source><link>https://news.google.com/rss/articles/CBM-testlink?oc=5</link></item><item><title>偽造連結</title><link>https://evil.test/</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`
   }
   await p.setViewportSize({width:320,height:740})
   await load()
   await click('equity','equity:NVDA')
   assert.match(await p.innerText('#bulletins'),/開啟股票新聞/)
   await click('newsSettings','stock')
   assert.match(await p.innerText('#modal'),/Google 新聞.*IP.*代號/)
   assert.deepEqual(requests,[])
   await click('ok')
   await p.waitForSelector('#bulletins .headline')
   assert.match(await p.innerText('#bulletins'),/股票新聞 · NVDA/)
   assert.doesNotMatch(await p.innerText('#bulletins'),/治理|提案|投票|偽造連結/)
   assert.equal(await p.innerText('.headline b'),'NVDA 公布財報')
   await click('publicLink','https://news.google.com/rss/articles/CBM-testlink?oc=5')
   assert.match(await p.innerText('#modal'),/news.google.com/)
   await click('close')
   await click('asset','solana:'+mint)
   assert.equal(await p.innerText('#bulletins .headline b'),'NVDA 公布財報')
   await click('market')
   await click('watch','stock:NVDA')
   assert.equal(await p.innerText('#bulletins .headline b'),'NVDA 公布財報')
   assert.deepEqual(requests,['stock:NVDA:news'])
   await p.locator('#bulletins').scrollIntoViewIfNeeded()
   await screen('stock-news')
   await click('reloadNews')
   assert.match(await p.innerText('#bulletins'),/更新失敗 · 快取/)
   assert.equal(await p.innerText('.headline b'),'NVDA 公布財報')
   await p.evaluate(()=>scrollTo(0,0))
   await pull(112,'',38)
   assert.deepEqual(requests,Array(3).fill('stock:NVDA:news'))
   assert.doesNotMatch(await p.innerText('#bulletins'),/更新失敗/)
   await click('back');await click('watch','stock:AAPL')
   assert.match(await p.innerText('#bulletins'),/正在更新/)
   await click('back');await click('watch','stock:BRK-B')
   late('<invalid/>')
   await p.waitForSelector('#bulletins .note:text("暫無消息")')
   assert.match(await p.innerText('#bulletins'),/股票新聞 · BRK-B/)
   await click('back');await click('viewMode','token');await click('watch','coin:bitcoin')
   assert.equal(await p.locator('#bulletins').count(),0)
   await click('back');await click('viewMode','stock')
   assert.deepEqual(requests.slice(3),['stock:AAPL:news','stock:BRK-B:news'])
   await click('wallet');await click('newsSettings','stock');await click('stopNews','stock')
   assert.equal(consent.stockNewsAccess,'no')
   assert.equal(consent.bulletinAccess,'yes')
   await click('market');await click('watch','stock:AAPL')
   assert.match(await p.innerText('#bulletins'),/開啟股票新聞/)
   assert.equal(requests.length,5)
   assert.equal(count('query'),baseRequests)
   assert.equal(count('price'),basePrices)
   consent.bulletinAccess='no'
   await p.setViewportSize({width:400,height:860})
   console.log('PASS: independent stock news, issuer and watchlist cache, ticker isolation and refresh')
 }
 // Detect Ethereum tokens in a previously synced ETH-only account without editing YML.
 // A remembered sync can start while the modal is still hidden. Wait for
 // its actual acknowledgement before reloading or replacing the profile.
 p.setDefaultTimeout(16000)
 const syncRemembered=async()=>{
   const previous=last?.id
   await click('syncAll')
   for(let i=0;i<300&&(last?.id===previous||session||quoteRun);i++)await p.waitForTimeout(50)
   assert.notEqual(last?.id,previous)
   assert(last?.finished&&!last.failed&&!session&&!quoteRun)
   await p.waitForSelector('#modal',{state:'hidden'})
 }
 {
   const address='0x'+'ab'.repeat(20)
   const tokens=[
     ['EURCV','0x5f7827fdeb7c20b443265fc2f40845b715385ff2','societe-generale-forge-eurcv',1.25],
     ['ZCHF','0xb58e61c3098d85632df34eecfb899a1ed80921cb','frankencoin',3.5]
   ]
   const raw=`fiat: [USD]\nethereum:\n  addresses: [${address}]\n  endpoint: https://eth.test/\n`
   store.profile=JSON.stringify({raw,rows:[],dates:{},holdings:{ethereum:{'@native':0}},costs:{},receipts:{},sync:{},
     approvals:{ethereum:{scope:JSON.stringify(['ethereum','https://eth.test/',[address],[],false,false])}},online:false})
   store.prices='{}'
   const calls=[]
   let empty=false,disputed=false
   const pages=[]
   balancesReply=({contracts})=>batchReply(contracts)
   evmReply=page=>{
     pages.push(page)
     const [symbol,address_hash,,qty]=tokens[page.cursor?1:0]
     return {items:empty?[]:[{value:String(qty*1e18),token:{type:'ERC-20',symbol,address_hash}}],
       next_page_params:empty||page.cursor?null:{id:149,fiat_value:null,value:'1000000000000000000'}}
   }
   batch=(url,body)=>{
     assert.equal(url,'https://eth.test/')
     const {method,params:[arg]}=JSON.parse(body)
     if(method==='eth_chainId')return JSON.stringify({result:'0x1'})
     if(method==='eth_getBalance')return JSON.stringify({result:'0x0'})
     assert.equal(method,'eth_call')
     if(arg.data==='0x313ce567')return JSON.stringify({result:'0x'+'12'.padStart(64,'0')})
     assert.equal(arg.data,'0x70a08231'+address.slice(2).padStart(64,'0'))
     calls.push(arg.to.toLowerCase())
     const qty=empty||disputed?0:tokens.find(([,id])=>id===arg.to.toLowerCase())[3]
     return JSON.stringify({result:'0x'+BigInt(qty*1e18).toString(16).padStart(64,'0')})
   }
   await p.setViewportSize({width:320,height:740})
   await load()
   const before=count('query')
   await click('syncAll')
   assert.match(await p.innerText('#modal'),/eth\.blockscout\.com/)
   assert.doesNotMatch(await p.innerText('#modal'),/EURCV|ZCHF/)
   assert(await p.isChecked('#discover-ethereum'))
   assert(!await p.isChecked('#blockscout-ethereum'))
   await screen('erc20-rpc-consent')
   await p.check('#blockscout-ethereum')
   assert.deepEqual(pages,[])
   assert.equal(count('query'),before)
   await p.check('#remember');await click('ok')
   await p.waitForSelector('#modal',{state:'hidden'})
   assert.deepEqual(pages,[{chain:'ethereum',owner:address},
     {chain:'ethereum',owner:address,cursor:{id:'149',fiat_value:'null',value:'1000000000000000000'}}])
   assert.deepEqual(calls,tokens.map(([,id])=>id))
   assert.equal(JSON.parse(store.profile).raw,raw)
   assert(JSON.parse(store.profile).approvals.ethereum)
   for(const [symbol,,,qty] of tokens)assert((await p.locator('#topHoldings .asset').filter({hasText:symbol}).innerText()).includes(String(qty)))
   await click('holdings')
   assert.equal(await p.locator('#results .asset').count(),2)
   for(const [symbol,,,qty] of tokens)assert((await p.locator('#results .asset').filter({hasText:symbol}).innerText()).includes(String(qty)))
   if(photo)await p.waitForSelector('#status',{state:'hidden'})
   await screen('ethereum-holdings')
   await click('eye')
   assert.doesNotMatch(await p.innerText('#results'),/1\.25|3\.5/)
   await click('eye')
   await click('back')
   await click('wallet');await click('editToken')
   assert.equal(await p.inputValue('#tokenChain'),'ethereum')
   assert.equal(await p.locator('.quickTokens button').count(),0)
   await p.fill('#tokenId',tokens[0][1])
   assert.equal((await p.inputValue('#tokenId')).toLowerCase(),tokens[0][1])
   assert.equal(await p.inputValue('#tokenGecko'),tokens[0][2])
   assert.equal(await p.inputValue('#decimals'),'18')
   await p.fill('#tokenId',tokens[1][1])
   assert.equal(await p.inputValue('#tokenSymbol'),'ZCHF')
   await p.selectOption('#tokenChain','arbitrum')
   assert.equal(await p.locator('.quickTokens button').count(),0)
   await p.fill('#tokenId',tokens[0][1])
   assert.equal(await p.inputValue('#tokenSymbol'),'')
   await click('close');await click('chains');await click('chain','ethereum')
   assert.equal(await p.innerText('h1'),'Ethereum')
   assert.equal(await p.getByRole('button',{name:/新增代幣 (EURCV|ZCHF)/}).count(),0)
   for(const [symbol,,,qty] of tokens)assert((await p.innerText('#main')).includes(qty+' '+symbol))
   const full=p.locator('#main [data-action=evmFullScan][data-id=ethereum]')
   assert.match(await full.innerText(),/立即完整掃描.*上次完整掃描.*24 小時/s)
   assert(await full.locator('small').evaluate(el=>el.scrollHeight<=el.clientHeight&&el.scrollWidth<=el.clientWidth))
   await screen('ethereum-tokens')
   await click('eye')
   assert.doesNotMatch(await p.innerText('#main'),/1\.25|3\.5/)
   await click('eye')
   await p.locator('#main .asset').filter({hasText:'EURCV'}).click()
   assert.match(await p.innerText('h1'),/EURCV/)
   await click('back');await click('asset','ethereum:@native')
   assert.match(await p.innerText('#main'),/3\.5 ZCHF/)
   await load();await click('holdings')
   assert.equal(await p.locator('#results .asset').count(),2)
   const batches=count('evmBalances')
   const scanned=JSON.parse(store.profile).nativeDetails.ethereum.lastFullScan.at
   assert(batches>0&&scanned>0)
   empty=true
   await click('back');await syncRemembered()
   assert.equal(JSON.parse(store.profile).nativeDetails.ethereum.lastFullScan.at,scanned)
   assert.equal(count('evmBalances'),batches)
   assert.equal(pages.length,2)
   assert.equal(JSON.parse(last.plan).jobs[0].scanMode,'held')
   await p.waitForSelector('#topHoldings .asset',{state:'detached'})
   await p.waitForSelector('#modal',{state:'hidden'})
   assert.equal(calls.length,4)
   assert.doesNotMatch(await p.innerText('#topHoldings'),/EURCV|ZCHF/)
   assert.deepEqual(JSON.parse(store.profile).holdings.ethereum,{'@native':0})
   empty=false
   disputed=true
   await syncRemembered()
   assert.equal(calls.length,4)
   assert.equal(count('evmBalances'),batches)
   assert.equal(pages.length,2)
   await click('wallet');await click('chains');await click('chain','ethereum')
   await click('evmFullScan','ethereum')
   await p.waitForSelector('#modal .syncLine.done')
   assert.match(await p.innerText('#modal'),/完整掃描/)
   assert.equal(pages.length,4)
   assert(count('evmBalances')>batches)
   assert(JSON.parse(store.profile).nativeDetails.ethereum.lastFullScan.at>scanned)
   assert(!JSON.parse(store.profile).approvals.ethereum.forceFullScan)
   assert.match(await p.innerText('#modal'),/索引有餘額/)
   await click('close')
   await load();await click('holdings');await click('held')
   const reads=count('evmTokens')
   await p.fill('#search','unlisted-missing')
   assert.equal(await p.locator('#results [data-action=evmFullScan]').count(),1)
   assert.equal(count('evmTokens'),reads)
   await p.fill('#search','ＥＵＲＣＶ\u200B')
   assert.match(await p.innerText('#results'),/待核對 · Blockscout 1\.25 · 節點 0/)
   assert(await p.locator('#results .pendingBalance').evaluate(el=>el.scrollWidth<=el.clientWidth))
   await screen('pending-results')
   await click('eye')
   assert.doesNotMatch(await p.innerText('#results'),/1\.25/)
   await click('eye')
   await p.fill('#search',tokens[0][1])
   assert.equal(await p.locator('#results .asset').count(),1)
   await p.locator('#results .asset').click()
   assert((await p.innerText('#main')).includes(tokens[0][1]))
   assert.match(await p.innerText('#main'),/Blockscout\s+1\.25\s+節點\s+0/)
   assert.doesNotMatch(await p.innerText('#main'),/CoinGecko ID/)
   await screen('erc20-dispute')
   disputed=false
   await click('approve','ethereum')
   await p.waitForSelector('#main .singleReview .addresses',{state:'detached'})
   await p.getByText('1.25',{exact:true}).first().waitFor()
   assert.equal(pages.length,4)
   await load();await click('holdings')
   await p.fill('#search','EUR CoinVertible')
   assert.match(await p.innerText('#results'),/1\.25 EURCV/)
   await load();await click('wallet');await click('chains');await click('chain','ethereum')
   await click('evmScan','ethereum')
   assert(await p.isChecked('#blockscout-ethereum'))
   await p.uncheck('#discover-ethereum')
   assert(!await p.isChecked('#blockscout-ethereum'))
   assert(await p.isDisabled('#blockscout-ethereum'))
   await p.check('#remember')
   const beforeOff=pages.length
   await click('ok')
   await p.waitForSelector('#modal',{state:'hidden'})
   await load();await syncRemembered()
   assert.equal(pages.length,beforeOff)
   assert.equal(JSON.parse(store.profile).approvals.ethereum.discoverTokens,false)
   assert.equal(JSON.parse(store.profile).raw,raw)
   await click('holdings');await p.fill('#search','EURCV')
   const paused=count('evmBalances')
   await click('evmFullScan','ethereum')
   assert(await p.isChecked('#discover-ethereum')&&await p.isDisabled('#discover-ethereum'))
   assert(!await p.isChecked('#remember')&&!await p.isChecked('#blockscout-ethereum'))
   assert.equal(count('evmBalances'),paused)
   await click('ok')
   await p.getByText('Ethereum 同步結果').waitFor()
   assert(count('evmBalances')>paused)
   assert.equal(pages.length,beforeOff)
   assert.equal(JSON.parse(store.profile).approvals.ethereum.discoverTokens,false)
   await click('close')
   evmReply=null
   await p.setViewportSize({width:400,height:860})
   console.log('PASS: Ethereum ERC-20 discovery, held-only and normalized search, balance disputes, approval, opt-out, offline reload and privacy')
 }
 // Arbitrum One balances use on-chain units. Only the recognized contract goes to prices.
 {
   const address='0x'+'bc'.repeat(20),arb='0x912ce59144191c1204e64559fe8253a0e49e6548'
   const unknown='0x'+'cd'.repeat(20),spam='0x'+'de'.repeat(20)
   const raw=`fiat: [USD]\narbitrum:\n  addresses: [${address}]\n  endpoint: https://arb.test/\n`
   store.profile=JSON.stringify({raw,rows:[],dates:{},holdings:{},costs:{},receipts:{},sync:{},approvals:{},online:true})
   store.prices='{}'
   evmReply=page=>{
     assert.deepEqual(page,{chain:'arbitrum',owner:address})
     return {items:[arb,unknown,spam].map((address_hash,i)=>({value:'900000000',token:{address_hash,
       type:'ERC-20',symbol:['Fake','UNLISTED','TRAP'][i],is_spam:i===2,exchange_rate:'9999',decimals:'18'}})),next_page_params:null}
   }
   batch=(url,body)=>{
     assert.equal(url,'https://arb.test/')
     const {method,params:[arg]}=JSON.parse(body)
     if(method==='eth_chainId')return JSON.stringify({result:'0xa4b1'})
     if(method==='eth_getBalance')return JSON.stringify({result:'0x0'})
     assert.equal(method,'eth_call')
     const value=arg.data==='0x313ce567'?6:arg.to===arb?3500000:250000
     return JSON.stringify({result:'0x'+value.toString(16).padStart(64,'0')})
   }
   const urls=[]
   marketReply=url=>{
     urls.push(url)
     return url.includes('/simple/price')?{arbitrum:{usd:2}}:{prices:[]}
   }
   await load()
   await click('syncAll')
   assert(await p.isChecked('#discover-arbitrum'))
   assert(!await p.isChecked('#blockscout-arbitrum'))
   await p.check('#blockscout-arbitrum')
   assert.match(await p.innerText('#modal'),/arbitrum\.blockscout\.com/)
   await p.check('#remember');await click('ok')
   await p.waitForSelector('#modal',{state:'hidden'})
   await p.locator('#topHoldings .asset').filter({hasText:'ARB'}).filter({hasText:'7.00'}).waitFor({timeout:12000})
   assert.match(await p.innerText('#topHoldings'),/0\.25/)
   assert.doesNotMatch(await p.innerText('#topHoldings'),/TRAP|9999/)
   assert(urls.some(url=>url.includes('/simple/price')&&url.includes('arbitrum')))
   assert(!urls.some(url=>[address,unknown,spam,'UNLISTED','TRAP'].some(k=>url.includes(k))))
   await click('asset','arbitrum:'+unknown)
   assert.match(await p.innerText('#main'),/尚未配對行情/)
   assert.doesNotMatch(await p.innerText('#main'),/CoinGecko ID/)
   await click('back')
   await click('wallet');await click('chains');await click('chain','arbitrum')
   const filtered=p.locator('details').filter({hasText:'疑似垃圾代幣'})
   await filtered.locator('summary').click()
   await click('toggleEvmToken','arbitrum:'+spam)
   await p.locator('#main .asset').filter({hasText:'TRAP'}).waitFor()
   const before=[count('evmBalances'),count('evmTokens')]
   await click('home');await syncRemembered()
   assert.deepEqual([count('evmBalances'),count('evmTokens')],before)
   await load()
   assert.match(await p.innerText('#topHoldings'),/TRAP/)
   assert.equal(JSON.parse(store.profile).raw,raw)
   evmReply=marketReply=null
   console.log('PASS: Arbitrum discovery, automatic market price, unlisted balance, filtered tokens and persistent visibility')
 }
 // New installations scan both chains over their own RPCs. No index requests.
 {
   const address='0x'+'ad'.repeat(20)
   const positive={ethereum:'0x5f7827fdeb7c20b443265fc2f40845b715385ff2',arbitrum:'0x912ce59144191c1204e64559fe8253a0e49e6548'}
   // Simulate four failed subcalls on Ethereum. The direct reads recover
   // one holding and two zeros. Only the last contract remains unknown.
   const lost='0x0000000000085d4780b73119b644ae5ecd22b376'
   const missing=new Set([positive.ethereum,lost,'0x000000000000012def132e61759048be5b5c6033','0x00000000000050806673b532d7486ac114c1de3f'])
   const retries=[]
   const raw='fiat: [USD]\n'+Object.keys(positive).map(chain=>
     chain+':\n  addresses: ['+address+']\n  endpoint: https://'+chain+'.test/\n').join('')
   store.profile=JSON.stringify({raw,rows:[],dates:{},holdings:{},costs:{},receipts:{},sync:{},approvals:{},online:false})
   store.prices='{}'
   const probes=[],seen={ethereum:new Set(),arbitrum:new Set()}
   evmReply=page=>{
     probes.push(page)
     return {status:page.chain==='ethereum'?403:429}
   }
   balancesReply=({chain,owner,contracts})=>{
     assert.equal(owner,address)
     assert(contracts.length<=128)
     const word=n=>n.toString(16).padStart(64,'0')
     for(const id of contracts)seen[chain].add(id)
     const offsets=contracts.map((_,i)=>word(32*contracts.length+128*i))
     const records=contracts.map(id=>word(chain==='ethereum'&&missing.has(id)?0:1)+word(64)+word(32)+word(id===positive[chain]?123:0))
     return {id:1,result:'0x'+word(32)+word(contracts.length)+offsets.join('')+records.join('')}
   }
   batch=(url,body)=>{
     const chain=new URL(url).hostname.split('.')[0]
     const {method,params:[arg]}=JSON.parse(body)
     if(method==='eth_chainId')return JSON.stringify({result:chain==='ethereum'?'0x1':'0xa4b1'})
     if(method==='eth_getBalance')return JSON.stringify({result:'0x0'})
     assert.equal(method,'eth_call')
     if(chain==='ethereum'&&arg.data.startsWith('0x70a08231')){
       retries.push(arg.to)
       if(arg.to===lost)return JSON.stringify({result:'0x'})
       if(arg.to!==positive.ethereum)return JSON.stringify({result:'0x'+'0'.repeat(64)})
     }
     assert.equal(arg.to,positive[chain])
     const units=arg.data==='0x313ce567'?18n:chain==='ethereum'?1250000000000000000n:3500000000000000000n
     return JSON.stringify({result:'0x'+units.toString(16).padStart(64,'0')})
   }
   await load()
   await click('syncAll')
   assert.match(await p.innerText('#modal'),/增加 RPC 用量/)
   for(const chain of Object.keys(positive)){
     assert(await p.isChecked('#discover-'+chain))
     assert(!await p.isChecked('#blockscout-'+chain))
   }
   await p.locator('#blockscout-arbitrum').scrollIntoViewIfNeeded()
   await screen('erc20-rpc-both')
   await p.check('#remember')
   await click('ok')
   await p.getByText('全部鏈同步結果').waitFor({timeout:22000})
   for(const chain of Object.keys(positive)){
     assert(seen[chain].size>3000&&seen[chain].has(positive[chain]))
     const line=await p.innerText('#modal [data-chain='+chain+']')
     assert.doesNotMatch(line,/Blockscout|HTTP 403|HTTP 429/)
     assert(line.includes('節點已核對 '+(seen[chain].size-(chain==='ethereum'?1:0))+' / '+seen[chain].size))
     if(chain==='ethereum')assert.match(line,/單獨補查成功 3 筆.*仍有 1 筆/)
   }
   assert.deepEqual(retries.sort(),[...missing].sort())
   assert(!JSON.stringify(last.plan).includes(lost))
   assert.deepEqual(probes,[])
   assert(!JSON.parse(store.profile).approvals.ethereum.blockscout)
   assert(!JSON.parse(store.profile).approvals.arbitrum.blockscout)
   assert(!JSON.stringify(last.plan).includes(address))
   await screen('erc20-fallback')
   await click('close')
   const batches=count('evmBalances')
   await syncRemembered()
   assert.equal(count('evmBalances'),batches)
   assert.equal(retries.length,missing.size+1)
   assert.equal(retries.at(-1),positive.ethereum)
   for(const job of JSON.parse(last.plan).jobs){
     assert.equal(job.scanMode,'held')
     assert(!job.catalogSummary&&!job.warnings.length)
   }
   await click('holdings')
   assert.match(await p.innerText('#results'),/1\.25 EURCV/)
   assert.match(await p.innerText('#results'),/3\.5 ARB/)
   assert.doesNotMatch(await p.innerText('#results'),/TUSD/)
   await p.fill('#search','EURCV')
   assert.match(await p.innerText('#results'),/1\.25 EURCV/)
   await load();await click('wallet');await click('chains');await click('chain','ethereum')
   await p.getByText('單獨補查未完成 · 1').click()
   assert.match(await p.innerText('#main .nodeReview[open]'),/TUSD/)
   assert((await p.innerText('#main .nodeReview[open]')).includes(lost))
   await screen('erc20-unresolved')
   assert.equal(JSON.parse(store.profile).raw,raw)
   await click('evmScan','ethereum')
   assert(!await p.isChecked('#blockscout-ethereum'))
   await p.check('#blockscout-ethereum')
   await p.check('#remember')
   await click('ok')
   await p.getByText('Ethereum 同步結果').waitFor()
   assert.match(await p.innerText('#modal'),/Blockscout.*HTTP 403/)
   assert.deepEqual(probes,[{chain:'ethereum',owner:address}])
   assert(JSON.parse(store.profile).approvals.ethereum.blockscout)
   assert(!JSON.parse(store.profile).approvals.arbitrum.blockscout)
   await click('close')
   await click('evmScan','ethereum')
   await p.uncheck('#blockscout-ethereum')
   await p.check('#remember')
   await click('ok')
   await p.getByText('Ethereum 同步結果').waitFor()
   assert.doesNotMatch(await p.innerText('#modal'),/Blockscout|HTTP 403/)
   assert.equal(probes.length,1)
   assert(!JSON.parse(store.profile).approvals.ethereum.blockscout)
   assert.equal(JSON.parse(store.profile).holdings.ethereum[positive.ethereum],1.25)
   evmReply=balancesReply=null
   p.setDefaultTimeout(3800)
   console.log('PASS: RPC-first scans, per-chain opt-in, access denial and revocation with no further index requests')
 }
 // Solana empty-account cadence and per-chain RPC counters across restarts.
 {
   const account='Y'.repeat(44),evm='0x'+'ab'.repeat(20)
   const raw='fiat: [USD]\ninclude_spl: true\nsolana:\n  addresses: ['+owner+']\n  endpoint: https://sol.test/?key=private\n  tokens:\n    '+mint+': {symbol: TEST, coingecko: test-coin}\n'+
     ['ethereum','arbitrum'].map(k=>k+':\n  addresses: ['+evm+']\n  endpoint: https://'+k+'.test/\n').join('')
   store.profile=JSON.stringify({raw,rows:[],dates:{},holdings:{},costs:{},receipts:{},sync:{},approvals:{},online:false})
   store.prices='{}'
   let limited=true,amount='0'
   let arbMode='reject'
   const heads=[]
   batch=(url,body)=>{
     const {id,method,params}=JSON.parse(body)
     let transport={via:method.startsWith('eth_')?'WSS':'HTTPS'}
     if(url.includes('arbitrum')){
       if(arbMode==='reject')transport={via:'HTTPS',issue:'HTTP_403'}
       if(arbMode==='fallback')transport={via:'HTTPS',issue:'CLOSED'}
       if(arbMode==='drop'&&method==='eth_getBalance'){
         arbMode='fallback'
         return {status:-2,transport:{via:'WSS',issue:'CLOSED'}}
       }
     }
     const reply=result=>({reply:JSON.stringify({id,result}),transport})
     if(method==='eth_chainId')return reply(url.includes('arbitrum')?'0xa4b1':'0x1')
     if(method==='eth_getBalance')return reply('0x0')
     if(method==='getBalance'){
       if(limited){limited=false;return {status:429,transport}}
       return reply({value:1000000000})
     }
     if(method==='getTokenAccountsByOwner'){
       const info={owner,mint,tokenAmount:{amount,decimals:6}}
       return reply({value:params[1].programId?.startsWith('Tokenkeg')?[{pubkey:account,account:{data:{parsed:{info}}}}]:[]})
     }
     assert.equal(method,'getSignaturesForAddress')
     heads.push(params[0])
     return reply([])
   }
   await load()
   await click('syncAll')
   await p.uncheck('#discover-ethereum');await p.uncheck('#discover-arbitrum')
   await p.check('#remember');await click('ok')
   await p.locator('#syncLines .waiting .rpcCounts').waitFor()
   assert.match(await p.innerText('#syncLines .waiting .rpcCounts'),/本次請求 1 · 重試 0/)
   assert.equal(await p.innerText('#syncLines .waiting .rpcTransport'),'HTTPS')
   await p.waitForSelector('#modal',{state:'hidden',timeout:12000})
   assert.deepEqual(heads,[owner,account])
   const usage=JSON.parse(store.profile).rpcUsage
   assert.equal(usage.solana.requests,8)
   assert.equal(usage.solana.retries,1)
   assert.equal(usage.solana.HTTPS,8)
   assert.equal(usage.ethereum.WSS,2)
   assert.equal(usage.arbitrum.fallback,'HTTP_403')
   for(const secret of [account,owner,mint,evm,'private']){
     assert(!JSON.stringify(usage).includes(secret))
     assert(!last.plan.includes(secret))
   }
   await load();await click('wallet');await click('report')
   assert.match(await p.innerText('.syncLine[data-chain=solana] .rpcCounts'),/本次請求 8 · 重試 1 · 今日累計 8/)
   assert.match(await p.innerText('.syncLine[data-chain=arbitrum] .rpcTransport'),/已退回 HTTPS.*HTTP 403/)
   assert.equal(await p.innerText('.syncLine[data-chain=ethereum] .rpcTransport'),'WebSocket')
   arbMode='drop'
   await click('close');await click('home');await syncRemembered()
   assert.deepEqual(heads,[owner,account,owner])
   await load();await click('wallet');await click('rpcUsage')
   const counts=chain=>p.locator('#rpcTotals [data-chain='+chain+'] td').allTextContents()
   const route=chain=>p.innerText('#rpcTotals [data-transport='+chain+']')
   assert.deepEqual(await counts('solana'),['4','0','12'])
   assert.deepEqual(await counts('ethereum'),['2','0','4'])
   assert.deepEqual(await counts('arbitrum'),['4','1','6'])
   assert.match(await route('ethereum'),/WebSocket/)
   assert.doesNotMatch(await route('ethereum'),/HTTPS/)
   assert.match(await route('solana'),/HTTPS/)
   assert.doesNotMatch(await route('solana'),/WebSocket|退回/)
   assert.match(await route('arbitrum'),/WebSocket × 2\s+HTTPS × 2[\s\S]*已退回 HTTPS.*連線中斷/)
   assert.doesNotMatch(await route('arbitrum'),/403/)
   await screen('rpc-usage')
   await p.setViewportSize({width:320,height:710})
   assert(await p.locator('.rpcTable').evaluate(el=>el.scrollWidth<=el.parentElement.clientWidth))
   await screen('rpc-usage-small')
   await p.setViewportSize({width:400,height:860})
   await click('close');await click('home')
   amount='1200000'
   arbMode='recovered'
   await syncRemembered()
   assert.deepEqual(heads.slice(-2),[owner,account])
   assert.equal(JSON.parse(store.profile).holdings.solana[mint],1.2)
   const stale=JSON.parse(store.profile)
   stale.rpcUsage.solana.day=20000101
   delete stale.rpcUsage.solana.HTTPS
   assert.equal(stale.rpcUsage.arbitrum.fallback,undefined)
   store.profile=JSON.stringify(stale)
   await load();await click('wallet');await click('rpcUsage')
   assert.deepEqual(await counts('solana'),['5','0','0'])
   assert.match(await route('solana'),/未記錄連線方式/)
   assert.doesNotMatch(await route('arbitrum'),/退回/)
   await click('close')
   console.log('PASS: per-chain RPC usage, quota retry, local day reset, empty Solana account, restart and renewed balance')
 }
 // Solana foreground subscriptions share startup sync and wake a balance-only worker.
 {
   const raw='fiat: [USD]\ninclude_spl: true\nsolana:\n  addresses: ['+owner+']\n  endpoint: https://sol.test/\n'
   store.profile=JSON.stringify({raw,rows:[],dates:{},holdings:{},costs:{},receipts:{},sync:{},approvals:{},online:false})
   store.prices='{}'
   const requests=[],listens=()=>records.filter(([op,v])=>op==='solanaListen'&&v)
   const current=()=>JSON.parse(listens().at(-1)[1]).token
   const event=(kind,slot=0,issue='',token=current())=>p.evaluate(args=>window.onBalanceEvent('solana',...args),[token,kind,slot,3,issue])
   const settle=async n=>{
     for(let i=0;i<170&&(requests.length<n||session);i++)await p.waitForTimeout(60)
     assert.equal(requests.length,n)
     assert(!session)
     await p.waitForTimeout(150)
   }
   batch=(url,body)=>{
     const {id,method,params}=JSON.parse(body)
     assert(['getBalance','getTokenAccountsByOwner'].includes(method))
     requests.push({method,params})
     return {reply:JSON.stringify({id,result:{context:{slot:99},value:method==='getBalance'?2e9:[]}}),transport:{via:'HTTPS'}}
   }
   await load();await click('wallet')
   assert.equal(await p.getAttribute('.solanaWatch','aria-checked'),'false')
   assert.equal(listens().length,0)
   await click('solanaWatch')
   assert(await p.isChecked('#remember'))
   assert.equal(listens().length,0)
   await p.uncheck('#tx');await click('ok')
   await waitForRequests('solanaListen',1)
   assert.equal(requests.length,0)
   await event('ready');await settle(3)
   await p.waitForSelector('#modal',{state:'hidden'})
   assert.equal(JSON.parse(store.profile).solanaWatch,true)
   assert.match(await p.innerText('.solanaWatch'),/WebSocket 監聽中/)
   await screen('solana-watch')
   await click('rpcUsage')
   assert.match(await p.innerText('[data-transport=solana]'),/WebSocket × 3\s+HTTPS × 3/)
   await screen('solana-watch-usage')
   await event('sol',90);await event('sol',91)
   await settle(4)
   assert.equal(requests[3].params[1].minContextSlot,91)
   const first=current()
   await p.evaluate(()=>window.onBalanceVisibility(false))
   await event('spl',94,'',first)
   assert.equal(records.findLast(([name])=>name==='solanaListen')[1],'')
   await p.evaluate(()=>{window.onBalanceVisibility(true);window.onBalanceVisibility(true)})
   await waitForRequests('solanaListen',3)
   assert.equal(listens().length,2)
   await event('ready');await settle(7)
   assert.equal(requests[4].params[1].minContextSlot,undefined)
   await event('error',0,'CLOSED')
   await waitForRequests('solanaListen',5)
   await event('ready');await settle(10)
   assert.equal(JSON.parse(store.profile).rpcUsage.solana.retries,3)
   await click('close')
   await p.evaluate(()=>{sessionStorage.fresh='yes';localStorage.launchSync='on'})
   await load()
   await event('ready');await settle(13)
   await click('wallet');await click('refresh')
   await event('error',0,'METHOD')
   await settle(16)
   assert.match(await p.innerText('#modal .solanaWatch'),/已退回 HTTPS/)
   assert.equal(JSON.parse(store.profile).rpcUsage.solana.fallback,'METHOD')
   await p.locator('#modal .solanaWatch').click()
   await p.waitForTimeout(180)
   assert.equal(JSON.parse(store.profile).solanaWatch,false)
   await p.evaluate(()=>{window.onBalanceVisibility(false);window.onBalanceVisibility(true)})
   await p.waitForTimeout(180)
   assert.equal(listens().length,4)
   await click('close')
   console.log('PASS: foreground Solana consent, usage, coalescing, background, return, reconnect, launch, fallback and disable')
 }
 // EVM sockets are independent. Foreground catch-ups share one encrypted worker.
 {
   const address='0x'+'a'.repeat(40),eur='0x5f7827fdeb7c20b443265fc2f40845b715385ff2'
   const chains=['ethereum','arbitrum']
   const raw='fiat: [USD]\n'+chains.map(chain=>chain+':\n  addresses: ['+address+']\n  endpoint: https://'+chain+'.test/\n').join('')
   store.profile=JSON.stringify({raw,rows:[],dates:{},holdings:{},costs:{},receipts:{},sync:{},approvals:{},online:false})
   const profile=()=>JSON.parse(store.profile)
   const current=chain=>JSON.parse(records.findLast(([name,v])=>name===chain+'Listen'&&v)[1]).token
   const event=(chain,kind,reason='',token=current(chain))=>p.evaluate(args=>window.onBalanceEvent(...args),
     [chain,token,kind,kind==='erc20'?100:0,3,reason,0,eur])
   const requests=[]
   let head=99
   balancesReply=({contracts})=>batchReply(contracts)
   batch=(url,body)=>{
     const chain=new URL(url).hostname.split('.')[0]
     const {method,id,params}=JSON.parse(body)
     requests.push([chain,method])
     let result
     if(method==='eth_chainId')result=chain==='ethereum'?'0x1':'0xa4b1'
     else if(method==='eth_blockNumber')result='0x'+head.toString(16)
     else if(method==='eth_getBalance')result='0x0'
     else{
       assert.equal(method,'eth_call')
       assert.equal(chain,'ethereum')
       assert.equal(params[0].to,eur)
       result='0x'+(params[0].data==='0x313ce567'?6:1230000).toString(16).padStart(64,'0')
     }
     return {reply:JSON.stringify({id,result}),transport:{via:'WSS'}}
   }
   const settle=async n=>{
     for(let i=0;i<300&&(session||requests.length<n);i++)await p.waitForTimeout(65)
     assert.equal(requests.length,n)
     assert(!session)
     await p.waitForTimeout(160)
   }
   await load();await click('wallet')
   for(const chain of chains){
     assert.equal(await p.getAttribute('.'+chain+'Watch','aria-checked'),'false')
     await click(chain+'Watch')
     assert(await p.isChecked('#remember'))
     assert(await p.isChecked('#discover-'+chain))
     assert.equal(count(chain+'Listen'),0)
     await click('ok');await waitForRequests(chain+'Listen',1)
     await event(chain,'ready')
     await settle(chain==='ethereum'?3:6)
     assert.equal(profile()[chain+'Watch'],true)
     assert.match(await p.innerText('.'+chain+'Watch'),/WebSocket 監聽中\s+每 5 分鐘查 ETH/)
   }
   const scans=count('evmBalances')
   await p.locator('.ethereumWatch').scrollIntoViewIfNeeded()
   if(photo)await p.waitForSelector('#status',{state:'hidden'})
   await screen('evm-watch')
   await p.setViewportSize({width:320,height:676})
   await screen('evm-watch-small')
   await p.setViewportSize({width:400,height:860})
   head=100
   await event('ethereum','erc20');await event('ethereum','erc20')
   await settle(11)
   assert.equal(profile().holdings.ethereum[eur],1.23)
   assert.equal(profile().holdings.arbitrum[eur],undefined)
   assert.equal(profile().nativeDetails.ethereum.discovered[eur].symbol,'EURCV')
   const old=current('ethereum')
   await p.evaluate(()=>window.onBalanceVisibility(false))
   for(const chain of chains)assert.equal(records.findLast(([name])=>name===chain+'Listen')[1],'')
   await event('ethereum','erc20','',old)
   head=102
   await p.evaluate(()=>window.onBalanceVisibility(true))
   for(const chain of chains)await waitForRequests(chain+'Listen',3)
   await event('ethereum','ready');await event('arbitrum','ready')
   await settle(19)
   assert.equal(count('evmTransfers'),4)
   assert.equal(count('evmBalances'),scans)
   await click('rpcUsage')
   for(const chain of chains)assert.match(await p.innerText('[data-transport='+chain+']'),/WebSocket 監聽中/)
   await screen('evm-watch-usage')
   await click('close');await click('ethereumWatch')
   assert.equal(profile().ethereumWatch,false)
   assert.equal(profile().arbitrumWatch,true)
   await event('arbitrum','error','CLOSED')
   await waitForRequests('arbitrumListen',5)
   await event('arbitrum','ready');await settle(22)
   assert.equal(profile().rpcUsage.arbitrum.retries,3)
   await event('arbitrum','error','METHOD');await settle(25)
   assert.match(await p.innerText('.arbitrumWatch'),/不支援.*即時監聽暫停/)
   assert.equal(profile().rpcUsage.arbitrum.fallback,undefined)
   await click('arbitrumWatch')
   balancesReply=batch=null
   console.log('PASS: independent EVM subscriptions, targeted EURCV, foreground, reconnect, usage and unsupported subscription')
 }
 // Three independent CometBFT grants, including a custom node separate from the LCD.
 {
   const prefixes={tia:'celestia',sei:'sei',osmosis:'osmo'},chains=Object.keys(prefixes)
   const raw='fiat: [USD]\n'+chains.map(chain=>chain+':\n  addresses: ['+prefixes[chain]+'1'+'q'.repeat(38)+']\n  endpoint: https://'+chain+'.test/?key=lcdkey\n').join('')
   store.profile=JSON.stringify({raw,rows:[],dates:{},holdings:{},costs:{},receipts:{},sync:{},approvals:{},online:false})
   const profile=()=>JSON.parse(store.profile)
   const requests=[],current=chain=>JSON.parse(records.findLast(([name,v])=>name===chain+'Listen'&&v)[1])
   const event=(chain,kind,reason='',token=current(chain).token)=>p.evaluate(args=>window.onBalanceEvent(...args),
     [chain,token,kind,0,chain==='sei'?6:4,reason])
   batch=url=>{
     const target=new URL(url)
     assert.equal(target.searchParams.get('key'),'lcdkey')
     requests.push(target.pathname)
     return {reply:JSON.stringify({balances:[{denom:'u'+({tia:'tia',sei:'sei',osmosis:'osmo'})[target.hostname.split('.')[0]],amount:'2100000'}],
       delegation_responses:[],unbonding_responses:[],total:[]}),transport:{via:'HTTPS'}}
   }
   const settle=async n=>{
     for(let i=0;i<350&&(session||requests.length<n);i++)await p.waitForTimeout(65)
     assert.equal(requests.length,n)
     assert(!session)
     await p.waitForTimeout(150)
   }
   const orderCount=count('orders')
   await load();await click('wallet')
   await click('edit','tia')
   await p.fill('#watchEndpoint','https://invalid.test/')
   await click('ok')
   assert.match(await p.innerText('#error'),/WSS/)
   await p.fill('#watchEndpoint','wss://events.test/websocket?api=wskey')
   await click('ok')
   for(const chain of chains){
     assert.equal(await p.getAttribute('.'+chain+'Watch','aria-checked'),'false')
     await click(chain+'Watch')
     assert(await p.isChecked('#remember'))
     const host={tia:'events.test',sei:'rpc.sei-apis.com',osmosis:'rpc.osmosis.zone'}[chain]
     assert((await p.innerText('#modal')).includes('WebSocket · '+host))
     assert.doesNotMatch(await p.innerText('#modal'),/lcdkey|wskey/)
     assert.equal(count(chain+'Listen'),0)
     if(chain==='osmosis')await p.uncheck('#syncOrders')
     if(chain==='tia')await screen('cosmos-watch-consent')
     await click('ok');await waitForRequests(chain+'Listen',1)
     assert.equal(new URL(current(chain).endpoint).host,host)
     assert(!current(chain).endpoint.includes('lcdkey'))
     await event(chain,'ready')
     await settle(4*(chains.indexOf(chain)+1))
     assert.equal(profile()[chain+'Watch'],true)
     assert.match(await p.innerText('.'+chain+'Watch'),/WebSocket 監聽中\s+獎勵每 30 分鐘/)
   }
   assert.equal(profile().approvals.osmosis.orders,false)
   assert.match(await p.innerText('.osmosisWatch'),/未授權掛單查詢/)
   await p.locator('.seiWatch').evaluate(el=>el.scrollIntoView({block:'center'}))
   if(photo)await p.waitForSelector('#status',{state:'hidden'})
   await screen('cosmos-watch')
   await p.setViewportSize({width:320,height:676})
   await screen('cosmos-watch-small')
   await p.setViewportSize({width:400,height:860})
   await click('rpcUsage')
   assert.match(await p.innerText('[data-transport=sei]'),/WebSocket × 6\s+HTTPS × 4/)
   await screen('cosmos-watch-usage')
   await event('tia','bank');await event('tia','bank')
   await settle(13)
   assert.match(requests.at(-1),/bank.+celestia1/)
   const old=current('sei').token
   await p.evaluate(()=>window.onBalanceVisibility(false))
   for(const chain of chains)assert.equal(records.findLast(([name])=>name===chain+'Listen')[1],'')
   await p.evaluate(()=>window.onBalanceVisibility(true))
   for(const chain of chains)await waitForRequests(chain+'Listen',3)
   await event('sei','bank','',old)
   for(const chain of chains)await event(chain,'ready')
   await settle(25)
   await event('osmosis','error','CLOSED')
   await waitForRequests('osmosisListen',5)
   await event('osmosis','ready');await settle(29)
   assert.equal(profile().rpcUsage.osmosis.retries,4)
   await event('sei','error','HTTP_403');await settle(33)
   assert.match(await p.innerText('[data-transport=sei]'),/HTTP 403/)
   assert.equal(count('orders'),orderCount)
   await click('close')
   await click('edit','tia')
   await p.fill('#watchEndpoint','wss://events.test/websocket?api=changed')
   await click('ok')
   assert.equal(profile().tiaWatch,false)
   assert.equal(profile().approvals.tia.watchEndpoint,undefined)
   assert.equal(profile().seiWatch,true)
   await click('tiaWatch')
   assert(await p.isChecked('#remember'))
   await click('close')
   await click('seiWatch');await click('osmosisWatch')
   batch=null
   console.log('PASS: Cosmos WSS consent, partial bank read, background, reconnect, fallback, independent revocation and SQS opt-out')
 }
 // Independent Osmosis order consent, gated worker, list, drilldown and offline snapshots.
 const orderOwner='osmo1'+'q'.repeat(38),book='osmo1'+'p'.repeat(58)
 const usdDenom='ibc/231FD77ECCB2DB916D314019DA30FE013202833386B1908A191D16989AD80B5A'
 const atomDenom='ibc/27394FB092D2ECCD56123C74F36E4C1F926001CEADA9CA97EA622B25F41E5EB2'
 const orderProfile={raw:`fiat: [USD]\nosmosis:\n  addresses: [${orderOwner}]\n  endpoint: https://osmo.test/rpc?key=private\n  tokens:\n    ${usdDenom}: {symbol: USDC, coingecko: usd-coin}\n    ${atomDenom}: {symbol: ATOM, coingecko: cosmos}\n`,
   rows:[],dates:{},holdings:{},costs:{},receipts:{},sync:{},approvals:{},online:false}
 const orderNow=Math.floor(Date.now()/1000)-480
 const offer={owner:orderOwner,order_id:8,placed_at:orderNow,tick_id:-6000000,orderbookAddress:book,
   order_direction:'ask',status:'partiallyFilled',claim_bounty:'0',base_asset:{symbol:'uosmo'},
   quote_asset:{symbol:usdDenom},quantity:'80000000',placed_quantity:'100000000',totalFilled:'50000000'}
 const bids=[offer,{...offer,order_direction:'bid',order_id:14,tick_id:2200000,
   orderbookAddress:'osmo1'+'m'.repeat(58),placed_at:orderNow-86400,base_asset:{symbol:atomDenom},
   status:'open',placed_quantity:'360000000',quantity:'360000000',totalFilled:'0'},
   {...offer,order_id:5,placed_at:orderNow-172800,order_direction:'bid',status:'filled',
    quantity:'30000000',placed_quantity:'30000000',totalFilled:'32000000'}]
 batch=async url=>{
   assert(url.startsWith('https://osmo.test/rpc/cosmos/')&&url.includes('key=private'))
   return JSON.stringify({balances:[{denom:'uosmo',amount:'25000000'}],delegation_responses:[],unbonding_responses:[],total:[]})
 }
 ordersReply=url=>{
   if(url.startsWith('https://sqs.osmosis.zone/')){
     assert.equal(url,'https://sqs.osmosis.zone/passthrough/active-orders?userOsmoAddress='+orderOwner)
     return {orders:bids,is_best_effort:false}
   }
   assert.equal(url,'https://osmosis-rest.publicnode.com/cosmwasm/wasm/v1/contract/'+book+'/smart/eyJnZXRfbWFrZXJfZmVlIjp7fX0=')
   return {data:'0.001'}
 }
 store.profile=JSON.stringify(orderProfile)
 store.prices=JSON.stringify({entries:Object.fromEntries(Object.entries({osmosis:.42,'usd-coin':1,cosmos:3.51}).map(([id,value])=>['USD:'+id,{series:[[Date.now()-5000,value]]}]))})
 await load()
 await click('market');await click('chains');await click('chain','osmosis')
 await click('ordersSync')
 assert.equal(count('orders'),0)
 assert(await p.isChecked('#syncOrders'))
 assert.match(await p.innerText('#modal'),/sqs.osmosis.zone/)
 assert(!(await p.innerText('#modal')).includes('private'))
 await click('close');await click('wallet');await click('syncAll')
 await p.uncheck('#syncOrders');await p.check('#remember');await click('ok')
 await p.waitForFunction(()=>document.getElementById('modal').hidden)
 assert.equal(count('orders'),0)
 assert.equal(JSON.parse(store.profile).holdings.osmosis['@native'],25)
 await click('orders')
 await click('ordersSync');await click('ok')
 await p.waitForSelector('#modal [data-action=orders]')
 await click('orders')
 assert.equal(count('orders'),2)
 const orderState=JSON.parse(store.profile)
 assert.equal(orderState.holdings.osmosis['@native'],149.925)
 assert.equal(orderState.holdings.osmosis[usdDenom],371.988)
 assert.equal(orderState.nativeDetails.osmosis.liquid,25)
 assert.equal(await p.locator('.orderCard').count(),3)
 assert.match(await p.innerText('.orderSummary'),/381\.00/)
 await screen('orders')
 await click('orderDetail',0)
 assert.match(await p.innerText('.orderFacts'),/11\.988 USDC/)
 assert.match(await p.innerText('.orderFacts'),/20 OSMO/)
 await screen('order-detail')
 await click('close');await click('orderFilter','locked')
 assert.equal(await p.locator('.orderCard').count(),2)
 await click('orderFilter','claimable')
 assert.equal(await p.locator('.orderCard').count(),2)
 await click('eye')
 await click('orderDetail',0)
 assert(!/11\.988|20 OSMO|osmo1q/.test(await p.innerText('#modal')))
 await click('close');await click('wallet');await click('appearance');await click('theme','oled')
 await p.setViewportSize({width:320,height:740})
 await load();await click('wallet');await click('orders')
 assert.equal(count('orders'),2)
 assert.equal(await p.locator('.orderCard').count(),3)
 await screen('orders-oled')
 await click('orderDetail',1);await screen('order-narrow')
 await click('close')
 ordersReply=()=>({orders:[],is_best_effort:true})
 await click('ordersSync');await click('ok')
 await p.waitForSelector('.syncLine.failed')
 assert.match(await p.innerText('#modal'),/掛單未更新/)
 assert.deepEqual(JSON.parse(store.profile).nativeDetails.osmosis,orderState.nativeDetails.osmosis)
 await click('close')
 ordersReply=()=>({orders:[],is_best_effort:false})
 await click('ordersSync');await click('ok')
 await p.waitForSelector('#modal [data-action=orders]');await click('orders')
 assert.match(await p.innerText('#main'),/沒有掛單/)
 assert.equal(JSON.parse(store.profile).holdings.osmosis['@native'],25)
 assert.deepEqual(errors,[])
 console.log('PASS: Osmosis active orders, per-asset totals, confirmed order hosts, private cache, failure recovery and empty result')
 // A watchlist is a display preference, separate from balances and valuation.
 {
   const items=()=>p.locator('#results .asset').evaluateAll(rows=>rows.map(r=>r.dataset.id))
   const profile=()=>JSON.parse(store.profile)
   delete store.profile
   delete store.prices
   last=null
   consent.indexAccess='no'
   const rpc=count('query'),before=count('price')
   await p.setViewportSize({width:320,height:740})
   await load()
   await click('market')
   assert.equal(await p.locator('.indexIntro small span').count(),7)
   assert(await p.evaluate(()=>document.querySelector('#indices').getBoundingClientRect().bottom<
     document.querySelector('#results').getBoundingClientRect().top))
   const destination=id=>p.locator('.destination input[value="'+id+'"]')
   const watchButton=id=>p.locator('[data-action=watchChoose][data-id="'+id+'"]')
   const browseOrder=()=>p.locator('.marketResult .watchChoice').evaluateAll(rows=>rows.map(r=>r.dataset.id))
   const saved=async(id,expected)=>assert.equal(await watchButton(id).getAttribute('aria-pressed'),String(expected),id)
   const toggleList=async(id,checked)=>{
     await destination(id).setChecked(checked)
     await p.waitForSelector('.destination[aria-busy]',{state:'detached'})
     assert(await p.isVisible('.destinations'))
     assert(await p.isHidden('.destinations .primary'))
     assert.equal(await destination(id).isChecked(),checked)
   }
   const add=async(id,list='list1')=>{
     await click('watchChoose',id)
     await toggleList(list,true)
     await saved(id,true)
     await click('close')
   }
   const setDirect=async(id,selected=true)=>{
     const term=await p.inputValue('#search'),writes=count('profile'),order=await browseOrder()
     await saved(id,!selected)
     assert.equal(await watchButton(id).getAttribute('aria-haspopup'),null)
     assert.match(await watchButton(id).getAttribute('aria-label'),selected?/加入/:/移除/)
     await click('watchChoose',id)
     assert(await p.isHidden('#modal'))
     assert.equal(await p.inputValue('#search'),term)
     await saved(id,selected)
     assert.deepEqual(await browseOrder(),order,'keep row order when toggling '+id)
     assert(await watchButton(id).isEnabled())
     assert.equal(count('profile'),writes+1)
   }
   const edit=async()=>p.locator('.watchRow .asset').first().press('Shift+F10')
   const position=async row=>{
     await row.scrollIntoViewIfNeeded()
     const {x,y,width,height}=await row.boundingBox()
     return [x+width/2,y+height/2]
   }
   const hold=async i=>{
     const start=await position(p.locator('.watchRow .asset').nth(i))
     await touch('touchStart',...start)
     await p.waitForSelector('.watchRow.dragged')
     return start
   }
   const initialTokens=await items()
   await click('watchAdd')
   assert.match(await p.innerText('h1'),/編輯代幣/)
   const tokenOrder=await browseOrder()
   assert.deepEqual(tokenOrder.slice(0,initialTokens.length),initialTokens)
   await setDirect('solana:demo0',false)
   await setDirect('solana:demo0')
   await p.fill('#search','btc')
   await saved('coin:bitcoin',false)
   const plus=await watchButton('coin:bitcoin').locator('path').getAttribute('d')
   await click('watch','coin:bitcoin')
   assert.match(await p.innerText('#reading'),/94,650/)
   await click('chartZoom','in')
   const zoom=await p.innerText('#zoomPeriod')
   await add('coin:bitcoin')
   await saved('coin:bitcoin',true)
   const check=await watchButton('coin:bitcoin').locator('path').getAttribute('d')
   assert.notEqual(check,plus)
   assert(await p.isVisible('#zoomPeriod'))
   assert.equal(await p.innerText('#zoomPeriod'),zoom)
   await click('back')
   assert.equal(await p.inputValue('#search'),'btc')
   await saved('coin:bitcoin',true)
   assert.equal(await watchButton('coin:bitcoin').locator('path').getAttribute('d'),check)
   await click('clearQuery')
   assert.deepEqual(await browseOrder(),tokenOrder)
   await click('back')
   const updatedTokens=[...initialTokens.filter(id=>id!=='solana:demo0'),'solana:demo0','coin:bitcoin']
   assert.deepEqual(await items(),updatedTokens)
   await click('watchAdd')
   assert.deepEqual((await browseOrder()).slice(0,updatedTokens.length),updatedTokens)
   await click('back')
   await click('viewMode','stock')
   assert.equal(await p.locator('.indexIntro small span').count(),7)
   assert.match(await p.innerText('#results'),/147.32/)
   await click('priceSource','stock')
   assert.match(await p.innerText('#results'),/148.06/)
   await p.evaluate(()=>scrollTo(0,0))
   await screen('watch-stocks')
   await click('watch','stock:NVDA')
   await click('priceSource','mean')
   assert.match(await p.innerText('#reading'),/147.32/)
   assert.match(await p.innerText('.meanLine'),/147.32/)
   await click('back')
   assert.equal(await p.getAttribute('[data-action=priceSource][data-id=mean]','aria-pressed'),'true')
   const initialStocks=await items()
   await click('watchAdd')
   const suggestions=await browseOrder()
   assert.deepEqual(suggestions.slice(0,initialStocks.length),initialStocks)
   await setDirect('stock:AMD')
   await setDirect('stock:AMD',false)
   await setDirect('stock:AMD')
   // A directory hit from a later page must stay under the user's finger.
   await click('watchMore')
   const pageItem=(await browseOrder()).at(-6)
   await watchButton(pageItem).evaluate(el=>el.scrollIntoView({block:'center'}))
   const offset=await p.evaluate(()=>scrollY)
   assert(offset>1000)
   await setDirect(pageItem)
   assert.equal(await p.evaluate(()=>scrollY),offset)
   await setDirect(pageItem,false)
   assert.equal(await p.evaluate(()=>scrollY),offset)
   await click('back')
   await click('watchAdd')
   assert.deepEqual((await browseOrder()).slice(0,initialStocks.length+1),[...initialStocks,'stock:AMD'])
   await click('back')
   await click('watch','stock:AMD')
   assert(await p.isVisible('#chart'))
   await click('back')
   await p.fill('#search','Hyperliquid')
   await click('watch','coin:hyperliquid')
   assert.match(await p.innerText('#main'),/尚無此期間的歷史價格/)
   await click('back')
   await add('coin:hyperliquid')
   assert.equal(await p.inputValue('#search'),'Hyperliquid')
   await click('viewMode','token')
   assert((await items()).includes('coin:hyperliquid'))
   await click('wallet');await click('new')
   const initial=profile()
   await click('market')
   assert.deepEqual(await items(),[])
   // Both directories are available before connecting a wallet or enabling prices.
   const requests=records.length
   await click('watchAdd')
   const firstPage=await p.locator('.marketResult').count()
   await click('watchMore')
   assert(await p.locator('.marketResult').count()>firstPage)
   await click('back')
   await p.fill('#search','Berkshire')
   await click('watch','stock:BRK-B')
   assert.match(await p.innerText('h1'),/BRK-B/)
   assert(await p.isVisible('.quoteSwitch'))
   assert(await p.isVisible('header [data-action=currency]'))
   assert(await p.isVisible('header [data-action=refresh]'))
   assert(await p.isVisible('header [data-action=watchChoose]:last-child'))
   assert.equal(await p.getAttribute('#bulletins','data-key'),'stock:BRK-B')
   await click('newsSettings','stock')
   assert.match(await p.innerText('#modal'),/Google 新聞/)
   await click('close')
   await saved('stock:BRK-B',false)
   await click('watchChoose','stock:BRK-B')
   assert.equal(await p.locator('.destinations [data-action=ok]').count(),0)
   // A failed write must restore the checkbox and keep the picker usable.
   await p.evaluate(()=>{
     const post=window.Luma.post
     window.Luma.post=(id,op,value)=>{
       if(op!=='profile')return post(id,op,value)
       window.Luma.post=post
       window.receive(id,false,btoa('write failed'))
     }
   })
   await destination('list1').click()
   await p.waitForSelector('#error:not([hidden])')
   assert.match(await p.innerText('#error'),/write failed/)
   assert(!await destination('list1').isChecked())
   await saved('stock:BRK-B',false)
   assert.deepEqual(profile(),initial)
   await toggleList('list1',true)
   assert(await p.isHidden('#error'))
   assert.deepEqual(profile().watchlist.lists[0].stock,['stock:BRK-B'])
   await saved('stock:BRK-B',true)
   assert.equal(await p.getAttribute('#bulletins','data-key'),'stock:BRK-B')
   await p.evaluate(()=>window.goBack())
   assert(await p.isHidden('#modal'))
   await click('back')
   assert.equal(await p.inputValue('#search'),'Berkshire')
   assert.equal(profile().watchlist.mode,'token')
   assert.deepEqual(profile().watchlist.lists[0].stock,['stock:BRK-B'])
   await p.fill('#search','brk.b')
   await saved('stock:BRK-B',true)
   await click('watchChoose','stock:BRK-B')
   assert(await destination('list1').isChecked())
   assert(await destination('list1').isEnabled())
   await toggleList('list1',false)
   await saved('stock:BRK-B',false)
   assert.deepEqual(profile().watchlist.lists[0].stock,[])
   await toggleList('list1',true)
   await saved('stock:BRK-B',true)
   assert.deepEqual(profile().watchlist.lists[0].stock,['stock:BRK-B'])
   await toggleList('list1',false)
   await p.keyboard.press('Escape')
   assert(await p.isHidden('#modal'))
   await saved('stock:BRK-B',false)
   assert.deepEqual(profile().watchlist.lists[0].stock,[])
   await click('watch','stock:BRK-B')
   await saved('stock:BRK-B',false)
   await add('stock:BRK-B')
   await saved('stock:BRK-B',true)
   await click('back')
   await p.fill('#search','HYPE')
   assert.match(await p.innerText('[data-action=watch][data-id="coin:hyperliquid"]'),/Hyperliquid/)
   if(photo)await p.locator('#status').waitFor({state:'hidden'})
   await p.evaluate(()=>scrollTo(0,0))
   await screen('market-search')
   await click('watch','coin:hyperliquid')
   assert.match(await p.innerText('h1'),/hyperliquid/)
   await click('back')
   assert.equal(await p.inputValue('#search'),'HYPE')
   assert.deepEqual(profile().watchlist.lists[0].token,[])
   await add('coin:hyperliquid')
   assert.deepEqual(await items(),['coin:hyperliquid'])
   await saved('coin:hyperliquid',true)
   await click('watchChoose','coin:hyperliquid')
   assert(await destination('list1').isChecked())
   await click('close')
   await p.fill('#search','Bitcoin')
   await click('watchAdd','token')
   assert.equal(await p.inputValue('#search'),'Bitcoin')
   const shown=await p.locator('.marketResult').count()
   await click('watchMore')
   assert(await p.locator('.marketResult').count()>shown)
   const lastResult=p.locator('.marketResult .watchChoice').last()
   await lastResult.click()
   await click('back')
   assert(await p.locator('.marketResult').count()>shown)
   assert.equal(await p.inputValue('#search'),'Bitcoin')
   await click('watchBatch')
   await p.fill('#search','jupiter')
   await click('watchPick','coin:jupiter-exchange-solana')
   await p.fill('#search','Shiba Inu')
   await click('watchPick','coin:shiba-inu')
   await p.fill('#search','jupiter')
   assert.equal(await p.getAttribute('[data-action=watchPick][data-id="coin:jupiter-exchange-solana"]','aria-pressed'),'true')
   await click('watchBatchAdd')
   await toggleList('list1',true)
   assert.deepEqual(profile().watchlist.lists[0].token,['coin:hyperliquid','coin:jupiter-exchange-solana','coin:shiba-inu'])
   await click('close')
   await click('back')
   assert.equal(await p.inputValue('#search'),'Bitcoin')
   assert(!records.slice(requests).some(([op])=>['query','price','quoteStart','indexPrice'].includes(op)))
   await load();await click('market')
   assert.deepEqual(await items(),['coin:hyperliquid','coin:jupiter-exchange-solana','coin:shiba-inu'])
   assert.match(await p.innerText('#results'),/SHIB/)
   await p.fill('#search','台積電')
   await add('stock:TSM')
   await click('viewMode','stock')
   assert.deepEqual(await items(),['stock:BRK-B','stock:TSM'])
   assert.deepEqual({...profile(),watchlist:null},initial)
   store.profile=JSON.stringify(initial)
   await load();await click('market')
   console.log('PASS: unsaved stock/token details, independent add controls, browse, multi-selection, demo and offline search')
   await click('watchAdd')
   const emptyTokens=await browseOrder()
   await p.fill('#search','bitcoin')
   await setDirect('coin:bitcoin')
   await p.fill('#search','sol')
   await setDirect('coin:solana')
   await p.fill('#search','unlisted-coin')
   await setDirect('coin:unlisted-coin')
   await click('clearQuery')
   const original=['coin:bitcoin','coin:solana','coin:unlisted-coin']
   assert.deepEqual(await browseOrder(),emptyTokens)
   await p.fill('#search',owner)
   assert.equal(await p.locator('.marketResult').count(),0)
   await click('back')
   assert.deepEqual(await items(),original)
   assert.equal(await p.locator('[data-action=watchEdit]').count(),0)
   await click('watchAdd')
   assert.deepEqual((await browseOrder()).slice(0,3),original)
   await setDirect('coin:unlisted-coin',false)
   await setDirect('coin:unlisted-coin')
   await screen('edit-token')
   await click('back')
   const edits=count('profile')
   await p.evaluate(()=>scrollTo(0,0))
   const [rowX,rowY]=await position(p.locator('.watchRow .asset').first())
   await touch('touchStart',rowX,rowY)
   await touch('touchMove',rowX,rowY-50)
   await p.waitForTimeout(480)
   await touch('touchEnd')
   assert(!await p.isVisible('.editBar'))
   await hold(0)
   await touch('touchEnd')
   assert(await p.isHidden('#modal'))
   await touch('touchStart',...await position(p.locator('[data-action=watchDrag]').nth(1)))
   await touch('touchMove',...await position(p.locator('.watchRow').first()))
   await touch('touchEnd')
   assert.deepEqual(await items(),['coin:solana','coin:bitcoin','coin:unlisted-coin'])
   await click('watchRemove','coin:bitcoin')
   assert.deepEqual(await items(),original.slice(1))
   assert.equal(await p.evaluate(()=>window.goBack()),true)
   assert.deepEqual(await items(),original)
   const [holdX,holdY]=await hold(0)
   const firstRect=await p.locator('.watchRow').first().boundingBox()
   assert(Math.abs(firstRect.y+firstRect.height/2-holdY)<4)
   await touch('touchMove',holdX,holdY+firstRect.height)
   await touch('touchCancel')
   assert.deepEqual(await items(),original)
   await click('watchCancel')
   await hold(0)
   const [x2,y2]=await position(p.locator('.watchRow').nth(1))
   await touch('touchMove',x2,y2+10)
   assert(await p.isHidden('#pull'))
   await touch('touchEnd')
   await p.waitForSelector('.watchRow.dragged',{state:'detached'})
   assert.deepEqual(await items(),['coin:solana','coin:bitcoin','coin:unlisted-coin'])
   if(photo)await p.locator('#status').waitFor({state:'hidden'})
   await screen('watch-edit')
   await click('watchRemove','coin:unlisted-coin')
   assert.equal(count('profile'),edits)
   await click('watchDone')
   assert.equal(count('profile'),edits+1)
   assert.deepEqual(await items(),['coin:solana','coin:bitcoin'])
   await click('viewMode','stock')
   assert.deepEqual(await items(),[])
   await click('watchAdd')
   await p.fill('#search','brk.b')
   assert.equal(await p.locator('[data-id="stock:BRK-B"].watchChoice .stockTokenBadge').count(),0)
   await p.fill('#search','ZZZZZZ')
   assert(await p.isVisible('[data-id="stock:ZZZZZZ"].watchChoice'))
   assert.equal(await p.locator('[data-id="stock:ZZZZZZ"] .stockTokenBadge').count(),0)
   await p.fill('#search','brk.b')
   await setDirect('stock:BRK-B')
   await p.fill('#search','Apple')
   await setDirect('stock:AAPL')
   await click('back')
   await load()
   await click('market')
   assert.deepEqual(await items(),['stock:BRK-B','stock:AAPL'])
   assert.equal(await p.locator('.watchRow .stockTokenBadge').count(),0)
   assert.deepEqual({...profile(),watchlist:null},initial)
   assert.match(await p.innerText('.watchRow [data-id="stock:BRK-B"].asset'),/代幣均價 · 尚無報價/)
   await click('priceSource','stock')
   assert.match(await p.innerText('#modal'),/暫用代幣均價/)
   await click('close')
   assert.equal(profile().equityLive,false)
   await click('priceSource','stock')
   assert.equal(count('price'),before)
   const sent=[]
   marketReply=url=>{
     sent.push(url)
     const time=Math.floor(Date.now()/1000)-5
     if(url.includes('yahoo.com')){
       const symbol=new URL(url).pathname.split('/').pop()
       return {chart:{result:[{meta:{symbol,currency:'USD',instrumentType:'EQUITY',regularMarketTime:time,
         regularMarketPrice:110,previousClose:100,dataGranularity:'1h'},timestamp:[time-86400,time],indicators:{quote:[{close:[100,110]}]}}]}}
     }
     if(url.includes('market_chart'))return {prices:[[(time-86400)*1000,9],[time*1000,10]]}
     return {bitcoin:{usd:10,last_updated_at:time},solana:{usd:11,last_updated_at:time},
       'apple-xstock':{usd:95,last_updated_at:time},'apple-ondo-tokenized-stock':{usd:105,last_updated_at:time}}
   }
   await click('ok')
   await p.waitForSelector('#results strong:text("$110.00")')
   assert.match(await p.innerText('#results'),/\+10.00%/)
   assert.equal(profile().stockView,false)
   assert.equal(profile().equityLive,true)
   assert.equal(sent.filter(s=>s.includes('yahoo.com')&&s.endsWith('range=1d')).length,2)
   assert(sent.some(s=>s.includes('apple-xstock')&&s.includes('apple-ondo-tokenized-stock')))
   await p.fill('#search','apple')
   await click('watch','stock:AAPL')
   await p.waitForFunction(()=>document.querySelector('#reading').innerText.includes('110.00'))
   await p.waitForTimeout(380)
   assert(sent.some(s=>s.endsWith('/AAPL?interval=1h&range=3mo')))
   const beforeMean=sent.length
   await click('priceSource','mean')
   assert.match(await p.innerText('#reading'),/100.00/)
   assert.match(await p.innerText('.meanLine'),/100.00/)
   await p.waitForTimeout(280)
   assert(!sent.slice(beforeMean).some(s=>s.includes('yahoo.com')))
   await click('watch','coin:apple-xstock')
   assert(!await p.isVisible('.quoteSwitch'))
   await click('back')
   await click('priceSource','stock')
   assert.match(await p.innerText('#reading'),/110.00/)
   await click('back')
   assert.equal(await p.inputValue('#search'),'apple')
   await click('viewMode','token')
   assert.deepEqual(await items(),['coin:solana','coin:bitcoin'])
   await p.waitForSelector('#results strong:text("$10.00")')
   await p.fill('#search','COST')
   await click('watch','stock:COST')
   const grant=()=>JSON.parse(records.findLast(([op])=>op==='allow')[1])
   assert.deepEqual(grant(),{stocks:true,poolDepth:true,orderBooks:false,osmosisBooks:false})
   await p.waitForFunction(()=>document.querySelector('#reading').innerText.includes('110.00'))
   await click('back')
   assert.deepEqual(grant(),{stocks:false,poolDepth:true,orderBooks:false,osmosisBooks:false})
   assert.equal(await p.inputValue('#search'),'COST')
   assert.deepEqual(profile().watchlist.lists[0].stock,['stock:BRK-B','stock:AAPL'])
   await click('clearQuery')
   await edit()
   await click('watchRemove','coin:solana')
   await click('watchDone')
   const start=sent.length
   await p.evaluate(()=>scrollTo(0,0))
   await pull(112,'',38)
   await p.waitForSelector('#quoteDock',{state:'hidden'})
   assert(sent.slice(start).some(s=>s.includes('ids=bitcoin&')))
   assert(!sent.slice(start).some(s=>s.includes('solana')||s.includes('yahoo.com')))
   await click('watch','coin:bitcoin')
   await p.waitForSelector('#chart')
   assert(!await p.isVisible('[data-action=quantity]'))
   await click('back')
   await edit();await click('watchRemove','coin:bitcoin');await click('watchDone')
   await load();await click('market')
   assert.deepEqual(await items(),[])
   await click('viewMode','stock')
   assert.deepEqual(await items(),['stock:BRK-B','stock:AAPL'])
   await edit()
   await p.keyboard.press('ArrowDown')
   assert.deepEqual(await items(),['stock:AAPL','stock:BRK-B'])
   await click('watchRemove','stock:BRK-B')
   await click('watchDone')
   assert.deepEqual(await items(),['stock:AAPL'])
   await p.evaluate(()=>{sessionStorage.mockSocket='yes'})
   await load()
   assert.equal(await p.evaluate(()=>window.stockRequests?.length||0),0)
   await click('market')
   await p.waitForFunction(()=>window.stockRequests?.length)
   const subscription=await p.evaluate(()=>window.stockRequests.at(-1))
   assert.deepEqual(JSON.parse(subscription.symbols),['AAPL'])
   const appleLogo=p.locator('#results .quoteRow[data-id="stock:AAPL"] .mark img')
   const pushApple=async price=>{
     await p.evaluate(({token,price})=>window.onStockEvent(token,'ticks',0,[
       {code:'AAPL',price,previous:100,time:Date.now()-100}
     ]),{token:subscription.token,price})
     await p.waitForSelector('#results strong:text("$'+price+'.00")')
   }
   const logo=await appleLogo.elementHandle()
   await pushApple(120)
   await pushApple(121)
   assert(await logo.evaluate(img=>img.isConnected))
   await p.fill('#search','apple')
   const searchLogo=await appleLogo.elementHandle()
   await pushApple(119)
   assert(await searchLogo.evaluate(img=>img.isConnected))
   assert.match(await p.innerText('#results'),/\+19.00%/)
   await click('clearQuery')
   await click('priceSource','mean')
   assert.equal(await p.evaluate(()=>window.stockRequests.at(-1).symbols),'')
   assert.match(await p.innerText('#results'),/24h 漲跌/)
   await click('priceSource','stock')
   await p.waitForFunction(()=>window.stockRequests.at(-1).symbols!=='')
   assert.deepEqual(JSON.parse(await p.evaluate(()=>window.stockRequests.at(-1).symbols)),['AAPL'])
   await edit();await click('watchRemove','stock:AAPL');await click('watchDone')
   assert.equal(await p.evaluate(()=>window.stockRequests.at(-1).symbols),'')
   assert.deepEqual(profile().watchlist.lists[0].stock,[])
   // Changing lists from a live detail must keep its subscription and chart intact.
   await p.fill('#search','AAPL')
   await click('watch','stock:AAPL')
   await p.waitForFunction(()=>window.stockRequests.at(-1).symbols!=='')
   const liveDetail=await p.evaluate(()=>window.stockRequests.at(-1))
   await add('stock:AAPL')
   await saved('stock:AAPL',true)
   await click('watchChoose','stock:AAPL')
   await toggleList('list1',false)
   await saved('stock:AAPL',false)
   await click('close')
   assert.equal(await watchButton('stock:AAPL').locator('path').getAttribute('d'),plus)
   assert.deepEqual(await p.evaluate(()=>window.stockRequests.at(-1)),liveDetail)
   await p.evaluate(token=>window.onStockEvent(token,'ticks',0,[
     {code:'AAPL',price:125,previous:100,time:Date.now()}
   ]),liveDetail.token)
   await p.waitForFunction(()=>document.querySelector('#reading').innerText.includes('125.00'))
   await click('back')
   await saved('stock:AAPL',false)
   assert.deepEqual(await items(),[])
   await click('viewMode','token')
   assert.deepEqual(grant(),{stocks:false,poolDepth:true,orderBooks:false,osmosisBooks:false})
   await p.evaluate(()=>{delete sessionStorage.mockSocket})
   await click('pie')
   await click('viewMode','stock')
   assert.equal(await p.getAttribute('[data-action=priceSource][data-id=stock]','aria-pressed'),'true')
   await click('priceSource','mean')
   await click('market');await click('viewMode','stock')
   assert.equal(await p.getAttribute('[data-action=priceSource][data-id=mean]','aria-pressed'),'true')
   assert.equal(count('query'),rpc)
   assert.deepEqual(errors,[])
   console.log('PASS: watchlist modes, search, edit, reset, empty lists, quotes, consent and reload')

   // Upgrade a single saved pair, keep custom public IDs and never replace
   // an intentionally empty collection with the wallet defaults.
   store.profile=JSON.stringify({...initial,watchlist:{mode:'token',token:['coin:bitcoin'],stock:['stock:AAPL']}})
   await load();await click('market')
   assert.deepEqual(await items(),['coin:bitcoin'])
   const first='list1'
   const tabs=p.getByRole('tablist').getByRole('tab')
   const order=()=>tabs.evaluateAll(nodes=>nodes.map(t=>t.dataset.id))
   const center=async i=>{
     const {x,y,width,height}=await tabs.nth(i).boundingBox()
     return [x+width/2,y+height/2]
   }
   assert.equal(await tabs.count(),1)
   assert(await tabs.locator('b').evaluate(b=>b.scrollWidth<=b.clientWidth))
   const names=()=>profile().watchlist.lists.map(l=>l.name)
   const lists=()=>click('watchLists')
   const saveName=async name=>{await p.fill('#listName',name);await click('ok')}
   await lists();await click('watchRename',first);await saveName('長期追蹤')
   await lists();await click('watchNew')
   assert(await p.isDisabled('#modal [data-action=ok]'))
   await saveName(' 長期追蹤 ')
   assert.match(await p.innerText('#error'),/同名/)
   await saveName('科技股')
   const second=profile().watchlist.active
   assert.notEqual(second,first)
   assert.deepEqual(await items(),[])
   await p.locator('.empty [data-action=watchAdd]').click()
   assert.match(await p.innerText('h1'),/編輯代幣[\s\S]*科技股/)
   const secondOrder=await browseOrder()
   await setDirect('coin:bitcoin')
   await click('watchBatch')
   await click('watchPick','coin:bitcoin')
   await p.fill('#search','solana')
   await click('watchPick','coin:solana')
   assert.equal(await p.innerText('[data-action=watchBatchAdd]'),'完成 (2)')
   await click('watchBatchAdd')
   assert(await p.isHidden('#modal'))
   assert.deepEqual(profile().watchlist.lists.map(l=>l.token),[['coin:bitcoin'],['coin:solana']])
   await click('clearQuery')
   assert.deepEqual(await browseOrder(),secondOrder)
   await saved('coin:bitcoin',false)
   await click('back')
   assert.deepEqual(await items(),['coin:solana'])
   await click('watchAdd')
   assert.equal((await browseOrder())[0],'coin:solana')
   await click('back')
   await click('viewMode','stock')
   assert.deepEqual(await items(),[])
   await click('watchAdd')
   assert.match(await p.innerText('h1'),/科技股/)
   // The list shortcut checks only this list, but details still manage every list.
   await p.fill('#search','AAPL')
   await saved('stock:AAPL',false)
   await click('watch','stock:AAPL')
   await saved('stock:AAPL',true)
   await click('watchChoose','stock:AAPL')
   assert(await destination(first).isChecked())
   assert(!await destination(second).isChecked())
   await click('close');await click('back')
   await p.fill('#search','NVDA')
   await setDirect('stock:NVDA')
   assert.deepEqual(profile().watchlist.lists.map(l=>l.stock),[['stock:AAPL'],['stock:NVDA']])
   await click('back')
   await click('watchNewTab');await saveName('觀察中')
   const third=profile().watchlist.active
   assert.deepEqual(await order(),[first,second,third])
   await tabs.first().tap()
   await p.waitForSelector('#results .asset[data-id="stock:AAPL"]')
   await tabs.first().press('ArrowRight')
   await p.waitForSelector('[role=tab][aria-selected=true]:focus[data-id="'+second+'"]')
   assert.deepEqual(await items(),['stock:NVDA'])
   await screen('watch-tabs')

   // Each tap persists while the picker stays open, without changing the active list or mode.
   const existing=profile(),beforeAdd=count('profile')
   await p.fill('#search','HYPE')
   await click('watchChoose','coin:hyperliquid')
   await toggleList(first,true)
   assert.equal(count('profile'),beforeAdd+1)
   await saved('coin:hyperliquid',true)
   await toggleList(third,true)
   const picker=await p.innerText('.destinations')
   await screen('watch-destinations')
   await click('close')
   await click('watch','coin:hyperliquid')
   await click('watchChoose','coin:hyperliquid')
   assert.equal(await p.innerText('.destinations'),picker)
   await click('close')
   assert.match(await p.innerText('h1'),/hyperliquid/)
   await saved('coin:hyperliquid',true)
   await click('back')
   assert.equal(count('profile'),beforeAdd+2)
   assert.equal(profile().watchlist.active,second)
   assert.equal(profile().watchlist.mode,'stock')
   assert.equal(await p.inputValue('#search'),'HYPE')
   assert.deepEqual(profile().watchlist.lists.map(l=>l.token),
     [['coin:bitcoin','coin:hyperliquid'],['coin:solana'],['coin:hyperliquid']])
   // Both memberships are outside the active list. Keep the check until the last removal.
   await saved('coin:hyperliquid',true)
   await click('watchChoose','coin:hyperliquid')
   assert(await destination(first).isChecked())
   assert(await destination(third).isChecked())
   assert(!await destination(second).isChecked())
   await p.locator('#createDestination').click()
   await p.fill('#destinationName',' 科技股 ')
   await p.press('#destinationName','Enter')
   await p.waitForSelector('#error:not([hidden])')
   assert.match(await p.innerText('#error'),/同名/)
   await click('close')
   await click('watchChoose','coin:hyperliquid')
   await toggleList(first,false)
   await saved('coin:hyperliquid',true)
   await click('close')
   await click('watch','coin:hyperliquid')
   await saved('coin:hyperliquid',true)
   await click('watchChoose','coin:hyperliquid')
   await toggleList(third,false)
   await saved('coin:hyperliquid',false)
   assert.deepEqual(profile(),existing)
   await click('close')
   await click('back')
   await saved('coin:hyperliquid',false)
   // Delay the first native write and dismiss during rapid edits to two rows.
   await add('coin:hyperliquid',third)
   const beforeMove=count('profile')
   await click('watchChoose','coin:hyperliquid')
   await p.evaluate(()=>{
     const post=window.Luma.post
     window.Luma.post=(id,op,value)=>{
       if(op!=='profile')return post(id,op,value)
       window.Luma.post=post
       window.finishFirstWrite=()=>post(id,op,value)
     }
     const boxes=document.querySelectorAll('.destination input')
     for(const i of [2,0,0,0])boxes[i].click()
   })
   await p.waitForFunction(()=>!!window.finishFirstWrite)
   assert(await destination(first).isChecked())
   assert(!await destination(third).isChecked())
   await p.locator('#modal').click({position:{x:6,y:6}})
   assert(await p.isHidden('#modal'))
   assert.equal(count('profile'),beforeMove)
   await p.evaluate(()=>window.finishFirstWrite())
   await waitForRequests('profile',beforeMove+4,false)
   await saved('coin:hyperliquid',true)
   assert.deepEqual(profile().watchlist.lists.map(l=>l.token),
     [['coin:bitcoin','coin:hyperliquid'],['coin:solana'],[]])
   await click('clearQuery')
   await p.evaluate(()=>{document.activeElement.blur();scrollTo(0,0)})

   // Drag an inactive tab across two neighbours. Previewing or cancelling
   // never writes the profile, and dropping must not also select the tab.
   const dragFrom=await center(0),dragTo=await center(2),writes=count('profile')
   for(const release of ['touchCancel','touchEnd']){
     await touch('touchStart',...dragFrom)
     await touch('touchMove',...dragTo)
     await p.waitForSelector('.watchTabs .dragged')
     assert.equal(count('profile'),writes)
     assert(await p.isHidden('#pull'))
     await touch(release)
     await p.waitForSelector('.watchTabs .dragged',{state:'detached'})
   }
   assert.equal(count('profile'),writes+1)
   assert.deepEqual(await order(),[second,third,first])
   await load();await click('market')
   assert.deepEqual(await order(),[second,third,first])
   assert.equal(profile().watchlist.active,second)
   assert.deepEqual(await items(),['stock:NVDA'])
   await p.mouse.move(...await center(2))
   await p.mouse.down()
   await p.mouse.move(...await center(0),{steps:5})
   await p.mouse.up()
   await p.waitForSelector('.watchTabs .dragged',{state:'detached'})
   assert.deepEqual(await order(),[first,second,third])
   assert.equal(profile().watchlist.active,second)
   await click('watchTab',third)
   await lists();await click('watchSelect',second)
   assert.deepEqual(await items(),['stock:NVDA'])
   await lists();await click('watchOrder');await click('watchUp','1');await click('close')
   assert.deepEqual(names(),['長期追蹤','科技股','觀察中'])
   await lists();await click('watchOrder');await click('watchDown','0');await click('ok')
   await load();await click('market')
   assert.deepEqual(names(),['科技股','長期追蹤','觀察中'])
   assert.equal(profile().watchlist.active,second)
   assert.deepEqual(await items(),['stock:NVDA'])
   await lists();await screen('watch-lists')
   await click('watchRename',third);await saveName('標的 <b> & "ETF"')
   assert.equal(await tabs.last().locator('b').innerText(),'標的 <b> & "ETF"')
   const strip=p.getByRole('tablist'),bar=await strip.boundingBox()
   const y=bar.y+bar.height/2
   assert(await strip.evaluate(el=>el.scrollWidth>el.clientWidth))
   await touch('touchStart',bar.x+bar.width-20,y)
   await touch('touchMove',bar.x+40,y)
   await touch('touchEnd')
   await p.waitForFunction(()=>document.querySelector('.watchTabs').scrollLeft>0)
   assert.deepEqual(await order(),[second,first,third])
   await load();await click('market')
   await touch('touchStart',...await center(0))
   await p.waitForSelector('.watchTabs .dragged')
   await touch('touchMove',bar.x+bar.width-3,y)
   await p.waitForFunction(()=>{
     const el=document.querySelector('.watchTabs')
     return el.scrollLeft+el.clientWidth>=el.scrollWidth-1
   })
   await touch('touchEnd')
   await p.waitForSelector('.watchTabs .dragged',{state:'detached'})
   assert.deepEqual(await order(),[first,third,second])
   assert.equal(profile().watchlist.active,second)
   assert.deepEqual(await items(),['stock:NVDA'])
   console.log('PASS: watchlist tabs, keyboard selection, touch and mouse reorder, cancel, overflow scrolling and hold-to-drag')
   await lists()
   assert.equal(await p.innerText('[data-action=watchSelect][data-id="'+third+'"] strong'),'標的 <b> & "ETF"')
   await click('watchDelete',second)
   assert.match(await p.innerText('#modal'),/科技股[\s\S]*代幣 1 · 股票 1/)
   await click('close')
   assert.equal(profile().watchlist.lists.length,3)
   await click('viewMode','token')
   assert.deepEqual(await items(),['coin:solana'])
   await lists();await click('watchDelete',second);await click('ok')
   assert.deepEqual(await items(),['coin:bitcoin','coin:hyperliquid'])
   await click('viewMode','stock')
   assert.deepEqual(await items(),['stock:AAPL'])
   for(const id of [third,first]){
     await lists();await click('watchDelete',id);await click('ok')
   }
   await load();await click('market')
   assert.deepEqual(profile().watchlist,{mode:'stock',lists:[],active:''})
   assert.equal(await tabs.count(),0)
   assert.deepEqual(await items(),[])
   assert.equal(await p.locator('.indexIntro small span').count(),7)
   await p.fill('#search','COST')
   await click('watch','stock:COST')
   await click('watchChoose','stock:COST')
   assert(await p.isDisabled('.destinations [type=submit]'))
   await p.fill('#destinationName','重新開始')
   await p.locator('.destinations [type=submit]').click()
   await destination(first).waitFor()
   assert(await destination(first).isChecked())
   await saved('stock:COST',true)
   await click('close')
   assert.match(await p.innerText('h1'),/COST/)
   await click('back');await click('clearQuery')
   assert.deepEqual(await items(),['stock:COST'])
   assert.deepEqual(names(),['重新開始'])
   // "Show more" from search still offers all lists, including partial selections.
   await p.fill('#search','A')
   await click('watchAdd','stock');await click('watchBatch')
   for(const symbol of ['COST','VTI']){
     await p.fill('#search',symbol)
     await click('watchPick','stock:'+symbol)
   }
   assert.equal(await p.innerText('[data-action=watchBatchAdd]'),'編輯 (2)')
   await click('watchBatchAdd')
   assert(await destination(first).evaluate(box=>box.indeterminate))
   assert(await p.isHidden('.destinations .primary'))
   await p.locator('#createDestination').click()
   await p.fill('#destinationName','美股')
   await p.locator('.destinations [type=submit]').click()
   await p.locator('.destinations form').waitFor({state:'hidden'})
   assert.deepEqual(profile().watchlist.lists.map(l=>l.stock),[['stock:COST'],['stock:COST','stock:VTI']])
   await toggleList(first,true)
   assert.deepEqual(profile().watchlist.lists[0].stock,['stock:COST','stock:VTI'])
   await toggleList(first,false)
   assert.deepEqual(profile().watchlist.lists.map(l=>l.stock),[[],['stock:COST','stock:VTI']])
   await load();await click('market')
   await p.fill('#search','VTI')
   await saved('stock:VTI',true)
   await click('clearQuery')
   // The editor only changes the list we came from, even if another holds this ETF.
   assert.equal(await p.innerText('.watchTools [data-action=watchAdd]'),'編輯')
   assert.equal(await p.innerText('.empty [data-action=watchAdd]'),'編輯股票')
   await p.locator('.empty [data-action=watchAdd]').click()
   assert.match(await p.innerText('h1'),/編輯股票[\s\S]*重新開始/)
   const emptyStocks=await browseOrder()
   await p.fill('#search','VTI')
   await setDirect('stock:VTI')
   await setDirect('stock:VTI',false)
   assert.deepEqual(profile().watchlist.lists.map(l=>l.stock),[[],['stock:COST','stock:VTI']])
   await click('watch','stock:VTI')
   await saved('stock:VTI',true)
   await click('back')
   await setDirect('stock:VTI')
   await click('watchBatch')
   const pickState=id=>p.getAttribute('[data-action=watchPick][data-id="'+id+'"]','aria-pressed')
   assert.equal(await pickState('stock:VTI'),'true')
   await click('watchPick','stock:VTI')
   assert.equal(await pickState('stock:VTI'),'false')
   assert.equal(await p.innerText('[data-action=watchBatchAdd]'),'完成 (1)')
   await click('watchBatch')
   await saved('stock:VTI',true)
   await click('watchBatch')
   await p.fill('#search','GOOGL')
   await click('watchPick','stock:GOOGL')
   await click('watch','stock:GOOGL')
   await add('stock:GOOGL')
   await click('back')
   assert(await p.isDisabled('[data-action=watchBatchAdd]'))
   assert.equal(await pickState('stock:GOOGL'),'true')
   assert(await p.isEnabled('[data-action=watchPick][data-id="stock:GOOGL"]'))
   const beforeBatch=count('profile')
   for(const symbol of ['COST','MSFT']){
     await p.fill('#search',symbol)
     await click('watchPick','stock:'+symbol)
   }
   await click('watchBatchAdd')
   assert(await p.isHidden('#modal'))
   assert(await p.isHidden('[data-action=watchBatchAdd]'))
   assert.equal(await p.inputValue('#search'),'MSFT')
   assert.equal(count('profile'),beforeBatch+1)
   await saved('stock:MSFT',true)
   assert.deepEqual(profile().watchlist.lists[0].stock,['stock:VTI','stock:GOOGL','stock:COST','stock:MSFT'])
   // Mix a removal and addition across searches. Apply once, preserving other lists.
   const beforeReplace=count('profile')
   await click('watchBatch')
   for(const symbol of ['COST','TSM']){
     await p.fill('#search',symbol)
     await click('watchPick','stock:'+symbol)
   }
   await p.fill('#search','COST')
   assert.equal(await pickState('stock:COST'),'false')
   assert.equal(await p.innerText('[data-action=watchBatchAdd]'),'完成 (2)')
   assert.equal(count('profile'),beforeReplace)
   await click('watchBatchAdd')
   assert.equal(count('profile'),beforeReplace+1)
   assert(await p.isHidden('#modal'))
   await saved('stock:COST',false)
   const directStocks=['stock:VTI','stock:GOOGL','stock:MSFT','stock:TSM']
   assert.deepEqual(profile().watchlist.lists.map(l=>l.stock),[directStocks,['stock:COST','stock:VTI']])
   await click('clearQuery')
   assert.deepEqual(await browseOrder(),emptyStocks)
   await click('back')
   assert.deepEqual(await items(),directStocks)
   await click('watchAdd')
   assert.deepEqual((await browseOrder()).slice(0,directStocks.length),directStocks)
   await click('back')
   await load();await click('market')
   assert.deepEqual(await items(),directStocks)
   assert.deepEqual({...profile(),watchlist:null},initial)
   assert.equal(count('query'),rpc)
   assert.deepEqual(errors,[])
   console.log('PASS: named watchlists, migration, rename, ordering, independent contents, cancel, deletion and restart')
 }
 // Liquidity notifications use every stock list, even on a token-mode launch
 // with an empty wallet and no consent to send equity tickers.
 {
   const rpc=count('query'),initial=quoteStarts,urls=[]
   const quotes=JSON.parse(text('tests/fixtures/jupiter-stock.json'))
   const [spcx,nvda,ondo]=Object.keys(quotes)
   const lists=[{id:'one',name:'First',token:[],stock:['stock:SPCX']},
     {id:'two',name:'Private',token:[],stock:['stock:NVDA','stock:SPCX']}]
   const profile={raw:'fiat: [TWD]\nsolana:\n  addresses: []\n  tokens: {}\n',rows:[],holdings:{},approvals:{},costs:{},
     sync:{},dates:{},online:false,watchlist:{mode:'token',active:'one',lists}}
   store.profile=JSON.stringify(profile)
   store.prices='{}'
   // SPCX already trades. NVDAx has zero liquidity, NVDAon has no quote.
   let response={[spcx]:quotes[spcx],[nvda]:{...quotes[nvda],liquidity:0}}
   let pools=[]
   marketReply=url=>{
     urls.push(url)
     if(url.includes('jup.ag'))return response
     if(url.includes('dexscreener.com'))return pools
     throw Error('Unexpected price '+url)
   }
   await p.evaluate(()=>{localStorage.launchQuotes='on';localStorage.theme='light'})
   await p.setViewportSize({width:360,height:800})
   const idle=async()=>p.waitForSelector('#quoteDock',{state:'hidden'})
   await launch()
   await click('notifications')
   await click('routePrices')
   assert.match(await p.innerText('#modal'),/Jupiter[\s\S]*自選清單/)
   await click('close')
   assert.equal(quoteStarts,initial)
   await click('routePrices');await click('ok')
   await p.waitForSelector('[data-action=liquidityRefresh]')
   await idle()
   assert.equal(await p.locator('.liquidityItem').count(),0)
   assert.match(await p.innerText('#main'),/原本沒有流動性的代幣首次可交易時通知一次/)
   assert.match(await p.innerText('#main'),/目前沒有新通知/)
   await screen('liquidity-baseline')
   assert.equal(urls.length,3)
   const ids=new URL(urls.find(u=>u.includes('jup.ag'))).searchParams.get('ids').split(',')
   assert(ids.includes(spcx)&&ids.includes(nvda)&&ids.includes(ondo))
   assert.equal(ids.length,new Set(ids).size)
   assert(!urls.some(u=>/Private|NVDA|SPCX|yahoo|coingecko/.test(u)))
   await click('back')
   assert(!await p.isVisible('.bell b'))
   response=quotes
   await launch();await idle()
   assert.equal(quoteStarts,initial+2)
   assert.equal(await p.innerText('.bell b'),'2')
   await screen('liquidity-bell')
   await click('market')
   assert.equal(await p.innerText('.bell b'),'2')
   await click('notifications')
   assert.equal(await p.locator('.liquidityTag').count(),2)
   assert.equal(await p.locator('.liquidityItem').count(),2)
   assert(!await p.isVisible('[data-id="USD:solana:'+spcx+'"]'))
   await screen('liquidity-notifications')
   await click('liquidityDetail','USD:solana:'+nvda)
   assert((await p.innerText('#modal')).includes(nvda))
   assert.match(await p.innerText('#modal'),/NVDA[\s\S]*xStocks[\s\S]*2,670,602.27[\s\S]*136.45[\s\S]*Jupiter/)
   assert.equal(await p.getAttribute('#modal [data-pool]','data-pool'),'solana:'+nvda)
   assert.equal(records.findLast(([op])=>op==='poolDepth')[1],'solana:'+nvda)
   await screen('liquidity-detail')
   await click('close');await click('back')
   assert(!await p.isVisible('.bell b'))
   assert(JSON.parse(store.prices).liquidity['USD:solana:'+nvda].read)
   // Neither an existing market nor a previously alerted one can re-arm.
   await launch();await idle()
   assert.equal(quoteStarts,initial+3)
   assert(!await p.isVisible('.bell b'))
   response={[nvda]:quotes[nvda],[ondo]:{usdPrice:10,liquidity:0}}
   await launch();await idle()
   await click('notifications')
   assert.equal(await p.locator('.liquidityItem').count(),1)
   response=quotes
   await launch();await idle()
   assert(!await p.isVisible('.bell b'))
   await click('market')
   assert(!await p.isVisible('.bell b'))
   await click('notifications')
   assert.equal(await p.locator('.liquidityTag').count(),0)
   assert.equal(await p.locator('.liquidityItem').count(),1)
   await p.setViewportSize({width:320,height:740})
   await screen('liquidity-narrow')
   // The dock is hidden briefly while the native service starts. The
   // refresh button only returns when the inbox has applied the result.
   const recheck=async()=>{
     await click('liquidityRefresh')
     await p.waitForSelector('[data-action=liquidityRefresh]')
   }
   response={...quotes,[ondo]:{usdPrice:105}}
   await recheck()
   assert.match(await p.innerText('.liquidityStatus'),/部分查詢失敗.*1\/10/)
   assert.match(await p.innerText('.liquidityError'),/Solana.*Jupiter[\s\S]*缺少有效的流動性資料[\s\S]*NVDAon/)
   assert.doesNotMatch(await p.innerText('.liquidityError'),/NVDAx|SPCX/)
   assert.match(await p.innerText('.liquidityItem'),/NVDAx/)
   await screen('liquidity-partial')
   response={}
   await recheck()
   assert.equal(await p.locator('.liquidityError').count(),0)
   assert.match(await p.innerText('#main'),/目前沒有新通知/)
   assert.equal(await p.locator('.liquidityItem').count(),0)
   response=quotes
   await recheck()
   assert.equal(await p.locator('.liquidityItem').count(),0)
   response={status:429,retryAfterMs:60000}
   await recheck()
   assert.match(await p.innerText('.liquidityStatus'),/部分查詢失敗.*4\/10/)
   assert.equal(await p.locator('.liquidityError').count(),1)
   assert.match(await p.innerText('.liquidityError'),/HTTP 429.*限制查詢[\s\S]*後可重試/)
   assert.equal(await p.locator('.liquiditySymbols bdi').count(),4)
   assert.match(await p.innerText('#main'),/已完成的查詢/)
   await screen('liquidity-retry')
   pools={error:'unexpected payload'}
   await recheck()
   assert.match(await p.innerText('.liquidityStatus'),/全部查詢失敗.*10\/10/)
   assert.equal(await p.locator('.liquidityError').count(),3)
   for(const chain of ['Ethereum','Arbitrum']){
     const group=p.locator('.liquidityError').filter({hasText:chain})
     assert.match(await group.innerText(),/DEX Screener[\s\S]*回應格式錯誤/)
   }
   assert.doesNotMatch(await p.innerText('#main'),/unexpected payload|沒有新通知/)
   await screen('liquidity-errors')
   await click('back')
   assert(!await p.isVisible('.bell b'))
   const starts=quoteStarts
   await p.evaluate(()=>{localStorage.launchQuotes='off'})
   await launch()
   assert.equal(quoteStarts,starts)
   await click('notifications')
   assert.equal(await p.locator('.liquidityError').count(),3)
   await click('launchQuotes')
   assert.match(await p.innerText('.liquiditySchedule'),/每次啟動/)
   store.profile=JSON.stringify({...JSON.parse(store.profile),watchlist:{mode:'token',lists:[],active:''}})
   await launch();await click('notifications')
   assert.equal(quoteStarts,starts)
   assert.match(await p.innerText('#main'),/將股票加入自選清單/)
   assert.deepEqual(errors,[])
   assert.equal(count('query'),rpc)
   console.log('PASS: liquidity consent, silent baseline, multiple lists, one-time alerts, partial and full errors, retries and empty lists')
 }
 {
 // 14:35 Taipei. A price just before the cutoff, a midnight price, and
 // today's last quote must produce different comparisons for each preset.
 await cdp.send('Emulation.setTimezoneOverride',{timezoneId:'Asia/Taipei'})
 const fixed=Date.parse('2026-10-14T14:35:00+08:00'), D=86400000
 await p.clock.setFixedTime(new Date(fixed))
 const windows=[1,7,30,90,365]
 const taipeiMidnight=Date.parse('2026-10-14T00:00:00+08:00')
 const today=[[taipeiMidnight,99],[fixed-60000,100]]
 const cutoff=d=>fixed-(d===90?92:d)*D // Jul 14 to Oct 14.
 const cross=[...windows].reverse().map(d=>[cutoff(d)-5000,d+10]).concat(today)
 const timedProfile={...orderProfile,raw:`fiat: [USD]\nsolana:\n  addresses: [${owner}]\n`,
   holdings:{solana:{'@native':1}}}
 last=null
 store.profile=JSON.stringify(timedProfile)
 store.prices=JSON.stringify({entries:{'USD:solana':{series:cross}}})
 await load()
 await click('asset')
 for(const d of windows){
   await click('span',String(d))
   const strip=await p.locator('#chart').evaluate(c=>[+c.dataset.from,+c.dataset.to])
   assert.deepEqual(strip,[cutoff(d),fixed])
   assert((await p.innerText('.axis')).includes('10/14 14:35'))
   assert.match(await p.innerText('#chartStart'),/起點前最後報價/)
   assert((await p.innerText('#chartStart b')).startsWith('$'+(d+10)+'.'))
   assert((await p.innerText('#reading .gain b')).includes('$'+Math.abs(90-d)+'.'))
   if(d===1){
     assert.match(await p.innerText('.axis'),/10\/13 14:35/)
     assert.match(await p.innerText('.axis'),/10\/14 14:35/)
     await screen('rolling-day')
   }
 }
 await click('span','999')
 assert.deepEqual((await chartRange()).slice(0,2),[cross[0][0],fixed])
 await screen('rolling-all')
 await click('span','1')
 await click('chartZoom','out')
 const customDates=await chartRange()
 await p.clock.setFixedTime(new Date(fixed+3*3600000))
 await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
 assert.deepEqual(await chartRange(),customDates)
 await click('chartZoom','reset')
 assert.deepEqual((await chartRange()).slice(0,2),[fixed+3*3600000-D,fixed+3*3600000])
 await p.clock.setFixedTime(new Date(fixed))
 store.profile=JSON.stringify({...timedProfile,online:true})
 store.prices='{}'
 const widened=[]
 marketReply=url=>{
   const d=Number(new URL(url).searchParams.get('days'))
   widened.push(d)
   return {prices:d===90&&widened.includes(1)?[[fixed-D-5000,11],...today]:today}
 }
 await load()
 await click('span','1')
 await p.locator('#reading .gain').filter({hasText:'89.00'}).waitFor()
 await click('showHistory')
 await p.locator('#modal #chartStart').filter({hasText:'$11.00'}).waitFor()
 await click('close')
 assert(widened.includes(1)&&widened.includes(90))
 assert.match(await p.innerText('#reading .gain'),/\+.*89\.00/)
 assert.deepEqual(errors,[])
 console.log('PASS: Taipei rolling chart boundaries, start quote, actual returns and backfilling truncated data')
 }
 // Pool data loads on entry with public prices and remains isolated from chart updates.
 {
   const {wrapped,usdcDenoms}=await import('../app/src/main/assets/price-assets.js')
   const {stable}=await import('../app/src/main/assets/chain.js')
   const calls=[]
   const row={chainId:'solana',dexId:'orca',pairAddress:stable.USDT,
     baseToken:{address:stable.USDC,symbol:'USDC'},quoteToken:{address:wrapped.solana,symbol:'SOL'},
     liquidity:{base:107000.25,quote:1200.5,usd:214000.5}}
   poolReply=key=>{
     calls.push(key)
     if(key==='osmosis')return [{type:2,chain_model:{id:8},liquidity_cap:'25000',balances:[
       {denom:'uosmo',amount:'300000000'},{denom:usdcDenoms[0],amount:'12340000000'}]}]
     return calls.length===2?{status:503}:[row]
   }
   const unknown='B'.repeat(43)
   store.profile=JSON.stringify({online:true,raw:`fiat: [USD]\nsolana:\n  addresses: [${owner}]\n`,holdings:{solana:{'@native':10,[stable.USDC]:20,[unknown]:7}},
     watchlist:{token:['coin:osmosis','coin:solana'],stock:[]},rows:[],costs:{},sync:{},receipts:{},dates:{},approvals:{}})
   store.prices='{}'
   marketReply=url=>url.includes('market_chart')?{prices:[]}:{solana:{usd:89}}
   await load()
   assert.equal(calls.length,0)
   await click('asset','solana:@native')
   assert(await p.isHidden('#modal'))
   assert.equal(await p.locator('.poolDepth [data-action=poolSettings]').count(),0)
   await p.waitForSelector('.poolSides')
   assert.deepEqual(calls,['solana:'+wrapped.solana])
   assert.match(await p.innerText('.poolDepth'),/orca.*214,000\.50.*SOL 儲備.*1,200\.5.*USDC 儲備.*107,000\.25.*DEX Screener/s)
   assert.equal(JSON.parse(store.profile).poolDepth,undefined)
   assert(!JSON.parse(store.profile).orderBooks&&!JSON.parse(store.profile).chainQuotes)
   await p.setViewportSize({width:360,height:740})
   assert(await p.evaluate(()=>document.querySelector('.poolSides').getBoundingClientRect().bottom<=
     document.querySelector('nav').getBoundingClientRect().top))
   await click('span','7')
   await click('metric','qty')
   assert.equal(calls.length,1)
   await p.setViewportSize({width:320,height:680})
   await p.locator('.poolDepth').evaluate(el=>el.scrollIntoView({block:'center'}))
   await screen('pool-narrow')
   await click('refreshPools')
   assert.match(await p.innerText('.poolDepth'),/HTTP 503.*214,000\.50/s)
   await click('market');await click('watch','coin:osmosis')
   assert.match(await p.innerText('.poolDepth'),/25,000\.00.*OSMO 儲備.*300.*allUSDC 儲備.*12,340.*Osmosis SQS/s)
   await click('back');await click('watch','coin:solana')
   assert.deepEqual(calls,['solana:'+wrapped.solana,'solana:'+wrapped.solana,'osmosis','solana:'+wrapped.solana])
   assert(!store.prices.includes('214000.5'))
   await click('home');await click('asset','solana:'+stable.USDC)
   await p.waitForSelector('.poolSides')
   assert.equal(calls[4],'solana:'+stable.USDC)
   assert.match(await p.innerText('.poolDepth'),/USDC 儲備.*107,000\.25.*SOL 儲備/s)
   await click('back');await click('asset','solana:'+unknown)
   await click('confirmPool')
   assert((await p.innerText('#modal')).includes(unknown))
   assert.equal(calls.length,5)
   await click('ok')
   assert.equal(calls[5],'solana:'+unknown)
   await click('back');await click('asset','solana:'+unknown)
   assert(await p.isVisible('[data-action=confirmPool]'))
   assert.equal(calls.length,6)
   await click('wallet');await click('prices');await click('poolSettings');await click('ok')
   assert.equal(JSON.parse(store.profile).poolDepth,false)
   await load();await click('asset','solana:@native')
   assert.equal(calls.length,6)
   assert.match(await p.innerText('.poolDepth'),/關閉自動查詢/)
   await click('wallet');await click('prices');await click('poolSettings');await click('ok')
   await click('prices');await click('disable')
   assert.equal(JSON.parse(store.profile).online,false)
   await load();await click('market');await click('watch','coin:solana')
   assert.equal(calls.length,6)
   assert.match(await p.innerText('.poolDepth'),/公開行情已關閉/)
   await click('prices')
   assert.match(await p.innerText('#modal'),/自動查詢流動性和池子深度.*DEX Screener.*CoinGecko.*SQS.*IP/s)
   await click('close')
   assert.equal(calls.length,6)
   await click('prices');await click('ok')
   await p.waitForSelector('.poolSides')
   assert.equal(calls[6],'solana:'+wrapped.solana)
   assert(await p.isHidden('#modal'))
   assert.deepEqual(errors,[])
   console.log('PASS: automatic pool depth, public price consent, holdings, watchlists, refresh, narrow screens and opt-out')
 }
 console.log('PASS: index charts, privacy, independent consent, public bulletins, confirmed links, native breakdowns and manual notes')
 console.log('PASS: demo, chart zoom and pan, search and filters, wallet CRUD, file import, YAML roundtrip, cache persistence, themes, touch refresh, scoped consent, separate single and batch sync, worker continuity after screen destruction, 429 cycle, per-chain progress, pause and targeted retries, privacy, narrow viewport, automatic directory refresh, consent on changes, instant 429 switch, deferred detail repair, in-app multitasking during sync, concurrent display preferences, signature page failover and pause/resume, recovering omitted holdings, live balances, single-transaction review, internal transfers, top five holdings, all holdings, stock aggregation, issuer alerts, live quotes, price selection and expiry')
 } catch(e){
    console.log((await p.locator('body').innerText()).slice(-1200))
    if(photo)await p.screenshot({path:path.join(photo,'failed.png')})
    throw e
 } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
