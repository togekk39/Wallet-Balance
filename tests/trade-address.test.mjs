import {test} from 'node:test'
import assert from 'node:assert/strict'
import {SOL,OSMO} from '../app/src/main/assets/trade-core.js'
import {base58,bech32} from '../app/src/main/assets/vendor/protocol.js'

globalThis.window={scrollTo(){}}
globalThis.document={addEventListener(){},querySelector(){return null}}
const {TradingDesk}=await import('../app/src/main/assets/trading.js')
const sol={chain:SOL,account:base58.encode(new Uint8Array(32).fill(7)),name:'Solana',methods:[]}
const osmo={chain:OSMO,account:bech32.encode('osmo',bech32.toWords(new Uint8Array(20).fill(2))),name:'Osmosis'}
const copyButtons=desk=>Array.from(desk.render().matchAll(/data-desk="(copy[^"]*)"/g),m=>m[1])

function marketBatch(){
  const desk=new TradingDesk({active:()=>true,getAssets:()=>[],repaint(){}})
  const wallet={...sol,valid(){}}
  desk.sessions.set(SOL,wallet)
  const legs=['A','B'].map(symbol=>({asset:{id:symbol,symbol},side:'buy'}))
  const batch=desk.batch={wallet,account:wallet.account,mode:'invest',form:{mode:'market'},legs,created:Date.now()}
  desk.screen='batch'
  const requests=[]
  desk.prepareLeg=async()=>{
    const leg=legs.find(l=>!l.receipt&&!l.skipped)
    desk.review({leg,tradeAccount:wallet.account,minimum:1n,walletRequested:()=>false,
      async send(_,consent,request){
        assert.equal(consent,undefined)
        await desk.preflight?.()
        request()
        requests.push(leg)
        return {chain:SOL,id:leg.asset.id,...desk.outcome}
      }},wallet,'Buy')
  }
  return {desk,batch,wallet,requests}
}

test('a foreground transition resumes trading and refreshes strategy monitors only once',async t=>{
  const desk=new TradingDesk({active:()=>true,getAssets:()=>[],repaint(){}})
  await Promise.resolve()
  assert.equal(desk.strategies.foreground,desk.foreground)
  const signal=desk.foreground.controller.signal
  const refresh=t.mock.method(desk.strategies,'refreshActive',()=>{})
  const retry=t.mock.method(desk,'refreshRetry',()=>{})
  window.onStrategyVisibility(false)
  await Promise.resolve()
  assert.ok(signal.aborted)
  assert.equal(refresh.mock.callCount(),0)
  assert.equal(retry.mock.callCount(),0)
  window.onStrategyVisibility(true)
  await Promise.resolve()
  assert.equal(retry.mock.callCount(),1)
  assert.equal(refresh.mock.callCount(),1)
  window.onStrategyVisibility(true)
  await Promise.resolve()
  assert.equal(refresh.mock.callCount(),1)
})

test('direct batch signing stops at a pending, failed or unverified receipt, including after resolving it later',async()=>{
  for(const outcome of [{pending:true},{failed:true},{unverified:true}]){
    const {desk,batch,requests}=marketBatch()
    desk.outcome=outcome
    await desk.action('basketDirect')
    assert.equal(requests.length,0)
    await desk.action('basketToggleReview')
    assert.equal(requests.length,0)
    await desk.action('basketDirect')
    assert.deepEqual(requests,[batch.legs[0]])
    assert.equal(desk.canSkipReview,false)
    await desk.action('basketDirect')
    const receipt=batch.legs[0].receipt
    receipt.pending=receipt.failed=receipt.unverified=false
    await desk.advanceRetry(receipt)
    assert.deepEqual(requests,[batch.legs[0]])
    assert.equal(batch.legs[1].receipt,undefined)
  }
})

test('a pause, tab change, stale leg or changed session in the last check invalidates a direct request',async()=>{
  for(const interrupt of [
    ()=>{window.onStrategyVisibility(false);window.onStrategyVisibility(true)},
    ({desk})=>desk.leave(),
    ({batch})=>batch.legs[0].skipped=true,
    ({batch})=>batch.stopped=true,
    ({wallet})=>wallet.account='other',
    ({desk,wallet})=>desk.sessions.set(SOL,{...wallet}),
    ({desk,batch})=>desk.batch={...batch}
  ]){
    const fixture=marketBatch(),{desk,requests}=fixture
    await desk.action('basketToggleReview')
    desk.preflight=()=>interrupt(fixture)
    await desk.action('basketDirect')
    assert.equal(requests.length,0)
    assert.equal(desk.receipts.length,0)
    assert(desk.error)
  }
})

