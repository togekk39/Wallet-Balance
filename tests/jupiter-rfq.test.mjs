import test from 'node:test'
import assert from 'node:assert/strict'
import {base58,base64,ed25519,getTransactionDecoder} from '../app/src/main/assets/vendor/protocol.js'
import {SOL,ticket} from '../app/src/main/assets/trade-core.js'
import {Jupiter,probeMarket} from '../app/src/main/assets/jupiter.js'
import {orderEngine,verifyMakerShortfall} from '../app/src/main/assets/jupiter-rfq.js'
import {rfqFixture} from './rfq-fixture.mjs'

globalThis.isSecureContext=true
const decode=r=>getTransactionDecoder().decode(base64.decode(r.transaction))
const floor=5307875n

async function setup(opts){
  const f=await rfqFixture(opts)
  const x=ticket({chain:SOL,side:'buy',mode:'market',base:f.base,quote:f.cash,amount:'19.2138',bps:'50'})
  const calls={orders:[],simulations:0,mints:0,wallet:0,executes:0}
  const hooks={}
  let serial=0,order
  const wallet={account:f.owner,chain:SOL,valid(){},async signTransaction(transaction){
    assert.equal(transaction,order.transaction)
    calls.wallet++
    return {signature:base58.encode(ed25519.sign(decode(order).messageBytes,new Uint8Array(32).fill(7)))}
  }}
  const api=async(service,path,body)=>{
    if(service==='solana'){
      let value
      if(body.method==='getFeeForMessage')value=Object.hasOwn(hooks,'fee')?hooks.fee:f.fee
      else if(body.method==='simulateTransaction'){
        assert.equal(body.params[0],order.transaction)
        assert.equal(body.params[1].innerInstructions,true)
        calls.simulations++
        value=f.simulation()
        hooks.sim?.(value)
      }else{
        assert.equal(body.method,'getAccountInfo')
        assert.equal(body.params[0],f.base.id)
        calls.mints++
        value=structuredClone(f.mintData)
        hooks.mint?.(value.data.parsed.info)
      }
      return {id:1,result:{value}}
    }
    assert.equal(service,'jup')
    if(path==='/swap/v2/execute'){
      assert.equal(body.requestId,order.requestId)
      assert.deepEqual(decode({transaction:body.signedTransaction}).messageBytes,decode(order).messageBytes)
      calls.executes++
      return {status:'Success',signature:'offline-fill'}
    }
    const query=new URL(path,'https://offline.invalid').searchParams
    assert.equal(query.get('taker'),f.owner)
    assert.equal(query.get('amount'),'19213800')
    const exclude=query.get('excludeRouters')
    calls.orders.push(exclude)
    if(exclude==='jupiterz')return {...order,router:'metis',outAmount:'616595',otherAmountThreshold:'616595'}
    order=f.quote(++serial)
    hooks.quote?.(order)
    return order
  }
  const j=new Jupiter(api,wallet)
  const review=()=>j.prepare(x,{})
  const offer=async()=>(await review()).rfqRefresh
  return {f,x,wallet,api,j,calls,hooks,offer,review}
}

test('USDC → GEx keeps the first fixed order with manual consent and a final maker proof for the same bytes',async()=>{
  for(const opts of [{},{sponsored:true},{existing:true}]){
    const {f,review,calls}=await setup(opts)
    const plan=await review()
    assert.equal(plan.rfqReceiver,f.receiver)
    assert.equal(plan.minimum,floor)
    assert.equal(new Map(plan.lines).get('JupiterZ 固定收款（鏈上）'),'0.05307875 GEx')
    assert.equal(new Map(plan.lines).get('帳戶租金上限'),opts.sponsored||opts.existing?undefined:'0.000790525 SOL')
    assert.deepEqual(calls,{orders:[null],simulations:1,mints:1,wallet:0,executes:0})
    assert.equal(plan.walletRequested(),false)
    const result=await plan.send(undefined,()=>true)
    assert.equal(result.id,'offline-fill')
    assert.equal(plan.walletRequested(),true)
    await assert.rejects(plan.send(undefined,()=>true))
    assert.deepEqual(calls,{orders:[null],simulations:2,mints:2,wallet:1,executes:1})
  }
})

