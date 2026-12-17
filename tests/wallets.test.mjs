import {test} from 'node:test'
import assert from 'node:assert/strict'
import {SOL,OSMO,mints,ticket,apiBridge,jupiterLimits} from '../app/src/main/assets/trade-core.js'
import {OneKeyWalletConnectAdapter,WalletConnectAdapter,Wallets,walletError} from '../app/src/main/assets/wallet-session.js'
import {AirGapAdapter,SolanaMobileWalletAdapter} from '../app/src/main/assets/solana-wallets.js'
import {checkSwapEffects,Jupiter,signSolana} from '../app/src/main/assets/jupiter.js'
import {base58,base64,hex,ed25519,bech32,getTransactionDecoder} from '../app/src/main/assets/vendor/protocol.js'
import {solRequest,solSignature} from '../app/src/main/assets/vendor/airgap.js'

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
test('MWA uses no project ID and checks the authorized key on each call, including v0 signing',async()=>{
  const wallets=new Wallets(noop,deny),calls=[]
  let changed=false
  const w=new SolanaMobileWalletAdapter({name:'Test',pkg:'test.wallet'},async(op,value)=>{
    if(op==='mwaClear')return ''
    assert.equal(op,'mwa')
    const {pkg,method,data}=JSON.parse(value)
    assert.equal(pkg,'test.wallet')
    calls.push(method)
    return JSON.stringify({chain:'solana:mainnet',account:base64.encode(changed?secret:key),versions:['legacy',0],
      transaction:method==='transaction'?signed(data):undefined,messages:false})
  })
  await wallets.connect(w)
  assert.equal(await signSolana(w,v0()),signed(v0()))
  await assert.rejects(w.signMessage('no grant'))
  assert.deepEqual(calls,['connect','transaction'])
  changed=true
  await assert.rejects(signSolana(w,v0()))
  assert.equal(wallets.sessions.size,0)
  await assert.rejects(wallets.connect(new SolanaMobileWalletAdapter({pkg:'test.wallet'},async()=>JSON.stringify({chain:'solana:devnet'}))))
})
test('AirGap QR carries message bytes and UUID. A public key or mismatched response alone cannot connect',async()=>{
  const uuid='5abc902e-b569-4167-bc1a-1fa77ee1ea6c',path="m/44'/501'/0'/0'"
  const frames=solRequest(new Uint8Array(350),path,'1234abcd',1,uuid,hex.encode(key))
  assert(frames.length>1&&frames.every(f=>f.startsWith('ur:sol-sign-request/')))
  // SolSignature fixture encoded separately by the Keystone registry.
  const ur='ur:sol-signature/oeadtpdagdhtrfmhdmreinfpiorfcyctoskbvywdjzaohdfzcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxcxhkpdhpox'
  assert.deepEqual(solSignature(ur,uuid),new Uint8Array(64).fill(32))
  assert.throws(()=>solSignature(ur,crypto.randomUUID()))
  const wallets=new Wallets(noop,deny)
  await assert.rejects(wallets.connect(new AirGapAdapter({account:owner,path,xfp:'1234abcd'},async()=>ur)))
  assert.equal(wallets.sessions.size,0)
})
test('Keplr and standard Cosmos Direct use their own request formats and enforce the Osmosis grant',async()=>{
  const doc={chainId:OSMO,accountNumber:'376',bodyBytes:'AQI=',authInfoBytes:'AwQ='}
  for(const kind of ['keplr','wc']){
    const methods=kind==='keplr'?['keplr_getKey','keplr_signDirect']:['cosmos_getAccounts','cosmos_signDirect']
    const {wallets}=relay({methods,accounts:['cosmos:'+OSMO+':'+osmo],request:async({chainId,request})=>{
      assert.equal(chainId,'cosmos:osmosis-1')
      const {method,params}=request
      if(method===methods[0])return kind==='keplr'?{bech32Address:osmo,algo:'secp256k1',pubKey:'AQI='}:
        [{address:osmo,algo:'secp256k1',pubkey:'AQI='}]
      assert.equal(method,methods[1])
      if(kind==='keplr'){
        assert.equal(params.signer,osmo)
        assert.equal(params.chainId,OSMO)
        assert.equal(params.signDoc.bodyBytes,'AQI=')
        return {signed:params.signDoc}
      }
      assert.equal(params.signerAddress,osmo)
      assert.deepEqual(params.signDoc,doc)
      return {signed:params.signDoc}
    }})
    const w=await wallets.connect(new WalletConnectAdapter(project,OSMO,noop,{kind}))
    assert.equal((await w.request('cosmos_getAccounts',{}))[0].address,osmo)
    assert.deepEqual((await w.request('cosmos_signDirect',{signerAddress:osmo,signDoc:doc})).signed,doc)
    wallets.disconnect()
    await assert.rejects(wallets.connect(new WalletConnectAdapter(project,'noble-1',noop,{kind})))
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
