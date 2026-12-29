import {test} from 'node:test'
import batchReply from './evm-batch.cjs'
import {marketContracts} from '../app/src/main/assets/contract-market.js'
import assert from 'node:assert/strict'
import {watchEndpoint} from '../app/src/main/assets/rpc.js'
import {runSync, syncPlan, permissionScope, validApprovals, queueTradeDetails} from '../app/src/main/assets/sync.js'
import {nodeRequests} from '../app/src/main/assets/retry.js'
import {buildPortfolio} from '../app/src/main/assets/portfolio.js'
import {stable} from '../app/src/main/assets/chain.js'

// Synthetic data only. The harness deliberately yields on every bridge call
// to exercise the single-endpoint gate and concurrent profile commits.
const owner='A'.repeat(44)
const bob='B'.repeat(44)
const eth='0x'+'a'.repeat(40)
const solana={addresses:[owner],endpoint:'https://sol.test/node?key=example'}
const ethereum={addresses:[eth],endpoint:'https://eth.test/'}
const cosmos=prefix=>({addresses:[prefix+'1'+'x'.repeat(38)],endpoint:'https://'+prefix+'.test/'})
const config={solana,ethereum,arbitrum:{...ethereum,endpoint:'https://arb.test/'},
  tia:cosmos('celestia'),sei:cosmos('sei'),osmosis:cosmos('osmo')}
const tick=()=>new Promise(resolve=>setImmediate(resolve))
const failure=(status,retryAfterMs=0)=>Object.assign(Error('HTTP '+status),{status,retryAfterMs})
function success({url,method}){
  if(url.startsWith('https://sqs.osmosis.zone/'))return {orders:[],is_best_effort:false}
  if(method==='getBalance')return {result:{value:1e9}}
  if(method==='getTokenAccountsByOwner'||method==='getProgramAccounts')return {result:{value:[]}}
  if(method==='eth_getBalance')return {result:'0xde0b6b3a7640000'}
  if(method==='eth_chainId')return {result:(url.includes('arb.test')||url.endsWith('/different'))?'0xa4b1':'0x1'}
  if(method==='eth_call')return {result:'0x'+'0'.repeat(64)}
  if(url.includes('/cosmos/bank/'))return {balances:[]}
  if(url.includes('/unbonding_delegations'))return {unbonding_responses:[]}
  if(url.includes('/delegations/'))return {delegation_responses:[]}
  if(url.includes('/rewards'))return {total:[]}
  throw Error('Unexpected request')
}

function harness(cfg,respond,initial={},index=()=>({items:[],next_page_params:null}),start=100000){
  let profile={dates:{},holdings:{},costs:{},sync:{},rows:[],...initial}
  let gate='',writing=false,clock=start
  const events=[],waits=[],violations=[]
  const controller=new AbortController()
  const jobs=syncPlan(cfg)
  const options={
    config:cfg,jobs,signal:controller.signal,current:()=>profile,
    async save(patch){
      if(writing)violations.push('concurrent profile write')
      writing=true
      await tick()
      profile={...profile,...structuredClone(patch)}
      writing=false
    },
    async call(op,value,trace){
      if(op==='node'){
        if(value&&gate)violations.push('node changed without close')
        gate=value
        return
      }
      if(op==='evmBalances'){
        const {chain,contracts}=JSON.parse(value)
        if(trace)trace.via='WSS'
        if(!gate||gate!==cfg[chain].endpoint)violations.push('incorrect batch endpoint')
        return JSON.stringify(batchReply(contracts))
      }
      if(op==='evmTokens'){
        if(gate)violations.push('index request used the wallet node')
        return JSON.stringify(await index(JSON.parse(value)))
      }
      if(op==='orders'){
        if(gate)violations.push('order request used the wallet node')
        if(trace)trace.via='HTTPS'
        const event={url:value,method:'orders',at:clock}
        events.push(event)
        await tick()
        return JSON.stringify(await respond(event,events.length))
      }
      if(op!=='query')throw Error('Invalid bridge operation')
      const {url,body}=JSON.parse(value)
      const rpc=body?JSON.parse(body):{}
      if(trace)trace.via=rpc.method?.startsWith('eth_')?'WSS':'HTTPS'
      const event={url,body,...rpc,at:clock}
      if(events.length>1200)throw Error('unexpected request loop')
      events.push(event)
      await tick()
      if(!gate||!url.startsWith(gate))violations.push('wrong endpoint')
      return JSON.stringify(await respond(event,events.length))
    },
    report(job){
      if(job.wait)waits.push({...job.wait,chain:job.chain,at:clock})
    },
    timing:{now:()=>clock,random:()=>0,pause:async ms=>{clock+=ms}}
  }
  async function run(){
    await runSync(options)
    assert.equal(gate,'')
    assert.deepEqual(violations,[])
    return profile
  }
  return {jobs,events,run,waits,controller,options}
}

test('bulk consent honours each saved scope, ignores invalid and disabled chains',()=>{
  const cfg={solana,ethereum,include_spl:true,arbitrum:{addresses:[eth]},
    sei:{addresses:['invalid']},namada:{addresses:['x']},secret:{addresses:['x']}}
  const approvals={solana:{tx:false,scope:permissionScope(cfg,'solana',solana.endpoint,false)}}
  const list=syncPlan(cfg,approvals)
  assert.deepEqual(list.map(({chain,tx,remembered})=>[chain,tx,remembered]),
    [['solana',false,true],['ethereum',false,false]])
  assert.deepEqual(syncPlan(cfg,approvals,'arbitrum'),[])
  for(const changed of [{addresses:[bob]},{endpoint:solana.endpoint+'2'}]){
    const [next]=syncPlan({...cfg,solana:{...solana,...changed}},approvals,'solana')
    assert.equal(next.remembered,false)
    assert.equal(next.tx,true)
  }
})

test('ERC-20 discovery requires a new chain-scoped grant and can be disabled without contacting the index',async()=>{
  const cfg={ethereum}
  const old=JSON.stringify(['ethereum',ethereum.endpoint,[eth],[],false,false])
  assert.equal(syncPlan(cfg,{ethereum:{scope:old}})[0].remembered,false)
  const scope=permissionScope(cfg,'ethereum',ethereum.endpoint,false,false,true)
  assert.deepEqual(JSON.parse(scope),[...JSON.parse(old),'erc20-rpc-v1',true,false])
  const legacy=JSON.stringify([...JSON.parse(old),'erc20-index-v2',true])
  const [migrated]=syncPlan(cfg,{ethereum:{scope:legacy,discoverTokens:true}})
  assert(migrated.discoverTokens&&!migrated.blockscout&&!migrated.remembered)
  const extra=permissionScope(cfg,'ethereum',ethereum.endpoint,false,false,true,true)
  assert.notEqual(scope,extra)
  assert(!syncPlan(cfg,{ethereum:{scope,discoverTokens:true,blockscout:true}})[0].remembered)
  assert(syncPlan(cfg,{ethereum:{scope:extra,discoverTokens:true,blockscout:true}})[0].blockscout)
  assert.equal(syncPlan(cfg,{ethereum:{scope,discoverTokens:true}})[0].remembered,true)
  assert.equal(syncPlan(cfg,{ethereum:{scope,discoverTokens:false}})[0].remembered,false)
  const disabled={discoverTokens:false,scope:permissionScope(cfg,'ethereum',ethereum.endpoint,false,false,false)}
  let probes=0
  const h=harness(cfg,success,{},()=>{probes++})
  Object.assign(h.jobs[0],syncPlan(cfg,{ethereum:disabled})[0])
  assert(h.jobs[0].remembered&&!h.jobs[0].discoverTokens)
  await h.run()
  assert.equal(probes,0)
  assert.deepEqual(h.events.map(e=>e.method),['eth_chainId','eth_getBalance'])
})

test('default RPC scans run after existing positions, with no index requests or warnings even on first sync',async()=>{
  const id='0x5f7827fdeb7c20b443265fc2f40845b715385ff2'
  const zchf='0xb58e61c3098d85632df34eecfb899a1ed80921cb'
  let prior={}
  for(const existing of [false,true]){
    const calls=[],batches=[],probes=[]
    const h=harness({ethereum},e=>{
      if(e.method!=='eth_call')return success(e)
      const {to,data}=e.params[0]
      calls.push(to)
      return {result:'0x'+(data==='0x313ce567'?6:1500000).toString(16).padStart(64,'0')}
    },prior,q=>probes.push(q),existing?prior.nativeDetails.ethereum.lastFullScan.at+86400000:100000)
    const base=h.options.call
    h.options.call=(op,value)=>{
      if(op!=='evmBalances')return base(op,value)
      const {contracts}=JSON.parse(value)
      batches.push({first:calls.slice(),contracts})
      return JSON.stringify(batchReply(contracts,c=>c===id||existing&&c===zchf?1:0))
    }
    assert(h.jobs[0].discoverTokens&&!h.jobs[0].blockscout)
    prior=await h.run()
    assert.deepEqual(probes,[])
    assert.equal(h.jobs[0].scanMode,'full')
    assert.equal(prior.holdings.ethereum[id],1.5)
    assert.equal(batches.length,Math.ceil(([...marketContracts('ethereum')].length-Number(existing))/128))
    assert.deepEqual(batches[0].first,existing?[id,id]:[])
    assert.equal(batches.some(b=>b.contracts.includes(id)),!existing)
    if(existing)assert.equal(prior.holdings.ethereum[zchf],1.5)
    assert.deepEqual(h.jobs[0].warnings,[])
    assert.doesNotMatch(h.jobs[0].catalogSummary,/Blockscout/)
    assert.equal(h.jobs[0].progress.current,h.jobs[0].progress.total)
  }
})

// Restart with just the serialized wallet. Count actual bridge calls, not
// progress labels. A nonzero directory hit must pass a direct read as well.
const day=86400000
const eur='0x5f7827fdeb7c20b443265fc2f40845b715385ff2'
function evmSession(prior,at,{cfg={ethereum},balances={},batch,index,force,failRead,head=100,logs}={}){
  const batches=[],pages=[],reads=[]
  const ranges=[]
  const h=harness(cfg,e=>{
    if(e.method==='eth_blockNumber')return {id:e.id,result:'0x'+head.toString(16)}
    if(e.method!=='eth_call')return success(e)
    const {to,data}=e.params[0]
    if(data!=='0x313ce567')reads.push(to)
    if(to===failRead)return {result:'0x'}
    const units=data==='0x313ce567'?6:balances[to]||0
    return {result:'0x'+units.toString(16).padStart(64,'0')}
  },JSON.parse(JSON.stringify(prior)),q=>{
    pages.push(q.chain)
    return index(q)
  },at)
  const call=h.options.call
  h.options.call=(op,value,trace)=>{
    if(op==='evmTransfers'){
      const range=JSON.parse(value)
      ranges.push(range)
      if(trace)trace.via='WSS'
      return JSON.stringify({id:1,result:logs?.(range)??[]})
    }
    if(op!=='evmBalances')return call(op,value,trace)
    const {contracts,chain}=JSON.parse(value)
    batches.push(chain)
    return JSON.stringify(batchReply(contracts,batch||((id)=>balances[id]||0)))
  }
  for(const job of h.jobs){
    if(index)job.blockscout=true
    if(force===job.chain)job.forceFullScan=true
  }
  return {...h,batches,pages,reads,ranges}
}

test('ordinary sync updates positions, drops sold tokens and does not slide the 24h deadline',async()=>{
  const custom='0x'+'3'.repeat(40)
  const cfg={ethereum:{...ethereum,tokens:{[custom]:{decimals:6}}}}
  const first=evmSession({},100000,{cfg,balances:{[eur]:1000000}})
  const saved=await first.run()
  const last=saved.nativeDetails.ethereum.lastFullScan
  assert.equal(last.at,saved.dates.ethereum)
  assert(first.batches.length>0)
  assert.deepEqual(first.reads,[custom,eur])
  const fast=evmSession(saved,last.at+10000,{cfg,balances:{[eur]:2000000,[custom]:4000000}})
  const updated=await fast.run()
  assert.deepEqual(updated.holdings.ethereum,{'@native':1,[eur]:2,[custom]:0})
  assert.deepEqual(fast.reads,[eur])
  assert.deepEqual(fast.batches,[])
  assert.deepEqual(updated.nativeDetails.ethereum.lastFullScan,last)
  assert(updated.dates.ethereum>last.at)
  const sold=evmSession(updated,last.at+day/2,{cfg})
  const cleared=await sold.run()
  assert.deepEqual(cleared.holdings.ethereum,{'@native':1,[custom]:0})
  const funded={cfg,balances:{[eur]:5000000,[custom]:4000000}}
  const early=evmSession(cleared,last.at+day-1,funded)
  const before=await early.run()
  assert.deepEqual(early.events.map(e=>e.method),['eth_chainId','eth_getBalance'])
  assert.deepEqual(early.batches,[])
  assert.equal(early.jobs[0].scanMode,'held')
  const due=evmSession(before,last.at+day,funded)
  const next=await due.run()
  assert(due.batches.length>0)
  assert.deepEqual(next.holdings.ethereum,{'@native':1,[eur]:5,[custom]:4})
  assert(next.nativeDetails.ethereum.lastFullScan.at>=last.at+day)
})

test('full scan override is per run and chain, and starts a new 24h period even with no holdings',async()=>{
  const cfg={ethereum,arbitrum:config.arbitrum}
  const first=evmSession({},100000,{cfg})
  const saved=await first.run()
  for(const chain of Object.keys(cfg)){
    assert.equal(first.batches.filter(k=>k===chain).length,Math.ceil([...marketContracts(chain)].length/128))
  }
  const arbAt=saved.nativeDetails.arbitrum.lastFullScan.at
  const forced=evmSession(saved,arbAt+day/2,{cfg,force:'ethereum'})
  const manual=await forced.run()
  assert.deepEqual([...new Set(forced.batches)],['ethereum'])
  assert.equal(manual.nativeDetails.arbitrum.lastFullScan.at,arbAt)
  const ethAt=manual.nativeDetails.ethereum.lastFullScan.at
  assert(ethAt>=arbAt+day/2)
  const next=evmSession(manual,arbAt+day,{cfg})
  const daily=await next.run()
  assert.deepEqual([...new Set(next.batches)],['arbitrum'])
  assert.equal(daily.nativeDetails.ethereum.lastFullScan.at,ethAt)
  assert.deepEqual(next.pages,[])
})

test('future timestamps, new addresses, changed RPCs or contracts require a new scan without exposing secrets',async()=>{
  const saved=await evmSession({},100000).run()
  const last=saved.nativeDetails.ethereum.lastFullScan
  for(const change of [{addresses:[eth,'0x'+'7'.repeat(40)]},{endpoint:'https://eth.test/?key=secret'},
    {tokens:{[eur]:{decimals:18}}},null]){
    const next=evmSession(saved,last.at+(change?5000:-1),{cfg:{ethereum:{...ethereum,...change}}})
    const state=await next.run()
    assert(next.batches.length>0)
    assert.equal(next.jobs[0].scanMode,'full')
    assert(!JSON.stringify(next.jobs).includes(last.scope))
    assert.doesNotMatch(JSON.stringify(state.nativeDetails.ethereum.lastFullScan),/secret|https:|0xaaaa/)
  }
  const disabled=evmSession(saved,last.at+5000,{force:'ethereum'})
  disabled.jobs[0].discoverTokens=false
  await disabled.run()
  assert.equal(disabled.jobs[0].phase,'failed')
  assert.deepEqual(disabled.batches,[])
  assert.deepEqual(disabled.events,[])
})

test('an interrupted manual sweep does not suppress the next scan, even if an older one was recent',async()=>{
  const saved=await evmSession({},100000).run()
  const last=saved.nativeDetails.ethereum.lastFullScan
  const interrupted=evmSession(saved,last.at+1000,{force:'ethereum'})
  const call=interrupted.options.call
  interrupted.options.call=(op,value)=>{
    if(op==='evmBalances'&&interrupted.batches.length)throw failure(403)
    return call(op,value)
  }
  const partial=await interrupted.run()
  assert.match(partial.nativeDetails.ethereum.recovery.failure,/403/)
  assert(!partial.nativeDetails.ethereum.lastFullScan)
  const retry=evmSession(partial,partial.dates.ethereum+1)
  const repaired=await retry.run()
  assert(retry.batches.length>1)
  assert(repaired.nativeDetails.ethereum.lastFullScan)
})

