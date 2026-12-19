// Read-only canonical Sumtree orderbooks. SQS quantities and fills are
// fixed-point *minimal* coin units. Convert to display units after rounding.
import decimals from './vendor/osmosis.js'

export const sqs='https://sqs.osmosis.zone'
export const feeHost='https://osmosis-rest.publicnode.com'
const scale=10n**18n
const own=(obj,k)=>Object.prototype.hasOwnProperty.call(obj,k)
const validAddress=s=>typeof s==='string'&&/^osmo1[02-9ac-hj-np-z]{38}(?:[02-9ac-hj-np-z]{20})?$/.test(s)
const error='Osmosis 掛單資料不完整，未更新這條鏈的持倉。'
function check(ok,message=error){
  if(!ok)throw Error(message)
}
function decimal(s){
  check(typeof s==='string'&&/^\d{1,80}(?:\.\d{1,18})?$/.test(s))
  const [whole,part='']=s.split('.')
  return BigInt(whole)*scale+BigInt(part.padEnd(18,'0'))
}
function units(n,d){
  const v=Number(String(n)+'e'+(-d))
  check(Number.isFinite(v))
  return v
}
function precision(cfg,key){
  check(typeof key==='string'&&key.length<=512&&/^[a-zA-Z0-9][a-zA-Z0-9./_:+\-]*$/.test(key)&&
    !['constructor','prototype'].includes(key))
  if(key==='uosmo')return 6
  const d=(cfg.tokens&&own(cfg.tokens,key)?cfg.tokens[key]?.decimals:null)??(own(decimals,key)?decimals[key]:null)
  check((Number.isInteger(d)||typeof d==='string'&&/^\d{1,3}$/.test(d))&&d>=0&&d<=255,
    '掛單代幣缺少有效的小數位，請在 osmosis.tokens 設定 decimals。')
  return Number(d)
}

// The raw price is quote minimal units per base minimal unit, scaled by
// 10^18. JS truncation toward zero matches the contract's signed division.
export function tickPrice(tick){
  check(Number.isSafeInteger(tick)&&tick>=-108000000&&tick<=182402823)
  const exponent=Math.trunc(tick/9000000)
  const base=10n**BigInt(18+exponent)
  const steps=tick%9000000
  return steps===0?base:base+BigInt(steps)*10n**BigInt(12+exponent-(tick<0?1:0))
}

// Sumtree stores resting bids in quote units and asks in base units.
// Keep both the price and the remaining liquidity fixed-point until display.
export function tickDepth({tick_id,tick_state},baseDigits,quoteDigits){
  const p=tickPrice(tick_id)
  const bid=decimal(tick_state.bid_values.total_amount_of_liquidity)
  const ask=decimal(tick_state.ask_values.total_amount_of_liquidity)
  return {price:units(p,18+quoteDigits-baseDigits),
    bid:units(bid*scale/p,18+baseDigits),ask:units(ask,18+baseDigits)}
}

function parse(row,owner,cfg){
  const {order_direction:side,order_id:id,tick_id:tick,orderbookAddress:book}=row
  const bid=side==='bid'
  check(bid||side==='ask')
  const base=row.base_asset?.symbol, quote=row.quote_asset?.symbol
  const b=precision(cfg,base),q=precision(cfg,quote)
  check(base!==quote)
  const price=tickPrice(tick)
  const placed=decimal(row.placed_quantity),quantity=decimal(row.quantity)
  check(placed>0n&&quantity<=placed&&placed%scale===0n&&quantity%scale===0n)
  // totalFilled includes previous claims and can extend into the next order.
  const total=decimal(row.totalFilled), filled=total>placed?placed:total
  const claimed=placed-quantity
  check(filled>=claimed)
  const unclaimed=(filled-claimed)/scale
  const locked=quantity/scale-unclaimed
  check(row.status!=='filled'||locked===0n)
  const gross=bid?unclaimed*scale/price:unclaimed*price/scale
  const bounty=unclaimed===0n||row.claim_bounty===''?0n:decimal(row.claim_bounty)
  check(bounty<=scale/100n)
  const time=row.placed_at*1000
  const tx=typeof row.placed_tx==='string'&&/^[a-fA-F0-9]{64}$/.test(row.placed_tx)?row.placed_tx:null
  return {owner,id,tick,book,side,base,quote,input:bid?quote:base,output:bid?base:quote,
    inDigits:bid?q:b,outDigits:bid?b:q,price:units(price,18+q-b),placed:placed/scale,
    filled:claimed/scale+unclaimed,claimed:claimed/scale,unclaimed,locked,gross,bounty,
    time:Number.isSafeInteger(time)&&time>0&&time<=8640000000000000?time:null,tx}
}