test('a manual Jupiter order requires uninterrupted foreground and the same account until the wallet request',async()=>{
  for(const single of [true,false])for(const kind of ['market','fixed','limit'])for(const interrupt of [
    ()=>window.onStrategyVisibility(false),
    ()=>{window.onStrategyVisibility(false);window.onStrategyVisibility(true)},
    ({desk})=>desk.leave(),
    ({desk,wallet})=>desk.sessions.set(SOL,{...wallet}),
    ({wallet})=>wallet.account='changed',
    ({desk})=>desk.active=()=>false,
    ...(single?[]:[
      ({batch})=>batch.legs[0].skipped=true,
      ({batch})=>batch.account='changed',
      ({batch})=>batch.stopped=true
    ])
  ]){
    const fixture=marketBatch(),{desk,batch,wallet,requests}=fixture
    if(single){desk.section='ticket';desk.batch=null}
    const leg=single?undefined:batch.legs[0]
    const fixed=kind==='fixed',renewal=kind==='limit'?undefined:{}
    desk.review({leg,tradeAccount:wallet.account,renewal,rfqReceiver:fixed?'receiver':null,
      rfqAccepted:fixed,walletRequested:()=>false,async send(_,consent,request){
        interrupt(fixture)
        await Promise.resolve()
        request?.()
        if(consent)assert.ok(consent())
        requests.push('wallet')
        return {chain:SOL,id:'trade'}
      }},wallet,'Buy')
    await desk.action('sign')
    assert.deepEqual(requests,[])
    assert.equal(desk.receipts.length,0)
    assert.match(desk.error,/已暫停|Paused/)
  }
})

test('opening the wallet after a valid request can pause the app without dropping the receipt',async()=>{
  const {desk,wallet,requests}=marketBatch()
  desk.section='ticket'
  desk.batch=null
  desk.review({tradeAccount:wallet.account,renewal:{},rfqReceiver:'receiver',rfqAccepted:true,
    async send(_,consent,request){
      request()
      assert.equal(consent(),true)
      requests.push('wallet')
      window.onStrategyVisibility(false)
      await Promise.resolve()
      window.onStrategyVisibility(true)
      return {chain:SOL,id:'trade'}
    }},wallet,'Buy')
  await desk.action('sign')
  assert.deepEqual(requests,['wallet'])
  assert.equal(desk.receipts.length,1)
  assert.equal(desk.receipts[0].id,'trade')
})

test('early and late fixed-price warnings never inherit direct signing consent',async()=>{
  for(const late of [false,true]){
    const {desk,batch,requests}=marketBatch()
    const prepare=desk.prepareLeg
    desk.prepareLeg=async()=>{
      await prepare()
      if(late)desk.plan.send=async()=>{throw Object.assign(Error('maker'),{rfqReview:{rfqReceiver:'receiver'}})}
      else desk.plan.rfqReceiver='receiver'
    }
    await desk.action('basketToggleReview')
    await desk.action('basketDirect')
    assert.equal(desk.screen,'review')
    assert.equal(desk.plan.rfqReceiver,'receiver')
    assert(!desk.plan.rfqAccepted)
    assert.equal(requests.length,0)
    assert.equal(desk.canSkipReview,false)
    if(late)assert.equal(batch.skipReview,false)
  }
})

test('old previews renew just the unsigned leg in the foreground, with no inherited risk consent',async()=>{
  const {desk,batch,wallet,requests}=marketBatch()
  batch.created-=86400000
  batch.legs[0].receipt={id:'done'}
  const leg=batch.legs[1]
  Object.assign(leg,{side:'sell',amount:1n})
  leg.asset.d=0
  const renewal={fixed:true}
  const plan={leg,till:Date.now()-1,tradeAccount:wallet.account,renewal,rfqReceiver:'manual',rfqAccepted:true,
    walletRequested:()=>false,send(){assert.fail('an expired review must never be signed')}}
  desk.review(plan,wallet,'Sell')
  let visible=false,previews=0,finish
  desk.active=()=>visible
  desk.prepareOrder=async f=>{
    previews++
    assert.equal(f.base.id,leg.asset.id)
    assert.equal(f.renewal,renewal)
    await assert.rejects(f.renewRead('jup','/swap/v2/execute',{}))
    await new Promise(done=>{finish=done})
    return [{...plan,rfqAccepted:false,till:Date.now()+20000,lines:[]},wallet,'Sell']
  }
  await desk.sign()
  await desk.refreshRetry()
  visible=true
  batch.stopped=true
  await desk.refreshRetry()
  batch.stopped=false
  assert.equal(previews,0)
  const active=desk.refreshRetry()
  await new Promise(done=>setImmediate(done))
  await desk.refreshRetry()
  assert.equal(desk.plan.rfqAccepted,false)
  finish()
  await active
  await desk.refreshRetry()
  assert.equal(previews,1)
  assert.equal(desk.plan.leg,leg)
  assert.equal(desk.plan.renewed,true)
  assert.equal(desk.plan.rfqAccepted,false)
  assert.equal(desk.screen,'review')
  assert.equal(requests.length,0)
  assert.equal(batch.legs[0].receipt.id,'done')
})

