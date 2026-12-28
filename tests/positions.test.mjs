import {test} from 'node:test'
import assert from 'node:assert/strict'
import {applyReview, readBalances, reviewTransaction} from '../app/src/main/assets/rpc.js'
import {buildPortfolio,tokenMovements} from '../app/src/main/assets/portfolio.js'
import {tokenPrograms} from '../app/src/main/assets/spl.js'

const owner='1'.repeat(31)+'2', mint='1'.repeat(31)+'3', extra='1'.repeat(31)+'4'
const bob='B'.repeat(44), account='F'.repeat(44), account2='G'.repeat(44)
const signature='H'.repeat(88)
const cfg={solana:{addresses:[owner],portfolios:[{tokens:{[mint]:{symbol:'TESTx'}}}]},include_spl:true}
const reply=value=>({result:{value}})
function raw(pubkey,units,m=2,o=1){
  const bytes=Buffer.alloc(109)
  bytes[31]=m
  bytes[63]=o
  bytes.writeBigUInt64LE(BigInt(units),64)
  bytes[108]=2 // a frozen token account still represents a balance
  return {pubkey,account:{owner:tokenPrograms[1],data:[bytes.toString('base64'),'base64']}}
}
function parsed(pubkey,owner,mint,tokenAmount){
  return {pubkey,account:{data:{parsed:{info:{owner,mint,tokenAmount}}}}}
}
test('Token-2022 omitted from parsed response is recovered by binary account, not inferred from trade size',async()=>{
  const audit={}, accounts={}, progress=[]
  const calls=[]
  const balances=await readBalances(cfg,'solana',async (_,{method,params})=>{
    calls.push(method)
    if(method==='getBalance')return reply(1e9)
    if(method==='getTokenAccountBalance'){
      assert.equal(params[0],account)
      return reply({amount:'375000000',decimals:8,uiAmountString:'3.75'})
    }
    assert.equal(params[0],owner)
    assert(!JSON.stringify(params).includes(mint))
    if(params[2].encoding!=='base64'||params[1].programId===tokenPrograms[0])return reply([])
    assert.deepEqual(params[2].dataSlice,{offset:0,length:109})
    return reply([raw(account,375000000),raw(account2,987654,3)])
  },{audit,accounts,previous:{[mint]:100},rows:[{owner,deltas:{[mint]:-100}}],
    onBalance:(current,total)=>progress.push([current,total])})
  assert.deepEqual(balances,{'@native':1,[mint]:3.75})
  assert.deepEqual(accounts,{[owner]:[account]})
  assert.deepEqual(audit,{lookups:0,recovered:1})
  assert.equal(calls.length,6)
  assert.deepEqual(progress.at(-1),[5,6])
  assert(progress.every(([n,max])=>n<=max))
})

test('counts each account once across indexes and preserves scaled UI quantities and small fractions',async()=>{
  const result=await readBalances({...cfg,solana:{...cfg.solana,tokens:{[extra]:{}}}},'solana',
    async (_,{method,params})=>{
      if(method==='getBalance')return reply(0)
      if(params[1].programId===tokenPrograms[0])return reply([])
      if(params[2].encoding==='base64')return reply([raw(account,100),raw(account2,1)])
      const scaled=parsed(account,owner,mint,{amount:'100',decimals:2,uiAmountString:'1.25'})
      const small=parsed(account2,owner,mint,{amount:'1',decimals:9,uiAmountString:'0'})
      return reply([scaled,scaled,small])
    })
  assert.equal(result[mint],1.250000001)
})

test('a raw account belonging to a different wallet cannot trigger a balance lookup',async()=>{
  const calls=[]
  await assert.rejects(readBalances(cfg,'solana',async (_,{method,params})=>{
    calls.push(method)
    if(method==='getBalance')return reply(0)
    return reply(params[2].encoding==='base64'&&params[1].programId===tokenPrograms[1]?[raw(account,100,2,5)]:[])
  }),/持有人不符/)
  assert(!calls.includes('getTokenAccountBalance'))
})

