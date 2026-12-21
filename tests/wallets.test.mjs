import {test} from 'node:test'
import assert from 'node:assert/strict'
import {SOL,OSMO,mints,ticket,apiBridge,jupiterLimits} from '../app/src/main/assets/trade-core.js'
import {Wallets,SolanaMobileWalletAdapter,hotWallets,salmonEditions,walletRoute} from '../app/src/main/assets/wallet-session.js'
import {checkSwapEffects,Jupiter,signSolana} from '../app/src/main/assets/jupiter.js'
import {base58,base64,ed25519,getTransactionDecoder} from '../app/src/main/assets/vendor/protocol.js'

globalThis.isSecureContext=true
const secret=new Uint8Array(32).fill(7),key=ed25519.getPublicKey(secret),owner=base58.encode(key)
const noop=()=>{},deny=()=>assert.fail('unexpected request')
const mainnet='solana:mainnet'
function deferred(){
  let resolve
  const promise=new Promise(done=>resolve=done)
  return {promise,resolve}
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
test('Salmon MWA sends only the message bytes for the connected account and rejects unapproved messages',async()=>{
  const bytes=Uint8Array.of(9,1,2,3)
  for(const messages of [false,true]){
    const calls=[]
    const wallet=await new Wallets(noop).connect(new SolanaMobileWalletAdapter('salmon',{salmon:'mwa'},async(op,data)=>{
      assert.equal(op,'mwa')
      const r=JSON.parse(data)
      assert.equal(r.wallet,'salmon')
      calls.push(r.method)
      const grant={account:base64.encode(key),chain:mainnet,versions:[0],messages}
      if(r.method==='message'){
        assert.equal(r.account,grant.account)
        assert.equal(r.data,base64.encode(bytes))
        grant.signature=base64.encode(ed25519.sign(bytes,secret))
      }
      return JSON.stringify(grant)
    }))
    const sign=()=>wallet.signMessage(base58.encode(bytes))
    if(messages)assert(ed25519.verify(base58.decode((await sign()).signature),bytes,key))
    else await assert.rejects(sign())
    assert.deepEqual(calls,messages?['connect','message']:['connect'])
  }
})
test('cancelled and timed out grants cannot create late MWA sessions',async()=>{
  for(const cancel of [true,false]){
    const wallets=new Wallets(noop,cancel?1000:10),reply=deferred()
    const calls=[]
    const pending=wallets.connect(new SolanaMobileWalletAdapter('salmon',{salmon:'mwa'},async op=>{
      calls.push(op)
      if(op==='mwa')return reply.promise
    }))
    if(cancel)wallets.abort()
    await assert.rejects(pending,{code:cancel?'cancel':'timeout'})
    reply.resolve(JSON.stringify({chain:mainnet,versions:[0],account:base64.encode(key)}))
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(wallets.sessions.size,0)
    assert.deepEqual(calls,['mwa','mwaClear'])
  }
})
test('show installed Salmon editions independently and never fall back to another signer',()=>{
  const options={salmon:'missing',salmonTest:'unverified',salmonCommunity:'missing',gem:'mwa'}
  assert.deepEqual(salmonEditions(options),['salmonTest'])
  assert(!walletRoute('salmonTest',options,SOL))
  options.salmon='mwa'
  options.salmonCommunity='installed'
  assert.deepEqual(salmonEditions(options),['salmon','salmonTest','salmonCommunity'])
  assert(!walletRoute('salmonTest',options,SOL))
  assert(!walletRoute('salmonCommunity',options,SOL))
  assert.deepEqual(salmonEditions({salmon:'missing'}),['salmon'])
})
test('Devnet probes only return an address, never a signer or mainnet session',async()=>{
  const calls=[]
  const wallets=new Wallets(noop)
  let grant={chain:'solana:devnet',account:base64.encode(key)}
  const adapter=(kind='salmonTest')=>new SolanaMobileWalletAdapter(kind,{[kind]:'mwa'},async(op,value)=>{
    if(op==='mwaClear'){calls.push(op);return ''}
    assert.equal(op,'mwa')
    assert.deepEqual(JSON.parse(value),{wallet:'salmonTest',method:'probe'})
    calls.push(op)
    return JSON.stringify(grant)
  })
  const check=adapter()
  assert.equal(await wallets.connect(check,{probe:true}),owner)
  assert.equal(check.getAccount(),undefined)
  assert.deepEqual(check.getCapabilities(),[])
  assert.equal(wallets.sessions.size,0)
  await assert.rejects(check.signTransaction(v0()))
  assert.deepEqual(calls,['mwa','mwaClear'])
  for(const id of ['salmon','salmonCommunity','gem'])await assert.rejects(wallets.connect(adapter(id),{probe:true}))
  assert.equal(calls.filter(c=>c==='mwa').length,1)
  grant.chain=mainnet
  await assert.rejects(wallets.connect(adapter(),{probe:true}))
  grant={chain:'solana:devnet',account:base64.encode(new Uint8Array(32))}
  await assert.rejects(wallets.connect(adapter(),{probe:true}))
  assert.equal(wallets.sessions.size,0)
})
test('Android restricts Solana routes to each explicitly selected wallet package',async()=>{
  assert.deepEqual(Object.keys(hotWallets),['salmon','salmonTest','salmonCommunity','gem'])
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
    await assert.rejects(wallets.connect(new SolanaMobileWalletAdapter('salmon',{salmon:status},deny)))
  }
  const make=()=>new SolanaMobileWalletAdapter('salmon',{salmon:'mwa'},async()=>JSON.stringify(grant))
  grant.chain='solana:devnet'
  await assert.rejects(wallets.connect(make()))
  grant.chain=mainnet
  const w=await wallets.connect(make())
  grant.account=base64.encode(new Uint8Array(32))
  await assert.rejects(w.signTransaction(v0()))
  assert.equal(wallets.sessions.size,0)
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
