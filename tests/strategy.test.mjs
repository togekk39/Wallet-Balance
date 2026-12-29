import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mints,SOL} from '../app/src/main/assets/trade-core.js'
import {Jupiter} from '../app/src/main/assets/jupiter.js'
import {createStrategy,compile,targetPrice,evaluate,modes,periodAt} from '../app/src/main/assets/strategy.js'
import {StrategyStore,decodeStore,newEntry,ForegroundCoordinator,providerState,reconcile} from '../app/src/main/assets/strategy-store.js'
import {riskGuard,prepareStrategy,syncOrders} from '../app/src/main/assets/strategy-execution.js'

const now=Date.parse('2026-01-02T08:40:22Z'),walletId=mints[3].id
const draft={assetId:mints[0].id,side:'buy',amount:'60',template:'spot',pct:'5',direction:'below',
  usd:'100',days:'7',bps:'50',price:'95',tp:'110',sl:'80',count:'3',interval:'60',start:'',min:'',max:'',
  steps:[{amount:'25',price:'95'},{amount:'35',price:'90'}]}
const make=(template='spot',more={})=>createStrategy({...draft,template,...more},now,'strategy',walletId)
const body=(...args)=>compile(make(...args)).orders[0].body
const bad=(s,reason='invalid_strategy')=>{
  const plan=compile(s)
  assert.equal(plan.mode,modes.X)
  assert.equal(plan.reason,reason)
  assert.deepEqual(plan.orders,[])
}
test('fixed USD snapshot and return on cost preserve exact percentage and UTC period expiry',()=>{
  assert.equal(targetPrice('100','-5'),'95')
  assert.equal(targetPrice('100','10'),'110')
  assert.equal(targetPrice('0.00000012','-0.5'),'0.0000001194')
  assert.equal(body('cost',{direction:'above',side:'sell',pct:'10'}).triggerPriceUsd,110)
  for(const pct of ['','0','-100','-101','1e3','1.00001'])assert.throws(()=>targetPrice('100',pct))
  assert.throws(()=>make('cost',{side:'sell',usd:''}))
  for(const [basis,start,end] of [['week','2025-12-29','2026-01-05'],['month','2026-01-01','2026-02-01']]){
    const period=periodAt(basis,now)
    assert.equal(period.start,Date.parse(start))
    const s=make(basis,{periodStart:period.start})
    assert.equal(compile(s).orders[0].body.expiresAt,Date.parse(end))
    assert.equal(compile(s).mode,modes.C)
    bad({...s,expiresAt:period.end+1})
    assert.throws(()=>make(basis,{periodStart:period.start-1}))
    s.conditions.reference.calendar='NYSE'
    bad(s)
  }
})
test('native single, OCO, OTOCO, trailing directions, time and conditional DCA preserve parameters',()=>{
  assert.equal(body('price',{direction:'above'}).triggerCondition,'above')
  assert.equal(body('price',{side:'sell'}).inputAmount,'60000000000')
  assert.equal(body('oco',{side:'sell'}).orderType,'oco')
  assert.equal(body('otoco').tpPriceUsd,110)
  assert.throws(()=>make('oco'))
  assert.throws(()=>make('otoco',{sl:'115'}))
  for(const side of ['buy','sell']){
    const r=body('trail',{side,trail:'150'})
    assert.equal(r.triggerCondition,side==='buy'?'above':'below')
    assert.equal(r.triggerMint,side==='buy'?r.outputMint:r.inputMint)
    assert.equal(r.triggerPriceUsd,undefined)
    assert.equal(r.trailingBps,150)
  }
  assert.throws(()=>make('trail',{trail:'49'}))
  const timed=body('dca')
  assert.equal(timed.orderType,'time_based')
  assert.equal(timed.intervalSeconds,3600)
  assert.equal(timed.expiresAt,undefined)
  const band=body('dca',{min:'85',max:'95'})
  assert.equal(band.orderType,'price_conditional')
  assert.equal(band.triggerMint,mints[0].id)
  assert.equal(body('dca',{min:'90'}).maxPriceUsd,undefined)
  assert.equal(body('dca',{max:'90'}).minPriceUsd,undefined)
  const fixed=make('dcaBand',{min:'-5',max:'10'})
  assert.equal(compile(fixed).mode,modes.C)
  const range=compile(fixed).orders[0].body
  assert.deepEqual([range.minPriceUsd,range.maxPriceUsd],[95,110])
  assert.equal(body('dcaBand',{min:'0'}).minPriceUsd,100)
  assert.equal(body('dcaBand',{max:'-5'}).minPriceUsd,undefined)
  assert.equal(make('dcaBand',{max:'10',start:new Date(now+60000).toISOString()}).expiresAt,now+60000)
  assert.throws(()=>make('dcaBand'))
  assert.throws(()=>make('dcaBand',{min:'-3',max:'-5'}))
  bad({...fixed,schemaVersion:1})
  for(const more of [{amount:'29.999999'},{count:'1'},{interval:'525601'},{start:'2025-01-01'}])
    assert.throws(()=>make('dca',more))
})
test('ladder uses bounded atomic inputs and rejects unsupported actions, mints and hidden fields',()=>{
  const s=make('ladder')
  assert.deepEqual(compile(s).orders.map(o=>o.body.inputAmount),['25000000','35000000'])
  assert.equal(compile(make('ladder',{amount:'9007199254.740993'})).total,'60000000')
  for(const amount of ['59.999999','60.0000001','10000000000000000000'])assert.throws(()=>make('ladder',{amount}))
  bad({...s,budget:{...s.budget,perOrder:'34999999'}})
  bad({...s,conditions:{...s.conditions,repeat:true}})
  bad({...s,chainId:'osmosis-1'},'unsupported_pair')
  bad({...s,assetId:mints[5].id},'unsupported_pair')
  bad({...s,action:{type:'autofund',bps:5}})
  bad({...s,action:{...s.action,bps:501}})
  bad({...s,schemaVersion:3})
  assert.throws(()=>make('dca',{assetId:mints[2].id}))
})
test('three valued AND/OR preserve all children, cannot compile a partial strategy',()=>{
  const s=make('price'),yes=s.conditions,no={...yes,price:'50'},missing={kind:'trail',trail:200}
  const data={now,assetId:s.assetId,price:{usd:'90',currency:'USD',assetId:s.assetId,asOf:now,source:'fixture'}}
  for(const [op,child,result] of [['OR',yes,'matched'],['OR',no,'unknown'],['AND',yes,'unknown'],['AND',no,'not_matched']]){
    const conditions={op,children:[child,missing]}
    const report=evaluate(conditions,data)
    assert.equal(report.children.length,2)
    assert.equal(report.result,result)
    assert.equal(compile({...s,conditions}).mode,modes.M)
    assert.throws(()=>riskGuard(newEntry({...s,conditions},now),{}))
  }
  bad({...s,conditions:{op:'OR',children:[yes,{kind:'unknown'}]}})
  assert.equal(evaluate(yes,{...data,now:now+60001}).result,'unknown')
  assert.equal(evaluate(yes,{...data,assetId:'other'}).result,'unknown')
})
test('pre-deposit guard binds explicit consent, current account, full budget, fresh quote and synced order',()=>{
  const entry=newEntry(make('ladder'),now)
  entry.syncedAt=now
  const quote={asOf:now,min:1200n,input:mints[1].id,output:mints[0].id,amount:25000000n,bps:50}
  const ctx={now,quote,balance:60000000n,walletId,index:0,foreground:true,consent:true}
  assert.equal(riskGuard(entry,ctx).body.triggerPriceUsd,95)
  for(const patch of [{foreground:false},{walletId:'changed'},{index:1},{balance:59999999n},{consent:false},
    {now:entry.strategy.expiresAt},{quote:null},{quote:{...quote,bps:51}},{quote:{...quote,asOf:now-20001}}])
    assert.throws(()=>riskGuard(entry,{...ctx,...patch}))
  for(const patch of [{paused:true},{syncedAt:null},{legs:[{state:'submitting'}]}])
    assert.throws(()=>riskGuard({...entry,...patch},ctx))
})
test('partial fills, missed DCA rounds, cancellation and withdrawal stay distinct',()=>{
  assert.equal(providerState({state:'open',initialInputAmount:'150',remainingInputAmount:'75'}),'partial')
  assert.equal(providerState({state:'active',roundsFilled:2,numberOfRounds:7}),'active')
  assert.equal(providerState({state:'ready_to_cancel'}),'pending_withdraw')
  assert.equal(providerState({state:'withdrawing'}),'withdrawing')
  const e=newEntry(make(),now)
  e.legs=[{orderId:'id',state:'open'}]
  reconcile(e,[],now)
  assert.equal(e.legs[0].state,'unknown')
  const row={id:'id',state:'cancelled',kind:'trigger',userPubkey:walletId,inputMint:mints[1].id,outputMint:mints[0].id}
  reconcile(e,[row],now)
  assert.equal(e.legs[0].state,'cancelled')
})
test('Jupiter 401 refreshes a history read once and never replays a write',async()=>{
  const calls=[]
  const auth={accessToken:'test',refreshToken:'test',expiresAt:new Date(Date.now()+300000).toISOString()}
  const j=new Jupiter(async(_,path)=>{
    calls.push(path)
    if(path.endsWith('refresh'))return auth
    if(calls.length===3)return {orders:[]}
    throw Object.assign(Error(),{status:401})
  },{account:walletId,valid(){}})
  j.setAuth(auth)
  await j.list('trigger',false)
  assert.equal(calls.length,3)
  assert(calls[1].endsWith('refresh'))
  await assert.rejects(j.authorized('/orders/price',{}))
  assert.equal(calls.filter(p=>p.endsWith('/price')).length,1)
  assert.equal(j.auth,null)
})
test('foreground work coalesces, is invalidated on pause and can resume without replay',async()=>{
  const coord=new ForegroundCoordinator()
  let runs=0,release
  const task=()=>coord.run('same',async guard=>{runs++;await new Promise(r=>release=r);guard()})
  const first=task()
  assert.equal(task(),first)
  await Promise.resolve()
  coord.setVisible(false)
  release()
  await assert.rejects(first)
  assert.throws(task)
  coord.setVisible(true)
  assert.equal(await coord.run('same',()=>++runs),2)
})