test('the same mint at two owners aggregates correctly, and a closed position is never fabricated from an old buy',async()=>{
  const config={...cfg,solana:{...cfg.solana,addresses:[owner,bob,owner]}}
  let closed=false
  const provider=async (_,{method,params})=>{
    if(method==='getBalance')return reply(0)
    if(!params[1].mint||closed)return reply([])
    const second=params[0]===bob
    return reply([parsed(second?account2:account,params[0],mint,{amount:second?'53':'27',decimals:1})])
  }
  const opts={recheck:true,rows:[{owner,deltas:{[mint]:123}}]}
  const found=await readBalances(config,'solana',provider,opts)
  assert.equal(found[mint],8)
  closed=true
  const empty=await readBalances(config,'solana',provider,{...opts,previous:found})
  const model=buildPortfolio(config,{solana:empty},[],()=>({}),'USD')
  assert.equal(model.portfolios[0].assets[0].qty,0)
})

test('unsupported explicit checks are marked unknown, and stale slots never replace a newer snapshot',async()=>{
  let warning
  const balance=await readBalances(cfg,'solana',async (_,{method,params})=>{
    if(method==='getBalance')return reply(0)
    if(params[1].mint)return {error:{code:-32602}}
    return reply([])
  },{previous:{[mint]:4},onWarning:msg=>{warning=msg}})
  assert.match(warning,/未能核對/)
  assert.equal(balance[mint],null)
  await assert.rejects(readBalances(cfg,'solana',async (_,{method,params})=>{
    if(method==='getBalance')return reply(0)
    const older=params[1].programId===tokenPrograms[1]
    if(older)assert.equal(params[2].minContextSlot,23)
    return {result:{context:{slot:older?22:23},value:[]}}
  }),/較舊/)
})

test('after repair only a known derived address is rechecked, with exact program, wallet, mint, layout and slot',async()=>{
  globalThis.isSecureContext=true
  const {base58}=await import('../app/src/main/assets/vendor/protocol.js')
  const wallet='A'.repeat(44)
  const ge='XsfsBjSZoXXKJsxoSt8TyLYsjhBAKFaDPZTCQbFRirP', tdg='XsaY4eSxkNswy2kg8j7CWS7v154y5kkxYRiqX2ffpVZ'
  const address='Dnh5dSHBkcv4eF1TMxKnwqJmhNyuTq7gGxjxUtrk3Kn3'
  const config={solana:{addresses:[wallet]},include_spl:true}
  const history={[wallet]:{cursors:{[address]:{head:signature,ranges:[]}}}}
  const previous={[ge]:0.05,[tdg]:0.01}
  const accounts={},breakdown={}
  let mode='ok',calls=0
  const request=async(_,{method,params})=>{
    if(method==='getBalance')return reply(0)
    if(method==='getTokenAccountsByOwner')return {result:{context:{slot:20},value:[]}}
    if(method==='getTokenAccountBalance'){
      assert.equal(params[0],address)
      return {result:{context:{slot:21},value:{decimals:8,amount:mode==='amount'?'1':'5307875',uiAmountString:'0.055'}}}
    }
    assert.equal(method,'getMultipleAccounts')
    assert.deepEqual(params,[[address],{commitment:'finalized',encoding:'base64',minContextSlot:20,dataSlice:{offset:0,length:109}}])
    calls++
    if(mode==='unsupported')return {error:{code:-32601}}
    const bytes=Buffer.alloc(109)
    bytes.set(base58.decode(mode==='mint'?tdg:ge))
    bytes.set(base58.decode(mode==='owner'?bob:wallet),32)
    bytes.writeBigUInt64LE(5307875n,64)
    bytes[108]=mode==='uninitialized'?0:1
    const record={owner:tokenPrograms[mode==='program'?0:1],data:[bytes.toString('base64'),'base64']}
    return {result:{context:{slot:mode==='stale'?19:21},value:mode==='short'?[]:[record]}}
  }
  await readBalances(config,'solana',request,{previous})
  assert.equal(calls,0)
  const balances=await readBalances(config,'solana',request,{history,previous,accounts,breakdown})
  assert.equal(calls,1)
  assert.deepEqual(balances,{'@native':0,[ge]:0.055})
  assert.deepEqual(breakdown.rawBalances,{[ge]:0.05307875})
  assert.deepEqual(accounts,{[wallet]:[address]})
  for(mode of ['mint','owner','program','amount','uninitialized','stale','short']){
    await assert.rejects(readBalances(config,'solana',request,{history,previous}),/保留上次/)
  }
  mode='unsupported'
  const warnings=[]
  const unknown=await readBalances(config,'solana',request,{history,previous,onWarning:w=>warnings.push(w)})
  assert.equal(unknown[ge],null)
  assert.match(warnings[0],/不支援批次/)
})