test('a provider returning no valid results cannot suppress discovery for a day',async()=>{
  const cfg={ethereum}
  const broken=harness(cfg,e=>e.method==='eth_call'?{result:'0x'}:success(e))
  const call=broken.options.call
  broken.options.call=(op,value)=>op==='evmBalances'?
    JSON.stringify(batchReply(JSON.parse(value).contracts,()=>null)):call(op,value)
  const state=await broken.run()
  assert.equal(state.nativeDetails.ethereum.recovery.checked,0)
  assert(!state.nativeDetails.ethereum.lastFullScan)
  const next=evmSession(state,state.dates.ethereum+1,{balances:{[eur]:1000000}})
  assert.equal((await next.run()).holdings.ethereum[eur],1)
})

test('individual reverts and optional index errors stay visible without repeating a completed sweep',async()=>{
  const opts={batch:id=>id===eur?null:0,failRead:eur,index:()=>{throw failure(403)}}
  const first=evmSession({},100000,opts)
  const saved=await first.run()
  const {recovery,lastFullScan}=saved.nativeDetails.ethereum
  assert.deepEqual(recovery.unresolved,[eur])
  assert.match(recovery.message,/HTTP 403/)
  const fast=evmSession(saved,lastFullScan.at+1,opts)
  const state=await fast.run()
  assert.deepEqual(state.nativeDetails.ethereum.recovery,recovery)
  assert.deepEqual(fast.batches,[])
  assert.deepEqual(fast.pages,[])
  assert.deepEqual(fast.reads,[])
  assert.deepEqual(fast.jobs[0].warnings,[])
  assert(!fast.jobs[0].catalogSummary)
})

test('index-only contracts and pending discrepancies survive a holdings sync without another lookup',async()=>{
  const unknown='0x'+'2'.repeat(40)
  const index=()=>({items:[eur,unknown].map(address_hash=>({value:'9000000',token:{type:'ERC-20',address_hash}}))})
  const saved=await evmSession({},100000,{index,balances:{[unknown]:2000000}}).run()
  const at=saved.nativeDetails.ethereum.lastFullScan.at
  const fast=evmSession(saved,at+1000,{index,balances:{[unknown]:3000000}})
  const pending=await fast.run()
  assert.equal(pending.holdings.ethereum[unknown],3)
  assert.equal(pending.holdings.ethereum[eur],null)
  assert.equal(pending.nativeDetails.ethereum.discovered[eur].indexUnits,'9000000')
  assert.deepEqual(fast.pages,[])
  assert.deepEqual(fast.batches,[])
  const confirm=evmSession(pending,at+10000,{index,balances:{[eur]:1500000}})
  const verified=await confirm.run()
  assert.deepEqual(verified.holdings.ethereum,{'@native':1,[eur]:1.5})
  assert.deepEqual(confirm.pages,[])
})

test('supplemental discovery stays chain scoped, runs after RPC and cannot replace a confirmed balance',async()=>{
  const known='0x5f7827fdeb7c20b443265fc2f40845b715385ff2'
  const unlisted='0x'+'7'.repeat(40)
  const order=[]
  const h=harness({ethereum,arbitrum:config.arbitrum},e=>{
    if(e.method!=='eth_call')return success(e)
    const {to,data}=e.params[0]
    if(data==='0x313ce567')return {result:'0x'+'6'.padStart(64,'0')}
    order.push(to)
    return {result:'0x'+(to===known?1500000:2000000).toString(16).padStart(64,'0')}
  },{},q=>{
    order.push(q.chain)
    return {items:[known,unlisted].map(address_hash=>({token:{type:'ERC-20',address_hash,symbol:'UNKNOWN'},value:'9000000'}))}
  })
  const scope=permissionScope(h.options.config,'ethereum',ethereum.endpoint,false,false,true,true)
  const approvals={ethereum:{scope,discoverTokens:true,blockscout:true}}
  h.jobs.splice(0,h.jobs.length,...syncPlan(h.options.config,approvals))
  const base=h.options.call
  h.options.call=(op,value)=>{
    if(op!=='evmBalances')return base(op,value)
    const {contracts}=JSON.parse(value)
    return JSON.stringify(batchReply(contracts,c=>c===known?1:0))
  }
  const state=await h.run()
  assert.deepEqual(order,[known,'ethereum',unlisted])
  assert.equal(state.holdings.ethereum[known],1.5)
  assert.equal(state.holdings.ethereum[unlisted],2)
  assert.equal(state.holdings.arbitrum[unlisted],undefined)
})

test('disabled Blockscout stays off if all batch requests fail',async()=>{
  const probes=[]
  const h=harness({ethereum,arbitrum:config.arbitrum},success,{},q=>probes.push(q))
  const base=h.options.call
  h.options.call=(op,value)=>{
    if(op==='evmBalances')throw failure(403)
    return base(op,value)
  }
  await h.run()
  assert.deepEqual(probes,[])
  for(const job of h.jobs){
    assert.match(job.warnings.join(),/批次查詢中斷（HTTP 403）/)
    assert.doesNotMatch(job.warnings.join(),/Blockscout/)
  }
})

test('an unavailable index retains known ERC-20 contracts, verifies their current balance and reports incomplete discovery',async()=>{
  const id='0x5f7827fdeb7c20b443265fc2f40845b715385ff2'
  const prior={holdings:{ethereum:{[id]:1}},nativeDetails:{ethereum:{discovered:{[id]:{symbol:'EURCV',decimals:18,spam:false}}}}}
  const h=harness({ethereum},e=>{
    if(e.method!=='eth_call')return success(e)
    return {result:'0x'+(e.params[0].data==='0x313ce567'?18n:2000000000000000000n).toString(16).padStart(64,'0')}
  },prior,()=>{throw Error('sensitive query')})
  h.jobs[0].blockscout=true
  const state=await h.run()
  assert.equal(state.holdings.ethereum[id],2)
  assert.equal(state.holdings.ethereum['@native'],1)
  assert.equal(h.jobs[0].detected,1)
  assert.match(h.jobs[0].warnings.join(),/Blockscout/)
  assert.doesNotMatch(h.jobs[0].warnings.join(),/sensitive/)
  const sold=await harness({ethereum},success,state).run()
  assert.deepEqual(sold.holdings.ethereum,{'@native':1})
  assert.deepEqual(sold.nativeDetails.ethereum.discovered,{})
})

test('a failed batch cannot disable known reads, trigger per-contract retries or expose server text',async()=>{
  const id='0x5f7827fdeb7c20b443265fc2f40845b715385ff2'
  const h=harness({ethereum},event=>event.method==='eth_call'?
    {result:'0x'+(event.params[0].data==='0x313ce567'?6:1250000).toString(16).padStart(64,'0')}:success(event),
    {holdings:{ethereum:{[id]:2}}},()=>{throw failure(429)})
  h.jobs[0].blockscout=true
  const call=h.options.call,batches=[]
  h.options.call=(op,value)=>{
    if(op!=='evmBalances')return call(op,value)
    batches.push(JSON.parse(value))
    throw Object.assign(Error('private URL'),{status:403})
  }
  const state=await h.run()
  assert.equal(batches.length,1)
  assert.equal(batches[0].owner,eth)
  assert.equal(batches[0].contracts.length,128)
  assert(!batches[0].contracts.includes(id))
  assert.equal(h.events.filter(e=>e.method==='eth_call').length,2)
  assert.equal(state.holdings.ethereum[id],1.25)
  const {recovery}=state.nativeDetails.ethereum
  assert.equal(recovery.checked,0)
  assert.match(recovery.message,/HTTP 403.*HTTP 429/)
  assert.doesNotMatch(recovery.message,/private URL|0x/)
})

test('pausing during a default RPC batch preserves the last completed snapshot',async()=>{
  const prior={dates:{ethereum:42},holdings:{ethereum:{'@native':99}}}
  const h=harness({ethereum},success,prior,()=>{throw failure(429)})
  const call=h.options.call
  h.options.call=(op,value)=>{
    if(op!=='evmBalances')return call(op,value)
    h.controller.abort()
    return '{}'
  }
  const state=await h.run()
  assert.equal(h.jobs[0].phase,'paused')
  assert.deepEqual(state.holdings,prior.holdings)
  assert.deepEqual(state.dates,prior.dates)
})

test('pausing during a page prevents an incomplete balance commit',async()=>{
  const prior={dates:{ethereum:42},holdings:{ethereum:{'@native':99}}}
  const h=harness({ethereum},success,prior,()=>{
    h.controller.abort()
    return {items:[],next_page_params:null}
  })
  h.jobs[0].blockscout=true
  const state=await h.run()
  assert.equal(h.jobs[0].phase,'paused')
  assert.deepEqual(state.holdings,prior.holdings)
  assert.deepEqual(state.dates,prior.dates)
})

test('wrong Ethereum chain or incomplete balanceOf cannot erase a prior EURCV balance',async()=>{
  const eurcv='0x5F7827FDeb7c20b443265Fc2F40845B715385Ff2'
  const cfg={ethereum:{...ethereum,tokens:{[eurcv]:{decimals:18}}}}
  const prior={holdings:{ethereum:{'@native':0,[eurcv]:1.25}},dates:{ethereum:42}}
  for(const wrongChain of [true,false]){
    const h=harness(cfg,e=>{
      if(wrongChain)return {result:'0xa4b1'}
      if(e.method==='eth_call'&&e.params[0].to===eurcv)return {result:'0x0'}
      return success(e)
    },prior)
    const state=await h.run()
    assert.equal(h.jobs[0].phase,'failed')
    assert.deepEqual(state.holdings,prior.holdings)
    assert.equal(state.dates.ethereum,42)
    if(wrongChain){
      assert.deepEqual(h.events.map(e=>e.method),['eth_chainId'])
      assert(!JSON.stringify(h.events).includes(eth))
    }
  }
  const valid=harness(cfg,success,prior)
  const state=await valid.run()
  assert.equal(valid.jobs[0].phase,'done')
  assert.equal(state.holdings.ethereum[eurcv],0)
})

test('per-chain usage follows actual attempts, including Multicall but excluding index lookups',async()=>{
  const calls={ethereum:0,arbitrum:0}
  const h=harness({ethereum,arbitrum:config.arbitrum,solana},success,{},()=>{throw failure(403)})
  h.jobs.find(j=>j.chain==='ethereum').blockscout=true
  const call=h.options.call
  h.options.call=(op,value)=>{
    if(op==='evmBalances'){
      const {chain}=JSON.parse(value)
      calls[chain]++
      if(chain==='ethereum'&&calls[chain]===1)throw failure(413)
    }
    return call(op,value)
  }
  const {rpcUsage}=await h.run()
  for(const job of h.jobs){
    const {chain,usage}=job
    const count=h.events.filter(e=>e.url===job.endpoint).length+(calls[chain]||0)
    assert.deepEqual(usage,rpcUsage[chain])
    assert.equal(usage.requests,count)
    assert.equal(usage.today,count)
    assert.equal(usage.retries,chain==='ethereum'?1:0)
  }
  assert.doesNotMatch(JSON.stringify(rpcUsage),/https|example|0xaaaa|AAAAA/)
})
test('a retry over local midnight keeps run counters and rolls daily totals only for the new day',async()=>{
  const midnight=new Date(2026,6,18).getTime()
  const prev=harness({solana},success,{},undefined,midnight-10000)
  const saved=await prev.run()
  assert.equal(saved.rpcUsage.solana.day,20260717)
  assert.equal(saved.rpcUsage.solana.today,1)
  const next=harness({solana},(e,i)=>{
    if(i===1)throw failure(429,5000)
    return success(e)
  },saved,undefined,midnight-1000)
  const after=await next.run()
  const u=after.rpcUsage.solana
  assert.deepEqual([u.day,u.requests,u.retries,u.today],[20260718,2,1,1])
  const third=harness({solana},success,structuredClone(after),undefined,midnight+10000)
  const again=(await third.run()).rpcUsage.solana
  assert.deepEqual([again.requests,again.retries,again.today],[1,0,2])
})
test('failed requests and pauses count, opening a local gate or cancelling before send does not',async()=>{
  const failed=harness({solana},()=>{throw failure(403)})
  const old=await failed.run()
  assert.equal(failed.jobs[0].phase,'failed')
  assert.equal(old.rpcUsage.solana.today,1)
  const paused=harness({solana},()=>{paused.controller.abort();return {result:{value:10}}},old)
  const saved=await paused.run()
  assert.equal(paused.jobs[0].phase,'paused')
  assert.equal(saved.rpcUsage.solana.today,2)
  assert(!saved.dates.solana)
  const cancelled=harness({solana},success,saved)
  const base=cancelled.options.call
  cancelled.options.call=(op,value)=>{
    if(op==='node'&&value)cancelled.controller.abort()
    return base(op,value)
  }
  assert.deepEqual((await cancelled.run()).rpcUsage,saved.rpcUsage)
  assert.equal(cancelled.jobs[0].usage.requests,0)
})
test('redelivered service uses the newer per-run total without double counting a checkpoint',async()=>{
  const startedAt=1234
  const first=harness({solana},success)
  first.options.startedAt=startedAt
  const saved=await first.run()
  for(const requests of [0,1,3]){
    const resume=harness({solana},success,structuredClone(saved))
    resume.options.startedAt=startedAt
    resume.jobs[0].usage={...saved.rpcUsage.solana,requests,today:requests}
    const usage=(await resume.run()).rpcUsage.solana
    assert.equal(usage.requests,Math.max(1,requests)+1)
    assert.equal(usage.today,usage.requests)
  }
})

test('six chains share the native gate without losing writes and retry both GET and POST',async()=>{
  const seen=new Set()
  const h=harness(config,event=>{
    const host=new URL(event.url).hostname
    if(!seen.has(host)){
      seen.add(host)
      if(host==='sol.test')throw failure(429)
      if(host==='osmo.test')return {code:429}
      if(host==='eth.test')return {error:{code:-32005,message:'rate limit exceeded'}}
    }
    return success(event)
  })
  const state=await h.run()
  assert.deepEqual(Object.keys(state.holdings).sort(),Object.keys(config).sort())
  assert.deepEqual(Object.keys(state.dates).sort(),Object.keys(config).sort())
  assert(h.jobs.every(j=>j.phase==='done'))
  for(const job of h.jobs){
    const count=h.events.filter(e=>e.method!=='orders'&&e.url.startsWith(job.endpoint)).length
    const batches=job.discoverTokens?Math.ceil([...marketContracts(job.chain)].length/128):0
    assert.equal(state.rpcUsage[job.chain].requests,count+batches)
    const usage=state.rpcUsage[job.chain]
    assert.equal(usage[job.discoverTokens?'WSS':'HTTPS'],usage.requests)
    assert(!usage.fallback&&!usage.socketIssue)
    assert.equal(state.rpcUsage[job.chain].retries,['solana','ethereum','osmosis'].includes(job.chain)?1:0)
  }
  assert.deepEqual(h.waits.map(w=>w.chain).sort(),['ethereum','osmosis','solana'])
  for(const host of ['sol.test','osmo.test','eth.test']){
    const [first,second]=h.events.filter(e=>new URL(e.url).hostname===host)
    assert.equal(first.url,second.url)
    assert.equal(first.body,second.body)
  }
})

