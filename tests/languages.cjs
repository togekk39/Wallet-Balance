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
  const {index}=await import('../app/src/main/assets/vendor/marks.js')
  const dict={en:read(path.join(dir,'strings.json')),'zh-TW':{}}
  for(const file of languageFiles)dict[file.slice(5,-5)]=read(path.join(root,'packs',file))
  let current='en',logos=true,failPack=false
  const cached=new Set()
  const selection=mode=>{
    const code=mode==='system'?'es':mode
    return JSON.stringify({mode,current:code,text:dict[code],system:'es',logos,cached:[...cached]})
  }
  await page.exposeFunction('requestPack',(op,id)=>{
    requests.push([op,id])
    if(op==='logos'){
      assert(logos&&/^marks-\d+$/.test(id))
      return JSON.stringify(read(path.join(root,'packs',id+'.json')))
    }
    if(op==='logoAccess')logos=id==='yes'
    if(op==='language'){
      if(failPack)return null
      current=id
      if(!['system','zh-TW','en'].includes(id))cached.add('lang-'+id)
      return selection(id)
    }
    return ''
  })
  await page.addInitScript(()=>{
    window.Luma={takeLauncherStart:()=>true,launchSync:()=>true,launchQuotes:()=>true,returnQuotes:()=>false,
      takeLaunchHint:()=>true,appearance:()=>'light',language:()=>localStorage.snapshot||'{}',post:async(id,op,key)=>{
      const response=['logos','logoAccess','language'].includes(op)?await window.requestPack(op,key):''
      if(op==='language'&&response)localStorage.snapshot=response
      window.receive(id,response!==null,btoa(unescape(encodeURIComponent(response??'pack-unavailable'))))
    }}
  })
  async function show(code){
    const snapshot=selection(code)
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
      if(tab==='market'){
        await page.locator('[data-action=viewMode][data-id=stock]').click()
        await page.waitForSelector('.quoteSwitch')
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0,code+' watchlist prices')
        await page.fill('#search','VTI')
        assert(await page.isVisible('[data-action=watch][data-id="stock:VTI"]'))
        await page.locator('[data-action=watchChoose][data-id="stock:VTI"]').click()
        assert(await page.locator('.destinations').evaluate(sheet=>sheet.scrollWidth<=sheet.clientWidth),code+' destinations')
        await click('close')
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0,code+' market search')
        await click('clearQuery')
        assert.deepEqual(requests,[],code+' searching must not download logo packs')
        await page.locator('.watchRow [data-action=watch][data-id="stock:NVDA"]').click()
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0,code+' stock detail')
        await page.locator('header [data-action=watchChoose]').click()
        assert(await page.isChecked('.destination input:enabled'),code+' stock already added')
        await page.uncheck('.destination input')
        await page.waitForSelector('header [data-action=watchChoose][aria-pressed=false]')
        assert(await page.isHidden('.destinations .primary'),code+' no confirmation step')
        assert(await page.locator('.destinations').evaluate(sheet=>sheet.scrollWidth<=sheet.clientWidth),code+' removal')
        await page.check('.destination input')
        await page.waitForSelector('header [data-action=watchChoose][aria-pressed=true]')
        await page.locator('#createDestination').click()
        assert(await page.locator('.destinations .body').evaluate(body=>body.scrollWidth<=body.clientWidth),code+' create list')
        await click('close')
        await click('back')
        await click('watchLists')
        const fits=()=>page.locator('.sheet').evaluate(sheet=>sheet.scrollWidth<=sheet.clientWidth&&
          sheet.querySelector('.body').scrollWidth<=sheet.querySelector('.body').clientWidth)
        assert(await fits(),code+' lists')
        await click('watchNew')
        assert(await fits(),code+' new list')
        await click('close')
        assert.deepEqual(requests,[])
        assert.equal(await page.locator('.watchTools [data-action=watchAdd]').innerText(),dict[code]['編輯']||'編輯',code+' edit')
        await click('watchAdd')
        // AMD is the only visible suggestion outside the bundled logo set.
        await page.waitForSelector('[data-action=watch][data-id="stock:AMD"] img')
        assert.deepEqual(requests.splice(0),[['logos','marks-'+index['S-AMD']]])
        const direct=page.locator('[data-action=watchChoose][data-id="stock:AMD"]')
        assert(await page.isVisible('h1 small'),code+' destination name')
        await direct.click()
        await page.waitForSelector('[data-action=watchChoose][data-id="stock:AMD"][aria-pressed=true]')
        assert(await page.isHidden('#modal'),code+' direct addition')
        assert(await direct.isEnabled(),code+' check can remove')
        await direct.click()
        await page.waitForSelector('[data-action=watchChoose][data-id="stock:AMD"][aria-pressed=false]')
        assert(await page.isHidden('#modal'),code+' direct removal')
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0,code+' add stock')
        await click('watchBatch')
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0,code+' browse')
        await click('back')
        await page.locator('.watchRow .asset').first().press('Shift+F10')
        assert(await page.isVisible('.editBar'))
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0,code+' reorder')
        await click('watchCancel')
        await page.locator('[data-action=watch][data-id="stock:NVDA"]').click()
        assert.equal(await page.locator('.orderBook tbody tr').count(),5)
        assert(await page.locator('.orderBook').evaluate(el=>el.scrollWidth<=el.clientWidth),code+' order book')
        await click('newsSettings')
        assert(await fits(),code+' stock news consent')
        assert.match(await page.innerText('#modal'),/Google/)
        await click('close')
        await click('back')
        await page.locator('[data-action=viewMode][data-id=token]').click()
        await click('watchAdd')
        assert(await page.isVisible('h1 small'),code+' token destination name')
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0,code+' edit tokens')
        const token=page.locator('[data-action=watchChoose]').first()
        assert.equal(await token.getAttribute('aria-pressed'),'true',code+' listed tokens first')
        assert.equal(await token.getAttribute('aria-haspopup'),null,code+' direct token editing')
        await click('back')
      }
      if(process.env.SCREENS && ['en','es-419','ja','ar','de'].includes(code)&&['wallet','home'].includes(tab))
        await page.screenshot({path:path.join(process.env.SCREENS,code+tab+'.png')})
    }
    assert.equal(await page.locator('.launchSetting[role=switch]').count(),3)
    assert.equal(await page.getAttribute('.launchQuotes','aria-checked'),'true')
    assert.equal(await page.getAttribute('.returnQuotes','aria-checked'),'false')
    if(code==='en'){
      assert.match(await page.innerText('.launchQuotes'),/Refresh prices at startup/)
      assert.match(await page.innerText('.returnQuotes'),/Refresh prices on return or unlock/)
    }
    const walletFits=async action=>{
      const fits=await page.locator('.walletForm').evaluate(sheet=>[sheet,sheet.querySelector('.body')]
        .every(el=>el.scrollWidth<=el.clientWidth))
      assert(fits,code+' '+action)
    }
    await click('add')
    await page.fill('#newAddress','A'.repeat(44))
    await walletFits('add')
    await click('ok')
    await page.waitForSelector('[data-action=edit]')
    for(const action of ['edit','editToken','fiat']){
      await click(action)
      await page.locator('.walletForm details').evaluateAll(items=>items.forEach(el=>el.open=true))
      await walletFits(action)
      await click('close')
    }
    await click('walletGroups')
    await page.fill('#basketSearch','NVDA')
    await page.locator('.basketResult').first().click()
    await page.locator('.ruleInfo').click()
    await walletFits('portfolio search')
    await click('close')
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
  const choose=code=>page.locator('[data-action=setLanguage][data-id="'+code+'"]').tap()
  const applied=async mode=>{
    const locale=mode==='system'?'es':mode
    await page.waitForSelector('#modal',{state:'hidden',timeout:3000})
    assert.equal(await page.getAttribute('html','lang'),locale)
    assert.equal(await page.getAttribute('html','dir'),locale==='ar'?'rtl':'ltr')
    assert.equal(await page.getAttribute('#main','data-page'),'wallet')
    assert.equal(await page.innerText('nav button.selected'),dict[locale].錢包||'錢包')
    assert.equal(current,mode)
    await click('languages')
    assert.equal(await page.getAttribute('.localeRow.chosen','data-id'),mode)
    await click('close')
  }
  // Android may block document navigation. A change must update this page.
  await page.evaluate(()=>{window.initialDocument=true})
  await click('ok')
  await applied('es')
  await click('languages')
  await choose('zh-TW')
  await applied('zh-TW')
  await click('languages')
  await choose('en')
  await applied('en')
  await click('languages')
  await choose('es')
  await applied('es')
  await click('languages')
  await choose('system')
  await applied('system')
  await click('languages')
  await choose('ar')
  failPack=true
  await click('ok')
  await page.waitForSelector('#error:not([hidden])',{timeout:3500})
  assert.equal(current,'system')
  assert.equal(await page.getAttribute('html','lang'),'es')
  failPack=false
  await click('ok')
  await applied('ar')
  assert(await page.evaluate(()=>window.initialDocument))
  await page.reload()
  await click('wallet')
  await applied('ar')
  await click('languages')
  await choose('en')
  await applied('en')
  await click('home')
  assert.match(await page.innerText('.periods'),/All/)
  assert.deepEqual(errors,[])
  console.log('PASS live language changes, explicit vs system, offline reuse, failure, retry and relaunch')
  console.log('PASS language consent, default lazy logos, shared stock artwork, badges, opt-out')
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