function simulatedStore(){
  let value=''
  return new StrategyStore(async(key,text)=>{
    assert.equal(key,'strategies')
    if(!text)return value
    if(decodeStore(value).revision+1!==decodeStore(text).revision)throw Error()
    value=text
    return 'ok'
  })
}
test('encrypted store contract is strict and stale pages cannot overwrite an approval',async()=>{
  const store=simulatedStore(),empty=await store.read()
  const entry=newEntry(make(),now)
  const data=await store.change(empty,rows=>rows.push(entry))
  await assert.rejects(store.change(empty,rows=>rows.push(entry)))
  await assert.rejects(store.change(data,rows=>rows[0].token='forbidden'))
  await assert.rejects(store.change(data,rows=>rows[0].audit.push({event:'x',at:now,index:1})))
  assert.deepEqual((await store.read()).entries[0],entry)
  assert.throws(()=>decodeStore('{"version":99}'))
})
test('review rechecks route and wallet request, refuses concurrent writes, handles rejection, and persists timeout before restart',async()=>{
  for(const outcome of ['reject','fee','timeout','route','offline','conflict','pause','success']){
    const store=simulatedStore(),at=Date.now()
    const s=createStrategy(draft,at,'strategy',walletId)
    await store.change(await store.read(),rows=>rows.push(newEntry(s,at)))
    let sends=0,quotes=0
    const api=async(service,path,body)=>{
      if(service==='solana'){
        const result=body.method==='getAccountInfo'?
          {owner:'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',data:{parsed:{type:'mint',info:{decimals:6,isInitialized:true}}}}:
          [{account:{data:{parsed:{info:{owner:walletId,mint:mints[1].id,state:'initialized',tokenAmount:{decimals:6,amount:'60000000'}}}}}}]
        return {id:1,result:{value:result}}
      }
      assert.match(path,/^\/swap\/v2\/order/)
      quotes++
      if(quotes===2&&outcome==='offline')throw Error('offline')
      if(quotes===2&&outcome==='route')return {error:'no route'}
      return {inputMint:mints[1].id,outputMint:mints[0].id,swapMode:'ExactIn',inAmount:'60000000',
        outAmount:'500000',otherAmountThreshold:'499000',slippageBps:50}
    }
    const wallet={account:walletId,chain:SOL,valid(){}}
    const desk={api,wallet,sol:true,section:'strategy',active:()=>true,f:{},jup:{list:async()=>({orders:[]})},
      review(plan){this.plan=plan},
      prepareOrder:async()=>[{lines:[],walletRequested:()=>sends>0,send:async(beforeExecute,consent,beforeRequest)=>{
        if(outcome==='fee')throw Object.assign(Error('fee'),{feeChanged:true})
        beforeRequest?.()
        sends++
        assert.equal((await store.read()).entries[0].legs[0].state,'submitting')
        if(outcome==='reject')throw Object.assign(Error(),{rejected:true})
        if(outcome==='timeout')throw Error('timeout')
        return {order:'e058f302-8f27-4fdf-843b-be26edc94f16',id:'x'.repeat(88)}
      }},wallet,'price']}
    const c={store,desk,foreground:new ForegroundCoordinator(),summary:()=>[]}
    await prepareStrategy(c,s.id,()=>{})
    assert.equal(sends,0)
    if(outcome==='conflict')await store.change(await store.read(),rows=>rows[0].paused=true)
    if(outcome==='success')await desk.plan.send()
    else if(outcome==='pause')await assert.rejects(desk.plan.send(undefined,undefined,()=>{throw Error('paused')}),/paused/)
    else await assert.rejects(desk.plan.send())
    assert.equal(quotes,2)
    const [saved]=(await store.read()).entries
    assert.equal(sends,['route','offline','conflict','fee','pause'].includes(outcome)?0:1)
    if(outcome==='fee'){
      assert.equal(saved.audit.at(-1).event,'fee_changed')
      assert.equal(saved.audit.at(-2).quote.minimum,'499000')
      await prepareStrategy(c,s.id,()=>{})
    }
    if(['success','timeout'].includes(outcome)){
      assert.equal(saved.legs[0].state,outcome==='success'?'pending':'unverified')
      await assert.rejects(prepareStrategy(c,s.id,()=>{}))
      assert.equal(sends,1)
    }else assert.equal(saved.legs.length,0)
  }
})

