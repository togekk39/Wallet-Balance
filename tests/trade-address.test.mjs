import {test} from 'node:test'
import assert from 'node:assert/strict'
import {SOL,OSMO} from '../app/src/main/assets/trade-core.js'
import {base58,bech32} from '../app/src/main/assets/vendor/protocol.js'

globalThis.window={}
globalThis.document={addEventListener(){},querySelector(){return null}}
const {TradingDesk}=await import('../app/src/main/assets/trading.js')
const sol={chain:SOL,account:base58.encode(new Uint8Array(32).fill(7)),name:'Solana',methods:[]}
const osmo={chain:OSMO,account:bech32.encode('osmo',bech32.toWords(new Uint8Array(20).fill(2))),name:'Osmosis'}
const copyButtons=desk=>Array.from(desk.render().matchAll(/data-desk="(copy[^"]*)"/g),m=>m[1])

test('a pending sale confirmed after switching tabs refreshes the original chain and signer once',async()=>{
  const syncs=[],hash='A'.repeat(64)
  const desk=new TradingDesk({
    active:()=>false,getAssets:()=>[],onTradeConfirmed:(chain,account)=>syncs.push([chain,account]),
    api:async()=>({tx_response:{txhash:hash,height:'50',code:0}})
  })
  const wallet={...osmo,valid(){}}
  desk.sessions.set(OSMO,wallet)
  desk.sessions.set(SOL,sol)
  desk.reset(OSMO)
  const send=async()=>({chain:OSMO,id:hash,pending:true})
  desk.review({tradeAccount:wallet.account,send},wallet,'Sell',[],'sell')
  await desk.sign()
  assert.deepEqual(syncs,[])
  desk.reset(SOL)
  await desk.action('receipt:0')
  assert.deepEqual(syncs,[['osmosis',osmo.account]])
  await desk.action('receipt:0')
  assert.equal(syncs.length,1)
  desk.review({send:async()=>({chain:OSMO,id:hash})},wallet,'Cancel',[],'sell')
  await desk.sign()
  assert.equal(syncs.length,1)
})

test('Osmosis deposits copy the displayed recipient regardless of session order and reject stale clicks',async t=>{
  const writes=[]
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:value=>writes.push(value)}})
  t.after(()=>{delete navigator.clipboard})
  for(const order of [[sol,osmo],[osmo,sol]]){
    writes.length=0
    const desk=new TradingDesk({active:()=>true,repaint:()=>{},getAssets:()=>[]})
    for(const wallet of order)desk.sessions.set(wallet.chain,wallet)
    desk.reset(OSMO)
    desk.section='funds'
    assert(desk.render().includes(osmo.account))
    const [deposit]=copyButtons(desk)
    await desk.action(deposit)
    assert.deepEqual(writes,[osmo.account])
    desk.screen='accounts'
    const buttons=copyButtons(desk)
    assert.equal(buttons.length,2)
    for(const button of buttons)await desk.action(button)
    assert.deepEqual(writes,[osmo.account,...order.map(w=>w.account)])
    desk.sessions.set(OSMO,{...osmo,account:osmo.account+'x'})
    await desk.action(deposit)
    desk.sessions.delete(OSMO)
    await desk.action(deposit)
    await desk.action('copy')
    assert.equal(writes.length,3)
  }
})
