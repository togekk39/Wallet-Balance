// Exercise real screen renders with a local logo pack and simulated stock ticks.
const {chromium}=require('playwright')
const assert=require('node:assert/strict'),path=require('node:path')
const {tickers}=require('../app/src/main/assets/stock-mints.json')
const origin='https://appassets.androidplatform.net'
async function run(){
  const {index}=await import('../app/src/main/assets/vendor/marks.js')
  const x=tickers.AMD.xstocks,on=tickers.AMD.ondo,apple=tickers.AAPL.xstocks
  const raw=`fiat: [USD]
include_spl: true
solana:
  addresses: [${'A'.repeat(44)}]
  portfolio:
    name: Tech
    tokens:
      ${x}: {symbol: AMDx, coingecko: amd-xstock, target_pct: 25}
      ${on}: {symbol: AMDon, coingecko: amd-ondo-tokenized-stock, target_pct: 25}
      ${apple}: {symbol: AAPLx, coingecko: apple-xstock, target_pct: 50}
`
  const profile={raw,holdings:{solana:{[x]:1,[on]:1,[apple]:1}},currency:'USD',rows:[],dates:{},sync:{},
    receipts:{},costs:{},approvals:{},cooldowns:{},solanaAuto:false,online:true,
    chainQuotes:true,stockView:true,equityLive:true,equityApproved:true,watchlist:{mode:'stock',stock:['stock:AMD','stock:AAPL']}}
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM})
  try{
    const page=await browser.newPage({viewport:{width:400,height:1000},isMobile:true,hasTouch:true,reducedMotion:'reduce'})
    page.setDefaultTimeout(5000)
    const errors=[],packs=[]
    page.on('pageerror',e=>errors.push(e.message))
    const assets=route=>{
      const url=new URL(route.request().url())
      assert.equal(url.origin,origin)
      return route.fulfill({path:path.join(__dirname,'../app/src/main/assets',url.pathname)})
    }
    await page.route('**/*',assets)
    let saved=''
    const routes=await require('./route-service.cjs')(browser,assets,(op,key)=>{
      if(op==='stockRoutes'){if(key)saved=key;return saved}
      if(op==='stockTokenRoute')return '999500'
      return JSON.stringify(key==='AMD'?[{symbol:'AMDx',mint:x,issuer:'xStocks',price:100,liquidity:1000}]:[])
    },errors)
    await page.exposeFunction('routes',routes)
    await page.exposeFunction('readPack',name=>{
      packs.push(name)
      assert.equal(name,'marks-'+index['S-AMD'])
      return require('../packs/'+name+'.json')
    })
    await page.addInitScript(({profile,x})=>{
      window.Luma={
        language:()=>JSON.stringify({logos:true}),appearance:()=>'light',
        streamStocks(token,symbols){
          window.subscription=symbols?{token,codes:JSON.parse(symbols)}:null
          return true
        },
        async post(id,op,key){
          const result=op==='read'&&key==='profile'?JSON.stringify(profile):
            op==='logos'?JSON.stringify(await window.readPack(key)):
            op.startsWith('quoteRoutes')?await window.routes(op,key):op==='price'?'{}':''
          window.receive(id,true,btoa(unescape(encodeURIComponent(result))))
        }
      }
    },{profile,x})
    const click=action=>page.locator('[data-action="'+action+'"]').first().click()
    async function tick(price,selector,value=price){
      await page.waitForFunction(()=>{
        const detail=['equity','watch'].includes(document.querySelector('#main').dataset.page)
        return window.subscription?.codes.includes('AMD')&&window.subscription.codes.length===(detail?1:2)
      })
      await page.evaluate(price=>{
        const {token,codes}=window.subscription
        window.onStockEvent(token,'ticks',0,codes.map(code=>({
          code,price:code==='AMD'?price:250,previous:100,time:Date.now()
        })))
      },price)
      await page.locator(selector).filter({hasText:'$'+value+'.00'}).first().waitFor()
    }
    async function check(count,price,selector,value){
      await page.waitForFunction(count=>document.querySelectorAll('#main .mark img').length===count,count)
      const intact=await page.evaluateHandle(()=>{
        const row=img=>img.closest('[data-id]')?.dataset.id
        const images=[...document.querySelectorAll('#main .mark img')].map(img=>[img,row(img)])
        return ()=>images.every(([img,id])=>img.isConnected&&img.complete&&img.naturalWidth>0&&row(img)===id)
      })
      await tick(price,selector,value)
      assert(await intact.evaluate(check=>check()),'lost or misplaced logo on '+await page.getAttribute('#main','data-page'))
      await intact.dispose()
    }
    const reveal=el=>el.scrollIntoView({block:'center'})
    async function checkDetail(price){
      // The header, tradable token and two issuer balances share the AMD art.
      await page.locator('.stockToken').evaluate(reveal)
      await page.locator('.stockToken img').waitFor()
      await page.locator('.asset').last().evaluate(reveal)
      await check(4,price,'#reading')
      assert.deepEqual((await page.locator('.asset .mark i').allTextContents()).sort(),['on','x','x'])
    }
    await page.goto(origin+'/index.html')
    await tick(100,'.big',450)
    // A change in market value reverses the order. Both original images must
    // follow their stock, including the bundled AAPL and the lazy AMD logo.
    const first=()=>page.locator('#topHoldings .asset').first().getAttribute('data-id')
    assert.equal(await first(),'equity:AAPL')
    await check(2,140,'.big',530)
    assert.equal(await first(),'equity:AMD')
    await click('holdings')
    await check(2,141,'.equity .right')
    await page.fill('#search','AMD')
    await check(1,142,'.equity .right')
    await click('pie')
    await click('group')
    await page.locator('.weightRow').first().evaluate(reveal)
    await check(2,143,'.weightRow .right')
    await page.locator('.weightRow').filter({hasText:'AMD'}).click()
    await checkDetail(144)
    await click('market')
    await check(2,145,'.quoteRow .right')
    await page.locator('.quoteRow[data-id="stock:AMD"]').click()
    await checkDetail(146)
    assert.equal(packs.length,1)
    assert.deepEqual(errors,[])
    console.log('PASS live logos across home, holdings, search, group, equity, watchlist and detail')
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
