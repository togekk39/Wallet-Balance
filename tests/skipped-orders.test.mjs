import test from 'node:test'
import assert from 'node:assert/strict'
import {SkippedOrders,skippedIntents,sameSkippedOrder} from '../app/src/main/assets/skipped-orders.js'
import {mints} from '../app/src/main/assets/trade-core.js'
import {capPurchases} from '../app/src/main/assets/basket-orders.js'
import {positionKey} from '../app/src/main/assets/basket-assets.js'

const [sol,usdc,,jup,wbtc,stock,ondo]=mints
const wallet={account:sol.id}
const draft={mode:'invest',name:'Sample',bps:'50'}
const item={side:'buy',amount:19213800n,asset:{...stock,tokenProgram:'private'},previewMinimum:5289085n,
  transaction:'signed',requestId:'123',receipt:{id:'not-for-storage'}}
function fixture(){
  let data=''
  const call=async(op,value)=>{
    assert.equal(op,'skippedOrders')
    if(!value)return data
    assert.equal(JSON.parse(value).revision,(data?JSON.parse(data).revision:0)+1)
    data=value
    return 'ok'
  }
  return {store:new SkippedOrders(call),call}
}
test('only skipped intents survive reload, with exact USDC amounts and no signed data or wallet cross-over',async()=>{
  const {store,call}=fixture()
  const items=skippedIntents(wallet,draft,[item,{...item,asset:jup,amount:1n}])
  await store.save(items)
  await store.save(items)
  const fresh=new SkippedOrders(call)
  const rows=await fresh.list(wallet.account)
  assert.equal(rows.length,2)
  assert.equal(rows[0].amount,'0.000001')
  assert.equal(rows[1].amount,'19.2138')
  assert.equal(rows[1].minimum,'5289085')
  assert.deepEqual(rows[1].rows,[{asset:{id:stock.id,symbol:stock.symbol,stock:true},weight:'100'}])
  assert.doesNotMatch(await call('skippedOrders',''),/transaction|tokenProgram|receipt|requestId|signed|private/)
  assert.deepEqual(await fresh.list(usdc.id),[])
  await fresh.change(rows[0],'remove')
  assert.equal((await store.list(wallet.account)).length,1)
})
test('old saved minima are read as comparisons only and the review switch is never persisted',async()=>{
  const {store,call}=fixture()
  const [row]=skippedIntents(wallet,{...draft,skipReview:true},[{...item,skipReview:true}])
  await call('skippedOrders',JSON.stringify({revision:1,entries:[{...row,minimum:'10000',id:'1-1',created:1,locked:false}]}))
  const [saved]=await store.list(wallet.account)
  assert.equal(saved.minimum,'10000')
  assert.equal(saved.skipReview,undefined)
  assert.equal(row.skipReview,undefined)
})
test('a saved fast order gaining a minimum can be recovered after reloading without accepting stale amounts',async()=>{
  const {store}=fixture()
  const [first]=await store.save(skippedIntents(wallet,draft,[{...item,previewMinimum:undefined}]))
  const [quoted]=await store.save(skippedIntents(wallet,draft,[item]))
  const [reloaded]=await store.list(wallet.account)
  assert.equal(quoted.id,first.id)
  assert.equal(sameSkippedOrder(first,reloaded),false)
  assert.equal(sameSkippedOrder(quoted,reloaded),true)
  assert.equal(sameSkippedOrder(quoted,{...reloaded,amount:'20'}),false)
  await store.change(quoted,'lock')
})
test('locked retries cannot be repeated and stale changes are rejected even if the new reference is lower',async()=>{
  const {store,call}=fixture()
  const save=previewMinimum=>store.save(skippedIntents(wallet,draft,[{...item,previewMinimum}]))
  await save(40n)
  const [first]=await store.list(wallet.account)
  await save(60n)
  await save(50n)
  await assert.rejects(store.change(first,'lock'))
  const [current]=await store.list(wallet.account)
  assert.equal(current.minimum,'50')
  await store.change(current,'lock')
  const fresh=new SkippedOrders(call)
  assert.equal((await fresh.list(wallet.account))[0].locked,true)
  await assert.rejects(fresh.change(current,'lock'))
  await assert.rejects(fresh.change(current,'remove'))
  await assert.rejects(save(60n))
  await fresh.change(current,'unlock')
  await fresh.change(current,'lock')
  await fresh.change(current,'confirmed')
  assert.deepEqual(await store.list(wallet.account),[])
})
test('rebalance skips preserve whole allocation and grouped targets without turning a valuation into a sale',async()=>{
  const {store}=fixture()
  const f={...draft,mode:'rebalance',rows:[{asset:stock,others:[ondo],weight:'30'},{asset:jup,weight:'70'}]}
  for(const asset of [ondo,jup])await store.save(skippedIntents(wallet,f,[{asset,side:'sell',amount:999n}]))
  const rows=await store.list(wallet.account)
  assert.equal(rows.length,1)
  assert.deepEqual(rows[0].targets,[positionKey(stock),jup.id])
  assert.equal(rows[0].rows[0].others[0].id,ondo.id)
  assert.equal(rows[0].rows[1].weight,'70')
  assert(!('amount' in rows[0])&&!('side' in rows[0]))
})
test('invalid orders or inaccessible storage fail before discarding the skipped item',async()=>{
  assert.throws(()=>skippedIntents(wallet,draft,[{...item,side:'sell'}]))
  assert.throws(()=>skippedIntents(wallet,{...draft,mode:'dca'},[item]))
  const bad=new SkippedOrders(async()=>'broken')
  await assert.rejects(bad.list(wallet.account))
  const readonly=new SkippedOrders(async()=> '')
  await assert.rejects(readonly.save(skippedIntents(wallet,draft,[item])))
})
test('reduced rebalance budget scales the comparison amount without rounding down',()=>{
  const leg={asset:wbtc,amount:50n,side:'buy',previewMinimum:101n}
  capPurchases({mode:'rebalance',legs:[{side:'sell',minimum:25n,receipt:{id:'done'}},leg]})
  assert.equal(leg.amount,25n)
  assert.equal(leg.previewMinimum,51n)
})
