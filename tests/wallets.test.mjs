import {test} from 'node:test'
import assert from 'node:assert/strict'
import {SOL,OSMO,mints,ticket,apiBridge,jupiterLimits} from '../app/src/main/assets/trade-core.js'
import {OneKeyWalletConnectAdapter,GemWalletConnectAdapter,Wallets,walletError,hotWallets,walletRoute} from '../app/src/main/assets/wallet-session.js'
import {checkSwapEffects,Jupiter,signSolana} from '../app/src/main/assets/jupiter.js'
import {base58,base64,ed25519,bech32,getTransactionDecoder} from '../app/src/main/assets/vendor/protocol.js'

globalThis.isSecureContext=true
const secret=new Uint8Array(32).fill(7),key=ed25519.getPublicKey(secret),owner=base58.encode(key)
const account=SOL+':'+owner,sign='solana_signTransaction',message='solana_signMessage'
const osmo=bech32.encode('osmo',bech32.toWords(new Uint8Array(20).fill(9)))
const noop=()=>{},deny=()=>assert.fail('unexpected request')
const project='0'.repeat(32) // stubbed SignClient only
function relay({accounts=[account],methods=[sign],request=deny,approve,timeout=5000}={}){
  const events={},ended=[],sessions=new Map(),offers=[]
  let serial=0
  const client={core:{relayer:{transportClose:async()=>{}}},session:{get:k=>sessions.get(k)},
    on:(name,handler)=>{events[name]=handler},request,
    async disconnect({topic}){ended.push(topic)},
    async connect(offer){
      offers.push(offer)
      const topic='pair'+ ++serial
      const session={topic,expiry:Date.now()/1000+120,namespaces:{[Object.keys(offer.optionalNamespaces)[0]]:{accounts,methods}}}
      sessions.set(topic,session)
      return {uri:'wc:'+topic,approval:async()=>{await approve?.();return session}}
    }}
  const wallets=new Wallets(noop,async()=>client,timeout)
  return {events,ended,sessions,wallets,offers}
}
function deferred(){
  let resolve,reject
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no})
  return {promise,resolve,reject}
}
const tick=()=>new Promise(resolve=>setTimeout(resolve,0))

