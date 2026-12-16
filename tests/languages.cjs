// Render the shipped dictionaries with a local-only bridge. No RPC or network.
const {chromium}=require('playwright')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const root=path.join(__dirname,'..'),dir=path.join(root,'app/src/main/assets')
const origin='https://appassets.androidplatform.net'
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'))
async function run(){
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM})
 try{
  const page=await browser.newPage({viewport:{width:360,height:800},isMobile:true,hasTouch:true,reducedMotion:'reduce'})
  const errors=[],requests=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    assert.equal(url.origin,origin)
    return route.fulfill({path:path.join(dir,url.pathname)})
  })
  const languageFiles=fs.readdirSync(path.join(root,'packs')).filter(f=>f.startsWith('lang-'))
  const dict={en:read(path.join(dir,'strings.json')),'zh-TW':{}}
  for(const file of languageFiles)dict[file.slice(5,-5)]=read(path.join(root,'packs',file))
  let current='en',logos=true
  await page.exposeFunction('requestPack',(op,id)=>{
    requests.push([op,id])
    if(op==='logos'){
      assert(logos&&/^marks-\d+$/.test(id))
      return JSON.stringify(read(path.join(root,'packs',id+'.json')))
    }
    if(op==='logoAccess')logos=id==='yes'
    if(op==='language')current=id
    return ''
  })
  await page.addInitScript(()=>{
    window.Luma={launchSync:()=>'start',takeLaunchHint:()=>true,appearance:()=>'light',language:()=>localStorage.snapshot||'{}',post:async(id,op,key)=>{
      const response=['logos','logoAccess','language'].includes(op)?await window.requestPack(op,key):''
      window.receive(id,true,btoa(unescape(encodeURIComponent(response))))
    }}
  })
  async function show(code){
    const snapshot=JSON.stringify({mode:code,current:code,text:dict[code],system:'es',logos})
    await page.evaluate(value=>localStorage.snapshot=value,snapshot)
    await page.reload()
    await page.waitForSelector('nav button',{timeout:4500})
  }
  const click=action=>page.locator('[data-action="'+action+'"]').first().click({timeout:4000})
  await page.goto(origin+'/index.html')
  for(const code of Object.keys(dict)){
    await show(code)
    assert(await page.isVisible('.launchHint'))
    assert.equal(await page.locator('nav button').first().innerText(),dict[code]['總覽']||'總覽')
    assert.equal(await page.getAttribute('html','dir'),code==='ar'?'rtl':'ltr')
    for(const tab of ['home','market','pie','wallet']){
      if(tab!=='home')await click(tab)
      const width=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
      assert.equal(width,0,code+' '+tab)
      if(process.env.SCREENS && ['en','es-419','ja','ar','de'].includes(code)&&['wallet','home'].includes(tab))
        await page.screenshot({path:path.join(process.env.SCREENS,code+tab+'.png')})
    }
    await click('languages')
    assert.equal(await page.locator('.localeRow.chosen').count(),1)
    console.log('PASS',code)
  }
  assert.deepEqual(requests,[])
  await show('en')
  await click('wallet')
  assert.match(await page.innerText('[data-action=logoSettings]'),/Download on demand/)
  await page.evaluate(async()=>{
    const {mark}=await import('/icons.js')
    const container=document.createElement('div')
    container.id='lazy'
    container.style.cssText='display:flex;gap:18px;justify-content:center;margin:2500px 0 280px;padding:16px'
    const item=issuer=>({symbol:issuer==='Ondo'?'COSTon':'COSTx',instrument:{issuer,ticker:'COST'}})
    container.innerHTML=mark(item('Ondo'))+mark(item('xStocks'))+mark({symbol:'COST',equity:true})
    document.body.appendChild(container)
  })
  await page.waitForTimeout(140)
  assert.equal(requests.length,0)
  await page.locator('#lazy').scrollIntoViewIfNeeded()
  await page.waitForFunction(()=>document.querySelectorAll('#lazy img').length===3,null,{timeout:4000})
  assert.equal(requests.length,1)
  assert.equal(requests[0][0],'logos')
  assert.equal(new Set(await page.locator('#lazy img').evaluateAll(imgs=>imgs.map(i=>i.src))).size,1)
  assert.deepEqual(await page.locator('#lazy i').allTextContents(),['on','x'])
  if(process.env.SCREENS)await page.locator('#lazy').screenshot({path:path.join(process.env.SCREENS,'stockmarks.png')})
  await click('logoSettings')
  await click('ok')
  assert(!logos)
  await show('en')
  await click('wallet')
  assert.match(await page.innerText('[data-action=logoSettings]'),/Local logos only/)
  await page.evaluate(async()=>{
    const {mark}=await import('/icons.js')
    document.body.insertAdjacentHTML('afterbegin','<div id="disabled">'+mark('DOGE')+'</div>')
  })
  await page.waitForTimeout(150)
  assert.equal(await page.locator('#disabled img').count(),0)
  await click('languages')
  await page.locator('[data-action=setLanguage][data-id=es]').click()
  assert.equal(requests.length,2)
  await click('ok')
  assert.equal(current,'es')
  assert.deepEqual(errors,[])
  console.log('PASS language consent, default lazy logos, shared stock artwork, badges, opt-out')
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
