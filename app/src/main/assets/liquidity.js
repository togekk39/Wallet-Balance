import {spotKey} from './price-assets.js'

const positive=n=>Number.isFinite(n)&&n>0

// Only direct USD observations enter the inbox. A failed request or a
// regressing block cannot establish either a new market or loss of liquidity.
export function liquidityCheck(cache,targets){
  const previous=cache.liquidity||{}
  const records=cache.liquidity={}
  // Removing a stock drops the quote, but adding it again must not re-arm
  // a contract we already saw trading. Keep only that fact for past targets.
  for(const [key,row] of Object.entries(previous)){
    if(row.everLiquid)records[key]={everLiquid:true}
  }
  for(const d of targets){
    const key=spotKey(d,'USD')
    if(previous[key])records[key]=previous[key]
  }
  return (d,q,issue,now)=>{
    const key=spotKey(d,'USD'),old=previous[key]
    const block=Math.max(old?.blockId||0,cache.spots?.[key]?.blockId||0)
    const reason=issue?.reason||q?.reason||(q?.blockId&&q.blockId<block?'older':null)
    if(reason){
      // Never persist the request URL, raw response or exception message.
      const error={reason,at:now,status:issue?.status??null,retry:issue?.retry??null}
      records[key]={...old,failed:true,error}
      return
    }
    const live=positive(q?.price)&&positive(q.liquidity)
    // Only an explicit false from an earlier successful check can trigger
    // the first alert. Unknown, first-seen liquid and already alerted tokens
    // are never eligible. Losing liquidity ends the row without re-arming it.
    const everLiquid=live||old?.everLiquid===true
    const row=records[key]={checkedAt:now,blockId:q?.blockId||block,everLiquid}
    const firstTrade=old?.everLiquid===false&&live
    if(!live||(!firstTrade&&!old?.notifiedAt))return
    row.price=q.price
    row.liquidity=q.liquidity
    row.notifiedAt=old.notifiedAt||now
    row.read=old.read===true
  }
}

// A slow chain may deliver an older observation after a fast one was read.
// Only carry read state across checkpoints for that same liquidity event.
export function mergeLiquidityReads(previous,next){
  if(!previous||!next)return
  for(const [key,row] of Object.entries(next)){
    const old=previous[key]
    if(old?.read&&old.notifiedAt&&old.notifiedAt===row.notifiedAt)row.read=true
  }
}

export function liquidityInbox(targets,cache,now=Date.now()){
  const rows=[],errors=new Map()
  let failed=0,checked=0,latest=0,unread=0
  for(const [key,token] of targets.tokens){
    const row=cache.liquidity?.[key]
    if(!row)continue
    if(row.failed){
      failed++
      // Older caches only have a failed flag. Group by chain as a single
      // provider may fail on one network while succeeding on another.
      const {reason,status,retry,at}=row.error||{}
      const id=[token.chain,reason,status,retry].join(':')
      if(!errors.has(id))errors.set(id,{chain:token.chain,reason,status,retry,at:0,tokens:[]})
      const group=errors.get(id)
      if(positive(at))group.at=Math.max(group.at,at)
      group.tokens.push(token)
      continue
    }
    if(!positive(row.checkedAt)||row.checkedAt>now+60000)continue
    checked++
    latest=Math.max(latest,row.checkedAt)
    if(!positive(row.price)||!positive(row.liquidity)||!positive(row.notifiedAt))continue
    const stale=now-row.checkedAt>300000
    if(!stale&&!row.read)unread++
    rows.push({...row,key,token,stale})
  }
  rows.sort((a,b)=>a.stale-b.stale||b.notifiedAt-a.notifiedAt||b.liquidity-a.liquidity)
  return {rows,latest,failed,checked,unread,errors:[...errors.values()]}
}
