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
  let current='en',logos=false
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
    window.Luma={appearance:()=>'light',language:()=>localStorage.snapshot||'{}',post:async(id,op,key)=>{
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
  await click('logoSettings')
  assert.equal(requests.length,0)
  await click('ok')
  assert(logos)
  await page.evaluate(async()=>{
    const {mark}=await import('/icons.js')
    const container=document.createElement('div')
    container.id='lazy'
    container.style.marginTop='2500px'
    container.innerHTML=mark('DOGE')+mark('DOGE')
    document.body.appendChild(container)
  })
  await page.waitForTimeout(140)
  assert.equal(requests.length,1)
  await page.locator('#lazy').scrollIntoViewIfNeeded()
  await page.waitForFunction(()=>document.querySelectorAll('#lazy img').length===2,null,{timeout:4000})
  assert.equal(requests.length,2)
  await click('languages')
  await page.locator('[data-action=setLanguage][data-id=es]').click()
  assert.equal(requests.length,2)
  await click('ok')
  assert.equal(current,'es')
  assert.deepEqual(errors,[])
  console.log('PASS language download, consent, viewport lazy loading, deduplication')
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
