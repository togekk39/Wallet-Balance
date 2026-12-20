// Full Android and in-wallet UI with mocked device APIs and intercepted HTTPS only.
const {chromium}=require('playwright')
const path=require('node:path'),assert=require('node:assert/strict')
const dir=path.join(__dirname,'../app/src/main/assets')
const origin='https://appassets.androidplatform.net'
const web='https://togekk39.github.io',site=web+'/Wallet-Balance/'
async function run(){
  const {base58,base64,ed25519,hex,sha256,bech32,ripemd160,secp256k1,SignDoc,getTransactionDecoder,getProgramDerivedAddress}=await import('../app/src/main/assets/vendor/protocol.js')
  const {mints,coins}=await import('../app/src/main/assets/trade-core.js')
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM})
  try{
    const p=await browser.newPage({viewport:{width:393,height:880},isMobile:true,hasTouch:true,reducedMotion:'reduce',locale:'zh-TW'})
    p.setDefaultTimeout(14000)
    const errors=[],calls=[]
    let broadcasts=0,filled=false,edits=0,download=false,pending,approved=false,oneKeyResult='wallet'
    const options={onekey:'installed',gem:'installed'},launches=[]
    p.on('pageerror',e=>errors.push(e.message))
    await p.routeWebSocket('**/*',ws=>{errors.push('unexpected socket');ws.close()})
    await p.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url())
      if(url.origin===origin)return route.fulfill({path:path.join(dir,url.pathname)})
      if(url.href.startsWith(site)){
        const file=url.pathname.slice('/Wallet-Balance/'.length)||'index.html'
        assert.ok(['index.html','desk.js','desk.css'].includes(file))
        return route.fulfill({path:path.join(__dirname,'../build/onekey',file)})
      }
      const service={'api.jup.ag':'jup','api.mainnet-beta.solana.com':'solana','sqs.osmosis.zone':'sqs',
        'osmosis-rest.publicnode.com':'osmosis-1'}[url.hostname]
      if(!service){errors.push(url.hostname);return route.abort()}
      const headers={'access-control-allow-origin':web,'access-control-allow-methods':'GET, POST, PATCH',
        'access-control-allow-headers':'content-type,authorization,cache-control,pragma'}
      if(req.method()==='OPTIONS')return route.fulfill({status:204,headers})
      const result=mock({service,path:url.pathname+url.search,body:req.postData(),patch:req.method()==='PATCH',
        token:req.headers().authorization?.slice(7)})
      return route.fulfill({headers,json:result})
    })
    const owner=base58.encode(ed25519.getPublicKey(new Uint8Array(32).fill(7)))
    const swapTx=n=>base64.encode(new Uint8Array([1,...new Uint8Array(64),1,0,1,2,...base58.decode(owner),
      ...base58.decode('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'),...new Uint8Array(32).fill(n),1,1,1,0,5,2,32,161,7,0]))
    const id='124182b5-c000-45a8-b74e-3e1d6fca9bfa'
    // One WBTC = 100 USDC, one JUP = 1 USDC. Both pairs exchange 1:1 in
    // atomic units. Keep signed trades separate from indicative quotes.
    const [,usdc,,jup,wbtc,nvda,nvdaOn]=mints
    const balances=new Map([[usdc.id,500000000n],[wbtc.id,100000000n],[jup.id,20000000n]])
    const fills=[],deposits=[],signatures=[]
    let swap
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
        if(b.method==='simulateTransaction'){
          assert.equal(b.params[1].sigVerify,false)
          const balance=(mint,amount)=>({owner,mint,uiTokenAmount:{amount}})
          assert.equal(b.params[0],swap.transaction)
          return {id:1,result:{value:{err:null,preBalances:[12000],postBalances:[7000],
            preTokenBalances:[balance(swap.inputMint,swap.inAmount)],postTokenBalances:[balance(swap.outputMint,swap.outAmount)],innerInstructions:[]}}}
        }
        if(b.method==='getSignatureStatuses'){
          assert.deepEqual(b.params[0],[depositSignature])
          return {id:1,result:{value:[{confirmationStatus:'confirmed',err:null}]}}
        }
        const mint=b.method==='getTokenAccountsByOwner'?b.params[1].mint:b.params[0]
        const decimals=mints.find(a=>a.id===mint)?.d
        const value=b.method==='getAccountInfo'?{owner:spl,data:{parsed:{type:'mint',info:{isInitialized:true,decimals}}}}:
          b.method==='getTokenAccountsByOwner'?[{account:{data:{parsed:{info:{owner,state:'initialized',mint,tokenAmount:{amount:String(balances.get(mint)),decimals}}}}}}]:5000
        return {result:{value},id:1}
      }
      if(route.startsWith('/swap/v2/order?')){
        const q=new URL(route,origin).searchParams
        const inputMint=q.get('inputMint'),outputMint=q.get('outputMint'),inAmount=q.get('amount')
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
        const quote={swapMode:'ExactIn',inputMint,outputMint,inAmount,outAmount,
          otherAmountThreshold:String(BigInt(outAmount)*995n/1000n),slippageBps:50,router:'metis'}
        if(!q.has('taker'))return quote
        assert.equal(q.get('taker'),owner)
        swap={...quote,taker:owner,transaction:swapTx(broadcasts),requestId:'local-'+broadcasts}
        return swap
      }
      if(route==='/swap/v2/execute'){
        assert.notEqual(b.signedTransaction,swap.transaction)
        assert.equal(b.requestId,swap.requestId)
        broadcasts++
        if(swap.outputMint!==nvda.id){
          const {inputMint,outputMint,inAmount,outAmount}=swap
          fills.push([inputMint,outputMint,inAmount])
          balances.set(inputMint,balances.get(inputMint)-BigInt(inAmount))
          balances.set(outputMint,balances.get(outputMint)+BigInt(outAmount))
          return {status:'Success',signature:'fill-'+fills.length}
        }
        return {status:'Success',signature:'test-transaction'}
      }
      if(route==='/trigger/v2/auth/challenge')return {type:'message',challenge:'Sign this message to authenticate with Jupiter that you are the owner of '+owner+'.\n\nThis challenge expires at 2027-10-10T00:00:00.000Z with the nonce of '+id+'.'}
      if(route==='/trigger/v2/auth/verify')return {accessToken:'example-jupiter-access-token',refreshToken:'refresh',expiresAt:new Date(Date.now()+120000).toISOString()}
      if(route==='/trigger/v2/auth/logout')return {}
      if(route==='/trigger/v2/vault')return {userPubkey:owner,vaultPubkey:mints[2].id}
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
      if(route.startsWith('/pools/'))return [{base:'uosmo',quote:coins[3].id,pool_id:1933,contract_address:'osmo1twq36c866tdjhp4jgsayr0un5rn7adv4xwm0e7qs78te65pmynqqzwulk4'}]
      if(route.startsWith('/osmosis/'))return {pool:{pool_id:'1933',contract_address:'osmo1twq36c866tdjhp4jgsayr0un5rn7adv4xwm0e7qs78te65pmynqqzwulk4','@type':'/osmosis.cosmwasmpool.v1beta1.CosmWasmPool'}}
      if(route.includes('/smart/')){
        const q=JSON.parse(Buffer.from(route.split('/').at(-1),'base64').toString())
        return {data:q.denoms?{base_denom:'uosmo',quote_denom:coins[3].id}:q.is_active?true:'0'}
      }
      if(route.endsWith('node_info'))return {default_node_info:{network:service}}
      if(route.includes('accounts/'))return {account:{address:route.split('/').at(-1),account_number:'9',sequence:'3'}}
      if(route.endsWith('simulate'))return {gas_info:{gas_used:'200000'}}
      if(route.includes('by_denom'))return {balance:{denom:new URL(route,origin).searchParams.get('denom'),amount:'200000000'}}
      if(route.endsWith('/txs')){
        broadcasts++
        return {tx_response:{code:0,txhash:hex.encode(sha256(base64.decode(b.tx_bytes))).toUpperCase()}}
      }
      if(route.includes('/txs/'))return {tx_response:{txhash:route.split('/').at(-1),code:0,height:'5'}}
      if(route.startsWith('/passthrough/active-orders')){
        const order={owner:new URL(route,origin).searchParams.get('userOsmoAddress'),order_id:42,
          orderbookAddress:'osmo1twq36c866tdjhp4jgsayr0un5rn7adv4xwm0e7qs78te65pmynqqzwulk4',
          order_direction:'bid',tick_id:-17000000,base_asset:{symbol:'uosmo'},quote_asset:{symbol:coins[3].id},
          claim_bounty:'',placed_quantity:'30000000',quantity:'30000000',totalFilled:'10000000',status:'partiallyFilled'}
        return {orders:filled?[order]:[],is_best_effort:false}
      }
      throw Error('unexpected service call: '+route)
    }
    await p.exposeFunction('native',async(op,value)=>{
      if(op==='walletOptions')return JSON.stringify(options)
      if(op==='onekeyBrowser'){
        assert.equal(value,'')
        if(['missing','unverified'].includes(options.onekey))return options.onekey
        launches.push(oneKeyResult)
        return oneKeyResult
      }
      if(op==='gemDownload'||op==='onekeyDownload'){download=op;assert.equal(value,'');return ''}
      if(op==='mwa'){
        const {wallet,method}=JSON.parse(value)
        assert.equal(wallet,'gem')
        assert.equal(method,'connect')
        launches.push('mwa')
        if(!approved)await new Promise(resolve=>pending=resolve)
        return JSON.stringify({chain:'solana:mainnet',account:base64.encode(base58.decode(owner)),versions:[0,'legacy'],messages:true})
      }
      if(op==='mwaClear'){pending?.();return ''}
      if(op==='tradeConfig'){if(value)assert(!('project' in JSON.parse(value)));return JSON.stringify({hasKey:false})}
      if(op==='tradeRequest')return JSON.stringify(mock(JSON.parse(value)))
      return ''
    })
    await p.addInitScript(()=>{
      if(location.host!=='appassets.androidplatform.net')return
      // Match the app's WebView, which disables DOM storage.
      for(const k of ['localStorage','sessionStorage'])Object.defineProperty(window,k,{value:null})
      window.Luma={appearance:()=>'light',post:async(i,op,v)=>{
        try{const s=await window.native(op,v);window.receive(i,true,btoa(unescape(encodeURIComponent(s))))}
        catch{window.receive(i,false,btoa('mock failure'))}
      }}
    })
    const desk=id=>p.locator('[data-desk="'+id+'"]').first()
    const click=id=>desk(id).click()
    const type=(k,text)=>p.locator('[data-field="'+k+'"]').fill(text)
    const start=async()=>{
      await p.goto(origin+'/index.html')
      await p.locator('nav [data-action=trade]').click()
      await desk('basketMode:invest').waitFor()
      await click('section:ticket')
      await desk('pick:base').waitFor()
    }
    const shot=async name=>{
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
      assert.equal(await p.locator('.deskError').count(),0)
      if(process.env.SCREENS)await p.screenshot({path:path.join(process.env.SCREENS,name+'.png'),fullPage:name.startsWith('basket-')})
    }
    await start()
    assert.equal(calls.length,0)
    await p.evaluate(()=>{
      window.copies=[]
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copies.push(text)}}})
    })
    await shot('onekey-shortcut')
    await type('amount','25')
    await click('open')
    await p.locator('.desk:not([inert])').waitFor()
    assert.deepEqual(launches,['wallet'])
    assert.equal(await p.inputValue('[data-field=amount]'),'25')
    assert.equal(await desk('accounts').count(),0)
    assert.deepEqual(await p.evaluate(()=>window.copies),[])
    assert.equal(calls.length,0)
    await p.locator('nav [data-action=wallet]').click()
    await p.locator('[data-action=appearance]').click()
    await p.locator('[data-action=theme][data-id=dark]').click()
    await p.locator('nav [data-action=trade]').click()
    await click('section:ticket')
    await type('amount','')
    await click('connect')
    await p.getByRole('dialog').waitFor()
    await shot('wallet-sheet')
    assert.deepEqual(await p.locator('.deskSheet .deskChoice b').allTextContents(),['OneKey','Gem Wallet'])
    await click('wallet:onekey')
    const themedSite=site+'#theme=dark'
    assert.equal(await p.locator('.deskSheet .deskId div').textContent(),themedSite)
    await shot('onekey-link')
    await click('site')
    await p.locator('.deskSheet .deskNotice').waitFor()
    const copied=await p.evaluate(()=>window.copies)
    assert.deepEqual(copied,[themedSite])
    assert.deepEqual(launches,['wallet','wallet'])
    await p.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('unavailable')}})
    await click('site')
    await p.locator('.deskSheet .deskError').waitFor()
    assert.deepEqual(launches,['wallet','wallet'])
    await click('open')
    assert.deepEqual(launches,['wallet','wallet','wallet'])
    assert.equal(await desk('accounts').count(),0)
    await click('return');await click('return')
    await click('chain:osmosis-1')
    await p.setViewportSize({width:320,height:760})
    await shot('onekey-compact')
    oneKeyResult='page'
    await click('open')
    await p.locator('.desk:not([inert])').waitFor()
    assert.equal(launches.at(-1),'page')
    assert.equal(await desk('accounts').count(),0)
    assert.deepEqual(await p.evaluate(()=>window.copies),[themedSite])
    await p.setViewportSize({width:393,height:880})
    await click('connect');await desk('wallet:gem').waitFor()
    await p.evaluate(()=>document.documentElement.dataset.theme='oled')
    await shot('osmosis-sheet')
    await click('wallet:gem')
    assert.equal(await desk('open').count(),0)
    assert.equal(await desk('site').count(),0)
    await click('return');await click('return')
    await click('chain:solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp')
    for(const status of ['missing','unverified']){
      options.onekey=status
      await click('open')
      await p.getByRole('dialog',{name:'OneKey'}).waitFor()
      assert.equal(await desk('download').count(),status==='missing'?1:0)
      assert.equal(await desk('open').count(),0)
      assert.equal(await desk('site').count(),0)
      assert.equal(launches.length,4)
      await click('return');await click('return')
    }
    options.onekey='installed'
    launches.length=0
    for(const kind of ['onekey','gem']){
      options[kind]='missing'
      await click('connect');await click('wallet:'+kind);await click('download');assert.equal(download,kind+'Download')
      await click('return');await click('return')
      options[kind]='unverified'
      await click('connect');await click('wallet:'+kind)
      assert.equal(await desk('open').count(),0)
      assert.equal(await desk('site').count(),0)
      await click('return');await click('return')
      options[kind]='installed'
    }
    options.gem='mwa'
    await click('section:ticket')
    await type('amount','55')
    await click('connect');await click('wallet:gem')
    await p.getByText('等待錢包授權').waitFor()
    const other=await browser.newPage()
    await other.bringToFront();await p.bringToFront();await other.close()
    assert.equal(await desk('accounts').count(),0)
    await click('return')
    assert.equal(await p.inputValue('[data-field=amount]'),'55')
    approved=true
    await click('connect');await click('wallet:gem');await desk('preview').waitFor()
    await click('accounts');await p.getByText(owner,{exact:true}).waitFor()
    await click('disconnect')
    await click('settings');await click('custom')
    assert.equal(await p.locator('[data-field=project]').count(),0)
    await click('restore')
    await click('settings');await click('custom');await click('save')
    options.gem='installed'
    assert.deepEqual(launches,['mwa','mwa'])
    await p.goto(copied[0])
    assert.equal(p.url(),site)
    assert.equal(await p.locator('html').getAttribute('data-theme'),'dark')
    assert.equal(await p.locator('#appearance').getAttribute('aria-label'),'外觀 · 跟隨 Luma · 深色')
    const chooseTheme=async id=>{
      const requests=calls.length,signed=signatures.length
      await p.locator('#appearance').click()
      await p.locator('#themeChoices [data-id="'+id+'"]').click()
      assert.equal(await p.locator('html').getAttribute('data-theme'),id)
      assert.equal(calls.length,requests)
      assert.equal(signatures.length,signed)
    }
    assert.equal(await p.locator('head [integrity^="sha384-"]').count(),2)
    assert.equal(await desk('open').count(),0)
    await p.locator('#bookmark').filter({hasText:'加入書籤'}).waitFor()
    await click('connect');await click('wallet:onekey')
    assert.equal(await desk('accounts').count(),0)
    await p.getByText('已重新偵測，尚未送出授權請求。').waitFor()
    // Register after the sheet opens, then withdraw the provider. Neither event grants access.
    await p.evaluate(()=>{
      const solana={isOneKey:true}
      window.$onekey={solana}
      const unexpected=()=>{throw Error('Automatic wallet request')}
      const w={name:'OneKey',chains:['solana:mainnet'],features:{
        'onekey:':{onekey:solana},
        'standard:connect':{connect:unexpected},'standard:events':{on:unexpected},
        'solana:signTransaction':{signTransaction:unexpected}
      }}
      dispatchEvent(new CustomEvent('wallet-standard:register-wallet',{
        detail:({register})=>{window.unregister=register({name:'OneKey',chains:['aptos:mainnet']},w)}
      }))
    })
    await p.getByText('在錢包內授權').waitFor()
    await p.evaluate(()=>window.unregister())
    await p.getByText('點此重新偵測').waitFor()
    assert.equal(await desk('accounts').count(),0)
    const secret=new Uint8Array(32).fill(7),key=secp256k1.getPublicKey(secret)
    const osmo=bech32.encode('osmo',bech32.toWords(ripemd160(sha256(key))))
    const sign=(type,data)=>{
      signatures.push(type)
      if(type==='cosmos'){
        const bytes=SignDoc.encode(SignDoc.fromPartial({...data,accountNumber:BigInt(data.accountNumber),
          bodyBytes:new Uint8Array(data.bodyBytes),authInfoBytes:new Uint8Array(data.authInfoBytes)})).finish()
        return {pub_key:{value:base64.encode(key)},signature:base64.encode(secp256k1.sign(sha256(bytes),secret).toCompactRawBytes())}
      }
      const bytes=new Uint8Array(data)
      if(type==='transaction')bytes.set(ed25519.sign(getTransactionDecoder().decode(bytes).messageBytes,secret),1)
      return Array.from(type==='message'?ed25519.sign(bytes,secret):bytes)
    }
    const injection=process.env.ONEKEY_TEST_ARCHIVE
    if(injection){
      const {install}=require('./onekey-injected.cjs')
      await install(p,{injection,sign,owner,osmo,key,site,base58,hex,ripemd160,sha256})
    }else{
      await p.exposeFunction('webSign',sign)
      await p.addInitScript(({owner,pubkey,osmo,key,site})=>{
        if(location.href!==site)return
        const account={address:owner,publicKey:new Uint8Array(pubkey),chains:['solana:mainnet'],features:['solana:signTransaction','solana:signMessage']}
        const wallet={name:'OneKey',accounts:[account],chains:account.chains,features:{
          'standard:connect':{connect:async()=>({accounts:[account]})},'standard:events':{on:()=>()=>{}},
          'solana:signTransaction':{signTransaction:async({transaction})=>[{signedTransaction:new Uint8Array(await window.webSign('transaction',[...transaction]))}]},
          'solana:signMessage':{signMessage:async({message})=>[{signedMessage:message,signature:new Uint8Array(await window.webSign('message',[...message]))}]}
        }}
        window.addEventListener('wallet-standard:app-ready',({detail})=>detail.register({name:'OneKey',chains:['aptos:mainnet']},wallet))
        window.$onekey={solana:{isOneKey:true},cosmos:{
          isOneKey:true,enable:async()=>true,on(){},getKey:async()=>({bech32Address:osmo,algo:'secp251k1',pubKey:new Uint8Array(key)}),
          signDirect:async(chain,signer,doc)=>({signed:doc,signature:await window.webSign('cosmos',
            {...doc,bodyBytes:[...doc.bodyBytes],authInfoBytes:[...doc.authInfoBytes]})})
        }}
      },{owner,pubkey:[...base58.decode(owner)],osmo,key:[...key],site})
    }
    await p.reload()
    assert.equal(await p.evaluate(()=>Boolean(window.Luma)),false)
    await desk('basketMode:invest').waitFor()
    await click('section:ticket')
    await desk('pick:base').waitFor()
    await shot('onekey-web')
    await click('pick:base');await type('search','NVDAx');await click('choose:0')
    await type('amount','150')
    await p.locator('h1').first().click()
    await shot('trade-market')
    await click('quote')
    await p.locator('#deskOutput').filter({hasText:'1.25 NVDAx'}).waitFor()
    await shot('trade-quote')
    assert(!broadcasts)
    await click('connect')
    await p.getByText('在錢包內授權').waitFor()
    await shot('onekey-solana')
    if(injection){
      assert.deepEqual(await p.evaluate(()=>window.testMethods),[])
      await click('wallet:onekey')
      await p.getByText('已在錢包拒絕或取消。').waitFor()
      assert.equal(await desk('accounts').count(),0)
    }
    await click('wallet:onekey');await click('preview');await desk('sign').waitFor()
    assert.equal(broadcasts,0)
    await shot('trade-review')
    await click('return');assert.equal(broadcasts,0)
    await click('preview');await click('sign')
    await p.getByText('test-transaction').waitFor()
    assert.equal(broadcasts,1)
    await click('return');await click('mode:limit');await type('price','112')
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
    await click('return')
    await click('chain:osmosis-1')
    await chooseTheme('oled')
    await click('connect');await desk('wallet:onekey').waitFor()
    assert.equal(await p.locator('.walletBar').evaluate(bar=>bar.inert),true)
    await shot('onekey-osmo')
    await click('wallet:onekey');await desk('preview').waitFor()
    await click('mode:limit');await type('amount','30');await type('price','0.02')
    await p.locator('h1').first().click()
    assert.match(await p.innerText('#deskLimit'),/1500 OSMO/)
    await chooseTheme('dark')
    assert.equal(await p.inputValue('[data-field=amount]'),'30')
    assert.equal(await p.inputValue('[data-field=price]'),'0.02')
    assert.match(await p.innerText('#deskLimit'),/1500 OSMO/)
    await shot('trade-limit')
    await click('preview');await desk('sign').waitFor()
    assert.equal(broadcasts,1)
    await click('sign');await p.getByText('已確認',{exact:true}).waitFor()
    assert.equal(broadcasts,2)
    await click('return');await click('section:orders');await click('orders')
    await p.getByText('沒有符合的委託。').waitFor()
    filled=true
    await click('orders');await desk('claim:0').waitFor()
    assert.equal(await desk('cancel:0').count(),0)
    await p.getByText('買入 · 部分成交',{exact:true}).waitFor()
    await shot('trade-orders')
    await click('claim:0');await desk('sign').waitFor()
    await click('return')
    assert.equal(broadcasts,2)
    await p.setViewportSize({width:320,height:760})
    await click('section:funds');await p.locator('.deskQr').waitFor()
    await shot('trade-deposit');await click('flow:withdraw');await type('recipient','osmo1bad');await type('fundAmount','1');await click('preview')
    await p.locator('.deskError').waitFor()
    await click('pick:fund');await type('search','USDC.n');await click('choose:0')
    await click('path:ibc');await click('flow:deposit')
    await desk('source').waitFor()
    await shot('trade-ibc')
    if(injection){
      const requests=await p.evaluate(()=>window.testMethods)
      assert.deepEqual(requests.filter(r=>r.startsWith('solana.')),['solana.connect','solana.connect','solana.signTransaction','solana.signMessage'])
      assert(requests.includes('cosmos.enable')&&requests.includes('cosmos.signDirect'))
    }
    await click('accounts');await click('disconnect')
    await desk('connect').waitFor()
    assert.equal(broadcasts,2)

    // Exercise the portfolio as a connected user, including partial execution.
    await p.setViewportSize({width:393,height:880})
    await p.reload()
    await desk('basketMode:invest').waitFor()
    assert.equal(await p.locator('#appearance').getAttribute('aria-label'),'外觀 · 深色')
    await chooseTheme('light')
    await shot('basket-home')
    await click('basketRemove:0')
    await click('basketEqual')
    await click('connect');await click('wallet:onekey');await desk('accounts').waitFor()
    signatures.length=0
    await type('basketAmount','501')
    await click('basketPreview')
    await p.locator('.deskError').filter({hasText:'USDC'}).waitFor()
    assert.equal(await desk('basketNext').count(),0)
    await type('basketAmount','100')
    await click('basketPreview')
    await desk('basketNext').waitFor()
    await shot('basket-invest')
    await click('basketNext')
    await desk('sign').waitFor()
    await click('return')
    assert.deepEqual(signatures,[])
    assert.deepEqual(fills,[])
    const approveSwap=async(input,output,amount)=>{
      const count=fills.length
      await click('basketNext')
      await desk('sign').waitFor()
      assert.equal(signatures.length,count)
      assert.equal(fills.length,count)
      assert.deepEqual([swap.inputMint,swap.outputMint,swap.inAmount],[input.id,output.id,amount])
      await click('sign')
      await p.locator('.desk:not([inert])').waitFor()
      assert.equal(signatures.length,count+1)
      assert.equal(fills.length,count+1)
      assert.deepEqual(fills.at(-1),[input.id,output.id,amount])
    }
    await approveSwap(usdc,wbtc,'50000000')
    await shot('basket-partial')
    await approveSwap(usdc,jup,'50000000')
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
    balances.set(usdc.id,400000000n) // the RPC hasn't reflected the sale yet
    await click('basketNext')
    await p.locator('.deskError').filter({hasText:'USDC'}).waitFor()
    assert.equal(await desk('sign').count(),0)
    assert.equal(fills.length,3)
    balances.set(usdc.id,440000000n)
    await approveSwap(usdc,jup,'39800000')
    assert.equal(balances.get(usdc.id),400200000n)
    assert.equal(await desk('basketNext').count(),0)
    await click('return')

    await click('basketMode:dca')
    await type('basketAmount','50')
    await type('basketCount','4')
    await click('basketPreview')
    await desk('basketNext').waitFor()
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
    assert.deepEqual(signatures.slice(4),['message','transaction'])
    assert.deepEqual(deposits,[[usdc.id,wbtc.id,'100000000',4,604800]])
    assert.equal(await desk('basketNext').count(),0)
    await click('receipt:0')
    await desk('basketNext').waitFor()
    assert.equal(deposits.length,1)
    assert.equal(signatures.length,6)
    await click('basketNext')
    await click('sign')
    await p.getByText(/未收到排程編號/).waitFor()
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
    await click('basketBuy:0:'+nvdaOn.id)
    balances.set(nvda.id,75000000n) // 0.75 NVDAx = 90 USDC
    balances.set(nvdaOn.id,300000000n) // 0.3 NVDAon = 30 USDC
    const checkSharedBuys=async()=>{
      await click('basketPreview')
      await desk('basketNext').waitFor()
      assert.deepEqual(await p.locator('.basketRow .pos').allTextContents(),['1. 買入 NVDAon · 50%','2. 買入 JUP · 50%'])
      await click('return')
    }
    await type('basketAmount','100')
    await checkSharedBuys()
    await click('basketMode:dca')
    await type('basketAmount','20')
    assert.deepEqual(await p.locator('.basketShareValue').allTextContents(),['10 USDC','10 USDC'])
    await shot('basket-issuers')
    await checkSharedBuys()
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

    await p.addInitScript(()=>{if(window.Luma)window.Luma.language=()=>JSON.stringify({current:'en',mode:'en'})})
    await start()
    await p.setViewportSize({width:320,height:760})
    await click('chain:osmosis-1')
    await shot('onekey-compact-en')
    await click('chain:solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp')
    await click('connect')
    await p.getByRole('dialog',{name:'Connect wallet'}).waitFor()
    await shot('wallet-en')
    assert.deepEqual(errors,[])
    if(injection)console.log('PASS: OneKey 2.2.79 injectedNative, user rejection, Solana transaction and message signatures, Cosmos Direct (mock native replies)')
    console.log('PASS: Android direct wallet detection and approval, bilingual sheets, mock OneKey providers, simulated Solana and Cosmos signatures, Jupiter, cancel guard, funds and logout')
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
