// Exercise the bundled Android UI, its MWA bridge and trade requests entirely offline.
const {chromium}=require('playwright')
const {EventEmitter,once}=require('node:events')
const path=require('node:path'),assert=require('node:assert/strict')
const dir=path.join(__dirname,'../app/src/main/assets')
const origin='https://appassets.androidplatform.net'
async function run(){
  const {base58,base64,ed25519,getTransactionDecoder,getProgramDerivedAddress}=await import('../app/src/main/assets/vendor/protocol.js')
  const {SOL,mints}=await import('../app/src/main/assets/trade-core.js')
  const {permissionScope}=await import('../app/src/main/assets/sync.js')
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM})
  try{
    const p=await browser.newPage({viewport:{width:393,height:880},isMobile:true,hasTouch:true,reducedMotion:'reduce',locale:'zh-TW'})
    p.setDefaultTimeout(14000)
    const errors=[],calls=[]
    let broadcasts=0,edits=0,clears=0,download=false,pending
    let approval='wait',trustReply='cancel'
    const options={salmon:'mwa',salmonFingerprint:'',gem:'installed',salmonTest:'missing',salmonTestFingerprint:'',
      salmonCommunity:'missing',salmonCommunityFingerprint:''},launches=[]
    const fingerprint='ab09'.repeat(16),pinRequests=[],trustRequests=[]
    const certificates={salmon:fingerprint,salmonTest:'6f28'.repeat(16),salmonCommunity:'ba10'.repeat(16)}
    p.on('pageerror',e=>errors.push(e.message))
    await p.routeWebSocket('**/*',ws=>{errors.push('unexpected socket');ws.close()})
    await p.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url())
      if(url.origin===origin)return route.fulfill({path:path.join(dir,url.pathname)})
      errors.push('unexpected network request: '+url.hostname)
      return route.abort()
    })
    const secret=new Uint8Array(32).fill(7)
    const publicKey=ed25519.getPublicKey(secret)
    const owner=base58.encode(publicKey)
    const endpoint='https://node.test/'
    const raw=`include_spl: true
solana:
  addresses: [${owner}]
  endpoint: ${endpoint}
osmosis:
  addresses: [osmo1${'x'.repeat(38)}]
`
    const profile={raw,holdings:{},rows:[],dates:{},sync:{},costs:{},approvals:{},online:false}
    const scope=permissionScope({include_spl:true,solana:{addresses:[owner]}},'solana',endpoint,false)
    const syncs=[],worker=new EventEmitter()
    const fillId=i=>base58.encode(new Uint8Array(64).fill(i))
    let personal=false,finishSync,failSwap=false,checks=0
    const waitForSync=async count=>{
      if(!finishSync)await once(worker,'watch',{signal:AbortSignal.timeout(14000)})
      assert.equal(syncs.length,count)
    }
    const completeSync=async count=>{
      await waitForSync(count)
      finishSync()
    }
    const grant={chain:'solana:mainnet',account:base64.encode(publicKey),versions:[0,'legacy'],messages:true}
    // Exercise v0 swaps and legacy deposit transactions through the same MWA session.
    const swapTx=n=>base64.encode(new Uint8Array([1,...new Uint8Array(64),128,1,0,1,2,...publicKey,
      ...base58.decode('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'),...new Uint8Array(32).fill(n),1,1,1,0,5,2,32,161,7,0,0]))
    const id='124182b5-c000-45a8-b74e-3e1d6fca9bfa'
    // One WBTC = 100 USDC, one JUP = 1 USDC. Both pairs exchange 1:1 in
    // atomic units. Keep signed trades separate from indicative quotes.
    const [,usdc,,jup,wbtc,nvda,nvdaOn]=mints
    const balances=new Map([[usdc.id,500000000n],[wbtc.id,100000000n],[jup.id,20000000n]])
    const fills=[],deposits=[],signatures=[]
    let retryingSaved=false,skippedStore='',strategyStore='',strategyOrders=0,testingStrategy=false
    let swap,extraApproval=false,simulationError,rfq,rfqSerial=0,reviewMinimum,swapSerial=0,staleBlock=false
    const missingRoutes=new Set()
    const notices=[]
    let retry,pauseRead,holdSignatures=false,missingWalletOrders=0,failSkippedWrite=false
    const spl='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
    globalThis.isSecureContext=true // Solana Kit browser build, for the Node fixture only
    const [source]=await getProgramDerivedAddress({programAddress:'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
      seeds:[owner,spl,usdc.id].map(k=>base58.decode(k))})
    const deposit=base58.encode(new Uint8Array(32).fill(27))
    const keys=[owner,source,deposit,usdc.id,spl].flatMap(k=>[...base58.decode(k)])
    const transfer=new Uint8Array(10)
    transfer[0]=12 // SPL TransferChecked for the 4 × 25 USDC DCA leg
    new DataView(transfer.buffer).setBigUint64(1,100000000n,true)
    transfer[9]=usdc.d
    const depositTx=base64.encode(new Uint8Array([1,...new Uint8Array(64),1,0,2,5,...keys,
      ...new Uint8Array(32),1,4,4,1,3,2,0,10,...transfer]))
    const depositSignature=base58.encode(new Uint8Array(64).fill(15))
    const mock=({service,path:route,body,patch,token})=>{
      calls.push(route)
      const b=body&&JSON.parse(body)
      if(service==='solana'){
        if(rfq&&b.method==='getFeeForMessage')return {id:1,result:{value:rfq.fee}}
        if(rfq&&b.method==='getAccountInfo'&&b.params[0]===nvda.id)return {id:1,result:{value:rfq.mintData}}
        if(b.method==='simulateTransaction'){
          assert.equal(b.params[1].sigVerify,false)
          assert.equal(b.params[1].innerInstructions,true)
          const balance=(mint,amount)=>({owner,mint,uiTokenAmount:{amount}})
          assert.equal(b.params[0],swap.transaction)
          if(staleBlock){staleBlock=false;return {id:1,result:{value:{err:'BlockhashNotFound'}}}}
          if(simulationError)return {id:1,result:{value:simulationError}}
          if(rfq)return {id:1,result:{value:rfq.simulation()}}
          const instructions=[{type:'transfer',info:{source,destination:deposit,authority:owner,amount:swap.inAmount}}]
          if(extraApproval)instructions.push({type:'approve',info:{owner,delegate:deposit}})
          return {id:1,result:{value:{err:null,preBalances:[12000],postBalances:[7000],
            preTokenBalances:[balance(swap.inputMint,swap.inAmount)],postTokenBalances:[balance(swap.outputMint,swap.outAmount)],
            innerInstructions:[{index:0,instructions:[{programId:spl,parsed:{type:'batch',info:{instructions}}}]}]}}}
        }
        if(b.method==='getSignatureStatuses'){
          assert.deepEqual(b.params[0],[depositSignature])
          return {id:1,result:{value:[{confirmationStatus:++checks===1?'processed':'finalized',slot:98770,err:null}]}}
        }
        const mint=b.method==='getTokenAccountsByOwner'?b.params[1].mint:b.params[0]
        const decimals=mints.find(a=>a.id===mint)?.d
        const extensions=[nvda.id,nvdaOn.id].includes(mint)?[{extension:'scaledUiAmountConfig',
          state:{multiplier:'1.0019773541283725',newMultiplier:'1.0019773541283725',newMultiplierEffectiveTimestamp:1}}]:[]
        const value=b.method==='getAccountInfo'?{owner:extensions.length?'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb':spl,
          data:{parsed:{type:'mint',info:{isInitialized:true,decimals,extensions}}}}:
          b.method==='getTokenAccountsByOwner'?[{account:{data:{parsed:{info:{owner,state:'initialized',mint,tokenAmount:{amount:String(balances.get(mint)),decimals}}}}}}]:5000
        return {result:{value},id:1}
      }
      if(route.startsWith('/swap/v2/order?')){
        const q=new URL(route,origin).searchParams
        const inputMint=q.get('inputMint'),outputMint=q.get('outputMint'),inAmount=q.get('amount')
        if(q.has('taker')&&missingWalletOrders>0){
          missingWalletOrders--
          throw Error('quote-unavailable')
        }
        if(missingRoutes.has(outputMint))return {errorCode:'NO_ROUTES_FOUND'}
        if(outputMint===nvda.id){
          assert.equal(inputMint,usdc.id)
          assert.equal(inAmount,'150000000')
        }else{
          assert(balances.has(inputMint)&&balances.has(outputMint))
          assert.notEqual(inputMint===usdc.id,outputMint===usdc.id)
        }
        // NVDAx and NVDAon have different precisions and prices (120 vs 100 USDC).
        const amount=BigInt(inAmount)
        const outAmount=String(inputMint===nvda.id?amount*6n/5n:outputMint===nvda.id?amount*5n/6n:
          inputMint===nvdaOn.id?amount/10n:outputMint===nvdaOn.id?amount*10n:amount)
        const slippageBps=outputMint===nvda.id?0:50
        const quote={swapMode:'ExactIn',inputMint,outputMint,inAmount,outAmount,
          otherAmountThreshold:String(BigInt(outAmount)*BigInt(10000-slippageBps)/10000n),slippageBps,router:'metis'}
        if(reviewMinimum){
          if(!q.has('taker'))return {...quote,router:'jupiterz'}
          quote.outAmount=quote.otherAmountThreshold=reviewMinimum
        }
        if(!q.has('taker'))return quote
        assert.equal(q.get('taker'),owner)
        if(rfq){
          if(q.get('excludeRouters')==='jupiterz')return {errorCode:'NO_ROUTES_FOUND'}
          swap=rfq.quote(++rfqSerial)
          return swap
        }
        swap={...quote,taker:owner,transaction:swapTx(++swapSerial),requestId:'local-'+swapSerial}
        return swap
      }
      if(route==='/swap/v2/execute'){
        if(retryingSaved)assert.equal(JSON.parse(skippedStore).entries[0].locked,true)
        assert.notEqual(b.signedTransaction,swap.transaction)
        assert.equal(b.requestId,swap.requestId)
        if(rfq){
          const signed=getTransactionDecoder().decode(base64.decode(b.signedTransaction))
          assert.deepEqual(signed.messageBytes,getTransactionDecoder().decode(base64.decode(swap.transaction)).messageBytes)
          assert(ed25519.verify(signed.signatures[owner],signed.messageBytes,publicKey))
          assert.equal(signed.signatures[rfq.maker],null)
        }
        broadcasts++
        if(failSwap)return {status:'Failed',signature:'failed-transaction'}
        if(swap.outputMint!==nvda.id){
          const {inputMint,outputMint,inAmount,outAmount}=swap
          fills.push([inputMint,outputMint,inAmount])
          balances.set(inputMint,balances.get(inputMint)-BigInt(inAmount))
          balances.set(outputMint,balances.get(outputMint)+BigInt(outAmount))
          return {status:'Success',signature:fillId(fills.length)}
        }
        return {status:'Success',signature:fillId(9),slot:'98765'}
      }
      if(route==='/trigger/v2/auth/challenge')return {type:'message',challenge:'Sign this message to authenticate with Jupiter that you are the owner of '+owner+'.\n\nThis challenge expires at '+new Date(Date.now()+120000).toISOString()+' with the nonce of '+id+'.'}
      if(route==='/trigger/v2/auth/verify')return {accessToken:'example-jupiter-access-token',refreshToken:'refresh',expiresAt:new Date(Date.now()+120000).toISOString()}
      if(route==='/trigger/v2/auth/logout')return {}
      if(route.startsWith('/trigger/v2/orders/history/dca?'))return {orders:[],pagination:{total:0}}
      if(route==='/trigger/v2/vault')return {userPubkey:owner,vaultPubkey:mints[2].id}
      if(testingStrategy&&route==='/trigger/v2/deposit/craft'){
        assert.equal(b.orderType,'price')
        assert.equal(b.orderSubType,'single')
        assert.equal(b.amount,'100000000')
        assert.equal(b.inputMint,usdc.id)
        assert.equal(b.outputMint,wbtc.id)
        return {transaction:depositTx,inputTokenAccount:deposit,requestId:id,tokenDecimals:6,
          amount:b.amount,mint:b.inputMint,receiverAddress:mints[2].id}
      }
      if(testingStrategy&&route==='/trigger/v2/orders/price'){
        assert.equal(b.triggerPriceUsd,95)
        assert.equal(b.triggerCondition,'below')
        assert.equal(b.inputAmount,'100000000')
        assert.equal(b.expiresAt,JSON.parse(strategyStore).entries[0].strategy.expiresAt)
        assert.equal(JSON.parse(strategyStore).entries[0].legs[0].state,'submitting')
        assert.notEqual(b.depositSignedTx,depositTx)
        strategyOrders++
        return {id,txSignature:depositSignature,depositConfirmed:false}
      }
      if(route==='/trigger/v2/deposit/craft'){
        assert.equal(token,'example-jupiter-access-token')
        assert.equal(b.orderType,'dca')
        assert.equal(b.inputMint,usdc.id)
        assert.equal(b.amount,'100000000')
        return {transaction:depositTx,inputTokenAccount:deposit,requestId:id,tokenDecimals:6,
          amount:b.amount,mint:b.inputMint,receiverAddress:mints[2].id}
      }
      if(route==='/trigger/v2/orders/dca'){
        assert.equal(token,'example-jupiter-access-token')
        assert.equal(b.orderType,'time_based')
        assert.equal(b.userPubkey,owner)
        assert.equal(b.depositRequestId,id)
        assert.notEqual(b.depositSignedTx,depositTx)
        deposits.push([b.inputMint,b.outputMint,b.inputAmount,b.orderCount,b.intervalSeconds])
        if(deposits.length===2)return {status:'Success',signature:depositSignature}
        return {id,txSignature:depositSignature,depositConfirmed:false}
      }
      if(route.startsWith('/trigger/v2/orders/history?'))return {orders:[{id,userPubkey:owner,orderState:'open',orderType:'single',
        triggerCondition:'below',inputMint:mints[1].id,outputMint:mints[5].id,triggerMint:mints[5].id,
        triggerPriceUsd:115.50,initialInputAmount:'150000000',remainingInputAmount:'150000000'}]}
      if(route==='/trigger/v2/orders/price/'+id){
        assert(patch&&token==='example-jupiter-access-token'&&b.triggerPriceUsd===110)
        edits++
        return {id}
      }
      throw Error('unexpected service call: '+route)
    }
    const charts=[]
    await p.exposeFunction('native',async(op,value)=>{
      if(op==='price'&&value.includes('/chart/NVDA?')){
        charts.push(value)
        const time=Math.floor(Date.now()/1000)
        return JSON.stringify({chart:{result:[{meta:{symbol:'NVDA',regularMarketPrice:107,regularMarketTime:time,
          instrumentType:'EQUITY',currency:'USD',exchangeDataDelayedBy:15},
          timestamp:[time-3600],indicators:{quote:[{close:[106]}]}}]}})
      }
      if(op==='skippedOrders'){
        if(!value)return skippedStore
        if(failSkippedWrite)return 'failed'
        assert(!/accessToken|refreshToken|transaction|signature|requestId|routePlan|example-jupiter/.test(value))
        assert.equal(JSON.parse(value).revision,(skippedStore?JSON.parse(skippedStore).revision:0)+1)
        skippedStore=value
        return 'ok'
      }
      if(op==='strategies'){
        if(!value)return strategyStore
        assert(!/accessToken|refreshToken|example-jupiter|depositSignedTx/.test(value))
        assert.equal(JSON.parse(value).revision,(strategyStore?JSON.parse(strategyStore).revision:0)+1)
        strategyStore=value
        return 'ok'
      }
      if(op==='read'&&value==='profile'&&personal)return JSON.stringify(profile)
      if(op==='profile'&&personal){
        assert(!finishSync,'a trade must not overwrite an active sync')
        Object.assign(profile,JSON.parse(value))
        return ''
      }
      if(op==='syncStart'){
        const plan=JSON.parse(value)
        syncs.push(plan)
        assert.equal(plan.all,false)
        assert.equal(plan.automatic,true)
        assert.deepEqual(plan.jobs.map(j=>j.chain),['solana'])
        const [job]=plan.jobs
        assert.equal(job.scope,scope)
        assert.equal(job.tx,profile.approvals.solana.tx)
        assert(!value.includes(fillId(9))&&!value.includes(fillId(1)))
        const id=String(syncs.length)
        return JSON.stringify({id,plan:value,token:id})
      }
      if(op==='syncWatch'&&value){
        assert(!finishSync)
        return new Promise(resolve=>{
          finishSync=()=>{
            finishSync=null
            const plan=syncs.at(-1)
            plan.jobs[0].phase='done'
            profile.holdings.solana={'@native':12.345}
            resolve(JSON.stringify({id:value,plan:JSON.stringify(plan),finished:true}))
          }
          worker.emit('watch')
        })
      }
      if(op==='walletOptions')return JSON.stringify(options)
      if(op==='salmonTrust'){
        // Android owns the confirmation dialog. Only the selected wallet ID
        // goes in, and a successful decision makes its saved pin visible.
        assert(Object.hasOwn(certificates,value))
        trustRequests.push(value)
        if(trustReply==='cancel')return 'cancel'
        if(trustReply!=='trusted')throw Error(trustReply)
        options[value+'Fingerprint']=certificates[value]
        options[value]='mwa'
        return 'trusted'
      }
      if(op==='salmonPin'){
        const pin=JSON.parse(value)
        pinRequests.push(pin)
        const {wallet,fingerprint}=pin
        assert(Object.hasOwn(certificates,wallet))
        if(fingerprint&&fingerprint!==certificates[wallet])throw Error('wallet-unavailable')
        options[wallet+'Fingerprint']=fingerprint
        options[wallet]=fingerprint?'mwa':'unverified'
        return ''
      }
      if(op==='gemDownload'||op==='salmonDownload'){download=op;assert.equal(value,'');return ''}
      if(op==='mwa'){
        const {wallet,method,account,data}=JSON.parse(value)
        assert.equal(options[wallet],'mwa')
        launches.push(wallet+'.'+method)
        if(method==='probe'){
          assert.deepEqual(JSON.parse(value),{wallet:'salmonTest',method:'probe'})
          return JSON.stringify({account:grant.account,chain:'solana:devnet'})
        }
        if(method==='connect'){
          assert.equal(account,undefined)
          assert.equal(data,undefined)
          if(approval==='wait')await new Promise(resolve=>pending=resolve)
          if(approval==='reject')throw Error('rejected')
          return JSON.stringify(grant)
        }
        assert.equal(wallet,'salmon')
        assert.equal(account,grant.account)
        const bytes=base64.decode(data)
        signatures.push(method)
        if(method==='message'){
          assert.match(new TextDecoder().decode(bytes),/^Sign this message to authenticate with Jupiter/)
          return JSON.stringify({...grant,signature:base64.encode(ed25519.sign(bytes,secret))})
        }
        assert.equal(method,'transaction')
        if(holdSignatures)await new Promise((resolve,reject)=>worker.emit('signature',{approve:resolve,reject:()=>reject(Error('rejected'))}))
        assert(data===swap?.transaction||data===depositTx)
        const tx=getTransactionDecoder().decode(bytes)
        const slot=Object.keys(tx.signatures).indexOf(owner)
        assert(slot>=0)
        bytes.set(ed25519.sign(tx.messageBytes,secret),1+64*slot)
        return JSON.stringify({...grant,transaction:base64.encode(bytes)})
      }
      if(op==='mwaClear'){clears++;pending?.();pending=null;return ''}
      if(op==='tradeConfig'){if(value)assert(!('project' in JSON.parse(value)));return JSON.stringify({hasKey:true})}
      if(op==='tradeRetryStart'){
        retry=JSON.parse(value)
        assert.deepEqual(Object.keys(retry),['id'])
        return 'ok'
      }
      if(op==='tradeRetrySuccess'){
        const alert=JSON.parse(value)
        if(alert.id!==undefined)assert.equal(alert.id,retry.id)
        assert.deepEqual(Object.keys(alert),alert.id?['id','stage']:['stage'])
        assert(['quote','review'].includes(alert.stage))
        notices.push(alert.stage)
        return 'ok'
      }
      if(op==='tradeRetryStop'){
        const stop=JSON.parse(value)
        assert.equal(stop.id,retry.id)
        retry=stop
        return 'ok'
      }
      if(op==='tradeRequest'){
        const args=JSON.parse(value)
        if(pauseRead?.(args)){
          pauseRead=null
          await new Promise(resolve=>worker.emit('waiting',resolve))
        }
        return JSON.stringify(mock(args))
      }
      return ''
    })
    await p.addInitScript(()=>{
      if(location.host!=='appassets.androidplatform.net')return
      // Match the app's WebView, which disables DOM storage.
      for(const k of ['localStorage','sessionStorage'])Object.defineProperty(window,k,{value:null})
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}})
      window.tradeStreams=[]
      window.Luma={appearance:()=>'light',streamStocks(token,raw){
        window.tradeStreams.push({token,codes:raw?JSON.parse(raw):[]})
        return true
      },post:async(i,op,v)=>{
        try{const s=await window.native(op,v);window.receive(i,true,btoa(unescape(encodeURIComponent(s))))}
        catch(err){
          if(err.message==='quote-unavailable')return window.receive(i,false,btoa(err.message),400)
          if(!['rejected','wallet-unavailable','changed'].includes(err.message))throw err
          window.receive(i,false,btoa(err.message))
        }finally{if(op==='salmonTrust')window.trustDone=true}
      }}
    })
    const desk=id=>p.locator('[data-desk="'+id+'"]').first()
    const click=id=>desk(id).click()
    const type=(k,text)=>p.locator('[data-field="'+k+'"]').fill(text)
    const stock=p.locator('.desk .tradeStock')
    const gapButton=stock.locator('[data-action=tradeGap]')
    const threshold=p.locator('#tradeGap')
    const saveGap=async()=>{
      await p.locator('#modal [data-action=ok]').click()
      await threshold.waitFor({state:'hidden'})
    }
    const pushStock=async price=>{
      await p.waitForFunction(()=>window.tradeStreams.at(-1)?.codes.includes('NVDA'))
      await p.evaluate(price=>{
        const {token}=window.tradeStreams.at(-1)
        window.onStockEvent(token,'ticks',0,[{code:'NVDA',time:Date.now(),price}])
      },price)
    }
    const trust=async(id,wallet,answer)=>{
      const index=trustRequests.length,launchCount=launches.length,pinCount=pinRequests.length
      trustReply=answer
      await p.evaluate(()=>{window.trustDone=false})
      await click(id)
      await p.waitForFunction(()=>window.trustDone)
      assert.deepEqual(trustRequests.slice(index),[wallet])
      assert.equal(pinRequests.length,pinCount)
      assert.equal(launches.length,launchCount)
      trustReply='cancel'
    }
    const start=async(section='ticket')=>{
      await p.goto(origin+'/index.html')
      await p.locator('nav [data-action=trade]').click()
      await desk('basketMode:invest').waitFor()
      if(section==='basket')return
      await click('section:ticket')
      await desk('pick:base').waitFor()
    }
    const shot=async name=>{
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
      assert.equal(await p.locator('.deskError').count(),0)
      if(!process.env.SCREENS)return
      // Keep the fixed Android tab bar below the content of long portfolio forms.
      const viewport=p.viewportSize()
      const height=name.startsWith('basket-')?await p.evaluate(()=>document.documentElement.scrollHeight):viewport.height
      if(height>viewport.height)await p.setViewportSize({...viewport,height})
      await p.screenshot({path:path.join(process.env.SCREENS,name+'.png')})
      if(height>viewport.height)await p.setViewportSize(viewport)
    }
    await start()
    assert.equal(calls.length,0)
    assert.deepEqual(launches,[])
    await click('connect')
    await p.getByRole('dialog').waitFor()
    await shot('wallet-sheet')
    assert.deepEqual(await p.locator('.deskSheet .deskChoice b').allTextContents(),['Salmon Wallet','Gem Wallet'])
    await click('return')
    for(const kind of ['salmon','gem']){
      options[kind]='missing'
      await click('connect');await click('wallet:'+kind);await click('download')
      assert.equal(download,kind+'Download')
      await click('return');await click('return')
      options[kind]='unverified'
      await click('connect')
      if(kind==='salmon'){
        await trust('wallet:salmon','salmon','cancel')
        await desk('wallet:salmon').waitFor()
        assert.equal(options.salmonFingerprint,'')
      }else{
        await click('wallet:'+kind)
        assert.equal(await desk('download').count(),0)
        await click('return')
      }
      await click('return')
      options[kind]='installed'
      await click('connect');await click('wallet:'+kind)
      assert.equal(await desk('accounts').count(),0)
      await click('return');await click('return')
    }
    assert.deepEqual(launches,[])
    // Optional pinning must fail closed and never start an association by itself.
    options.salmon='unverified'
    await click('settings');await click('salmonIdentity')
    await p.getByText('io.salmonwallet.app',{exact:true}).waitFor()
    await shot('salmon-identity')
    assert.equal(await p.locator('details.manualFingerprint').evaluate(el=>el.open),false)
    await trust('trustInstalled','salmon','cancel')
    await desk('trustInstalled').waitFor()
    assert.equal(options.salmonFingerprint,'')
    await p.locator('details.manualFingerprint summary').click()
    await type('fingerprint','XYZ');await click('saveFingerprint')
    await p.locator('.deskError').filter({hasText:'64'}).waitFor()
    assert.deepEqual(pinRequests,[])
    await type('fingerprint','0'.repeat(64));await click('saveFingerprint')
    await p.locator('.deskError').filter({hasText:'無法核對'}).waitFor()
    assert.deepEqual(pinRequests,[{wallet:'salmon',fingerprint:'0'.repeat(64)}])
    assert.equal(options.salmonFingerprint,'')
    await type('fingerprint',fingerprint.toUpperCase().match(/../g).join(':'))
    await click('saveFingerprint');await desk('salmonIdentity').waitFor()
    assert.equal(options.salmonFingerprint,fingerprint)
    await click('salmonIdentity');await p.getByText(fingerprint,{exact:true}).waitFor()
    await click('clearFingerprint')
    await desk('salmonIdentity').waitFor()
    assert.equal(options.salmonFingerprint,'')
    await click('salmonIdentity');await trust('trustInstalled','salmon','trusted')
    await desk('salmonIdentity').waitFor()
    assert.equal(options.salmonFingerprint,fingerprint)
    assert.deepEqual(pinRequests,['0'.repeat(64),fingerprint,''].map(fingerprint=>({wallet:'salmon',fingerprint})))
    assert.deepEqual(launches,[])
    await click('return')
    await type('amount','55')
    await click('connect');await click('wallet:salmon')
    await p.getByText('等待錢包授權').waitFor()
    await shot('salmon-pair')
    const other=await browser.newPage()
    await other.bringToFront();await p.bringToFront();await other.close()
    assert.equal(await desk('accounts').count(),0)
    await click('return')
    assert.equal(await p.inputValue('[data-field=amount]'),'55')
    assert.equal(clears,1)
    approval='approve'
    options.gem='mwa'
    await click('connect');await click('wallet:gem');await desk('preview').waitFor()
    await click('accounts');await p.getByText(owner,{exact:true}).waitFor()
    await click('disconnect')
    await click('settings');await click('custom')
    assert.equal(clears,2)
    assert.equal(await p.locator('[data-field=project]').count(),0)
    await click('restore')
    await click('settings');await click('custom');await click('save')
    options.gem='installed'
    assert.deepEqual(launches,['salmon.connect','gem.connect'])
    assert.equal(calls.length,0)
    personal=true
    profile.approvals.solana={scope,tx:false}
    await start()
    await click('pick:base')
    for(const symbol of ['SAROx','MTX.DEx']){
      await type('search',symbol.toLowerCase())
      assert.equal(await p.locator('.deskOption b').innerText(),symbol)
      assert.match(await p.innerText('#tokenResults'),/xStocks/)
    }
    assert.equal(calls.length,0)
    await type('search','NVDAx');await click('choose:0')
    await type('amount','150')
    await p.locator('h1').first().click()
    await shot('trade-market')
    const slippage=p.locator('[data-choice=bps]')
    const checkSlippage=async bps=>{
      const path=calls.findLast(route=>route.startsWith('/swap/v2/order?'))
      assert.equal(new URL(path,origin).searchParams.get('slippageBps'),bps)
      const fact=label=>p.locator('.deskFacts').getByText(label,{exact:true}).locator('..').locator('dd').innerText()
      assert.equal(await fact('滑價上限'),Number(bps)/100+'%')
      assert.equal(await fact('Jupiter 報價滑價'),'0%')
      assert.equal(await fact('最低收到（鏈上）'),'1.25 NVDAx')
      assert.equal(await fact('預估收到（顯示量）'),'1.252471692660… NVDAx')
    }
    await slippage.selectOption('30')
    await click('quote')
    await p.locator('#deskOutput').filter({hasText:'1.25 NVDAx'}).waitFor()
    await checkSlippage('30')
    await shot('trade-quote')
    assert.equal(await p.evaluate(()=>window.tradeStreams.length),0)
    assert.equal(charts.length,0)
    const initialCalls=calls.length
    await p.locator('[data-trade-stock] [data-action=priceSource]').click()
    await p.locator('#modal [data-action=ok]').click()
    // With a silent socket, only the public symbol is looked up via HTTPS.
    await stock.filter({hasText:'$107.00'}).waitFor()
    assert.match(await stock.innerText(),/延遲|休市/)
    assert.equal(charts.length,1)
    assert(!charts[0].includes(owner)&&!charts[0].includes(nvda.id))
    assert.deepEqual(await p.evaluate(()=>window.tradeStreams.at(-1).codes),['NVDA'])
    await pushStock(120)
    assert.match(await stock.innerText(),/\$119\.76/)
    assert.equal(await stock.locator('.tradeStockWarn').count(),0)
    await pushStock(100)
    assert.match(await stock.innerText(),/\+19\.76%/)
    assert.match(await stock.locator('.tradeStockWarn').innerText(),/買價高於市價 3% 以上，仍可交易/)
    await stock.evaluate(el=>el.scrollIntoView({block:'center'}))
    await shot('trade-quote-warning')
    const subscriptions=await p.evaluate(()=>window.tradeStreams.length)
    const originalButton=await gapButton.elementHandle()
    await gapButton.click()
    assert.equal(await threshold.inputValue(),'3')
    assert.equal(await p.locator('[data-gap="3"]').getAttribute('aria-pressed'),'true')
    await shot('trade-gap-settings')
    for(const invalid of ['','0','1.234','100.01','-1','2e1']){
      await threshold.fill(invalid)
      assert.ok(await p.locator('#modal [data-action=ok]').isDisabled())
    }
    await threshold.fill('20.25')
    await pushStock(101)
    assert.equal(await threshold.inputValue(),'20.25')
    assert.equal(await originalButton.evaluate(el=>el.isConnected),true)
    await saveGap()
    assert.equal(profile.tradeGapBps,2025)
    assert.match(await gapButton.innerText(),/20\.25%/)
    assert.equal(await stock.locator('.tradeStockWarn').count(),0)
    await gapButton.click()
    await p.locator('[data-gap="1"]').click()
    await p.locator('#modal [data-action=close]').click()
    assert.equal(profile.tradeGapBps,2025)
    await gapButton.click()
    await p.locator('[data-gap="5"]').click()
    await saveGap()
    assert.match(await stock.locator('.tradeStockWarn').innerText(),/高於市價 5%/)
    assert.equal(await p.evaluate(()=>window.tradeStreams.length),subscriptions)
    await pushStock(140)
    assert.equal(await p.locator('.tradeStock.favorable').count(),1)
    assert.match(await stock.innerText(),/買價低於市價/)
    const viewport=p.viewportSize()
    await p.setViewportSize({...viewport,width:320})
    await p.evaluate(()=>document.documentElement.dataset.theme='dark')
    await shot('trade-quote-dark')
    await gapButton.click()
    await threshold.fill('2.5')
    await shot('trade-gap-dark')
    await saveGap()
    await p.evaluate(()=>document.documentElement.dataset.theme='light')
    await p.setViewportSize(viewport)
    assert.equal(calls.length,initialCalls)
    await checkSlippage('30')
    await slippage.selectOption('200')
    assert.equal(await p.locator('#quoteDetails').count(),0)
    assert.deepEqual(await p.evaluate(()=>window.tradeStreams.at(-1).codes),[])
    assert(!broadcasts)
    await click('connect')
    await desk('wallet:salmon').waitFor()
    await shot('salmon-solana')
    assert.deepEqual(launches,['salmon.connect','gem.connect'])
    approval='reject'
    await click('wallet:salmon')
    await p.getByText('已在錢包拒絕或取消。').waitFor()
    assert.equal(await desk('accounts').count(),0)
    assert.equal(clears,3)
    assert.equal(await p.inputValue('[data-field=amount]'),'150')
    approval='approve'
    await click('wallet:salmon')
    await p.locator('.deskNotice').filter({hasText:'Salmon Wallet'}).waitFor()
    assert.deepEqual(launches.slice(2),['salmon.connect','salmon.connect'])
    assert.equal(await p.evaluate(()=>window.copied),undefined)
    await click('settings');await click('salmonIdentity')
    await p.getByText(fingerprint,{exact:true}).waitFor()
    assert.equal(await desk('clearFingerprint').count(),0)
    assert.equal(await desk('saveFingerprint').count(),0)
    assert.equal(await desk('trustInstalled').count(),0)
    await click('return');await click('return')
    console.log('PASS: Salmon confirmation and cancellation, manual certificate mismatch, save, clear and read-only view while connected')
    await click('accounts')
    assert.equal(await p.locator('.deskId div').innerText(),owner)
    await shot('salmon-connected')
    await click('copy:'+SOL+':'+owner)
    assert.equal(await p.evaluate(()=>window.copied),owner)
    await click('return')
    await click('preview');await desk('sign').waitFor()
    await checkSlippage('200')
    assert.equal(broadcasts,0)
    assert.match(await p.innerText('.desk'),/預估收到（鏈上）\s*1\.25 NVDAx/)
    await pushStock(120)
    const signButton=await desk('sign').elementHandle()
    await pushStock(100)
    assert.equal(await p.locator('.tradeStock.costly').count(),1)
    assert.match(await stock.locator('.tradeStockWarn').innerText(),/2\.5%/)
    await gapButton.click()
    await threshold.fill('25')
    await saveGap()
    assert.equal(await stock.locator('.tradeStockWarn').count(),0)
    assert.equal(await signButton.evaluate(el=>el.isConnected&&!el.disabled),true)
    await gapButton.click()
    await p.locator('[data-gap="3"]').click()
    await saveGap()
    assert.equal(profile.tradeGapBps,300)
    assert.equal(await p.locator('.tradeStock.costly').count(),1)
    await p.evaluate(()=>window.onStrategyVisibility(false))
    assert.deepEqual(await p.evaluate(()=>window.tradeStreams.at(-1).codes),[])
    await p.evaluate(()=>window.onStrategyVisibility(true))
    await pushStock(110)
    await p.evaluate(()=>{
      const previous=window.tradeStreams.at(-3)
      window.onStockEvent(previous.token,'ticks',0,[{code:'NVDA',time:Date.now(),price:999}])
    })
    assert.match(await stock.innerText(),/\$110\.00/)
    assert.equal(await desk('sign').isEnabled(),true)
    console.log('PASS: opt-in Yahoo fallback, foreground price updates and non-blocking gap warnings')
    await shot('trade-review')
    // A native pause and resume can both precede a WebView visibility event.
    // A tap from before that pause must not reach the wallet after the RPC.
    const launchCount=launches.length
    pauseRead=a=>a.service==='solana'&&JSON.parse(a.body||'{}').method==='simulateTransaction'
    const checking=once(worker,'waiting',{signal:AbortSignal.timeout(14000)})
    await click('sign')
    const [resumeCheck]=await checking
    await p.evaluate(()=>{window.onStrategyVisibility(false);window.onStrategyVisibility(true)})
    resumeCheck()
    await p.locator('.deskError').filter({hasText:'已暫停'}).waitFor()
    assert.equal(launches.length,launchCount)
    assert.deepEqual(signatures,[])
    await click('preview')
    await desk('sign').waitFor()
    // The blockhash can go stale before the local timer runs out. The same
    // tap may refresh the preview but must never sign the replacement.
    const firstOrder=swap
    staleBlock=true
    await click('sign')
    const renewed=p.locator('.desk .note').filter({hasText:'已更新本筆報價'})
    await renewed.waitFor()
    assert.notEqual(swap.requestId,firstOrder.requestId)
    assert.notEqual(swap.transaction,firstOrder.transaction)
    assert.deepEqual(signatures,[])
    await pushStock(120)
    assert.equal(await stock.locator('.tradeStockWarn').count(),0)
    assert.equal(await desk('sign').isEnabled(),true)
    // A renewal already waiting on Jupiter must not reopen a cancelled preview.
    pauseRead=a=>a.path.startsWith('/swap/v2/order?')
    const renewing=once(worker,'waiting',{signal:AbortSignal.timeout(14000)})
    await p.evaluate(()=>{window.realNow=Date.now;Date.now=()=>window.realNow()+21000})
    const [releaseRenewal]=await renewing
    await click('return')
    releaseRenewal()
    await p.evaluate(()=>{Date.now=window.realNow;delete window.realNow})
    assert.equal(broadcasts,0)
    // Single swaps share the clock. A public retry must stay owner-free and
    // a successful signed-in retry must stop before invoking a wallet.
    missingRoutes.add(nvda.id)
    await click('quote')
    await click('ticketRetryStart')
    const pulseSingle=()=>p.evaluate(id=>window.onTradeRetry(id,'tick'),retry.id)
    await pulseSingle()
    assert.equal(await desk('basketRetryStop').count(),1)
    await p.locator('nav [data-action=home]').click()
    missingRoutes.clear()
    await pulseSingle()
    assert.equal(retry.ready,true)
    assert(!calls.filter(r=>r.startsWith('/swap/v2/order?')).at(-1).includes('taker'))
    await p.evaluate(()=>window.showTradeRetry())
    await p.locator('#deskOutput').filter({hasText:'1.25 NVDAx'}).waitFor()
    missingWalletOrders=1
    await click('preview')
    await click('ticketRetryStart')
    simulationError={err:'AccountInUse'}
    await pulseSingle()
    await desk('basketRetryStop').waitFor()
    simulationError=null
    await pulseSingle()
    await desk('sign').waitFor()
    assert.equal(retry.ready,true)
    assert.deepEqual(notices.splice(0),['quote','review'])
    assert.deepEqual(signatures,[])
    assert.equal(broadcasts,0)
    await click('return')
    console.log('PASS: auto-renew on stale block, cancel mid-refresh and retry single quotes and checks without signing')
    // Quote comparison is independent of the selected slippage setting.
    await slippage.selectOption('30')
    reviewMinimum='122500000'
    await click('quote')
    await p.locator('#deskOutput').filter({hasText:'1.25 NVDAx'}).waitFor()
    await click('preview')
    await desk('sign').waitFor()
    assert.match(await p.innerText('.desk'),/鏈上最低收款減少 2%.*1\.25 NVDAx → 1\.225 NVDAx/)
    assert.match(await p.innerText('.desk'),/最低收到（鏈上）\s*1\.225 NVDAx/)
    assert.equal(await desk('basketToggleReview').count(),0)
    await click('return')
    reviewMinimum='100000000'
    await click('preview')
    await desk('sign').waitFor()
    assert.match(await p.innerText('.desk'),/鏈上最低收款減少 20%.*1\.25 NVDAx → 1 NVDAx/)
    await pushStock(100)
    assert.match(await stock.innerText(),/\$149\.70/)
    assert.equal(await p.locator('.deskError').count(),0)
    assert.deepEqual(signatures,[])
    await click('return')
    reviewMinimum=null
    await slippage.selectOption('200')
    // A verified failure keeps the original wallet order without repricing.
    // An explicit refresh discards the price and the previous consent.
    const {rfqFixture}=await import('./rfq-fixture.mjs')
    rfq=await rfqFixture({stock:nvda,inAmount:'150000000',outAmount:'125000000',sponsored:true})
    for(const leave of [true,false]){
      const before=calls.filter(path=>path.startsWith('/swap/v2/order?')).length
      await click('preview')
      await desk('rfqAccept').waitFor()
      assert.equal(calls.filter(path=>path.startsWith('/swap/v2/order?')).length,before+1)
      assert.match(await p.innerText('.deskError'),/單筆模擬失敗.*保留本筆 JupiterZ 固定價.*仍可能交易失敗/)
      assert((await p.innerText('.desk')).includes(rfq.receiver))
      assert.equal(await desk('sign').isDisabled(),true)
      await click('rfqAccept')
      await pushStock(100)
      assert.equal(await p.locator('.tradeStock.costly').count(),1)
      assert.equal(await desk('sign').isEnabled(),true)
      assert.deepEqual(signatures,[])
      if(leave){
        const previous=swap.requestId
        await gapButton.click()
        await threshold.fill('4.25')
        await saveGap()
        assert.equal(swap.requestId,previous)
        assert.equal(await desk('rfqAccept').getAttribute('aria-pressed'),'true')
        assert.ok(await desk('sign').isEnabled())
        await p.evaluate(()=>{window.onStrategyVisibility(false);window.onStrategyVisibility(true)})
        assert.equal(await desk('rfqAccept').getAttribute('aria-pressed'),'false')
        assert.equal(await desk('sign').isDisabled(),true)
        await click('rfqAccept')
        await click('rfqRefresh')
        await p.locator('.desk:not([inert]) [data-desk=rfqAccept]').waitFor()
        assert.notEqual(swap.requestId,previous)
        assert.equal(await desk('sign').isDisabled(),true)
        const prior=swap.requestId
        await click('rfqAccept')
        await gapButton.click()
        await threshold.fill('1.75')
        await p.evaluate(()=>{window.realNow=Date.now;Date.now=()=>window.realNow()+21000})
        await renewed.waitFor()
        assert.equal(await threshold.inputValue(),'1.75')
        await saveGap()
        assert.match(await gapButton.innerText(),/1\.75%/)
        assert.notEqual(swap.requestId,prior)
        assert.match(calls.filter(r=>r.startsWith('/swap/v2/order?')).at(-1),/excludeRouters=metis%2Cdflow%2Cokx/i)
        assert.equal(await desk('rfqAccept').getAttribute('aria-pressed'),'false')
        assert.equal(await desk('sign').isDisabled(),true)
        assert.deepEqual(signatures,[])
        await p.evaluate(()=>{Date.now=window.realNow;delete window.realNow})
        await click('return')
      }
    }
    simulationError=rfq.simulation()
    simulationError.innerInstructions.at(-1).instructions[1].parsed.info.destination=owner
    await click('sign')
    await p.locator('.deskError').filter({hasText:'簽署前核對'}).waitFor()
    assert.deepEqual(signatures,[])
    assert.equal(broadcasts,0)
    simulationError=rfq=null
    extraApproval=true
    await click('preview');await click('sign')
    await p.locator('.deskError').filter({hasText:'額外授權'}).waitFor()
    assert.deepEqual(signatures,[])
    assert.equal(broadcasts,0)
    extraApproval=false
    assert.equal(syncs.length,0)
    rfq=await rfqFixture({stock:nvda,inAmount:'150000000',outAmount:'125000000',sponsored:true})
    const original=rfqSerial+1
    await click('preview')
    await click('rfqAccept')
    assert.deepEqual(signatures,[])
    await click('sign')
    await p.getByText(fillId(9)).waitFor()
    assert.equal(swap.requestId,'order-'+original)
    assert.deepEqual(signatures,['transaction'])
    rfq=null
    console.log('PASS: original JupiterZ message and request ID through simulated wallet and execute, without a second quote')
    assert.equal(broadcasts,1)
    await p.locator('#syncDock:visible').waitFor()
    assert.equal(syncs.length,1)
    assert.equal(syncs[0].jobs[0].minContextSlot,98765)
    assert.equal(syncs[0].jobs[0].tx,false)
    assert.match(await p.innerText('.desk'),/目前只自動更新餘額.*補查 Solana 交易/)
    assert.deepEqual(profile.sync,{})
    assert.equal(await p.locator('#modal:visible').count(),0)
    await completeSync(1)
    await p.locator('#syncDock').waitFor({state:'hidden'})
    await p.getByText(fillId(9)).waitFor()
    await click('return')
    await p.locator('nav [data-action=home]').click()
    await p.locator('#topHoldings [data-id="solana:@native"]').filter({hasText:'12.345'}).waitFor()
    await p.locator('nav [data-action=trade]').click()
    await click('mode:limit');await type('price','112')
    await click('mode:trigger')
    assert.equal(await p.inputValue('[data-field=price]'),'')
    await p.locator('[data-choice=variant]').selectOption('otoco')
    await type('tp','185');await type('sl','75')
    await type('amount','80')
    await click('mode:dca')
    assert.equal(await p.inputValue('[data-field=amount]'),'')
    await type('amount','300');await click('interval:10080')
    assert.equal(await p.inputValue('[data-field=interval]'),'10080')
    await shot('trade-dca')
    await click('section:orders')
    await p.locator('[data-choice=kind]').selectOption('trigger')
    await click('orders');await click('authenticate')
    await click('cancel:0');await desk('initCancel').waitFor()
    await click('return')
    assert(!calls.some(k=>k.includes('/cancel/')))
    await click('edit:0');await type('price','110');await click('amend')
    await desk('sign').waitFor()
    assert.equal(edits,0)
    await click('sign');await p.getByText('已修改委託',{exact:true}).waitFor()
    assert.equal(edits,1)
    assert.equal(syncs.length,1)
    await click('return')
    await click('chain:osmosis-1')
    // An authorized Solana account does not grant any Osmosis permissions.
    assert.deepEqual(launches.slice(4),['salmon.transaction','salmon.message'])
    await click('mode:limit');await type('amount','30');await type('price','0.02')
    await p.locator('h1').first().click()
    assert.match(await p.innerText('#deskLimit'),/1500 OSMO/)
    await shot('trade-limit')
    await p.setViewportSize({width:320,height:760})
    await click('connect')
    await p.getByRole('dialog').waitFor()
    await shot('osmosis-sheet')
    await click('wallet:salmon')
    assert.match(await p.innerText('.deskSheet'),/Osmosis/)
    await click('return');await click('return')
    assert.equal(await desk('preview').count(),0)
    assert.equal(await p.locator('.desk header [data-desk=connect]').count(),1)
    assert.equal(await p.inputValue('[data-field=amount]'),'30')
    assert.equal(await p.inputValue('[data-field=price]'),'0.02')
    assert.deepEqual(launches.slice(4),['salmon.transaction','salmon.message'])
    assert.equal(broadcasts,1)
    await p.setViewportSize({width:393,height:880})
    await click('chain:'+SOL)
    await click('accounts');await click('disconnect')
    await desk('connect').waitFor()

    // Exercise the portfolio as a connected user, including partial execution.
    profile.approvals.solana={scope,tx:true}
    await start('basket')
    await shot('basket-home')
    await click('basketRemove:0')
    await click('basketEqual')
    await click('connect');await click('wallet:salmon');await desk('accounts').waitFor()
    signatures.length=0
    await type('basketAmount','501')
    await click('basketPreview')
    await p.locator('.deskError').filter({hasText:'USDC'}).waitFor()
    assert.equal(await desk('basketNext').count(),0)
    await type('basketAmount','100')
    missingRoutes.add(wbtc.id)
    missingRoutes.add(jup.id)
    await click('basketPreview')
    await desk('basketSkipRoutes').waitFor()
    assert.equal(await p.locator('.routePick[aria-pressed=true]').count(),2)
    await click('basketRetryStart')
    await desk('basketRetryStop').waitFor()
    await p.evaluate(id=>window.onTradeRetry(id,'tick'),retry.id)
    assert.match(await p.innerText('.desk'),/仍有 2 檔缺價/)
    assert.deepEqual(notices,[])
    missingRoutes.delete(jup.id)
    await p.evaluate(id=>window.onTradeRetry(id,'tick'),retry.id)
    assert.deepEqual(notices,['quote'])
    assert.match(await p.innerText('.desk'),/仍有 1 檔缺價/)
    assert.match(await p.innerText('.deskNotice'),/JUP.*取得報價/)
    await shot('retry-quote')
    await p.evaluate(id=>window.onTradeRetry(id,'tick'),retry.id)
    assert.deepEqual(notices,['quote'])
    missingRoutes.delete(wbtc.id)
    await p.evaluate(id=>window.onTradeRetry(id,'tick'),retry.id)
    await desk('sign').waitFor()
    assert.deepEqual(notices,['quote','quote','review'])
    assert.equal(retry.ready,true)
    assert.deepEqual(signatures,[])
    assert.equal(fills.length,0)
    await click('return')
    await click('return')
    missingRoutes.add(wbtc.id)
    missingRoutes.add(jup.id)
    await click('basketPreview')
    await click('basketRetryStart')
    await desk('basketRetryStop').waitFor()
    await click('basketRetryStop')
    await desk('basketSkipRoutes').waitFor()
    assert.equal(retry.ready,false)
    assert.equal(await desk('basketNext').count(),0)
    await p.setViewportSize({width:320,height:760})
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
    await click('basketToggleSkip:'+jup.id)
    assert.match(await desk('basketSkipRoutes').innerText(),/略過 1 檔/)
    missingRoutes.delete(jup.id)
    await click('basketSkipRoutes')
    await desk('basketNext').waitFor()
    assert.match(await desk('basketNext').innerText(),/1 \/ 1.*JUP/)
    assert.match(await p.innerText('.desk'),/本次已略過 WBTC/)
    assert.match(await p.innerText('.desk'),/略過保留\s*50 USDC/)
    missingRoutes.add(jup.id)
    await click('basketNext')
    await desk('basketStopDeferred').waitFor()
    await click('basketStopDeferred')
    assert.equal(retry.ready,false)
    await p.locator('.deskNotice').filter({hasText:'已確認 0 筆，略過 1 筆'}).waitFor()
    assert.match(await p.innerText('.desk'),/已確認 0 筆，略過 1 筆/)
    assert.equal(await desk('basketNext').count(),0)
    assert.deepEqual(signatures,[])
    await click('return')
    assert.equal(await p.locator('.basketWeight').count(),2)
    assert.equal(await p.inputValue('[data-field=basketAmount]'),'100')
    await p.setViewportSize({width:393,height:880})
    missingRoutes.clear()
    const saved=JSON.parse(skippedStore).entries
    assert.deepEqual(saved.map(row=>[row.rows[0].asset.symbol,row.amount]),[['JUP','50'],['WBTC','50']])
    // A completed preview can still fail during wallet-bound review.
    // The failed buy is saved. The other review opens without signing it.
    await click('basketPreview')
    await desk('basketNext').waitFor()
    missingRoutes.add(wbtc.id)
    await click('basketNext')
    await desk('sign').waitFor()
    assert.match(await p.innerText('.deskReview'),/2\/2.*JUP/)
    assert.match(await p.innerText('.deferredSummary'),/WBTC/)
    await click('basketPickSkip')
    assert.equal(await desk('basketSelectLeg:'+wbtc.id).count(),0)
    assert.equal(await desk('basketSelectLeg:'+jup.id).getAttribute('aria-pressed'),'true')
    assert.match(await desk('basketSaveSelection').innerText(),/略過 1 檔/)
    await click('basketSaveSelection')
    await p.locator('.deskNotice').filter({hasText:'略過 2 筆'}).waitFor()
    const refreshed=JSON.parse(skippedStore).entries
    assert.deepEqual(refreshed.map(({minimum,...row})=>row),saved.map(({minimum,...row})=>row))
    assert.equal(refreshed[1].minimum,'49750000')
    assert.deepEqual(signatures,[])
    await click('return')
    missingRoutes.clear()
    await click('basketSkipped')
    await desk('basketRetrySaved:'+saved[0].id).waitFor()
    assert.match(await p.innerText('.desk'),/50 USDC → WBTC/)
    await click('basketRetrySaved:'+saved[0].id)
    await desk('sign').waitFor()
    assert.match(await p.innerText('.deskReview'),/1\/1.*JUP/)
    assert.deepEqual(notices.slice(-2),['quote','review'])
    assert.equal(swap.inAmount,'50000000')
    assert.equal(swap.outputMint,jup.id)
    assert.deepEqual(signatures,[])
    await click('return')
    await click('return')
    await click('basketSkipped')
    await click('basketDeleteSaved:'+saved[0].id)
    await click('basketEraseSaved:'+saved[0].id)
    await desk('basketRetrySaved:'+saved[1].id).waitFor()
    assert.equal(JSON.parse(skippedStore).entries.length,1)
    await click('return')
    await click('basketPreview')
    await desk('basketNext').waitFor()
    await shot('basket-invest')
    await click('basketNext')
    await desk('sign').waitFor()
    await click('basketPickSkip')
    assert.equal(await desk('sign').count(),0)
    assert.equal(await desk('basketSelectLeg:'+wbtc.id).getAttribute('aria-pressed'),'true')
    await click('return')
    await desk('basketNext').waitFor()
    assert.deepEqual(signatures,[])
    assert.deepEqual(fills,[])
    const approveSwap=async(input,output,amount,ready=false)=>{
      const count=fills.length,priorSigns=signatures.length
      if(!ready)await click('basketNext')
      await desk('sign').waitFor()
      assert.equal(signatures.length,priorSigns)
      assert.equal(fills.length,count)
      assert.deepEqual([swap.inputMint,swap.outputMint,swap.inAmount],[input.id,output.id,amount])
      await click('sign')
      await p.locator('.desk:not([inert])').waitFor()
      assert.equal(signatures.length,priorSigns+1)
      assert.equal(fills.length,count+1)
      assert.deepEqual(fills.at(-1),[input.id,output.id,amount])
    }
    // Retry the first unavailable leg manually. After its one signature,
    // the second review must open on its own without a second signature.
    simulationError={err:{InstructionError:[0,{Custom:6001}]}}
    await click('basketNext')
    await click('sign')
    await desk('basketSkipLeg:'+wbtc.id).waitFor()
    simulationError=null
    const priorAlerts=notices.length
    await approveSwap(usdc,wbtc,'50000000')
    await desk('sign').waitFor()
    assert.deepEqual(notices.slice(priorAlerts),['review','review'])
    assert.match(await p.innerText('.deskReview'),/2\/2.*JUP/)
    assert.equal(signatures.length,1)
    assert.equal(fills.length,1)
    await p.locator('#syncDock:visible').waitFor()
    assert.match(await p.innerText('.desk'),/已排入同步/)
    await shot('basket-partial')
    // A failed second simulation must leave the first receipt intact and
    // allow fresh review of the second leg without replaying either order.
    simulationError={err:{InstructionError:[0,{Custom:6001}]},logs:[
      'Program log: private','Program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 failed: custom program error: 0x1771']}
    await click('sign')
    await p.locator('.deskError').filter({hasText:'簽署前核對'}).waitFor()
    const failure=await p.innerText('.deskError')
    assert.match(failure,/50 USDC → JUP.*6001.*滑價.*未簽署/)
    assert.equal(await desk('basketSkipLeg:'+jup.id).count(),1)
    assert.doesNotMatch(failure,/private/)
    assert.equal(signatures.length,1)
    assert.equal(fills.length,1)
    assert.match(await desk('basketNext').innerText(),/2 \/ 2/)
    await click('basketRetryStart')
    await desk('basketRetryStop').waitFor()
    assert.equal(await desk('basketNext').count(),0)
    const beforeRecovery=notices.length
    await p.evaluate(id=>window.onTradeRetry(id,'tick'),retry.id)
    assert.match(await p.innerText('.desk'),/背景模擬.*6001/)
    assert.equal(notices.length,beforeRecovery)
    await p.locator('nav [data-action=home]').click()
    simulationError=null
    await p.evaluate(id=>window.onTradeRetry(id,'tick'),retry.id)
    assert.equal(retry.ready,true)
    assert.equal(fills.length,1)
    assert.equal(signatures.length,1)
    assert.deepEqual(notices.slice(beforeRecovery),['review'])
    assert.match(await p.innerText('#status'),/JUP.*模擬已通過/)
    assert.equal(await p.locator('nav.retryReady').count(),1)
    assert.equal(await p.innerText('.bell b'),'1')
    await shot('retry-other-tab')
    await p.locator('.bell').click()
    await p.locator('#main [data-action=trade]').filter({hasText:'JUP · 模擬已通過'}).waitFor()
    await shot('retry-inbox')
    await p.evaluate(()=>window.showTradeRetry())
    await p.locator('.deskNotice').filter({hasText:'模擬已通過'}).waitFor()
    assert.equal(await p.locator('nav.retryReady').count(),0)
    assert.match(await p.innerText('.deskReview'),/2\/2.*JUP/)
    assert.equal(await desk('sign').count(),1)
    await shot('retry-review')
    // A day away from a partly filled batch cannot re-issue the first leg.
    // On return, keep the stale preview through a failed refresh and retry it.
    const staleOrder=swap
    await p.evaluate(()=>{
      window.onStrategyVisibility(false)
      window.realNow=Date.now
      Date.now=()=>window.realNow()+86400000
    })
    await p.waitForTimeout(700)
    assert.equal(staleOrder,swap)
    assert.equal(await desk('sign').isDisabled(),true)
    missingWalletOrders=1
    await p.evaluate(()=>window.onStrategyVisibility(true))
    await desk('refreshRetry').waitFor()
    assert.equal(await desk('sign').isDisabled(),true)
    await p.evaluate(()=>{Date.now=()=>window.realNow()+86431000})
    await renewed.waitFor()
    assert.equal(notices.length,beforeRecovery+2)
    assert.equal(swap.outputMint,jup.id)
    assert.notEqual(staleOrder.requestId,swap.requestId)
    assert.match(await p.innerText('.deskReview'),/2\/2.*JUP/)
    assert.equal(fills.length,1)
    assert.equal(signatures.length,1)
    await p.evaluate(()=>{Date.now=window.realNow;delete window.realNow})
    await approveSwap(usdc,jup,'50000000',true)
    assert.equal(await desk('basketNext').count(),0)
    await click('return')
    assert.equal(await p.inputValue('[data-field=basketAmount]'),'')

    // Holdings now worth 150/70 USDC. Sell the excess first, then spend at
    // most the reviewed 39.8 minimum. The original USDC must stay intact.
    await click('basketMode:rebalance')
    await click('basketPreview')
    await desk('basketNext').waitFor()
    await shot('basket-rebalance')
    await approveSwap(wbtc,usdc,'40000000')
    assert.equal(syncs.length,2)
    await completeSync(2)
    await waitForSync(3)
    assert.deepEqual(profile.sync[owner].pending,[1,2,3].map(i=>({signature:fillId(i),receipt:true})))
    balances.set(usdc.id,400000000n) // the RPC hasn't reflected the sale yet
    await click('basketNext')
    await p.locator('.deskError').filter({hasText:'USDC'}).waitFor()
    assert.equal(await desk('sign').count(),0)
    assert.equal(fills.length,3)
    balances.set(usdc.id,440000000n)
    await approveSwap(usdc,jup,'39800000')
    await completeSync(3)
    await completeSync(4)
    await p.locator('#syncDock').waitFor({state:'hidden'})
    assert.equal(balances.get(usdc.id),400200000n)
    assert.equal(await desk('basketNext').count(),0)
    await click('return')

    await click('basketMode:dca')
    await type('basketAmount','50')
    await type('basketCount','4')
    await click('basketPreview')
    await desk('basketNext').waitFor()
    assert.equal(await desk('basketToggleReview').count(),0)
    await shot('basket-dca')
    await click('basketNext')
    await desk('authenticate').waitFor()
    assert.equal(signatures.length,4)
    await click('authenticate')
    await desk('sign').waitFor()
    assert.deepEqual(signatures.slice(4),['message'])
    assert.deepEqual(deposits,[])
    await click('sign')
    await desk('receipt:0').waitFor()
    assert.equal(syncs.length,4)
    assert.deepEqual(signatures.slice(4),['message','transaction'])
    assert.deepEqual(deposits,[[usdc.id,wbtc.id,'100000000',4,604800]])
    assert.equal(await desk('basketNext').count(),0)
    await click('receipt:0')
    await p.locator('.desk:not([inert])').waitFor()
    assert.equal(syncs.length,4)
    await click('receipt:0')
    await desk('basketNext').waitFor()
    await p.locator('#syncDock:visible').waitFor()
    assert.equal(syncs.length,5)
    assert.equal(syncs[4].jobs[0].minContextSlot,98770)
    assert.equal(syncs[4].jobs[0].tradeAt,undefined)
    await completeSync(5)
    await p.locator('#syncDock').waitFor({state:'hidden'})
    assert.equal(deposits.length,1)
    assert.equal(signatures.length,6)
    await click('basketNext')
    await click('sign')
    await p.getByText(/未收到排程編號/).waitFor()
    assert.equal(syncs.length,5)
    assert.equal(await desk('basketNext').count(),0)
    assert.equal(deposits.length,2)
    assert.equal(signatures.length,7)
    await click('return')

    // One target for NVDA, with separate balances and an explicit buy issuer.
    await click('basketLibrary')
    await click('basketNew')
    for(const asset of [nvda,nvdaOn,jup]){
      await click('pick:basket')
      await type('search',asset.symbol)
      await click('choose:0')
    }
    assert.equal(await p.locator('.basketWeight').count(),2)
    await click('basketEqual')
    // A basket that already has a public price must still offer skipping
    // alongside a verified maker failure, and from its manual review.
    const savedBalance=balances.get(usdc.id)
    balances.set(usdc.id,500000000n)
    await type('basketAmount','300')
    await click('basketPreview')
    await desk('basketNext').waitFor()
    await pushStock(100)
    assert.equal(await stock.count(),1)
    assert.match(await stock.innerText(),/NVDA · Yahoo Finance/)
    assert.match(await gapButton.innerText(),/1\.75%/)
    assert.match(await stock.locator('.tradeStockWarn').innerText(),/高於市價 1\.75%/)
    console.log('PASS: custom gap survives reload and renewal, updates basket warnings without authorizing swaps')
    assert.equal(await desk('basketNext').isEnabled(),true)
    await shot('basket-stock-preview')
    rfq=await rfqFixture({stock:nvda,inAmount:'150000000',outAmount:'125000000'})
    await click('basketToggleReview')
    await click('basketDirect')
    await desk('rfqAccept').waitFor()
    assert.equal(await desk('sign').isDisabled(),true)
    assert.equal(await desk('basketToggleReview').count(),0)
    assert.equal(signatures.length,7)
    assert.equal(await desk('basketRetryStart').count(),1)
    await click('return')
    assert.equal(await desk('basketSkipLeg:'+nvda.id).count(),1)
    assert.equal(await desk('basketRetryStart').count(),1)
    await click('basketNext')
    await desk('rfqAccept').waitFor()
    assert.equal(await desk('sign').isDisabled(),true)
    await click('basketPickSkip')
    await click('basketSelectLeg:'+jup.id)
    assert.match(await desk('basketSaveSelection').innerText(),/略過 2 檔/)
    await click('return')
    assert.equal(await desk('rfqAccept').count(),0)
    assert.equal(await desk('sign').count(),0)
    assert.equal(signatures.length,7)
    await click('return')
    rfq=null
    balances.set(usdc.id,savedBalance)
    await click('basketBuy:0:'+nvdaOn.id)
    balances.set(nvda.id,75000000n) // 0.75 NVDAx = 90 USDC
    balances.set(nvdaOn.id,300000000n) // 0.3 NVDAon = 30 USDC
    const checkSharedBuys=async(dca=false)=>{
      await click('basketPreview')
      await desk('basketNext').waitFor()
      assert.deepEqual(await p.locator('.basketRow .pos').allTextContents(),['1. 買入 NVDAon · 50%','2. 買入 JUP · 50%'])
      if(!dca){
        assert.match(await p.innerText('.desk'),/鏈上 ≈ 0\.5 NVDAon\s*顯示 ≈ 0\.500988677064… NVDAon/)
        await shot('basket-scaled-output')
      }
      await click('return')
    }
    await type('basketAmount','100')
    await checkSharedBuys()
    await click('basketMode:dca')
    await type('basketAmount','20')
    assert.deepEqual(await p.locator('.basketShareValue').allTextContents(),['10 USDC','10 USDC'])
    await shot('basket-issuers')
    await checkSharedBuys(true)
    await click('basketMode:rebalance')
    const previewWithJup=async value=>{
      balances.set(jup.id,BigInt(value)*1000000n)
      await click('basketPreview')
      await p.getByText('目前比重 → 目標',{exact:true}).waitFor({timeout:24000})
      return p.innerText('.desk')
    }
    const balanced=await previewWithJup(120)
    assert.equal((balanced.match(/50% → 50%/g)||[]).length,2)
    assert.match(await p.innerText('.basketPosition .basketRow'),/NVDA\s+≈ 120 USDC/)
    assert.match(await p.innerText('.issuerValues'),/0\.75 NVDAx\s*≈ 90 USDC/)
    assert.match(await p.innerText('.issuerValues'),/0\.3 NVDAon\s*≈ 30 USDC/)
    assert.match(balanced,/沒有可執行的差額/)
    assert.equal(await desk('basketNext').count(),0)
    await click('return')
    const overweight=await previewWithJup(60)
    assert.match(overweight,/66\.67% → 50%/)
    assert.match(overweight,/0\.1875 NVDAx/)
    assert.match(overweight,/0\.075 NVDAon/)
    assert.match(overweight,/買入 JUP/)
    await shot('basket-issuer-rebalance')
    await click('return')
    const underweight=await previewWithJup(180)
    assert.match(underweight,/40% → 50%/)
    assert.match(underweight,/賣出 JUP/)
    assert.match(underweight,/買入 NVDAon/)
    assert.doesNotMatch(underweight,/買入 NVDAx/)
    assert.equal(signatures.length,7)
    assert.equal(fills.length,4)
    assert.equal(deposits.length,2)
    console.log('PASS: shared issuer target, single DCA allocation, balanced, proportional sale and selected buy issuer without signatures')
    await click('return')
    await click('accounts');await click('disconnect')
    await desk('connect').waitFor()
    console.log('PASS: portfolio funding guard, two reviewed investments, proceeds-capped rebalance and pending DCA deposit without automatic retry')

    // An MWA authorization never grants access to the tracking RPC.
    const buy=async()=>{
      await start()
      await click('pick:base');await type('search','NVDAx');await click('choose:0')
      await type('amount','150')
      await click('connect');await click('wallet:salmon')
      await click('preview');await click('sign')
      await p.getByText(failSwap?'failed-transaction':fillId(9)).waitFor()
    }
    failSwap=true
    await buy()
    assert.equal(syncs.length,5)
    assert.equal(await p.locator('#syncDock:visible').count(),0)
    failSwap=false
    profile.approvals={}
    await buy()
    await p.locator('#dockLabel').filter({hasText:'同步 Solana · 待確認'}).waitFor()
    assert.equal(await p.locator('#modal:visible').count(),0)
    await p.locator('[data-action=syncShow]').click()
    await p.locator('#remember').waitFor()
    assert.match(await p.innerText('#modal'),/node\.test/)
    await p.locator('#modal [data-action=close]').click()
    assert.equal(syncs.length,5)
    const otherOwner='B'.repeat(44)
    profile.raw=raw.replace(owner,otherOwner)
    profile.approvals.solana={scope:scope.replace(owner,otherOwner),tx:false}
    await buy()
    assert.match(await p.innerText('.desk'),/簽署地址尚未追蹤/)
    assert.equal(await p.locator('#syncDock:visible').count(),0)
    personal=false
    await buy()
    assert.equal(await p.locator('#syncDock:visible').count(),0)
    assert.equal(syncs.length,5)
    console.log('PASS: confirmed trades refresh only the tracked chain, coalesce during sync and respect saved permissions')

    // A new document must reload the encrypted records through the bridge.
    await start('basket')
    await click('connect')
    await click('wallet:salmon')
    await click('basketSkipped')
    await desk('basketRetrySaved:'+saved[1].id).waitFor()
    await shot('skipped-orders')
    retryingSaved=true
    await click('basketRetrySaved:'+saved[1].id)
    await approveSwap(usdc,wbtc,'50000000',true)
    retryingSaved=false
    assert.deepEqual(JSON.parse(skippedStore).entries,[])
    console.log('PASS: skipped orders survive reload, reprice individually, lock before dispatch and clear after confirmation')

    // Market batches only. Confirm every wallet request independently, with
    // no opportunity for a timed check or a stale response to start one.
    await start('basket')
    await click('basketRemove:0')
    await click('basketEqual')
    await click('connect');await click('wallet:salmon');await desk('accounts').waitFor()
    await type('basketAmount','100')
    balances.set(usdc.id,500000000n)
    const beforeSigns=signatures.length,beforeFills=fills.length
    const waitEvent=name=>once(worker,name,{signal:AbortSignal.timeout(14000)}).then(([value])=>value)
    const toggleReview=()=>desk('basketToggleReview').getAttribute('aria-checked')
    await click('basketPickRoutes')
    await click('basketToggleSkip:'+jup.id)
    assert.equal(await desk('basketRetryStart').count(),0)
    await shot('basket-before-quotes')
    await click('return')
    pauseRead=a=>a.path.startsWith('/swap/v2/order?')
    const quoteRead=waitEvent('waiting')
    await click('basketPreview')
    const resumeQuote=await quoteRead
    await click('basketInterrupt')
    resumeQuote()
    await desk('basketSkipRoutes').waitFor()
    assert.equal(await desk('basketToggleSkip:'+wbtc.id).getAttribute('aria-pressed'),'true')
    assert.equal(signatures.length,beforeSigns)
    await click('return')
    await type('basketAmount','102') // a different size from the cached, interrupted quote
    missingRoutes.add(wbtc.id)
    await click('basketPreview')
    await click('basketRetryStart')
    await click('basketRetrySkip')
    await desk('basketSkipRoutes').waitFor()
    assert.equal(retry.ready,false)
    assert.equal(await desk('basketToggleSkip:'+jup.id).getAttribute('aria-pressed'),'false')
    assert.equal(await desk('basketToggleSkip:'+wbtc.id).getAttribute('aria-pressed'),'true')
    missingRoutes.clear()
    await click('return')
    await type('basketAmount','100')
    await click('basketPreview')
    await desk('basketNext').waitFor()
    assert.equal(await toggleReview(),'false')
    await click('basketToggleReview')
    assert.equal(await toggleReview(),'true')
    assert.equal(await desk('basketNext').count(),0)
    assert.equal(signatures.length,beforeSigns)
    await shot('basket-direct')
    await click('basketToggleReview')
    assert.equal(await desk('basketDirect').count(),0)
    await click('basketToggleReview')
    // Interrupt the last simulation. Neither the abandoned message nor its
    // successful response may reach the wallet, even with review bypassed.
    pauseRead=a=>a.service==='solana'&&JSON.parse(a.body).method==='simulateTransaction'
    const finalCheck=waitEvent('waiting')
    await click('basketDirect')
    const resumeSim=await finalCheck
    await shot('basket-interrupt')
    await click('basketInterrupt')
    resumeSim()
    await desk('basketSaveSelection').waitFor()
    assert.equal(await desk('basketSelectLeg:'+wbtc.id).getAttribute('aria-pressed'),'true')
    assert.equal(signatures.length,beforeSigns)
    await click('return')
    simulationError={err:{InstructionError:[0,{Custom:6001}]}}
    await click('basketDirect')
    await desk('basketRetryStart').waitFor()
    assert.equal(signatures.length,beforeSigns)
    await click('basketRetryStart')
    await click('basketRetrySkip')
    await desk('basketSaveSelection').waitFor()
    await click('return')
    await click('basketRetryStart')
    await desk('basketRetryStop').waitFor()
    simulationError=null
    await p.evaluate(id=>window.onTradeRetry(id,'tick'),retry.id)
    await desk('sign').waitFor()
    assert.equal(await toggleReview(),'true')
    assert.equal(signatures.length,beforeSigns)
    assert.equal(fills.length,beforeFills)
    assert.match(await desk('sign').innerText(),/前往錢包簽署/)
    assert.match(await p.locator('.deskFacts').first().innerText(),/支付\s*50 USDC\s*最低收到（鏈上）\s*0\.4975 WBTC/)
    await shot('basket-direct-ready')
    holdSignatures=true
    const refusal=waitEvent('signature')
    const preparedCalls=calls.length
    await click('sign')
    const declined=await refusal
    assert(!calls.slice(preparedCalls).some(r=>r.startsWith('/swap/v2/order?')))
    assert.equal(await desk('basketInterrupt').count(),0)
    declined.reject()
    await p.locator('.deskError').filter({hasText:'拒絕'}).waitFor()
    assert.equal(fills.length,beforeFills)
    assert.equal(signatures.length,beforeSigns+1)
    const firstWallet=waitEvent('signature')
    await click('basketDirect')
    const first=await firstWallet
    assert.equal(fills.length,beforeFills)
    assert.equal(swap.outputMint,wbtc.id)
    const secondWallet=waitEvent('signature')
    await p.evaluate(()=>{window.onStrategyVisibility(false);window.onStrategyVisibility(true)})
    first.approve()
    const second=await secondWallet
    assert.equal(fills.length,beforeFills+1)
    assert.equal(swap.outputMint,jup.id)
    assert.equal(signatures.length,beforeSigns+3)
    assert.equal(await desk('sign').count(),0)
    second.approve()
    await p.locator('.deskNotice').filter({hasText:'批次交易已完成'}).waitFor()
    holdSignatures=false
    assert.deepEqual(fills.slice(beforeFills),[[usdc.id,wbtc.id,'50000000'],[usdc.id,jup.id,'50000000']])
    await click('return')
    await type('basketAmount','100')
    await click('basketPreview')
    await desk('basketNext').waitFor()
    assert.equal(await toggleReview(),'false')
    console.log('PASS: skip before and during quotes, retry or simulation, stop on rejection and open each next wallet only after confirmation')

    // The first wallet GET fails. Save it and go straight to the second wallet
    // prompt. Only the user can bring back and sign the deferred swap.
    const quoteReads=from=>calls.slice(from).filter(r=>r.startsWith('/swap/v2/order?'))
    const noOrder=calls.length,noSign=signatures.length,noFill=fills.length,beforeAlerts=notices.length
    const pulse=()=>p.evaluate(id=>window.onTradeRetry(id,'tick'),retry.id)
    await click('basketToggleReview')
    missingWalletOrders=1
    holdSignatures=true
    const nextPrompt=waitEvent('signature')
    await click('basketDirect')
    const walletPrompt=await nextPrompt
    assert.equal(swap.outputMint,jup.id)
    assert.deepEqual(quoteReads(noOrder).map(r=>new URL(r,origin).searchParams.get('outputMint')),[wbtc.id,jup.id])
    assert.equal(await desk('sign').count(),0)
    assert.equal(fills.length,noFill)
    const [deferred]=JSON.parse(skippedStore).entries
    assert.equal(deferred.rows[0].asset.id,wbtc.id)
    assert.equal(deferred.amount,'50')
    assert.equal(deferred.locked,false)
    walletPrompt.approve()
    await p.locator('.desk:not([inert]) .deferredPanel').waitFor()
    holdSignatures=false
    assert.deepEqual(fills.slice(noFill),[[usdc.id,jup.id,'50000000']])
    assert.equal(signatures.length,noSign+1)
    assert.match(await p.innerText('.deferredPanel'),/WBTC.*|背景重試/)
    await shot('basket-deferred')
    await p.locator('nav [data-action=home]').click()
    missingWalletOrders=1
    await pulse()
    simulationError={err:{InstructionError:[0,{Custom:6001}]}}
    await pulse()
    assert.equal(notices.length,beforeAlerts)
    simulationError=null
    await pulse()
    assert.deepEqual(notices.slice(beforeAlerts),['review'])
    assert.match(await p.innerText('#status'),/WBTC.*模擬/)
    assert.equal(await p.locator('nav.retryReady').count(),1)
    const prepared=calls.length
    await pulse()
    assert.equal(calls.length,prepared)
    await p.evaluate(()=>window.showTradeRetry())
    await desk('basketOpenDeferred:0').waitFor()
    await shot('basket-deferred-ready')
    await click('basketOpenDeferred:0')
    await desk('sign').waitFor()
    assert.equal(await toggleReview(),'false')
    assert.equal(signatures.length,noSign+1)
    assert.equal(fills.length,noFill+1)
    assert.equal(quoteReads(prepared).length,0)
    assert.match(await p.innerText('.deskReview'),/WBTC/)
    retryingSaved=true
    await click('sign')
    await p.locator('.deskNotice').filter({hasText:'批次交易已完成'}).waitFor()
    retryingSaved=false
    assert.equal(signatures.length,noSign+2)
    assert.deepEqual(fills.slice(noFill),[[usdc.id,jup.id,'50000000'],[usdc.id,wbtc.id,'50000000']])
    assert.deepEqual(JSON.parse(skippedStore).entries,[])
    assert.equal(calls.slice(noOrder).filter(r=>r==='/swap/v2/execute').length,2)
    await click('return')
    await type('basketAmount','100')
    const fastStart=calls.length
    await click('basketFast')
    await desk('basketDirect').waitFor()
    assert.equal(await toggleReview(),'true')
    assert.deepEqual(quoteReads(fastStart),[])
    missingWalletOrders=2
    await click('basketDirect')
    await p.locator('.desk:not([inert]) .deferredPanel').waitFor()
    assert.equal(JSON.parse(skippedStore).entries.length,2)
    assert.equal(signatures.length,noSign+2)
    missingRoutes.add(wbtc.id)
    await pulse()
    await desk('basketOpenDeferred:1').waitFor()
    assert.equal(await desk('basketOpenDeferred:0').count(),0)
    assert.deepEqual(notices.slice(beforeAlerts),['review','review'])
    missingRoutes.clear()
    await pulse()
    assert.deepEqual(notices.slice(beforeAlerts),['review','review','review'])
    await desk('basketOpenDeferred:0').waitFor()
    await shot('basket-deferred-both')
    assert.equal(signatures.length,noSign+2)
    assert(quoteReads(fastStart).every(r=>new URL(r,origin).searchParams.get('taker')===owner))
    const lastId=retry.id
    // A late tap must replace the expired transaction without signing or
    // emitting a second alert for the same recovery.
    const expiredAt=calls.length
    await p.evaluate(()=>{window.realNow=Date.now;Date.now=()=>window.realNow()+21000})
    await click('basketOpenDeferred:1')
    await renewed.waitFor()
    assert.equal(await desk('sign').isEnabled(),true)
    assert.equal(quoteReads(expiredAt).length,1)
    assert.match(await p.innerText('.deskReview'),/JUP/)
    assert.equal(signatures.length,noSign+2)
    assert.equal(notices.length,beforeAlerts+3)
    await p.evaluate(()=>{Date.now=window.realNow;delete window.realNow})
    await click('return')
    await click('basketStopDeferred')
    await p.evaluate(id=>window.onTradeRetry(id,'tick'),lastId)
    assert.equal(await desk('basketOpenDeferred:0').count(),0)
    assert.equal(JSON.parse(skippedStore).entries.length,2)
    await click('return')
    // The same clock can hand off a recovered public quote to the deferred
    // queue when its first wallet GET fails. The next review stays in focus.
    await type('basketAmount','104')
    missingRoutes.add(wbtc.id)
    await click('basketPreview')
    await click('basketRetryStart')
    await desk('basketRetryStop').waitFor()
    const sharedId=retry.id
    missingRoutes.clear()
    missingWalletOrders=1
    await pulse()
    await desk('sign').waitFor()
    assert.equal(retry.id,sharedId)
    assert.match(await p.innerText('.deferredSummary'),/WBTC/)
    assert.match(await p.innerText('.deskReview'),/JUP/)
    await pulse()
    assert.match(await p.innerText('.deferredSummary'),/已通過模擬/)
    assert.match(await p.innerText('.deskReview'),/JUP/)
    assert.equal(signatures.length,noSign+2)
    await click('return')
    await click('return')
    // Never advance silently if the skipped order could not be saved.
    const savedBeforeFailure=skippedStore
    await type('basketAmount','106')
    await click('basketFast')
    missingWalletOrders=1
    failSkippedWrite=true
    await click('basketDirect')
    await p.locator('.deskError').filter({hasText:'無法讀寫待重試清單'}).waitFor()
    failSkippedWrite=false
    assert.equal(skippedStore,savedBeforeFailure)
    assert.equal(await desk('basketStopDeferred').count(),0)
    assert.equal(signatures.length,noSign+2)
    await click('return')
    await click('basketMode:dca')
    assert.equal(await desk('basketFast').count(),0)
    console.log('PASS: defer failed wallet GETs, progress remaining swaps, alert once per validated recovery and require a fresh tap')

    // A phone-signed CI build may be the only Salmon installation. Discover it
    // on refresh and verify its own certificate without opening a wallet.
    await start()
    const previousLaunches=launches.length,previousRequests=calls.length
    const walletNames=()=>p.locator('.deskSheet .deskChoice b').allTextContents()
    const testName='Salmon Wallet · MWA Test',communityName='Salmon Wallet · Community'
    options.salmon='missing'
    await click('connect');await desk('wallet:salmon').waitFor()
    options.salmonTest='unverified'
    await click('refreshWallets');await desk('wallet:salmonTest').waitFor()
    assert.deepEqual(await walletNames(),[testName,'Gem Wallet'])
    assert.match(await desk('wallet:salmonTest').innerText(),/已安裝.*核對簽署憑證/)
    await shot('salmon-detected')
    await trust('wallet:salmonTest','salmonTest','cancel')
    await desk('wallet:salmonTest').waitFor()
    assert.equal(options.salmonTestFingerprint,'')
    assert.equal(await p.locator('.deskError').count(),0)
    await click('return')
    await click('settings');await click('salmonIdentity:salmonTest')
    await p.getByText('io.github.togekk39.salmonwallet.mwatest',{exact:true}).waitFor()
    assert.equal(await p.getByText(fingerprint,{exact:true}).count(),0)
    assert.equal(await p.getByText(certificates.salmonTest,{exact:true}).count(),0)
    await desk('trustInstalled').waitFor()
    await shot('salmon-verification')
    await click('return');await click('return')
    await click('connect')
    for(const failure of ['changed','wallet-unavailable']){
      await trust('wallet:salmonTest','salmonTest',failure)
      await p.locator('.deskSheet .deskError').waitFor()
      assert.equal(options.salmonTestFingerprint,'')
      assert.equal(options.salmonFingerprint,fingerprint)
      assert.equal(launches.length,previousLaunches)
    }
    await trust('wallet:salmonTest','salmonTest','trusted')
    await desk('wallet:salmonTest').filter({hasText:'非官方測試版'}).waitFor()
    assert.equal(options.salmonTestFingerprint,certificates.salmonTest)
    assert.equal(options.salmonFingerprint,fingerprint)
    assert.equal(options.salmonCommunityFingerprint,'')
    assert.equal(await p.evaluate(()=>window.copied),undefined)
    await click('wallet:salmonTest');await desk('probeSalmon').waitFor()
    assert.match(await p.innerText('.deskSheet'),/非官方測試版/)
    await shot('salmon-test')
    assert.equal(launches.length,previousLaunches)
    await click('probeSalmon')
    await p.getByText(owner,{exact:true}).waitFor()
    assert.match(await p.innerText('.deskSheet'),/Solana Devnet/)
    await click('return');await desk('wallet:salmonTest').waitFor()
    assert.deepEqual(launches.slice(previousLaunches),['salmonTest.probe'])
    await click('return')
    assert.equal(await desk('accounts').count(),0)
    assert.equal(calls.length,previousRequests)

    // Each installed package is individually selectable. A Devnet check is
    // separate from approving a mainnet account, even after a successful probe.
    options.salmon='mwa'
    options.salmonCommunity='unverified'
    const oldSigner='aa86'.repeat(16)
    options.salmonCommunityFingerprint=oldSigner
    await click('connect');await desk('wallet:salmonCommunity').waitFor()
    assert.deepEqual(await walletNames(),['Salmon Wallet',testName,communityName,'Gem Wallet'])
    await trust('wallet:salmonCommunity','salmonCommunity','changed')
    await p.locator('.deskSheet .deskError').waitFor()
    assert.equal(options.salmonCommunityFingerprint,oldSigner)
    assert.equal(options.salmonTestFingerprint,certificates.salmonTest)
    await trust('wallet:salmonCommunity','salmonCommunity','trusted')
    await desk('wallet:salmonCommunity').filter({hasText:'直接授權'}).waitFor()
    assert.equal(options.salmonCommunityFingerprint,certificates.salmonCommunity)
    assert.equal(launches.length,previousLaunches+1)
    await click('wallet:salmonCommunity');await desk('accounts').waitFor()
    await click('accounts');await p.getByText(communityName,{exact:true}).waitFor()
    await click('disconnect')
    await click('connect');await click('wallet:salmonTest');await desk('confirmSalmon').waitFor()
    assert.deepEqual(launches.slice(previousLaunches),['salmonTest.probe','salmonCommunity.connect'])
    await click('confirmSalmon');await desk('accounts').waitFor()
    await click('accounts');await p.getByText(testName,{exact:true}).waitFor()
    await click('disconnect')
    assert.deepEqual(launches.slice(previousLaunches),['salmonTest.probe','salmonCommunity.connect','salmonTest.connect'])
    assert.equal(calls.length,previousRequests)
    await click('settings')
    for(const wallet of Object.keys(certificates)){
      await click(wallet==='salmon'?'salmonIdentity':'salmonIdentity:'+wallet)
      await p.getByText(certificates[wallet],{exact:true}).waitFor()
      await click('return')
    }
    await click('salmonIdentity:salmonTest');await click('clearFingerprint')
    await desk('salmonIdentity:salmonTest').waitFor()
    assert.equal(options.salmonTestFingerprint,'')
    assert.equal(options.salmonFingerprint,fingerprint)
    assert.equal(options.salmonCommunityFingerprint,certificates.salmonCommunity)
    console.log('PASS: native Salmon trust, stale certificate rejection, isolated pins, Devnet check, explicit mainnet selection and Community coexistence')

    options.salmonTest=options.salmonCommunity='missing'
    await p.addInitScript(()=>{if(window.Luma)window.Luma.language=()=>JSON.stringify({current:'en',mode:'en'})})
    await start()
    await p.setViewportSize({width:320,height:760})
    await click('connect')
    await p.getByRole('dialog',{name:'Connect wallet'}).waitFor()
    await shot('wallet-en')
    await click('return')
    testingStrategy=true
    const before=calls.length,signs=signatures.length
    await click('section:strategy')
    await click('strategyNew')
    await p.locator('[data-choice="strategy.assetId"]').selectOption(wbtc.id)
    await type('strategy.usd','100')
    await type('strategy.pct','5')
    await type('strategy.amount','100')
    await click('strategyPreview')
    await p.getByText('95 USD',{exact:true}).waitFor()
    await shot('strategy-preview')
    await click('strategySave')
    await p.locator('.strategyCard').waitFor()
    const sid=JSON.parse(strategyStore).entries[0].strategy.id
    await click('strategyPause:'+sid)
    await desk('strategyPause:'+sid).filter({hasText:'Resume'}).waitFor()
    await start()
    await click('section:strategy')
    await desk('strategyPause:'+sid).filter({hasText:'Resume'}).waitFor()
    await click('strategyPause:'+sid)
    await desk('strategyPause:'+sid).filter({hasText:'Pause'}).waitFor()
    assert.equal(calls.length,before)
    assert.equal(signatures.length,signs)
    await click('connect');await click('wallet:salmon')
    await click('strategyReview:'+sid)
    await desk('authenticate').waitFor()
    assert.equal(signatures.length,signs)
    await click('authenticate')
    await desk('sign').waitFor()
    assert.deepEqual(signatures.slice(signs),['message'])
    assert.equal(strategyOrders,0)
    await shot('strategy-review')
    await click('sign')
    await p.getByText(depositSignature,{exact:true}).waitFor()
    await click('return')
    assert.equal(await desk('strategyReview:'+sid).count(),0)
    assert.equal(strategyOrders,1)
    assert.deepEqual(signatures.slice(signs),['message','transaction'])
    assert.equal(JSON.parse(strategyStore).entries[0].legs[0].orderId,id)
    console.log('PASS: strategy preview, pause, reload, separate login and deposit approvals, no repeat')
    assert.deepEqual(errors,[])
    console.log('PASS: Android MWA selection, cancellation, rejection, Gem and Salmon, simulated Salmon trade and message signatures, unsupported Osmosis and logout')
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
