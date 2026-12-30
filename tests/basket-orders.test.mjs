import test from 'node:test'
import assert from 'node:assert/strict'
import {SOL,OSMO,mints,ticket} from '../app/src/main/assets/trade-core.js'
import {triggerTerms} from '../app/src/main/assets/jupiter.js'
import {buildBatch,nextLeg,nextOrder,capPurchases,skipUnavailable,reviewGroups,restoreDeferred,fundDeferredBuys} from '../app/src/main/assets/basket-orders.js'
import {positionKey} from '../app/src/main/assets/basket-assets.js'

const [sol,usdc,usdt,jup,,stock,ondo]=mints
const rows=[jup,sol,stock,usdt].map(({id,symbol,stock})=>({asset:{id,symbol,stock},weight:'25'}))
const shared=[{asset:ondo,others:[stock],weight:'60'},{asset:jup,weight:'40'}]
const draft={name:'Mix',rows,mode:'invest',amount:'40',bps:'50'}
const dca={...draft,mode:'dca',count:'3',interval:'10080',start:''}
const rebalance={...draft,mode:'rebalance'}

function fixture(){
  const owner='11111111111111111111111111111111'
  const wallet={account:owner,chain:SOL,methods:['solana_signMessage','solana_signTransaction'],valid(){}}
  const balances=new Map([[usdc.id,150000000n],[sol.id,200000000n],[stock.id,100000000n]])
  const calls=[],quotes=[]
  const reply=value=>({id:1,result:{value}})
  async function api(service,path,body){
    calls.push(body?.method||path)
    if(service==='jup'){
      assert.match(path,/^\/swap\/v2\/order\?/)
      const q=new URLSearchParams(path.split('?')[1])
      assert.equal(q.has('taker'),false)
      const outputMint=q.get('outputMint')
      const inputMint=q.get('inputMint'),inAmount=q.get('amount')
      quotes.push([inputMint,inAmount,outputMint])
      return {inputMint,inAmount,outputMint,swapMode:'ExactIn',
        outAmount:'50000000',otherAmountThreshold:'49750000',slippageBps:50}
    }
    assert.equal(service,'solana')
    const [key,params]=body.params
    if(body.method==='getAccountInfo'){
      const extensions=key===stock.id?[{extension:'scaledUiAmountConfig',state:{multiplier:'2'}}]:[]
      const info={isInitialized:true,decimals:mints.find(a=>a.id===key).d,extensions}
      return reply({owner:'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',data:{parsed:{type:'mint',info}}})
    }
    assert.equal(key,owner)
    if(body.method==='getBalance')return reply(Number(balances.get(sol.id)))
    assert.equal(body.method,'getTokenAccountsByOwner')
    const {mint}=params,decimals=mints.find(a=>a.id===mint).d
    const entry=(amount,state)=>({account:{data:{parsed:{info:{
      owner,mint,state,tokenAmount:{amount:String(amount),decimals}
    }}}}})
    return reply([entry(balances.get(mint)||0n,'initialized'),entry(999999999n,'frozen')])
  }
  return {wallet,api,calls,quotes,balances}
}

test('invalid DCA schedules, budgets and missing signing capabilities fail before any request',async()=>{
  const {api,wallet,calls}=fixture()
  for(const patch of [{count:'1'},{count:'100001'},{interval:'0'},{interval:'1.1'},{interval:'525601'},
    {start:'invalid'},{start:'2020-01-01T00:00Z'},{start:new Date(Date.now()+31*86400000).toISOString()},
    {amount:'39'},{bps:'501'},{mode:'unknown'}])
    await assert.rejects(buildBatch(api,wallet,{...dca,...patch}))
  await assert.rejects(buildBatch(api,{...wallet,methods:['solana_signTransaction']},dca))
  await assert.rejects(buildBatch(api,{...wallet,chain:OSMO},draft))
  assert.deepEqual(calls,[])
})

