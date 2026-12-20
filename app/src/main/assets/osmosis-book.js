import {tickDepth} from './orders.js'
import {cosmosDenoms,registeredDenom,usdcDenoms,usesDirectPrice} from './price-assets.js'
import {canonicalId} from './quotes.js'
import decimals,{symbols} from './vendor/osmosis.js'

// Public search results have no Osmosis mint. Only map known identities
// to specific chain-registry assets, never a ticker supplied by the wallet.
const publicBases=new Map([
  ['osmosis',cosmosDenoms.osmosis],['cosmos',cosmosDenoms.cosmoshub],
  ['celestia',cosmosDenoms.tia],['sei-network',cosmosDenoms.sei],['ux-chain',cosmosDenoms.ux],
  ['bitcoin','factory/osmo1z6r6qdknhgsc0zeracktgpcxf43j6sekq07nw8sxduc9lg0qjjlqfu25e3/alloyed/allBTC'],
  ['ethereum','factory/osmo1k6c8jln7ejuqwtqmay3yvzrg3kueaczl96pk067ldg8u835w0yhsw27twm/alloyed/allETH'],
  ['solana','factory/osmo1n3n75av8awcnw4jl62n3l48e6e4sxqmaf97w5ua6ddu4s475q5qq9udvx4/alloyed/allSOL'],
  ['tether','factory/osmo1em6xs47hd82806f5cxgyufguxrrc7l0aqx7nzzptjuqgswczk8csavdxek/alloyed/allUSDT'],
  ['dogecoin','factory/osmo10pk4crey8fpdyqd62rsau0y02e3rk055w5u005ah6ly7k849k5tsf72x40/alloyed/allDOGE'],
  ['ripple','factory/osmo1qnglc04tmhg32uc4kxlxh55a5cmhj88cpa3rmtly484xqu82t79sfv94w0/alloyed/allXRP'],
  ['chainlink','factory/osmo18zdw5yvs6gfp95rp74qqwug9yduw2fyr8kplk2xgs726s9axc5usa2vpgw/alloyed/allLINK'],
  ['sui','factory/osmo1nqu7rc5mj5p2cgyfp7gl3lw7kw99cltple3xtzl2cs5fyw0r2tasr7xv48/alloyed/allSUI']
])
const nativeIds=new Map([['solana','solana'],['ethereum','ethereum'],['arbitrum','ethereum'],
  ['tia','celestia'],['sei','sei-network'],['ux','ux-chain']])

export function osmosisKey(asset){
  if(asset.equity||asset.instrument||!usesDirectPrice(asset))return ''
  let base
  if(asset.chain==='osmosis')base=asset.mint==='@native'?cosmosDenoms.osmosis:asset.mint
  else{
    const id=canonicalId(asset.coingecko)
    if(asset.publicQuote||asset.mint==='@native'&&nativeIds.get(asset.chain)===id)base=publicBases.get(id)
  }
  return registeredDenom(base)&&!usdcDenoms.includes(base)?'osmo:'+base:''
}

export function osmosisLabel(denom){
  if(!registeredDenom(denom))return ''
  return denom.includes('/alloyed/')?denom.split('/').pop():symbols[denom]
}

// Pool IDs can change. Match both exact denoms in the canonical directory.
// Prefer allUSDC, or use Noble USDC when no allUSDC market exists.
export function osmosisMarkets(rows){
  if(!Array.isArray(rows)||!rows.length)throw new SyntaxError()
  const markets=new Map(),ids=new Set(),pairs=new Set()
  for(const {base,quote,pool_id:id} of rows){
    if(!Number.isSafeInteger(id)||id<=0||id>9999999999||ids.has(id)||
       typeof base!=='string'||typeof quote!=='string'||base===quote)throw new SyntaxError()
    ids.add(id)
    if(!usdcDenoms.includes(quote)||!registeredDenom(base)||!registeredDenom(quote))continue
    const pair=base+':'+quote
    if(pairs.has(pair))throw new SyntaxError()
    pairs.add(pair)
    if(!markets.has(base)||quote===usdcDenoms[0])markets.set(base,{base,quote,id})
  }
  return markets
}

export function osmosisDepth({base,quote},packet){
  if(!Array.isArray(packet?.ticks)||packet.error||packet.code)throw new SyntaxError()
  const bids=[],asks=[],seen=new Set()
  for(const row of packet.ticks){
    if(seen.has(row.tick_id))throw new SyntaxError()
    seen.add(row.tick_id)
    const {price,bid,ask}=tickDepth(row,decimals[base],decimals[quote])
    if(bid)bids.push([price,bid])
    if(ask)asks.push([price,ask])
  }
  bids.sort((a,b)=>b[0]-a[0])
  asks.sort((a,b)=>a[0]-b[0])
  if(bids.length&&asks.length&&bids[0][0]>asks[0][0])throw new SyntaxError()
  return {bids:bids.slice(0,5),asks:asks.slice(0,5),quote:osmosisLabel(quote)}
}
