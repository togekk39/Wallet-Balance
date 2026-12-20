import {check,integer,mints,raw,t} from './trade-core.js'
import {positionAssets,tokenCount,validatePositions} from './basket-assets.js'

const usdc=mints[1],max=(1n<<64n)-1n
const sum=values=>values.reduce((a,b)=>a+b,0n)

export function weights(rows){
  check(Array.isArray(rows)&&rows.length>=1&&rows.length<=12,
    t('請選擇 1 至 12 項資產。','Choose 1 to 12 assets.'))
  validatePositions(rows)
  const bps=rows.map(({weight})=>{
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

// Only USDC valuations are additive across issuers. A holding's balance and
// sale quantity are always in its own mint's atomic units.
export function rebalance(rows,holdings=rows){
  const ratios=weights(rows)
  const byMint=new Map()
  const refresh=t('請重新查詢持倉餘額和估值。','Refresh balances and valuations.')
  check(holdings.length===tokenCount(rows),refresh)
  for(const {asset,balance,value} of holdings){
    check(!byMint.has(asset.id)&&[balance,value].every(n=>typeof n==='bigint'&&n>=0n&&n<=max)&&
      (balance===0n)===(value===0n),refresh)
    byMint.set(asset.id,{asset,balance,value})
  }
  const positions=rows.map(row=>{
    const members=positionAssets(row).map(token=>byMint.get(token.id))
    check(members.every(Boolean),refresh)
    if(members.length===1)return members[0]
    return {asset:members[0].asset,members,value:sum(members.map(m=>m.value))}
  })
  const total=sum(positions.map(p=>p.value))
  check(total<=max,t('持倉總值超出上限。','Holdings exceed the value limit.'))
  const targets=distribute(total,ratios)
  const legs=[],buys=[]
  for(const [i,position] of positions.entries()){
    position.target=targets[i]
    const {value,target}=position
    if(value<target)buys.push({asset:position.asset,deficit:target-value})
    if(value<=target)continue
    // Reduce every issuer by the same fraction of its spendable balance.
    // A stock at target never trades just to change its issuer mix.
    for(const member of position.members||[position]){
      const amount=member.balance*(value-target)/value
      if(!amount)continue
      const proceeds=amount*member.value/member.balance
      if(proceeds>0n)legs.push({asset:member.asset,side:'sell',amount,value:proceeds})
    }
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