test('OneKey launch and Android foreground return alone cannot authorize an account',async()=>{
  const answer=deferred(),opened=[]
  const {wallets,offers}=relay({approve:()=>answer.promise})
  const pending=wallets.connect(new OneKeyWalletConnectAdapter(project,uri=>opened.push(uri),noop))
  await tick()
  assert.deepEqual(opened,['wc:pair1'])
  assert.equal(wallets.sessions.size,0)
  assert.deepEqual(offers[0].optionalNamespaces.solana.chains,[SOL])
  assert.deepEqual(offers[0].optionalNamespaces.solana.methods,[sign,message])
  answer.resolve()
  const w=await pending
  assert.equal(w.getAccount(),owner)
  assert.deepEqual(w.getCapabilities(),[sign])
  await assert.rejects(new Jupiter(deny,w).authenticate())
  wallets.disconnect()
  assert.throws(()=>w.valid())
})
test('OneKey rejection, wrong mainnet, no transaction capability and send-only sessions never connect',async()=>{
  for(const config of [{approve:async()=>{throw {code:5000}}},{accounts:['solana:devnet:'+owner]},
    {accounts:[]},{methods:[message]},{methods:['solana_signAllTransactions']},{methods:['solana_signAndSendTransaction']}]){
    const {wallets}=relay(config)
    await assert.rejects(wallets.connect(new OneKeyWalletConnectAdapter(project,noop,noop)),
      e=>[5000,'unsupported'].includes(e.code)&&!walletError(e).includes('wc:'))
    assert.equal(wallets.sessions.size,0)
  }
})
test('timeout and cancellation discard late approvals, retry always creates a new pairing',async()=>{
  for(const cancel of [true,false]){
    const approval=deferred(),launched=[]
    const {wallets,ended}=relay({approve:()=>approval.promise,timeout:cancel?500:15})
    const start=()=>wallets.connect(new OneKeyWalletConnectAdapter(project,u=>launched.push(u),noop))
    const pending=start()
    await tick()
    if(cancel)wallets.abort()
    await assert.rejects(pending,{code:cancel?'cancel':'timeout'})
    approval.resolve()
    await tick()
    assert.equal(wallets.sessions.size,0)
    assert.deepEqual(ended,['pair1'])
    await start()
    assert.deepEqual(launched,['wc:pair1','wc:pair2'])
    wallets.disconnect()
  }
})
test('chain change cancels an in-flight request immediately even before the wallet responds',async()=>{
  const wait=deferred(),{wallets,events}=relay({request:()=>wait.promise})
  const wallet=await wallets.open(project,SOL,noop)
  const pending=wallet.signTransaction('unsigned')
  events.session_event({topic:wallet.topic,params:{event:{name:'chainChanged'}}})
  await assert.rejects(pending)
  wait.resolve({signature:'late'})
  assert.equal(wallets.sessions.size,0)
})
function v0(){
  const program=base58.decode('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4')
  return base64.encode(new Uint8Array([1,...new Uint8Array(64),128,1,0,1,2,...key,...program,...new Uint8Array(32),1,1,1,0,1,9,0]))
}
function signed(transaction){
  const tx=getTransactionDecoder().decode(base64.decode(transaction)),bytes=base64.decode(transaction)
  bytes.set(ed25519.sign(tx.messageBytes,secret),1)
  return base64.encode(bytes)
}
test('transaction-only wallet signs v0, verifies identical bytes and never uses sign-and-send or batch signing',async()=>{
  const calls=[]
  const {wallets}=relay({methods:[sign,'solana_signAndSendTransaction','solana_signAllTransactions'],
    request:async({request:{method,params}})=>{calls.push(method);return {transaction:signed(params.transaction)}}})
  const wallet=await wallets.open(project,SOL,noop)
  assert.equal(await signSolana(wallet,v0()),signed(v0()))
  assert.deepEqual(calls,[sign])
  wallets.disconnect()
})
test('only the two official mobile routes qualify, the build ID is used without an end-user form',async()=>{
  assert.deepEqual(Object.keys(hotWallets),['gem','onekey'])
  assert(walletRoute('onekey',{onekey:'onekeyAppLink'}))
  assert(walletRoute('gem',{gem:'gem'}))
  for(const route of ['unverified','missing','unavailable','wc','onekey','https://example.com']){
    assert(!walletRoute('gem',{gem:route}))
  }
  assert(!walletRoute('wc',{wc:'wc'}))
  const wallets=new Wallets(noop,deny)
  await assert.rejects(wallets.connect(new GemWalletConnectAdapter('',deny,deny)))
  await assert.rejects(wallets.connect(new OneKeyWalletConnectAdapter('',deny,deny)))
  assert.equal(wallets.sessions.size,0)
})
test('Gem accepts a signing-only Solana grant with no events and returns a verified v0 signature',async()=>{
  for(const stringify of [false,true]){
    const focused=[]
    const {wallets,offers}=relay({request:async({chainId,request})=>{
      assert.equal(chainId,SOL)
      assert.equal(request.method,sign)
      const tx=getTransactionDecoder().decode(base64.decode(request.params.transaction))
      const out={signature:base58.encode(ed25519.sign(tx.messageBytes,secret))}
      return stringify?JSON.stringify(out):out
    }})
    const w=await wallets.connect(new GemWalletConnectAdapter(project,noop,async(...args)=>focused.push(args)))
    assert.equal(w.name,'Gem Wallet')
    assert.deepEqual(offers[0].optionalNamespaces.solana,{chains:[SOL],methods:[sign,message],events:[]})
    assert.equal(await signSolana(w,v0()),signed(v0()))
    await assert.rejects(w.signMessage('not granted'))
    assert.deepEqual(focused,[['walletFocus','gem']])
    wallets.disconnect()
  }
})
test('Gem and OneKey fail closed when Cosmos Direct or the correct mainnet is missing',async()=>{
  const doc={chainId:OSMO,accountNumber:'376',bodyBytes:'AQI=',authInfoBytes:'AwQ='}
  for(const Adapter of [OneKeyWalletConnectAdapter,GemWalletConnectAdapter]){
    for(const config of [{},{accounts:['cosmos:'+OSMO+':'+osmo],methods:['cosmos_signAmino']}]){
      const {wallets}=relay(config)
      await assert.rejects(wallets.connect(new Adapter(project,noop,noop,OSMO)),{code:'unsupported'})
      assert.equal(wallets.sessions.size,0)
    }
    // Synthetic future support only. Neither published wallet currently grants this namespace.
    const methods=['cosmos_getAccounts','cosmos_signDirect']
    const {wallets}=relay({methods,accounts:['cosmos:'+OSMO+':'+osmo],request:async({chainId,request})=>{
      assert.equal(chainId,'cosmos:osmosis-1')
      assert.equal(request.method,methods[1])
      assert.equal(request.params.signerAddress,osmo)
      assert.deepEqual(request.params.signDoc,doc)
      return {signed:request.params.signDoc}
    }})
    const w=await wallets.connect(new Adapter(project,noop,async()=>{},OSMO))
    assert.deepEqual((await w.request('cosmos_signDirect',{signerAddress:osmo,signDoc:doc})).signed,doc)
    wallets.disconnect()
    await assert.rejects(wallets.connect(new Adapter(project,noop,noop,'noble-1')))
  }
})
test('Gem JSON message signature is normalized and send-only or malformed replies are rejected',async()=>{
  const {wallets}=relay({methods:[message,sign],request:async({request})=>{
    if(request.method===message)return JSON.stringify({signature:base58.encode(ed25519.sign(base58.decode(request.params.message),secret))})
    return 'broadcast-id'
  }})
  const w=await wallets.connect(new GemWalletConnectAdapter(project,noop,async()=>{}))
  const data=new TextEncoder().encode('challenge')
  const reply=await w.signMessage(base58.encode(data))
  assert(ed25519.verify(base58.decode(reply.signature),data,key))
  await assert.rejects(signSolana(w,v0()))
  wallets.disconnect()
})
test('public reads coalesce and expire, taker and execution never cache. Cooldown survives invalidation',async()=>{
  let time=10,limit=false
  const calls=[]
  const api=jupiterLimits(async(service,path)=>{
    calls.push([path,time])
    if(limit)throw Object.assign(Error('rate'),{status:429,retryAfterMs:7000})
    return {num:calls.length}
  },()=>time,async ms=>{time+=ms})
  const quote=()=>api('jup','/swap/v2/order?amount=100')
  const order=()=>api('jup','/swap/v2/order?amount=100&taker=me')
  await Promise.all([quote(),quote()]);await quote()
  assert.equal(calls.length,1)
  await order();await order()
  assert(calls[1][1]-calls[0][1]>=2000)
  await quote()
  assert.equal(calls.length,4)
  limit=true
  await assert.rejects(order(),{status:429,retryAfterMs:7000})
  api.invalidate()
  limit=false
  await assert.rejects(order(),{status:429})
  assert.equal(calls.length,5)
  await api('jup','/swap/v2/execute',{})
  assert.equal(calls.length,6)
  time+=7000
  await order()
  assert.equal(calls.length,7)
})
test('401, 403, 429 and abandoned queued work never trigger transparent retries',async()=>{
  for(const status of [401,403,429]){
    let count=0
    const api=jupiterLimits(apiBridge(async()=>{count++;throw {status,retryAfterMs:1200}}))
    await assert.rejects(api('jup','/swap/v2/execute',{signedTransaction:'private'}),e=>e.status===status&&!e.message.includes('private'))
    assert.equal(count,1)
  }
  const api=jupiterLimits(deny)
  const waiting=api('jup','/trigger/v2/orders/dca',{depositSignedTx:'invalidated'})
  api.invalidate()
  await assert.rejects(waiting)
})
const x=ticket({chain:SOL,base:mints[6],quote:mints[1],side:'buy',amount:'100',mode:'market',bps:'50'})
const balance=(mint,amount)=>({mint,owner,uiTokenAmount:{amount}})
const effects={err:null,preBalances:[30000],postBalances:[25000],preTokenBalances:[balance(x.input.id,String(x.amount))],
  postTokenBalances:[balance(x.output.id,'1000')],fee:5000,innerInstructions:[]}
