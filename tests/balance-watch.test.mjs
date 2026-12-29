import {test} from 'node:test'
import assert from 'node:assert/strict'
import {balanceWatch} from '../app/src/main/assets/balance-watch.js'

function harness(chain){
  let at=1000000,id=0
  const timers=new Map(),calls=[],updates=[]
  const feed=balanceWatch({chain,
    listen:async data=>{calls.push(data?JSON.parse(data):null);return 'ok'},
    refresh:()=>{if(feed.due)updates.push({watchOnly:feed.due,...feed.take()})},
    paint(){},now:()=>at,later(fn,ms){timers.set(++id,{time:at+ms,fn});return id},cancel:key=>timers.delete(key)
  })
  const tick=ms=>{
    const end=at+ms
    for(;;){
      const [key,next]=[...timers].sort((a,b)=>a[1].time-b[1].time)[0]||[]
      if(!next||next.time>end)break
      timers.delete(key);at=next.time;next.fn()
    }
    at=end
  }
  return {feed,calls,updates,tick}
}

test('no prior opt-in, no WSS. Coalesce confirmed changes, including during startup and in-flight reads',()=>{
  const {feed,calls,updates,tick}=harness()
  feed.configure('',true)
  assert.equal(calls.length,0)
  feed.configure('one',true)
  const id=calls[0].token
  feed.event(id,'sent',0,3)
  feed.event(id,'spl',25,3)
  assert.equal(feed.due,'')
  feed.event(id,'ready',0,3)
  const startup=feed.take()
  assert.equal(startup.watchUsage.requests,3)
  assert.equal(startup.watchSlot,25)
  tick(6000)
  assert.deepEqual(updates,[])
  feed.event(id,'sol',26,3)
  tick(900)
  feed.event(id,'spl',27,3)
  feed.event(id,'sol',26,3)
  tick(300)
  assert.deepEqual(updates,[{watchOnly:'all',watchSlot:27}])
  feed.event(id,'spl',28,3)
  tick(5000)
  assert.deepEqual(updates[1],{watchOnly:'spl',watchSlot:28})
  tick(86400000)
  assert.deepEqual(updates.slice(2),[{watchOnly:'all'}])
})
test('background and replacement cancel timers and ignore late messages. One baseline per foreground connection',()=>{
  const {feed,calls,updates,tick}=harness()
  feed.configure('one',true)
  feed.event(1,'ready',0,1)
  tick(0)
  feed.event(1,'sol',11,1)
  feed.configure('one',false)
  assert.deepEqual(calls,[{scope:'one',token:1},null])
  feed.event(1,'error',0,1,'CLOSED')
  tick(86400000)
  assert.equal(calls.length,2)
  assert.equal(updates.length,1)
  feed.configure('one',true)
  feed.configure('one',true)
  feed.event(1,'ready',0,1)
  feed.event(2,'ready',0,1)
  tick(10)
  assert.equal(updates.length,2)
  assert.equal(updates[1].watchSlot,undefined)
  feed.configure('two',true)
  feed.event(2,'spl',111,1)
  feed.configure('',true)
  tick(86400000)
  assert.equal(feed.phase,'off')
  assert.equal(updates.length,2)
})
test('failed upgrade falls back once, honors retry delay, then snapshots on a successful resubscription',()=>{
  const {feed,calls,updates,tick}=harness()
  feed.configure('one',true)
  feed.event(1,'error',0,0,'HTTP_429',60000)
  tick(59999)
  assert.equal(calls.length,2)
  assert.equal(updates[0].watchUsage.issue,'HTTP_429')
  tick(1)
  feed.event(2,'sent',0,3)
  tick(7000) // no acknowledgements
  assert.equal(updates.length,1)
  assert.equal(feed.issue,'TIMEOUT')
  tick(4000)
  feed.event(3,'ready',0,3)
  tick(0)
  assert.equal(updates.length,2)
  assert.equal(updates[1].watchUsage.requests,6)
  assert.equal(updates[1].watchUsage.retries,6)
  assert.equal(updates[1].watchUsage.issue,'')
  feed.event(3,'error',0,3,'CLOSED')
  tick(8000)
  feed.event(4,'error',0,3,'METHOD')
  tick(300000)
  assert.equal(updates[2].watchUsage.issue,'METHOD')
  assert.equal(feed.phase,'fallback')
  assert.equal(calls.filter(Boolean).length,4)
})