test('one throttled origin yields to another and obeys Retry-After before retrying the exact request',async()=>{
  let release
  const h=harness({solana,ethereum},(event,index)=>{
    if(index===1)throw failure(429,10000)
    return success(event)
  })
  const pause=h.options.timing.pause
  h.options.timing.pause=ms=>ms<1000?pause(ms):new Promise(resolve=>{release=()=>resolve(pause(ms))})
  // The scan scope is computed asynchronously. Observe the actual chain
  // completion rather than assuming it arrives within N event-loop turns.
  const ethDone=Promise.withResolvers(),report=h.options.report
  h.options.report=job=>{
    report(job)
    if(job.chain==='ethereum'&&job.phase!=='balances')ethDone.resolve()
  }
  const finished=h.run()
  await ethDone.promise
  assert.equal(h.jobs[1].phase,'done')
  assert.deepEqual(h.events.map(e=>e.method),['getBalance','eth_chainId','eth_getBalance'])
  assert.equal(h.jobs[0].wait.status,429)
  release()
  const state=await finished
  assert(h.events[3].at-h.events[0].at>=10000)
  assert.equal(h.events[3].body,h.events[0].body)
  assert.equal(state.holdings.solana['@native'],1)
})

test('single-node 429 keeps the previous balance, retries without a ceiling and can be paused',async()=>{
  let limited=true
  const h=harness({solana,ethereum},event=>{
    if(limited&&event.method==='getBalance')return {error:{code:429,message:'do not expose secret'}}
    return success(event)
  },{holdings:{solana:{'@native':17}},dates:{solana:8}})
  // Keep simulated Ethereum batch delays out of the shared clock for this retry test.
  h.jobs.find(j=>j.chain==='ethereum').discoverTokens=false
  const report=h.options.report
  h.options.report=job=>{
    report(job)
    if(h.waits.length===8)h.controller.abort()
  }
  const first=await h.run()
  assert.equal(h.jobs[0].phase,'paused')
  assert.equal(h.jobs[0].issueCount,8)
  assert.equal(h.jobs[0].events[0].count,8)
  assert(!JSON.stringify(h.jobs[0].events).includes('secret'))
  assert.deepEqual(h.waits.map(w=>w.until-w.at),[2000,4000,8000,16000,32000,60000,60000,60000])
  assert.deepEqual(first.holdings.solana,{'@native':17})
  assert.equal(first.dates.solana,8)
  assert.equal(first.holdings.ethereum['@native'],1)
  limited=false
  h.options.signal=new AbortController().signal
  h.options.report=report
  const next=await h.run()
  assert.equal(next.holdings.solana['@native'],1)
  assert.equal(h.events.filter(e=>e.method==='eth_getBalance').length,1)
  assert.equal(h.events.at(-1).at,first.cooldowns['https://sol.test'].until)
})

test('a single host retains long Retry-After across restarts and paths, then wakes automatically',async()=>{
  const cfg={ethereum,arbitrum:{...ethereum,endpoint:'https://eth.test/different'}}
  const h=harness(cfg,()=>{throw failure(429,90000)})
  h.options.timing.pause=async()=>h.controller.abort()
  const snapshot=await h.run()
  assert.equal(h.events.length,1)
  assert.equal(snapshot.cooldowns['https://eth.test'].until,190000)
  const again=harness(cfg,success,snapshot)
  await again.run()
  assert.equal(again.events.length,4)
  assert.equal(again.events[0].at,190000)
  assert(again.jobs.every(job=>job.phase==='done'))
})

test('nested quota codes trigger rotation without leaking error messages',async()=>{
  const errors=[{error:{data:{statusCode:429}}},{error:{code:-32429}},{status:429},
    {error:{data:{message:'rate_limited PRIVATE'}}},{error:{message:'quota exceeded'}}]
  const h=harness({solana,solanaNodes:backups},(e,i)=>errors[i-1]||success(e))
  await h.run()
  assert.deepEqual(h.events.map(e=>e.url),[solana.endpoint,...backups,solana.endpoint,...backups])
  assert(h.jobs[0].events.every(e=>e.code===429&&e.kind==='quota'))
  assert(!JSON.stringify(h.jobs[0]).includes('PRIVATE'))
})

test('transient HTTP and socket errors retry; permission errors and malformed payloads do not',async()=>{
  for(const status of [-1,408,500,502,503,504]){
    const h=harness({solana},(event,count)=>{
      if(count===1)throw failure(status)
      return success(event)
    })
    await h.run()
    assert.equal(h.events.length,2)
    assert.equal(h.jobs[0].phase,'done')
  }
  for(const status of [400,401,403,404,0]){
    const h=harness({solana},()=>{
      if(status)throw failure(status)
      return {error:{code:-32602,message:'invalid parameters'}}
    })
    await h.run()
    assert.equal(h.events.length,1)
    assert.equal(h.jobs[0].phase,'failed')
  }
})

test('Solana pacing covers all owners and stake errors cannot wipe the prior whole balance',async()=>{
  const cfg={solana:{addresses:[owner,bob]},include_spl:true,include_sol_stake:true}
  const h=harness(cfg,event=>{
    if(event.method==='getProgramAccounts')throw failure(429)
    return success(event)
  },{holdings:{solana:{'@native':200}}})
  h.jobs[0].tx=false
  h.options.report=job=>{if(job.wait?.retry===5)h.controller.abort()}
  const state=await h.run()
  assert.equal(h.jobs[0].phase,'paused')
  assert.equal(state.holdings.solana['@native'],200)
  assert.equal(h.events[6].method,'getProgramAccounts')
  for(let i=1;i<h.events.length;i++)assert(h.events[i].at-h.events[i-1].at>=350)
})

test('a Solana detail survives repeated 429s without restarting successful work',async()=>{
  const first='C'.repeat(88),last='D'.repeat(88),mint='E'.repeat(44)
  let attempts=0
  const h=harness({solana,include_spl:true},event=>{
    if(event.method==='getSignaturesForAddress'){
      return {result:event.params[1].until?[]:[{signature:first,slot:2},{signature:last,slot:1}]}
    }
    if(event.method!=='getTransaction')return success(event)
    const signature=event.params[0]
    if(signature===last&&++attempts<=9){
      if(attempts===1)throw failure(429,155000)
      if(attempts%2===0)return {error:{code:-32005,message:'rate limit exceeded'}}
      throw failure(429)
    }
    return {result:{transaction:{signatures:[signature]},blockTime:1700000000,
      meta:{err:null,preTokenBalances:[],postTokenBalances:[{owner,mint,accountIndex:1,uiTokenAmount:{amount:'1',decimals:0}}]}}}
  })
  const wait=h.options.timing.pause,delays=[]
  h.options.timing.pause=async ms=>{
    if(h.jobs[0].wait){
      delays.push(ms)
      const checkpoint=h.options.current()
      assert.deepEqual(checkpoint.rows.map(r=>r.signature),[first])
      assert.equal(checkpoint.sync[owner].pending[0].signature,last)
    }
    await wait(ms)
  }
  const final=await h.run()
  assert.equal(attempts,10)
  assert.deepEqual(delays,[60000,60000,35000,4000,8000,16000,32000,60000,60000,60000,60000])
  assert(h.waits.every(w=>w.continuous))
  assert.equal(h.jobs[0].phase,'done')
  assert(final.sync[owner].complete)
  assert.equal(final.rows.length,2)
  assert.equal(h.events.filter(e=>e.method==='getBalance').length,1)
  assert.equal(h.events.filter(e=>e.method==='getSignaturesForAddress').length,1)
  assert.equal(h.events.filter(e=>e.method==='getTransaction'&&e.params[0]===first).length,1)
  assert.equal(new Set(h.events.filter(e=>e.params[0]===last).map(e=>e.body)).size,1)
})

test('SPL sync drains more than 40 details and multiple pages without rescanning the head',async()=>{
  const list=Array.from({length:213},(_,i)=>({signature:'A'.repeat(84)+String(i+1000).replaceAll('0','B'),slot:1000-i}))
  const details=new Set()
  let limited=0,heads=0,prereqs=0
  const h=harness({solana,ethereum,include_spl:true},event=>{
    if(event.method==='getBalance'&&++prereqs<=4)throw failure(429)
    if(event.method==='getSignaturesForAddress'){
      const {before,limit}=event.params[1]
      if(!before)heads++
      if(before===list[99].signature&&++limited<=6)throw failure(429)
      const pos=before?list.findIndex(x=>x.signature===before)+1:0
      return {result:list.slice(pos,pos+limit)}
    }
    if(event.method!=='getTransaction')return success(event)
    const sig=event.params[0]
    assert(!details.has(sig))
    details.add(sig)
    return {result:{transaction:{signatures:[sig]},blockTime:1700000000,
      meta:{err:null,preTokenBalances:[],postTokenBalances:[]}}}
  })
  const meters=[]
  h.options.report=j=>{if(j.progress?.stage==='transactions')meters.push({...j.progress})}
  const final=await h.run()
  assert(meters.some(m=>m.current===40&&m.total===100&&m.more))
  assert(meters.some(m=>m.current>100&&m.total===200&&m.more))
  assert.deepEqual(meters.at(-1),{stage:'transactions',current:213,total:213,more:false})
  assert(meters.every((m,i)=>m.current<=m.total&&(!i||m.current>=meters[i-1].current)))
  assert.equal(h.jobs[0].added,0)
  assert.equal(heads,1)
  assert.equal(limited,7)
  assert.equal(prereqs,5)
  assert.equal(details.size,213)
  assert.equal(final.sync[owner].checked.length,213)
  assert.equal(final.sync[owner].complete,true)
  assert.equal(final.sync[owner].pending.length,0)
  assert(h.jobs.every(j=>j.phase==='done'))
  assert.equal(h.events.filter(e=>e.method==='eth_getBalance').length,1)
})

test('manual pause interrupts unlimited 429, even with a long cooldown saved in the vault',async()=>{
  const h=harness({solana,include_spl:true},success,{cooldowns:{'https://sol.test':{status:429,until:Date.now()+850000}}})
  h.options.timing={}
  h.options.report=job=>{if(job.wait?.continuous)setTimeout(()=>h.controller.abort(),5)}
  await h.run()
  assert.equal(h.jobs[0].phase,'paused')
  assert.equal(h.events.length,0)
})

test('a temporary network outage after quota failover never spends a finite retry budget',async()=>{
  const h=harness({solana,include_spl:true},(e,i)=>{
    if(i<=6)throw failure(429)
    if(i<=13)throw failure(503)
    if(e.method==='getSignaturesForAddress')return {result:[]}
    return success(e)
  })
  await h.run()
  assert.equal(h.jobs[0].phase,'done')
  assert.equal(h.jobs[0].issueCount,13)
  assert.deepEqual(h.jobs[0].events.map(e=>e.code),[429,503])
})

test('pause interrupts a live retry timer and leaves no further request scheduled',async()=>{
  const h=harness({solana},()=>{throw failure(429,30000)})
  h.options.timing={}
  h.options.report=job=>{if(job.wait)setTimeout(()=>h.controller.abort(),5)}
  await h.run()
  assert.equal(h.jobs[0].phase,'paused')
  assert.equal(h.events.length,1)
})

test('rate policy cannot send to a different origin',async()=>{
  let sent=false
  const request=nodeRequests({endpoint:ethereum.endpoint,send:()=>{sent=true}})
  await assert.rejects(request('https://other.test/'),/授權/)
  assert.equal(sent,false)
})

const backups=['https://second.test/rpc?key=second','https://third.test/api?key=third']
test('all healthy Solana reads stay on the primary, including transaction details',async()=>{
  const cfg={solana,include_spl:true,solanaNodes:backups}
  const h=harness(cfg,event=>{
    if(event.method==='getSignaturesForAddress')return {result:[{signature:'Z'.repeat(88)}]}
    if(event.method==='getTransaction')return {result:{transaction:{signatures:event.params.slice(0,1)},meta:{err:null,preTokenBalances:[],postTokenBalances:[]}}}
    return success(event)
  })
  await h.run()
  assert.equal(h.jobs[0].phase,'done')
  assert.equal(h.events.length,5)
  assert(h.events.every(e=>e.url===solana.endpoint))
})

test('429 switches in order, retries exactly the failed request and sticks to the healthy node',async()=>{
  const h=harness({solana,include_spl:true,solanaNodes:backups},(event,i)=>{
    if(i===2)return {error:{code:429}}
    if(i===4)throw failure(429,90000)
    if(event.method==='getSignaturesForAddress')return {result:[]}
    return success(event)
  })
  const final=await h.run()
  assert(final.sync[owner].complete)
  assert.deepEqual(h.events.map(e=>e.url),[solana.endpoint,solana.endpoint,backups[0],backups[0],backups[1],backups[1]])
  assert.equal(h.events[1].body,h.events[2].body)
  assert.equal(h.events[3].body,h.events[4].body)
  assert.equal(h.waits.length,0)
  assert.equal(h.jobs[0].activeHost,'third.test')
  assert(!h.jobs[0].activeHost.includes('key='))
})

test('all throttled nodes wait only until the first eligible provider becomes available',async()=>{
  const h=harness({solana,include_spl:true,solanaNodes:backups},(event,i)=>{
    if(i<=3)throw failure(429,[180000,75000,95000][i-1])
    if(event.method==='getSignaturesForAddress')return {result:[]}
    return success(event)
  })
  await h.run()
  assert.equal(h.jobs[0].phase,'done')
  assert.equal(h.waits.length,1)
  assert.deepEqual(h.events.slice(0,4).map(e=>e.url),[solana.endpoint,...backups,backups[0]])
  assert.equal(h.events[3].at,175000)
  assert(h.events.slice(3).every(e=>e.url===backups[0]))
  assert.equal(new Set(h.events.slice(0,4).map(e=>e.body)).size,1)
})

test('only approved Solana backup hosts receive failed balance queries and URL changes revoke consent',async()=>{
  const cfg={solana,ethereum,include_spl:true,solanaNodes:backups}
  const saved={solana:{scope:permissionScope(cfg,'solana',solana.endpoint,true),tx:true}}
  assert(syncPlan(cfg,saved)[0].remembered)
  for(const solanaNodes of [[...backups].reverse(),[backups[0]+'2'],[]]){
    assert.equal(syncPlan({...cfg,solanaNodes},saved)[0].remembered,false)
  }
  for(const bad of ['http://other.test','https://sol.test/different','https://user:key@other.test/','https://a.test/#key']){
    assert.throws(()=>syncPlan({...cfg,solanaNodes:[bad]}))
  }
  const h=harness(cfg,e=>{
    if(e.url===solana.endpoint)throw failure(503)
    if(e.method==='getSignaturesForAddress')return {result:[]}
    return success(e)
  })
  await h.run()
  assert.equal(h.events.filter(e=>e.method==='eth_getBalance').length,1)
  assert(h.events.every(e=>e.method.startsWith('eth_')?e.url===ethereum.endpoint:e.url!==ethereum.endpoint))
  assert(h.events.some(e=>e.url===backups[0]))
  assert(h.jobs.every(j=>j.phase==='done'))
  const mismatch=harness({solana,include_spl:true,solanaNodes:backups},success)
  mismatch.jobs[0].backups=['https://new.test/']
  await mismatch.run()
  assert.equal(mismatch.events.length,0)
  assert.equal(mismatch.jobs[0].phase,'failed')
})

test('many HTTP and JSON 429s keep rotating the very same detail, including full wraps',async()=>{
  const sig='C'.repeat(88)
  let n=0
  const h=harness({solana,include_spl:true,solanaNodes:backups},event=>{
    if(event.method==='getSignaturesForAddress')return {result:[{signature:sig}]}
    if(event.method!=='getTransaction')return success(event)
    if(++n<=15){
      if(n%2)return {error:{code:-32005,message:'Too many requests'}}
      throw failure(429)
    }
    return {result:{transaction:{signatures:[sig]},meta:{err:null,preTokenBalances:[],postTokenBalances:[]}}}
  })
  const snapshots=[]
  h.options.report=job=>{if(job.wait)snapshots.push([job.nodeIndex,job.progress.current,job.progress.total])}
  const state=await h.run()
  const reads=h.events.filter(e=>e.method==='getTransaction')
  assert.equal(reads.length,16)
  assert.equal(new Set(reads.map(e=>e.body)).size,1)
  assert.deepEqual(reads.map(e=>e.url),Array(5).fill([solana.endpoint,...backups]).flat().concat(solana.endpoint))
  assert.deepEqual(reads.slice(0,4).map(e=>e.at-reads[0].at),[0,0,0,2000])
  assert.deepEqual(snapshots,Array(5).fill([0,0,1]))
  assert.deepEqual(state.sync[owner].checked,[sig])
  assert.equal(h.jobs[0].phase,'done')
  assert.equal(h.jobs[0].progress.current,1)
  assert.equal(h.jobs[0].added,0)
})

