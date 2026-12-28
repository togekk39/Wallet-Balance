import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {stockByMint,stockMatches,hasStockMint} from '../app/src/main/assets/stock-identity.js'
import {tracked,validatePositions,positionAssets} from '../app/src/main/assets/basket-assets.js'
import {mints} from '../app/src/main/assets/trade-core.js'
import entries from '../app/src/main/assets/vendor/stock-mints.js'
const {tickers,issuers,tokenOnly}=JSON.parse(readFileSync(new URL('../app/src/main/assets/stock-mints.json',import.meta.url)))
const [,,usdt,,,x,on,apple]=mints
const member=(a,target_pct)=>({mint:a.id,symbol:a.symbol,target_pct,stock:a.stock})
const load=(...assets)=>tracked({name:'Stocks',assets})

test('the offline issuer index matches every native mint, ticker and issuer',()=>{
  assert.equal(entries.flatMap(([, ...ids])=>ids.filter(Boolean)).length,
    Object.values(tickers).flatMap(pins=>Object.keys(pins)).length)
  for(const [ticker,pins] of Object.entries(tickers)){
    for(const [tag,mint] of Object.entries(pins)){
      assert.deepEqual(stockByMint(mint),{ticker,issuer:issuers[tag].name,
        symbol:ticker.replace('-','.')+issuers[tag].suffix})
    }
  }
  assert.deepEqual(stockMatches('nvda').map(a=>a.id),Object.values(tickers.NVDA))
  assert.deepEqual(stockMatches('BRK.B'),stockMatches('BRK-B'))
  assert.equal(stockMatches(x.id)[0].id,x.id)
  assert.equal(stockByMint(usdt.id),undefined)
  for(const [symbol,id,name] of tokenOnly){
    assert.deepEqual(stockByMint(id),{symbol,name,issuer:'xStocks'})
  }
  const mtu={id:'XsQjhmAtvidv654AAcbagbRiPnhibNpdmpirHyefKch',symbol:'MTX.DEx',stock:true}
  for(const q of ['MTX.DEx','mtx-de','MTX.DE',mtu.id])assert.deepEqual(stockMatches(q),[mtu])
  assert(!stockMatches('MTX').some(a=>a.id===mtu.id))
  assert(!hasStockMint('MTX-DE'))
  assert.equal(stockMatches('sarox')[0].id,tickers.SARO.xstocks)
})

test('a repeated tracked target counts once, omitted issuers stay excluded and legacy conflicts need a decision',()=>{
  const bp={mint:tickers.NVDA.backpack,symbol:'renamed',target_pct:60}
  const group=load(member(x,60),member(apple,40),member(on,60),bp)
  assert.deepEqual(group.rows.map(r=>r.weight),['60','40'])
  assert.deepEqual(positionAssets(group.rows[0]).map(a=>a.id),[x.id,on.id,bp.mint])
  validatePositions(group.rows)
  assert.equal(load(member(x),member(on,60)).rows[0].weight,'60')
  const conflict=load(member(x,20),member(on,60),bp).rows[0]
  assert.equal(conflict.conflict,true)
  assert.equal(conflict.weight,'')
  const filtered=load(member(x,60),{...member(on,40),excluded:true})
  assert.deepEqual(filtered.omitted,['NVDAon'])
  assert.equal(filtered.rows[0].weight,'60')
  assert.equal(filtered.rows[0].others,undefined)
})

test('stock names cannot forge membership and explicitly mapped custom instruments share one target',()=>{
  const custom={mint:'11111111111111111111111111111111',symbol:'NVDAon',stock:true,target_pct:100}
  assert.equal(load(member(x,100),custom).rows.length,2)
  const {rows}=load(member(x,100),{...custom,symbol:'NVDA-custom',instrument:{ticker:'NVDA'}})
  assert.equal(rows.length,1)
  assert.equal(rows[0].others[0].manualTicker,'NVDA')
  validatePositions(rows)
  assert.throws(()=>validatePositions([{...rows[0],others:[{...rows[0].others[0],manualTicker:'AAPL'}]}]))
})

test('the 12 mint limit includes all issuers of a shared position',()=>{
  const rows=load(member(x,60),member(on,60)).rows
  const more=Object.entries(tickers).filter(([ticker])=>ticker!=='NVDA').slice(0,11)
    .map(([,pins])=>({asset:{id:Object.values(pins)[0]}}))
  validatePositions(rows.concat(more.slice(0,10)))
  assert.throws(()=>validatePositions(rows.concat(more)))
})
