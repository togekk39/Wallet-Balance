import {test} from 'node:test'
import assert from 'node:assert/strict'
import {BasketRetry} from '../app/src/main/assets/basket-retry.js'
import {SOL,mints,ticket} from '../app/src/main/assets/trade-core.js'

const order=ticket({chain:SOL,mode:'market',base:mints[5],quote:mints[1],side:'buy',amount:'10',bps:50})
const quote={inputMint:order.input.id,outputMint:order.output.id,swapMode:'ExactIn',
  inAmount:'10000000',outAmount:'1000',otherAmountThreshold:'995',slippageBps:50}

function fixture(){
  let now=Date.now()
  const wallet={chain:SOL,account:'test',valid(){}}
  const routes={wallet,missing:[{order,asset:order.base}],selected:new Set(['asset'])}
  const desk={wallet,batch:null,section:'basket',screen:'basketRoutes',baskets:{routes},paint(){},
    messages:[],notifyRetry(msg){if(msg)this.messages.push(msg)}}
  desk.baskets.calculate=async(excluded,draft,entry,{guard})=>{
    guard()
    desk.baskets.routes=null
    desk.batch={wallet,mode:'invest',legs:[{asset:order.base}]}
    desk.screen='batch'
  }
  desk.prepareLeg=async(offer,{guard})=>{
    guard()
    desk.plan={leg:desk.batch.legs[0],send:()=>assert.fail('unexpected signing')}
    desk.screen='review'
  }
  const native=[]
  const retry=new BasketRetry(desk,async(op,value)=>{
    native.push([op,JSON.parse(value)])
    return 'ok'
  },()=>now)
  return {retry,desk,routes,native,advance:ms=>{now+=ms}}
}

test('public rechecks honor rate limits, rebuild the batch and stop at the unsigned review',async()=>{
  const {retry,desk,routes,native,advance}=fixture()
  let calls=0
  desk.api=async(service,path,body)=>{
    assert.equal(service,'jup')
    assert.match(path,/^\/swap\/v2\/order\?/)
    assert(!path.includes('taker'))
    assert.equal(body,undefined)
    if(++calls===1)throw Object.assign(Error('limited'),{status:429,retryAfterMs:60000})
    return quote
  }
  await retry.start()
  const {id}=retry.job
  assert.deepEqual(native,[['tradeRetryStart',{id}]])
  await retry.event(id,'tick')
  advance(30000)
  await retry.event(id,'tick')
  assert.equal(calls,1)
  advance(30000)
  await retry.event(id,'tick')
  assert.equal(calls,2)
  assert.notEqual(desk.baskets.routes,routes)
  assert.equal(desk.screen,'review')
  assert.equal(desk.plan.leg,desk.batch.legs[0])
  assert.equal(desk.messages.length,2)
  assert.equal(retry.job,null)
  assert.equal(desk.batch.autoReview,true)
  assert.deepEqual(native.slice(1),[
    ['tradeRetrySuccess',{id,stage:'quote'}],
    ['tradeRetrySuccess',{id,stage:'review'}],
    ['tradeRetryStop',{id,ready:true}]])
  await assert.rejects(retry.start())
})

test('a partial quote alerts before its blocked sibling and does not alert again on every pulse',async()=>{
  const {retry,desk,routes,native}=fixture()
  const other={...order,base:mints[3],output:mints[3]}
  routes.missing.push({order:other,asset:other.base})
  let release
  desk.api=async(_,url)=>url.includes(other.output.id)?new Promise(done=>{release=done}):quote
  await retry.start()
  const {id}=retry.job
  const active=retry.event(id,'tick')
  await new Promise(done=>setImmediate(done))
  assert.match(desk.messages[0],/NVDAx/)
  assert.deepEqual(native[1],['tradeRetrySuccess',{id,stage:'quote'}])
  assert.equal(retry.job.quoted.size,1)
  release({errorCode:'NO_ROUTES_FOUND'})
  await active
  desk.api=async(_,url)=>url.includes(other.output.id)?{errorCode:'NO_ROUTES_FOUND'}:quote
  await retry.event(id,'tick')
  assert.equal(desk.messages.length,1)
  assert.equal(desk.batch,null)
  desk.api=async(_,url)=>url.includes(other.output.id)?{...quote,outputMint:other.output.id}:quote
  await retry.event(id,'tick')
  assert.equal(desk.messages.length,3)
  assert.match(desk.messages[1],/JUP/)
  assert.equal(desk.screen,'review')
})

