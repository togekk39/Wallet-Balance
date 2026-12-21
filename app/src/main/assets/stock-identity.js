// Use the native stock directory's Solana mint pins. Token names and
// remotely supplied ticker labels alone never identify an underlying stock.
import stocks,{issuers} from './vendor/stock-mints.js'

const byMint=new Map(),tickers=new Set()
for(const [ticker,...ids] of stocks){
  ids.forEach((id,i)=>{
    if(!id)return
    tickers.add(ticker)
    const [issuer,suffix]=issuers[i]
    byMint.set(id,Object.freeze({ticker,issuer,symbol:ticker.replace('-','.')+suffix}))
  })
}
export const hasStockMint=ticker=>tickers.has(ticker)
export const stockByMint=id=>byMint.get(id)

// Include locally pinned issuers in an explicit ticker search, even if the
// portfolio doesn't hold their mint yet. These are not availability quotes.
export function stockMatches(query){
  if(!query)return []
  const match=query.toUpperCase().replace('.','-'),rows=[]
  for(const [id,{ticker,symbol}] of byMint){
    if(match===ticker||match===symbol.toUpperCase().replace('.','-')||query===id)
      rows.push({id,symbol,stock:true})
  }
  return rows
}
