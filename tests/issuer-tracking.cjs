// Same-share allocations in the offline Android tracking UI.
const {chromium}=require('playwright')
const path=require('node:path'),assert=require('node:assert/strict')
const {tickers,tokenOnly}=require('../app/src/main/assets/stock-mints.json')
const origin='https://appassets.androidplatform.net'
async function run(){
  const {parseConfig}=await import('../app/src/main/assets/config.js')
  const x=tickers.NVDA.xstocks,on=tickers.NVDA.ondo,apple=tickers.AAPL.xstocks
  const saro=tickers.SARO.xstocks,mtu=tokenOnly.find(([s])=>s==='MTX.DEx')[1]
  const raw=`fiat: [USD]
include_spl: true
solana:
  addresses: [${'A'.repeat(44)}]
  portfolio:
    - name: 科技股
      tokens:
        ${x}: {symbol: NVDAx, coingecko: nvidia-xstock, target_pct: 40}
        ${on}: {symbol: NVDAon, coingecko: nvidia-ondo-tokenized-stock, target_pct: 60, shares_per_token: 0.5}
        ${apple}: {symbol: AAPLx, coingecko: apple-xstock, target_pct: 30}
    - name: 另一組
      tokens:
        ${x}: {symbol: NVDAx, coingecko: nvidia-xstock, target_pct: 100}
`
  const profile={raw,holdings:{solana:{[x]:2,[on]:1,[apple]:1}},currency:'USD',rows:[],dates:{},sync:{},
    receipts:{},costs:{},approvals:{},cooldowns:{},solanaAuto:false,online:false}
  const time=Date.now()
  const quote=price=>({time,series:[[time-86400000,price],[time,price]]})
  const prices={entries:{'USD:nvidia-xstock':quote(25),'USD:nvidia-ondo-tokenized-stock':quote(20),'USD:apple-xstock':quote(30)}}
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM})
  try{
    const p=await browser.newPage({viewport:{width:320,height:760},isMobile:true,hasTouch:true,locale:'zh-TW',reducedMotion:'reduce'})
    const errors=[]
    p.setDefaultTimeout(4000)
    p.on('pageerror',e=>errors.push(e.message))
    await p.route('**/*',route=>{
      const url=new URL(route.request().url())
      assert.equal(url.origin,origin)
      return route.fulfill({path:path.join(__dirname,'../app/src/main/assets',url.pathname)})
    })
    await p.addInitScript(({profile,prices})=>{
      if(location.search==='?empty'){
        profile.holdings.solana={}
        profile.raw=profile.raw.replace('target_pct: 40','target_pct: 70').replace('target_pct: 60','target_pct: 70')
        prices.entries['USD:nvidia-xstock'].change=10
        prices.entries['USD:nvidia-ondo-tokenized-stock'].change=2
        prices.entries['USD:apple-xstock'].change=0
      }
      if(location.search==='?routed'){
        profile.online=profile.chainQuotes=true
        profile.watchlist={mode:'token',stock:[],token:[]}
      }
      window.saved=profile
      window.requests=[]
      window.Luma={appearance:()=>'light',post(id,op,k){
        if(op==='profile')window.saved=JSON.parse(k)
        if(op==='allow'||op==='price'||op==='tradeRequest')window.requests.push([op,k])
        const result=op==='read'&&k==='profile'?JSON.stringify(window.saved):op==='read'&&k==='prices'?JSON.stringify(prices):
          op==='price'?JSON.stringify({[new URL(k).searchParams.get('ids')]:{usdPrice:123.45}}):''
        window.receive(id,true,btoa(unescape(encodeURIComponent(result))))
      }}
    },{profile,prices})
    const click=(action,id)=>p.locator('[data-action="'+action+'"]'+(id===undefined?'':'[data-id="'+id+'"]')).first().click()
    const config=async()=>parseConfig(await p.evaluate(()=>window.saved.raw)).solana.portfolios
    const shot=async name=>{
      assert(await p.evaluate(()=>document.documentElement.scrollWidth===innerWidth))
      if(process.env.SCREENS)await p.screenshot({path:path.join(process.env.SCREENS,name+'.png'),fullPage:true})
    }
    await p.goto(origin+'/index.html?empty')
    await click('pie')
    const firstGroup=p.locator('.portfolioRow[data-id="p0"]')
    assert.match(await firstGroup.innerText(),/2 項資產[\s\S]*≈ \+4\.20%/)
    await click('group','p0')
    assert.equal(await p.locator('.weightRow').count(),2)
    assert.deepEqual((await p.locator('.issuerHolding .pos').allTextContents()).sort(),['+10.00%','+2.00%'])
    await click('back')
    await click('eye')
    assert.doesNotMatch(await firstGroup.innerText(),/≈/)
    await click('group','p0')
    assert.equal(await p.locator('.issuerHolding .pos').count(),0)
    await p.goto(origin+'/index.html')
    await click('pie')
    await click('group','p0')
    assert.equal(await p.locator('.weightRow').count(),2)
    assert.equal(await p.locator('.allocationRing circle').count(),2)
    assert.equal(await p.locator('.issuerHolding').count(),2)
    assert.match(await p.locator('.weightRow').first().innerText(),/NVDA[\s\S]*70\.00% \/ —/)
    await click('openSlice','issuers:NVDA')
    assert.equal(await p.locator('#modal .issuerHolding').count(),2)
    await click('close')
    await click('asset','solana:'+on)
    await click('back')
    await click('viewMode','stock')
    assert.equal(await p.locator('.equity.weightRow').count(),2)
    assert.equal(await p.locator('.equity.weightRow .stockTokenBadge').count(),0)
    assert.equal(await p.locator('.legend .stockTokenBadge').count(),0)
    assert.match(await p.innerText('#main'),/NVDA · 同一檔股票的目標比重不同/)
    await click('viewMode','token')
    assert.equal(await p.locator('#main .stockTokenBadge').count(),0)
    await click('basket','p0')
    assert.equal(await p.locator('.weight').count(),2)
    const weight=p.locator('.weight').first()
    assert.equal(await weight.inputValue(),'')
    assert.match(await p.innerText('.ruleWarning:not([hidden])'),/40%.*60%/)
    await click('ok')
    await p.locator('#error:visible').waitFor()
    assert.equal(await p.evaluate(()=>window.saved.raw),raw)
    await weight.fill('70')
    await shot('issuer-editor')
    await click('ok')
    let groups=await config()
    assert.deepEqual([groups[0].tokens[x].target_pct,groups[0].tokens[on].target_pct,groups[1].tokens[x].target_pct],[70,70,100])
    assert.equal(groups[0].tokens[on].shares_per_token,0.5)
    await click('group','p0')
    assert.match(await p.locator('.weightRow').first().innerText(),/70\.00% \/ 70\.00%/)
    await shot('issuer-positions')
    await click('viewMode','stock')
    assert.match(await p.locator('.equity.weightRow').first().innerText(),/\/ 70\.00%/)
    assert.doesNotMatch(await p.innerText('#main'),/共用比重/)
    await click('basket','p0')
    await weight.fill('55.5')
    await p.locator('.rule .iconbtn').first().click()
    assert.equal(await weight.inputValue(),'55.5')
    await p.fill('#basketSearch','NVDAx')
    await p.locator('.basketResult[value="'+x+'"]').click()
    assert.equal(await p.locator('.weight').count(),2)
    assert.equal(await weight.inputValue(),'55.5')
    await p.locator('.ruleTarget button').click()
    assert(await weight.evaluate(el=>document.activeElement===el))
    await click('ok')
    groups=await config()
    assert.deepEqual([groups[0].tokens[x].target_pct,groups[0].tokens[on].target_pct,groups[1].tokens[x].target_pct],[55.5,55.5,100])
    await click('wallet')
    await click('tokens')
    await p.locator('.tokenRow').filter({hasText:'NVDAon'}).first().click()
    assert.equal(await p.inputValue('#target_pct'),'55.5')
    await p.fill('#target_pct','52')
    await click('ok')
    groups=await config()
    assert.deepEqual([groups[0].tokens[x].target_pct,groups[0].tokens[on].target_pct,groups[1].tokens[x].target_pct],[52,52,100])
    await click('market')
    for(const [symbol,mint] of [['SAROx',saro],['MTX.DEx',mtu]]){
      await p.fill('#search',symbol)
      await click('watch','solana:'+mint)
      assert((await p.innerText('#main')).includes(mint))
      assert.doesNotMatch(await p.innerText('#main'),/CoinGecko ID|undefined/)
      assert.equal(await p.locator('#main [data-action="routePrices"]').count(),1)
      await click('watchChoose','solana:'+mint)
      await p.locator('#destinations input').check()
      await p.waitForFunction(id=>saved.watchlist.lists[0].token.includes(id),'solana:'+mint)
      await click('close')
      await click('back')
    }
    assert.equal(await p.evaluate(()=>saved.raw.includes('SAROx')),false)
    await click('pie')
    await click('basket','')
    await p.fill('#basketName','Aero')
    for(const [symbol,mint] of [['sarox',saro],['MTX.DE',mtu]]){
      await p.fill('#basketSearch',symbol)
      await p.locator('.basketResult[value="'+mint+'"]').click()
    }
    await click('ok')
    const aero=(await config()).at(-1).tokens
    assert.deepEqual(aero,{[saro]:{symbol:'SAROx',coingecko:''},[mtu]:{symbol:'MTX.DEx',coingecko:''}})
    assert.deepEqual(await p.evaluate(()=>requests.filter(([op])=>op!=='allow')),[])

    // No address grant on typing, even with chain pricing on. Only a selected
    // public mint may reach Jupiter and it leaves the grant on return.
    await p.goto(origin+'/index.html?routed')
    await click('market')
    await p.fill('#search','mtx.dex')
    const grant=async()=>p.evaluate(()=>JSON.parse(requests.findLast(([op])=>op==='allow')[1]).assets.map(a=>a.assetId))
    assert(!(await grant()).includes(mtu))
    await click('watch','solana:'+mtu)
    await p.getByText('$123.45',{exact:true}).first().waitFor()
    assert((await grant()).includes(mtu)&&!(await grant()).includes(saro))
    assert.deepEqual(await p.evaluate(()=>requests.filter(([op,url])=>op==='price'&&url.includes('jup.ag'))),
      [['price','https://api.jup.ag/price/v3?ids='+mtu]])
    await click('back')
    assert(!(await grant()).includes(mtu))
    assert.deepEqual(errors,[])
    console.log('PASS: shared stock targets, scoped edits, offline xStock search and per-mint Jupiter grants')
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
