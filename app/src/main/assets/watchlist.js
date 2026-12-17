import {canonicalId,tokenSymbols,getQuote} from './quotes.js'
import {instrument,tickerPattern,stockQuote} from './equities.js'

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
  return {id:'stock:'+symbol,symbol,equity:true,publicQuote:true}
}

// Only an explicit CoinGecko ID or US ticker can create a new public
// target. Never infer one from a wallet address or a token's display name.
export function customQuote(mode,text){
  return mode==='stock'?stock(text):coin(text)
}
export function watchlist(assets,saved,demo=false){
  const token=new Map(assets.map(a=>[a.id,a])),stocks=new Map()
  const add=a=>{if(a)(a.equity?stocks:token).set(a.id,a)}
  const tracked=assets.filter(a=>a.mint==='@native'||a.coingecko||a.instrument||a.quoteApproved)
  for(const a of tracked)if(a.instrument)add(stock(a.instrument.ticker))
  // Seed only the initial list. An empty saved array is intentional.
  const defaults={
    token:tracked.map(a=>a.id),
    stock:[...stocks.keys()]
  }
  if(demo){
    defaults.token=['solana:@native','ethereum:@native','solana:demo0','solana:demo1','solana:demo3']
    defaults.stock=['stock:NVDA','stock:AAPL','stock:MSFT','stock:TSLA']
    add(coin('bitcoin'))
    add(stock('AMD'))
  }else{
    const configured=new Set(tracked.filter(a=>!a.pegged).map(a=>canonicalId(a.coingecko)))
    for(const id of tokenSymbols.keys())if(!configured.has(id))add(coin(id))
    for(const symbol of Object.keys(companies))add(stock(symbol))
    for(const id of saved?.token||[])if(id.startsWith('coin:'))add(coin(id.slice(5)))
    for(const id of saved?.stock||[])if(id.startsWith('stock:'))add(stock(id.slice(6)))
  }
  const catalog={token,stock:stocks}
  const mode=saved?.mode==='stock'?'stock':'token'
  const list={mode}
  for(const key of ['token','stock']){
    list[key]=[...new Set(saved?.[key]??defaults[key])].filter(id=>catalog[key].has(id))
  }
  return {catalog,list}
}

export function watchQuote(a,unit,cache,example){
  if(!a.publicQuote)return a
  if(!a.equity)return {...a,...(example?example.quote(a):getQuote(a,unit,cache))}
  const q=example?example.stock(a.symbol):stockQuote(cache,a.symbol,unit)
  return {...a,series:[],...q,source:q?'stock':'none'}
}

// The board needs spot prices, even for zero balances. Only a detail page
// requests chart history. A stock symbol never becomes a token price ID.
export function watchTargets(items,detail=false){
  const candidates=items.filter(a=>!a.equity)
  const tickers=new Set(items.filter(a=>a.equity).map(a=>a.symbol))
  return {candidates,tickers,history:detail?candidates:[],stocks:tickers.size>0,basket:!detail}
}