test('the entire DCA budget must be available before planning and each order gets the same schedule',async()=>{
  const {api,wallet,balances,calls}=fixture()
  balances.set(usdc.id,119999999n)
  await assert.rejects(buildBatch(api,wallet,dca))
  assert.deepEqual(calls,['getTokenAccountsByOwner'])
  balances.set(usdc.id,120000000n)
  const start=new Date(Date.now()+86400000).toISOString()
  const batch=await buildBatch(api,wallet,{...dca,start})
  assert.equal(batch.total,120000000n)
  assert.equal(batch.perRound,40000000n)
  for(const {asset} of rows){
    const order=await nextOrder(api,batch,wallet)
    const terms=triggerTerms(ticket(order),order).body
    assert.deepEqual(terms,{inputMint:usdc.id,outputMint:asset.id,inputAmount:'30000000',
      orderType:'time_based',orderCount:3,intervalSeconds:604800,beginFillAt:start})
    nextLeg(batch).receipt={id:asset.symbol}
    balances.set(usdc.id,balances.get(usdc.id)-30000000n)
  }
  assert.equal(nextLeg(batch),undefined)
  await assert.rejects(nextOrder(api,batch,wallet))
  assert(!calls.some(path=>path.startsWith('/')))
})

test('a market top-up reserves every remaining buy and checks the session again after balance reads',async()=>{
  const {wallet,api,balances}=fixture()
  const batch=await buildBatch(api,wallet,draft)
  const first=await nextOrder(api,batch,wallet)
  assert.equal(first.mode,'market')
  assert.equal(ticket(first).amount,10000000n)
  nextLeg(batch).receipt={id:'first'}
  balances.set(usdc.id,29999999n)
  await assert.rejects(nextOrder(api,batch,wallet))
  balances.set(usdc.id,30000000n)
  assert.equal((await nextOrder(api,batch,wallet)).base.id,sol.id)
  const disconnect=async(...args)=>{
    const reply=await api(...args)
    wallet.valid=()=>{throw Error('Disconnected')}
    return reply
  }
  await assert.rejects(nextOrder(disconnect,batch,wallet),/Disconnected/)
})

test('an old batch keeps its filled legs and checks the remaining balance on the next leg',async()=>{
  const {api,wallet,balances}=fixture()
  const batch=await buildBatch(api,wallet,draft)
  batch.created=Date.now()-86400000
  batch.legs[0].receipt={id:'done'}
  balances.set(usdc.id,0n)
  await assert.rejects(nextOrder(api,batch,wallet),/USDC/)
  balances.set(usdc.id,30000000n)
  assert.equal((await nextOrder(api,batch,wallet)).base.id,batch.legs[1].asset.id)
})

test('stopped, pending and failed plans cannot advance or move to another wallet session',async()=>{
  const {api,wallet,calls}=fixture()
  const batch=await buildBatch(api,wallet,draft)
  const before=calls.length
  await assert.rejects(nextOrder(api,batch,{...wallet}))
  await assert.rejects(nextOrder(api,{...batch,stopped:true},wallet))
  for(const receipt of [{pending:true},{failed:true}]){
    batch.legs[0].receipt=receipt
    assert.equal(nextLeg(batch),batch.legs[0])
    await assert.rejects(nextOrder(api,batch,wallet))
  }
  assert.equal(calls.length,before)
})

test('skipping estimates never sends a public buy quote or starts a wallet order during allocation',async()=>{
  const {wallet,api,quotes,balances}=fixture()
  const fast=f=>buildBatch(api,wallet,f,undefined,undefined,{skipQuotes:true})
  const batch=await fast(draft)
  assert.equal(batch.skipReview,true)
  assert.equal(batch.legs.length,4)
  assert(!batch.legs.some(l=>l.estimate||l.previewMinimum))
  assert.equal(ticket(await nextOrder(api,batch,wallet)).amount,10000000n)
  assert.deepEqual(quotes,[])
  balances.set(usdc.id,39999999n)
  await assert.rejects(fast(draft),/USDC/)
  await assert.rejects(fast(dca))
  assert.equal((await buildBatch(api,wallet,{...draft,amount:'30'})).skipReview,false)
  assert.equal(quotes.length,4)
})

