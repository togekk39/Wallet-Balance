import {check,integer,mints,raw,solKey,t} from './trade-core.js'

const usdc=mints[1],max=(1n<<64n)-1n
const sum=values=>values.reduce((a,b)=>a+b,0n)

export function weights(rows){
  check(Array.isArray(rows)&&rows.length>=1&&rows.length<=12,
    t('請選擇 1 至 12 項資產。','Choose 1 to 12 assets.'))
  const seen=new Set()
  const bps=rows.map(({asset,weight})=>{
    check(solKey(asset?.id)&&asset.id!==usdc.id,
      t('請選擇 USDC 以外的 Solana 資產。','Choose Solana assets other than USDC.'))
    check(!seen.has(asset.id),t('每項資產只能加入一次。','Each asset can only be added once.'))
    seen.add(asset.id)
    check(typeof weight==='string'&&/^(0|[1-9]\d{0,2})(\.\d{1,2})?$/.test(weight)&&!/^0(\.0+)?$/.test(weight),
      t('權重須大於 0，最多兩位小數。','Enter positive weights with up to two decimal places.'))
    return raw(weight,2)
  })
  check(sum(bps)===10000n,t('目標權重合計須為 100%。','Target weights must add up to 100%.'))
  return bps
}

// Assign spare atomic units to the largest remainders, breaking ties in row order.
export function distribute(total,ratios){
  check(typeof total==='bigint'&&total>=0n&&ratios.every(n=>typeof n==='bigint'&&n>=0n))
  const divisor=sum(ratios)
  check(divisor>0n)
  const shares=ratios.map(n=>total*n/divisor)
  const rank=ratios.map((n,i)=>({i,remainder:total*n%divisor}))
    .sort((a,b)=>a.remainder===b.remainder?a.i-b.i:a.remainder>b.remainder?-1:1)
  const spare=Number(total-sum(shares)) // strictly less than the number of rows
  for(let i=0;i<spare;i++)shares[rank[i].i]++
  return shares
}

export function invest(rows,amount,count='1'){
  const ratios=weights(rows)
  const rounds=count==='1'?1n:BigInt(integer(count,2,100000))
  const perRound=raw(amount,usdc.d,max),total=perRound*rounds
  check(total<=max,t('總投入金額超出上限。','Total budget exceeds the limit.'))
  const shares=distribute(perRound,ratios)
  const legs=rows.map(({asset},i)=>{
    const part=shares[i]
    check(part>0n,t('金額太小，無法分配給所有資產。','The amount is too small to fund every asset.'))
    check(rounds===1n||part>=10000000n,
      t('定期定額每項資產每期至少投入 10 USDC。','DCA requires at least 10 USDC per asset per round.'))
    return {asset,side:'buy',amount:part*rounds,perRound:part}
  })
  return {total,perRound,legs}
}

// balance and sell amount use the token's atomic units. All valuations and
// buy amounts use atomic USDC from the quotes for the selected holdings.
export function rebalance(rows){
  const ratios=weights(rows)
  for(const {balance,value} of rows){
    check([balance,value].every(n=>typeof n==='bigint'&&n>=0n&&n<=max)&&(balance===0n)===(value===0n),
      t('請重新查詢持倉餘額和估值。','Refresh balances and valuations.'))
  }
  const total=sum(rows.map(r=>r.value))
  check(total<=max,t('持倉總值超出上限。','Holdings exceed the value limit.'))
  const targets=distribute(total,ratios)
  const positions=rows.map(({asset,balance,value},i)=>({asset,balance,value,target:targets[i]}))
  const legs=[],buys=[]
  for(const {asset,balance,value,target} of positions){
    if(value<target)buys.push({asset,deficit:target-value})
    if(value<=target)continue
    const amount=balance*(value-target)/value
    const proceeds=amount*value/balance
    if(proceeds>0n)legs.push({asset,side:'sell',amount,value:proceeds})
  }
  // Rounding down indivisible token sales can leave less than the full deficit.
  if(legs.length){
    const proceeds=sum(legs.map(r=>r.value))
    const shares=distribute(proceeds,buys.map(r=>r.deficit))
    buys.forEach(({asset},i)=>{
      if(shares[i]>0n)legs.push({asset,side:'buy',amount:shares[i],value:shares[i]})
    })
  }
  return {total,positions,legs}
}