test('a stale renewal cannot replace a changed wallet, leg, screen or pending signature',async()=>{
  for(const change of [
    ({wallet})=>wallet.account='other',
    ({batch})=>batch.legs[0].receipt={pending:true},
    ({desk})=>desk.back(),
    ({desk})=>desk.plan.walletRequested=()=>true,
    ()=>window.onStrategyVisibility(false)
  ]){
    const env=marketBatch(),{desk,batch,wallet}=env,leg=batch.legs[0]
    Object.assign(leg,{side:'sell',amount:1n})
    leg.asset.d=0
    desk.review({leg,till:Date.now()-1,tradeAccount:wallet.account,renewal:{},walletRequested:()=>false},wallet,'Sell')
    desk.prepareOrder=async()=>{
      change(env)
      return [{lines:[],tradeAccount:wallet.account,till:Date.now()+20000},wallet,'Sell']
    }
    await desk.refreshRetry()
    assert.equal(desk.plan?.renewed,undefined)
    assert.equal(env.requests.length,0)
  }
})

test('automatic progression requires a confirmed receipt in this same retry batch',async()=>{
  const desk=new TradingDesk({active:()=>false,getAssets:()=>[]})
  desk.sessions.set(SOL,sol)
  const receipt={},batch=desk.batch={wallet:sol,legs:[{receipt},{}]}
  desk.screen='batch'
  let calls=0
  desk.prepareLeg=async()=>{calls++}
  await desk.advanceRetry(receipt)
  batch.autoReview=true
  await desk.advanceRetry({...receipt})
  for(const key of ['pending','unverified','failed']){
    receipt[key]=true
    await desk.advanceRetry(receipt)
    delete receipt[key]
  }
  assert.equal(calls,0)
  await desk.advanceRetry(receipt)
  assert.equal(calls,1)
})

test('a pending sale confirmed after switching tabs refreshes the original chain and signer once',async()=>{
  const syncs=[],hash='A'.repeat(64)
  const desk=new TradingDesk({
    active:()=>false,getAssets:()=>[],onTradeConfirmed:(chain,account)=>syncs.push([chain,account]),
    api:async()=>({tx_response:{txhash:hash,height:'50',code:0}})
  })
  const wallet={...osmo,valid(){}}
  desk.sessions.set(OSMO,wallet)
  desk.sessions.set(SOL,sol)
  desk.reset(OSMO)
  const send=async()=>({chain:OSMO,id:hash,pending:true})
  desk.review({tradeAccount:wallet.account,send},wallet,'Sell',[],'sell')
  await desk.sign()
  assert.deepEqual(syncs,[])
  desk.reset(SOL)
  await desk.action('receipt:0')
  assert.deepEqual(syncs,[['osmosis',osmo.account]])
  await desk.action('receipt:0')
  assert.equal(syncs.length,1)
  desk.review({send:async()=>({chain:OSMO,id:hash})},wallet,'Cancel',[],'sell')
  await desk.sign()
  assert.equal(syncs.length,1)
})

test('Osmosis deposits copy the displayed recipient regardless of session order and reject stale clicks',async t=>{
  const writes=[]
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:value=>writes.push(value)}})
  t.after(()=>{delete navigator.clipboard})
  for(const order of [[sol,osmo],[osmo,sol]]){
    writes.length=0
    const desk=new TradingDesk({active:()=>true,repaint:()=>{},getAssets:()=>[]})
    for(const wallet of order)desk.sessions.set(wallet.chain,wallet)
    desk.reset(OSMO)
    desk.section='funds'
    assert(desk.render().includes(osmo.account))
    const [deposit]=copyButtons(desk)
    await desk.action(deposit)
    assert.deepEqual(writes,[osmo.account])
    desk.screen='accounts'
    const buttons=copyButtons(desk)
    assert.equal(buttons.length,2)
    for(const button of buttons)await desk.action(button)
    assert.deepEqual(writes,[osmo.account,...order.map(w=>w.account)])
    desk.sessions.set(OSMO,{...osmo,account:osmo.account+'x'})
    await desk.action(deposit)
    desk.sessions.delete(OSMO)
    await desk.action(deposit)
    await desk.action('copy')
    assert.equal(writes.length,3)
  }
})