const providerId='e058f302-8f27-4fdf-843b-be26edc94f16'
const step={...body('ladder'),id:providerId,userPubkey:walletId,kind:'trigger',state:'open',orderState:'open',
  initialInputAmount:'25000000',remainingInputAmount:'25000000'}
const ladderEntry=()=>({...newEntry(make('ladder'),now),legs:[{orderId:providerId,approvedAt:now,tx:null,state:'pending'}]})
test('each preceding ladder order must agree with approved input, pair, trigger and limits',()=>{
  const ctx={now,balance:35000000n,foreground:true,consent:true,index:1,walletId,
    quote:{input:step.inputMint,output:step.outputMint,amount:35000000n,min:1n,asOf:now,bps:50}}
  for(const patch of [{},{remainingInputAmount:'5000000'},{orderState:'filled',remainingInputAmount:'0'}]){
    const entry=ladderEntry()
    reconcile(entry,[{...step,...patch}],now)
    assert.equal(riskGuard(entry,ctx).body.inputAmount,'35000000')
  }
  for(const patch of [{initialInputAmount:'40000000'},{orderState:'filled'},{orderState:['open']},{initialInputAmount:undefined},{remainingInputAmount:'25000001'},
    {inputAmountInitial:'40000000'},{triggerPriceUsd:125},{triggerMint:mints[3].id},{triggerCondition:'above'},
    {slippageBps:60},{orderType:'otoco'},{trailingBps:100},{expiresAt:now},{userPubkey:mints[2].id},
    {inputMint:mints[0].id},{state:undefined,orderState:undefined}]){
    const entry=ladderEntry()
    reconcile(entry,[{...step,...patch}],now)
    assert.throws(()=>riskGuard(entry,ctx))
  }
  const entry=ladderEntry()
  reconcile(entry,[step,step],now)
  assert.throws(()=>riskGuard(entry,ctx))
})

