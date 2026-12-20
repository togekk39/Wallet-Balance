import {call} from './bridge.js'
import {isTheme} from './appearance.js'
import {check,mints,t,raw,units} from './trade-core.js'
import {weights} from './basket.js'
import {appendAsset} from './basket-assets.js'
import {stockByMint} from './stock-identity.js'

const key='luma.wallet-balance.baskets.v1'

const android=()=>window.location.origin==='https://appassets.androidplatform.net'

// Both localStorage and pasted text can be changed by other software. Rebuild
// only public target weights. Never import decimals, balances or order details.
function cleanAsset({id,symbol,stock=false,manualTicker}){
  const known=mints.find(a=>a.id===id)
  check(typeof symbol==='string'&&/^[A-Za-z0-9.$_-]{1,22}$/.test(symbol)&&typeof stock==='boolean'&&
    (known?known.symbol===symbol&&known.stock===stock:!mints.some(a=>a.symbol.toUpperCase()===symbol.toUpperCase())),
    t('請核對代幣代號與 mint 地址。','Check the token symbol and mint address.'))
  const pin=stockByMint(id)
  if(pin)return {id,symbol:pin.symbol,stock:true}
  return {id,symbol,stock,...(manualTicker!==undefined?{manualTicker}:{})}
}

// A v1 trading allocation had independently funded slices totalling 100%.
// Preserve that exact budget when migrating, unlike a shared YML target.
function legacyRows(rows){
  check(Array.isArray(rows)&&rows.length<=12)
  const result=[]
  for(const {asset,weight,others} of rows){
    check(others===undefined&&asset.manualTicker===undefined)
    const slice=raw(weight,2)
    const row=appendAsset(result,asset,weight)
    if(row.others)row.weight=units(raw(row.weight,2)+slice,2)
  }
  return result
}
function cleanBasket(basket,legacy=false){
  const name=typeof basket?.name==='string'?basket.name.trim():''
  check(name&&name.length<=32&&!/[\p{Cc}\p{Cf}]/u.test(name),
    t('請輸入 1 至 32 字的投資組合名稱。','Enter a portfolio name of 1 to 32 characters.'))
  const positions=legacy?legacyRows(basket.rows):basket.rows
  weights(positions)
  const rows=positions.map(({asset,weight,others})=>({
    asset:cleanAsset(asset),weight,...(others?.length?{others:others.map(cleanAsset)}:{})
  }))
  return {name,rows}
}
const grouped=basket=>basket.rows.some(r=>r.others||r.asset.manualTicker)
function cleanList(list,loading=false){
  check(Array.isArray(list)&&list.length<=12,t('最多儲存 12 個投資組合。','Save up to 12 portfolios.'))
  const baskets=list.map(b=>cleanBasket(b,loading&&!grouped(b)))
  check(new Set(baskets.map(b=>b.name)).size===baskets.length,t('投資組合名稱重複。','Duplicate portfolio name.'))
  return baskets
}
export function encodeBasket(basket,theme){
  const clean=cleanBasket(basket)
  // Optional display hint for an explicit Android transfer. Never read it
  // from a saved basket or copy arbitrary settings from the supplied data.
  if(isTheme(theme))clean.theme=theme
  return (grouped(clean)?'Luma/2 ':'Luma/1 ')+JSON.stringify(clean)
}
export function decodeBasket(text){
  try{
    check(typeof text==='string'&&text.length<=4096&&/^Luma\/[12] /.test(text.trim()))
    const value=text.trim()
    const data=JSON.parse(value.slice(7))
    const clean=cleanBasket(data,value.startsWith('Luma/1 '))
    if(isTheme(data.theme))clean.theme=data.theme
    return clean
  }catch{
    throw Error(t('無法匯入，請貼上完整的 Luma/1 或 Luma/2 投資組合並核對代幣與權重。',
      'Paste a complete Luma/1 or Luma/2 portfolio and check its tokens and weights.'))
  }
}
export async function loadBaskets(){
  try{
    const data=android()?await call('read','baskets'):window.localStorage.getItem(key)
    if(data==null||data==='')return []
    check(data.length<=32768)
    return cleanList(JSON.parse(data),true)
  }catch{
    throw Error(t('無法讀取投資組合，請檢查本機儲存權限與資料。','Could not load portfolios. Check local storage access and data.'))
  }
}
export async function saveBaskets(list){
  const baskets=cleanList(list)
  const data=JSON.stringify(baskets)
  try{
    check(data.length<=32768)
    if(android())await call('baskets',data)
    else if(baskets.length)window.localStorage.setItem(key,data)
    else window.localStorage.removeItem(key)
  }catch{
    throw Error(t('無法儲存投資組合，請檢查本機儲存權限與空間。','Could not save portfolios. Check local storage access and space.'))
  }
  return baskets
}