test('after quote recovery a simulation failure keeps retrying only the current order',async()=>{
  const {retry,desk,native}=fixture()
  let quotes=0
  desk.api=async()=>{quotes++;return quote}
  const prepare=desk.prepareLeg
  desk.prepareLeg=async(offer,{read})=>{
    await assert.rejects(read('jup','/swap/v2/execute',{}))
    await assert.rejects(read('solana','/',{method:'sendTransaction'}))
    throw Object.assign(Error('simulation failed'),{simulationFailed:true})
  }
  await retry.start()
  const {id}=retry.job
  await retry.event(id,'tick')
  assert.equal(retry.job.leg,desk.batch.legs[0])
  assert.equal(desk.plan,undefined)
  assert.equal(desk.messages.length,1)
  desk.prepareLeg=prepare
  await retry.event(id,'tick')
  assert.equal(quotes,1)
  assert.equal(desk.messages.length,2)
  assert.equal(desk.screen,'review')
  assert.deepEqual(native.at(-1),['tradeRetryStop',{id,ready:true}])
})

test('stopping after partial recovery offers to skip only the quotes still missing',async()=>{
  const {retry,desk,routes}=fixture()
  const other={...order,base:mints[3],output:mints[3]}
  routes.missing[0].key='asset'
  routes.missing.push({order:other,asset:other.base,key:'other'})
  routes.selected.add('other')
  desk.api=async(_,url)=>url.includes(other.output.id)?{errorCode:'NO_ROUTES_FOUND'}:quote
  await retry.start()
  await retry.event(retry.job.id,'tick')
  assert.equal(retry.unread,1)
  assert.equal(retry.results[0].symbol,order.base.symbol)
  retry.stop()
  assert.deepEqual(routes.missing.map(row=>row.key),['other'])
  assert.deepEqual([...routes.selected],['other'])
  assert.equal(retry.unread,0)
  assert.deepEqual(retry.results,[])
})

test('cancellation or an account change while advancing never reports a ready review',async()=>{
  for(const stage of ['preview','simulation']){
    const {retry,desk,native}=fixture()
    desk.api=async()=>quote
    if(stage==='preview')desk.baskets.calculate=async()=>retry.stop()
    else desk.prepareLeg=async(_,ctx)=>{desk.wallet.account='other';ctx.guard()}
    await retry.start()
    await retry.event(retry.job.id,'tick')
    assert.equal(desk.plan,undefined)
    assert.equal(retry.job,null)
    assert.equal(desk.messages.length,1)
    assert.equal(native.find(([op])=>op==='tradeRetryStop')[1].ready,false)
    assert.equal(native.at(-1)[0],'tradeRetryClear')
  }
})

test('notification denial does not block a review or repeat a transaction',async()=>{
  const {retry,desk}=fixture()
  desk.api=async()=>quote
  retry.bridge=async op=>{if(op==='tradeRetrySuccess')throw Error('disabled');return 'ok'}
  await retry.start()
  const {id}=retry.job
  await retry.event(id,'tick')
  await retry.event(id,'tick')
  assert.equal(desk.messages.length,2)
  assert.equal(desk.screen,'review')
})

test('in-flight checks do not overlap or revive a cancelled session',async()=>{
  const {retry,desk,routes,native}=fixture()
  let guard,calls=0,resolve
  desk.api=(service,path,body,token,patch,check)=>{
    guard=check
    calls++
    return new Promise(done=>{resolve=done})
  }
  await retry.start()
  const {id}=retry.job
  const active=retry.event(id,'tick')
  await retry.event(id,'tick')
  assert.equal(calls,1)
  await retry.event(id,'cancel')
  assert.throws(guard)
  await retry.start()
  const current=retry.job
  resolve(quote)
  await active
  await retry.event(id,'timeout')
  assert.equal(retry.job,current)
  assert.equal(routes.selected.size,1)
  assert.equal(native.length,2)
})

test('authorization and wallet changes end checks before any new request',async()=>{
  for(const end of ['wallet','account','unauthorized']){
    const {retry,desk,native}=fixture()
    let calls=0
    desk.api=async()=>{calls++;throw Object.assign(Error('denied'),{status:403})}
    await retry.start()
    const {id}=retry.job
    if(end==='wallet')desk.wallet={...desk.wallet}
    if(end==='account')desk.wallet.account='changed'
    await retry.event(id,'tick')
    assert.equal(calls,end==='unauthorized'?1:0)
    assert.equal(retry.job,null)
    assert.deepEqual(native[1],['tradeRetryStop',{id,ready:false}])
  }
})

test('only an unsigned, unavailable market leg may retry, regardless of batch age',async()=>{
  const {retry,desk,native}=fixture()
  desk.baskets.routes=null
  desk.screen='batch'
  const leg={unavailable:true}
  const batch=desk.batch={wallet:desk.wallet,legs:[leg],created:Date.now()-86400000,mode:'dca'}
  await assert.rejects(retry.start())
  batch.mode='invest'
  leg.receipt={pending:true}
  await assert.rejects(retry.start())
  delete leg.receipt
  desk.plan={}
  await assert.rejects(retry.start())
  desk.plan=null
  batch.stopped=true
  await assert.rejects(retry.start())
  batch.stopped=false
  await retry.start()
  assert.equal(native.length,1)
  assert.deepEqual(native[0],['tradeRetryStart',{id:retry.job.id}])
})