test('balance-only approved ring keeps going beyond the old retry and wait limits',async()=>{
  const h=harness({solana,solanaNodes:backups},(event,i)=>{
    if(i<8)throw failure(429,75000)
    return success(event)
  })
  await h.run()
  assert.equal(h.jobs[0].phase,'done')
  assert.deepEqual(h.events.map(e=>e.url),[solana.endpoint,...backups,solana.endpoint,...backups,solana.endpoint,backups[0]])
  assert.equal(h.events.at(-1).at,250000)
  assert(h.waits.every(w=>w.continuous))
})

test('cached throttles are skipped, and pausing during a wrapped cooldown cancels the ring',async()=>{
  const cfg={solana,solanaNodes:backups}
  const h=harness(cfg,()=>{throw failure(429,25000)},
    {cooldowns:{'https://sol.test':{status:429,until:125000}}})
  h.options.timing.pause=async()=>h.controller.abort()
  await h.run()
  assert.deepEqual(h.events.map(e=>e.url),backups)
  assert.equal(h.jobs[0].phase,'paused')
  assert.equal(h.jobs[0].nodeIndex,0)
})

test('per-chain meters count validated balance operations, not pages or retries',async()=>{
  const cfg={...config,ethereum:{...ethereum,addresses:[eth,eth.toUpperCase().replace('0X','0x')],tokens:{[eth]:{decimals:18}}},
    include_spl:true,include_sol_stake:true}
  let bank=0
  const h=harness(cfg,event=>{
    if(event.url.includes('osmo.test/cosmos/bank/')){
      if(++bank===1)throw failure(503)
      if(bank===2)return {balances:[],pagination:{next_key:'AAAA'}}
    }
    if(event.method==='getProgramAccounts')return {result:[]}
    if(event.method==='eth_call')return {result:'0x'+'1'.padStart(64,'0')}
    return success(event)
  })
  h.jobs[0].tx=false
  for(const job of h.jobs)if(job.discoverTokens)job.discoverTokens=false
  const values={}
  h.options.report=job=>{
    const {current,total}=job.progress
    const seen=values[job.chain]??=new Set()
    seen.add(current+'/'+total)
  }
  await h.run()
  assert.equal(bank,3)
  assert(h.jobs.every(j=>j.phase==='done'))
  for(const [key,total] of Object.entries({solana:5,ethereum:3,arbitrum:2,tia:4,sei:4,osmosis:5})){
    assert.deepEqual([...values[key]],Array.from({length:total+1},(_,i)=>i+'/'+total))
  }
})

test('multiple owners retain missing details in the meter and do not count cached or duplicate reads',async()=>{
  const a='A'.repeat(88),b='B'.repeat(88),c='C'.repeat(88),d='D'.repeat(88)
  const h=harness({solana:{...solana,addresses:[owner,bob]},include_spl:true},event=>{
    if(event.method==='getSignaturesForAddress')return {result:(event.params[0]===owner?[a,a,b,c]:[d]).map(signature=>({signature}))}
    if(event.method==='getTransaction'){
      const sig=event.params[0]
      if(sig===b)return {result:null}
      return {result:{transaction:{signatures:[sig]},meta:{err:null,preTokenBalances:[],postTokenBalances:[]}}}
    }
    return success(event)
  },{sync:{[owner]:{checked:[c]}}})
  const meters=[]
  h.options.report=job=>{
    if(job.progress?.stage==='transactions')meters.push({...job.progress})
    if(job.wait?.status==='details')h.controller.abort()
  }
  const state=await h.run()
  assert(meters.some(p=>p.current===1&&p.total===2&&p.more))
  assert.deepEqual(meters.at(-1),{stage:'transactions',current:2,total:3,more:false})
  assert.equal(state.sync[owner].pending[0].signature,b)
  assert.equal(h.jobs[0].pending,1)
  assert.equal(h.jobs[0].phase,'paused')
  assert.equal(h.events.filter(e=>e.method==='getTransaction').length,3)
})

test('10 second Retry-After on default primary switches immediately and verifies backup without any address',async()=>{
  const {withNodes,mainnet,mainnetGenesis}=await import('../app/src/main/assets/solana-directory.js')
  const backup='https://backup.provider.org/'
  const cfg=withNodes({solana:{addresses:[owner]},include_spl:true},{solanaDirectory:[mainnet,backup]})
  const sig='H'.repeat(88)
  const h=harness(cfg,event=>{
    if(event.method==='getSignaturesForAddress')return {result:[{signature:sig}]}
    if(event.method==='getGenesisHash')return {id:0,result:mainnetGenesis}
    if(event.method==='getTransaction'){
      if(event.url===mainnet)throw failure(429,10000)
      return {result:{transaction:{signatures:[sig]},meta:{err:null,preTokenBalances:[],postTokenBalances:[]}}}
    }
    return success(event)
  })
  const final=await h.run()
  assert.equal(final.rpcUsage.solana.requests,h.events.length)
  assert.equal(final.rpcUsage.solana.retries,1)
  const [first,proof,last]=h.events.slice(-3)
  assert.equal(first.url,mainnet)
  assert.equal(proof.url,backup)
  assert.equal(proof.at,first.at)
  assert.deepEqual(proof.params,[])
  assert.equal(proof.method,'getGenesisHash')
  assert.equal(last.url,backup)
  assert(last.at-first.at<1000)
  assert.equal(last.body,first.body)
  assert.equal(h.waits.length,0)
  assert(final.sync[owner].complete)
  assert.equal(h.jobs[0].switches,1)
})

test('wrong network, unreachable, blocked, or rate-limited backups never receive addresses',async()=>{
  const {withNodes,mainnet,mainnetGenesis}=await import('../app/src/main/assets/solana-directory.js')
  const list=['wrong','offline','denied','quota','ok'].map(s=>'https://'+s+'.provider.org/')
  const cfg=withNodes({solana:{addresses:[owner,bob]}},{solanaDirectory:list})
  const h=harness(cfg,event=>{
    if(event.url===mainnet)throw failure(429,10000)
    if(event.method==='getGenesisHash'){
      if(event.url===list[0])return {id:0,result:'devnet'}
      if(event.url===list[1])throw failure(-1)
      if(event.url===list[2])throw failure(403)
      if(event.url===list[3])return {error:{code:429}}
      return {id:0,result:mainnetGenesis}
    }
    return success(event)
  })
  await h.run()
  assert.equal(h.jobs[0].phase,'done')
  assert.equal(h.jobs[0].unavailable,2)
  assert.deepEqual(h.events.filter(e=>e.method==='getGenesisHash').map(e=>e.url),list)
  assert.deepEqual(h.events.filter(e=>e.method==='getBalance').map(e=>e.url),[mainnet,list[4],list[4]])
  assert(h.events.filter(e=>e.method==='getGenesisHash').every(e=>e.params.length===0))
  assert.equal(h.waits.length,0)
})

test('when all discovered backups fail verification resume on the cooled primary, with no invalid RPCs',async()=>{
  const {withNodes,mainnet}=await import('../app/src/main/assets/solana-directory.js')
  const cfg=withNodes({solana:{addresses:[owner]}},{solanaDirectory:['https://bad.provider.org/']})
  const h=harness(cfg,(event,index)=>{
    if(index===1)throw failure(429,10000)
    if(event.method==='getGenesisHash')return {error:{code:-32601}}
    return success(event)
  })
  await h.run()
  assert.equal(h.jobs[0].phase,'done')
  assert.deepEqual(h.events.map(e=>e.method),['getBalance','getGenesisHash','getBalance'])
  assert.equal(h.events[2].url,mainnet)
  assert.equal(h.events[2].at-h.events[0].at,10000)
})

test('a 429 followed by PublicNode history refusal replays the exact same page on the next verified node',async()=>{
  const {withNodes,mainnet,mainnetGenesis}=await import('../app/src/main/assets/solana-directory.js')
  const publicNode='https://solana-rpc.publicnode.com/'
  const next='https://other.provider.org/'
  const cfg=withNodes({solana:{addresses:[owner]},include_spl:true},{solanaDirectory:[mainnet,publicNode,next]})
  const head='M'.repeat(88), before='B'.repeat(88), until='A'.repeat(88), sig='Y'.repeat(88)
  const prior={cursors:{[owner]:{head,ranges:[{before,until}]}},checked:[head],complete:false}
  const h=harness(cfg,event=>{
    if(event.method==='getGenesisHash')return {id:0,result:mainnetGenesis}
    if(event.method==='getSignaturesForAddress'){
      if(!event.params[1].before)return {result:[]}
      if(event.url===mainnet)throw failure(429,10000)
      if(event.url===publicNode)return {id:event.id,error:{code:-32011,message:'PRIVATE_NODE_DATA'}}
      return {result:[{signature:sig}]}
    }
    if(event.method==='getTransaction')return {result:{transaction:{signatures:[sig]},meta:{err:null,preTokenBalances:[],postTokenBalances:[]}}}
    return success(event)
  },{sync:{[owner]:prior}})
  const final=await h.run()
  assert.equal(h.jobs[0].phase,'done')
  const pages=h.events.filter(e=>e.method==='getSignaturesForAddress')
  assert.deepEqual(pages.map(e=>e.url),[mainnet,mainnet,publicNode,next])
  assert.equal(new Set(pages.slice(1).map(e=>e.body)).size,1)
  assert.equal(pages[1].params[1].before,before)
  assert.equal(pages[1].params[1].until,until)
  assert.deepEqual(h.events.filter(e=>e.method==='getGenesisHash').map(e=>[e.url,e.params]),[[publicNode,[]],[next,[]]])
  assert.equal(h.events.filter(e=>e.method==='getBalance').length,1)
  assert.equal(h.events.filter(e=>e.method==='getTransaction').length,1)
  assert.equal(h.events.at(-1).url,next)
  assert.equal(h.waits.length,0)
  assert.equal(h.jobs[0].switches,2)
  assert.equal(h.jobs[0].pageRetries,1)
  assert(!JSON.stringify(h.jobs).includes('PRIVATE_NODE_DATA'))
  assert(final.sync[owner].complete)
  assert.deepEqual(final.sync[owner].cursors[owner],{head,ranges:[]})
  assert.deepEqual(final.sync[owner].checked,[head,sig])
})

test('temporary failures round-trip the same signature page until recovery, with no retry ceiling or tight loop',async()=>{
  let attempts=0
  const h=harness({solana,include_spl:true,solanaNodes:backups},event=>{
    if(event.method!=='getSignaturesForAddress')return success(event)
    if(++attempts>21)throw Error('too many calls')
    if(attempts===21)return {result:[]}
    return {id:event.id,error:{code:-32004}}
  })
  const final=await h.run()
  const pages=h.events.filter(e=>e.method==='getSignaturesForAddress')
  assert.equal(attempts,21)
  assert.equal(new Set(pages.map(e=>e.body)).size,1)
  for(const [i,e] of pages.entries())assert.equal(e.url,[solana.endpoint,...backups][i%3])
  assert.deepEqual(h.waits.map(w=>w.until-w.at),[2000,4000,8000,16000,32000,60000])
  assert(h.waits.every(w=>w.status==='history'&&w.continuous))
  assert.equal(h.jobs[0].phase,'done')
  assert.equal(h.jobs[0].pageRetries,20)
  assert(final.sync[owner].complete)
})

test('failed signature envelopes and temporary transport failures do not turn into empty pages',async()=>{
  for(const bad of [{id:-1,result:[]},{result:null},{result:{}},{},null,new SyntaxError('not JSON'),
    failure(-1),failure(503,60000),failure(403)]){
    const h=harness({solana,include_spl:true,solanaNodes:backups},event=>{
      if(event.method!=='getSignaturesForAddress')return success(event)
      if(event.url===solana.endpoint){
        if(bad instanceof Error)throw bad
        return bad
      }
      return {result:[]}
    })
    const final=await h.run()
    const pages=h.events.filter(e=>e.method==='getSignaturesForAddress')
    assert.deepEqual(pages.map(e=>e.url),[solana.endpoint,backups[0]])
    assert.equal(pages[0].body,pages[1].body)
    assert.equal(h.waits.length,0)
    assert(final.sync[owner].complete)
    if(bad?.retryAfterMs)assert.equal(final.cooldowns['https://sol.test'].until,pages[0].at+60000)
  }
})

test('unavailable history backup waits for the primary quota instead of probing a denied host again',async()=>{
  let n=0
  const h=harness({solana,include_spl:true,solanaNodes:backups},event=>{
    if(event.method!=='getSignaturesForAddress')return success(event)
    if(++n===1)throw failure(429,10000)
    if(event.url===backups[0])return {error:{code:-32601}}
    if(event.url===backups[1])throw failure(401)
    return {result:[]}
  })
  const final=await h.run()
  const pages=h.events.filter(e=>e.method==='getSignaturesForAddress')
  assert.deepEqual(pages.map(e=>e.url),[solana.endpoint,...backups,solana.endpoint])
  assert.equal(pages[3].at-pages[0].at,10000)
  assert.equal(h.waits.length,1)
  assert.equal(h.waits[0].status,429)
  assert(final.sync[owner].complete)
})

test('pause a retry with no backup, then resume the unchanged saved range without reloading balances',async()=>{
  const head='Z'.repeat(88), before='B'.repeat(88), until='A'.repeat(88)
  const data={cursors:{[owner]:{head,ranges:[{before,until}]}},checked:[head],complete:false}
  let failing=true
  const h=harness({solana,include_spl:true},event=>{
    if(event.method!=='getSignaturesForAddress')return success(event)
    if(event.params[1].before&&failing)return {error:{code:-32005}}
    return {result:[]}
  },{sync:{[owner]:data}})
  h.options.report=job=>{if(job.wait?.status==='history')h.controller.abort()}
  const partial=await h.run()
  assert.equal(h.jobs[0].phase,'paused')
  assert.deepEqual(partial.sync[owner],data)
  assert.equal(h.events.filter(e=>e.method==='getSignaturesForAddress').length,2)
  h.options.signal=new AbortController().signal
  failing=false
  const final=await h.run()
  assert.equal(h.jobs[0].phase,'done')
  assert.equal(h.events.filter(e=>e.method==='getBalance').length,1)
  const pages=h.events.filter(e=>e.method==='getSignaturesForAddress'&&e.params[1].before)
  assert.equal(pages.length,2)
  assert.deepEqual(pages[0].params,pages[1].params)
  assert.equal(final.sync[owner].complete,true)
  assert.deepEqual(final.sync[owner].cursors[owner],{head,ranges:[]})
})

test('invalid signature rows and denied providers never advance or erase history',async()=>{
  const prior={cursors:{[owner]:{head:'X'.repeat(88),ranges:[]}},complete:false}
  for(const denied of [false,true]){
    const h=harness({solana,include_spl:true,solanaNodes:backups},event=>{
      if(event.method!=='getSignaturesForAddress')return success(event)
      if(denied)throw failure(403)
      return {result:[{signature:'malformed'}]}
    },{sync:{[owner]:prior}})
    const final=await h.run()
    assert.equal(h.jobs[0].phase,'failed')
    assert.match(h.jobs[0].error.message,denied?/檢查權限/:/游標有誤/)
    assert.equal(h.events.filter(e=>e.method==='getSignaturesForAddress').length,denied?3:1)
    assert.deepEqual(final.sync[owner],prior)
  }
})

test('backup consent from a quota-only version cannot silently authorize history failover',()=>{
  const cfg={solana,include_spl:true,solanaNodes:backups}
  const prev=JSON.stringify(['solana',solana.endpoint,[owner],[],true,false,backups])
  for(const tx of [true,false]){
    const saved={solana:{scope:prev,tx}}
    assert.equal(syncPlan(cfg,saved)[0].remembered,false)
    saved.solana.scope=permissionScope(cfg,'solana',solana.endpoint,tx)
    assert.equal(syncPlan(cfg,saved)[0].remembered,true)
  }
})