test('simulated balance deltas reject wrong mint, hidden withdrawals, fee changes, approvals and incomplete RPC',()=>{
  const check=patch=>checkSwapEffects({...effects,...patch},owner,0,x,995n,5000,0n)
  check({})
  for(const patch of [{fee:4900},{postBalances:[0]},{preTokenBalances:[]},{postTokenBalances:[balance(x.output.id,'994')]},
    {postTokenBalances:[balance(mints[5].id,'1000')]},{preTokenBalances:[...effects.preTokenBalances,balance(mints[3].id,'1')]},
    {innerInstructions:null},{innerInstructions:[{instructions:[{programId:'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',parsed:{type:'approve'}}]}]}])
    assert.throws(()=>check(patch))
})
test('Jupiter Swap V2 rechecks fees before signing v0, /execute receives one signed transaction even on timeout',async()=>{
  let fee=5000,signs=0,sends=0
  const quote={inputMint:x.input.id,outputMint:x.output.id,inAmount:String(x.amount),outAmount:'1000',otherAmountThreshold:'995',
    swapMode:'ExactIn',taker:owner,slippageBps:50,transaction:v0(),requestId:'local'}
  const wallet={chain:SOL,account:owner,valid:noop,signTransaction:async tx=>{signs++;return {transaction:signed(tx)}}}
  const api=async(s,path,body)=>{
    if(s==='solana')return {id:1,result:{value:body.method==='getFeeForMessage'?fee:effects}}
    if(path.startsWith('/swap/v2/order?'))return quote
    assert.equal(path,'/swap/v2/execute')
    assert.equal(body.signedTransaction,signed(v0()))
    sends++
    throw Error('timeout')
  }
  const j=new Jupiter(api,wallet)
  const first=await j.prepare(x,{})
  fee++
  await assert.rejects(first.send())
  assert.equal(signs,0)
  fee--
  const next=await j.prepare(x,{})
  assert((await next.send()).pending)
  await assert.rejects(next.send())
  assert.equal(signs,1)
  assert.equal(sends,1)
})