async function deferred(count=1,bridge){
  const env=fixture(),{retry,desk}=env,{wallet}=desk
  if(bridge)retry.bridge=bridge
  const legs=[mints[3],mints[5]].slice(0,count).map(asset=>({
    asset,side:'buy',amount:50000000n,skipped:true,userSkipped:true
  }))
  const entries=legs.map((leg,i)=>({id:String(i),account:wallet.account,mode:'invest',locked:false,bps:50}))
  desk.baskets={routes:null,queue:{list:async()=>entries}}
  desk.screen='batch'
  desk.active=()=>true
  desk.foreground={visible:true}
  const batch=desk.batch={wallet,account:wallet.account,created:retry.now(),mode:'invest',form:{mode:'market',bps:'50'},
    legs,skipReview:true,total:0n,perRound:0n,unspent:50000000n*BigInt(count)}
  desk.api=async(service,path,body)=>{
    assert.equal(service,'solana')
    assert.equal(body.method,'getTokenAccountsByOwner')
    const info={state:'initialized',owner:wallet.account,mint:mints[1].id,tokenAmount:{amount:'150000000',decimals:6}}
    return {id:1,result:{value:[{account:{data:{parsed:{info}}}}]}}
  }
  desk.prepareOrder=async(form,guard,offer,{read})=>{
    assert.equal(form.amount,'50')
    assert.notEqual(form.quote,mints[1])
    assert.equal(guard,undefined)
    assert.equal(offer,undefined)
    await assert.rejects(read('jup','/swap/v2/execute',{}))
    await assert.rejects(read('solana','/',{method:'sendTransaction'}))
    return [{tradeAccount:wallet.account,till:retry.now()+20000,send:()=>assert.fail('no wallet')},wallet]
  }
  for(const [i,leg] of legs.entries())await retry.defer(batch,[leg],entries[i])
  const id=retry.watch?.id
  return {...env,legs,entries,batch,tick:()=>retry.event(id,'tick')}
}

test('a rejected Android start keeps saved swaps skipped and clearly reports that retries are inactive',async()=>{
  const {retry,batch,legs,desk}=await deferred(1,async()=>{throw Error('service unavailable')})
  assert.equal(retry.watch,null)
  assert.match(batch.retryNote,/待重試/)
  assert.equal(legs[0].skipped,true)
  assert.equal(desk.messages.length,0)
})

test('independent recoveries share a timer, respect backoff and never replace a foreground review',async()=>{
  const {desk,retry,advance,tick,native,legs}=await deferred(2)
  assert.equal(native.length,1)
  const {id}=retry.watch
  const current=desk.plan={leg:{}}
  desk.screen='review'
  const prepare=desk.prepareOrder
  let calls=0
  desk.prepareOrder=async(...args)=>{
    if(++calls===1)throw Object.assign(Error('busy'),{status:429,retryAfterMs:60000})
    return prepare(...args)
  }
  await tick()
  advance(30000)
  await tick()
  assert.equal(calls,2)
  assert.equal(desk.plan,current)
  assert.equal(desk.screen,'review')
  assert.equal(retry.results[0].symbol,legs[1].asset.symbol)
  await tick()
  assert.equal(calls,2)
  advance(30000)
  await tick()
  assert.equal(calls,3)
  assert.equal(desk.messages.length,2)
  assert.deepEqual(native.slice(1),[...Array(2).fill(['tradeRetrySuccess',{id,stage:'review'}]),['tradeRetryStop',{id,ready:true}]])
  await retry.event(id,'ready')
  assert.equal(retry.watch.items.length,2)
  assert.equal(retry.clock,undefined)
  await assert.rejects(retry.take(0))
  assert(legs.every(l=>l.skipped))
})

test('only a live, matching, unlocked order may be restored and the original budget is preserved',async()=>{
  const {retry,tick,batch,legs,entries,desk}=await deferred(2)
  await tick()
  const original=entries[1]
  entries[1]={...original,locked:true}
  await assert.rejects(retry.take(1))
  entries[1]={...original,amount:'99'}
  await assert.rejects(retry.take(1))
  entries[1]=original
  desk.foreground.visible=false
  await assert.rejects(retry.take(1))
  desk.foreground.visible=true
  assert.equal((await retry.take(1)).leg,legs[1])
  assert.equal(batch.skipReview,false)
  assert.equal(batch.unspent,50000000n)
  assert.equal(batch.total,50000000n)
  assert.equal(legs[1].retryEntry,original)
  assert.equal(legs[0].skipped,true)
  await assert.rejects(retry.take(0))
  legs[1].receipt={id:'confirmed'}
  await retry.take(0)
  assert.equal(batch.unspent,0n)
  assert.equal(batch.total,100000000n)
  assert.equal(retry.watch,null)
})

