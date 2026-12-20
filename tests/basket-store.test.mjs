import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mints} from '../app/src/main/assets/trade-core.js'

globalThis.window={location:{origin:'https://togekk39.github.io'}}
const {loadBaskets,saveBaskets,encodeBasket,decodeBasket}=await import('../app/src/main/assets/basket-store.js')
const row=(asset,weight='100')=>({asset,weight})
const source={name:' 核心 ',account:'never share',amount:'5000',rows:[
  {...row({...mints[0],multiplier:123n},'35.50'),balance:4000n},
  row(mints[5],'64.50')
]}
const clean={name:'核心',rows:source.rows.map(({asset:{id,symbol,stock},weight})=>row({id,symbol,stock},weight))}

test('a plain transfer carries only public targets and a name, no signing or order state',()=>{
  const text=encodeBasket(source)
  assert.equal(text,'Luma/1 '+JSON.stringify(clean))
  assert.deepEqual(decodeBasket(' '+text+'\n'),clean)
  assert.deepEqual(decodeBasket('Luma/1 '+JSON.stringify({...clean,account:'ignored',amount:'1'})),clean)
  for(const invalid of ['','Luma/1 ','Luma/2 {}','Luma/1 null',text.slice(0,-1),text+' '.repeat(4096)]){
    assert.throws(()=>decodeBasket(invalid),/Luma\/1/)
  }
})

test('only an explicitly supplied app theme can travel with an allocation, never in saved baskets',async()=>{
  for(const theme of ['light','dark','oled']){
    const text=encodeBasket(source,theme)
    assert.equal(text,'Luma/1 '+JSON.stringify({...clean,theme}))
    const imported=decodeBasket(text)
    assert.deepEqual(imported,{...clean,theme})
    assert.equal(encodeBasket(imported),encodeBasket(source))
    let stored
    window.localStorage={setItem:(_,value)=>{stored=value}}
    await saveBaskets([imported])
    assert.deepEqual(JSON.parse(stored),[clean])
  }
  for(const theme of ['system','app','__proto__','toString','dark&amount=3',['oled'],{id:'light'},null]){
    assert.equal(encodeBasket(source,theme),encodeBasket(source))
    assert.deepEqual(decodeBasket('Luma/1 '+JSON.stringify({...clean,theme})),clean)
  }
})

test('reject forged built-ins, malformed symbols and invalid percentages in pasted and saved data',async()=>{
  const spoof={...mints[3],id:'11111111111111111111111111111111'}
  for(const bad of [{name:' '},{name:'x'.repeat(33)},{name:'A\u202eB'},{rows:[]},{rows:[row(mints[1])]},
    {rows:[row(mints[0],'98')]},{rows:[row(spoof)]},{rows:[row({...mints[0],symbol:'NVDAx'})]},
    {rows:[row({...spoof,symbol:'<img>'})]},{rows:[row({...spoof,symbol:'test',stock:'false'})]}]){
    const basket={...clean,...bad}
    assert.throws(()=>decodeBasket('Luma/1 '+JSON.stringify(basket)))
    let writes=0
    window.localStorage={getItem:()=>JSON.stringify([basket]),setItem:()=>writes++}
    await assert.rejects(loadBaskets())
    await assert.rejects(saveBaskets([basket]))
    assert.equal(writes,0)
  }
})

test('web storage supports explicit save and delete, rejects invalid changes and surfaces storage failures',async()=>{
  const store=new Map()
  window.localStorage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}
  assert.deepEqual(await loadBaskets(),[])
  assert.deepEqual(await saveBaskets([source]),[clean])
  assert.deepEqual([...store.values()],[JSON.stringify([clean])])
  await assert.rejects(saveBaskets([source,clean]))
  await assert.rejects(saveBaskets(Array.from({length:13},(_,i)=>({...source,name:String(i)}))))
  assert.deepEqual(await loadBaskets(),[clean])
  await saveBaskets([])
  assert.equal(store.size,0)
  window.localStorage=null
  await assert.rejects(loadBaskets())
  await assert.rejects(saveBaskets([source]))
})