test('late maker failure returns to risk review without replacing the message or extending the deadline',async()=>{
  const {hooks,review,calls,f}=await setup({existing:true})
  hooks.sim=s=>{
    s.err=null
    s.logs=[]
    s.preTokenBalances[2].uiTokenAmount.amount=String(floor+1n)
    s.postTokenBalances[0].uiTokenAmount.amount='0'
    s.postTokenBalances[1].uiTokenAmount.amount='19223800'
    s.postTokenBalances[3].uiTokenAmount.amount=String(floor+200n)
  }
  const first=await review()
  assert.equal(first.rfqReceiver,undefined)
  delete hooks.sim
  let manual
  await assert.rejects(first.send(undefined,()=>true),error=>{
    manual=error.rfqReview
    return error.simulationFailed&&!!manual
  })
  assert.equal(first.walletRequested(),false)
  assert.equal(manual.rfqReceiver,f.receiver)
  assert.equal(manual.till,first.till)
  assert.equal(calls.wallet,0)
  await assert.rejects(first.send(undefined,()=>true))
  await manual.send(undefined,()=>true)
  assert.deepEqual(calls,{orders:[null],simulations:3,mints:2,wallet:1,executes:1})
})

test('only one of signing and requesting a fresh price may consume the original fixed order',async()=>{
  const {j,x,review,calls}=await setup()
  const original=await review()
  const refresh=await j.prepare(x,{},undefined,original.rfqRefresh)
  await assert.rejects(original.send(undefined,()=>true))
  assert.equal(calls.wallet,0)
  await refresh.send(undefined,()=>true)
  await assert.rejects(j.prepare(x,{},undefined,refresh.rfqRefresh))
  assert.deepEqual(calls.orders,[null,'metis,dflow,okx'])
  assert.equal(calls.executes,1)
})

test('expiry and changes to the original order or account never request a signature or auto-refresh',async()=>{
  for(const change of [
    (r,w)=>w.account=r.maker,r=>r.quoteId='changed',r=>r.transaction='other',
    r=>r.requestId='other',r=>r.outAmount='5201718',r=>r.expireAt='1000000000'
  ]){
    const {hooks,review,wallet,calls}=await setup()
    let quote
    hooks.quote=r=>{quote=r}
    const plan=await review()
    change(quote,wallet)
    await assert.rejects(plan.send(undefined,()=>true))
    assert.deepEqual(calls.orders,[null])
    assert.equal(calls.wallet,0)
  }
  const {review,calls}=await setup()
  const plan=await review()
  const now=Date.now
  try{
    Date.now=()=>plan.till
    await assert.rejects(plan.send(undefined,()=>true),/過期/)
  }finally{Date.now=now}
  assert.equal(calls.wallet,0)
  assert.deepEqual(calls.orders,[null])
})

test('background and generic Token-2022 failures never create an exception',async()=>{
  const {api,x,f,calls,j,hooks}=await setup()
  await assert.rejects(probeMarket(api,x,f.owner),e=>e.simulationFailed&&!e.rfqReview)
  await assert.rejects(j.prepare(x,{},undefined,undefined,api),e=>e.simulationFailed&&!e.rfqReview)
  assert.equal(calls.executes,0)
  assert.equal(calls.mints,0)
  hooks.sim=sim=>{sim.innerInstructions=[]}
  await assert.rejects(j.prepare(x,{rfqOffer:true,manualRfq:true}),e=>e.simulationFailed&&!e.rfqReview)
  hooks.sim=sim=>{sim.err={InstructionError:[3,{Custom:3012}]}}
  await assert.rejects(j.prepare(x,{}),e=>e.simulationFailed&&!e.rfqReview)
  await assert.rejects(j.prepare(x,{},undefined,{}))
  assert.equal(calls.wallet,0)
})

test('an explicit refresh is single-use and bound to this wallet session, amount and slippage',async()=>{
  const {j,api,x,wallet,calls,offer}=await setup()
  const token=await offer()
  await assert.rejects(new Jupiter(api,{...wallet}).prepare(x,{},undefined,token))
  await assert.rejects(j.prepare(x,{},undefined,token))
  for(const patch of [{amount:x.amount+1n},{bps:100},{buy:false},{output:x.input}]){
    await assert.rejects(j.prepare({...x,...patch},{},undefined,await offer()))
  }
  assert(!calls.orders.includes('metis,dflow,okx'))
  assert.equal(calls.wallet,0)
})

