import {SOL_MINT,check,mints,solKey,t} from './trade-core.js'
import {stockByMint} from './stock-identity.js'

// One row is one target. The first mint receives all buys for that target.
// Additional mints contribute to the valuation and may be sold pro rata.
export const positionAssets=row=>[row.asset,...(row.others||[])]
export const tickerOf=asset=>stockByMint(asset?.id)?.ticker||asset?.manualTicker
export const positionKey=asset=>tickerOf(asset)?'stock:'+tickerOf(asset):asset?.id
export const tokenCount=rows=>rows.reduce((n,r)=>n+1+(r.others?.length||0),0)
export const hasMint=(rows,id)=>rows.some(r=>positionAssets(r).some(a=>a.id===id))

export function validatePositions(rows){
  const seen=new Set(),keys=new Set()
  check(tokenCount(rows)<=12,t('每組最多 12 種代幣，含不同發行商。','Up to 12 tokens, including all issuers.'))
  for(const row of rows){
    check(row.others===undefined||Array.isArray(row.others))
    const key=positionKey(row.asset)
    check(!keys.has(key),t('同一股票只需設定一個比重。','Use one weight per stock.'))
    keys.add(key)
    for(const a of positionAssets(row)){
      check(solKey(a?.id)&&a.id!==mints[1].id,
        t('請選擇 USDC 以外的 Solana 資產。','Choose Solana assets other than USDC.'))
      check(!seen.has(a.id),t('每項資產只能加入一次。','Each asset can only be added once.'))
      if(a.manualTicker!==undefined){
        check(a.stock===true&&!stockByMint(a.id)&&!mints.some(m=>m.id===a.id)&&
          typeof a.manualTicker==='string'&&/^[A-Z]{1,6}(?:-[A-Z])?$/.test(a.manualTicker))
      }
      check(positionKey(a)===key,t('只能合併同一檔股票。','Only issuers of the same stock can share a target.'))
      seen.add(a.id)
    }
  }
}

export function basketAsset(asset,instrument){
  const builtIn=mints.find(a=>a.id===asset.id)
  if(builtIn)return {...builtIn}
  const pin=stockByMint(asset.id)
  if(pin)return {...asset,symbol:pin.symbol,stock:true}
  // Only a local portfolio rule can supply a custom mapping. A token name
  // or a Jupiter search result alone never joins an existing stock position.
  if(instrument?.ticker)return {...asset,stock:true,manualTicker:instrument.ticker}
  return {...asset}
}

export function appendAsset(rows,asset,weight=''){
  const key=positionKey(asset)
  const position=rows.find(r=>positionKey(r.asset)===key)
  if(position){
    position.others??=[]
    position.others.push(asset)
    return position
  }
  const row={asset,weight}
  rows.push(row)
  return row
}

export function tracked(group){
  const rows=[],omitted=[],targets=new Map(),seen=new Set()
  for(const a of group.assets){
    const id=a.mint==='@native'?SOL_MINT:a.mint
    if(a.excluded||!solKey(id)||id===mints[1].id||seen.has(id)){
      omitted.push(a.symbol)
      continue
    }
    seen.add(id)
    const asset=basketAsset({id,symbol:a.symbol,stock:!!a.stock},a.instrument)
    const row=appendAsset(rows,asset)
    if(!targets.has(row))targets.set(row,new Set())
    if(a.target_pct!=null)targets.get(row).add(a.target_pct)
  }
  // A tracked target is repeated on issuer records. It is never additive.
  for(const [row,values] of targets){
    if(values.size===1)row.weight=String([...values][0])
    if(values.size>1)row.conflict=true
  }
  return {name:group.name,rows,omitted}
}
