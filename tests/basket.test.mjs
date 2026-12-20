import test from 'node:test'
import assert from 'node:assert/strict'
import {distribute,invest,rebalance,weights} from '../app/src/main/assets/basket.js'
import {mints,SOL,ticket,units} from '../app/src/main/assets/trade-core.js'
import {triggerTerms} from '../app/src/main/assets/jupiter.js'

const [sol,usdc,,jup,,stock,ondo,apple]=mints
const pair=[{asset:sol,weight:'60'},{asset:jup,weight:'40'}]
const mix=[...pair.map(r=>({...r,weight:'25'})),{asset:stock,weight:'50'}]
const shared=[{asset:ondo,others:[stock],weight:'60'},{asset:jup,weight:'40'}]
const max=(1n<<64n)-1n

test('basket weights require distinct non-funding mints and exactly 100.00%',()=>{
  assert.deepEqual(weights([{asset:sol,weight:'100.00'}]),[10000n])
  const split=(weight,other)=>[{asset:sol,weight},{asset:jup,weight:other}]
  assert.deepEqual(weights(split('0.01','99.99')),[1n,9999n])
  for(const weight of ['0','0.0','0.00','-1','33.333','1e1','1.','1,0',' 1','1%',1])
    assert.throws(()=>weights(split(weight,'100')))
  for(const asset of [usdc,{...sol,symbol:'OTHER'},{id:'bad mint'},null])
    assert.throws(()=>weights([pair[0],{asset,weight:'40'}]))
  for(const rows of [[],Array(13).fill(pair[0]),split('50','49.99'),split('50','50.01')])
    assert.throws(()=>weights(rows))
})

test('one stock gets a single target, investment and DCA minimum across issuers',()=>{
  assert.deepEqual(weights(shared),[6000n,4000n])
  for(const rows of [
    [{asset:stock,weight:'60'},{asset:ondo,weight:'40'}],
    [{...shared[0],others:[apple]},shared[1]],
    [{...shared[0],others:[stock,stock]},shared[1]],
    [{...shared[0],others:[ondo]},shared[1]]
  ])assert.throws(()=>weights(rows))
  for(const count of ['1','4']){
    const plan=invest(shared,'25',count)
    assert.equal(plan.total,25000000n*BigInt(count))
    assert.deepEqual(plan.legs.map(l=>[l.asset.id,l.perRound]),[[ondo.id,15000000n],[jup.id,10000000n]])
  }
})

test('largest remainders preserve every atomic unit even above Number.MAX_SAFE_INTEGER',()=>{
  assert.deepEqual(distribute(3n,[1n,2n,1n]),[1n,1n,1n])
  assert.deepEqual(distribute(2n,[0n,1n,1n,1n]),[0n,1n,1n,0n])
  assert.deepEqual(distribute(max,[1n,1n]),[max/2n+1n,max/2n])
  for(const ratios of [[],[0n],[1n,-1n],[1n,2]])assert.throws(()=>distribute(1n,ratios))
  assert.throws(()=>distribute(-1n,[1n]))
})

test('whole-basket top-ups use USDC precision and reject unfunded slices and overflow',()=>{
  assert.deepEqual(invest(pair,'0.000003'),{
    total:3n,perRound:3n,legs:[
      {asset:sol,side:'buy',amount:2n,perRound:2n},
      {asset:jup,side:'buy',amount:1n,perRound:1n}
    ]
  })
  assert.equal(invest(pair,units(max,6)).total,max)
  for(const amount of ['0.000001','1.0000001','0','-2','2e4',units(max+1n,6)])
    assert.throws(()=>invest(pair,amount))
})

test('DCA allocates per round before funding each Jupiter order for all rounds',()=>{
  const plan=invest(mix,'40.000001','7')
  assert.equal(plan.perRound,40000001n)
  assert.equal(plan.total,280000007n)
  assert.deepEqual(plan.legs.map(r=>r.perRound),[10000000n,10000000n,20000001n])
  for(const {asset,side,amount,perRound} of plan.legs){
    const x=ticket({chain:SOL,base:asset,quote:usdc,mode:'dca',side,amount:units(amount,6),bps:'50'})
    const {body}=triggerTerms(x,{count:'7',interval:'10080'})
    assert.equal(body.outputMint,asset.id)
    assert.equal(BigInt(body.inputAmount),perRound*BigInt(body.orderCount))
    assert.equal(body.intervalSeconds,604800)
  }
  for(const count of ['0','1.5','-1','100001',''])assert.throws(()=>invest(pair,'50',count))
  assert.throws(()=>invest(pair,'24.99','10')) // 40% falls below 10 USDC per round
  assert.throws(()=>invest(pair,units(max/2n+1n,6),'2'))
})

