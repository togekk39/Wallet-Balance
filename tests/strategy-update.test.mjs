import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mints,SOL,jupiterLimits} from '../app/src/main/assets/trade-core.js'
import {Jupiter} from '../app/src/main/assets/jupiter.js'
import {createStrategy,capturePrice,compile,modes,periodAt} from '../app/src/main/assets/strategy.js'
import {day} from '../app/src/main/assets/strategy-valuation.js'
import {monitorStrategy,emptyMonitor,refreshMonitor} from '../app/src/main/assets/strategy-monitor.js'
import {StrategyStore,decodeStore,newEntry,reconcile,ForegroundCoordinator} from '../app/src/main/assets/strategy-store.js'
import {authorizeUpdate,revokeUpdate,pendingEdit,updateCandidate} from '../app/src/main/assets/strategy-update.js'
import {riskGuard,updatePrice} from '../app/src/main/assets/strategy-execution.js'

const now=Date.parse('2026-11-27T17:00:00Z'),walletId=mints[3].id,assetId=mints[0].id
const oid='221281c1-0b8f-4b69-b0ed-3e0816e46f5a'
const draft={template:'price',side:'buy',amount:'20',direction:'below',days:'1',assetId,price:'100',bps:'50'}
const settings={consent:true,min:'70',max:'130',stepPct:'10',totalPct:'12',cooldown:60000}
const basis={underlyingId:assetId,source:'CoinGecko',url:'https://example.test/history',unit:'price',
  currency:'USD',period:'UTC',asOf:now-7*day,publishedAt:now-7*day,availableAt:now,fetchedAt:now,
  expiresAt:now+3600000,quality:'verified',version:'1',adjustment:'perCurrentShare',
  values:{price:'110',start:String(now-7*day),closes:''}}
const price={assetId,usd:'130',asOf:now,source:'Jupiter',closed:false}
const permission={walletId,assetId,orderId:oid,eligible:true,expiryGuaranteed:true,until:now+day,source:'CoinGecko'}
const quote={input:mints[1].id,output:assetId,amount:20000000n,min:1200n,asOf:now,expiresAt:now+20000,bps:50}
const proposal=()=>monitorStrategy({template:'rolling',assetId,basis:'d7',threshold:'5',direction:'below',mode:'dynamic',
  window:'7',age:'1',cooldown:'60',days:'7'},now,'monitor')
