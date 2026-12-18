// Opt in with node tests/live-quotes.mjs. No wallet or API key is used.
// Check real CoinGecko samples separately from the offline regression suite.
import assert from 'node:assert/strict'
import {setTimeout as sleep} from 'node:timers/promises'
import {refreshPrices,refreshHistory,getQuote} from '../app/src/main/assets/quotes.js'
import {chartWindow,historyGap} from '../app/src/main/assets/chart.js'

const id='nvidia-xstock',asset={coingecko:id}
const units={EUR:null,TIA:'celestia',SOL:'solana',ATOM:'cosmos',OSMO:'osmosis'}
const cache={},charts=new Map(),spots=new Map()
let next=0

async function get(url){
  const {origin,pathname,searchParams:params}=new URL(url)
  if(origin!=='https://api.coingecko.com')throw Error('CoinGecko only')
  for(let attempt=0;attempt<3;attempt++){
    await sleep(Math.max(0,next-Date.now()))
    const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(20000)})
    next=Date.now()+13000
    if(response.status===429){
      const delay=Number(response.headers.get('Retry-After'))||60
      next=Date.now()+Math.max(60,delay)*1000
      console.warn('CoinGecko 429, retry after',Math.max(60,delay),'seconds')
      await response.body?.cancel()
      continue
    }
    if(!response.ok)throw Error('CoinGecko HTTP '+response.status)
    const data=await response.json()
    if(pathname.endsWith('/simple/price'))spots.set(params.get('vs_currencies'),data)
    else charts.set(pathname.split('/')[4]+':'+params.get('vs_currency'),new Map(data.prices))
    return data
  }
  throw Object.assign(Error('CoinGecko 429'),{status:429})
}

for(const [unit,base] of Object.entries(units)){
  // Use the same public price batch and shared 90-day page as Overview.
  spots.clear()
  assert.equal(await refreshPrices([asset],unit,cache,get,true,null,false),1,unit+' spot missing')
  const direct=unit==='EUR'||unit==='SOL'
  const vs=direct?unit.toLowerCase():'usd'
  const spot=spots.get(direct?vs+',usd':'usd')
  const expected=direct?spot[id][vs]:spot[id].usd/spot[base].usd
  const price=getQuote(asset,unit,cache).price
  assert.ok(Math.abs(price/expected-1)<1e-10,unit+' spot mismatch')
  assert.equal(await refreshHistory(asset,unit,cache,get,30,false,true),1,unit+' history missing')
  const now=Date.now()
  const view=chartWindow(getQuote(asset,unit,cache).series,30,now)
  const values=charts.get(id+':'+vs),reference=direct?null:charts.get(base+':usd')
  let checked=0
  for(const [t,p] of view.points){
    // Compare only exact source timestamps, excluding the independent live tick.
    if(!values?.has(t)||!direct&&!reference?.has(t))continue
    const target=direct?values.get(t):values.get(t)/reference.get(t)
    assert.ok(Math.abs(p/target-1)<1e-10,unit+' mismatch at '+new Date(t).toISOString())
    checked++
  }
  assert.ok(checked>600,unit+' insufficient matching hourly prices: '+checked)
  assert.equal(historyGap(view.points,view.from,view.to,now),null,unit+' monthly chart has a gap')
  console.log(new Date(spot[id].last_updated_at*1000).toISOString(),unit,price,checked,'matched points')
}