const positions=(rows,...holdings)=>rows.map((row,i)=>({
  ...row,balance:holdings[i][0],value:holdings[i][1]
}))

test('rebalance sells overweight positions before buying deficits, including a new holding',()=>{
  const plan=rebalance(positions(mix,[0n,0n],[40000000n,40000000n],[300000000n,60000000n]))
  assert.equal(plan.total,100000000n)
  assert.deepEqual(plan.positions.map(p=>p.target),[25000000n,25000000n,50000000n])
  assert.deepEqual(plan.legs,[
    {asset:jup,side:'sell',amount:15000000n,value:15000000n},
    {asset:stock,side:'sell',amount:50000000n,value:10000000n},
    {asset:sol,side:'buy',amount:25000000n,value:25000000n}
  ])
})

test('rebalance cannot spend more than the estimated proceeds of rounded-down sales',()=>{
  const plan=rebalance(positions(mix,[0n,0n],[0n,0n],[3n,100n]))
  assert.deepEqual(plan.legs,[
    {asset:stock,side:'sell',amount:1n,value:33n},
    {asset:sol,side:'buy',amount:17n,value:17n},
    {asset:jup,side:'buy',amount:16n,value:16n}
  ])
  const large=rebalance(positions(pair,[max,max],[0n,0n]))
  assert.equal(large.legs[0].amount,max*4n/10n)
  assert.equal(large.legs[1].amount,large.legs[0].value)
})

test('empty holdings, balanced positions and indivisible dust produce no orders',()=>{
  for(const holdings of [
    [[0n,0n],[0n,0n]],[[8n,60n],[1n,40n]],[[1n,100n],[0n,0n]],[[5n,2n],[0n,0n]]
  ])assert.deepEqual(rebalance(positions(pair,...holdings)).legs,[])
})

test('rebalance rejects missing, inconsistent and out-of-range balance or quote data',()=>{
  for(const holding of [[1n],[0n,5n],[2n,0n],[-1n,1n],[1n,-1n],[1,2n],[1n,2],[max+1n,2n],[2n,max+1n]])
    assert.throws(()=>rebalance(positions(pair,holding,[0n,0n])))
  assert.throws(()=>rebalance(positions(pair,[1n,max],[1n,1n])))
})

test('rebalance compares one stock valuation with one target, regardless of issuer mix',()=>{
  const holdings=[
    {asset:stock,balance:100000000n,value:55000000n},
    {asset:jup,balance:40000000n,value:40000000n},
    {asset:ondo,balance:90000000n,value:5000000n}
  ]
  const plan=rebalance(shared,holdings)
  assert.deepEqual(plan.positions,[
    {asset:ondo,members:[holdings[2],holdings[0]],value:60000000n,target:60000000n},
    {...holdings[1],target:40000000n}
  ])
  assert.deepEqual(plan.legs,[])
  assert.throws(()=>rebalance(shared,holdings.slice(1)))
  assert.throws(()=>rebalance(shared,[...holdings,holdings[0]]))
  assert.throws(()=>rebalance(shared,[...holdings,{asset:sol,balance:1n,value:1n}]))
})

test('stock sales shrink each mint proportionally and only spend rounded-down proceeds',()=>{
  const holdings=[
    {asset:ondo,balance:9000000000n,value:60000000n},
    {asset:stock,balance:100000001n,value:20000000n},
    {asset:jup,balance:20000000n,value:20000000n}
  ]
  const plan=rebalance(shared,holdings)
  assert.equal(plan.total,100000000n)
  assert.deepEqual(plan.legs,[
    {asset:ondo,side:'sell',amount:2250000000n,value:15000000n},
    {asset:stock,side:'sell',amount:25000000n,value:4999999n},
    {asset:jup,side:'buy',amount:19999999n,value:19999999n}
  ])
})

test('zero-balance issuer can be the only buy destination but is never sold',()=>{
  const holdings=[{asset:ondo,balance:0n,value:0n},{asset:stock,balance:200n,value:20n}]
  const sell=rebalance(shared,[...holdings,{asset:jup,balance:0n,value:0n}])
  assert.deepEqual(sell.legs,[
    {asset:stock,side:'sell',amount:80n,value:8n},
    {asset:jup,side:'buy',amount:8n,value:8n}
  ])
  const buy=rebalance(shared,[...holdings,{asset:jup,balance:80n,value:80n}])
  assert.deepEqual(buy.legs,[
    {asset:jup,side:'sell',amount:40n,value:40n},
    {asset:ondo,side:'buy',amount:40n,value:40n}
  ])
})
