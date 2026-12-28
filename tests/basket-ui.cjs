// Portfolio transfer between simulated Android installations, without a wallet or network.
const path=require('node:path'),assert=require('node:assert/strict')
const {chromium}=require('playwright')
const origin='https://appassets.androidplatform.net'

async function run(){
  const {mints}=await import('../app/src/main/assets/trade-core.js')
  const owner='A'.repeat(44)
  const raw=`fiat: [USD]
include_spl: true
solana:
  addresses: [${owner}]
  portfolio:
    name: 科技股
    tokens:
      ${mints[5].id}: {symbol: NVDAx, coingecko: nvidia-xstock, target_pct: 60}
      ${mints[6].id}: {symbol: NVDAon, coingecko: nvidia-ondo-tokenized-stock, target_pct: 60}
      ${mints[7].id}: {symbol: AAPLx, coingecko: apple-xstock, target_pct: 40}
      ${mints[1].id}: {symbol: USDC, coingecko: usd-coin}
`
  const profile={raw,holdings:{solana:{[mints[5].id]:999}},currency:'USD',rows:[],dates:{},sync:{},
    receipts:{},costs:{},approvals:{},cooldowns:{},solanaAuto:false,online:false}
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM})
  try{
    const context=await browser.newContext({viewport:{width:320,height:780},isMobile:true,hasTouch:true,locale:'en-US',reducedMotion:'reduce'})
    const p=await context.newPage()
    const errors=[]
    context.setDefaultTimeout(5000)
    context.on('weberror',error=>errors.push(error.error().message))
    await context.route('**/*',route=>{
      const url=new URL(route.request().url())
      if(url.origin===origin)return route.fulfill({path:path.join(__dirname,'../app/src/main/assets',url.pathname)})
      errors.push(url.hostname)
      return route.abort()
    })
    // The simulated vault survives WebView reloads. Keep it outside the page,
    // as the Android WebView cannot use DOM storage.
    let vault={profile:JSON.stringify(profile)},denyWrite=false
    const english=require('../app/src/main/assets/strings.json')
    await p.exposeFunction('native',async(op,key)=>{
      if(op==='read')return vault[key]||''
      if(op==='baskets'){
        if(denyWrite)return null
        vault.baskets=key
      }
      if(op==='language')return JSON.stringify({mode:key,current:key,system:'zh-TW',text:key==='en'?english:{}})
      if(['walletOptions','tradeRequest','mwa'].includes(op))errors.push(op)
      return ''
    })
    await p.addInitScript(()=>{
      for(const key of ['localStorage','sessionStorage'])Object.defineProperty(window,key,{value:null})
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}})
      window.Luma={appearance:()=>'oled',async post(id,op,k){
        const result=await window.native(op,k)
        window.receive(id,result!==null,btoa(unescape(encodeURIComponent(result??'denied'))))
      }}
    })
    const button=id=>p.locator('[data-desk="'+id+'"]').first()
    const click=id=>button(id).click()
    const input=id=>p.locator('[data-field="'+id+'"]')
    const tab=name=>p.locator('nav [data-action="'+name+'"]').click()
    const language=async code=>{
      await tab('wallet')
      await p.locator('[data-action=languages]').click()
      await p.locator('[data-action=setLanguage][data-id="'+code+'"]').click()
      await p.locator('#modal').waitFor({state:'hidden'})
      assert.equal(await p.getAttribute('html','lang'),code)
      await tab('trade')
      await button('basketLibrary').waitFor()
    }
    const shot=async name=>{
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
      if(!process.env.SCREENS)return
      // Keep the fixed Android navigation below all issuer and budget rows.
      const viewport=p.viewportSize()
      await p.setViewportSize({...viewport,height:await p.evaluate(()=>document.documentElement.scrollHeight)})
      await p.screenshot({path:path.join(process.env.SCREENS,name+'.png')})
      await p.setViewportSize(viewport)
    }
    await p.goto(origin+'/index.html')
    await tab('pie')
    await p.locator('[data-action=group][data-id=p0]').first().click()
    await p.locator('[data-action=tradeGroup]').click()
    await button('basketMode:invest').waitFor()
    assert.equal(await button('basketLibrary').textContent(),'科技股')
    assert.equal(await p.locator('.basketWeight').count(),2)
    assert.match(await p.innerText('.desk'),/已略過 USDC/)
    assert.equal(await p.locator('.issuerPick').count(),2)
    await click('basketLibrary')
    await click('basketTracked:0')
    const issuerAction=id=>p.locator('.issuerPick[data-desk$="'+id+'"]')
    await issuerAction(mints[6].id).click()
    assert.equal(await issuerAction(mints[6].id).getAttribute('aria-pressed'),'true')
    await input('basketAmount').fill('125.50')
    assert.deepEqual((await p.locator('.basketShareValue').allTextContents()).sort(),['50.2 USDC','75.3 USDC'])
    await shot('basket-tracked')
    await input('weight:0').fill('101')
    assert.match(await p.innerText('#basketHint'),/100%/)
    await click('basketShare')
    await p.locator('.deskError').waitFor()
    assert.equal(await p.evaluate(()=>window.copied),undefined)
    await click('basketEqual')
    await click('basketShare')
    await click('basketCopy')
    const text=await p.evaluate(()=>window.copied)
    assert(text.startsWith('Luma/2 ')&&!text.includes(owner)&&!text.includes('125.50')&&!text.includes('999'))
    assert.deepEqual(Object.keys(JSON.parse(text.slice(7))).sort(),['name','rows'])
    assert.equal(vault.baskets,undefined)

    // A fresh installation has neither the sender's tracking data nor a grant.
    vault={}
    await p.reload()
    await language('en')
    assert.equal(await button('basketLibrary').textContent(),'Sample portfolio')
    await click('basketLibrary')
    await click('basketPaste')
    await input('basketPaste').fill(text)
    await click('basketRead')
    assert.match(await p.innerText('.desk'),new RegExp(mints[5].id))
    assert.match(await p.innerText('.desk'),new RegExp(mints[6].id))
    await click('return')
    assert.equal(vault.baskets,undefined)
    assert.equal(await input('basketPaste').inputValue(),text)
    await click('basketRead')
    await click('basketImport')
    assert.equal(vault.baskets,undefined)
    assert.equal(await issuerAction(mints[6].id).getAttribute('aria-pressed'),'true')
    assert.equal(await input('basketAmount').inputValue(),'')
    await click('pick:basket')
    for(const symbol of ['SAROx','MTX.DEx']){
      await input('search').fill(symbol)
      assert.equal(await p.locator('.deskOption b').innerText(),symbol)
      assert.match(await p.innerText('#tokenResults'),/xStocks/)
    }
    await input('search').fill('NVDA')
    assert.equal(await p.locator('.deskOption').count(),1)
    assert.match(await p.innerText('#tokenResults'),/Backpack Securities/)
    await click('choose:0')
    assert.equal(await p.locator('.issuerPick').count(),3)
    assert.equal(await p.locator('.basketWeight').count(),2)
    await p.locator('.issuerRemove[data-desk$="'+mints[5].id+'"]').click()
    assert.equal(await p.locator('.issuerPick').count(),2)
    assert.equal(await p.innerText('#basketRing'),'100%')
    await click('pick:basket')
    await input('search').fill('USDC')
    assert.equal(await p.locator('.deskOption').count(),0)
    await input('search').fill('SOL')
    await click('choose:0')
    await click('basketEqual')
    assert.equal(await p.innerText('#basketRing'),'100%')
    await click('basketSave')
    await input('basketName').fill('Long term')
    denyWrite=true
    await click('basketStore')
    await p.locator('.deskError').waitFor()
    assert.equal(vault.baskets,undefined)
    denyWrite=false
    await click('basketStore')
    await p.locator('.deskNotice').waitFor()
    const saved=JSON.parse(vault.baskets)
    assert.equal(saved.length,1)
    assert.equal(saved[0].name,'Long term')
    assert.deepEqual(Object.keys(saved[0]).sort(),['name','rows'])
    await p.reload()
    await tab('trade')
    await click('basketLibrary')
    await click('basketLoad:0')
    assert.equal(await button('basketLibrary').textContent(),'Long term')
    assert.equal(await issuerAction(mints[6].id).getAttribute('aria-pressed'),'true')
    assert.equal(await issuerAction(mints[5].id).count(),0)
    assert.equal(await p.locator('.basketWeight').count(),3)
    await click('basketMode:dca')
    await input('basketAmount').fill('20')
    assert.match(await p.innerText('#basketHint'),/10 USDC/)
    await input('basketAmount').fill('150')
    assert.match(await p.innerText('#basketHint'),/600 USDC/)
    await language('en')
    assert.equal(await input('basketAmount').inputValue(),'150')
    assert.match(await p.innerText('#basketHint'),/Total budget 600 USDC/)
    await shot('basket-small-en')
    await p.setViewportSize({width:393,height:880})
    await language('zh-TW')
    assert.match(await p.innerText('#basketHint'),/全期預算 600 USDC/)
    await click('basketPeriod:1440')
    assert.equal(await input('basketAmount').inputValue(),'150')
    await shot('basket-schedule')
    await p.locator('.issuerRemove[data-desk$="'+mints[6].id+'"]').click()
    assert.equal(await p.locator('.issuerPick').count(),0)
    assert.equal(await p.innerText('#basketRing'),'100%')
    await click('basketLibrary')
    await click('basketDelete:0')
    await click('basketErase')
    await button('basketNew').waitFor()
    assert.equal(await button('basketLoad:0').count(),0)
    await click('basketNew')
    assert.equal(await p.locator('.basketWeight').count(),0)
    assert.equal(vault.baskets,'[]')
    assert.deepEqual(errors,[])
    console.log('PASS: portfolio targets from Android, offline split, transfer and mint checks, narrow screens, local saves, DCA settings and deletion')
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
