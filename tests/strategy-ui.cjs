// Both locales exercise the bundled WebView without DOM storage or a live provider.
const path=require('node:path'),assert=require('node:assert/strict')
const {chromium}=require('playwright')
const origin='https://appassets.androidplatform.net'
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM})
  try{
    for(const [locale,width] of [['zh-TW',393],['en',320]]){
      const p=await browser.newPage({viewport:{width,height:852},isMobile:true,hasTouch:true,locale,reducedMotion:'reduce'})
      const errors=[],requests=[]
      p.setDefaultTimeout(5000)
      p.on('pageerror',e=>errors.push(e.message))
      await p.route('**/*',route=>{
        const url=new URL(route.request().url())
        if(url.origin===origin)return route.fulfill({path:path.join(__dirname,'../app/src/main/assets',url.pathname)})
        errors.push(url.hostname)
        return route.abort()
      })
      let storage=''
      await p.exposeFunction('native',async(op,value)=>{
        if(op==='strategies'){
          if(!value)return storage
          storage=value
          return 'ok'
        }
        if(['tradeRequest','walletOptions','mwa'].includes(op))requests.push(op)
        return ''
      })
      await p.addInitScript(locale=>{
        window.Luma={language:()=>JSON.stringify({mode:locale,current:locale}),appearance:()=>'light',
          async post(id,op,key){
            const reply=await window.native(op,key)
            window.receive(id,true,btoa(unescape(encodeURIComponent(reply))))
          }}
      },locale)
      const click=id=>p.locator('[data-desk="'+id+'"]').first().click()
      const fill=(key,text)=>p.locator('[data-field="strategy.'+key+'"]').fill(text)
      const select=value=>p.locator('[data-choice="strategy.template"]').selectOption(value)
      const check=async name=>{
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0,name)
        if(locale==='zh-TW'&&process.env.SCREENS){
          await p.evaluate(()=>window.scrollTo(0,0))
          await p.screenshot({path:path.join(process.env.SCREENS,name+'.png')})
        }
      }
      await p.goto(origin+'/index.html')
      await p.locator('nav [data-action=trade]').click()
      await click('section:strategy')
      await p.locator('[data-desk=strategyNew]').waitFor()
      await check('strategy-list')
      const status=p.locator('.strategySignals')
      await status.locator('summary').click()
      assert.match(await status.innerText(),locale==='zh-TW'?/資料不足[\s\S]*未知/:/No verified data[\s\S]*Unknown/)
      assert.equal(await status.locator('button,input').count(),0)
      await check('strategy-alerts')
      await click('strategyNew')
      for(const template of ['week','month','cost','trail','oco','otoco','dca','price','ladder']){
        await select(template)
        await check('strategy-'+template)
      }
      await select('dcaBand')
      await fill('usd','100')
      await fill('min','-5')
      await fill('max','10')
      await fill('amount','100')
      await click('strategyPreview')
      await p.getByText('95 – 110',{exact:true}).waitFor()
      await check('strategy-dca-band')
      await click('return')
      await select('ladder')
      await fill('price.0','95')
      await fill('price.1','85')
      await fill('amount.0','25')
      await fill('amount.1','35')
      await fill('amount','55')
      await click('strategyPreview')
      await p.locator('.deskError').waitFor()
      assert.equal(storage,'')
      await fill('amount','60')
      await click('strategyPreview')
      await p.getByText('85 USD',{exact:true}).waitFor()
      await check('strategy-ladder-preview')
      await click('return')
      await select('week')
      await fill('amount','50')
      await fill('usd','100')
      await fill('pct','5')
      await click('strategyPreview')
      await p.getByText('95 USD',{exact:true}).waitFor()
      await check('strategy-week-preview')
      await click('strategySave')
      await p.locator('.strategyCard').waitFor()
      await check('strategy-saved')
      const saved=JSON.parse(storage),entry=saved.entries[0],id=entry.strategy.id
      await click('strategyRemove:'+id)
      await p.locator('.strategyCard').waitFor({state:'detached'})
      assert.equal(JSON.parse(storage).entries.length,0)
      const limits=p.locator('details.deskCard:not(.strategySignals) summary')
      await limits.click()
      const availability=await p.locator('details.deskCard:not(.strategySignals)').innerText()
      assert.match(availability,/FDV/)
      assert.match(availability,locale==='zh-TW'?/昨日收盤/:/previous close/)
      assert.match(availability,locale==='zh-TW'?/一次性網格/:/one-time grids/)
      await check('strategy-limits')
      // Local encrypted-store fixture after an explicit status refresh.
      const at=entry.strategy.createdAt
      entry.strategy.walletId='So11111111111111111111111111111111111111112'
      entry.syncedAt=at
      const detail={initial:'50000000',remaining:'25000000',price:95,rounds:null,next:null,expiring:false,
        events:[{type:'fill',state:'success',at,round:null,tx:'3'.repeat(88)}]}
      entry.legs=[{state:'partial',orderId:'e058f302-8f27-4fdf-843b-be26edc94f16',approvedAt:at,tx:null,detail}]
      storage=JSON.stringify(saved)
      await click('strategyLoad')
      await p.getByText(locale==='zh-TW'?'#1 · 部分成交':'#1 · Partial',{exact:true}).waitFor()
      assert.equal(await p.locator('[data-desk^="strategyArchive:"]').count(),0)
      await check('strategy-partial')
      entry.legs[0].state='filled'
      detail.remaining='0'
      storage=JSON.stringify(saved)
      await click('strategyLoad')
      await click('strategyArchive:'+id)
      await p.locator('.strategyArchive > summary').click()
      assert.equal(await p.locator('.strategyArchive button').count(),0)
      assert.equal(JSON.parse(storage).entries.length,0)
      assert.equal(JSON.parse(storage).archived[0].legs[0].orderId,entry.legs[0].orderId)
      await check('strategy-archived')
      assert.deepEqual(errors,[])
      assert.deepEqual(requests,[])
      console.log('PASS',locale,width,'all strategy forms, ladder cap, fixed weekly open, save/delete, partial fill, read-only archive, no network or signing')
      await p.close()
    }
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