test('late deferred results are discarded on cancellation, account, order or session change',async()=>{
  for(const end of ['cancel','wallet','amount','session','stopped']){
    const {retry,tick,desk,batch,legs}=await deferred()
    let release,calls=0
    const prepare=desk.prepareOrder
    desk.prepareOrder=async(...args)=>{
      calls++
      const review=await prepare(...args)
      await new Promise(done=>{release=done})
      return review
    }
    const active=tick()
    await new Promise(done=>setImmediate(done))
    await tick()
    assert.equal(calls,1)
    if(end==='cancel')retry.stopDeferred()
    if(end==='wallet')desk.wallet.account='different'
    if(end==='amount')legs[0].amount++
    if(end==='session')desk.batch={...batch}
    if(end==='stopped')batch.stopped=true
    release()
    await active
    await tick()
    assert.equal(retry.watch,null,end)
    assert.equal(desk.messages.length,0)
    assert.equal(legs[0].skipped,true)
    assert.equal(calls,1)
  }
})

test('no readiness alert for failed simulations, expired quotes, RFQ warnings or mismatched accounts',async()=>{
  const {retry,tick,desk}=await deferred()
  const prepare=desk.prepareOrder
  for(const invalid of [null,{till:0},{rfqReceiver:true},{tradeAccount:'other'}]){
    desk.prepareOrder=async(...args)=>{
      if(!invalid)throw Object.assign(Error('failed'),{simulationFailed:true})
      const review=await prepare(...args)
      Object.assign(review[0],invalid)
      return review
    }
    await tick()
    assert.equal(desk.messages.length,0)
    assert.equal(retry.watch.items[0].review,undefined)
  }
  retry.bridge=async()=>{throw Error('notifications disabled')}
  desk.prepareOrder=prepare
  await tick()
  assert.equal(desk.messages.length,1)
  assert.equal(desk.plan,undefined)
})

test('quote and simulation recovery outlive the old timer and Android pauses without an attempt limit',async()=>{
  const {retry,desk,native,advance}=fixture()
  let calls=0
  desk.api=async()=>{
    if(++calls===1)throw Object.assign(Error('backoff'),{retryAfterMs:3600000,status:429})
    return calls<105?{errorCode:'NO_ROUTES_FOUND'}:quote
  }
  const prepare=desk.prepareLeg
  let simulations=0
  desk.prepareLeg=async(...args)=>{
    if(++simulations===1)throw Object.assign(Error('expired'),{quoteExpired:true})
    if(simulations===2)throw Object.assign(Error('slow'),{status:408})
    if(simulations<110)throw Object.assign(Error('failed'),{simulationFailed:true})
    return prepare(...args)
  }
  await retry.start()
  const {id}=retry.job
  await retry.event(id,'tick')
  advance(1800000)
  await retry.event(id,'tick')
  assert.equal(calls,1)
  await retry.event(id,'paused')
  assert.equal(retry.paused,true)
  advance(86400000)
  for(let i=0;i<213;i++){
    await retry.event(id,'tick')
    advance(30000)
  }
  assert.equal(calls,105)
  assert.equal(simulations,110)
  assert.equal(retry.paused,false)
  assert.equal(retry.job,null)
  assert.equal(desk.screen,'review')
  assert.deepEqual(native.at(-1),['tradeRetryStop',{id,ready:true}])
})

test('a deferred recovery sleeps until a new failure and ignores the previous clock',async()=>{
  const {retry,desk,legs,batch,entries,advance,tick}=await deferred()
  const {id}=retry.watch
  const prepare=desk.prepareOrder
  desk.prepareOrder=async()=>{throw Object.assign(Error('no route'),{missingQuote:true})}
  for(let i=0;i<70;i++){advance(30000);await tick()}
  desk.prepareOrder=prepare
  await tick()
  assert.equal(retry.clock,undefined)
  const leg={...legs[0],asset:mints[4]}
  batch.legs.push(leg)
  await retry.defer(batch,[leg],entries[0])
  assert.ok(retry.clock&&retry.clock!==id)
  await retry.event(id,'cancel')
  await tick()
  assert.equal(desk.messages.length,1)
  await retry.event(retry.clock,'tick')
  assert.equal(desk.messages.length,2)
  advance(86400000)
  assert.equal((await retry.take(0)).leg,legs[0])
})