test('a lower fixed price still needs the matching fill, fresh maker proof and explicit consent',async()=>{
  for(const outAmount of ['5201718','5201717','616595']){
    const {j,x,hooks,offer,calls}=await setup()
    const token=await offer()
    const fresh=await rfqFixture({outAmount})
    hooks.quote=r=>Object.assign(r,fresh.quote(2))
    hooks.sim=sim=>Object.assign(sim,fresh.simulation())
    const plan=await j.prepare(x,{},undefined,token)
    assert.equal(plan.minimum,BigInt(outAmount))
    assert.match(plan.minimumChange,/0\.05307875 GEx → /)
    assert.equal(plan.rfqReceiver,fresh.receiver)
    assert.equal(calls.mints,2)
    await assert.rejects(plan.send(),/確認/)
    assert.equal(calls.wallet,0)
  }
})

test('manual reprice rejects mismatched fills, non-fixed, expired, replayed or unverifiable quotes',async()=>{
  for(const patch of [
    {outAmount:'616595',otherAmountThreshold:'616595'},{router:'metis'},{guaranteedPrice:false},
    {requestId:'order-1'},{quoteId:'quote-1'},{expireAt:'1000000000'},{maker:'bad'}
  ]){
    const {j,x,calls,hooks,offer}=await setup()
    const token=await offer()
    hooks.quote=r=>Object.assign(r,patch)
    await assert.rejects(j.prepare(x,{},undefined,token),e=>!e.rfqReview)
    assert.deepEqual(calls.orders,[null,'metis,dflow,okx'])
    assert.equal(calls.wallet,0)
  }
  const {j,x,hooks,offer,f}=await setup()
  const stale=await offer()
  hooks.quote=r=>r.transaction=f.quote(1).transaction
  await assert.rejects(j.prepare(x,{},undefined,stale),/JupiterZ/)
})

test('missing acknowledgement or leaving the foreground stops the request, including during the last simulation',async()=>{
  for(const consent of [undefined,true,()=>false,(()=>{let active=true;return ()=>{const ok=active;active=false;return ok}})()]){
    const {calls,review}=await setup()
    const plan=await review()
    await assert.rejects(plan.send(undefined,consent))
    assert.equal(plan.walletRequested(),false)
    assert.equal(calls.wallet,0)
    assert.equal(calls.executes,0)
  }
})

test('changes to the fee, actual rent, mint or either transfer stop signing even after consent',async()=>{
  for(const change of [
    h=>h.fee=100,
    h=>h.mint=m=>m.extensions.push({extension:'transferFeeConfig'}),
    h=>h.sim=s=>s.innerInstructions[0].instructions[1].parsed.info.lamports++,
    h=>h.sim=s=>s.innerInstructions[1].instructions[1].parsed.info.destination='wrong',
    h=>h.sim=s=>s.innerInstructions[1].instructions[0].parsed.info.amount='19213801',
    h=>h.sim=s=>s.err={InstructionError:[3,{Custom:17}]},
    h=>h.sim=s=>s.err=null
  ]){
    const {calls,hooks,review}=await setup()
    const plan=await review()
    change(hooks)
    await assert.rejects(plan.send(undefined,()=>true))
    assert.equal(calls.wallet,0)
    assert.equal(calls.executes,0)
  }
})

