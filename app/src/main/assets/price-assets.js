import osmosis from './vendor/osmosis.js'

// Public identifiers only. Denoms are the Osmosis-side base identifiers in
// cosmos/chain-registry, not the source chain's bank denomination.
export const wrapped={
  solana:'So11111111111111111111111111111111111111112',
  ethereum:'0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
  arbitrum:'0x82af49447d8a07e3bd95bd0d56f35241523fbab1'
}
// Contract, symbol, CoinGecko ID and decimals (detail_platforms[chain]).
const ethereumDefaults=[
  ['0x5F7827FDeb7c20b443265Fc2F40845B715385Ff2','EURCV','societe-generale-forge-eurcv',18],
  ['0xB58E61C3098d85632Df34EecfB899A1Ed80921cB','ZCHF','frankencoin',18]
]
export const evmPresets={
  ethereum:[
    ['0xA0b86991c6218b36c1d19d4a2e9eb0ce3606eb48','USDC','usd-coin',6],
    ...ethereumDefaults
  ],
  arbitrum:[['0xaf88d065e77c8cC2239327C5EDb3A432268e5831','USDC','usd-coin',6]]
}
export const evmPreset=(chain,mint)=>evmPresets[chain]?.find(([id])=>id.toLowerCase()===mint.toLowerCase())
// Consent, progress and balanceOf must cover the same contracts. Keep the
// configured key and rule when the user's YML already includes a default.
export function evmBalanceTokens(chain,tokens={},only){
  const entries=Object.entries(tokens)
  // A single-token check identifies a bundled Ethereum contract. A user
  // label (even an identical ticker) can never select a different contract.
  if(only!==undefined){
    const target=chain==='ethereum'&&ethereumDefaults.find(([,symbol])=>symbol===only)
    if(!target)throw Error('請重新選擇 Ethereum 代幣')
    const [id,symbol,coingecko,decimals]=target
    const matches=entries.filter(([key])=>key.toLowerCase()===id.toLowerCase())
    return matches.length?matches:[[id,{symbol,coingecko,decimals}]]
  }
  if(chain!=='ethereum')return entries
  const configured=new Set(entries.map(([id])=>id.toLowerCase()))
  for(const [id,symbol,coingecko,decimals] of ethereumDefaults){
    if(!configured.has(id.toLowerCase()))entries.push([id,{symbol,coingecko,decimals}])
  }
  return entries
}
export const cosmosDenoms={
  osmosis:'uosmo',
  tia:'ibc/D79E7D83AB399BFFF93433E54FAA480C191248FC556924A2A8351AE2638B3877',
  cosmoshub:'ibc/27394FB092D2ECCD56123C74F36E4C1F926001CEADA9CA97EA622B25F41E5EB2',
  sei:'ibc/71F11BC0AF8E526B80E44172EBA9D3F0A8E03950BB882325435691EBC9450B1D',
  ux:'ibc/67795E528DF67C5606FC20F824EA39A6EF55BA133F4DC79C90A8C47A0901E17C'
}
export const usdcDenoms=[
  'factory/osmo147h5x9pcj7lm0cttlaefx6sqq5vdfnmwfcqxkmjd7exqm9gc7grqhr75m0/alloyed/allUSDC',
  'ibc/498A0751C798A0D9A389AA3691123DADA57DAA4FE165D5C75894505B876BA6E4'
]
// Exact, registry-confirmed Osmosis representations, including the case
// where the wallet scan found the IBC asset before an ID was configured.
const geckoByDenom=new Map([
  [cosmosDenoms.tia,'celestia'],[cosmosDenoms.cosmoshub,'cosmos'],
  [cosmosDenoms.sei,'sei-network'],[cosmosDenoms.ux,'ux-chain'],
  ...usdcDenoms.map(id=>[id,'usd-coin'])
])
export const denomGecko=id=>registeredDenom(id)?geckoByDenom.get(id):undefined
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k)
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
export function validMint(id){
  if(typeof id!=='string'||id.length<32||id.length>44)return false
  // Decode the length without depending on BigInt support in older WebViews.
  const bytes=[]
  for(const c of id){
    let carry=alphabet.indexOf(c)
    if(carry<0)return false
    for(let i=0;i<bytes.length;i++){
      carry+=58*bytes[i]
      bytes[i]=carry&255
      carry>>=8
    }
    while(carry){bytes.push(carry&255);carry>>=8}
  }
  return bytes.length>0&&bytes.length+id.match(/^1*/)[0].length===32
}
export const evmId=id=>typeof id==='string'&&/^0x[a-f0-9]{40}$/i.test(id)&&!/^0x0+$/i.test(id)
const denom=id=>/^(?:u[a-z0-9]{2,24}|ibc\/[A-F0-9]{64}|factory\/osmo1[a-z0-9]{38,64}\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*)$/.test(id)&&id.length<=192
export const registeredDenom=id=>own(osmosis,id)&&denom(id)
export function providerId({chain,assetId}){
  if(typeof assetId!=='string')return null
  if(assetId==='@native'){
    if(own(wrapped,chain))return wrapped[chain]
    if(own(cosmosDenoms,chain)&&registeredDenom(cosmosDenoms[chain]))return cosmosDenoms[chain]
  }
  if(chain==='solana'&&validMint(assetId))return assetId
  if((chain==='ethereum'||chain==='arbitrum')&&evmId(assetId))return assetId.toLowerCase()
  if(chain==='osmosis'&&(registeredDenom(assetId)||/^(ibc|factory)\//.test(assetId)&&denom(assetId)))return assetId
  return null
}
export function identity({chain,mint,assetId=mint}){
  return {chain,assetId:evmId(assetId)?assetId.toLowerCase():assetId}
}
export function spotKey(asset,unit){
  const {chain,assetId}=identity(asset)
  return unit+':'+chain+':'+assetId
}

// Pegs use the base asset's price and history, even at a 1:1 ratio.
export function usesDirectPrice({pegged,multiplier=1}){
  return !pegged&&multiplier===1
}

// A token observed by a balance scan does not thereby become a public
// price target. Only configured or built-in rules, natives and registered denoms do.
export function confirmedAsset(asset){
  if(!asset||!usesDirectPrice(asset))return false
  if(asset.mint!=='@native'&&!asset.quoteApproved&&
     !(asset.chain==='osmosis'&&registeredDenom(asset.mint)))return false
  return !!providerId(identity(asset))
}
