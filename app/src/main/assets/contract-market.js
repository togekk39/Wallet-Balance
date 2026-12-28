import {ethereum,arbitrum} from './vendor/token-contracts.js'
import {evmId} from './price-assets.js'

const markets=new Map()
export function contractMarket(chain,contract){
  if((chain!=='ethereum'&&chain!=='arbitrum')||!evmId(contract))return
  if(!markets.has(chain)){
    const rows=chain==='ethereum'?ethereum():arbitrum()
    markets.set(chain,new Map(rows.map(([id,coingecko,symbol])=>[id,{symbol,coingecko}])))
  }
  return markets.get(chain).get(contract.toLowerCase())
}