test('a pending v1 transaction from an older build is recovered once without reloading checked details',async()=>{
  const signature='V'.repeat(88),cached='H'.repeat(88),mint='M'.repeat(44)
  const cfg={solana,include_spl:true}
  const initial={sync:{[owner]:{checked:[cached],pending:[{signature,slot:91,retry:true}],
    cursors:{[owner]:{head:cached,ranges:[]}},complete:false}}}
  const h=harness(cfg,e=>{
    if(e.method==='getSignaturesForAddress'){
      assert.equal(e.params[1].until,cached)
      return {result:[]}
    }
    if(e.method!=='getTransaction')return success(e)
    assert.equal(e.params[0],signature)
    assert.equal(e.params[1].commitment,'finalized')
    if(e.params[1].maxSupportedTransactionVersion!==1)return {error:{code:-32015}}
    const token=amount=>({owner,mint,accountIndex:3,uiTokenAmount:{amount,decimals:3}})
    return {result:{version:1,slot:91,blockTime:1700000000,transaction:{signatures:[signature]},
      meta:{err:null,preTokenBalances:[token('1200')],postTokenBalances:[token('1950')]}}}
  },initial)
  const first=await h.run()
  assert.equal(h.jobs[0].phase,'done')
  assert.equal(first.rows[0].deltas[mint],.75)
  assert.equal(first.sync[owner].complete,true)
  assert.deepEqual(first.sync[owner].pending,[])
  assert.deepEqual(first.sync[owner].checked,[cached])
  h.options.jobs=syncPlan(cfg)
  assert.deepEqual((await h.run()).rows,first.rows)
  assert.equal(h.events.filter(e=>e.method==='getTransaction').length,1)
})

test('version mismatch, missing history, timeout and quota cycle through approved providers before raw v1 succeeds',async()=>{
  const signature='S'.repeat(88),mint='M'.repeat(44)
  const servers=[solana.endpoint,...backups,'https://fourth.test/']
  const probes=[]
  const h=harness({solana,include_spl:true,solanaNodes:servers.slice(1)},e=>{
    if(e.method==='getSignaturesForAddress')return {result:[{signature,slot:81}]}
    if(e.method!=='getTransaction')return success(e)
    const [sig,options]=e.params
    assert.equal(sig,signature)
    assert.equal(options.maxSupportedTransactionVersion,1)
    assert.equal(options.commitment,'finalized')
    probes.push([e.url,options.encoding])
    if(probes.length===1)return {id:e.id,error:{code:-32015,message:'PRIVATE'}}
    if(probes.length===2)return {result:null}
    if(probes.length===3)throw failure(-1)
    if(probes.length===4)throw failure(429,60000)
    return {id:e.id,result:{version:1,slot:81,blockTime:1700000000,transaction:{signatures:[sig]},
      meta:{err:null,preTokenBalances:[],postTokenBalances:[{owner,mint,uiTokenAmount:{amount:'17',decimals:1}}]}}}
  })
  const final=await h.run()
  assert.deepEqual(probes,[...servers,servers[0]].map((url,i)=>[url,i?'json':'jsonParsed']))
  assert.equal(h.jobs[0].phase,'done')
  assert.equal(final.rows.length,1)
  assert.equal(final.rows[0].deltas[mint],1.7)
  assert(final.sync[owner].complete)
  assert(!JSON.stringify(h.jobs[0].events).includes('PRIVATE'))
  assert.deepEqual(h.jobs[0].events.map(e=>e.kind),['rpc','missing','offline','quota'])
})

test('a v0 compatibility probe for invalid params stays with that provider even on HTTP 429',async()=>{
  const signature='S'.repeat(88),probes=[]
  const h=harness({solana,include_spl:true,solanaNodes:backups},e=>{
    if(e.method==='getSignaturesForAddress')return {result:[{signature}]}
    if(e.method!=='getTransaction')return success(e)
    const version=e.params[1].maxSupportedTransactionVersion
    probes.push([e.url,version])
    if(e.url===solana.endpoint){
      if(version===1)return {id:e.id,error:{code:-32602}}
      throw failure(429)
    }
    return {result:{version:0,transaction:{signatures:[signature]},meta:{err:null,preTokenBalances:[],postTokenBalances:[]}}}
  })
  const final=await h.run()
  assert.deepEqual(probes,[[solana.endpoint,1],[solana.endpoint,0],[backups[0],1]])
  assert.equal(final.rpcUsage.solana.retries,2)
  assert.deepEqual(final.sync[owner].checked,[signature])
  assert.equal(h.jobs[0].phase,'done')
})

test('persistent nulls and RPC detail failures rotate until resolved without starving the next owner',async()=>{
  const signatures=['G','H','J'].map(c=>c.repeat(88))
  const seen=[]
  let misses=0
  const h=harness({solana:{...solana,addresses:[owner,bob]},include_spl:true,solanaNodes:backups},e=>{
    if(e.method==='getSignaturesForAddress')return {result:(e.params[0]===owner?signatures.slice(0,2):signatures.slice(2)).map(signature=>({signature}))}
    if(e.method==='getTransaction'){
      const signature=e.params[0]
      seen.push(signature)
      if(signature===signatures[0]&&++misses<=8){
        if(misses===1)return {error:{code:-32011,message:'secret'}}
        return {result:null}
      }
      return {result:{transaction:{signatures:[signature]},meta:{err:null,preTokenBalances:[],postTokenBalances:[]}}}
    }
    return success(e)
  })
  const final=await h.run()
  assert.equal(h.jobs[0].phase,'done')
  assert.equal(h.events.filter(e=>e.method==='getBalance').length,2)
  assert.equal(h.events.filter(e=>e.method==='getSignaturesForAddress').length,2)
  assert.deepEqual(seen.slice(0,4),[signatures[0],signatures[1],signatures[0],signatures[2]])
  assert.equal(seen.length,11)
  assert(h.waits.every(w=>w.status==='details'&&w.continuous&&w.pending===1))
  assert.deepEqual(h.waits.map(w=>w.until-w.at),[2000,4000,8000,16000,32000,60000,60000])
  assert.equal(h.jobs[0].pending,0)
  assert.equal(h.jobs[0].issueCount,8)
  assert.equal(h.jobs[0].events.length,6)
  assert.equal(h.jobs[0].progress.current,3)
  assert.equal(h.jobs[0].progress.total,3)
  assert(final.sync[owner].complete&&final.sync[bob].complete)
  assert.deepEqual(h.events.filter(e=>e.params[0]===signatures[0]).map(e=>e.url),Array(3).fill([solana.endpoint,...backups]).flat())
})

test('transient backup verification outage is retried without disclosing wallet data first',async()=>{
  const {mainnetGenesis}=await import('../app/src/main/assets/solana-directory.js')
  const h=harness({solana,solanaNodes:[backups[0]],discovered:[backups[0]]},(e,i)=>{
    if(i===1)throw failure(429,30000)
    if(i===2)throw failure(-1)
    if(e.method==='getGenesisHash')return {id:0,result:mainnetGenesis}
    return success(e)
  })
  await h.run()
  assert.equal(h.jobs[0].phase,'done')
  assert.deepEqual(h.events.map(e=>e.method),['getBalance','getGenesisHash','getGenesisHash','getBalance'])
  assert.equal(h.events.at(-1).url,backups[0])
  assert(h.events.at(-1).at<130000)
})

test('backup remains untrusted while its RPC is unhealthy and rotates on malformed balance replies',async()=>{
  const {mainnetGenesis}=await import('../app/src/main/assets/solana-directory.js')
  const h=harness({solana,solanaNodes:backups,discovered:backups},(e,i)=>{
    if(i===1)return {result:null,status:429}
    if(i===2)return {id:0,error:{code:-32005}}
    if(e.method==='getGenesisHash')return {id:0,result:mainnetGenesis}
    if(i===4)return {id:-999,result:{value:999}}
    return success(e)
  })
  await h.run()
  assert.deepEqual(h.events.map(e=>e.method),['getBalance','getGenesisHash','getGenesisHash','getBalance','getGenesisHash','getBalance'])
  assert.deepEqual(h.events.map(e=>e.url),[solana.endpoint,...backups,backups[1],backups[0],backups[0]])
  assert.deepEqual(h.jobs[0].events.map(e=>e.kind),['quota','rpc','rpc'])
  assert.equal(h.jobs[0].phase,'done')
})

test('an older transfer cached for the sender triggers a balance check on the other approved owner, including 429 failover',async()=>{
  const mint='M'.repeat(44), signature='D'.repeat(88)
  const rows=[{owner,signature,deltas:{[mint]:-35},time:1700000000000}]
  const config={solana:{...solana,addresses:[owner,bob],tokens:{[mint]:{}}},include_spl:true,solanaNodes:backups}
  let attempts=0
  const h=harness(config,event=>{
    const {method,params}=event
    if(method!=='getTokenAccountsByOwner'||!params[1].mint||params[0]!==bob)return success(event)
    if(!attempts++)throw failure(429)
    const info={owner:bob,mint,tokenAmount:{amount:'1234',decimals:2}}
    return {result:{value:[{pubkey:'C'.repeat(44),account:{data:{parsed:{info}}}}]}}
  },{rows,holdings:{solana:{'@native':10}}})
  h.jobs[0].tx=false
  const profile=await h.run()
  assert.equal(h.jobs[0].phase,'done')
  assert.equal(profile.holdings.solana[mint],12.34)
  assert.equal(h.jobs[0].audit.recovered,1)
  assert.deepEqual(profile.rows,rows)
  const lookups=h.events.filter(e=>e.params?.[1]?.mint)
  assert.deepEqual(lookups.map(e=>e.url),[...backups,solana.endpoint])
  assert.deepEqual(lookups.map(e=>e.params[0]),[owner,bob,bob])
  assert.deepEqual(lookups[1].params,lookups[2].params)
  assert(!h.events.some(e=>e.method==='getTransaction'||e.method==='getSignaturesForAddress'))
})

test('a single indexed transaction keeps both configured owners and does not fetch the archived signature again',async()=>{
  const mint='M'.repeat(44), signature='D'.repeat(88)
  const config={solana:{...solana,addresses:[owner,bob]},include_spl:true}
  const leg=(owner,accountIndex)=>({accountIndex,owner,mint,uiTokenAmount:{amount:'100',decimals:1}})
  const h=harness(config,e=>{
    if(e.method==='getSignaturesForAddress')return {result:e.params[0]===owner?[{signature}]:[]}
    if(e.method==='getTransaction')return {result:{slot:111,blockTime:1700000000,transaction:{signatures:[signature]},
      meta:{err:null,preTokenBalances:[leg(owner,0)],postTokenBalances:[leg(bob,1)]}}}
    return success(e)
  })
  const result=await h.run()
  assert.equal(h.jobs[0].phase,'done')
  assert.deepEqual(result.rows.map(r=>[r.owner,r.deltas[mint]]).sort(),[[owner,-10],[bob,10]])
  assert.equal(h.events.filter(e=>e.method==='getTransaction').length,1)
  h.options.jobs=syncPlan(config)
  assert.deepEqual((await h.run()).rows,result.rows)
  assert.equal(h.events.filter(e=>e.method==='getTransaction').length,1)
})

const tokenAccount='Q'.repeat(44),secondAccount='R'.repeat(44),testMint='M'.repeat(44)
// Fixed wall time tests expiry independently of simulated request pacing.
function tokenSync(state,at,amounts,{overrides={},history=()=>[],addresses=[owner],fail,missing=false}={}){
  const cfg={include_spl:true,solana:{...solana,addresses,tokens:{[testMint]:{}}}}
  const h=harness(cfg,e=>{
    const {method,params}=e
    if(method==='getTokenAccountsByOwner'&&params[1].programId?.startsWith('Tokenz')&&!missing){
      const value=Object.entries(amounts).map(([pubkey,amount])=>({pubkey,account:{data:{parsed:{
        info:{mint:testMint,owner:params[0],tokenAmount:{amount:String(amount),decimals:0}}
      }}}}))
      return {result:{value}}
    }
    if(method==='getSignaturesForAddress'){
      if(params[0]===fail)throw failure(403)
      return {result:history(...params)}
    }
    if(method==='getTransaction')return {result:{slot:1,blockTime:1700000000,
      transaction:{signatures:[params[0]]},meta:{err:null,preTokenBalances:[],postTokenBalances:[]}}}
    return success(e)
  },structuredClone(state))
  h.options.timing.now=()=>at
  Object.assign(h.jobs[0],overrides)
  return {...h,heads:()=>h.events.filter(e=>e.method==='getSignaturesForAddress').map(e=>e.params[0])}
}
test('empty account history is checked on exit and every 24h without delaying a deposit',async()=>{
  const at=100000,zero={[tokenAccount]:0},held={[tokenAccount]:7}
  const first=await tokenSync({},at-1,held).run()
  const signature='J'.repeat(88)
  const exit=tokenSync(first,at,zero,{history:key=>key===tokenAccount?[{signature,slot:1}]:[]})
  const saved=await exit.run()
  assert.deepEqual(exit.heads(),[owner,tokenAccount])
  assert.deepEqual(saved.sync[owner].checked,[signature])
  const early=tokenSync(saved,at+day-1,zero)
  const updated=await early.run()
  assert.deepEqual(early.events.map(e=>e.method),['getBalance','getTokenAccountsByOwner','getTokenAccountsByOwner','getSignaturesForAddress'])
  assert.deepEqual(updated.sync[owner].cursors[tokenAccount],saved.sync[owner].cursors[tokenAccount])
  const due=tokenSync(updated,at+day,zero)
  const fresh=await due.run()
  assert.deepEqual(due.heads(),[owner,tokenAccount])
  assert.equal(due.events.at(-1).params[1].until,signature)
  const funded=tokenSync(fresh,at+day+1,held)
  const balance=await funded.run()
  assert.deepEqual(funded.heads(),[owner,tokenAccount])
  assert.equal(balance.holdings.solana[testMint],7)
  const again=tokenSync(balance,at+day+2,zero)
  await again.run()
  assert.deepEqual(again.heads(),[owner,tokenAccount])
})
test('zero history is per account even for the same mint and cannot defer queued ranges or a manual scan',async()=>{
  const at=300000,amounts={[tokenAccount]:0,[secondAccount]:3}
  const saved=await tokenSync({},at,amounts).run()
  const normal=tokenSync(saved,at+1,amounts)
  await normal.run()
  assert.deepEqual(normal.heads(),[owner,secondAccount])
  const postTrade=tokenSync(saved,at+2,amounts,{overrides:{minContextSlot:100}})
  await postTrade.run()
  assert.deepEqual(postTrade.heads(),[owner,tokenAccount,secondAccount])
  const recheck=tokenSync(saved,at+3,amounts,{overrides:{recheck:true,tx:false}})
  await recheck.run()
  assert.equal(recheck.events.filter(e=>e.params?.[2]?.encoding==='base64').length,2)
  assert.deepEqual(recheck.heads(),[])
  const range={before:'K'.repeat(88),until:null}
  saved.sync[owner].cursors[tokenAccount].ranges=[range]
  const resume=tokenSync(saved,at+4,amounts)
  const done=await resume.run()
  assert.deepEqual(resume.heads(),[owner,tokenAccount,secondAccount,tokenAccount])
  assert.deepEqual(done.sync[owner].cursors[tokenAccount].ranges,[])
})
test('two owners holding the same mint keep separate zero checks and per-account cursors',async()=>{
  const first=100000
  const cfg={solana:{...solana,addresses:[owner,bob],tokens:{[testMint]:{}}},include_spl:true}
  function session(last,at,qty){
    return harness(cfg,e=>{
      if(e.method==='getSignaturesForAddress')return {result:[]}
      if(e.method!=='getTokenAccountsByOwner'||!e.params[1].programId?.startsWith('Tokenz'))return success(e)
      const key=e.params[0],pubkey=key===owner?tokenAccount:secondAccount
      const info={mint:testMint,owner:key,tokenAmount:{amount:key===owner?'0':String(qty),decimals:0}}
      return {result:{value:[{pubkey,account:{data:{parsed:{info}}}}]}}
    },last,undefined,at)
  }
  const saved=await session({},first,3).run()
  const next=session(saved,first+20000,5)
  const updated=await next.run()
  assert.equal(updated.holdings.solana[testMint],5)
  assert.equal(next.events.filter(e=>e.method==='getTokenAccountsByOwner').length,4)
  assert.deepEqual(next.events.filter(e=>e.method==='getSignaturesForAddress').map(e=>e.params[0]),[owner,bob,secondAccount])
  const sold=session(updated,first+40000,0)
  await sold.run()
  assert.deepEqual(sold.events.filter(e=>e.method==='getSignaturesForAddress').map(e=>e.params[0]),[owner,bob,secondAccount])
  assert(sold.events.filter(e=>e.params?.[2]?.encoding==='base64').every(e=>e.params[0]===bob))
})
test('an empty account with a pending detail waits for the receipt before starting its next interval',async()=>{
  const signature='U'.repeat(88),at=100000,zero={[tokenAccount]:0}
  const saved=await tokenSync({},at,zero).run()
  saved.sync[owner].pending=[{signature,slot:1,receipt:true}]
  const run=tokenSync(saved,at+5000,zero)
  let reads=0
  const call=run.options.call
  run.options.call=(op,value)=>{
    const detail=op==='query'&&JSON.parse(JSON.parse(value).body).method==='getTransaction'
    if(detail&&++reads===1)return JSON.stringify({result:null})
    return call(op,value)
  }
  const updated=await run.run()
  assert.equal(reads,2)
  assert.deepEqual(updated.sync[owner].pending,[])
  assert.equal(updated.rpcUsage.solana.retries,1)
  assert.equal(updated.nativeDetails.solana.emptyAccounts[owner][tokenAccount].historyAt,at+5000)
})
test('a balance-only or interrupted run never stamps unscanned history, and missing accounts are not zeros',async()=>{
  const zero={[tokenAccount]:0},at=300000
  const read=tokenSync({},at,zero,{overrides:{tx:false}})
  const saved=await read.run()
  assert.deepEqual(read.heads(),[])
  const interrupted=tokenSync(saved,at+1,zero,{fail:tokenAccount})
  const failed=await interrupted.run()
  assert.equal(interrupted.jobs[0].phase,'failed')
  assert.equal(failed.nativeDetails.solana.emptyAccounts[owner][tokenAccount].historyAt,undefined)
  const next=tokenSync(failed,at+2,zero)
  const verified=await next.run()
  assert.deepEqual(next.heads(),[owner,tokenAccount])
  const absent=tokenSync(verified,at+3,zero,{missing:true})
  const empty=await absent.run()
  assert.equal(empty.nativeDetails.solana.emptyAccounts,undefined)
  assert.equal(absent.events.filter(e=>e.params?.[2]?.encoding==='base64').length,2)
  const restored=tokenSync(empty,at+4,zero)
  await restored.run()
  assert.deepEqual(restored.heads(),[owner,tokenAccount])
})
test('manual history repair checks empty accounts immediately without waiting 24 hours',async()=>{
  globalThis.isSecureContext=true
  const at=200000,zero={[tokenAccount]:0}
  const saved=await tokenSync({},at,zero).run()
  const repair=tokenSync(saved,at+1,zero,{overrides:{recent:true}})
  const call=repair.options.call
  repair.options.call=(op,value)=>{
    if(op==='query'){
      const {method,params}=JSON.parse(JSON.parse(value).body)
      if(method==='getMultipleAccounts')return JSON.stringify({result:{context:{slot:1},value:params[0].map(()=>null)}})
    }
    return call(op,value)
  }
  const fresh=await repair.run()
  assert.equal(repair.jobs[0].phase,'done')
  assert.deepEqual(repair.heads(),[owner,tokenAccount])
  assert.equal(fresh.nativeDetails.solana.emptyAccounts[owner][tokenAccount].historyAt,at+1)
})