test('APK reads and replaces only the encrypted basket slot with DOM storage disabled',async()=>{
  window.location.origin='https://appassets.androidplatform.net'
  window.localStorage=null
  const calls=[]
  let data=''
  window.Luma={post:(id,op,value)=>{
    calls.push([op,value])
    if(op==='baskets')data=value
    window.receive(id,true,Buffer.from(op==='read'?data:'').toString('base64'))
  }}
  assert.deepEqual(await loadBaskets(),[])
  await saveBaskets([source])
  assert.deepEqual(await loadBaskets(),[clean])
  await saveBaskets([])
  assert.deepEqual(calls,[['read','baskets'],['baskets',JSON.stringify([clean])],['read','baskets'],['baskets','[]']])
  window.Luma.post=id=>window.receive(id,false,'')
  await assert.rejects(loadBaskets())
  await assert.rejects(saveBaskets([clean]))
})

test('issuer selection survives export and reload without mint balances, quote fields or signatures',async()=>{
  const first={...mints[6],balance:765n},alternate={...mints[5],address:'private',multiplier:1000n}
  const draft={name:'Shared',rows:[{asset:first,weight:'60',others:[alternate]},row(mints[7],'40')]}
  const text=encodeBasket(draft)
  assert.match(text,/^Luma\/2 /)
  assert.doesNotMatch(text,/private|multiplier|balance|signature/)
  const clean=decodeBasket(text)
  assert.equal(clean.rows[0].asset.id,mints[6].id)
  assert.deepEqual(clean.rows[0].others.map(a=>a.id),[mints[5].id])
  assert.deepEqual(clean.rows.map(r=>r.weight),['60','40'])
  let data=''
  window.location.origin='https://togekk39.github.io'
  window.localStorage={setItem:(_,value)=>{data=value},getItem:()=>data}
  await saveBaskets([draft])
  assert.deepEqual(await loadBaskets(),[clean])
  assert.throws(()=>decodeBasket(text.replace('Luma/2','Luma/1')))
})

test('legacy per-mint allocations preserve the funded total once and keep the first buy issuer',async()=>{
  const old={name:'Legacy',rows:[row(mints[6],'19.98'),row(mints[7],'40'),row(mints[5],'40.02')]}
  const migrated=decodeBasket('Luma/1 '+JSON.stringify(old))
  assert.deepEqual(migrated.rows.map(r=>r.weight),['60','40'])
  assert.equal(migrated.rows[0].asset.id,mints[6].id)
  assert.equal(migrated.rows[0].others[0].id,mints[5].id)
  window.location.origin='https://togekk39.github.io'
  window.localStorage={getItem:()=>JSON.stringify([old])}
  assert.deepEqual(await loadBaskets(),[migrated])
  assert.deepEqual(decodeBasket(encodeBasket(migrated)),migrated)
  for(const bad of [row(mints[5],'0'),row(mints[5],'40.001'),row(mints[6],'40.02')]){
    assert.throws(()=>decodeBasket('Luma/1 '+JSON.stringify({...old,rows:[...old.rows.slice(0,2),bad]})))
  }
})

test('the full list of issuers must match the underlying and cannot smuggle in USDC or duplicate mints',()=>{
  for(const other of [mints[1],mints[3],mints[7],mints[5],{...mints[7],manualTicker:'NVDA'},
    {...mints[6],manualTicker:'AAPL'},{...mints[6],symbol:'NVDAx'},{...mints[6],id:'not a mint'}]){
    const basket={name:'Invalid',rows:[{...row(mints[5]),others:[other]}]}
    assert.throws(()=>decodeBasket('Luma/2 '+JSON.stringify(basket)))
  }
})