test('status refresh pages through history and persists only validated lifecycle evidence',async()=>{
  const store=simulatedStore(),entry=ladderEntry(),seen=[]
  const jup={list:async(kind,past,page)=>{
    seen.push([kind,past,page])
    return !past||page===1?{orders:[],more:past}:{orders:[{...step,orderState:'executing',
      rawState:'partial_fill_success',remainingInputAmount:'12000000',
      events:[{type:'fill',state:'success',timestamp:now,arbitrary:'untrusted'},{type:'raw',state:'pending',timestamp:now}]}]}
  }}
  await syncOrders({jup},entry,()=>{})
  assert.deepEqual(seen,[['trigger',false,1],['trigger',true,1],['trigger',true,2]])
  assert.equal(entry.legs[0].state,'partial')
  assert.equal(entry.legs[0].detail.events.length,1)
  const data=await store.change(await store.read(),rows=>rows.push(entry))
  assert(!JSON.stringify(data).includes('untrusted'))
  await assert.rejects(store.change(data,rows=>{rows[0].legs[0].detail.events[0].token='extra'}))
})

test('manual recovery needs finality and one matching successful deposit. Missing evidence never retries',async()=>{
  const {base58}=await import('../app/src/main/assets/vendor/protocol.js')
  const tx=base58.encode(new Uint8Array(64).fill(5))
  for(const scenario of ['ok','ws','no-proof','no-match','wrong-mint','wrong-amount','pending','duplicate','failed','missing-err']){
    const entry=ladderEntry()
    Object.assign(entry.legs[0],{orderId:null,tx,state:'unverified'})
    const row={...step,events:[{type:'deposit',state:'success',txSignature:tx,timestamp:now}]}
    if(scenario==='wrong-mint')row.outputMint=mints[3].id
    if(scenario==='wrong-amount')row.initialInputAmount='55000000'
    const rows=['no-match','failed'].includes(scenario)?[]:scenario==='duplicate'?[row,{...row,id:crypto.randomUUID()}]:[row]
    const status={confirmationStatus:scenario==='pending'?'confirmed':'finalized',slot:403,err:scenario==='failed'?'BlockhashNotFound':null}
    if(scenario==='missing-err')delete status.err
    if(['ws','no-proof'].includes(scenario))delete status.slot
    let checks=0
    const desk={jup:{list:async(_,past)=>({orders:past?[]:rows})},api:async(service,path,b)=>{
      checks++
      assert.equal(b.method,'getSignatureStatuses')
      assert.deepEqual(b.params[0],[tx])
      return {id:1,result:{value:[status],context:scenario==='ws'?{slot:405}:undefined}}
    }}
    await syncOrders(desk,entry,()=>{})
    assert.equal(checks,0)
    assert.equal(entry.legs[0].orderId,null)
    await syncOrders(desk,entry,()=>{},true)
    assert.equal(checks,1)
    if(['ok','ws'].includes(scenario))assert.equal(entry.legs[0].orderId,providerId)
    else if(scenario==='failed')assert.equal(entry.legs.length,0)
    else assert.equal(entry.legs[0].orderId,null)
  }
})

