/* Browser smoke suite. All requests are intercepted, no real wallet data. */
const {chromium}=require('playwright')
const path=require('path'),fs=require('fs'),assert=require('node:assert/strict')
const root=path.join(__dirname,'..')
const text=p=>fs.readFileSync(path.join(root,p),'utf-8')
const store={},records=[]
const owner='A'.repeat(44), mint='M'.repeat(44),sig='B'.repeat(88)
let batch=null
let picker='',saved='',now=Date.now(),calls=0,photo=process.env.SCREENS
async function run(){
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined})
 const p=await browser.newPage({viewport:{width:400,height:860},isMobile:true,hasTouch:true,locale:'zh-TW',reducedMotion:'reduce',deviceScaleFactor:2})
 try {
 p.setDefaultTimeout(3800)
 const errors=[]
 p.on('pageerror',e=>{errors.push(e.message);console.log(e.message)})
 p.on('console',msg=>{if(msg.type()==='error')console.log(msg.text())})
 await p.route('**/*',r=>{
   let url=new URL(r.request().url())
   if(url.origin!=='https://appassets.androidplatform.net')throw Error('external request: '+url)
   const file=path.join(root,'app/src/main/assets',url.pathname)
   return fs.existsSync(file)?r.fulfill({path:file}):r.abort()
 })
 await p.exposeFunction('native',async(op,v)=>{
   records.push([op,v])
   if(op==='read')return store[v]||''
   if(op==='pick')return picker
   if(op==='prices'||op==='profile')store[op]=v
   if(op==='clear') for(let k of Object.keys(store))delete store[k]
   if(op==='export')saved=v
   if(op==='folder')return 'local'
   if(op==='list')return JSON.stringify([{key:'sample',stamp:'20251009',name:'sample.csv'}])
   if(op==='file')return text('examples/trades/01-buy.csv')
   if(op==='price'){
     assert(!v.includes(owner)&&!v.includes(mint))
     const prices=Array.from({length:101},(_,i)=>[now-(100-i)*180000,100+i*0.1])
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
 })
 await p.addInitScript(()=>{window.Luma={appearance:()=>localStorage.theme||'light',post:async(id,op,v)=>{
    if(op==='appearance')localStorage.theme=v
    const data=await window.native(op,v)
    if(data.status)window.receive(id,false,btoa('HTTP '+data.status),data.status,data.retryAfterMs)
    else window.receive(id,true,btoa(unescape(encodeURIComponent(data))))
 }}})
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
 const pull=async(distance=112,photoName='')=>{
   await touch('touchStart',180,100)
   for(let i=1;i<=5;i++)await touch('touchMove',180,100+Math.round(distance*i/5))
   if(photoName)await screen(photoName)
   await touch('touchEnd')
   await p.waitForTimeout(120)
 }
 const count=op=>records.filter(r=>r[0]===op).length
 const background=selector=>p.locator(selector).evaluate(el=>getComputedStyle(el).backgroundColor)
 await load()
 await screen('home')
 await pull()
 assert.equal(count('price'),0)
 assert.equal(count('query'),0)
 await click('span','7')
 await p.mouse.move(40,260);await p.mouse.down();await p.mouse.move(210,260);await screen('scrub')
 assert.equal(await p.locator('#cursor').evaluate(e=>e.style.display),'')
 await p.mouse.up()
 await click('group','p0')
 await screen('group')
 await click('asset','solana:demo0')
 await screen('stock')
 await click('metric','value')
 await click('metric','qty')
 assert(await p.locator('.big').innerText()==='48')
 await click('market')
 await screen('market')
 await p.fill('#search','nvda')
 assert.equal(await p.locator('#results .asset').count(),1)
 await click('pie')
 await screen('pies')
 await click('wallet')
 await screen('start')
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
 await click('appearance')
 assert.equal(await background('.sheet'),'rgb(0, 0, 0)')
 await click('theme','light')
 assert.equal(await background('body'),'rgb(255, 255, 255)')
 await click('export');await click('ok')
 assert.equal(saved,picker)
 await click('files');picker=text('examples/wallet_cache.json');await click('cache')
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
 await p.fill('#addresses',owner);await p.fill('#endpoint','https://node.test');await click('ok');await click('ok')
 assert.equal(JSON.parse(store.profile).rows.length,0)
 await click('raw')
 const yaml=await p.inputValue('#yaml')
 await p.fill('#yaml','[bad')
 await click('ok');assert(await p.locator('#error').isVisible())
 await p.fill('#yaml',yaml.replace(/MINT_ADDR_NVDAx/g,mint));await click('ok')
 assert.equal(records.filter(r=>['query','price'].includes(r[0])).length,0)
 for(let i=0;i<2;i++){
   await click('refresh');await click('approve','solana')
   if(i===0)await screen('approval')
   await click('ok')
   await p.getByText('更新結果').waitFor()
   await click('close'); await load()
 }
 assert.equal(JSON.parse(store.profile).rows.length,1)
 assert.equal(calls,1)
 await pull()
 assert(await p.getByText('開啟公開行情？').isVisible())
 assert.equal(count('price'),0)
 await click('close')
 await click('refresh');await click('approve','solana')
 assert(!await p.isChecked('#remember'))
 await p.uncheck('#tx');await p.check('#remember');await click('ok')
 assert.equal(JSON.parse(store.profile).approvals.solana.tx,false)
 await load()
 const before=records.length
 await click('refresh');await click('approve','solana')
 await p.waitForSelector('#modal',{state:'hidden'})
 const methods=records.slice(before).filter(r=>r[0]==='query').map(r=>JSON.parse(JSON.parse(r[1]).body).method)
 assert(methods.includes('getBalance')&&!methods.includes('getSignaturesForAddress'))
 await click('refresh');await click('resetPrompts');await click('approve','solana')
 assert(await p.isVisible('#remember'))
 await p.check('#remember');await click('ok')
 assert.equal(JSON.parse(store.profile).approvals.solana.tx,true)
 await click('wallet');await click('edit','solana')
 await p.fill('#endpoint','https://node.test/other');await click('ok')
 assert.deepEqual(JSON.parse(store.profile).approvals,{})
 await click('refresh');await click('approve','solana')
 assert(await p.isVisible('#remember'));await click('close')
 await click('edit','solana');await p.fill('#endpoint','https://node.test');await click('ok')
 await click('refresh');await click('approve','solana')
 await p.check('#remember');await click('ok')
 await click('raw')
 const approvedYaml=await p.inputValue('#yaml')
 await p.fill('#yaml',approvedYaml.replace('美股範例','股票組合'));await click('ok')
 assert(JSON.parse(store.profile).approvals.solana.tx)
 await click('raw')
 await p.fill('#yaml',approvedYaml.replace(mint,'D'.repeat(44)));await click('ok')
 assert.deepEqual(JSON.parse(store.profile).approvals,{})
 await click('raw');await p.fill('#yaml',approvedYaml);await click('ok')
 await click('refresh');await click('approve','solana')
 await p.check('#remember');await click('ok')
 await click('wallet');await click('prices');await click('ok');await p.waitForTimeout(180)
 await click('home')
 await screen('synced')
 assert.equal(await p.locator('.big').textContent(),'$605.00')
 const rpcCount=count('query'),spotCount=count('price')
 await touch('touchStart',90,245)
 await touch('touchMove',175,248)
 await touch('touchMove',200,350)
 await touch('touchEnd')
 await pull(30)
 assert.equal(count('price'),spotCount)
 await pull(112,'pull')
 assert(count('price')>spotCount)
 assert(records.filter(r=>r[0]==='price').slice(spotCount).some(r=>r[1].includes('/simple/price')))
 assert.equal(count('query'),rpcCount)
 assert(!await p.isVisible('#pull'))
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
 await click('import');await click('export');await click('ok');assert.equal(saved,picker)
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
 await p.selectOption('#reuse','0');await click('ok')
 assert.equal(await p.locator('.asset').count(),3)
 await p.setViewportSize({width:400,height:860})
 await click('group','p2');await click('basket','p2');await screen('editor')
 const literal='<img src=x onerror="alert(1)">'
 await p.fill('#basketName',literal);await click('ok')
 assert.equal(await p.locator('img').count(),0)
 assert((await p.locator('body').textContent()).includes(literal))
 await click('group','p2')
 assert.equal(await p.locator('h1').textContent(),literal)
 assert.equal(await p.locator('img').count(),0)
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
 await click('syncAll')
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
 await p.uncheck('#tx');await p.check('#remember');await click('ok')
 await p.locator('[data-chain=solana].waiting').waitFor()
 await p.locator('[data-chain=ethereum].done').waitFor()
 await p.locator('[data-chain=arbitrum].failed').waitFor()
 assert((await p.innerText('#syncLines')).includes('429'))
 assert.equal(hits.sol,1)
 await screen('bulk-wait')
 await p.getByText('更新結果').waitFor({timeout:6500})
 assert.deepEqual(hits,{sol:2,eth:1,arb:1})
 assert.equal(await p.locator('#modal .primary').textContent(),'重試 Arbitrum')
 await screen('bulk-result')
 deny=false
 await click('ok')
 await p.waitForSelector('#modal',{state:'hidden'})
 assert.deepEqual(hits,{sol:2,eth:1,arb:2})
 assert.deepEqual(Object.keys(JSON.parse(store.profile).holdings).sort(),['arbitrum','ethereum','solana'])
 await load()
 await p.setViewportSize({width:320,height:680})
 await screen('bulk-narrow')
 limited=1
 await click('syncAll')
 await p.locator('[data-chain=solana].waiting').waitFor()
 await p.locator('[data-chain=arbitrum].done').waitFor()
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
 await click('ok')
 await p.getByText('更新結果').waitFor()
 assert.equal(await p.locator('#modal .done').count(),3)
 assert((await p.innerText('#modal')).includes('略過 Sei'))
 assert.deepEqual(hits,{sol:5,eth:3,arb:4})
 assert.deepEqual(errors,[])
 console.log('PASS: demo, charts, search, wallet CRUD, file import, YAML roundtrip, cache persistence, themes, touch refresh, scoped consent, bulk sync, 429 countdown, pause and targeted retries, privacy, narrow viewport')
 } catch(e){
    console.log((await p.locator('body').innerText()).slice(-1200))
    if(photo)await p.screenshot({path:path.join(photo,'failed.png')})
    throw e
 } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
