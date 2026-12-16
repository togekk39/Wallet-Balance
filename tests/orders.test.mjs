import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readOrders,tickPrice} from '../app/src/main/assets/orders.js'
import {cliBalances} from '../app/src/main/assets/chain.js'
const owner='osmo1'+'q'.repeat(38),book='osmo1'+'p'.repeat(58)
const cfg={tokens:{uusd:{decimals:6},wei:{decimals:18}}}
const partial={owner,order_id:12,orderbookAddress:book,order_direction:'ask',tick_id:1000000,
  base_asset:{symbol:'uosmo'},quote_asset:{symbol:'uusd'},claim_bounty:'0.005',
  placed_quantity:'100000000',quantity:'80000000',totalFilled:'50000000.85',status:'partiallyFilled',
  placed_at:1742000000,placed_tx:'A'.repeat(64)}
const reply=orders=>({orders,is_best_effort:false})
const fail=()=>assert.fail('partial updates must never touch the snapshot')
test('tick conversion is fixed-point and respects negative ticks at exponent changes',()=>{
  for(const [tick,price] of [[-108000000,1000000n],[-9000001,99999990000000000n],
    [-9000000,100000000000000000n],[-1,999999900000000000n],[0,10n**18n],[1,1000001000000000000n],
    [9000000,10n**19n]])assert.equal(tickPrice(tick),price)
  for(const t of [-108000001,182402824,0.1,'0',NaN])assert.throws(()=>tickPrice(t))
})
test('a partial ask and a filled bid share one maker lookup, cap fills and omit claimed proceeds',async()=>{
  const bid={...partial,order_id:13,order_direction:'bid',totalFilled:'140000000',status:'filled'}
  const calls=[],amounts=[],steps=[]
  const data=await readOrders(cfg,[owner,owner],async url=>{
    calls.push(url)
    return calls.length===1?reply([partial,partial,bid,{...partial,order_id:14,status:'cancelled'},
      {...partial,order_id:15,status:'fullyClaimed'}]):{data:'0.001'}
  },(...args)=>amounts.push(args),{reserve:n=>steps.push(n),step:()=>steps.push('step')})
  assert.equal(calls.length,2)
  assert(calls[0].endsWith('userOsmoAddress='+owner))
  assert(calls[1].includes(book)&&!calls[1].includes(owner))
  assert.deepEqual(steps,['step',1,'step'])
  assert.deepEqual(amounts,[['uosmo','50000000',6],['uusd','59640000',6],['uosmo','39760000',6]])
  const {rows}=data
  assert.equal(rows.length,2)
  assert.equal(rows[0].time,1742000000000)
  assert.equal(rows[0].claimed,20)
  assert.equal(rows[0].filled,50)
  assert.equal(rows[0].locked,50)
  assert.equal(rows[0].price,2)
  assert.equal(rows[0].gross,60)
  assert.equal(rows[0].maker,.06)
  assert.equal(rows[0].bounty,.3)
  assert.equal(rows[1].locked,0)
  assert.equal(rows[1].input,'uusd')
  assert.deepEqual(data.claimable,{uosmo:39.76,uusd:59.64})
  assert.doesNotThrow(()=>JSON.stringify(data))
})
test('mixed decimals and amounts above 2^53 use integer arithmetic before display',async()=>{
  const row={...partial,base_asset:{symbol:'wei'},tick_id:-108000000,placed_quantity:'2000000000000000001',
    quantity:'2000000000000000001',totalFilled:'1000000000000000001',claim_bounty:'0'}
  const amounts=[]
  const result=await readOrders(cfg,[owner],url=>url.includes('/smart/')?{data:{maker_fee:'0'}}:reply([row]),
    (...args)=>amounts.push(args))
  assert.deepEqual(amounts,[['wei','1000000000000000000',18],['uusd','1000000',6]])
  assert.equal(result.rows[0].price,1)
  assert.equal(result.rows[0].claimable,1)
})
test('no owner, empty replies and open orders need no fee requests',async()=>{
  assert.deepEqual(await readOrders(cfg,[],fail,fail),{rows:[],locked:{},claimable:{}})
  assert.equal((await readOrders(cfg,[owner],()=>reply([]),fail)).rows.length,0)
  const row={...partial,placed_quantity:'80000000',totalFilled:'0',status:'open'}
  const result=await readOrders(cfg,[owner],url=>{
    assert(url.includes('active-orders'))
    return reply([row])
  },()=>{})
  assert.deepEqual(result.locked,{uosmo:80})
  assert.deepEqual(result.claimable,{})
})
test('a malformed row, best effort, wrong owner, conflicting duplicates or failed fee discards all orders',async()=>{
  for(const data of [null,{}, {orders:[]},{...reply([partial]),is_best_effort:true},reply([{...partial,owner:'osmo1bad'}]),
    reply([partial,{...partial,claim_bounty:'0.001'}]),reply([{...partial,totalFilled:'500'}]),
    reply([{...partial,base_asset:{symbol:'unknown'}}]),reply([{...partial,quantity:'1e20'}]),
    reply([{...partial,tick_id:0.5}]),reply([{...partial,order_id:-1}]),reply([{...partial,status:'invalid'}])]){
    await assert.rejects(readOrders(cfg,[owner],()=>data,fail))
  }
  for(const fee of [null,'-1','0.051','1e-8']){
    await assert.rejects(readOrders(cfg,[owner],url=>url.includes('active-orders')?reply([partial]):{data:fee},fail),/費率/)
  }
  await assert.rejects(readOrders(cfg,[owner,'osmo1'+'p'.repeat(38)],()=>reply([partial]),fail))
})
test('CLI escrow is already included once in liquid and token aggregates, without order details',()=>{
  const orders={locked:{uosmo:23,uusd:1},claimable:{uosmo:2,uusd:3}}
  const record={liq:100,stk:10,tok_agg:{uusd:15},osmosis_orders:orders}
  const breakdown={}
  const imported=cliBalances(JSON.stringify({osmosis:record}),{osmosis:cfg},breakdown)
  assert.deepEqual(imported.osmosis,{'@native':110,uusd:15})
  assert.equal(breakdown.osmosis.liquid,75)
  assert.deepEqual(breakdown.osmosis.orders,orders)
  assert.throws(()=>cliBalances(JSON.stringify({osmosis:{...record,liq:24}}),{osmosis:cfg}))
})
