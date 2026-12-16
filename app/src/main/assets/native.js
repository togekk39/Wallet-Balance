// A stake account can be returned by multiple authority filters. The caller
// deduplicates by account key, including accounts also listed in the wallet.
const MAX_EPOCH='18446744073709551615'
export function solanaParts(stakes){
  let staked=0,unbonding=0,reserve=0,stakeAccounts=0,complete=true
  for(const {lamports,parsed} of stakes.values()){
    stakeAccounts+=lamports
    if(parsed?.type==='initialized'){
      reserve+=lamports
      continue
    }
    const d=parsed?.info?.stake?.delegation
    const n=Number(d?.stake), end=d?.deactivationEpoch
    if(!Number.isSafeInteger(n)||n<0||n>lamports||!/^\d{1,20}$/.test(String(end))||
        typeof end==='number'&&!Number.isSafeInteger(end)&&end!==Number(MAX_EPOCH)){
      complete=false
      continue
    }
    if(String(end)===MAX_EPOCH||end===Number(MAX_EPOCH))staked+=n
    else unbonding+=n
    reserve+=lamports-n
  }
  return complete?{staked:staked/1e9,unbonding:unbonding/1e9,reserve:reserve/1e9}:
    {stakeAccounts:stakeAccounts/1e9}
}

// Solana compounds rewards. Last epoch's amount is for reference only.
// A null reward for a pruned epoch is indistinguishable from missing data.
export async function solanaRewards(keys,rpc){
  if(!keys.length)return {rewards:0}
  let epoch,lamports=0
  for(let i=0;i<keys.length;i+=100){
    const ids=keys.slice(i,i+100)
    const rows=await rpc('getInflationReward',[ids,{commitment:'finalized'}],{optional:true})
    if(!Array.isArray(rows)||rows.length!==ids.length)return {}
    for(const row of rows){
      if(!Number.isSafeInteger(row?.amount)||row.amount<0||!Number.isSafeInteger(row.epoch)||
        row.epoch<0||epoch!=null&&row.epoch!==epoch)return {}
      epoch=row.epoch
      lamports+=row.amount
    }
  }
  return {epoch,rewards:lamports/1e9}
}