test('a SOL-only refresh preserves known token holdings and does not confirm missing amounts',async()=>{
  const mint='M'.repeat(44), extra='D'.repeat(44)
  const h=harness({solana:{...solana,tokens:{[mint]:{},[extra]:{}}},include_spl:false},success,
    {holdings:{solana:{'@native':7,[mint]:2}},splChecked:100,costs:{TESTx:2}})
  const profile=await h.run()
  assert.deepEqual(profile.holdings.solana,{'@native':1,[mint]:2})
  assert.equal(profile.splChecked,100)
  assert.deepEqual(profile.costs,{TESTx:2})
  assert.match(h.jobs[0].warnings[0],/未啟用 SPL/)
  assert.deepEqual(h.events.map(e=>e.method),['getBalance'])
})

test('SOL-only sync keeps the raw SPL snapshot with its holdings, and the next SPL update replaces both',async()=>{
  const mint='M'.repeat(44),now=Date.now()
  const cfg={solana:{...solana,tokens:{[mint]:{symbol:'NVDAx',coingecko:'nvidia-xstock'}}},include_spl:false}
  const h=harness(cfg,success,{
    holdings:{solana:{'@native':7,[mint]:2.1}},
    nativeDetails:{solana:{liquid:5,staked:2,rawBalances:{[mint]:2}}},
    rows:[{owner,time:now-1000,signature:'sig',deltas:{[mint]:2,[stable.USDC]:-20}}]
  })
  const saved=await h.run()
  assert.deepEqual(h.events.map(e=>e.method),['getBalance'])
  assert.equal(saved.nativeDetails.solana.liquid,1)
  assert.equal(saved.nativeDetails.solana.staked,undefined)
  assert.deepEqual(saved.nativeDetails.solana.rawBalances,{[mint]:2})
  const quote=()=>({time:now,price:15,series:[[now-2000,12]]})
  const book=buildPortfolio(cfg,saved.holdings,saved.rows,quote,'USD',now,{}, {},saved.nativeDetails.solana.rawBalances)
  for(const asset of [book.assets.find(a=>a.mint===mint),book.stockView.assets.find(a=>a.equity)]){
    assert.equal(asset.qty,2.1)
    assert.equal(asset.cost,20)
    assert.deepEqual(asset.qtySeries.map(p=>p[1]),[0,2.1,2.1])
    assert.deepEqual(asset.valueSeries.map(p=>p[1]),[0,2.1*12,31.5])
  }
  const next=harness({...cfg,include_spl:true},e=>{
    if(e.method!=='getTokenAccountsByOwner'||!e.params[1].programId?.startsWith('Tokenz'))return success(e)
    const info={mint,owner,tokenAmount:{amount:'3000000',decimals:6,uiAmountString:'3'}}
    return {result:{value:[{pubkey:bob,account:{data:{parsed:{info}}}}]}}
  },saved)
  next.jobs[0].tx=false
  const updated=await next.run()
  assert.equal(updated.holdings.solana[mint],3)
  assert.equal(updated.nativeDetails.solana.rawBalances,undefined)
})

test('balance-only permission covers the exact Solana mints, including portfolio tokens',()=>{
  const cfg={solana:{...solana,tokens:{['M'.repeat(44)]:{}}},include_spl:true}
  const scope=permissionScope(cfg,'solana',solana.endpoint,false)
  const approvals={solana:{tx:false,scope}}
  assert(syncPlan(cfg,approvals)[0].remembered)
  cfg.solana.portfolios=[{tokens:{['D'.repeat(44)]:{}}}]
  assert(!syncPlan(cfg,approvals)[0].remembered)
})

test('a lagging RPC cannot silently replace newer inventory with zero balances',async()=>{
  const h=harness({solana,include_spl:true,solanaNodes:backups},(e,n)=>{
    if(e.method==='getBalance')return success(e)
    return {result:{context:{slot:n===3?75:76},value:[]}}
  })
  h.jobs[0].tx=false
  await h.run()
  assert.equal(h.jobs[0].phase,'done')
  assert.equal(h.events.length,4)
  assert.deepEqual(h.events[2].params,h.events[3].params)
  assert.equal(h.events[2].params[2].minContextSlot,76)
  assert.equal(h.events[3].url,backups[0])
})

test('after a trade, finalized SOL, SPL and history must reach the execution slot before updating holdings',async()=>{
  let reads=0
  const h=harness({solana,include_spl:true},e=>{
    const options=e.params.at(-1)
    assert.equal(options.commitment,'finalized')
    assert.equal(options.minContextSlot,120)
    if(e.method==='getSignaturesForAddress')return {result:[]}
    if(e.method==='getBalance'&&++reads===1)return {result:{context:{slot:119},value:1e9}}
    return {result:{context:{slot:120},value:e.method==='getBalance'?2e9:[]}}
  })
  Object.assign(h.jobs[0],{tradeAt:h.options.timing.now(),minContextSlot:120})
  const state=await h.run()
  assert.equal(h.jobs[0].phase,'done')
  assert.equal(state.holdings.solana['@native'],2)
  assert.equal(reads,2)
  assert(h.events[0].at>100000)
  assert.deepEqual(h.events.slice(2).map(e=>e.method),['getTokenAccountsByOwner','getTokenAccountsByOwner','getSignaturesForAddress'])
})

test('a later WebSocket finality context never pins a receipt to the notification slot',async()=>{
  const {solStatus}=await import('../app/src/main/assets/jupiter.js')
  const {base58}=await import('../app/src/main/assets/vendor/protocol.js')
  const signature=base58.encode(new Uint8Array(64).fill(9))
  const status=async fields=>solStatus(async()=>({id:1,result:{context:{slot:102},
    value:[{confirmationStatus:'finalized',err:null,...fields}]}}),signature)
  const event=await status({})
  assert.deepEqual(event,{pending:false,failed:false,finalized:true,contextSlot:102})
  const queue=proof=>queueTradeDetails({solana},{rows:[],sync:{}},[{account:owner,signature,...proof}])[owner].pending
  assert.deepEqual(queue(event),[{signature,receipt:true}])
  assert.deepEqual(queue(await status({slot:100})),[{signature,receipt:true,slot:100}])
})

test('confirmed GEx and TDGx fills use finalized account deltas before the address index catches up',async()=>{
  const ge='XsfsBjSZoXXKJsxoSt8TyLYsjhBAKFaDPZTCQbFRirP',tdg='XsaY4eSxkNswy2kg8j7CWS7v154y5kkxYRiqX2ffpVZ'
  const cfg={solana:{...solana,tokens:{[ge]:{symbol:'GEx'},[tdg]:{symbol:'TDGx'}}},include_spl:true}
  const first='G'.repeat(88),second='T'.repeat(88),head='H'.repeat(88)
  const receipts=[{signature:first,contextSlot:102,account:owner},{signature:second,slot:101,account:owner}]
  const profile={rows:[],sync:{[owner]:{checked:[head,first],pending:[{signature:second,slot:101,retry:true}],
    cursors:{[owner]:{head,ranges:[]}}}}}
  const sync=queueTradeDetails(cfg,profile,[...receipts,...receipts,{account:bob,signature:'Z'.repeat(88)},
    {account:owner,signature:'request-id'}])
  assert.equal(sync[owner].pending.length,2)
  assert.deepEqual(sync[owner].checked,[head])
  assert.equal(sync[bob],undefined)
  assert.equal(profile.sync[owner].pending.length,1)
  let firstRead=true
  const h=harness(cfg,e=>{
    if(e.method==='getTokenAccountsByOwner'){
      const entries=[ge,tdg].map((mint,i)=>{
        const tokenAmount=i?{amount:'2000000',decimals:8}:{amount:'5307875',decimals:8,uiAmountString:'0.053183705485'}
        const info={owner,mint,tokenAmount}
        return {pubkey:(i?'Y':'X').repeat(44),account:{data:{parsed:{info}}}}
      })
      return {result:{value:e.params[1].programId.startsWith('Tokenz')?entries:[]}}
    }
    if(e.method==='getSignaturesForAddress'){
      // The first completed receipt must already be saved, even if this call stalls.
      assert.equal(h.options.current().rows[0].signature,second)
      return {result:e.params[0]===owner?[]:[{signature:second,slot:101}]}
    }
    if(e.method!=='getTransaction')return success(e)
    const [signature,opts]=e.params
    assert.equal(opts.commitment,'finalized')
    if(signature===first&&firstRead){firstRead=false;return {result:null}}
    const isGE=signature===first
    const token=(mint,amount,decimals)=>({mint,owner,uiTokenAmount:{amount,decimals}})
    return {result:{transaction:{signatures:[signature]},blockTime:1700000000,slot:isGE?100:101,
      meta:{err:null,preTokenBalances:[token(stable.USDC,'50000000',6)],postTokenBalances:[
        token(stable.USDC,isGE?'30786200':'30000000',6),token(isGE?ge:tdg,isGE?'5307875':'2000000',8)]}}}
  },{sync})
  const state=await h.run()
  assert.equal(h.jobs[0].phase,'done')
  assert.deepEqual(h.events.filter(e=>e.method==='getTransaction').map(e=>e.params[0]),[second,first,first])
  assert.equal(h.jobs[0].added,2)
  assert.equal(state.rows.length,2)
  assert.equal(state.rows.find(row=>row.signature===first).slot,100)
  assert.deepEqual(state.rows[0].deltas,{[tdg]:.02,[stable.USDC]:-20})
  assert.deepEqual(state.rows[1].deltas,{[ge]:.05307875,[stable.USDC]:-19.2138})
  assert.equal(state.holdings.solana[ge],.053183705485)
  assert.deepEqual(queueTradeDetails(cfg,state,receipts),state.sync)
  assert.deepEqual(state.sync[owner].pending,[])
})

test('explicit links recover only finalized trades for tracked owners without changing existing records or cursors',async()=>{
  const keys=Array.from('12345',letter=>letter.repeat(88))
  const existing={signature:keys[0],time:1700000000000,owner,slot:100,deltas:{[stable.USDC]:-10}}
  const cursors={[owner]:{head:keys[1],ranges:[]}}
  const initial={rows:[existing],sync:{[owner]:{pending:[{signature:keys[1]}],checked:[keys[1]],cursors}}}
  const h=harness({solana,include_spl:true},e=>{
    if(e.method!=='getTransaction')return success(e)
    const [key,options]=e.params,i=keys.indexOf(key)
    assert.equal(options.commitment,'finalized')
    if(i===4)return {result:null}
    const paid={mint:stable.USDC,owner:i===3?bob:owner,uiTokenAmount:{amount:'15000000',decimals:6}}
    return {result:{slot:100+i,blockTime:1700000000,transaction:{signatures:[key]},
      meta:{err:i===2?'failure':null,preTokenBalances:[paid],postTokenBalances:[]}}}
  },initial)
  Object.assign(h.jobs[0],{recent:true,tradeSignatures:keys})
  const state=await h.run()
  assert.deepEqual(h.jobs[0].linkResults,['known','added','failed','unrelated','missing'])
  assert.equal(h.jobs[0].added,1)
  assert.deepEqual(state.rows,[existing,{...existing,signature:keys[1],slot:101,deltas:{[stable.USDC]:-15}}])
  assert.deepEqual(state.sync[owner],{pending:[],checked:[],cursors})
  assert(!h.events.some(e=>e.method==='getSignaturesForAddress'))
})

test('a balance-only sync cannot dispatch confirmed trade lookups or clear their checkpoints',async()=>{
  const sync={[owner]:{pending:[{signature:'G'.repeat(88),receipt:true,slot:1}]}}
  const h=harness({solana,include_spl:true},success,{sync})
  h.jobs[0].tx=false
  h.jobs[0].tradeSignatures=['G'.repeat(88)]
  const state=await h.run()
  assert.equal(h.jobs[0].phase,'done')
  assert.deepEqual(state.sync,sync)
  assert(!h.events.some(e=>e.method==='getTransaction'||e.method==='getSignaturesForAddress'))
})

