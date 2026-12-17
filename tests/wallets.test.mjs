import {test} from 'node:test'
import assert from 'node:assert/strict'
import {SOL,OSMO,mints,ticket,apiBridge,jupiterLimits} from '../app/src/main/assets/trade-core.js'
import {Wallets,SolanaMobileWalletAdapter,hotWallets,walletRoute} from '../app/src/main/assets/wallet-session.js'
import {checkSwapEffects,Jupiter,signSolana} from '../app/src/main/assets/jupiter.js'
import {base58,base64,ed25519,bech32,getTransactionDecoder,secp256k1,sha256,ripemd160} from '../app/src/main/assets/vendor/protocol.js'

import {oneKey} from '../trading/web/onekey.mjs'
import {endpoint,webRequest} from '../trading/web/api.mjs'
globalThis.isSecureContext=true
const secret=new Uint8Array(32).fill(7),key=ed25519.getPublicKey(secret),owner=base58.encode(key)
const noop=()=>{},deny=()=>assert.fail('unexpected request')
const mainnet='solana:mainnet'
function deferred(){
  let resolve
  const promise=new Promise(done=>resolve=done)
  return {promise,resolve}
}
function page(){
  const scope={location:{protocol:'https:'},isSecureContext:true,$onekey:{solana:{isOneKey:true}}}
  scope.top=scope
  const a={address:owner,publicKey:key,chains:[mainnet],features:['solana:signTransaction','solana:signMessage']}
  const wallet={name:'OneKey',accounts:[a],chains:[mainnet],features:{
    'standard:connect':{connect:async()=>({accounts:wallet.accounts})},
    'standard:events':{on:(event,listener)=>{wallet.notify=listener;return ()=>{wallet.notify=noop}}},
    'solana:signTransaction':{signTransaction:async({account,transaction,chain})=>{
      assert.equal(chain,mainnet)
      assert.equal(account,a)
      return [{signedTransaction:base64.decode(signed(base64.encode(transaction)))}]
    }},
    'solana:signAndSendTransaction':{signAndSendTransaction:deny},
    'solana:signMessage':{signMessage:async({message})=>[{signedMessage:message,signature:ed25519.sign(message,secret)}]}
  }}
  const registry={get:()=>[wallet]}
  const api=oneKey(scope,registry)
  return {scope,wallet,registry,api,wallets:new Wallets(noop)}
}
function v0(){
  const program=base58.decode('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4')
  return base64.encode(new Uint8Array([1,...new Uint8Array(64),128,1,0,1,2,...key,...program,...new Uint8Array(32),1,1,1,0,1,9,0]))
}
function signed(transaction){
  const tx=getTransactionDecoder().decode(base64.decode(transaction)),bytes=base64.decode(transaction)
  bytes.set(ed25519.sign(tx.messageBytes,secret),1)
  return base64.encode(bytes)
}
test('OneKey discovery only accepts a secure top-level page, a unique wallet and its own provider',()=>{
  for(const change of [p=>p.scope.top={},p=>p.scope.isSecureContext=false,p=>p.scope.location.protocol='http:',
    p=>delete p.scope.$onekey,p=>p.wallet.name='Other',p=>p.registry.get=()=>[p.wallet,p.wallet],
    p=>delete p.wallet.features['solana:signTransaction'],p=>p.wallet.chains=['solana:devnet']]){
    const p=page()
    change(p)
    assert.equal(p.api.options(SOL).onekey,'unavailable')
    assert(!p.api.create(SOL).isAvailable())
  }
})
test('OneKey finds Solana beside same-name Aptos, other networks and wallet aliases in any order',async()=>{
  for(const reverse of [true,false]){
    const {api,wallet,wallets,registry,scope}=page()
    wallet.features['onekey:']={onekey:scope.$onekey.solana}
    const other={name:'OneKey',chains:['aptos:mainnet'],features:{'standard:connect':{connect:deny}}}
    const list=[other,{...wallet,name:'Jupiter'},wallet,{...wallet,chains:['solana:devnet']}]
    registry.get=()=>reverse?[...list].reverse():list
    assert.equal(api.options(SOL).onekey,'provider')
    const session=await wallets.connect(api.create(SOL))
    assert.equal(session.provider,wallet)
    assert.equal(await signSolana(session,v0()),signed(v0()))
    wallets.disconnect()
  }
})
test('OneKey rejects conflicting Solana entries, a mismatched binding or non-callable signing',async()=>{
  for(const change of [p=>p.registry.get=()=>[p.wallet,{...p.wallet}],
    p=>p.wallet.features['onekey:']={onekey:{isOneKey:true}},
    p=>p.wallet.features['solana:signTransaction'].signTransaction=true]){
    const p=page()
    change(p)
    assert.equal(p.api.options(SOL).onekey,'unavailable')
    await assert.rejects(p.wallets.connect(p.api.create(SOL)))
    assert.equal(p.wallets.sessions.size,0)
  }
})
test('OneKey accountChanged clears the active grant even before the standard account updates',async()=>{
  const {api,wallet,wallets,scope}=page(),events=new Map()
  const source=scope.$onekey.solana
  source.on=(k,handler)=>events.set(k,handler)
  source.removeListener=(k,handler)=>{if(events.get(k)===handler)events.delete(k)}
  wallet.features['onekey:']={onekey:source}
  const session=await wallets.connect(api.create(SOL))
  events.get('accountChanged')(null)
  assert.equal(wallets.sessions.size,0)
  assert.equal(events.size,0)
  assert.throws(()=>session.valid())
})
test('transaction-only OneKey signs v0, verifies identical bytes and never calls send or batch signing',async()=>{
  const {api,wallet,wallets}=page()
  delete wallet.features['solana:signMessage']
  const session=await wallets.connect(api.create(SOL))
  assert.deepEqual(session.methods,['solana_signTransaction'])
  assert.equal(await signSolana(session,v0()),signed(v0()))
  await assert.rejects(session.signMessage('bad'))
  wallets.disconnect()
  assert.throws(()=>session.valid())
})
test('OneKey refuses unapproved, mismatched, devnet and send-only grants',async()=>{
  for(const change of [p=>p.wallet.accounts=[],p=>p.wallet.accounts[0].address=mints[1].id,
    p=>p.wallet.accounts[0].chains=['solana:devnet'],p=>p.wallet.accounts[0].features=['solana:signAndSendTransaction'],
    p=>p.wallet.features['standard:connect'].connect=async()=>{throw {code:4001}}]){
    const p=page()
    change(p)
    await assert.rejects(p.wallets.connect(p.api.create(SOL)))
    assert.equal(p.wallets.sessions.size,0)
  }
})
test('closing the connection or timeout cannot revive a late OneKey grant',async()=>{
  for(const close of [false,true]){
    const {api,wallet}=page(),answer=deferred()
    const wallets=new Wallets(noop,close?5000:20)
    wallet.features['standard:connect'].connect=()=>answer.promise
    const promise=wallets.connect(api.create(SOL))
    if(close)wallets.abort()
    await assert.rejects(promise,{code:close?'cancel':'timeout'})
    answer.resolve({accounts:wallet.accounts})
    await new Promise(r=>setTimeout(r,0))
    assert.equal(wallets.sessions.size,0)
  }
})
test('OneKey change while signing invalidates the old session before approval returns',async()=>{
  const {api,wallet,wallets}=page(),answer=deferred()
  wallet.features['solana:signTransaction'].signTransaction=()=>answer.promise
  const w=await wallets.connect(api.create(SOL)),promise=w.signTransaction(v0())
  wallet.notify()
  await assert.rejects(promise)
  answer.resolve([{signedTransaction:base64.decode(signed(v0()))}])
  assert.equal(wallets.sessions.size,0)
})
test('OneKey verifies the returned login message and Jupiter receives the base58 signature',async()=>{
  const {api,wallet,wallets}=page(),data=Uint8Array.of(9,1,2,3)
  const w=await wallets.connect(api.create(SOL))
  assert(ed25519.verify(base58.decode((await w.signMessage(base58.encode(data))).signature),data,key))
  wallet.features['solana:signMessage'].signMessage=async()=>[{signedMessage:key,signature:new Uint8Array(64)}]
  await assert.rejects(w.signMessage(base58.encode(data)))
})
test('Android only allows direct Solana routes for the two selected wallets',async()=>{
  assert.deepEqual(Object.keys(hotWallets),['onekey','gem'])
  assert(!walletRoute('other',{other:'mwa'},SOL))
  for(const kind of Object.keys(hotWallets)){
    assert(!walletRoute(kind,{[kind]:'installed'},SOL))
    assert(!walletRoute(kind,{[kind]:'mwa'},OSMO))
    const calls=[]
    const session=await new Wallets(noop).connect(new SolanaMobileWalletAdapter(kind,{[kind]:'mwa'},async(op,value)=>{
      assert.equal(op,'mwa')
      const req=JSON.parse(value)
      assert.equal(req.wallet,kind)
      calls.push(req.method)
      return JSON.stringify({account:base64.encode(key),versions:[0,'legacy'],chain:mainnet,
        transaction:req.data&&signed(req.data)})
    }))
    assert.equal(await signSolana(session,v0()),signed(v0()))
    assert.deepEqual(calls,['connect','transaction'])
  }
})
test('Android rejects unverified installs, wrong chains and an account switch during reauthorization',async()=>{
  const grant={chain:mainnet,versions:[0],account:base64.encode(key)}
  const wallets=new Wallets(noop)
  for(const status of ['missing','unverified','installed','provider']){
    await assert.rejects(wallets.connect(new SolanaMobileWalletAdapter('gem',{gem:status},deny)))
  }
  const make=()=>new SolanaMobileWalletAdapter('gem',{gem:'mwa'},async()=>JSON.stringify(grant))
  grant.chain='solana:devnet'
  await assert.rejects(wallets.connect(make()))
  grant.chain=mainnet
  const w=await wallets.connect(make())
  grant.account=base64.encode(new Uint8Array(32))
  await assert.rejects(w.signTransaction(v0()))
  assert.equal(wallets.sessions.size,0)
})
function cosmos(){
  const p=page()
  const pub=secp256k1.getPublicKey(secret),osmo=bech32.encode('osmo',bech32.toWords(ripemd160(sha256(pub))))
  const grant={bech32Address:osmo,pubKey:pub,algo:'secp251k1'}
  const provider={isOneKey:true,enable:async()=>true,getKey:async()=>grant,on:noop,
    signDirect:async(chain,owner,doc)=>{
      assert.equal(chain,OSMO)
      assert.equal(owner,osmo)
      assert(doc.bodyBytes instanceof Uint8Array)
      return {signed:doc,signature:{signature:'mock'}}
    }}
  p.scope.$onekey.cosmos=provider
  const doc={bodyBytes:'AQI=',authInfoBytes:'AwQ=',accountNumber:'376',chainId:OSMO}
  return {...p,provider,grant,doc,osmo}
}
test('Osmosis checks key derivation, validates the chain and preserves Direct bytes and account number',async()=>{
  const {api,provider,wallets,doc,osmo}=cosmos()
  const w=await wallets.connect(api.create(OSMO))
  const [k]=await w.request('cosmos_getAccounts',{})
  assert.equal(k.address,osmo)
  assert.equal(k.algo,'secp256k1')
  const sign=()=>w.request('cosmos_signDirect',{signerAddress:osmo,signDoc:doc})
  assert.deepEqual((await sign()).signed,doc)
  provider.signDirect=async(chain,owner,d)=>({signed:{...d,authInfoBytes:Uint8Array.of(5)}})
  assert.notDeepEqual((await sign()).signed,doc)
  doc.chainId='cosmoshub-4'
  await assert.rejects(sign())
})
test('Osmosis rejects Amino-only wallets, bad public keys, wrong address, hardware and refusal',async()=>{
  for(const change of [p=>delete p.provider.signDirect,p=>p.provider.isOneKey=false,p=>p.provider.enable=async()=>false,
    p=>p.grant.pubKey=new Uint8Array(33),p=>p.grant.bech32Address=p.osmo+'q',p=>p.grant.isNanoLedger=true,
    p=>p.grant.algo='ethsecp256k1']){
    const p=cosmos()
    change(p)
    await assert.rejects(p.wallets.connect(p.api.create(OSMO)))
    assert.equal(p.wallets.sessions.size,0)
  }
})
test('Osmosis address changes while approving invalidate the signed request',async()=>{
  const {api,provider,grant,wallets,doc,osmo}=cosmos()
  const w=await wallets.connect(api.create(OSMO))
  provider.signDirect=async()=>{grant.bech32Address='wrong';return {signed:doc}}
  await assert.rejects(w.request('cosmos_signDirect',{signerAddress:osmo,signDoc:doc}))
  assert.equal(wallets.sessions.size,0)
})
test('web trading accepts only dedicated origins and routes and will not issue requests on invalid input',async()=>{
  const q={service:'jup',path:'/swap/v2/order?foo=bar'}
  assert.equal(endpoint(q),'https://api.jup.ag'+q.path)
  for(const input of [{...q,path:'//example.org'},{...q,path:'/swap/v2/order/../execute'},
    {...q,token:'bad'},{...q,service:'constructor'},{...q,patch:true},{service:'solana',path:'/',body:'{"method":"sendTransaction"}'},
    {service:OSMO,path:'/cosmos/tx/v1beta1/txs',token:'bad',body:'{}'},{service:'sqs',path:'/private'}]){
    await assert.rejects(webRequest('tradeRequest',JSON.stringify(input)))
  }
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
