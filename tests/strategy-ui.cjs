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
      let storage='',profile,prices
      const market=[],fundamentals=[]
      let dividendEnabled=false
      await p.exposeFunction('native',async(op,value)=>{
        if(op==='read'&&profile)return JSON.stringify(value==='profile'?profile:prices)
        if(op==='fundamental'){
          fundamentals.push(value)
          if(!dividendEnabled)return '{}'
          const status={rCode:200}
          if(value==='summary:NVDA')return JSON.stringify({status,data:{assetClass:'STOCKS',symbol:'NVDA',
            summaryData:{Exchange:{value:'NASDAQ-GS'},ExDividendDate:{value:'Nov 4, 2026'},AnnualizedDividend:{value:'$4.00'}}}})
          const rows=[11,8,5,2].map(n=>({type:'Cash',currency:'USD',amount:'$1.00',exOrEffDate:n+'/4/2026',
            declarationDate:n+'/2/2026',paymentDate:n+'/10/2026'}))
          return JSON.stringify({status,data:{dividends:{rows},annualizedDividend:'4',
            exDividendDate:rows[0].exOrEffDate,dividendPaymentDate:rows[0].paymentDate}})
        }
        if(op==='price'){
          market.push(value)
          if(value.includes('solana/market_chart/range'))return JSON.stringify({prices:[[prices.entries['USD:solana'].time-7*86400000,110]]})
          const last_updated_at=prices.entries['USD:solana'].time/1000
          return JSON.stringify({'jupiter-exchange-solana':{usd:0.425,last_updated_at},
            'wrapped-btc-wormhole':{usd:92000,last_updated_at}})
        }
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
            if(!window.releasePrice&&op==='price'&&key.includes('jupiter-exchange-solana')){
              await new Promise(resolve=>window.releasePrice=resolve)
            }
            if(op==='price'&&key.includes('wrapped-btc-wormhole')){
              await new Promise(resolve=>window.releaseBtc=resolve)
            }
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
      const usd=p.locator('[data-field="strategy.usd"]')
      assert.equal(await usd.inputValue(),'')
      assert.equal(await p.locator('[data-desk=strategyRefresh]').count(),0)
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
      assert.deepEqual(market,[])
      console.log('PASS',locale,width,'all strategy forms, ladder cap, fixed weekly open, save/delete, partial fill, read-only archive, no network or signing')

      // A personal profile with public USD spots and an approved US watchlist.
      storage=''
      const close=Date.parse('2026-11-27T18:00:00Z'),now=close+3600000,asOf=now-10000
      await p.clock.setFixedTime(new Date(now))
      profile={raw:'fiat: [TWD, USD]\nsolana:\n  addresses: []\n  tokens: {}\n',currency:'TWD',
        holdings:{},costs:{},dates:{},rows:[],sync:{},receipts:{},approvals:{},cooldowns:{},
        online:true,equityApproved:true,equityLive:true,watchlist:{mode:'stock',stock:['stock:NVDA']}}
      prices={entries:{'USD:solana':{time:asOf,spotChecked:asOf,observedAt:asOf,spotSource:'CoinGecko',series:[[asOf,125.5]]}},
        stocks:{NVDA:{time:close,price:210.5,previous:199,closed:true,exchange:'XNAS',series:[[close,210.5]]}}}
      await p.reload()
      await p.locator('nav [data-action=trade]').click()
      await click('section:strategy')
      await click('strategyNew')
      const pair=p.locator('[data-choice="strategy.assetId"]')
      const side=p.locator('[data-choice="strategy.side"]')
      const notice=p.locator('#strategyReference')
      assert.equal(await usd.inputValue(),'125.5')
      assert.match(await notice.innerText(),/CoinGecko/)
      await check('strategy-spot')
      await click('strategyRefresh')
      await notice.getByText(locale==='zh-TW'?/更新失敗/:/Refresh failed/).waitFor()
      assert.equal(await usd.inputValue(),'125.5')
      await fill('amount','50')
      await fill('pct','5')
      await click('strategyPreview')
      await p.getByText('119.225 USD',{exact:true}).waitFor()
      await click('strategySave')
      await p.locator('.strategyCard').waitFor()
      const ref=JSON.parse(storage).entries[0].strategy.conditions.reference
      assert.deepEqual([ref.usd,ref.source,ref.asOf],['125.5','CoinGecko',asOf])
      await click('strategyNew')
      await pair.selectOption({label:'JUP / USDC'})
      await p.waitForFunction(()=>!!window.releasePrice)
      assert.equal(await usd.inputValue(),'')
      await fill('usd','0.4')
      await p.evaluate(()=>window.releasePrice())
      await side.selectOption('sell')
      assert.equal(await usd.inputValue(),'0.4')
      assert.match(await notice.innerText(),locale==='zh-TW'?/手動輸入/:/Manual entry/)
      await select('week')
      assert.equal(await usd.inputValue(),'')
      await select('spot')
      await p.waitForFunction(()=>document.querySelector('[data-field="strategy.usd"]').value==='0.425')
      await pair.selectOption({label:'WBTC / USDC'})
      await p.waitForFunction(()=>!!window.releaseBtc)
      await pair.selectOption('stock:NVDA')
      await p.evaluate(()=>window.releaseBtc())
      assert.equal(await usd.inputValue(),'210.5')
      assert.match(await notice.innerText(),locale==='zh-TW'?/最近收盤價/:/Last close/)
      await fill('pct','5')
      await p.locator('[data-choice="strategy.direction"]').selectOption('below')
      assert.equal(await p.locator('#stockTarget').innerText(),'199.975 USD')
      assert.equal(await p.locator('[data-desk=strategyPreview],[data-desk=strategySave]').count(),0)
      await check('strategy-close')
      await select('cost')
      assert.equal(await usd.inputValue(),'')
      assert.equal(await pair.locator('option[value^="stock:"]').count(),0)
      assert.deepEqual(market.map(url=>new URL(url).searchParams.get('ids')),
        ['solana','jupiter-exchange-solana','jupiter-exchange-solana','wrapped-btc-wormhole'])
      assert.deepEqual(requests,[])
      assert.deepEqual(errors,[])
      console.log('PASS',locale,width,'USD reference, manual override, saved source and timestamp, early close, no stock orders')
      const choose=(key,value)=>p.locator('[data-choice="strategy.'+key+'"]').selectOption(value)
      const result=p.locator('.monitorCard').first()
      await select('valuation')
      assert.equal(await pair.inputValue(),'stock:NVDA')
      await fill('asOf','2026-11-25')
      await fill('values.eps','5')
      await fill('threshold','20')
      await check('valuation-form')
      await click('strategyPreview')
      await result.getByText('100 USD',{exact:true}).waitFor()
      assert.match(await result.innerText(),locale==='zh-TW'?/最近收盤[\s\S]*無法下單/:/Last close[\s\S]*No orders/)
      await check('valuation-preview')
      await click('strategySave')
      await result.getByText('100 USD',{exact:true}).waitFor()
      const fixed=JSON.parse(storage).entries[0],fixedId=fixed.strategy.id
      assert.equal(fixed.strategy.action.type,'notify')
      await p.reload()
      await p.locator('nav [data-action=trade]').click()
      await click('section:strategy')
      await click('strategyRecalculate:'+fixedId)
      await result.getByText('100 USD',{exact:true}).waitFor()
      assert.deepEqual(JSON.parse(storage).entries[0].monitor.current,fixed.monitor.current)
      await click('strategyCopy:'+fixedId)
      await fill('values.eps','6')
      await click('strategyPreview')
      await result.getByText('120 USD',{exact:true}).waitFor()
      await click('return')
      await choose('metric','yield')
      await choose('source','nasdaq')
      await fill('threshold','2')
      await click('strategyPreview')
      await result.getByText('UNKNOWN',{exact:true}).waitFor()
      await check('valuation-unknown')
      await click('return')
      await choose('mode','fixed')
      await click('strategyPreview')
      await result.getByText('UNKNOWN',{exact:true}).waitFor()
      assert.equal(await result.locator('[data-desk=strategySave]').count(),0)
      await click('return')
      await choose('mode','dynamic')
      await click('strategyPreview')
      await click('strategySave')
      await p.locator('.monitorCard').nth(1).waitFor()
      const alertId=JSON.parse(storage).entries[0].strategy.id
      dividendEnabled=true
      await click('strategyRecalculate:'+alertId)
      await result.getByText('200 USD',{exact:true}).waitFor()
      assert.equal(await result.locator('[data-desk^="strategyReview"],[data-desk="connect"]').count(),0)
      await result.locator('summary').click()
      await check('valuation-evidence')
      await click('strategyPause:'+alertId)
      assert.equal(await result.locator('[data-desk^="strategyRecalculate"]').count(),0)
      await click('strategyPause:'+alertId)
      await click('strategyNew')
      await select('rolling')
      await pair.selectOption('stock:NVDA')
      await choose('basis','sessions')
      await fill('window','7')
      await fill('threshold','5')
      await check('rolling-7')
      await click('strategyPreview')
      await result.getByText('UNKNOWN',{exact:true}).waitFor()
      await click('return')
      await pair.selectOption({label:'SOL / USD'})
      await fill('threshold','5')
      await click('strategyPreview')
      await result.getByText('104.5 USD',{exact:true}).waitFor()
      await click('strategySave')
      await p.locator('.monitorCard').nth(2).waitFor()
      const rollingId=JSON.parse(storage).entries[0].strategy.id
      await click('strategyCapture:'+rollingId)
      await fill('amount','20')
      await click('strategyAcceptFixed:'+rollingId)
      await p.getByText('104.5 USD',{exact:true}).waitFor()
      await check('fixed-capture')
      await click('return')
      assert.equal(await p.locator('[data-field="strategy.amount"]').inputValue(),'20')
      await click('strategyAcceptFixed:'+rollingId)
      await click('strategySave')
      await p.locator('.strategyCard').nth(4).waitFor()
      const capture=JSON.parse(storage).entries[0].strategy
      assert.equal(capture.capture.monitorId,rollingId)
      assert.ok(capture.expiresAt<=now+3600000)
      // An ordinary open order and a public rolling observation can only show a diff.
      const state=JSON.parse(storage),plain=structuredClone(state.entries[0])
      delete plain.strategy.capture
      plain.strategy.id='plain'
      plain.strategy.conditions.price='100'
      plain.strategy.walletId='So11111111111111111111111111111111111111112'
      plain.legs=[{state:'open',orderId:'e058f302-8f27-4fdf-843b-be26edc94f16',approvedAt:now,tx:null}]
      plain.syncedAt=now
      state.entries.unshift(plain)
      storage=JSON.stringify(state)
      await click('strategyLoad')
      await click('strategyBounds:plain:'+rollingId)
      await p.getByText('100 → 104.5 USD',{exact:true}).waitFor()
      await p.getByText(locale==='zh-TW'?/僅供預覽/:/Preview only/).waitFor()
      assert.equal(await p.locator('[data-desk^="strategyPermit:"]').count(),0)
      await check('price-edit-blocked')
      await click('return')
      state.entries.find(e=>e.strategy.id===rollingId).monitor.price.usd='104.5'
      storage=JSON.stringify(state)
      await click('strategyLoad')
      await click('strategyBounds:plain:'+rollingId)
      await p.getByText(locale==='zh-TW'?/可能立即觸發/:/may trigger immediately/).waitFor()
      assert.equal(await p.locator('[data-desk^="strategyPermit:"]').count(),0)
      assert.ok(fundamentals.includes('summary:NVDA')&&fundamentals.includes('dividends:NVDA'))
      assert.deepEqual(requests,[])
      assert.deepEqual(errors,[])
      console.log('PASS',locale,width,'valuation save, reopen, reprice, unavailable dividend, refresh, pause, trading-day gap, zero writes and signatures')
      await p.close()
    }
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