function collect(response,owner,cfg,seen,items){
  check(response?.is_best_effort===false&&Array.isArray(response.orders)&&!response.error&&!response.code)
  for(const row of response.orders){
    check(row?.owner===owner&&validAddress(row.orderbookAddress)&&Number.isSafeInteger(row.order_id)&&
      row.order_id>=0&&Number.isSafeInteger(row.tick_id))
    const key=[row.orderbookAddress,row.tick_id,row.order_id].join('/')
    const data=JSON.stringify(row)
    if(seen.has(key)){
      check(seen.get(key)===data,'Osmosis 掛單回傳重複且矛盾，已保留先前的持倉。')
      continue
    }
    seen.set(key,data)
    if(row.status==='cancelled'||row.status==='fullyClaimed')continue
    check(['open','partiallyFilled','filled'].includes(row.status))
    const item=parse(row,owner,cfg)
    if(item.locked||item.unclaimed)items.push(item)
  }
}

async function makerFee(book,get){
  const data=(await get(feeHost+'/cosmwasm/wasm/v1/contract/'+book+'/smart/eyJnZXRfbWFrZXJfZmVlIjp7fX0='))?.data
  const fee=decimal(typeof data==='string'?data:data?.maker_fee)
  check(fee<=scale/20n)
  return fee
}

// Do not add anything to the bank snapshot until all owners and contracts
// have been validated. Previously claimed proceeds already belong to the bank.
export async function readOrders(cfg,owners,get,add,progress={}){
  const seen=new Map(),items=[],fees=new Map()
  for(const owner of new Set(owners)){
    check(validAddress(owner),'請檢查 Osmosis 公開地址。')
    const response=await get(sqs+'/passthrough/active-orders?userOsmoAddress='+owner)
    collect(response,owner,cfg,seen,items)
    progress.step?.()
  }
  const books=new Set(items.filter(o=>o.unclaimed>0n).map(o=>o.book))
  if(books.size)progress.reserve?.(books.size)
  for(const book of books){
    try{fees.set(book,await makerFee(book,get))}
    catch(e){
      if(e.name==='AbortError')throw e
      throw Object.assign(Error('Osmosis 掛單費率查詢失敗，已保留先前的持倉。'),{status:e.status})
    }
    progress.step?.()
  }
  const totals={locked:new Map(),claimable:new Map()}
  function sum(map,key,amount,digits){
    if(amount)map.set(key,{digits,amount:(map.get(key)?.amount??0n)+amount})
  }
  const rows=items.map(({inDigits,outDigits,placed,filled,claimed,locked,unclaimed,gross,bounty,...row})=>{
    const fee=fees.get(row.book)??0n
    const maker=gross*fee/scale, tip=gross*bounty/scale
    const net=gross-maker-tip
    sum(totals.locked,row.input,locked,inDigits)
    sum(totals.claimable,row.output,net,outDigits)
    return {...row,placed:units(placed,inDigits),filled:units(filled,inDigits),
      claimed:units(claimed,inDigits),locked:units(locked,inDigits),
      gross:units(gross,outDigits),claimable:units(net,outDigits),
      maker:units(maker,outDigits),bounty:units(tip,outDigits)}
  })
  const result={rows:rows.sort((a,b)=>(b.time||0)-(a.time||0)),locked:{},claimable:{}}
  for(const [field,values] of Object.entries(totals)){
    for(const [key,{amount,digits}] of values){
      result[field][key]=units(amount,digits)
      add(key,amount.toString(),digits)
    }
  }
  return result
}
