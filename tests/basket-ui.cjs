// Android portfolio → explicit, allocation-only transfer → OneKey browser.
const path=require('node:path'),assert=require('node:assert/strict')
const {chromium}=require('playwright')
const origin='https://appassets.androidplatform.net'
const site='https://togekk39.github.io/Wallet-Balance/'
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
    const p=await browser.newPage({viewport:{width:320,height:780},isMobile:true,hasTouch:true,locale:'en-US',reducedMotion:'reduce'})
    const errors=[]
    p.setDefaultTimeout(5000)
    p.on('pageerror',err=>errors.push(err.message))
    await p.route('**/*',route=>{
      const url=new URL(route.request().url())
      if(url.origin===origin)return route.fulfill({path:path.join(__dirname,'../app/src/main/assets',url.pathname)})
      if(url.href.startsWith(site))return route.fulfill({path:path.join(__dirname,'../build/onekey',url.pathname.slice(new URL(site).pathname.length)||'index.html')})
      errors.push(url.hostname)
      return route.abort()
    })
    await p.addInitScript(({profile,origin})=>{
      if(location.origin!==origin)return
      Object.defineProperty(window,'localStorage',{value:null})
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}})
      window.Luma={appearance:()=>'light',post(id,op,k){
        if(op==='tradeRequest'||op==='mwa')throw Error('Unexpected wallet or trade operation')
        const result=op==='read'&&k==='profile'?JSON.stringify(profile):''
        window.receive(id,true,btoa(unescape(encodeURIComponent(result))))
      }}
    },{profile,origin})
    const button=id=>p.locator('[data-desk="'+id+'"]').first()
    const click=id=>button(id).click()
    const input=id=>p.locator('[data-field="'+id+'"]')
    const assertFits=async()=>assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
    const shot=async name=>{
      await assertFits()
      if(process.env.SCREENS)await p.screenshot({path:path.join(process.env.SCREENS,name+'.png'),fullPage:true})
    }
    await p.goto(origin+'/index.html')
    await p.locator('nav [data-action=pie]').click()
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
    await p.goto(site)
    await button('basketLibrary').waitFor()
    assert.equal(await button('basketLibrary').textContent(),'Sample portfolio')
    await click('basketLibrary')
    await click('basketPaste')
    await input('basketPaste').fill(text)
    await click('basketRead')
    assert.match(await p.innerText('.desk'),new RegExp(mints[5].id))
    assert.match(await p.innerText('.desk'),new RegExp(mints[6].id))
    await click('basketImport')
    assert.equal(await issuerAction(mints[6].id).getAttribute('aria-pressed'),'true')
    assert.equal(await input('basketAmount').inputValue(),'')
    await click('pick:basket')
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
    await click('basketStore')
    await p.locator('.deskNotice').waitFor()
    await p.reload()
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
    await p.evaluate(()=>document.documentElement.dataset.theme='dark')
    await shot('basket-small-en')
    await p.setViewportSize({width:393,height:880})
    await p.locator('#lang').click()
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
    assert.deepEqual(errors,[])
    console.log('PASS: portfolio targets from Android, offline split, transfer and mint checks, narrow screens, local saves, DCA settings and deletion')
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
