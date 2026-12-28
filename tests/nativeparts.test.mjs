import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readBalances } from '../app/src/main/assets/rpc.js'
import { cliBalances } from '../app/src/main/assets/chain.js'
import { solanaRewards } from '../app/src/main/assets/native.js'
import { permissionScope } from '../app/src/main/assets/sync.js'
import { chartWindow,zoomRange,resetRange } from '../app/src/main/assets/chart.js'

const owner='A'.repeat(44),a='B'.repeat(44),b='C'.repeat(44)
const sol={include_sol_stake:true,include_spl:false,solana:{addresses:[owner,owner]}}
const part=(pubkey,stake,deactivationEpoch)=>({pubkey,account:{lamports:stake+2e6,
  data:{parsed:{type:'delegated',info:{meta:{authorized:{staker:owner,withdrawer:owner}},stake:{delegation:{stake:String(stake),deactivationEpoch}}}}}}})
function calls(rewards){
  return async (_,body)=>{
    if(body.method==='getBalance')return {result:{value:2e9}}
    if(body.method==='getProgramAccounts')return {result:[part(a,3e9,'18446744073709551615'),part(b,1e9,'911')]}
    assert.equal(body.method,'getInflationReward')
    assert.deepEqual(body.params,[[a,b],{commitment:'finalized'}])
    return rewards()
  }
}
test('Solana duplicate stake authorities, deactivating, reserve and last epoch are not double counted',async()=>{
  const breakdown={}
  const h=await readBalances(sol,'solana',calls(()=>({result:[{amount:1e6,epoch:900},{amount:2e6,epoch:900}]})),{breakdown})
  assert.equal(h['@native'],6.004)
  assert.deepEqual(breakdown,{liquid:2,staked:3,unbonding:1,reserve:.004,epoch:900,rewards:.003})
})
test('optional reward service failing does not lose balance or substitute zero',async()=>{
  for(const reply of [()=>({error:{code:-32601}}),()=>({result:[null,{amount:7,epoch:5}]}),
    ()=>({result:[{amount:2,epoch:6},{amount:4,epoch:7}]}),()=>{throw Error('timeout')}]){
    const breakdown={},warnings=[]
    const h=await readBalances(sol,'solana',calls(reply),{breakdown,onWarning:x=>warnings.push(x)})
    assert.equal(h['@native'],6.004)
    assert.equal(breakdown.rewards,undefined)
    assert.equal(warnings.length,1)
  }
})
test('stake accounts listed explicitly are not also counted as wallet SOL',async()=>{
  const breakdown={}
  const h=await readBalances({...sol,solana:{addresses:[owner,a]}},'solana',async (_,body)=>{
    if(body.method==='getBalance')return {result:{value:body.params[0]===owner?2e9:3.002e9}}
    if(body.method==='getProgramAccounts')return {result:body.params[1].filters[0].memcmp.bytes===owner?[part(a,3e9,'18446744073709551615')]:[]}
    return {result:[{epoch:999,amount:1}]}
  },{breakdown})
  assert.equal(h['@native'],5.002)
  assert(Math.abs(breakdown.liquid-2)<1e-10)
})
test('disabled SOL staking asks only for wallet lamports, no synthetic zeros',async()=>{
  const breakdown={}
  await readBalances({...sol,include_sol_stake:false},'solana',async (_,body)=>{
    assert.equal(body.method,'getBalance')
    return {result:{value:0}}
  },{breakdown})
  assert.deepEqual(breakdown,{liquid:0})
  assert.match(permissionScope(sol,'solana','https://test',false),/native-stake-v1/)
})
test('reward batches never exceed RPC limit and must agree on epoch',async()=>{
  let calls=0
  const out=await solanaRewards(Array(210).fill(owner),async (_,params)=>{
    assert(params[0].length<=100);calls++
    return params[0].map(()=>({epoch:9,amount:1}))
  })
  assert.deepEqual(out,{epoch:9,rewards:210/1e9})
  assert.equal(calls,3)
})
const chains={tia:['celestia','utia'],sei:['sei','usei'],osmosis:['osmo','uosmo'],ux:['umee','uumee']}
const date='2027-01-01T10:22:30Z'
for(const [k,[name,denom]] of Object.entries(chains)){
  test(k+' preserves native split across pages, addresses and decimal rewards',async()=>{
    const addresses=[name+'1'+'x'.repeat(36),name+'1'+'q'.repeat(36)]
    const breakdown={}
    const h=await readBalances({[k]:{addresses}},k,async url=>{
      if(url.includes('registered_tokens'))return {registry:[{base_denom:'uumee',exponent:6}]}
      if(url.includes('account_balances'))return {collateral:[{denom:'u/uumee',amount:'3000000'}],borrowed:[{denom,amount:'1000000'}]}
      if(url.includes('/bank/'))return {balances:[{denom,amount:'1000000'}]}
      if(url.includes('/distribution/'))return {total:[{denom,amount:'10000.5'}]}
      if(url.includes('unbonding_'))return {unbonding_responses:[{entries:[{balance:'2000000',completion_time:date}]}]}
      if(url.includes('/delegations/'))return {delegation_responses:[{balance:{denom,amount:'3000000'}}],
        pagination:{next_key:url.includes('pagination.key')?null:'abc'}}
      throw Error()
    },{breakdown})
    const net=k==='ux'?4:0
    assert.deepEqual(breakdown,{liquid:2,staked:12,unbonding:4,rewards:.020001,unlockAt:Date.parse(date),...(net?{netLending:4}:{})})
    assert.equal(h['@native'],18.020001+net)
  })
}
test('EVM balance reads never assume validator roles or chain staking based on the address',async()=>{
  for(const k of ['ethereum','arbitrum']){
    const breakdown={}
    const h=await readBalances({[k]:{addresses:['0x'+'1'.repeat(40)],endpoint:'https://rpc.test'}},k,
      async (_,body)=>{
        if(k==='ethereum'&&body.method==='eth_chainId')return {result:'0x1'}
        if(k==='ethereum'&&body.method==='eth_call'){
          assert.match(body.params[0].data,/^0x70a08231/)
          return {result:'0x'+'0'.repeat(64)}
        }
        assert.equal(body.method,'eth_getBalance')
        return {result:'0xde0b6b3a7640000'}
      },{breakdown})
    assert.deepEqual(h,{'@native':1})
    assert.deepEqual(breakdown,{liquid:1})
  }
})
test('partial RPC results do not commit a native record',async()=>{
  const breakdown={}
  await assert.rejects(readBalances({sei:{addresses:['sei1'+'a'.repeat(36)]}},'sei',async()=>({balances:[],delegation_responses:[],unbonding_responses:[]}),{breakdown}))
  assert.deepEqual(breakdown,{})
})
test('older CLI data preserves embedded SOL stake and does not guess missing fields',()=>{
  const breakdown={}
  const h=cliBalances(JSON.stringify({sol:{liq:2,stk:3,unbd:4,rewards_native:1},tia:{liq:3,stk:4,rewards_native:0.2}}),
    {...sol,tia:{}},breakdown)
  assert.equal(h.solana['@native'],5)
  assert.deepEqual(breakdown.solana,{imported:true,liquid:2,stakeAccounts:3})
  assert.deepEqual(breakdown.tia,{imported:true,liquid:3,staked:4,rewards:.2})
})
test('an index chart starts a rolling day ago, including quotes preceding the opening bell',()=>{
  const now=Date.now(),start=now-3600000
  const range=chartWindow([[start-10000,19],[start,20],[now,21]],1,now,365,true)
  assert.equal(range.from,now-86400000)
  assert.equal(range.points.length,3)
  const out=zoomRange(range,.5)
  assert.equal(out.points.length,3)
  assert.equal(resetRange(out).from,now-86400000)
})
