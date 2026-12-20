import {call} from './bridge.js'
import {check,mints,t} from './trade-core.js'
import {weights} from './basket.js'

const key='luma.wallet-balance.baskets.v1'
const prefix='Luma/1 '
const android=()=>window.location.origin==='https://appassets.androidplatform.net'

// Both localStorage and pasted text can be changed by other software. Rebuild
// only public target weights. Never import decimals, balances or order details.
function cleanBasket(basket){
  const name=typeof basket?.name==='string'?basket.name.trim():''
  check(name&&name.length<=32&&!/[\p{Cc}\p{Cf}]/u.test(name),
    t('請輸入 1 至 32 字的投資組合名稱。','Enter a portfolio name of 1 to 32 characters.'))
  weights(basket.rows)
  const rows=basket.rows.map(({asset,weight})=>{
    const {id,symbol,stock=false}=asset
    const known=mints.find(a=>a.id===id)
    check(typeof symbol==='string'&&/^[A-Za-z0-9.$_-]{1,22}$/.test(symbol)&&typeof stock==='boolean'&&
      (known?known.symbol===symbol&&known.stock===stock:!mints.some(a=>a.symbol.toUpperCase()===symbol.toUpperCase())),
      t('請核對代幣代號與 mint 地址。','Check the token symbol and mint address.'))
    return {asset:{id,symbol,stock},weight}
  })
  return {name,rows}
}
function cleanList(list){
  check(Array.isArray(list)&&list.length<=12,t('最多儲存 12 個投資組合。','Save up to 12 portfolios.'))
  const baskets=list.map(cleanBasket)
  check(new Set(baskets.map(b=>b.name)).size===baskets.length,t('投資組合名稱重複。','Duplicate portfolio name.'))
  return baskets
}
export function encodeBasket(basket){
  return prefix+JSON.stringify(cleanBasket(basket))
}
export function decodeBasket(text){
  try{
    check(typeof text==='string'&&text.length<=4096&&text.trim().startsWith(prefix))
    return cleanBasket(JSON.parse(text.trim().slice(prefix.length)))
  }catch{
    throw Error(t('無法匯入，請貼上完整的 Luma/1 投資組合並核對代幣與權重。',
      'Paste a complete Luma/1 portfolio and check its tokens and weights.'))
  }
}
export async function loadBaskets(){
  try{
    const data=android()?await call('read','baskets'):window.localStorage.getItem(key)
    if(data==null||data==='')return []
    check(data.length<=32768)
    return cleanList(JSON.parse(data))
  }catch{
    throw Error(t('無法讀取投資組合，請檢查本機儲存權限與資料。','Could not load portfolios. Check local storage access and data.'))
  }
}
export async function saveBaskets(list){
  const baskets=cleanList(list)
  const data=JSON.stringify(baskets)
  try{
    if(android())await call('baskets',data)
    else if(baskets.length)window.localStorage.setItem(key,data)
    else window.localStorage.removeItem(key)
  }catch{
    throw Error(t('無法儲存投資組合，請檢查本機儲存權限與空間。','Could not save portfolios. Check local storage access and space.'))
  }
  return baskets
}