function order(){
  const s={...createStrategy(draft,now-300000,'plain',walletId),expiresAt:now+1800000}
  const row={...compile(s).orders[0].body,kind:'trigger',id:oid,state:'open',orderState:'open',rawState:'open',
    updatedAt:now-1000,userPubkey:walletId,initialInputAmount:'20000000',remainingInputAmount:'20000000',events:[]}
  const entry=newEntry(s,s.createdAt)
  entry.legs.push({approvedAt:now-30000,tx:null,state:'pending',orderId:oid})
  reconcile(entry,[row],now)
  const w=proposal()
  const signal=newEntry(w,now,refreshMonitor(w,emptyMonitor(),{price,basis},now))
  authorizeUpdate(entry,signal,settings,now)
  return {entry,ctx:{intent:'update',now,signal,walletId,version:1,accessUntil:now+day,row,permission,quote,balance:20000000n,foreground:true}}
}
function database(){
  let text=''
  return new StrategyStore(async(op,next)=>{
    assert.equal(op,'strategies')
    if(!next)return text
    if(JSON.parse(next).revision!==decodeStore(text).revision+1)throw Error('conflict')
    text=next
    return 'ok'
  })
}
async function mock(t,scenario='ok'){
  t.mock.timers.enable({apis:['Date'],now})
  const store=database(),foreground=new ForegroundCoordinator()
  const {entry,ctx:{row,signal}}=order()
  const calls={patch:[],read:0,create:0,deposit:0,cancel:0,sign:0}
  const spot={chain:'solana',assetId:'@native',source:'Jupiter',currency:'USD',price:130,fetchedAt:now,observedAt:now}
  const market={online:true,assets:[{chain:'solana',mint:'@native'}],cache:{spots:{'USD:solana:@native':spot}}}
  const wallet={chain:SOL,account:walletId,valid(){},signMessage(){calls.sign++},signTransaction(){calls.sign++}}
  const api=async(service,path,body,token,patch,guard)=>{
    guard?.()
    if(service==='solana'){
      assert.equal(body.method,'getTokenAccountsByOwner')
      return {id:1,result:{value:[{account:{data:{parsed:{info:{owner:walletId,mint:mints[1].id,
        state:'initialized',tokenAmount:{decimals:6,amount:'20000000'}}}}}}]}}
    }
    if(path.startsWith('/swap/v2/order?'))return {inputMint:quote.input,outputMint:quote.output,swapMode:'ExactIn',
      inAmount:'20000000',outAmount:'100000',otherAmountThreshold:'99500',slippageBps:50}
    if(path.startsWith('/trigger/v2/orders/history?')){
      calls.read++
      if(scenario==='changed'&&calls.read===2)row.updatedAt++
      if(calls.read===3){
        if(scenario==='queue-missing')return {orders:[]}
        if(scenario==='queue-duplicate')return {orders:[{...row},{...row}]}
        if(scenario==='queue-429')throw Object.assign(Error('limited'),{status:429})
        if(scenario==='queue-cross-during-read')spot.price=99
        if(scenario==='queue-revoke-during-read')await store.change(await store.read(),entries=>{
          revokeUpdate(entries[0])
          entries[1].paused=true
        })
      }
      return {orders:[{...row}]}
    }
    if(patch){
      assert.equal(path,'/trigger/v2/orders/price/'+oid)
      assert.equal(token,'test-session')
      assert.equal(pendingEdit((await store.read()).entries[0]).status,'pending')
      calls.patch.push(body)
      if(scenario==='background')foreground.setVisible(false)
      if(scenario==='timeout'||scenario==='queue-timeout')throw Error('timeout')
      row.triggerPriceUsd=body.triggerPriceUsd
      row.updatedAt=now
      return {id:oid}
    }
    if(path.includes('deposit'))calls.deposit++
    else if(path.includes('cancel'))calls.cancel++
    else calls.create++
    throw Error('unexpected operation')
  }
  const limited=jupiterLimits(api,()=>now,async()=>{
    const saved=await store.read()
    if(!pendingEdit(saved.entries[0]))return
    if(scenario==='revoked')await store.change(saved,entries=>revokeUpdate(entries[0]))
    if(scenario==='queue-equal')spot.price=104.5
    if(scenario==='queue-cross')spot.price=104.49999999
    if(scenario==='queue-expired')spot.observedAt=now-30000
    if(scenario==='queue-no-quote')market.cache.spots={}
    if(scenario==='queue-wrong-currency')spot.currency='EUR'
    if(scenario==='queue-partial')row.remainingInputAmount='12000000'
    if(scenario==='queue-revised')row.updatedAt++
    if(scenario==='queue-closed')row.orderState='filled'
  })
  const jup=new Jupiter(scenario==='revoked'||scenario.startsWith('queue-')?limited:api,wallet)
  jup.auth={accessToken:'test-session',expiresAt:new Date(now+day).toISOString()}
  jup.pricePermission=async()=>permission
  const controller={store,foreground,desk:{wallet,jup,api,getStrategyMarket:()=>market}}
  if(scenario==='noPermission')delete jup.pricePermission
  if(scenario==='unapproved')delete entry.update
  if(scenario==='partial')row.remainingInputAmount='1'
  if(scenario==='filled')row.orderState='filled'
  if(scenario==='trigger')signal.monitor.price={...price,usd:'104.5'}
  if(scenario==='noSession')jup.auth=null
  if(scenario==='switched')wallet.account=mints[1].id
  await store.change(await store.read(),entries=>entries.push(entry,signal))
  const run=()=>foreground.run('price:'+oid,guard=>updatePrice(controller,'plain',guard))
  return {store,controller,calls,row,run,foreground}
}
test('price guard validates full immutable scope and exact trigger, rejecting ineligible, partial, stale and crossed states',()=>{
  const {entry,ctx}=order()
  assert.equal(riskGuard(entry,ctx).target,'104.5')
  for(const change of [{walletId:mints[0].id},{version:2},{foreground:false},{now:now+day},{balance:1n},
    {permission:{...permission,eligible:false}},{permission:{...permission,expiryGuaranteed:false}},{accessUntil:now-1},
    {quote:{...quote,bps:51}},{quote:{...quote,amount:1n}},{quote:{...quote,min:0n}}]){
    assert.throws(()=>riskGuard(entry,{...ctx,...change}))
  }
  for(const change of [{kind:'dca'},{orderType:'oco'},{orderType:'otoco'},{trailingBps:50},{triggeredAt:now},
    {triggerMint:mints[1].id},{triggerCondition:'above'},{initialInputAmount:'10'},{remainingInputAmount:'1'},
    {slippageBps:55},{expiresAt:now+500},{fillPercent:1},{inputUsed:'1'},{rawState:'ready_expire'},
    {events:[{type:'fill',state:'success'}]},{orderState:'filled'},{userPubkey:mints[0].id},{triggerPriceUsd:99}]){
    assert.throws(()=>riskGuard(entry,{...ctx,row:{...ctx.row,...change}}),JSON.stringify(change))
  }
  for(const change of [{paused:true},{update:null},{syncedAt:now-60000}]){
    assert.throws(()=>riskGuard({...entry,...change},ctx))
  }
  for(const change of [{usd:'104.5'},{usd:'90'},{asOf:now-20000},{assetId:mints[3].id}]){
    const signal=structuredClone(ctx.signal)
    Object.assign(signal.monitor.price,change)
    assert.throws(()=>riskGuard(entry,{...ctx,signal}))
  }
  const signal=structuredClone(ctx.signal)
  signal.monitor.current.snapshot.quality='reported'
  assert.throws(()=>riskGuard(entry,{...ctx,signal}))
  assert.throws(()=>authorizeUpdate(entry,signal,settings,now))
  assert.throws(()=>authorizeUpdate(entry,ctx.signal,{...settings,consent:false},now))
  revokeUpdate(entry)
  assert.throws(()=>riskGuard(entry,ctx))
})
test('incremental edits cannot move the original authorization baseline or exceed one update limit',()=>{
  const {entry,ctx}=order(),previous=riskGuard(entry,ctx)
  entry.update.history.push({...previous,status:'confirmed',at:now-65000})
  ctx.row.triggerPriceUsd=104.5
  const s=ctx.signal
  const newer={...basis,version:'2',values:{...basis.values,price:'120'}}
  s.monitor=refreshMonitor(s.strategy,s.monitor,{price,basis:newer},now)
  assert.equal(s.monitor.current.target,'114')
  assert.throws(()=>riskGuard(entry,ctx),/偏移|limits/)
  entry.update.grant.totalPct='20'
  entry.update.grant.stepPct='5'
  assert.throws(()=>riskGuard(entry,ctx),/偏移|limits/)
})
test('the only write is a single typed price PATCH, CAS races and restart reconcile before any replay',async t=>{
  const {run,store,controller,calls}=await mock(t)
  const first=run()
  assert.equal(first,run())
  const parallel=updatePrice({...controller},'plain',()=>{})
  const outcomes=await Promise.allSettled([first,parallel])
  assert.equal(outcomes.filter(o=>o.status==='fulfilled').length,1)
  assert.deepEqual(calls.patch,[{orderType:'single',triggerPriceUsd:104.5}])
  const [pending]=(await store.read()).entries
  assert.equal(pendingEdit(pending).status,'acknowledged')
  const restarted={...controller,foreground:new ForegroundCoordinator()}
  await updatePrice(restarted,'plain',()=>{})
  const data=await store.read()
  assert.equal(data.entries[0].update.history[0].status,'confirmed')
  await assert.rejects(run())
  assert.equal(calls.patch.length,1)
  assert.equal(calls.sign+calls.create+calls.deposit+calls.cancel,0)
  assert.doesNotMatch(JSON.stringify(data),/test-session|accessToken|refreshToken|apiKey/)
})
for(const scenario of ['timeout','background'])test('sent '+scenario+' keeps the order locked across visibility changes and restart',async t=>{
  const {run,store,calls,foreground,row}=await mock(t,scenario)
  await assert.rejects(run())
  assert.equal(pendingEdit((await store.read()).entries[0]).status,'pending')
  foreground.setVisible(true)
  await run()
  if(scenario==='timeout'){
    assert.ok(pendingEdit((await store.read()).entries[0]))
    row.triggerPriceUsd=104.5
    row.updatedAt=now
    await run()
  }
  assert.equal((await store.read()).entries[0].update.history[0].status,'confirmed')
  assert.equal(calls.patch.length,1)
})
for(const scenario of ['unapproved','changed','partial','filled','noPermission','noSession','switched','revoked','trigger'])
  test('no update for '+scenario,async t=>{
    const {run,calls,store}=await mock(t,scenario)
    await run().catch(()=>{})
    if(scenario==='revoked'){
      const [saved]=(await store.read()).entries
      assert.equal(saved.update.grant,null)
      assert.equal(saved.update.version,2)
      assert.deepEqual(saved.update.history,[])
    }
    assert.equal(calls.patch.length+calls.create+calls.cancel+calls.deposit+calls.sign,0)
  })