test('pausing during Solana finalization leaves the last snapshot intact',async()=>{
  const h=harness({solana},success,{holdings:{solana:{'@native':3}}})
  h.jobs[0].tradeAt=h.options.timing.now()
  h.options.timing.pause=async()=>h.controller.abort()
  const state=await h.run()
  assert.equal(h.jobs[0].phase,'paused')
  assert.equal(state.holdings.solana['@native'],3)
  assert.equal(h.events.length,0)
})

test('old Osmosis LCD approval never grants order access, and opting out persists',async()=>{
  const cfg={osmosis:config.osmosis}
  const scope=permissionScope(cfg,'osmosis',cfg.osmosis.endpoint,false,false)
  const legacy=JSON.stringify(JSON.parse(scope).slice(0,6))
  assert.equal(syncPlan(cfg,{osmosis:{scope:legacy}})[0].remembered,false)
  const jobs=syncPlan(cfg,{osmosis:{scope,tx:false,orders:false}})
  assert(jobs[0].remembered&&!jobs[0].orders)
  const h=harness(cfg,success)
  h.options.jobs=jobs
  const profile=await h.run()
  assert.equal(jobs[0].phase,'done')
  assert(!h.events.some(event=>event.method==='orders'))
  assert(!profile.nativeDetails.osmosis.orders)
})
test('SQS 429 retries only the auxiliary request, failed snapshots preserve balances, complete empty results clear escrow',async()=>{
  const cfg={osmosis:config.osmosis}
  const previous={holdings:{osmosis:{'@native':23}},nativeDetails:{osmosis:{liquid:20,orders:{locked:{uosmo:3}}}}}
  let attempts=0
  const run=partial=>harness(cfg,event=>{
    if(event.method!=='orders')return success(event)
    if(!attempts++)throw failure(429,1234)
    return {orders:[],is_best_effort:partial}
  },previous)
  const h=run(true)
  const result=await h.run()
  assert.equal(attempts,2)
  assert.equal(h.events.length,6)
  assert.equal(result.rpcUsage.osmosis.requests,4)
  assert.equal(result.rpcUsage.osmosis.HTTPS,4)
  assert.equal(result.rpcUsage.osmosis.retries,0)
  assert.equal(h.jobs[0].phase,'failed')
  assert.deepEqual(result.nativeDetails,previous.nativeDetails)
  assert.deepEqual(result.holdings,previous.holdings)
  const next=run(false)
  const updated=await next.run()
  assert.equal(next.jobs[0].phase,'done')
  assert.equal(updated.holdings.osmosis['@native'],0)
  assert.deepEqual(updated.nativeDetails.osmosis.orders,{locked:{},claimable:{},rows:[]})
})

test('WSS endpoints are EVM only, preserve the full grant, and never accept plain sockets or credentials',async()=>{
  for(const chain of ['ethereum','arbitrum']){
    const endpoint='wss://'+(chain==='ethereum'?'eth':'arb')+'.test:8443/private?key=example'
    const cfg={[chain]:{...ethereum,endpoint}}
    const h=harness(cfg,success)
    assert.equal(h.jobs[0].endpoint,endpoint)
    assert(!syncPlan(cfg,{[chain]:{scope:permissionScope(cfg,chain,endpoint.replace('wss:','https:'),false,false,true),discoverTokens:true}})[0].remembered)
    h.jobs[0].discoverTokens=false
    await h.run()
    assert.deepEqual(h.events.map(e=>e.method),['eth_chainId','eth_getBalance'])
    assert(h.events.every(e=>e.url===endpoint))
    assert.equal(h.jobs[0].phase,'done')
    for(const bad of ['ws://a.test','wss://user:secret@a.test','wss://a.test/#secret','wss://a.test/?q=1&q=2']){
      assert.equal(syncPlan({[chain]:{...ethereum,endpoint:bad}}).length,0)
    }
  }
  for(const chain of ['solana','tia','sei','osmosis'])
    assert.equal(syncPlan({[chain]:{...config[chain],endpoint:'wss://node.test'}}).length,0)
})

test('socket disconnect revalidates chain identity before sending the address again and meters the retry',async()=>{
  for(const chain of ['ethereum','arbitrum']){
    const h=harness({[chain]:config[chain]},(e,i)=>{
      if(i===2)throw failure(-2)
      return {id:e.id,...success(e)}
    })
    h.jobs[0].discoverTokens=false
    const original=h.options.call
    h.options.call=(op,payload,trace)=>{
      if(op==='query'){
        if(h.events.length<2)Object.assign(trace,{via:'WSS',issue:h.events.length===1?'CLOSED':''})
        else Object.assign(trace,{via:'HTTPS',issue:'CLOSED'})
      }
      return original(op,payload)
    }
    const state=await h.run()
    assert.equal(h.jobs[0].phase,'done')
    assert.deepEqual(h.events.map(e=>e.method),['eth_chainId','eth_getBalance','eth_chainId','eth_getBalance'])
    assert.deepEqual(h.events[2].params,[])
    assert.deepEqual(h.events[1].params,h.events[3].params)
    assert.equal(state.rpcUsage[chain].requests,4)
    assert.equal(state.rpcUsage[chain].retries,1)
    assert.equal(state.rpcUsage[chain].WSS,2)
    assert.equal(state.rpcUsage[chain].HTTPS,2)
    assert.equal(state.rpcUsage[chain].fallback,'CLOSED')
    assert(h.events.every((e,i)=>!i||e.at>=h.events[i-1].at+100))
  }
})

test('Multicall reconnects through the ordinary chain ID read, and invalid proofs cannot overwrite holdings',async()=>{
  const initial={holdings:{ethereum:{'@native':55}},dates:{ethereum:99}}
  for(const proof of [{id:0,result:'0x1'},{id:0,result:'0xa4b1'},{id:3,result:'0x1'},null]){
    const h=harness({ethereum},e=>e.id===0?proof:success(e),initial)
    const base=h.options.call
    let attempts=0
    h.options.call=(op,value)=>{
      if(op==='evmBalances'&&++attempts===1)throw failure(-2)
      return base(op,value)
    }
    const state=await h.run()
    assert.deepEqual(h.events.slice(0,3).map(e=>e.method),['eth_chainId','eth_getBalance','eth_chainId'])
    if(proof?.id===0&&proof.result==='0x1'){
      assert.equal(h.jobs[0].phase,'done')
      assert(attempts>1)
      assert.equal(state.rpcUsage.ethereum.retries,1)
    }else{
      assert.equal(attempts,1)
      assert.equal(h.events.length,3)
      assert.equal(h.jobs[0].phase,'failed')
      assert.deepEqual(state.holdings,initial.holdings)
      assert.deepEqual(state.dates,initial.dates)
    }
  }
})

test('only native transport metadata can report an HTTPS fallback, never an endpoint or provider message',async()=>{
  const h=harness({ethereum},e=>({...success(e),via:'WSS',issue:'from server'}))
  h.jobs[0].discoverTokens=false
  const original=h.options.call
  h.options.call=(op,payload,trace)=>{
    if(trace)Object.assign(trace,{via:'HTTPS',issue:'HTTP_403'})
    return original(op,payload)
  }
  const state=await h.run()
  const usage=state.rpcUsage.ethereum
  assert.equal(usage.HTTPS,2)
  assert(!usage.WSS&&!usage.socketIssue)
  assert.equal(usage.fallback,'HTTP_403')
  const next=harness({ethereum},success,state)
  next.jobs[0].discoverTokens=false
  const resumed=(await next.run()).rpcUsage.ethereum
  assert.equal(resumed.today,4)
  assert.equal(resumed.WSS,2)
  assert(!resumed.fallback&&!resumed.HTTPS)
  const bad=harness({ethereum:{...ethereum,endpoint:'wss://eth.test/?key=secret'}},success)
  const call=bad.options.call
  bad.options.call=(op,payload,trace)=>{
    if(op==='query'){
      trace.issue='HTTP_403 https://private/'
      trace.via='__proto__'
      throw failure(403)
    }
    return call(op,payload)
  }
  const failed=(await bad.run()).rpcUsage.ethereum
  assert.equal(failed.requests,1)
  assert.doesNotMatch(JSON.stringify(failed),/secret|private|proto|HTTP|WSS|issue/i)
})

test('a refused WSS-only connection or a retried upgrade is not an HTTPS fallback',async()=>{
  for(const strict of [true,false]){
    const h=harness({ethereum:{...ethereum,endpoint:strict?'wss://eth.test/':ethereum.endpoint}},success)
    h.jobs[0].discoverTokens=false
    const call=h.options.call
    let first=true
    h.options.call=(op,payload,trace)=>{
      if(op==='query'&&first){
        first=false
        trace.issue=strict?'HTTP_403':'HTTP_429'
        throw failure(strict?403:429)
      }
      return call(op,payload,trace)
    }
    const usage=(await h.run()).rpcUsage.ethereum
    assert(!usage.fallback&&!usage.HTTPS)
    assert.equal(usage.socketIssue,strict?'HTTP_403':undefined)
    assert.equal(usage.WSS,strict?undefined:2)
  }
})

test('resuming a sync keeps the most complete transport counts and a pending Solana fallback',async()=>{
  const prior={startedAt:789,day:19700101,today:1,requests:1,retries:0}
  const h=harness({solana},success,{rpcUsage:{solana:prior}})
  h.options.startedAt=prior.startedAt
  h.jobs[0].usage={...prior,WSS:1,socketIssue:'TIMEOUT'}
  const usage=(await h.run()).rpcUsage.solana
  assert.equal(usage.requests,2)
  assert.equal(usage.WSS,1)
  assert.equal(usage.HTTPS,1)
  assert.equal(usage.fallback,'TIMEOUT')
  assert(!usage.socketIssue)
})

test('Solana signature events can shorten the grace period only with a history grant and a matching block',async()=>{
  for(const result of ['finalized','pending','unavailable','limited','refused','balanceOnly','noSlot']){
    const h=harness({solana,include_spl:true},e=>e.method==='getSignaturesForAddress'?{result:[]}:
      {result:{context:{slot:120},value:e.method==='getBalance'?1e9:[]}})
    const job=h.jobs[0],now=h.options.timing.now()
    Object.assign(job,{tradeAt:now,tx:result!=='balanceOnly',minContextSlot:result==='noSlot'?undefined:120})
    let calls=0
    h.options.timing.finality=async trace=>{
      calls++
      if(['finalized','pending','limited'].includes(result))trace.via='WSS'
      trace.issue=({pending:'PENDING',limited:'LIMITED',refused:'HTTP_429'})[result]
      if(result==='refused')throw failure(429,20000)
      return result
    }
    const state=await h.run()
    assert.equal(calls,job.tx&&job.minContextSlot?1:0)
    assert.equal(job.phase,'done')
    assert.equal(h.events[0].at,now+(result==='finalized'?0:result==='refused'?20000:15000))
    assert.equal(h.events[0].params[1].commitment,'finalized')
    if(job.minContextSlot)assert.equal(h.events[0].params[1].minContextSlot,120)
    assert.equal(state.rpcUsage.solana.requests,h.events.length+(['finalized','pending','limited'].includes(result)?1:0))
    assert.equal(state.rpcUsage.solana.HTTPS,h.events.length)
    assert.equal(state.rpcUsage.solana.WSS,['finalized','pending','limited'].includes(result)?1:undefined)
    assert.equal(state.rpcUsage.solana.fallback,({pending:'PENDING',limited:'LIMITED',refused:'HTTP_429'})[result])
  }
})

test('foreground Solana wakeups keep the unmodified asset class, do not fetch history, and account for actual subscriptions',async()=>{
  const cfg={solana,include_spl:true}
  const account='C'.repeat(44),mint='D'.repeat(44),old='E'.repeat(44)
  const original={holdings:{solana:{'@native':4,[old]:7}},splChecked:999,
    nativeDetails:{solana:{time:999,liquid:1,staked:3,rewards:0.1,emptyAccounts:{[owner]:{}},rawBalances:{[old]:70}}},
    sync:{[owner]:{complete:true}},costs:{[old]:5}}
  const respond=({method,params})=>{
    const value=method==='getBalance'?2e9:params[1].programId.startsWith('Tokenz')?
      [{pubkey:account,account:{owner:params[1].programId,data:{parsed:{info:{
        owner,mint,tokenAmount:{amount:'1230000',decimals:6}}}}}}]:[]
    return {result:{context:{slot:123},value}}
  }
  const changed=harness({...cfg,include_sol_stake:true},respond,structuredClone(original))
  Object.assign(changed.jobs[0],{watchOnly:'spl',watchSlot:120})
  const snapshot=await changed.run()
  assert.deepEqual(changed.events.map(e=>e.method),['getTokenAccountsByOwner','getTokenAccountsByOwner'])
  assert.equal(changed.events[0].params[2].minContextSlot,120)
  assert.equal(changed.events[1].params[2].minContextSlot,123)
  assert.deepEqual(snapshot.holdings.solana,{'@native':4,[mint]:1.23})
  assert.deepEqual(snapshot.sync,original.sync)
  assert.deepEqual(snapshot.nativeDetails.solana,{liquid:1,staked:3,rewards:0.1,time:snapshot.dates.solana})
  const liquid=harness(cfg,respond,structuredClone(original))
  Object.assign(liquid.jobs[0],{watchOnly:'sol',watchSlot:121})
  const native=await liquid.run()
  assert.deepEqual(liquid.events.map(e=>e.method),['getBalance'])
  assert.equal(liquid.events[0].params[1].minContextSlot,121)
  assert.deepEqual(native.holdings.solana,{'@native':2,[old]:7})
  assert.deepEqual(native.costs,original.costs)
  assert.equal(native.splChecked,999)
  assert.deepEqual(native.nativeDetails.solana.rawBalances,original.nativeDetails.solana.rawBalances)
  assert.deepEqual(native.nativeDetails.solana.emptyAccounts,original.nativeDetails.solana.emptyAccounts)
  const full=harness(cfg,respond,native)
  Object.assign(full.jobs[0],{watchOnly:'all',watchUsage:{requests:3,retries:3,day:native.rpcUsage.solana.day}})
  const result=await full.run(),usage=result.rpcUsage.solana
  assert.deepEqual(full.events.map(e=>e.method),['getBalance','getTokenAccountsByOwner','getTokenAccountsByOwner'])
  assert.deepEqual([usage.requests,usage.retries,usage.WSS,usage.HTTPS,usage.today],[6,3,3,3,7])
  assert.deepEqual(result.holdings.solana,{'@native':2,[mint]:1.23})
  const stale=harness(cfg,success,structuredClone(result))
  Object.assign(stale.jobs[0],{watchOnly:'spl',watchSlot:124})
  assert.deepEqual((await stale.run()).holdings,result.holdings)
  assert.equal(stale.jobs[0].phase,'failed')
})

test('a foreground WebSocket Retry-After also gates the HTTPS primary without charging a handshake',async()=>{
  const h=harness({solana},success)
  const until=h.options.timing.now()+8000
  Object.assign(h.jobs[0],{watchOnly:'all',watchUsage:{issue:'HTTP_429',until}})
  const result=await h.run()
  assert.equal(h.events[0].at,until)
  assert.equal(result.rpcUsage.solana.requests,1)
  assert.equal(result.rpcUsage.solana.HTTPS,1)
  assert.equal(result.rpcUsage.solana.WSS,undefined)
  assert.equal(result.rpcUsage.solana.fallback,'HTTP_429')
})

