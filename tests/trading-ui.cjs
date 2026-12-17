// No external requests. Exercise the bundled client with a local relay stub,
// then inject a wallet test double at the module boundary for UI flows.
const {chromium}=require('playwright')
const path=require('node:path'),assert=require('node:assert/strict')
const dir=path.join(__dirname,'../app/src/main/assets')
const origin='https://appassets.androidplatform.net'
const client=String.raw`
import {ed25519,secp256k1,sha256,ripemd160,bech32,base64,base58,SignDoc,getTransactionDecoder} from './protocol.js'
export const SignClient={async init(){
  const sessions=new Map(),secret=new Uint8Array(32).fill(7),key=secp256k1.getPublicKey(secret)
  const sol=base58.encode(ed25519.getPublicKey(secret))
  return {on(){},core:{relayer:{transportClose:async()=>{}}},disconnect:async()=>{},session:{get:id=>sessions.get(id)},
    async connect({optionalNamespaces}){
      const [ns]=Object.keys(optionalNamespaces),{chains:[network],methods}=optionalNamespaces[ns]
      const owner=ns==='solana'?sol:bech32.encode('osmo',bech32.toWords(ripemd160(sha256(key))))
      const session={topic:network,expiry:Date.now()/1000+120,namespaces:{[ns]:{accounts:[network+':'+owner],methods}}}
      sessions.set(network,session)
      return {uri:'wc:local-test',approval:async()=>session}
    },async request({request:{method,params}}){
      if(method==='cosmos_getAccounts')return [{pubkey:base64.encode(key),algo:'secp256k1',address:params.owner||sessions.get('cosmos:osmosis-1').namespaces.cosmos.accounts[0].split(':')[2]}]
      if(method==='cosmos_signDirect'){
        const doc=params.signDoc
        const bytes=SignDoc.encode(SignDoc.fromPartial({...doc,accountNumber:BigInt(doc.accountNumber),
          bodyBytes:base64.decode(doc.bodyBytes),authInfoBytes:base64.decode(doc.authInfoBytes)})).finish()
        return {signed:doc,signature:{pub_key:{value:base64.encode(key)},signature:base64.encode(secp256k1.sign(sha256(bytes),secret).toCompactRawBytes())}}
      }
      if(method==='solana_signTransaction'){
        const tx=getTransactionDecoder().decode(base64.decode(params.transaction))
        return {signature:base58.encode(ed25519.sign(tx.messageBytes,secret))}
      }
      if(method==='solana_signMessage')return {signature:base58.encode(ed25519.sign(base58.decode(params.message),secret))}
      throw Error(method)
    }}
}}`
async function run(){
  const {base58,base64,ed25519,hex,sha256}=await import('../app/src/main/assets/vendor/protocol.js')
  const {mints,coins}=await import('../app/src/main/assets/trade-core.js')
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM})
  try{
    const p=await browser.newPage({viewport:{width:393,height:880},isMobile:true,hasTouch:true,reducedMotion:'reduce',locale:'zh-TW'})
    p.setDefaultTimeout(14000)
    const errors=[],calls=[]
    let realClient=true,project='a'.repeat(32),paired=false,proposal=false,broadcasts=0,filled=false,edits=0,download=false,oneKeyOpened=false
    const options={onekey:'onekey',gem:'gem'}
    const launches=[]
    // Check the SDK output against Trading.pairing without printing the URI on failure.
    const topics=new Set()
    const validPairing=value=>{
      if(value.length>1024||!/^wc:[a-f0-9]{64}@2\?[a-zA-Z0-9_=&%.+-]+$/.test(value))return false
      const [topic,query]=value.split('?'),keys=new Set()
      if(topics.has(topic))return false
      topics.add(topic)
      for(const part of query.split('&')){
        const key=part.split('=')[0]
        if(keys.has(key)||!/^(symKey=[a-f0-9]{64}|relay-protocol=irn|expiryTimestamp=[0-9]{10}|methods=[a-zA-Z0-9_%.-]*)$/.test(part))return false
        keys.add(key)
      }
      return keys.has('symKey')&&keys.has('relay-protocol')
    }
    p.on('pageerror',e=>errors.push(e.message))
    await p.routeWebSocket('**/*',ws=>{
      assert.equal(new URL(ws.url()).hostname,'relay.walletconnect.org')
      ws.onMessage(m=>{
        const {jsonrpc,id,method}=JSON.parse(m)
        if(method==='wc_proposeSession')proposal=true
        if(id)ws.send(JSON.stringify({jsonrpc,id,result:method==='irn_subscribe'?'b'.repeat(64):true}))
      })
    })
    await p.route('**/*',route=>{
      const url=new URL(route.request().url())
      assert.equal(url.origin,origin)
      if(!realClient&&url.pathname==='/vendor/walletconnect.js')
        return route.fulfill({body:client,contentType:'application/javascript'})
      return route.fulfill({path:path.join(dir,url.pathname)})
    })
    const owner=base58.encode(ed25519.getPublicKey(new Uint8Array(32).fill(7)))
    const transaction=base64.encode(new Uint8Array([1,...new Uint8Array(64),1,0,1,2,...base58.decode(owner),
      ...base58.decode('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'),...new Uint8Array(32),1,1,1,0,5,2,32,161,7,0]))
    const id='124182b5-c000-45a8-b74e-3e1d6fca9bfa'
    const mock=({service,path:route,body,patch,token})=>{
      calls.push(route)
      const b=body&&JSON.parse(body)
      if(service==='solana'){
        if(b.method==='simulateTransaction'){
          assert.equal(b.params[1].sigVerify,false)
          const balance=(i,amount)=>({owner,mint:mints[i].id,uiTokenAmount:{amount}})
          return {id:1,result:{value:{err:null,preBalances:[12000],postBalances:[7000],
            preTokenBalances:[balance(1,'150000000')],postTokenBalances:[balance(5,'125000000')],innerInstructions:[]}}}
        }
        const value=b.method==='getAccountInfo'?{owner:'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
          data:{parsed:{type:'mint',info:{isInitialized:true,decimals:b.params[0]===mints[5].id?8:6}}}}:
          b.method==='getTokenAccountsByOwner'?[{account:{data:{parsed:{info:{owner,state:'initialized',mint:b.params[1].mint,tokenAmount:{amount:'500000000',decimals:6}}}}}}]:5000
        return {result:{value},id:1}
      }
      if(route.startsWith('/swap/v2/order?')){
        const q=new URL(route,origin).searchParams
        assert.equal(q.get('inputMint'),mints[1].id)
        assert.equal(q.get('outputMint'),mints[5].id)
        return {swapMode:'ExactIn',taker:q.get('taker'),inAmount:q.get('amount'),inputMint:mints[1].id,outputMint:mints[5].id,
          transaction,requestId:'local',outAmount:'125000000',otherAmountThreshold:'124375000',slippageBps:50,router:'metis'}
      }
      if(route==='/swap/v2/execute'){
        assert.notEqual(b.signedTransaction,transaction)
        broadcasts++
        return {status:'Success',signature:'test-transaction'}
      }
      if(route==='/trigger/v2/auth/challenge')return {type:'message',challenge:'Sign this message to authenticate with Jupiter that you are the owner of '+owner+'.\n\nThis challenge expires at 2027-10-10T00:00:00.000Z with the nonce of '+id+'.'}
      if(route==='/trigger/v2/auth/verify')return {accessToken:'token',refreshToken:'refresh',expiresAt:new Date(Date.now()+120000).toISOString()}
      if(route==='/trigger/v2/auth/logout')return {}
      if(route.startsWith('/trigger/v2/orders/history?'))return {orders:[{id,userPubkey:owner,orderState:'open',orderType:'single',
        triggerCondition:'below',inputMint:mints[1].id,outputMint:mints[5].id,triggerMint:mints[5].id,
        triggerPriceUsd:115.50,initialInputAmount:'150000000',remainingInputAmount:'150000000'}]}
      if(route==='/trigger/v2/orders/price/'+id){
        assert(patch&&token==='token'&&b.triggerPriceUsd===110)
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
    await p.exposeFunction('native',(op,value)=>{
      if(op==='walletOptions')return JSON.stringify(options)
      if(op==='onekeyOpen'){oneKeyOpened=validPairing(value);launches.push(op);return ''}
      if(op==='gemDownload'||op==='onekeyDownload'){download=op;assert.equal(value,'');return ''}
      if(op==='gemOpen'){paired=validPairing(value);launches.push(op);return ''}
      if(op==='tradeConfig'){
        if(value)project=JSON.parse(value).project
        return JSON.stringify({project,hasKey:false})
      }
      if(op==='tradeRequest')return JSON.stringify(mock(JSON.parse(value)))
      return ''
    })
    await p.addInitScript(()=>{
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
    const start=async()=>{await p.goto(origin+'/index.html');await p.locator('nav [data-action=trade]').click();await desk('pick:base').waitFor()}
    const shot=async name=>{
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
      assert.equal(await p.locator('.deskError').count(),0)
      if(process.env.SCREENS)await p.screenshot({path:path.join(process.env.SCREENS,name+'.png')})
    }
    await start()
    assert.equal(calls.length,0)
    await click('connect')
    await p.getByRole('dialog').waitFor()
    await shot('wallet-sheet')
    assert.deepEqual(await p.locator('.deskSheet .deskChoice b').allTextContents(),['Gem Wallet','OneKey'])
    await click('wallet:gem')
    await p.getByText('等待錢包授權').waitFor()
    assert(proposal&&paired)
    assert.deepEqual(launches,['gemOpen'])
    assert.equal(await p.locator('.deskSheet .deskQr, .deskSheet input').count(),0)
    await click('return')
    options.onekey='missing'
    await click('connect');await click('wallet:onekey');await click('download');assert.equal(download,'onekeyDownload')
    await click('return');await click('return')
    options.onekey='onekey'
    await type('amount','55')
    await click('connect');await click('wallet:onekey')
    assert(!oneKeyOpened)
    await click('probe')
    await p.getByText('等待錢包授權').waitFor()
    assert(oneKeyOpened)
    const other=await browser.newPage()
    await other.bringToFront();await p.bringToFront();await other.close()
    await p.getByText('等待錢包授權').waitFor()
    assert.equal(await desk('accounts').count(),0)
    await click('return')
    assert.equal(await p.inputValue('[data-field=amount]'),'55')
    options.gem='unverified'
    await click('connect');await click('wallet:gem')
    assert.equal(await desk('probe').count(),0)
    await click('return');await click('return')
    options.gem='missing'
    await click('connect');await click('wallet:gem');await click('download');assert.equal(download,'gemDownload')
    await click('return');await click('return')
    options.gem='gem'
    assert.deepEqual(launches,['gemOpen','onekeyOpen'])
    realClient=false
    await start()
    await type('amount','41')
    await click('connect');await click('wallet:gem')
    await desk('preview').waitFor()
    assert.equal(await p.inputValue('[data-field=amount]'),'41')
    await click('accounts');await p.getByText(owner,{exact:true}).waitFor()
    project=''
    await click('switch:0');await p.getByRole('dialog').waitFor()
    await shot('hot-missing')
    assert.equal(await p.locator('[data-field=project]').count(),0)
    await click('wallet:gem')
    assert.equal(await desk('probe').count(),0)
    assert.equal(launches.length,3)
    await click('return');await click('return')
    await click('settings')
    assert.equal(await p.locator('[data-field=project]').count(),0)
    await click('custom')
    await click('restore')
    await click('settings');await click('custom')
    await type('project','0'.repeat(32));await click('save')
    await click('pick:base');await type('search','NVDAx');await click('choose:0')
    await type('amount','150')
    await p.locator('h1').first().click()
    await shot('trade-market')
    await click('quote')
    await p.locator('#deskOutput').filter({hasText:'1.25 NVDAx'}).waitFor()
    await shot('trade-quote')
    assert(!broadcasts)
    await click('connect');await click('wallet:gem');await click('preview');await desk('sign').waitFor()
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
    await p.evaluate(()=>document.documentElement.dataset.theme='oled')
    await click('connect');await desk('wallet:gem').waitFor()
    await shot('osmosis-sheet')
    await p.getByText(/這兩款錢包目前都未提供/).waitFor()
    // Test existing Osmosis logic using an explicit, mocked future Direct grant.
    await click('wallet:gem');await click('probe');await desk('preview').waitFor()
    await click('mode:limit');await type('amount','30');await type('price','0.02')
    await p.locator('h1').first().click()
    assert.match(await p.innerText('#deskLimit'),/1500 OSMO/)
    await p.evaluate(()=>document.documentElement.dataset.theme='dark')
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
    await click('accounts');await click('disconnect')
    await desk('connect').waitFor()
    assert.equal(broadcasts,2)
    await p.addInitScript(()=>{window.Luma.language=()=>JSON.stringify({current:'en',mode:'en'})})
    await start()
    await click('connect')
    await p.getByRole('dialog',{name:'Connect wallet'}).waitFor()
    await shot('wallet-en')
    assert.deepEqual(errors,[])
    console.log('PASS: bilingual wallet sheets, Gem and OneKey intents, warm return, missing service, WalletConnect, settings, quotes, simulated Solana and Cosmos signatures, Jupiter authentication, amend, cancel guard, partial claim, funds and logout')
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
