import {evmId} from './price-assets.js'

const transfer='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

// Bound work after a long absence. A log can nominate a contract for a read,
// but can never provide a token quantity, symbol, decimal scale or price.
async function catchUp(chain,owners,fromBlock,head,request,contracts){
  const words=new Set(owners.map(owner=>'0x'+owner.slice(2).toLowerCase().padStart(64,'0')))
  const size=chain==='arbitrum'?50000:10000
  for(let from=fromBlock;from<=head;from+=size){
    const to=Math.min(head,from+size-1)
    for(const incoming of [true,false]){
      const reply=await request({chain,from,to,incoming})
      if(reply?.error||reply?.id!==1||!Array.isArray(reply.result))return false
      for(const log of reply.result){
        const {topics,address,data,blockNumber}=log
        if(!Array.isArray(topics)||topics.length!==3||topics[0]?.toLowerCase()!==transfer||
            !topics.slice(1).every(word=>/^0x0{24}[a-f0-9]{40}$/i.test(word))||
            !words.has(topics[incoming?2:1].toLowerCase())||!/^0x[a-f0-9]{64}$/i.test(data)||
            !evmId(address)||/^0xe{40}$/i.test(address)||!/^0x[a-f0-9]{1,13}$/i.test(blockNumber)||
            Number(blockNumber)<from||Number(blockNumber)>to)continue
        const id=address.toLowerCase()
        if(!contracts.has(id)&&contracts.size>=128)return false
        contracts.add(id)
      }
    }
  }
  return true
}

export async function watchTransfers(chain,owners,rpc,options,details){
  const {previousBlock,watchBlock,transfers,onWarning}=options
  const contracts=new Set(options.watchContracts)
  if(!transfers&&!watchBlock)return contracts
  const warn=()=>onWarning?.('節點未能完整補查 ERC-20 轉帳，部分新代幣可能漏列。可手動完整掃描。')
  let head
  try{
    for(let attempt=0;attempt<2;attempt++){
      if(attempt)await options.waitForHead()
      head=Number(await rpc('eth_blockNumber',[],true,attempt>0))
      if(!Number.isSafeInteger(head)||head<0)throw Error()
      if(head>=Math.max(previousBlock||0,watchBlock||0))break
    }
  }catch(error){
    if(error.name==='AbortError'||watchBlock)throw error
    warn()
    return contracts
  }
  if(head<watchBlock||head<previousBlock)throw Error('節點尚未同步到轉帳所在區塊，已保留上次餘額。')
  if(!transfers)return contracts
  if(Number.isSafeInteger(previousBlock)&&previousBlock>=0&&previousBlock<head){
    // Arbitrum produces many more blocks per day. Allow up to eight
    // windows there, four on Ethereum. Overlap recent blocks for reorgs.
    const limit=chain==='arbitrum'?400000:40000
    const from=Math.max(0,previousBlock-2,head-limit+1)
    if(from>previousBlock)warn()
    try{
      if(!await catchUp(chain,owners,from,head,transfers,contracts)){
        warn()
        return contracts
      }
    }catch(error){
      if(error.name==='AbortError')throw error
      warn()
      return contracts
    }
  }
  details.watchBlock=head
  return contracts
}