test('provider state covers the V2 price and DCA lifecycle without confusing cancellation and refund',()=>{
  const prices={pending:['pending_deposit','depositing'],open:['open'],filled:['fill_success'],
    executing:['ready_execute','ready_expire','executing','execute_success','execute_failed','ready_withdraw_output','withdrawing'],
    pending_withdraw:['ready_to_cancel'],cancelled:['cancelled','oco_cancelled'],expired:['expired'],
    failed:['deposit_failed','withdraw_failed','fill_failed']}
  for(const [orderState,raw] of Object.entries(prices))
    for(const rawState of raw)assert.equal(providerState({orderState,rawState}),orderState)
  assert.equal(providerState({orderState:'executing',rawState:'partial_fill_success'}),'partial')
  const dca={depositing:'pending',deposit_failed:'failed',active:'active',executing:'executing',withdrawing:'withdrawing',
    completed:'filled',cancelled:'cancelled'}
  for(const [state,expected] of Object.entries(dca))assert.equal(providerState({kind:'dca',state}),expected)
  assert.equal(providerState({kind:'trigger'}),'unknown')
})

test('slow balance and an expired quote both stop before a wallet request',async t=>{
  let clock=now
  t.mock.method(Date,'now',()=>clock)
  for(const slow of [true,false]){
    clock=now
    const store=simulatedStore()
    await store.change(await store.read(),rows=>rows.push(newEntry(make(),now)))
    let quotes=0,signs=0
    const desk={wallet:{account:walletId,chain:SOL,valid(){}},section:'strategy',sol:true,active:()=>true,
      jup:{list:async()=>({orders:[]})},review(plan){this.plan=plan},
      api:async(service,path,b)=>{
        if(service==='jup'){
          quotes++
          return {inputMint:step.inputMint,outputMint:step.outputMint,swapMode:'ExactIn',inAmount:'60000000',
            outAmount:'500000',otherAmountThreshold:'499000',slippageBps:50,expireAt:now+(slow?60000:1500)}
        }
        if(b.method==='getAccountInfo')return {id:1,result:{value:{owner:'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
          data:{parsed:{type:'mint',info:{decimals:6,isInitialized:true}}}}}}
        if(quotes===1){await new Promise(resolve=>setImmediate(resolve));clock+=slow?21000:2000}
        return {id:1,result:{value:[{account:{data:{parsed:{info:{owner:walletId,mint:step.inputMint,
          state:'initialized',tokenAmount:{decimals:6,amount:'60000000'}}}}}}]}}
      }}
    desk.prepareOrder=async()=>[{lines:[],send(){signs++}},desk.wallet,'quote']
    await prepareStrategy({store,desk,foreground:new ForegroundCoordinator(),summary:()=>[]},'strategy',()=>{})
    await assert.rejects(desk.plan.send())
    assert.equal(signs,0)
    assert.equal((await store.read()).entries[0].legs.length,0)
  }
})
