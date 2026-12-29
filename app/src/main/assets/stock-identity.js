// Use the native stock directory's Solana mint pins. Token names and
// remotely supplied ticker labels alone never identify an underlying stock.
import stocks,{issuers,tokenOnly} from './vendor/stock-mints.js'

const byMint=new Map(),tickers=new Set()
for(const [ticker,...ids] of stocks){
  ids.forEach((id,i)=>{
    if(!id)return
    tickers.add(ticker)
    const [issuer,suffix]=issuers[i]
    byMint.set(id,Object.freeze({ticker,issuer,symbol:ticker.replace('-','.')+suffix}))
  })
}
// These verified xStocks can be tracked and traded by mint, but have no
// corresponding US market ticker. Keep them out of stock route queries.
for(const [symbol,id,name] of tokenOnly)byMint.set(id,Object.freeze({symbol,issuer:'xStocks',name}))
export const hasStockMint=ticker=>tickers.has(ticker)
export const stockByMint=id=>byMint.get(id)
export const stockMints=()=>byMint.entries()
export const isXStock=mint=>byMint.get(mint)?.issuer==='xStocks'

// Include locally pinned issuers in an explicit ticker search, even if the
// portfolio doesn't hold their mint yet. These are not availability quotes.
export function stockMatches(query){
  if(!query)return []
  const match=query.toUpperCase().replace('.','-'),rows=[]
  for(const [id,{ticker,symbol}] of byMint){
    const code=symbol.toUpperCase().replace('.','-')
    // Only tokenOnly xStocks lack a ticker. Drop the final x, keeping .DE.
    const underlying=ticker??code.slice(0,-1)
    if(match===underlying||match===code||query===id)
      rows.push({id,symbol,stock:true})
  }
  return rows
}
