import {canonicalId,tokenSymbols,getQuote} from './quotes.js'
import {compareIssuers,instrument,tickerPattern,stockQuote} from './equities.js'
import {directory,findListings,mintListings} from './market-directory.js'
import {confirmedAsset,identity,spotKey} from './price-assets.js'
import stockTokens from './vendor/stock-tokens.js'

// A public quote has no account, balance or transaction history and never
// enters the portfolio. A mint-based quote shares the wallet's chain ID.
export const companies={
  NVDA:'NVIDIA',AAPL:'Apple',TSLA:'Tesla',MSFT:'Microsoft',AMZN:'Amazon',
  GOOGL:'Alphabet',META:'Meta',AMD:'AMD',TSM:'TSMC',PLTR:'Palantir',
  ASML:'ASML',INTC:'Intel',AVGO:'Broadcom',NFLX:'Netflix',COIN:'Coinbase',
  MSTR:'Strategy',SPY:'SPDR S&P 500 ETF',QQQ:'Invesco QQQ',VOO:'Vanguard S&P 500 ETF',SPCX:'SpaceX'
}
function coin(id){
  const coingecko=canonicalId(id)
  if(!coingecko)return null
  const known=tokenSymbols.get(coingecko)
  const symbol=known||directory('token').get(coingecko)?.symbol||coingecko
  return {id:'coin:'+coingecko,symbol,coingecko,publicQuote:true,
    instrument:known?instrument({symbol,coingecko}):null}
}
function stock(code){
  const symbol=code.trim().toUpperCase().replace('.','-')
  if(!tickerPattern.test(symbol))return null
  return {id:'stock:'+symbol,symbol,equity:true,publicQuote:true,members:[]}
}

// Restore an exact, bundled Solana identity. Arbitrary addresses and symbols
// cannot authorize a quote, and search hits never become issuer averages.
export function mintQuote(id){
  if(!id.startsWith('solana:'))return null
  const listing=mintListings().get(id.slice(7))
  return listing?{...listing,id,chain:'solana',stock:true,publicQuote:true,quoteApproved:true}:null
}

// Only an explicit CoinGecko ID or US ticker can create a new public
// target. Never infer one from a wallet address or a token's display name.
export function customQuote(mode,text){
  return mode==='stock'?stock(text):coin(text)
}