test('asset timeline combines the two legs of an internal transfer, including cached duplicate records',()=>{
  const sender={owner,signature,time:1000,deltas:{[mint]:-3}}
  const receiving={owner:bob,signature,time:1000,deltas:{[mint]:3}}
  const events=tokenMovements([sender,receiving,sender],mint)
  assert.equal(events.length,1)
  assert.equal(events[0].delta,0)
  assert.deepEqual([...events[0].legs],[[owner,-3],[bob,3]])
})

test('review of one cached movement compares both owners, keeps other mints and needs explicit application',async()=>{
  const config={...cfg,solana:{...cfg.solana,addresses:[owner,bob]}}
  const cached=[{owner,signature,time:1700000000000,slot:321,deltas:{[mint]:-5,[extra]:7}}]
  const balance=(from,index)=>({owner:from,mint,accountIndex:index,uiTokenAmount:{amount:'4',decimals:0}})
  const tx={slot:321,blockTime:1700000000,transaction:{signatures:[signature]},meta:{err:null,
    preTokenBalances:[balance(owner,2)],postTokenBalances:[balance(bob,3)]}}
  const check=rows=>reviewTransaction(config,async(_,{method,params})=>{
    assert.equal(method,'getTransaction')
    assert.equal(params[0],signature)
    assert.equal(params[1].maxSupportedTransactionVersion,1)
    return {result:tx}
  },rows,{signature,mint})
  const review=await check(cached)
  assert(review.different)
  assert.deepEqual(cached[0].deltas,{[mint]:-5,[extra]:7})
  const next=applyReview(cached,review)
  assert.equal(next.length,2)
  assert.deepEqual(next[0].deltas,{[mint]:-4,[extra]:7})
  assert.equal(tokenMovements(next,mint)[0].delta,0)
  assert.equal((await check(next)).different,false)
  tx.blockTime=null
  assert.equal((await check(cached)).time,cached[0].time)
  tx.slot=322
  await assert.rejects(check(cached),/不符/)
  tx.slot=321
  tx.meta.postTokenBalances=[]
  tx.meta.preTokenBalances=[]
  await assert.rejects(check(cached),/保留原紀錄/)
})

test('an unsupported binary index or individual account method falls back to the mint query',async()=>{
  for(const supported of [true,false]){
    const result=await readBalances(cfg,'solana',async (_,{method,params})=>{
      if(method==='getBalance')return reply(0)
      if(method==='getTokenAccountBalance')return {error:{code:-32601}}
      if(params[1].mint)return reply([parsed(account,owner,mint,{amount:'12345',decimals:3})])
      if(params[2].encoding==='base64'&&params[1].programId===tokenPrograms[1]){
        return supported?reply([raw(account,12345)]):{error:{code:-32602}}
      }
      return reply([])
    })
    assert.equal(result[mint],12.345)
  }
})

test('unknown, unqueried, and verified empty accounts remain distinct in the portfolio',()=>{
  for(const [checked,balances,expected] of [[true,{[mint]:null},null],[false,{},null],[true,{},0],[false,{[mint]:3},3]]){
    const model=buildPortfolio({...cfg,include_spl:checked},{solana:balances},[],()=>({}),'USD')
    assert.equal(model.portfolios[0].assets[0].qty,expected)
  }
})