test('skipping rebalance estimates preserves required valuations, allocation and confirmed sale caps',async()=>{
  const {api,wallet,quotes}=fixture()
  const batch=await buildBatch(api,wallet,rebalance,undefined,undefined,{skipQuotes:true})
  assert.deepEqual(quotes,[[sol.id,'200000000',usdc.id],[stock.id,'100000000',usdc.id]])
  assert.deepEqual(batch.legs.map(l=>l.amount),[100000000n,50000000n,25000000n,25000000n])
  for(const leg of batch.legs.slice(0,2)){
    leg.receipt={id:leg.asset.id}
    leg.minimum=20000000n
  }
  await assert.rejects(nextOrder(api,batch,wallet))
  capPurchases(batch)
  assert.equal(nextLeg(batch).amount,20000000n)
  const blocked=(service,...args)=>service==='jup'?{error:'No routes found'}:api(service,...args)
  await assert.rejects(buildBatch(blocked,wallet,rebalance,undefined,undefined,{skipQuotes:true}),/持倉估值/)
})

test('rebalance values only spendable wallet holdings using raw token units and owner-free quotes',async()=>{
  const {api,wallet,quotes}=fixture()
  const stale=rows.map(row=>({...row,balance:777n,value:999n}))
  const batch=await buildBatch(api,wallet,{...rebalance,rows:stale})
  assert.deepEqual(quotes,[
    [sol.id,'200000000',usdc.id],[stock.id,'100000000',usdc.id],
    [sol.id,'100000000',usdc.id],[stock.id,'50000000',usdc.id],
    [usdc.id,'25000000',jup.id],[usdc.id,'25000000',usdt.id]
  ])
  assert.equal(batch.total,100000000n)
  assert.equal(batch.initial,150000000n)
  assert.deepEqual(batch.positions.map(p=>p.value),[0n,50000000n,50000000n,0n])
  assert.deepEqual(batch.legs.map(l=>[l.asset.id,l.side,l.amount]),[
    [sol.id,'sell',100000000n],[stock.id,'sell',50000000n],[jup.id,'buy',25000000n],[usdt.id,'buy',25000000n]
  ])
  assert.equal(batch.legs[1].asset.multiplier,2n*10n**18n)
  assert.equal(rows[2].asset.multiplier,undefined)
  assert.equal((await nextOrder(api,batch,wallet)).amount,'0.1')
})

test('missing valuation or a mismatched mint precision blocks the entire batch',async()=>{
  const {api,wallet}=fixture()
  const unavailable=(service,...args)=>service==='jup'?{error:'no route'}:api(service,...args)
  await assert.rejects(buildBatch(unavailable,wallet,rebalance),/SOL/)
  const wrong=rows.map(row=>row.asset.id===stock.id?{...row,asset:{...row.asset,d:9}}:row)
  await assert.rejects(buildBatch(api,wallet,{...draft,rows:wrong}),/NVDAx/)
})

test('a basket quote error identifies the full holding valuation or the exact planned swap',async()=>{
  const {api,wallet}=fixture()
  const fail=(service,path,...args)=>{
    if(service==='jup'&&path.includes(stock.id))throw Object.assign(Error('jup · HTTP 400'),{status:400})
    return api(service,path,...args)
  }
  await assert.rejects(buildBatch(fail,wallet,rebalance),{status:400,message:'持倉估值 · 1 NVDAx → USDC · jup · HTTP 400'})
  await assert.rejects(buildBatch(fail,wallet,draft),{status:400,message:'試算交易 · 10 USDC → NVDAx · jup · HTTP 400'})
})