test('five-minute ETH checks use only the network proof and one native read per owner, even with a scan due',async()=>{
  const custom='0x'+'b'.repeat(40)
  const cfg={ethereum:{...ethereum,addresses:[eth,'0x'+'d'.repeat(40)],tokens:{[custom]:{decimals:6}}}}
  const initial=evmSession({},100000,{cfg,balances:{[custom]:2000000,[eur]:3000000}})
  Object.assign(initial.jobs[0],{watchOnly:'all',watchResume:true})
  const saved=await initial.run()
  const last=saved.nativeDetails.ethereum
  assert.equal(last.watchBlock,100)
  const next=evmSession(saved,last.lastFullScan.at+day,{cfg})
  Object.assign(next.jobs[0],{watchOnly:'native'})
  const state=await next.run()
  assert.equal(next.jobs[0].phase,'done')
  assert.deepEqual(next.events.map(e=>e.method),['eth_chainId','eth_getBalance','eth_getBalance'])
  assert.deepEqual(next.batches,[])
  assert.deepEqual(next.ranges,[])
  assert.equal(state.holdings.ethereum[eur],6)
  assert.equal(state.holdings.ethereum[custom],4)
  assert.deepEqual(state.nativeDetails.ethereum,{...last,time:state.dates.ethereum})
  assert.equal(state.rpcUsage.ethereum.requests,3)
  assert.equal(state.rpcUsage.ethereum.WSS,3)
})

test('ERC-20 events refresh just the target, revive configured zeroes, discover, preserve on errors and remove verified sales',async()=>{
  const custom='0x'+'B'.repeat(40),changed=custom.toLowerCase()
  const cfg={ethereum:{...ethereum,tokens:{[custom]:{decimals:6}}}}
  const saved=await evmSession({},100000,{cfg}).run()
  const update=async(prior,id,balances,other={})=>{
    const h=evmSession(prior,prior.dates.ethereum+3000,{cfg,balances,...other})
    Object.assign(h.jobs[0],{watchOnly:'tokens',watchBlock:100,watchContracts:[id]})
    const result=await h.run()
    assert.equal(h.jobs[0].phase,'done')
    assert.deepEqual(h.batches,[])
    assert.deepEqual(h.pages,[])
    assert.deepEqual(h.ranges,[])
    assert.deepEqual(h.reads,[id===changed?custom:id])
    assert.deepEqual(result.nativeDetails.ethereum.lastFullScan,saved.nativeDetails.ethereum.lastFullScan)
    return result
  }
  const customHeld=await update(saved,changed,{[custom]:1200000})
  assert.equal(customHeld.holdings.ethereum[custom],1.2)
  const both=await update(customHeld,eur,{[eur]:2500000})
  assert.equal(both.nativeDetails.ethereum.discovered[eur].symbol,'EURCV')
  assert.equal(both.holdings.ethereum[eur],2.5)
  const failure=await update(both,eur,{},{failRead:eur})
  assert.deepEqual(failure.holdings,both.holdings)
  assert.deepEqual(failure.nativeDetails.ethereum.discovered,both.nativeDetails.ethereum.discovered)
  const sold=await update(failure,eur,{})
  assert.equal(sold.holdings.ethereum[eur],undefined)
  assert.equal(sold.nativeDetails.ethereum.discovered[eur],undefined)
  assert.equal(sold.holdings.ethereum[custom],1.2)
})

test('ERC-20 catch-up covers both directions, filters foreign wallets and NFTs and verifies new holdings from the node',async()=>{
  const cfg={arbitrum:config.arbitrum}
  const arb='0x912ce59144191c1204e64559fe8253a0e49e6548'
  const first=evmSession({},100000,{cfg})
  Object.assign(first.jobs[0],{watchOnly:'all',watchResume:true,watchUsage:{requests:3,retries:3,day:19700101}})
  const saved=await first.run()
  assert.equal(saved.rpcUsage.arbitrum.retries,3)
  assert.equal(saved.nativeDetails.arbitrum.watchBlock,100)
  const word='0x'+'0'.repeat(24)+eth.slice(2)
  const other='0x'+'0'.repeat(24)+'b'.repeat(40)
  const topic='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
  const log={topics:[topic,other,word],data:'0x'+'f'.repeat(64),blockNumber:'0x68',address:arb}
  const next=evmSession(saved,300000,{cfg,balances:{[arb]:7600000},head:106,
    logs:({incoming})=>incoming?[log,log,{...log,address:eur,topics:[topic,other,other]},
      {...log,address:eur,topics:[...log.topics,word]},{...log,address:eur,blockNumber:'0x1'}]:[{...log,topics:[topic,word,other]}]})
  Object.assign(next.jobs[0],{watchOnly:'all',watchResume:true})
  const state=await next.run()
  assert.deepEqual(next.ranges,[true,false].map(incoming=>({chain:'arbitrum',from:98,to:106,incoming})))
  assert.deepEqual(next.batches,[])
  assert.deepEqual(next.reads,[arb])
  assert.equal(state.holdings.arbitrum[arb],7.6)
  assert.equal(state.nativeDetails.arbitrum.discovered[arb].symbol,'ARB')
  assert.equal(state.nativeDetails.arbitrum.watchBlock,106)
  assert.equal(state.rpcUsage.arbitrum.requests,7)
  const refused=evmSession(state,400000,{cfg,balances:{[arb]:4100000},head:200,logs:()=>{throw failure(403)}})
  Object.assign(refused.jobs[0],{watchOnly:'all',watchResume:true})
  const changed=await refused.run()
  assert.equal(changed.holdings.arbitrum[arb],4.1)
  assert.equal(changed.nativeDetails.arbitrum.watchBlock,106)
  assert.match(refused.jobs[0].warnings.join(' '),/補查 ERC-20/)
})

test('no discovery, no unapproved reads or log history. Stale nodes cannot replace an event balance',async()=>{
  const prior={holdings:{ethereum:{[eur]:17,'@native':2}}}
  const job={watchOnly:'tokens',watchBlock:150,watchContracts:[eur]}
  const stale=evmSession(prior,100000)
  Object.assign(stale.jobs[0],job)
  assert.deepEqual((await stale.run()).holdings,prior.holdings)
  assert.equal(stale.jobs[0].phase,'failed')
  assert.deepEqual(stale.reads,[])
  assert.equal(stale.jobs[0].usage.retries,1)
  const optOut=evmSession(prior,100000,{head:151})
  Object.assign(optOut.jobs[0],job,{discoverTokens:false})
  await optOut.run()
  assert.equal(optOut.jobs[0].phase,'failed')
  assert.deepEqual(optOut.events,[])
  assert.deepEqual(optOut.reads,[])
  assert.deepEqual(optOut.ranges,[])
  assert.deepEqual(optOut.batches,[])
  for(const invalid of [{...job,watchOnly:'native'},{...job,watchContracts:['0x123']},
    {...job,watchResume:true},{...job,watchContracts:Array(129).fill(eur)}]){
    const h=evmSession(prior,100000)
    Object.assign(h.jobs[0],invalid)
    assert.deepEqual((await h.run()).holdings,prior.holdings)
    assert.equal(h.jobs[0].phase,'failed')
    assert.deepEqual(h.events,[])
  }
})

test('long returns bound log history by chain and establish a new checkpoint for the next short absence',async()=>{
  for(const [chain,width,windows] of [['ethereum',10000,4],['arbitrum',50000,8]]){
    const cfg={[chain]:config[chain]}
    const resume=async(prior,at,head)=>{
      const h=evmSession(prior,at,{cfg,head})
      Object.assign(h.jobs[0],{watchOnly:'all',watchResume:true})
      const state=await h.run()
      assert.equal(state.nativeDetails[chain].watchBlock,head)
      return {...h,state}
    }
    const initial=await resume({},100000,100)
    const long=await resume(initial.state,300000,500000)
    assert.equal(long.ranges.length,windows*2)
    assert(long.ranges.every(r=>r.to-r.from===width-1))
    assert.equal(long.ranges.at(-1).to,500000)
    assert.match(long.jobs[0].warnings.join(' '),/漏列/)
    const short=await resume(long.state,600000,500001)
    assert.equal(short.ranges.length,2)
    assert.deepEqual(short.jobs[0].warnings,[])
    assert.deepEqual(short.batches,[])
  }
})

test('custom-only EVM consent permits a matching transfer and excludes log history and other contracts',async()=>{
  const custom='0x'+'B'.repeat(40),other='0x'+'c'.repeat(40)
  const cfg={ethereum:{...ethereum,tokens:{[custom]:{decimals:6},[other]:{decimals:6}}}}
  const initial={holdings:{ethereum:{[custom]:0,[other]:2}}}
  const h=evmSession(initial,100000,{cfg,balances:{[custom]:3000000}})
  Object.assign(h.jobs[0],{watchOnly:'tokens',watchContracts:[custom.toLowerCase()],watchBlock:100,discoverTokens:false})
  const saved=await h.run()
  assert.equal(saved.holdings.ethereum[custom],3)
  assert.equal(saved.holdings.ethereum[other],2)
  assert.deepEqual(h.reads,[custom])
  assert.deepEqual(h.batches,[])
  assert.deepEqual(h.ranges,[])
  const next=evmSession(saved,200000,{cfg})
  Object.assign(next.jobs[0],{watchOnly:'all',watchResume:true,discoverTokens:false})
  await next.run()
  assert.deepEqual(next.ranges,[])
  assert.deepEqual(next.reads,[custom,other])
})

test('CometBFT requires separate WSS permission. Changing its query drops only the subscription',()=>{
  for(const chain of ['tia','sei','osmosis']){
    const cfg={[chain]:{...config[chain],endpoint:'https://rest.test/?key=private',wss_endpoint:'wss://rpc.test/websocket'}}
    const scope=permissionScope(cfg,chain,cfg[chain].endpoint,false,false)
    const endpoint=watchEndpoint(cfg,chain)
    assert.match(endpoint,/^wss:\/\/[^/?]+\/websocket$/)
    const old={scope,orders:false}
    assert.deepEqual(validApprovals(cfg,{[chain]:old})[chain],old)
    const grants={[chain]:{...old,watchEndpoint:endpoint}}
    assert.deepEqual(validApprovals(cfg,grants),grants)
    cfg[chain].wss_endpoint=endpoint+'?project=two'
    assert.deepEqual(validApprovals(cfg,grants)[chain],old)
    for(const invalid of ['ws://public.test','https://rest.test','wss://u:p@rpc.test','wss://rpc.test/a#b']){
      cfg[chain].wss_endpoint=invalid
      assert.equal(watchEndpoint(cfg,chain),'')
      assert.equal(syncPlan(cfg,grants)[0].remembered,true)
    }
  }
})

test('Cosmos partial reads replace exact sections, remove spent coins and restore missing or changed baselines',async()=>{
  const cfg={tia:{...config.tia,tokens:{other:{decimals:6}}}}
  const end=Date.parse('2030-12-01T02:03:04Z')
  let liquid='1250000',reward='100000.123456789',broken=false
  const respond=event=>{
    const url=event.url
    if(url.includes('/bank/'))return {balances:liquid?[{denom:'utia',amount:liquid},{denom:'other',amount:'1250000'}]:[]}
    if(url.includes('/delegations/'))return {delegation_responses:[{balance:{denom:'utia',amount:'3000000'}}]}
    if(url.includes('/unbonding_'))return {unbonding_responses:[{entries:[{balance:'500000',completion_time:new Date(end).toISOString()}]}]}
    if(url.endsWith('/rewards'))return broken?{}:{total:[{denom:'utia',amount:reward},{denom:'other',amount:'750000'}]}
    throw Error('unexpected endpoint')
  }
  const first=harness(cfg,respond)
  Object.assign(first.jobs[0],{watchOnly:'bank',watchUsage:{requests:4,retries:0,day:19700101}})
  const base=await first.run()
  assert.equal(first.events.length,4)
  assert.equal(base.rpcUsage.tia.WSS,4)
  assert.equal(base.rpcUsage.tia.HTTPS,4)
  assert.deepEqual(base.holdings.tia,{'@native':4.850000123456789,other:2})
  reward='500000'
  const rewards=harness(cfg,respond,base)
  rewards.jobs[0].watchOnly='rewards'
  const next=await rewards.run()
  assert.equal(rewards.events.length,1)
  assert.match(rewards.events[0].url,/\/rewards$/)
  assert.deepEqual(next.holdings.tia,{'@native':5.25,other:2})
  assert.equal(next.nativeDetails.tia.unlockAt,end)
  liquid=null
  const bank=harness(cfg,respond,next)
  bank.jobs[0].watchOnly='bank'
  const spent=await bank.run()
  assert.equal(bank.events.length,1)
  assert.match(bank.events[0].url,/\/bank\//)
  assert.deepEqual(spent.holdings.tia,{'@native':4,other:0.75})
  const move=harness({tia:{...cfg.tia,endpoint:'https://new.test/'}},respond,spent)
  move.jobs[0].watchOnly='bank'
  await move.run()
  assert.equal(move.events.length,4)
  broken=true
  liquid='3000000'
  const bad=harness(cfg,respond,spent)
  bad.jobs[0].watchOnly='bank+rewards'
  const protectedState=await bad.run()
  assert.equal(bad.jobs[0].phase,'failed')
  assert.deepEqual(protectedState.holdings,spent.holdings)
  assert.deepEqual(protectedState.nativeDetails,spent.nativeDetails)
})

test('an Osmosis order check alone clears closed escrow without losing other balances, and cannot override consent',async()=>{
  const cfg={osmosis:config.osmosis}
  const order={owner:config.osmosis.addresses[0],order_id:8,placed_at:1660000000,tick_id:0,orderbookAddress:'osmo1'+'p'.repeat(58),
    order_direction:'ask',status:'open',claim_bounty:'0',base_asset:{symbol:'uosmo'},
    quote_asset:{symbol:'ibc/231FD77ECCB2DB916D314019DA30FE013202833386B1908A191D16989AD80B5A'},
    quantity:'80000000',placed_quantity:'80000000',totalFilled:'0'}
  const first=harness(cfg,event=>event.method==='orders'?{orders:[order],is_best_effort:false}:
    event.url.includes('/bank/')?{balances:[{denom:'uosmo',amount:'3000000'}]}:success(event))
  first.jobs[0].watchOnly='all'
  const base=await first.run()
  assert.equal(base.holdings.osmosis['@native'],83)
  assert.equal(base.nativeDetails.osmosis.orders.rows[0].locked,80)
  const poll=harness(cfg,success,base)
  poll.jobs[0].watchOnly='orders'
  const settled=await poll.run()
  assert.equal(settled.rpcUsage.osmosis.requests,0)
  assert.equal(settled.holdings.osmosis['@native'],3)
  assert.deepEqual(settled.nativeDetails.osmosis.orders.rows,[])
  assert.deepEqual(poll.events.map(e=>e.method),['orders'])
  const denied=harness(cfg,success,base)
  Object.assign(denied.jobs[0],{watchOnly:'rewards+orders',orders:false})
  await denied.run()
  assert.equal(denied.jobs[0].phase,'failed')
  assert.equal(denied.events.length,0)
})

test('maturity reads bank and unbonding together and advances the deadline without querying SQS',async()=>{
  let mature=false
  const cfg={osmosis:config.osmosis}
  const respond=event=>{
    if(event.url.includes('/bank/'))return {balances:[{denom:'uosmo',amount:mature?'3000000':'1000000'}]}
    if(event.url.includes('/unbonding_'))return {unbonding_responses:[{entries:[
      ...mature?[]:[{balance:'2000000',completion_time:'2030-03-01T00:00:00Z'}],
      {balance:'4000000',completion_time:'2030-03-05T00:00:00Z'}
    ]}]}
    return success(event)
  }
  const initial=harness(cfg,respond)
  initial.jobs[0].watchOnly='all'
  const base=await initial.run()
  const prior=base.nativeDetails.osmosis
  assert.equal(prior.unlockAt,Date.parse('2030-03-01T00:00:00Z'))
  mature=true
  const refresh=harness(cfg,respond,base,undefined,200000)
  refresh.jobs[0].watchOnly='bank+unbonding'
  const state=await refresh.run()
  assert.equal(refresh.events.length,2)
  assert.equal(state.holdings.osmosis['@native'],7)
  assert.equal(state.nativeDetails.osmosis.unbonding,4)
  assert.equal(state.nativeDetails.osmosis.liquid,3)
  assert.equal(state.nativeDetails.osmosis.unlockAt,Date.parse('2030-03-05T00:00:00Z'))
  assert.equal(state.nativeDetails.osmosis.ordersAt,prior.ordersAt)
})
