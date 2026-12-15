/* Browser smoke suite. All requests are intercepted, no real wallet data. */
const {chromium}=require('playwright')
const path=require('path'),fs=require('fs'),assert=require('node:assert/strict')
const root=path.join(__dirname,'..')
const text=p=>fs.readFileSync(path.join(root,p),'utf-8')
const store={},records=[]
const owner='A'.repeat(44), mint='M'.repeat(44),sig='B'.repeat(88)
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
 await p.addInitScript(()=>{window.Luma={post:async(id,op,v)=>{
    const data=await window.native(op,v)
    window.receive(id,true,btoa(unescape(encodeURIComponent(data))))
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
 await load()
 await screen('home')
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
 picker=text('examples/config.yml')
 await click('import')
 assert.equal(JSON.parse(store.profile).raw,picker)
 await screen('wallet')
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
 await click('wallet');await click('prices');await click('ok');await p.waitForTimeout(180)
 await click('home')
 await screen('synced')
 assert.equal(await p.locator('.big').textContent(),'$605.00')
 await click('wallet');await click('edit','solana')
 await p.fill('#addresses',owner+'\n'+'C'.repeat(44));await click('ok');await click('ok')
 const updated=JSON.parse(store.profile)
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
 assert.deepEqual(errors,[])
 console.log('PASS: demo, charts, search, wallet CRUD, file import, YAML roundtrip, cache persistence, retries, privacy, narrow viewport')
 } catch(e){
    console.log((await p.locator('body').innerText()).slice(-1200))
    if(photo)await p.screenshot({path:path.join(photo,'failed.png')})
    throw e
 } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