test('rebalance waits for all sales, prorates confirmed minima once and protects existing USDC',async()=>{
  const {api,wallet,balances}=fixture()
  const batch=await buildBatch(api,wallet,rebalance)
  const [a,b,c,d]=batch.legs
  a.minimum=24500001n
  a.receipt={id:'a'}
  b.minimum=24500000n
  capPurchases(batch)
  assert.equal((await nextOrder(api,batch,wallet)).amount,'0.5')
  for(const receipt of [{pending:true},{failed:true}]){
    b.receipt=receipt
    capPurchases(batch)
    assert(!batch.capped)
    assert.equal(c.amount,25000000n)
    await assert.rejects(nextOrder(api,batch,wallet))
  }
  b.receipt={id:'b'}
  balances.set(usdc.id,batch.initial+50000000n)
  await assert.rejects(nextOrder(api,batch,wallet)) // even enough cash cannot bypass the cap
  capPurchases(batch)
  assert.equal(batch.capped,true)
  assert.deepEqual([c.amount,d.amount],[24500001n,24500000n])
  balances.set(usdc.id,batch.initial+49000000n)
  await assert.rejects(nextOrder(api,batch,wallet))
  balances.set(usdc.id,batch.initial+49000001n)
  assert.equal((await nextOrder(api,batch,wallet)).amount,'24.500001')
  c.receipt={id:'c'}
  capPurchases(batch)
  balances.set(usdc.id,batch.initial+24500000n)
  assert.equal((await nextOrder(api,batch,wallet)).amount,'24.5')
})

test('favorable sale prices never expand the purchases beyond the reviewed plan',async()=>{
  const {api,wallet,balances}=fixture()
  const batch=await buildBatch(api,wallet,rebalance)
  for(const leg of batch.legs.filter(l=>l.side==='sell')){
    leg.receipt={id:leg.asset.symbol}
    leg.minimum=27000000n
  }
  balances.set(usdc.id,batch.initial+54000000n)
  capPurchases(batch)
  assert.equal((await nextOrder(api,batch,wallet)).amount,'25')
})

test('a cap smaller than the number of purchases skips zero-amount legs without resubmitting any',async()=>{
  const {api,wallet,balances}=fixture()
  balances.set(sol.id,0n)
  const batch=await buildBatch(api,wallet,rebalance)
  const [sale,first,...rest]=batch.legs
  sale.minimum=1n
  sale.receipt={id:'confirmed'}
  balances.set(usdc.id,batch.initial+1n)
  capPurchases(batch)
  assert.equal((await nextOrder(api,batch,wallet)).amount,'0.000001')
  assert.equal(rest.length,2)
  assert(rest.every(l=>l.skipped&&l.amount===0n))
  first.receipt={id:'confirmed-buy'}
  assert.equal(nextLeg(batch),undefined)
  await assert.rejects(nextOrder(api,batch,wallet))
})

test('a missing buy route for an empty target blocks sales before any wallet approval',async()=>{
  const {api,wallet}=fixture()
  const blocked=(service,path,...args)=>service==='jup'&&path.includes('outputMint='+jup.id)?
    {error:'unavailable'}:api(service,path,...args)
  await assert.rejects(buildBatch(blocked,wallet,rebalance),/JUP/)
})

