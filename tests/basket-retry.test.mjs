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
  const routes={wallet,missing:[{order}],selected:new Set(['asset'])}
  const desk={wallet,batch:null,section:'basket',screen:'basketRoutes',baskets:{routes},paint(){}}
  const native=[]
  const retry=new BasketRetry(desk,async(op,value)=>{
    native.push([op,JSON.parse(value)])
    return 'ok'
  },()=>now)
  return {retry,desk,routes,native,advance:ms=>{now+=ms}}
}

test('public rechecks honor rate limits and require a new batch after recovery',async()=>{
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
  assert.equal(routes.ready,true)
  assert.equal(routes.selected.size,0)
  assert.equal(retry.job,null)
  assert.equal(desk.batch,null)
  assert.deepEqual(native[1],['tradeRetryStop',{id,ready:true}])
  await assert.rejects(retry.start())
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
