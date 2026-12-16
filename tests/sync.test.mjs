import {test} from 'node:test'
import assert from 'node:assert/strict'
import {runSync, syncPlan, permissionScope} from '../app/src/main/assets/sync.js'
import {nodeRequests} from '../app/src/main/assets/retry.js'

// Synthetic data only. The harness deliberately yields on every bridge call
// to exercise the single-endpoint gate and concurrent profile commits.
const owner='A'.repeat(44)
const bob='B'.repeat(44)
const eth='0x'+'a'.repeat(40)
const solana={addresses:[owner],endpoint:'https://sol.test/node?key=example'}
const ethereum={addresses:[eth],endpoint:'https://eth.test/'}
const cosmos=prefix=>({addresses:[prefix+'1'+'x'.repeat(38)],endpoint:'https://'+prefix+'.test/'})
const config={solana,ethereum,arbitrum:{...ethereum,endpoint:'https://arb.test/'},
  tia:cosmos('celestia'),sei:cosmos('sei'),osmosis:cosmos('osmo'),ux:cosmos('umee')}
const tick=()=>new Promise(resolve=>setImmediate(resolve))
const failure=(status,retryAfterMs=0)=>Object.assign(Error('HTTP '+status),{status,retryAfterMs})
function success({url,method}){
  if(method==='getBalance')return {result:{value:1e9}}
  if(method==='getTokenAccountsByOwner'||method==='getProgramAccounts')return {result:{value:[]}}
  if(method==='eth_getBalance')return {result:'0xde0b6b3a7640000'}
  if(url.includes('/cosmos/bank/'))return {balances:[]}
  if(url.includes('/unbonding_delegations'))return {unbonding_responses:[]}
  if(url.includes('/delegations/'))return {delegation_responses:[]}
  if(url.includes('/rewards'))return {total:[]}
  if(url.includes('/registered_tokens'))return {registry:[]}
  if(url.includes('/account_balances'))return {collateral:[],borrowed:[]}
  throw Error('Unexpected request')
}

function harness(cfg,respond,initial={}){
  let profile={dates:{},holdings:{},costs:{},sync:{},rows:[],...initial}
  let gate='',writing=false,clock=100000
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
    async call(op,value){
      if(op==='node'){
        if(value&&gate)violations.push('node changed without close')
        gate=value
        return
      }
      if(op!=='query')throw Error('Invalid bridge operation')
      const {url,body}=JSON.parse(value)
      const rpc=body?JSON.parse(body):{}
      const event={url,body,...rpc,at:clock}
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

test('seven chains share the native gate without losing writes and retry both GET and POST',async()=>{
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
  h.options.timing.pause=ms=>new Promise(resolve=>{release=()=>resolve(pause(ms))})
  const finished=h.run()
  for(let i=0;i<20&&h.jobs[1].phase!=='done';i++)await tick()
  assert.equal(h.jobs[1].phase,'done')
  assert.equal(h.events.length,2)
  assert.equal(h.jobs[0].wait.status,429)
  release()
  const state=await finished
  assert.equal(h.events[2].at-h.events[0].at,10000)
  assert.equal(h.events[2].body,h.events[0].body)
  assert.equal(state.holdings.solana['@native'],1)
})

test('429 is bounded, preserves the previous balance and date, and manual retry skips successes',async()=>{
  let limited=true
  const h=harness({solana,ethereum},event=>{
    if(limited&&event.method==='getBalance')return {error:{code:429,message:'do not expose secret'}}
    return success(event)
  },{holdings:{solana:{'@native':17}},dates:{solana:8}})
  const first=await h.run()
  assert.equal(h.jobs[0].phase,'failed')
  assert.equal(h.jobs[0].error.status,429)
  assert.equal(h.jobs[0].error.retries,3)
  assert(!h.jobs[0].error.message.includes('secret'))
  assert.equal(h.events.filter(e=>e.method==='getBalance').length,4)
  assert.deepEqual(h.waits.map(w=>w.until-w.at),[2000,4000,8000])
  assert.deepEqual(first.holdings.solana,{'@native':17})
  assert.equal(first.dates.solana,8)
  assert.equal(first.holdings.ethereum['@native'],1)
  limited=false
  const next=await h.run()
  assert.equal(next.holdings.solana['@native'],1)
  assert.equal(h.events.filter(e=>e.method==='eth_getBalance').length,1)
  assert.equal(h.events.at(-1).at,first.cooldowns['https://sol.test'].until)
})

test('long server cooldown is retained across restarts and shared by paths on the same host',async()=>{
  const cfg={ethereum,arbitrum:{...ethereum,endpoint:'https://eth.test/different'}}
  const h=harness(cfg,()=>{throw failure(429,90000)})
  const snapshot=await h.run()
  assert.equal(h.events.length,1)
  assert(h.jobs.every(j=>j.error.retryAt===190000))
  const again=harness(cfg,success,snapshot)
  await again.run()
  assert.equal(again.events.length,0)
  assert.equal(again.jobs[0].error.status,429)
})

test('a chain stops before exceeding its cumulative wait budget or sending early',async()=>{
  const h=harness({solana},()=>{throw failure(429,40000)})
  await h.run()
  assert.equal(h.events.length,2)
  assert.equal(h.events[1].at-h.events[0].at,40000)
  assert.equal(h.jobs[0].error.retries,1)
  assert.equal(h.jobs[0].error.retryAt-h.events[1].at,40000)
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
      return {error:{code:-32005,message:'node is behind'}}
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
  const state=await h.run()
  assert.equal(h.jobs[0].phase,'failed')
  assert.equal(state.holdings.solana['@native'],200)
  assert.equal(h.events[6].method,'getProgramAccounts')
  for(let i=1;i<h.events.length;i++)assert(h.events[i].at-h.events[i-1].at>=350)
})

test('rate-limited detail leaves a durable cursor, retry fetches no successful detail or balance again',async()=>{
  const first='C'.repeat(88),last='D'.repeat(88),mint='E'.repeat(44)
  let limited=true
  const h=harness({solana,include_spl:true},event=>{
    if(event.method==='getSignaturesForAddress'){
      return {result:event.params[1].until?[]:[{signature:first,slot:2},{signature:last,slot:1}]}
    }
    if(event.method!=='getTransaction')return success(event)
    const signature=event.params[0]
    if(signature===last&&limited)throw failure(429)
    return {result:{transaction:{signatures:[signature]},blockTime:1700000000,
      meta:{err:null,preTokenBalances:[],postTokenBalances:[{owner,mint,accountIndex:1,uiTokenAmount:{amount:'1',decimals:0}}]}}}
  })
  const checkpoint=await h.run()
  assert.equal(h.jobs[0].balancesSaved,true)
  assert.equal(h.jobs[0].phase,'failed')
  assert.deepEqual(checkpoint.rows.map(r=>r.signature),[first])
  assert.equal(checkpoint.sync[owner].pending[0].signature,last)
  limited=false
  const final=await h.run()
  assert(final.sync[owner].complete)
  assert.equal(final.rows.length,2)
  assert.equal(h.events.filter(e=>e.method==='getBalance').length,1)
  assert.equal(h.events.filter(e=>e.method==='getTransaction'&&e.params[0]===first).length,1)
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