const first='0x'+'a'.repeat(40),second='0x'+'1'.repeat(40)
for(const chain of ['ethereum','arbitrum']){
  test(chain+' coalesces transfer logs across owners and refreshes only ETH at five minute intervals',()=>{
    const {feed,calls,updates,tick}=harness(chain)
    feed.configure('wallet',true)
    feed.event(1,'sent',0,1)
    feed.event(1,'sent',0,3)
    feed.event(1,'erc20',98,3,'',0,first)
    feed.event(1,'ready',0,3)
    tick(0)
    assert.equal(updates[0].watchUsage.requests,3)
    assert.equal(updates[0].watchResume,true)
    assert.deepEqual(updates[0].watchContracts,[first])
    tick(299999)
    assert.equal(updates.length,1)
    tick(1)
    assert.deepEqual(updates.at(-1),{watchOnly:'native'})
    tick(299000)
    feed.event(1,'erc20',100,3,'',0,first)
    feed.event(1,'erc20',101,3,'',0,first.toUpperCase())
    feed.event(1,'erc20',99,3,'',0,second)
    feed.event(1,'erc20',102,3,'',0,'0x'+'0'.repeat(40))
    feed.event(1,'erc20',103,3,'',0,'not-an-address')
    tick(1200)
    assert.equal(updates.length,3)
    assert.deepEqual(updates.at(-1),{watchOnly:'tokens',watchBlock:101,watchContracts:[first,second]})
    feed.event(1,'erc20',0,3,'',0,second)
    tick(5000)
    assert.deepEqual(updates.at(-1),{watchOnly:'tokens',watchContracts:[second]})
    feed.configure('wallet',false)
    feed.event(1,'erc20',150,3,'',0,first)
    tick(86400000)
    assert.equal(updates.length,4)
    feed.configure('wallet',true)
    feed.event(2,'ready',0,3)
    tick(0)
    assert.equal(updates[4].watchResume,true)
    assert.equal(updates[4].watchContracts,undefined)
    feed.event(2,'error',0,3,'CLOSED')
    tick(2000)
    feed.event(3,'ready',0,3)
    tick(0)
    assert.equal(updates.at(-1).watchUsage.retries,3)
    assert.equal(updates.at(-1).watchResume,true)
    feed.configure('',true)
    tick(86400000)
    assert.equal(calls.length,6)
    assert.equal(updates.length,6)
  })
}
test('without an ERC-20 grant or after subscription refusal keep ETH on schedule without repeated socket attempts',()=>{
  for(const subscribe of [false,true]){
    const {feed,calls,updates,tick}=harness('ethereum')
    feed.configure('wallet',true,subscribe)
    if(subscribe)feed.event(1,'error',0,3,'METHOD')
    tick(600000)
    assert.equal(feed.phase,subscribe?'fallback':'native')
    assert.equal(calls.filter(Boolean).length,Number(subscribe))
    assert.deepEqual(updates.map(j=>j.watchOnly),['all','native','native'])
    assert.equal(updates[0].watchResume,true)
    assert.equal(updates[2].watchResume,undefined)
  }
})

test('the daily EVM check follows scan completion, including a slow initial scan and a manual reset',()=>{
  const {feed,updates,tick}=harness('arbitrum')
  const day=86400000
  feed.configure('wallet',true)
  feed.event(1,'ready',0,3)
  tick(6000)
  feed.configure('wallet',true,true,1006000)
  tick(day-1)
  const checks=()=>updates.filter(j=>j.watchResume).length
  assert.equal(checks(),1)
  tick(1)
  assert.equal(checks(),2)
  tick(30000)
  feed.configure('wallet',true,true,1006000+day+30000)
  tick(day-1)
  assert.equal(checks(),2)
  tick(1)
  assert.equal(checks(),3)
})