const quoteKey=a=>a.equity?a.symbol:canonicalId(a.coingecko)
export function searchWatch(catalog,mode,text,{saved=new Set(),hideSaved=false,limit=40,extra=()=>false}={}){
  const term=text.trim()
  // The saved set follows the user's drag order. Promote matching members before
  // pagination, keeping the remaining catalog and public directory in rank order.
  function savedFirst(entries,matches){
    if(!saved.size||hideSaved||matches?.size===0)return entries
    const first=[]
    for(const id of saved){
      if(catalog.has(id)&&(!matches||matches.has(id)))first.push(catalog.get(id))
    }
    return first.concat(entries.filter(a=>typeof a==='string'||!saved.has(a.id)))
  }
  if(!term){
    const items=savedFirst([...catalog.values()])
    const covered=new Set(items.filter(a=>!a.pegged).map(quoteKey))
    // Keep existing suggestions at the top, then page through the directory.
    for(const key of directory(mode).keys()){
      if(covered.has(key))continue
      if(limit--<=0)return {items,more:true}
      items.push(customQuote(mode,key))
    }
    return {items,more:false}
  }
  // Match chain-specific items first, keeping distinct wallet identities.
  // Never duplicate them as generic quotes or add search hits to the wallet.
  const q=term.toLowerCase(),hits=findListings(mode,term),covered=new Set(),matches=new Set()
  const groups=[[],[],[],[]]
  // Search the mint index only on demand. The catalog already contains any
  // saved or held rows, which keep their local labels and list order.
  const mints=new Map()
  if(mode==='token'){
    const code=q.replace('-','.')
    for(const {mint,symbol,name} of mintListings().values()){
      const s=symbol.toLowerCase(),n=name.toLowerCase()
      const rank=mint===term||s===code?0:n===q?1:s.startsWith(code)||n.startsWith(q)?2:
        s.includes(code)||n.includes(q)?3:null
      if(rank!=null)mints.set('solana:'+mint,rank)
    }
  }
  for(const a of catalog.values()){
    const key=quoteKey(a)
    if(!a.pegged)covered.add(key)
    const symbol=a.symbol.toLowerCase()
    let rank=mints.get(a.id)??hits.get(key)
    const company=companies[a.instrument?.ticker||key]
    if(symbol===q||key===q||typeof company==='string'&&company.toLowerCase()===q)rank=0
    else if(rank==null){
      if(symbol.startsWith(q)||key.startsWith(q))rank=2
      else if(symbol.includes(q)||key.includes(q)||extra(a,term))rank=3
      else continue
    }
    if(saved.has(a.id)){
      matches.add(a.id)
      if(hideSaved)continue
    }
    groups[rank].push(a)
  }
  for(const [id,rank] of mints)if(!catalog.has(id))groups[rank].push(mintQuote(id))
  for(const [key,rank] of hits)if(!covered.has(key))groups[rank].push(key)
  const rank=groups.findIndex(group=>group.length)
  const found=savedFirst(groups.flat(),matches)
  const items=found.slice(0,limit).map(hit=>typeof hit==='string'?customQuote(mode,hit):hit)
  // Keep explicit manual input for newly listed IDs separate from results.
  const custom=customQuote(mode,term)
  const key=custom?.coingecko||custom?.symbol
  const manual=custom&&!covered.has(key)&&!hits.has(key)&&!groups[0].length&&!groups[1].length
  return {items,matches,more:found.length>limit,rank,manual:manual?custom:null}
}
// Only IDs, user-entered names and the active selection belong in the vault.
// A stable ID keeps the same list selected across a rename or reorder.
export function newList(lists,name){
  const used=new Set(lists.map(l=>l.id))
  let n=1
  while(used.has('list'+n))n++
  return {id:'list'+n,name,token:[],stock:[]}
}
// Apply only explicit selections. A removal and an addition can leave the
// length unchanged, so compare membership instead of the final count.
export function editListMembers(list,mode,edits){
  const next=new Set(list[mode])
  let changed=false
  for(const [id,include] of edits){
    if(next.has(id)===include)continue
    if(include)next.add(id)
    else next.delete(id)
    changed=true
  }
  return changed?{...list,[mode]:[...next]}:list
}
// Preserve untouched arrays so other lists don't restart the active price stream.
export function updateMemberships(lists,mode,ids,changes){
  return lists.map(list=>{
    if(!changes.has(list.id))return list
    return editListMembers(list,mode,ids.map(id=>[id,changes.get(list.id)]))
  })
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
  }
  for(const list of source){
    for(const id of list.token){
      if(id.startsWith('coin:'))add(coin(id.slice(5)))
      else if(!token.has(id))add(mintQuote(id))
    }
    for(const id of list.stock)if(id.startsWith('stock:'))add(stock(id.slice(6)))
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
  const savedIds=new Set(lists.flatMap(l=>[...l.token,...l.stock]))
  return {catalog,mode,lists,current,savedIds}
}

export function watchQuote(a,unit,cache,example,requested=false,useChain=true){
  if(!a.publicQuote)return a
  if(!a.equity)return {...a,...(example?example.quote(a)??{price:null,time:null,change:null,series:[]}:getQuote(a,unit,cache,useChain))}
  const members=a.members.map(m=>watchQuote(m,unit,cache,example,false,useChain))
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

// All stock tabs participate, even in token mode. Keep the expanded issuer
// set local to notifications. It must never change holdings or issuer averages.
export function liquidityTargets(watch){
  const stocks=new Set(watch.lists.flatMap(list=>list.stock))
  const tokens=new Map(),covered=new Set()
  function add(token){
    tokens.set(spotKey(token,'USD'),token)
    covered.add(token.instrument.ticker)
  }
  for(const id of stocks){
    const stock=watch.catalog.stock.get(id)
    if(!stock)continue
    const ticker=stock.symbol
    for(const [suffix,solana,ethereum,arbitrum] of stockTokens[ticker]||[]){
      const instrument={ticker,issuer:suffix==='x'?'xStocks':'Ondo'}
      const symbol=ticker.replace('-','.')+suffix
      add({chain:'solana',mint:solana,symbol,instrument})
      add({chain:'ethereum',mint:ethereum,symbol,instrument})
      if(arbitrum)add({chain:'arbitrum',mint:ethereum,symbol,instrument})
    }
    for(const token of stock.members){
      if(!['solana','ethereum','arbitrum'].includes(token.chain)||token.mint==='@native'||
          !confirmedAsset(token))continue
      add({chain:token.chain,mint:token.mint,symbol:token.symbol,instrument:token.instrument})
    }
  }
  return {tokens,stocks:stocks.size,covered:covered.size,assets:[...tokens.values()].map(identity)}
}