test('collect missing routes, then skip selected positions without reallocating or editing the draft',async()=>{
  const {api,wallet,quotes}=fixture()
  const original=structuredClone(rows),blocked=[jup,stock]
  const unavailable=(service,path,...args)=>{
    if(service==='jup'&&path.includes('outputMint='+stock.id))
      throw Object.assign(Error('quote unavailable'),{status:400,missingQuote:true})
    if(service==='jup'&&path.includes('outputMint='+jup.id))return {errorCode:'NO_ROUTES_FOUND'}
    return api(service,path,...args)
  }
  const f={...draft,amount:'40.000001'}
  const skip=new Set()
  await assert.rejects(buildBatch(unavailable,wallet,f),e=>{
    assert.deepEqual(e.missingRoutes.map(m=>m.asset.id),blocked.map(a=>a.id))
    for(const m of e.missingRoutes)skip.add(m.key)
    return true
  })
  quotes.length=0
  const batch=await buildBatch(unavailable,wallet,f,undefined,skip)
  assert.deepEqual(quotes,[[usdc.id,'10000000',sol.id],[usdc.id,'10000000',usdt.id]])
  assert.equal(batch.total,20000000n)
  assert.equal(batch.unspent,20000001n)
  assert.deepEqual(rows,original)
  assert.equal((await nextOrder(api,batch,wallet)).base.id,sol.id)
  await assert.rejects(buildBatch(api,wallet,dca,undefined,skip))
  await assert.rejects(buildBatch(api,wallet,f,undefined,new Set(rows.map(r=>positionKey(r.asset)))),/本次無交易/)
})

test('a missing valuation excludes both issuers only by choice, then rebalances the other targets',async()=>{
  const {api,wallet,balances,quotes}=fixture()
  balances.set(ondo.id,1000000000n)
  const f={...rebalance,rows:[shared[0],{asset:jup,weight:'10'},{asset:sol,weight:'30'}]}
  const blocked=(service,path,...args)=>service==='jup'&&path.includes('inputMint='+stock.id)?
    {error:'No route'}:api(service,path,...args)
  let excluded
  await assert.rejects(buildBatch(blocked,wallet,f),e=>{
    assert.equal(e.missingRoutes.length,1)
    assert.equal(e.missingRoutes[0].key,positionKey(ondo))
    excluded=new Set([e.missingRoutes[0].key])
    return true
  })
  quotes.length=0
  const batch=await buildBatch(blocked,wallet,f,undefined,excluded)
  assert.deepEqual(batch.rows.map(r=>r.weight),['25','75'])
  assert.deepEqual(batch.legs.map(l=>l.asset.id),[sol.id,jup.id])
  assert.equal(batch.total,50000000n)
  assert(!quotes.flat().some(id=>[stock.id,ondo.id].includes(id)))
})

test('invalid quotes and transport failures never become skippable route decisions',async()=>{
  const {api,wallet}=fixture()
  for(const fail of [()=>({error:'bad request'}),()=>({swapMode:'ExactOut'}),()=>{
    throw Object.assign(Error('retry later'),{status:400,missingQuote:true,retryAfterMs:3000})
  }]){
    await assert.rejects(buildBatch((service,...args)=>service==='jup'?fail():api(service,...args),wallet,draft),
      e=>!e.missingRoutes)
  }
})

test('late skip preserves receipts and frees only the unavailable buy amount',async()=>{
  const {api,wallet,balances}=fixture()
  const batch=await buildBatch(api,wallet,draft)
  const [done,miss,next]=batch.legs
  done.receipt={id:'confirmed'}
  assert.throws(()=>skipUnavailable(batch,wallet,miss.asset.id))
  miss.unavailable=true
  assert.throws(()=>skipUnavailable({...batch,stopped:true},wallet,miss.asset.id))
  batch.created=0
  assert.throws(()=>skipUnavailable(batch,{...wallet},miss.asset.id))
  assert.throws(()=>skipUnavailable(batch,wallet,next.asset.id))
  for(const status of ['pending','failed','unverified']){
    miss.receipt={[status]:true}
    assert.throws(()=>skipUnavailable(batch,wallet,miss.asset.id))
  }
  delete miss.receipt
  skipUnavailable(batch,wallet,miss.asset.id)
  assert.throws(()=>skipUnavailable(batch,wallet,miss.asset.id))
  assert.equal(done.receipt.id,'confirmed')
  assert.equal(batch.total,30000000n)
  assert.equal(batch.unspent,10000000n)
  balances.set(usdc.id,20000000n)
  assert.equal((await nextOrder(api,batch,wallet)).base.id,next.asset.id)
})

