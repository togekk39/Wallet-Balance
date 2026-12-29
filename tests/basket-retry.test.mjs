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
  assert.deepEqual(native,[['tradeRetryStart',{id,duration:900000}]])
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

test('expiry and wallet changes end checks before any new request',async()=>{
  for(const end of ['expired','wallet','account','unauthorized']){
    const {retry,desk,native,advance}=fixture()
    let calls=0
    desk.api=async()=>{calls++;throw Object.assign(Error('denied'),{status:403})}
    await retry.start()
    const {id}=retry.job
    if(end==='expired')advance(900000)
    if(end==='wallet')desk.wallet={...desk.wallet}
    if(end==='account')desk.wallet.account='changed'
    await retry.event(id,'tick')
    assert.equal(calls,end==='unauthorized'?1:0)
    assert.equal(retry.job,null)
    assert.deepEqual(native[1],['tradeRetryStop',{id,ready:false}])
  }
})

test('only an unsigned, unavailable market leg may retry, within its remaining batch lifetime',async()=>{
  const {retry,desk,native}=fixture()
  desk.baskets.routes=null
  desk.screen='batch'
  const leg={unavailable:true}
  const batch=desk.batch={wallet:desk.wallet,legs:[leg],created:Date.now()-840000,mode:'dca'}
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
  assert(Math.abs(native[0][1].duration-60000)<1000)
})
