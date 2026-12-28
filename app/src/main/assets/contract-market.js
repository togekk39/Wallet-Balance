import {ethereum,arbitrum} from './vendor/token-contracts.js'
import {evmId} from './price-assets.js'

const markets=new Map()
function catalog(chain){
  if(chain!=='ethereum'&&chain!=='arbitrum')throw Error('不支援的合約網路')
  if(!markets.has(chain)){
    const rows=chain==='ethereum'?ethereum():arbitrum()
    markets.set(chain,new Map(rows.map(([id,coingecko,symbol])=>[id,{symbol,coingecko}])))
  }
  return markets.get(chain)
}
export function marketContracts(chain){
  return catalog(chain).keys()
}
export function contractMarket(chain,contract){
  if((chain!=='ethereum'&&chain!=='arbitrum')||!evmId(contract))return
  return catalog(chain).get(contract.toLowerCase())
}