test('review skips multiple unsent positions together, protecting receipts and untouched budgets',async()=>{
  const {api,wallet}=fixture()
  const batch=await buildBatch(api,wallet,draft)
  const [done,miss,keep,other]=batch.legs
  done.receipt={id:'confirmed'}
  miss.unavailable=true
  const keys=(...legs)=>new Set(legs.map(l=>positionKey(l.asset)))
  assert.deepEqual(new Set(reviewGroups(batch).keys()),keys(miss,keep,other))
  for(const invalid of [keys(),keys(done,miss),keys(miss,{asset:{id:'unknown'}})])
    assert.throws(()=>skipUnavailable(batch,wallet,invalid))
  for(const flag of ['pending','failed','unverified']){
    miss.receipt={[flag]:true}
    assert.throws(()=>skipUnavailable(batch,wallet,keys(other)))
  }
  delete miss.receipt
  assert.throws(()=>skipUnavailable({...batch,mode:'dca'},wallet,keys(miss)))
  skipUnavailable(batch,wallet,keys(miss,other))
  assert.equal(done.receipt.id,'confirmed')
  assert.equal(batch.unspent,20000000n)
  assert.equal(batch.total,20000000n)
  assert.equal(nextLeg(batch),keep)
  assert.equal((await nextOrder(api,batch,wallet)).amount,'10')
  assert.throws(()=>skipUnavailable(batch,wallet,keys(miss,other)))
})

test('reviewing sales and buys together cannot revive a skipped purchase when sale proceeds arrive',async()=>{
  const {api,wallet}=fixture()
  const batch=await buildBatch(api,wallet,rebalance)
  const [a,b,c,d]=batch.legs
  skipUnavailable(batch,wallet,new Set([positionKey(a.asset),positionKey(c.asset)]))
  assert.equal(nextLeg(batch),b)
  b.minimum=12000000n
  b.receipt={id:'confirmed'}
  capPurchases(batch)
  assert.equal(nextLeg(batch),d)
  assert.equal(d.amount,6000000n)
  assert.equal(c.skipped,true)
})

test('skipped sales never fund purchases or consume existing cash',async()=>{
  const {api,wallet,balances}=fixture()
  for(const skipBoth of [false,true]){
    const batch=await buildBatch(api,wallet,rebalance)
    const [a,b,c,d]=batch.legs
    a.unavailable=true
    skipUnavailable(batch,wallet,a.asset.id)
    assert.equal(nextLeg(batch),b)
    if(skipBoth){
      b.unavailable=true
      skipUnavailable(batch,wallet,b.asset.id)
      assert.equal(nextLeg(batch),undefined)
      assert.equal(c.amount+d.amount,0n)
    }else{
      b.minimum=12000000n
      b.receipt={id:'confirmed'}
      capPurchases(batch)
      assert.equal(c.amount+d.amount,b.minimum)
      await assert.rejects(nextOrder(api,batch,wallet),/USDC/)
      balances.set(usdc.id,batch.initial+b.minimum)
      assert.equal((await nextOrder(api,batch,wallet)).amount,'6')
    }
  }
})

