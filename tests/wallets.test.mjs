import {test} from 'node:test'
import assert from 'node:assert/strict'
import {SOL,OSMO,mints,ticket,apiBridge,jupiterLimits} from '../app/src/main/assets/trade-core.js'
import {Wallets,SolanaMobileWalletAdapter,hotWallets,salmonEditions,walletRoute} from '../app/src/main/assets/wallet-session.js'
import {checkSwapEffects,Jupiter,signSolana,probeMarket} from '../app/src/main/assets/jupiter.js'
import {base58,base64,ed25519,getProgramDerivedAddress,getTransactionDecoder} from '../app/src/main/assets/vendor/protocol.js'
import {tokenPrograms} from '../app/src/main/assets/spl.js'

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
function signed(transaction,slot=0){
  const tx=getTransactionDecoder().decode(base64.decode(transaction)),bytes=base64.decode(transaction)
  bytes.set(ed25519.sign(tx.messageBytes,secret),1+64*slot)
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
test('a missed public quote gets one rate-limited retry with identical terms shared by all readers',async()=>{
  let time=0
  const calls=[]
  const path='/swap/v2/order?amount=123&slippageBps=50'
  const api=jupiterLimits(apiBridge(async(op,value)=>{
    calls.push([time,JSON.parse(value).path])
    if(calls.length===1)throw Object.assign(Error('quote-unavailable'),{status:400})
    return '{"outAmount":"456"}'
  }),()=>time,async ms=>{time+=ms})
  const read=()=>api('jup',path)
  const results=await Promise.all([read(),read()])
  assert.equal(results[0].outAmount,'456')
  assert.deepEqual(results[1],await read())
  assert.deepEqual(calls,[[0,path],[2010,path]])
})
test('public quote retries stop on a second miss, session invalidation or Retry-After and never replay orders',async()=>{
  const path='/swap/v2/order?amount=123'
  for(const [route,count,reason='quote-unavailable',delay=0,stop=false] of [
    [path,2],[path,1,'private'],[path,1,'quote-unavailable',5000],[path,1,'quote-unavailable',0,true],
    [path+'&taker=me',1],['/swap/v2/execute',1],['/tokens/v2/search?query=MTX',1]
  ]){
    let calls=0,time=0
    const api=jupiterLimits(apiBridge(async()=>{
      calls++
      throw Object.assign(Error(reason),{status:400,retryAfterMs:delay})
    }),()=>time,async ms=>{time+=ms;if(stop)api.invalidate()})
    await assert.rejects(api('jup',route,route.endsWith('execute')?{signedTransaction:'private'}:undefined),e=>{
      assert.doesNotMatch(e.message,/private/)
      if(stop)assert.match(e.message,/已變更/)
      else if(route.startsWith(path)){
        assert.equal(e.status,400)
        assert.equal(e.retryAfterMs,delay)
        assert.match(e.message,reason==='private'?/拒絕報價請求/:/無法提供這筆報價/)
      }
      return true
    })
    assert.equal(calls,count)
  }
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
test('only recoverable initial wallet GET failures are deferred, without a second foreground request',async()=>{
  for(const scenario of ['direct','review','auth','rate','other','invalid','throttled','network','server','empty','missing']){
    let time=0
    const calls=[]
    const api=jupiterLimits(apiBridge(async(op,value)=>{
      const {path,body}=JSON.parse(value)
      calls.push([time,path])
      assert.equal(body,undefined)
      if(scenario==='invalid')return JSON.stringify({swapMode:'ExactIn',inAmount:'0'})
      if(scenario==='empty'||scenario==='missing')return JSON.stringify({swapMode:'ExactIn',taker:owner,
        inputMint:x.input.id,outputMint:x.output.id,inAmount:String(x.amount),outAmount:'1000',
        otherAmountThreshold:'995',slippageBps:50,transaction:scenario==='empty'?'':undefined})
      throw Object.assign(Error(scenario==='other'?'private':'quote-unavailable'),{
        status:scenario==='throttled'?429:scenario==='network'?0:scenario==='auth'?403:scenario==='server'?503:400,
        retryAfterMs:scenario==='rate'?4000:0})
    }),()=>time,async ms=>{
      time+=ms
    })
    const j=new Jupiter(api,{chain:SOL,account:owner,valid:noop,signTransaction:deny})
    const direct={guard:noop}
    await assert.rejects(j.prepare(x,scenario==='review'?{}:{direct}),e=>
      !!e.orderUnavailable===!['other','invalid','auth'].includes(scenario))
    assert.equal(calls.length,1,scenario)
    const q=new URLSearchParams(calls[0][1].split('?')[1])
    assert.equal(q.get('taker'),owner)
    assert.equal(q.get('amount'),String(x.amount))
    assert.equal(q.get('slippageBps'),String(x.bps))
  }
})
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
test('SPL and Token-2022 batches check every instruction, including the close destination',()=>{
  const transfer={type:'transfer',info:{source:mints[2].id,destination:mints[3].id,authority:owner,amount:String(x.amount)}}
  const close=destination=>({type:'closeAccount',info:{account:mints[3].id,owner,destination}})
  for(const programId of tokenPrograms){
    const batch=instructions=>checkSwapEffects({...effects,innerInstructions:[{index:1,instructions:[
      {programId,parsed:{type:'batch',info:{instructions}}}
    ]}]},owner,0,x,995n,5000,0n)
    batch([transfer,close(owner)])
    const forbidden=['approve','approveChecked','setAuthority','unknown'].map(type=>[transfer,{type,info:{owner}}])
    for(const instructions of [undefined,{},[],[null],[transfer,{type:'transfer'}],[transfer,close(mints[4].id)],
      [transfer,{type:'batch',info:{instructions:[transfer]}}],...forbidden])
      assert.throws(()=>batch(instructions),/代幣指令/)
  }
})
test('simulation errors identify the failed check without displaying RPC logs',()=>{
  const check=patch=>checkSwapEffects({...effects,...patch},owner,0,x,995n,5000,0n)
  for(const [patch,reason] of [[{err:'BlockhashNotFound'},/過期/],[{err:'InsufficientFundsForFee'},/SOL 不足/],
    [{err:{InstructionError:[1,{Custom:1}]},logs:['private']},/交易模擬失敗/],[{fee:4000},/網路費/],
    [{postBalances:null},/模擬資料/],[{postBalances:[24999]},/租金/],[{preTokenBalances:[]},/支付數量/],
    [{postTokenBalances:[]},/最低收款量/]])
    assert.throws(()=>check(patch),e=>reason.test(e.message)&&!e.message.includes('private'))
})
test('custom simulation errors require matching program and code, and never expose log content',()=>{
  const router='JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'
  const rfq='61DFfeTKM7trxYcPQCM78bJ794ddZprZpAwAnLiwTpYH'
  const failed=(program,code)=>'Program '+program+' failed: custom program error: 0x'+code.toString(16)
  const order={...x,amount:28000000n,output:{symbol:'MTX.DEx',id:'XsQjhmAtvidv654AAcbagbRiPnhibNpdmpirHyefKch',d:8}}
  for(const [code,logs,expected] of [
    [1,[failed(tokenPrograms[0],1),failed(rfq,1)],/SPL Token.*餘額不足/],
    [17,[failed(tokenPrograms[1],17)],/Token-2022.*凍結/],
    [1,['Transfer: insufficient lamports 7, need 8',failed('11111111111111111111111111111111',1)],/SOL 不足/],
    [2506,[failed(rfq,2506)],/JupiterZ 報價已過期/],
    [6001,[failed(router,6001)],/滑價上限/],
    [6001,[failed(rfq,6001)],/Custom 6001 · 本筆未簽署/],
    [1,[failed(tokenPrograms[0],17)],/Custom 1 · 本筆未簽署/],
    [1,['Program log: '+failed(tokenPrograms[0],1)],/Custom 1 · 本筆未簽署/]
  ]){
    const sim={err:{InstructionError:[2,{Custom:code}]},logs:['private',...logs]}
    assert.throws(()=>checkSwapEffects(sim,owner,0,order,995n,5000,0n),e=>{
      assert.match(e.message,/28 USDC → MTX\.DEx.*指令 #3/)
      assert.match(e.message,expected)
      assert.doesNotMatch(e.message,/private|insufficient lamports|Program log/)
      return true
    })
  }
})
test('a native SOL swap cannot spend existing WSOL or hide its loss behind a rent refund',()=>{
  const order={...x,input:mints[0],amount:10000n}
  const check=patch=>checkSwapEffects({...effects,preTokenBalances:[],postBalances:[15000],...patch},owner,0,order,995n,5000,0n)
  check({})
  assert.throws(()=>check({preTokenBalances:[balance(mints[0].id,'1')],postBalances:[800000]}),/WSOL/)
  assert.throws(()=>check({postBalances:[14999]}),/租金/)
})

// Jupiter estimated rent for 165 bytes. The actual Token-2022 ATA used 179.
async function rentFixture(sponsored=false,order=x){
  const x=order
  const program=tokenPrograms[1],associated='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
  const system='11111111111111111111111111111111',mint=x.output.id
  const [address]=await getProgramDerivedAddress({programAddress:associated,seeds:[owner,program,mint].map(k=>base58.decode(k))})
  const route='JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'
  // With a separate network fee payer, load the ATA and mint from a v0 table.
  const keys=sponsored?[mints[3].id,owner,system,program,associated,route]:[owner,address,mint,system,program,associated,route]
  const slot=sponsored?1:0,accountIndex=sponsored?6:1,signers=slot+1
  const create=sponsored?[4,6,1,6,1,7,2,3,1,1]:[5,6,0,1,0,2,3,4,1,1]
  const lookups=sponsored?[1,...base58.decode(mints[2].id),1,0,1,1]:[0]
  const transaction=base64.encode(new Uint8Array([signers,...new Uint8Array(64*signers),128,signers,0,sponsored?4:5,keys.length,
    ...keys.flatMap(k=>[...base58.decode(k)]),...new Uint8Array(32),2,...create,
    keys.indexOf(route),2,slot,accountIndex,1,9,...lookups]))
  const quote={inputMint:x.input.id,outputMint:mint,inAmount:String(x.amount),outAmount:'1000',otherAmountThreshold:'995',
    swapMode:'ExactIn',taker:owner,slippageBps:50,transaction,requestId:'local',rentFeePayer:owner,rentFeeLamports:754475}
  const simulation=(lamports=790525)=>({...effects,preTokenBalances:[balance(x.input.id,String(x.amount))],
    loadedAddresses:sponsored?{writable:[address],readonly:[mint]}:undefined,
    preBalances:sponsored?[20000,10000000,1,1,1,1,0,1]:[10000000,0],
    postBalances:sponsored?[15000,10000000-lamports,1,1,1,1,lamports,1]:[9995000-lamports,lamports],
    postTokenBalances:[{...balance(mint,'1000'),accountIndex,programId:program}],
    innerInstructions:[{index:0,instructions:[
      {programId:system,stackHeight:2,parsed:{type:'createAccount',info:{source:owner,newAccount:address,owner:program,space:179,lamports}}},
      {programId:program,stackHeight:2,parsed:{type:'initializeAccount3',info:{account:address,mint,owner}}}
    ]}]})
  let result=simulation()
  const calls=[]
  const j=new Jupiter(async(s,path,body)=>{
    if(s==='solana'){
      calls.push(body.method)
      if(body.method==='getFeeForMessage')return {id:1,result:{value:effects.fee}}
      assert.equal(body.method,'simulateTransaction')
      assert.deepEqual(body.params,[transaction,{encoding:'base64',sigVerify:false,replaceRecentBlockhash:false,
        commitment:'processed',innerInstructions:true}])
      return {id:1,result:{value:result}}
    }
    if(path.startsWith('/swap/v2/order?'))return quote
    assert.equal(path,'/swap/v2/execute')
    calls.push('execute')
    return {status:'Success',signature:'local'}
  },{chain:SOL,account:owner,valid:noop,signTransaction:async tx=>{
    calls.push('sign')
    return {transaction:signed(tx,slot)}
  }})
  return {prepare:()=>j.prepare(x,{}),calls,simulation,setResult:sim=>{result=sim},quote}
}
test('USDC to GEx output shortage simulates a lower alternate once and never signs a background check',async()=>{
  const ge={id:'XsfsBjSZoXXKJsxoSt8TyLYsjhBAKFaDPZTCQbFRirP',symbol:'GEx',d:8,tokenProgram:tokenPrograms[1]}
  const order=ticket({chain:SOL,base:ge,quote:{...mints[1],tokenProgram:tokenPrograms[0]},side:'buy',mode:'market',amount:'19.2138',bps:50})
  const {quote,simulation}=await rentFixture(false,order)
  let alt,failed=tokenPrograms[1],requests=[],checks=0
  const api=async(service,path,body)=>{
    if(service==='jup'){
      assert(path.startsWith('/swap/v2/order?'))
      const q=new URLSearchParams(path.split('?')[1])
      assert.equal(q.get('amount'),'19213800')
      assert.equal(q.get('taker'),owner)
      assert.equal(q.get('slippageBps'),'50')
      requests.push(q.get('excludeRouters'))
      if(q.has('excludeRouters')&&alt instanceof Error)throw alt
      return q.has('excludeRouters')?alt:{...quote,router:'jupiterz'}
    }
    if(body.method==='getFeeForMessage')return {id:1,result:{value:5000}}
    assert.equal(body.method,'simulateTransaction')
    checks++
    return {id:1,result:{value:requests.at(-1)?simulation():{
      err:{InstructionError:[3,{Custom:1}]},logs:['Program '+failed+' failed: custom program error: 0x1']}}}
  }
  const j=new Jupiter(api,{chain:SOL,account:owner,valid:noop,signTransaction:deny})
  alt={...quote,router:'metis',outAmount:'116',otherAmountThreshold:'115',requestId:'bad'}
  const lower=await j.prepare(order,{})
  assert.match(lower.minimumChange,/減少 88\.44%/)
  assert.equal(lower.minimum,115n)
  assert.equal(lower.walletRequested(),false)
  assert.deepEqual(requests,[null,'jupiterz'])
  assert.equal(checks,2)
  alt={...quote,router:'metis',requestId:'fresh'}
  const plan=await j.prepare(order,{})
  assert(plan.lines.some(row=>row[1]==='JupiterZ → metis'))
  assert.equal(plan.walletRequested(),false)
  assert.equal(checks,4)
  assert.equal(await probeMarket(api,order,owner),undefined)
  assert.equal(checks,6)
  requests=[]
  failed=tokenPrograms[0]
  await assert.rejects(j.prepare(order,{}),/SPL Token.*餘額不足/)
  assert.deepEqual(requests,[null])
  await assert.rejects(probeMarket(api,order,owner,{previewMinimum:1016n}),/SPL Token.*餘額不足/)
  assert.equal(checks,8)
  failed=tokenPrograms[1]
  alt=Object.assign(Error('limited'),{status:429,retryAfterMs:60000})
  await assert.rejects(j.prepare(order,{}),e=>
    e.simulationFailed&&e.status===429&&e.retryAfterMs===60000)
})
test('price comparisons never gate a route, but final simulation must meet the new quote exactly',async()=>{
  const order=ticket({chain:SOL,base:{...mints[5],tokenProgram:tokenPrograms[1]},
    quote:{...mints[1],tokenProgram:tokenPrograms[0]},side:'buy',mode:'market',amount:'19.2138',bps:50})
  const {quote,simulation}=await rentFixture(false,order)
  const price=(min,router='metis',requestId='new')=>({...quote,router,requestId,
    outAmount:String(min),otherAmountThreshold:String(min)})
  const bad=price(10000,'jupiterz','short')
  let pending,current,output
  const api=async(service,path,body)=>{
    if(service==='jup'){
      assert(path.startsWith('/swap/v2/order?'))
      assert.equal(new URLSearchParams(path.split('?')[1]).get('slippageBps'),'50')
      assert(pending.length)
      return current=pending.shift()
    }
    if(body.method==='getFeeForMessage')return {id:1,result:{value:5000}}
    assert.equal(body.method,'simulateTransaction')
    const value=simulation()
    value.postTokenBalances[0].uiTokenAmount.amount=output??current.otherAmountThreshold
    if(current.requestId==='short'){
      value.err={InstructionError:[3,{Custom:1}]}
      value.logs=['Program '+tokenPrograms[1]+' failed: custom program error: 0x1']
    }
    return {id:1,result:{value}}
  }
  const j=new Jupiter(api,{account:owner,valid:noop,signTransaction:deny})
  for(const [form,orders] of [
    [{previewMinimum:10000n,previewRouter:'jupiterz'},[price(9700)]],
    [{previewMinimum:10000n},[price(9700,'jupiterz')]],
    [{},[bad,price(9700)]]
  ]){
    pending=[...orders]
    const plan=await j.prepare(order,form)
    assert.equal(pending.length,0)
    assert.equal(plan.minimum,9700n)
    assert.match(plan.minimumChange,/減少 3%/)
    output='9699'
    await assert.rejects(plan.send(),/最低收款量/)
    assert.equal(plan.walletRequested(),false)
    output=undefined
  }
  pending=[bad,price(1000)]
  await probeMarket(api,order,owner,{previewMinimum:18446744073709551615n})
  assert.equal(pending.length,0)
  pending=[price(1000)]
  output='999'
  await assert.rejects(probeMarket(api,order,owner),/最低收款量/)
})
test('GEx shows the JupiterZ to Metis difference without blocking a valid simulated replacement',async()=>{
  const ge={id:'XsfsBjSZoXXKJsxoSt8TyLYsjhBAKFaDPZTCQbFRirP',symbol:'GEx',d:8,multiplier:1001977354128372500n,tokenProgram:tokenPrograms[1]}
  const order=ticket({chain:SOL,base:ge,quote:{...mints[1],tokenProgram:tokenPrograms[0]},side:'buy',mode:'market',amount:'19.2138',bps:50})
  const {quote,simulation}=await rentFixture(false,order)
  const primary={...quote,router:'jupiterz',outAmount:'5311575',otherAmountThreshold:'5311575'}
  const poor={...quote,router:'metis',outAmount:'619693',otherAmountThreshold:'616595',requestId:'poor'}
  let orders=[],checks=0,pass=false
  const api=async(service,path,body)=>{
    if(service==='jup'){
      const q=new URLSearchParams(path.split('?')[1])
      assert.equal(q.get('amount'),'19213800')
      assert.equal(q.get('taker'),owner)
      return orders.shift()
    }
    if(body.method==='getFeeForMessage')return {id:1,result:{value:5000}}
    assert.equal(body.method,'simulateTransaction')
    checks++
    const result=simulation()
    result.postTokenBalances[0].uiTokenAmount.amount=primary.outAmount
    return {id:1,result:{value:pass&&!orders.length?result:{
      err:{InstructionError:[3,{Custom:1}]},logs:['Program '+tokenPrograms[1]+' failed: custom program error: 0x1']}}}
  }
  const j=new Jupiter(api,{chain:SOL,account:owner,valid:noop,signTransaction:deny})
  orders=[poor]
  await assert.rejects(j.prepare(order,{previewMinimum:5311575n,previewRouter:'jupiterz'}),e=>e.simulationFailed)
  assert.equal(checks,1)
  orders=[primary,poor]
  await assert.rejects(j.prepare(order,{}),e=>e.simulationFailed)
  assert.equal(checks,3)
  pass=true
  for(const quotes of [[poor],[primary,poor]]){
    orders=[...quotes]
    const plan=await j.prepare(order,{previewMinimum:5311575n,previewRouter:'jupiterz'})
    assert.equal(plan.minimum,616595n)
    assert.match(plan.minimumChange,/88\.39%.*0\.05311575 GEx → 0\.00616595 GEx/)
    assert.equal(plan.walletRequested(),false)
    assert.equal(orders.length,0)
  }
  orders=[primary,poor]
  await probeMarket(api,order,owner)
  assert.equal(checks,8)
})
test('losing foreground during the final simulation prevents the wallet request',async()=>{
  const {prepare,calls}=await rentFixture()
  const plan=await prepare()
  await assert.rejects(plan.send(undefined,undefined,()=>{throw Error('paused')}),/paused/)
  assert.equal(calls.filter(c=>c==='simulateTransaction').length,2)
  assert.equal(plan.walletRequested(),false)
  assert(!calls.includes('sign')&&!calls.includes('execute'))
})
test('a failed local dispatch lock prevents a signed order from being sent',async()=>{
  const {prepare,calls}=await rentFixture()
  const plan=await prepare()
  await assert.rejects(plan.send(async()=>{throw Error('stale')}),/stale/)
  assert(calls.includes('sign'))
  assert(!calls.includes('execute'))
})
test('failed rent preview and failed final simulation stop before any signature or execution',async()=>{
  const {prepare,calls,simulation,setResult}=await rentFixture()
  const failure={err:{InstructionError:[0,'ComputationalBudgetExceeded']}}
  setResult(failure)
  await assert.rejects(prepare(),/預覽租金.*運算上限/)
  setResult(simulation())
  const plan=await prepare()
  setResult(failure)
  await assert.rejects(plan.send(),/簽署前核對.*運算上限/)
  assert.equal(plan.walletRequested(),false)
  await assert.rejects(plan.send())
  assert(!calls.includes('sign')&&!calls.includes('execute'))
})
test('Token-2022 rent is shown before confirmation and independently verified again before signing',async()=>{
  const {prepare,calls}=await rentFixture()
  const plan=await prepare()
  assert.deepEqual(plan.lines.filter(([k])=>k.includes('帳戶租金')).map(([,v])=>v),['0.000790525 SOL'])
  const checks=['getFeeForMessage','simulateTransaction']
  assert.deepEqual(calls,checks)
  assert.equal((await plan.send()).id,'local')
  assert.deepEqual(calls,[...checks,...checks,'sign','execute'])
})
test('an existing Token-2022 account cannot justify a SOL debit even within the quote estimate',async()=>{
  const {prepare,calls,simulation,setResult}=await rentFixture()
  const existing=simulation()
  existing.preBalances[1]=existing.postBalances[1]
  existing.preTokenBalances=[...existing.preTokenBalances,{...existing.postTokenBalances[0],uiTokenAmount:{amount:'0'}}]
  existing.innerInstructions=[]
  existing.postBalances[0]=9995000
  setResult(existing)
  const plan=await prepare()
  assert(!plan.lines.some(([k])=>k.includes('帳戶租金')))
  setResult({...existing,postBalances:[9994999,existing.postBalances[1]]})
  await assert.rejects(plan.send(),/租金/)
  assert(!calls.includes('sign'))
})
test('sponsored v0 swaps bind the new ATA to the resolved lookup addresses, not the network fee payer',async()=>{
  const {prepare,simulation,setResult,calls}=await rentFixture(true)
  const first=await prepare(),bad=simulation()
  assert(first.lines.some(([k,v])=>k.includes('網路費')&&v==='0 SOL'))
  bad.loadedAddresses.writable[0]=mints[4].id
  setResult(bad)
  await assert.rejects(first.send(),/租金/)
  assert(!calls.includes('sign'))
  setResult(simulation())
  assert.equal((await (await prepare()).send()).id,'local')
})
test('unexpected SOL debits, invalid rent evidence or changed rent never reach the wallet',async()=>{
  const {prepare,calls,simulation,setResult}=await rentFixture()
  for(const change of [
    s=>s.postBalances[0]--,s=>s.postBalances[1]--,s=>s.preBalances[1]++,
    s=>s.postTokenBalances[0].accountIndex=2,s=>s.postTokenBalances[0].programId=tokenPrograms[0],
    s=>s.innerInstructions[0].index=1,s=>s.innerInstructions[0].instructions[0].stackHeight=3,
    s=>s.innerInstructions[0].instructions[0].parsed.info.newAccount=mints[5].id,
    s=>s.innerInstructions[0].instructions[0].parsed.info.source=mints[3].id,
    s=>s.innerInstructions[0].instructions[0].parsed.info.owner=tokenPrograms[0],
    s=>s.innerInstructions=[],s=>s.postTokenBalances[0].uiTokenAmount.amount='994'
  ]){
    setResult(simulation())
    const plan=await prepare(),sim=simulation()
    change(sim)
    setResult(sim)
    await assert.rejects(plan.send(),/租金|最低收款量/)
  }
  setResult(simulation())
  const plan=await prepare()
  setResult(simulation(790526))
  await assert.rejects(plan.send(),/租金已變更/)
  assert(!calls.includes('sign')&&!calls.includes('execute'))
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