for(const change of ['equal','cross','expired','no-quote','wrong-currency','partial','revised','closed','missing',
  'duplicate','429','cross-during-read','revoke-during-read']){
  test('queued price edit stops before dispatch on '+change,async t=>{
    const {run,calls,store}=await mock(t,'queue-'+change)
    await assert.rejects(run())
    const [saved,signal]=(await store.read()).entries
    assert.equal(calls.patch.length+calls.create+calls.cancel+calls.deposit+calls.sign,0)
    assert.deepEqual(saved.update.history,[])
    const stoppedBeforeRead=['equal','cross','expired','no-quote','wrong-currency'].includes(change)
    assert.equal(calls.read,stoppedBeforeRead?2:3)
    if(change==='partial')assert.equal(saved.legs[0].state,'partial')
    if(change==='closed')assert.equal(saved.update.grant,null)
    if(change==='missing'||change==='duplicate')assert.equal(saved.legs[0].state,'unknown')
    if(change==='revoke-during-read'){
      assert.equal(saved.update.grant,null)
      assert.equal(saved.update.version,2)
      assert.equal(signal.paused,true)
    }
  })
}
test('queued price edit keeps the reservation after transport timeout and only checks history on restart',async t=>{
  const {run,calls,store}=await mock(t,'queue-timeout')
  await assert.rejects(run())
  assert.equal(calls.read,3)
  assert.equal(pendingEdit((await store.read()).entries[0]).status,'pending')
  await run()
  assert.equal(calls.read,4)
  assert.equal(pendingEdit((await store.read()).entries[0]).status,'pending')
  assert.deepEqual(calls.patch,[{orderType:'single',triggerPriceUsd:104.5}])
})
test('both OR and AND with any sentiment branch stay manual even with a valid price grant',()=>{
  const {entry,ctx}=order()
  for(const op of ['AND','OR']){
    const conditions={op,children:[entry.strategy.conditions,{kind:'sentiment.score',channel:'news',days:7,direction:'below',threshold:50}]}
    const mixed={...entry,strategy:{...entry.strategy,conditions}}
    assert.equal(compile(mixed.strategy).mode,modes.M)
    assert.equal(updateCandidate(mixed,ctx.signal),false)
    assert.throws(()=>riskGuard(mixed,ctx))
  }
})
test('v2 migration preserves orders without granting updates and rejects injected authorization',()=>{
  const {entry}=order()
  const old={...decodeStore(''),version:2,entries:[entry]}
  assert.throws(()=>decodeStore(JSON.stringify(old)))
  delete entry.update
  const migrated=decodeStore(JSON.stringify(old))
  assert.equal(migrated.version,3)
  assert.deepEqual(migrated.entries[0],entry)
  assert.equal(migrated.entries[0].update,undefined)
})
test('independent token snapshot needs explicit consent, one run per week, capped expiry and a final price check',()=>{
  const w=proposal(),snapshot={...basis,quality:'reported',expiresAt:now+600000}
  const monitor=refreshMonitor(w,emptyMonitor(),{price,basis:snapshot},now)
  const signal=newEntry(w,now,monitor),settings={...draft,acceptFixed:true}
  assert.throws(()=>capturePrice(signal,draft,now,'one',walletId))
  assert.throws(()=>capturePrice({...signal,paused:true},settings,now,'one',walletId))
  const s=capturePrice(signal,settings,now,'one',walletId)
  assert.equal(s.capture.periodBudget,'20000000')
  assert.equal(compile(s).mode,modes.C)
  const {body}=compile(s).orders[0]
  assert.equal(body.triggerPriceUsd,104.5)
  assert.equal(body.expiresAt,snapshot.expiresAt)
  assert.ok(body.expiresAt<=periodAt('week',now).end)
  assert.equal(compile({...s,expiresAt:snapshot.expiresAt+1}).mode,modes.X)
  assert.equal(compile({...s,assetId:mints[3].id}).mode,modes.X)
  assert.equal(compile({...s,conditions:{...s.conditions,price:'104'}}).mode,modes.X)
  const entry=newEntry(s,now),ctx={now,walletId,foreground:true,consent:true,balance:20000000n,price,quote,index:0}
  entry.syncedAt=now
  assert.equal(riskGuard(entry,ctx).body.triggerPriceUsd,104.5)
  assert.throws(()=>riskGuard(entry,{...ctx,price:{...price,usd:'104'}}))
  assert.throws(()=>riskGuard(entry,{...ctx,price:null}))
  const data={...decodeStore(''),entries:[entry,signal]}
  assert.deepEqual(decodeStore(JSON.stringify(data)),data)
  data.entries.push(newEntry(capturePrice(signal,settings,now,'two',walletId),now))
  assert.throws(()=>decodeStore(JSON.stringify(data)))
})