test('a recovered sale only restores unfunded buys after confirmation, within the original cash reserve',async()=>{
  const {api,wallet,balances}=fixture()
  const batch=await buildBatch(api,wallet,rebalance)
  const [a,b,c,d]=batch.legs
  skipUnavailable(batch,wallet,new Set([positionKey(a.asset),positionKey(b.asset),positionKey(c.asset)]))
  assert.equal(nextLeg(batch),undefined)
  assert.equal(c.amount+d.amount,0n)
  const saved={mode:'rebalance',account:wallet.account}
  restoreDeferred(batch,b,saved)
  assert.equal(nextLeg(batch),b)
  assert.throws(()=>restoreDeferred(batch,a,saved))
  b.minimum=4000000n
  for(const state of ['pending','failed','unverified']){
    b.receipt={[state]:true}
    fundDeferredBuys(batch,b)
    assert.equal(d.amount,0n)
  }
  b.receipt={id:'confirmed'}
  fundDeferredBuys(batch,b)
  assert.equal(c.amount,0n)
  assert.equal(nextLeg(batch),d)
  assert.equal(d.amount,b.minimum)
  await assert.rejects(nextOrder(api,batch,wallet),/USDC/)
  balances.set(usdc.id,batch.initial+b.minimum)
  assert.equal((await nextOrder(api,batch,wallet)).amount,'4')
  d.receipt={id:'confirmed'}
  restoreDeferred(batch,a,saved)
  a.receipt={id:'confirmed'}
  a.minimum=8000000n
  fundDeferredBuys(batch,a)
  assert.equal(nextLeg(batch),undefined)
  assert.equal(d.amount,4000000n)
})

test('top-ups and DCA use only the chosen stock issuer and never duplicate its budget',async()=>{
  const {api,wallet,quotes,calls}=fixture()
  const topUp=await buildBatch(api,wallet,{...draft,rows:shared,amount:'25'})
  assert.deepEqual(quotes,[[usdc.id,'15000000',ondo.id],[usdc.id,'10000000',jup.id]])
  assert.equal((await nextOrder(api,topUp,wallet)).base.id,ondo.id)
  const batch=await buildBatch(api,wallet,{...dca,rows:shared,amount:'25'})
  assert.equal(batch.legs.length,2)
  assert.equal(batch.total,75000000n)
  const first=await nextOrder(api,batch,wallet)
  const {body}=triggerTerms(ticket(first),first)
  assert.equal(body.outputMint,ondo.id)
  assert.equal(body.inputAmount,'45000000')
  assert.equal(calls.filter(call=>call==='getAccountInfo').length,4)
})

test('rebalance checks and sells every issuer in native units, then caps the combined buy',async()=>{
  const {api,wallet,quotes,balances}=fixture()
  balances.set(ondo.id,2000000000n)
  const batch=await buildBatch(api,wallet,{...rebalance,rows:shared})
  assert.deepEqual(quotes,[
    [ondo.id,'2000000000',usdc.id],[stock.id,'100000000',usdc.id],
    [ondo.id,'800000000',usdc.id],[stock.id,'40000000',usdc.id],
    [usdc.id,'40000000',jup.id]
  ])
  assert.deepEqual(batch.positions.map(p=>[p.value,p.target]),[[100000000n,60000000n],[0n,40000000n]])
  assert.deepEqual(batch.positions[0].members.map(m=>[m.asset.id,m.asset.d,m.balance]),
    [[ondo.id,9,2000000000n],[stock.id,8,100000000n]])
  for(const [asset,amount] of [[ondo,'0.8'],[stock,'0.4']]){
    const order=await nextOrder(api,batch,wallet)
    assert.equal(order.base.id,asset.id)
    assert.equal(order.amount,amount)
    const leg=nextLeg(batch)
    leg.minimum=19900000n
    leg.receipt={id:asset.symbol}
    capPurchases(batch)
    assert.equal(!!batch.capped,asset===stock)
  }
  balances.set(usdc.id,batch.initial+39800000n)
  assert.equal((await nextOrder(api,batch,wallet)).amount,'39.8')
})

test('missing valuation for a non-preferred issuer blocks rebalance before any trade',async()=>{
  const {api,wallet}=fixture()
  const blocked=(service,path,...args)=>service==='jup'&&path.includes('inputMint='+stock.id)?
    {error:'unavailable'}:api(service,path,...args)
  await assert.rejects(buildBatch(blocked,wallet,{...rebalance,rows:shared}),/NVDAx/)
})
