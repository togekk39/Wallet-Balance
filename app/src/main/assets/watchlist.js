import {canonicalId,tokenSymbols,getQuote} from './quotes.js'
import {compareIssuers,instrument,tickerPattern,stockQuote} from './equities.js'

// Wallet tokens use their full chain/mint identity. A public quote has no
// account, balance, mint or transaction history and never enters the portfolio.
export const companies={
  NVDA:'NVIDIA',AAPL:'Apple',TSLA:'Tesla',MSFT:'Microsoft',AMZN:'Amazon',
  GOOGL:'Alphabet',META:'Meta',AMD:'AMD',TSM:'TSMC',PLTR:'Palantir',
  ASML:'ASML',INTC:'Intel',AVGO:'Broadcom',NFLX:'Netflix',COIN:'Coinbase',
  MSTR:'Strategy',SPY:'SPDR S&P 500 ETF',QQQ:'Invesco QQQ',VOO:'Vanguard S&P 500 ETF',SPCX:'SpaceX'
}
function coin(id){
  const coingecko=canonicalId(id)
  if(!coingecko)return null
  const symbol=tokenSymbols.get(coingecko)||coingecko
  return {id:'coin:'+coingecko,symbol,coingecko,publicQuote:true,instrument:instrument({symbol,coingecko})}
}
function stock(code){
  const symbol=code.trim().toUpperCase().replace('.','-')
  if(!tickerPattern.test(symbol))return null
  return {id:'stock:'+symbol,symbol,equity:true,publicQuote:true,members:[]}
}

// Only an explicit CoinGecko ID or US ticker can create a new public
// target. Never infer one from a wallet address or a token's display name.
export function customQuote(mode,text){
  return mode==='stock'?stock(text):coin(text)
}
// Only IDs, user-entered names and the active selection belong in the vault.
// A stable ID keeps the same list selected across a rename or reorder.
export function newList(lists,name){
  const used=new Set(lists.map(l=>l.id))
  let n=1
  while(used.has('list'+n))n++
  return {id:'list'+n,name,token:[],stock:[]}
}
export function watchSettings(watch,{lists=watch.lists,mode=watch.mode,active=watch.current?.id}={}){
  if(!lists.some(l=>l.id===active))active=lists[0]?.id||''
  return {mode,active,lists}
}
export function watchlist(assets,saved,demo=false){
  const token=new Map(assets.map(a=>[a.id,a])),stocks=new Map()
  const add=a=>{if(a)(a.equity?stocks:token).set(a.id,a)}
  const tracked=assets.filter(a=>a.mint==='@native'||a.coingecko||a.instrument||a.quoteApproved)
  for(const a of tracked)if(a.instrument)add(stock(a.instrument.ticker))
  const walletStocks=new Set(stocks.keys())
  // Upgrade the previous, unnamed pair in place. An empty saved collection
  // means the user deleted the last list and must not reseed the wallet.
  const source=saved?.lists??[{
    ...newList([],''),
    token:saved?.token??(demo?['solana:@native','ethereum:@native','solana:demo0','solana:demo1','solana:demo3']:tracked.map(a=>a.id)),
    stock:saved?.stock??(demo?['stock:NVDA','stock:AAPL','stock:MSFT','stock:TSLA']:[...walletStocks])
  }]
  if(demo){
    add(coin('bitcoin'))
    add(coin('amd-xstock'))
    add(stock('AMD'))
  }else{
    const configured=new Set(tracked.filter(a=>!a.pegged).map(a=>canonicalId(a.coingecko)))
    for(const id of tokenSymbols.keys())if(!configured.has(id))add(coin(id))
    for(const symbol of Object.keys(companies))add(stock(symbol))
    for(const list of source){
      for(const id of list.token)if(id.startsWith('coin:'))add(coin(id.slice(5)))
      for(const id of list.stock)if(id.startsWith('stock:'))add(stock(id.slice(6)))
    }
  }
  // Match the holdings view's issuer set and share ratios when configured.
  // For other tickers use known public tokens, independent of either list.
  for(const a of token.values()){
    const ticker=a.instrument?.ticker
    if(!ticker)continue
    const id='stock:'+ticker
    if(a.publicQuote&&walletStocks.has(id))continue
    if(!stocks.has(id))add(stock(ticker))
    stocks.get(id)?.members.push(a)
  }
  const catalog={token,stock:stocks}
  const mode=saved?.mode==='stock'?'stock':'token'
  const lists=source.map(({id,name,token,stock})=>({id,name,
    token:[...new Set(token)].filter(id=>catalog.token.has(id)),
    stock:[...new Set(stock)].filter(id=>catalog.stock.has(id))
  }))
  const current=lists.find(l=>l.id===saved?.active)||lists[0]
  return {catalog,mode,lists,current}
}

export function watchQuote(a,unit,cache,example,requested=false){
  if(!a.publicQuote)return a
  if(!a.equity)return {...a,...(example?example.quote(a):getQuote(a,unit,cache))}
  const members=a.members.map(m=>watchQuote(m,unit,cache,example))
  const q=requested&&(example?example.stock(a.symbol):stockQuote(cache,a.symbol,unit))
  return {...a,members,...compareIssuers(members,q,requested,Date.now())}
}

// The board needs spot prices, even for zero balances. Only a detail page
// requests chart history. A stock symbol never becomes a token price ID.
export function watchTargets(items,detail=false,requested=false){
  const candidates=items.flatMap(a=>a.equity?a.members:[a])
  const stocks=items.filter(a=>a.equity)
  const tickers=new Set(requested?stocks.map(a=>a.symbol):[])
  const history=detail?[...new Map(candidates.filter(a=>canonicalId(a.coingecko))
    .map(a=>[canonicalId(a.coingecko),a])).values()]:[]
  return {candidates,tickers,history,stocks:stocks.length>0,basket:!detail}
}
