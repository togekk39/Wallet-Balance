import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mainnet,parseDirectory,refreshDirectory,withNodes} from '../app/src/main/assets/solana-directory.js'
import {syncPlan,permissionScope} from '../app/src/main/assets/sync.js'

const first='https://one.provider.org/', second='https://two.provider.org/'
const official='https://api.mainnet.solana.com/'
const cfg={solana:{addresses:['A'.repeat(44)]},include_spl:true}
const entry=http=>({network:'mainnet',auth:null,http})
const feed=(...endpoints)=>JSON.stringify({endpoints})

test('keep all distinct public keyless HTTPS Solana mainnet origins, prefer independent hosts',()=>{
  const bad=['http://wrong.org','https://a:b@c.org','https://1.2.3.4','https://[::1]','https://localhost',
    'https://private.local','https://bad.org?key=free','https://host.org:443','https://host.org/key',
    'https://host.org#key','https://host.org/\\@other.org','file:///wallet','https://wallet.invalid']
  const fetched=parseDirectory(feed(entry(official),entry(first),entry(mainnet),entry(second),
    entry('HTTPS://ONE.PROVIDER.ORG'),...bad.map(entry),null,{},entry(42),
    {...entry('https://auth.org/'),auth:{type:'header'}},
    {...entry('https://dev.org/'),network:'devnet'}))
  assert.deepEqual(fetched,[first,second,official,mainnet])
  assert.deepEqual(withNodes(cfg,{solanaDirectory:fetched}).solanaNodes,[first,second,official])
})

test('each sync fetches fresh directory with no wallet payload, outages preserve good results',async()=>{
  const calls=[]
  const fetch=async(...args)=>{
    calls.push(args)
    if(calls.length===1)return feed(entry(first))
    if(calls.length===2)return feed(entry(second))
    throw Error('offline')
  }
  assert.deepEqual(await refreshDirectory(fetch,[second],mainnet),{source:'live',urls:[first]})
  assert.deepEqual(await refreshDirectory(fetch,[first],mainnet),{source:'live',urls:[second]})
  assert.deepEqual(await refreshDirectory(fetch,[second],mainnet),{source:'cache',urls:[second]})
  assert.deepEqual(calls,[['solanaDirectory'],['solanaDirectory'],['solanaDirectory']])
  for(const broken of ['{}','not json',feed(entry(mainnet)),feed(entry('http://untrusted.org'))]){
    const result=await refreshDirectory(async()=>broken,[],mainnet)
    assert.equal(result.source,'bundled')
    assert(withNodes(cfg,{solanaDirectory:result.urls}).discovered.length>=2)
  }
})

test('primary-only legacy grants cannot authorize new nodes, changed lists prompt again',()=>{
  const approval=config=>({solana:{scope:permissionScope(config,'solana',mainnet,true),tx:true}})
  const legacy=withNodes(cfg,{solanaNodes:[]})
  assert(legacy.solanaAuto)
  const automatic=withNodes(cfg,{solanaDirectory:[mainnet,first,second]})
  assert.equal(syncPlan(automatic,approval(legacy))[0].remembered,false)
  assert.equal(syncPlan(automatic,approval(automatic))[0].remembered,true)
  const next=withNodes(cfg,{solanaDirectory:[second,first]})
  assert.equal(syncPlan(next,approval(automatic))[0].remembered,false)
  assert.equal(syncPlan(legacy,approval(automatic))[0].remembered,false)
})

test('manual and private configuration and local opt-out survive untrusted YAML extensions',()=>{
  const parsed={...cfg,solanaAuto:true,solanaNodes:[second],discovered:[second],solanaDirectory:[second]}
  assert.deepEqual(withNodes(parsed,{}).solanaNodes,[])
  assert.deepEqual(withNodes(parsed,{solanaDirectory:[second],solanaAuto:false}).solanaNodes,[])
  const manual=first+'path?key=local'
  const profile={solanaNodes:[manual],solanaDirectory:[first,second]}
  assert.deepEqual(withNodes(parsed,profile).solanaNodes,[manual])
  const opted=withNodes(parsed,{...profile,solanaAuto:true})
  assert.deepEqual(opted.solanaNodes,[manual,second])
  assert.deepEqual(opted.discovered,[second])
  assert.equal(withNodes({solana:{endpoint:first}},{solanaDirectory:[second]}).solanaAuto,false)
})