test('proof rejects spoofed programs, modified fill, route, wrong accounts, incomplete evidence and unrelated debits',async()=>{
  const {f,x}=await setup()
  const cases=[
    p=>p.r.routePlan[0].swapInfo.ammKey=f.owner,
    p=>p.r.routePlan.push(p.r.routePlan[0]),
    p=>p.r.swapType='aggregator',
    p=>p.r.slippageBps=1,
    p=>p.r.inAmount='19213801',
    p=>p.r.outAmount='5307874',
    p=>p.r.expireAt='1000000000',
    p=>p.r.rentFeePayer=f.maker,
    p=>p.x.output.id=f.owner,
    p=>p.x.input.id=f.maker,
    p=>p.tx.messageBytes[5]^=1,
    p=>p.tx.messageBytes[p.tx.messageBytes.length-39-6]^=1,
    p=>p.tx.messageBytes[p.tx.messageBytes.length-30]^=1,
    p=>p.tx.messageBytes[p.tx.messageBytes.length-22]^=1,
    p=>p.tx.messageBytes[p.tx.messageBytes.length-2]^=1,
    p=>p.sim.logs[2]='Program log: '+p.sim.logs[2],
    p=>p.sim.err.InstructionError[0]=2,
    p=>p.sim.innerInstructions[1].instructions.reverse(),
    p=>p.sim.innerInstructions[1].instructions.push(p.sim.innerInstructions[1].instructions[0]),
    p=>p.sim.innerInstructions[1].instructions[0].parsed.info.source=f.receiver,
    p=>p.sim.innerInstructions[1].instructions[1].parsed.info.authority=f.owner,
    p=>p.sim.innerInstructions[1].instructions[1].parsed.info.source=f.receiver,
    p=>p.sim.innerInstructions[1].instructions[1].parsed.info.tokenAmount.amount='1',
    p=>p.sim.innerInstructions[0].instructions[1].parsed.info.newAccount=f.maker,
    p=>p.sim.postBalances[1]--,
    p=>p.sim.preTokenBalances[0].owner=f.maker,
    p=>p.sim.preTokenBalances.pop(),
    p=>p.sim.postTokenBalances[0].uiTokenAmount.amount='1',
    p=>{for(const rows of [p.sim.preTokenBalances,p.sim.postTokenBalances])rows[0].uiTokenAmount.amount='1'},
    p=>{for(const rows of [p.sim.preTokenBalances,p.sim.postTokenBalances])rows[2].uiTokenAmount.amount='5307875'},
    p=>p.mint.mintAuthority=f.owner,
    p=>p.mint.extensions[0].state.programId=f.maker,
    p=>p.mint.extensions.push({extension:'unknown'})
  ]
  for(const edit of cases){
    const r=f.quote(),account=structuredClone(f.mintData)
    const input={r,tx:decode(r),x:structuredClone(x),owner:f.owner,minimum:floor,fee:f.fee,sim:f.simulation(),
      mint:account.data.parsed.info,readMint:async()=>account}
    edit(input)
    await assert.rejects(verifyMakerShortfall(input),String(edit))
  }
})

test('renewal requires a new fixed order for the original intent and new consent',async()=>{
  const {j,x,review,f,api,calls,hooks}=await setup()
  const prior=await review()
  const options={renewal:prior.renewal,renewRead:api}
  for(const change of [{amount:x.amount+1n},{output:x.input},{bps:x.bps+1}]){
    await assert.rejects(j.prepare({...x,...change},options))
  }
  assert.equal(calls.orders.length,1)
  for(const patch of [{router:'metis'},{guaranteedPrice:false},{quoteId:'quote-1'},{requestId:'order-1'},
    {transaction:f.quote(1).transaction},{expireAt:'1000000000'}]){
    hooks.quote=r=>Object.assign(r,patch)
    await assert.rejects(j.prepare(x,options),e=>e.quoteExpired===true)
  }
  hooks.quote=null
  const next=await j.prepare(x,options)
  assert.equal(next.rfqReceiver,f.receiver)
  assert.notEqual(next.rfqRefresh,prior.rfqRefresh)
  assert.notEqual(next.renewal.requestId,prior.renewal.requestId)
  assert(calls.orders.slice(1).every(exclude=>exclude==='metis,dflow,okx'))
  await assert.rejects(next.send(undefined,()=>false))
  assert.equal(calls.wallet,0)
  assert.equal(calls.executes,0)
})

test('a null Solana fee, expired RFQ and invalid blockhash signal a fresh preview, never a wallet request',async()=>{
  for(const kind of ['fee','block','quote']){
    const {hooks,review,calls}=await setup()
    const plan=await review()
    if(kind==='fee')hooks.fee=null
    else hooks.sim=sim=>{
      if(kind==='block')sim.err='BlockhashNotFound'
      else{
        sim.err={InstructionError:[2,{Custom:2506}]}
        sim.logs=['Program '+orderEngine+' failed: custom program error: 0x9ca']
      }
    }
    await assert.rejects(plan.send(undefined,()=>true),e=>e.quoteExpired===true)
    assert.equal(calls.wallet,0)
    assert.equal(calls.executes,0)
  }
})

test('a signature returned too late is discarded before locking or executing, and cannot authorize its replacement',async t=>{
  const {review,wallet,j,x,calls,api}=await setup()
  const prior=await review()
  const sign=wallet.signTransaction
  wallet.signTransaction=async data=>{
    const signature=await sign(data)
    t.mock.method(Date,'now',()=>prior.till)
    return signature
  }
  let locked=false
  await assert.rejects(prior.send(()=>{locked=true},()=>true),e=>e.quoteExpired&&e.signedNotSent)
  assert.equal(locked,false)
  const fresh=await j.prepare(x,{renewal:prior.renewal,renewRead:api})
  assert.equal(fresh.walletRequested(),false)
  await assert.rejects(fresh.send())
  assert.equal(calls.wallet,1)
  assert.equal(calls.executes,0)
})
