import {BinaryWriter,base64,hex,bech32,sha256,ripemd160,secp256k1,PubKey,MsgExecuteContract,
  TxBody,AuthInfo,SignDoc,TxRaw,MsgSend,MsgTransfer} from './vendor/protocol.js'
import {OSMO,coins,params,power,raw,units,check,integer,ceil,address,textBytes,t,unitPrice} from './trade-core.js'
import {tickPrice,readOrders,sqs,feeHost} from './orders.js'

const scale=power(18)
const coin=(denom,n)=>({denom,amount:String(n)})
const encode=(type,value)=>type.encode(type.fromPartial(value)).finish()
const any=(type,value)=>({typeUrl:type.typeUrl,value:encode(type,value)})
const wasm=(sender,contract,msg,funds=[])=>any(MsgExecuteContract,{sender,contract,msg:textBytes(JSON.stringify(msg)),funds})
const token=(n,c)=>units(n,c.d)+' '+c.symbol
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))

// Compare rational prices in raw quote units per raw base unit. Bid rounds down, ask up.
export function limitTick(price,base,quote,buy){
  const target=raw(price,18)*power(quote.d),factor=power(base.d)
  let left=-108000000,right=182402823
  check(tickPrice(left)*factor<=target&&tickPrice(right)*factor>=target,t('超出訂單簿價格範圍。','Price outside book range.'))
  while(left<right){
    const mid=Math.floor((left+right)/2)
    if(tickPrice(mid)*factor<target)left=mid+1
    else right=mid
  }
  return buy&&tickPrice(left)*factor>target?left-1:left
}
export async function marketRoute(api,x){
  const data=await api('sqs','/router/quote?'+params({tokenIn:x.amount+x.input.id,tokenOutDenom:x.output.id,singleRoute:true}))
  const route=data.route?.[0]
  check(data.amount_in?.denom===x.input.id&&data.amount_in.amount===String(x.amount)&&
    data.route?.length===1&&route.in_amount===String(x.amount)&&route.out_amount===data.amount_out&&
    route.pools?.length&&route.pools.length<=16&&route.pools[route.pools.length-1].token_out_denom===x.output.id)
  const out=raw(data.amount_out),min=ceil(out*BigInt(10000-x.bps),10000n)
  const pools=route.pools.map(pool=>{
    check(/^[a-zA-Z0-9][a-zA-Z0-9/.:_+-]{1,255}$/.test(pool.token_out_denom))
    return {id:integer(pool.id,1),denom:pool.token_out_denom}
  })
  const lines=[[t('預估收到','Est. proceeds'),token(out,x.output)],unitPrice(x,out),[t('最低收到','Minimum'),token(min,x.output)],
    [t('滑價上限','Max slippage'),x.bps/100+'%'],[t('流動池','Pools'),pools.map(p=>'#'+p.id).join(' → ')]]
  if(Number.isFinite(+data.effective_fee))lines.push([t('路由費率','Route fee'),(+data.effective_fee*100).toFixed(4)+'%'])
  if(!data.price_impact_unknown&&Number.isFinite(+data.price_impact))lines.push([t('價格影響','Price impact'),(+data.price_impact*100).toFixed(3)+'%'])
  return {out,min,pools,lines}
}

// osmosis.poolmanager.v1beta1.MsgSwapExactAmountIn. Field numbers from poolmanager/tx.proto.
export function swapMessage(owner,x,{min,pools}){
  const w=BinaryWriter.create().uint32(10).string(owner)
  for(const pool of pools)w.uint32(18).fork().uint32(8).uint64(BigInt(pool.id)).uint32(18).string(pool.denom).ldelim()
  w.uint32(26).fork().uint32(10).string(x.input.id).uint32(18).string(String(x.amount)).ldelim()
  return {typeUrl:'/osmosis.poolmanager.v1beta1.MsgSwapExactAmountIn',value:w.uint32(34).string(String(min)).finish()}
}

async function canonical(api,base,quote,existing){
  const books=await api('sqs','/pools/canonical-orderbooks')
  const entry=books.find(b=>b.base===base&&b.quote===quote)
  check(entry,t('這個交易對沒有對應的限價訂單簿。請確認順序與報價幣。','No limit book. Check the pair orientation and quote token.'))
  const book=entry.contract_address
  check(address(book,'osmo',32)&&(!existing||book===existing))
  const smart=async method=>(await api(OSMO,'/cosmwasm/wasm/v1/contract/'+book+'/smart/'+
    base64.encode(textBytes(JSON.stringify({[method]:{}}))))).data
  const id=integer(entry.pool_id,1)
  const {pool}=await api(OSMO,'/osmosis/poolmanager/v1beta1/pools/'+id)
  check(pool?.contract_address===book&&pool['@type']==='/osmosis.cosmwasmpool.v1beta1.CosmWasmPool'&&String(pool.pool_id)===String(id))
  const denoms=await smart('denoms')
  check(denoms.base_denom===base&&denoms.quote_denom===quote&&await smart('is_active')===true)
  return {book,smart}
}
export async function osmoOrder(api,x,price,owner){
  check(address(owner))
  if(x.mode==='market'){
    const route=await marketRoute(api,x)
    return {message:swapMessage(owner,x,route),lines:route.lines}
  }
  check(x.mode==='limit')
  const tick=limitTick(price,x.base,x.quote,x.buy)
  const {book,smart}=await canonical(api,x.base.id,x.quote.id)
  const rawFee=await smart('get_maker_fee')
  const fee=typeof rawFee==='string'?rawFee:rawFee.maker_fee
  check(typeof fee==='string'&&/^\d+(\.\d{1,18})?$/.test(fee)&&+fee<=0.05)
  const p=tickPrice(tick)
  const output=x.buy?x.amount*scale/p:x.amount*p/scale
  check(output>0n,t('成交數量太小。','Output too small.'))
  const msg={place_limit:{tick_id:tick,order_direction:x.buy?'bid':'ask',quantity:String(x.amount),claim_bounty:null}}
  const net=output-output*(+fee===0?0n:raw(fee,18))/scale
  return {message:wasm(owner,book,msg,[coin(x.input.id,x.amount)]),lines:[
    [t('實際掛單價','Book price'),units(p*power(x.base.d),18+x.quote.d)+' '+x.quote.symbol],
    [t('完全成交估計淨額','Est. net if filled'),token(net,x.output)],
    [t('掛單費率','Maker fee'),(+fee*100).toFixed(4)+'%'],[t('價格刻度','Tick'),tick],[t('訂單簿','Order book'),book]]}
}
export async function osmoOrders(api,owner){
  check(address(owner))
  const result=await readOrders({},[owner],url=>{
    if(url.startsWith(sqs+'/'))return api('sqs',url.slice(sqs.length))
    check(url.startsWith(feeHost+'/'))
    return api(OSMO,url.slice(feeHost.length))
  },()=>{})
  return result.rows
}
export async function manageBook(api,owner,row,claim){
  check(owner===row.owner)
  const current=(await osmoOrders(api,owner)).find(r=>r.book===row.book&&r.id===row.id&&r.tick===row.tick)
  check(current&&current.base===row.base&&current.quote===row.quote&&current.side===row.side)
  check(claim?current.claimable>0:current.locked>0&&current.claimable===0,
    t('掛單已變更。部分成交請先領取，再取消剩餘數量。','Refresh orders. Claim partial fills before cancelling the remainder.'))
  const {book}=await canonical(api,current.base,current.quote,row.book)
  const msg={[claim?'claim_limit':'cancel_limit']:{tick_id:row.tick,order_id:row.id}}
  return {message:wasm(owner,book,msg),lines:[
    [t('訂單編號','Order'),row.id],[t('價格刻度','Tick'),row.tick],
    [t('預估退回或領取','Est. return'),claim?current.claimable:current.locked],
    [t('資產','Asset'),claim?current.output:current.input],[t('訂單簿','Order book'),book]]}
}

export async function transfer(api,owner,asset,amount,receiver,deposit,ibc,memo,now=Date.now()){
  const route=coins.find(c=>c.id===asset.id&&c.to)
  check(!deposit||ibc)
  check(!ibc||route)
  const source=deposit?route:coins[0],dest=ibc&&!deposit?route:coins[0]
  check(address(owner,source.prefix)&&address(receiver,dest.prefix)&&owner!==receiver,t('請檢查收款地址與鏈別。','Check the recipient and network.'))
  check(textBytes(memo).length<=120&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(memo))
  // A JSON packet memo can invoke IBC middleware and forward the funds again.
  check(!ibc||!/[{}\[\]]/.test(memo),t('IBC 僅接受純文字 Memo。','Use a plain-text IBC memo.'))
  const denom=deposit?route.denom:asset.id
  const funds=coin(denom,amount)
  const lines=[[t('網路','Network'),source.chain+' → '+dest.chain],[t('收款人','Recipient'),receiver],
    [t('轉帳金額','Amount'),token(amount,asset)],['Denom',denom],['Memo',memo||'—']]
  const input={id:denom,amount}
  if(!ibc)return {lines,input,memo,message:any(MsgSend,{fromAddress:owner,toAddress:receiver,amount:[funds]})}
  const channel=deposit?route.from:route.to
  const {channel:state}=await api(source.chain,'/ibc/core/channel/v1/channels/'+channel+'/ports/transfer')
  check(state?.state==='STATE_OPEN'&&state.version==='ics20-1'&&state.counterparty?.port_id==='transfer'&&
    state.counterparty.channel_id===(deposit?route.to:route.from),t('IBC 通道未開放或不符。','IBC channel unavailable or mismatched.'))
  lines.push(['IBC',channel+' · '+t('逾時 10 分鐘，來源鏈確認不代表已到帳。','10 min timeout. Source confirmation does not confirm receipt.')])
  return {lines,input,memo,message:any(MsgTransfer,{sourcePort:'transfer',sourceChannel:channel,token:funds,
    sender:owner,receiver,timeoutTimestamp:BigInt(now+600000)*1000000n,memo})}
}

export async function spendable(api,chain,owner,denom){
  const {balance}=await api(chain,'/cosmos/bank/v1beta1/spendable_balances/'+owner+'/by_denom?'+params({denom}))
  check(balance?.denom===denom&&/^\d+$/.test(balance.amount))
  return BigInt(balance.amount)
}
export async function cosmosStatus(api,chain,hash){
  check(coins.some(c=>c.chain===chain)&&/^[A-F0-9]{64}$/.test(hash))
  try{
    const res=(await api(chain,'/cosmos/tx/v1beta1/txs/'+hash)).tx_response
    check(res?.txhash===hash)
    if(Number(res.height)>0)return {pending:false,failed:res.code!==0,code:res.code}
  }catch(e){if(e.status!==404)throw e}
  return {pending:true}
}
async function broadcast(api,chain,tx){
  const hash=hex.encode(sha256(tx)).toUpperCase()
  const receipt={id:hash,pending:true,chain}
  // Never repeat a broadcast on uncertain network outcomes. The hash is known locally.
  let res
  try{res=(await api(chain,'/cosmos/tx/v1beta1/txs',{tx_bytes:base64.encode(tx),mode:'BROADCAST_MODE_SYNC'})).tx_response}
  catch{return receipt}
  if(!res||res.txhash?.toUpperCase()!==hash)return receipt
  check(res.code===0,t('節點拒絕交易，代碼 ','CheckTx rejected, code ')+res.code)
  for(let i=0;i<5;i++){
    await wait(1800)
    try{res=await cosmosStatus(api,chain,hash)}
    catch{continue}
    if(!res.pending)return {...receipt,...res}
  }
  return receipt
}
export async function prepareCosmos(api,wallet,{message,memo='',lines,input},reviewMs=60000,receiver=null){
  wallet.valid()
  receiver?.valid()
  const {chain,account:owner}=wallet
  const network=coins.find(c=>c.chain===chain)
  check(network&&address(owner,network.prefix))
  const req=(path,body)=>api(chain,'/cosmos/'+path,body)
  const info=await req('base/tendermint/v1beta1/node_info')
  check(info.default_node_info?.network===chain)
  const accounts=await wallet.request('cosmos_getAccounts',{})
  const key=accounts.find(a=>a.address===owner&&a.algo==='secp256k1')
  check(key,t('僅支援 secp256k1 單簽帳戶。','Only single-signer secp256k1 accounts supported.'))
  const keyBytes=base64.decode(key.pubkey)
  check(keyBytes.length===33&&bech32.encode(network.prefix,bech32.toWords(ripemd160(sha256(keyBytes))))===owner)
  const {account}=await req('auth/v1beta1/accounts/'+owner)
  const acct=account?.base_account??account?.base_vesting_account?.base_account??account
  check(acct?.address===owner&&/^\d+$/.test(acct.account_number)&&/^\d+$/.test(acct.sequence))
  const bodyBytes=encode(TxBody,{messages:[message],memo})
  const signerInfos=[{publicKey:any(PubKey,{key:keyBytes}),modeInfo:{single:{mode:1}},sequence:BigInt(acct.sequence)}]
  const auth=(gasLimit,amount)=>encode(AuthInfo,{signerInfos,fee:{gasLimit,amount}})
  const bytes=(authInfoBytes,sig)=>encode(TxRaw,{bodyBytes,authInfoBytes,signatures:[sig]})
  const sim=bytes(auth(0n,[]),new Uint8Array(64))
  const result=await req('tx/v1beta1/simulate',{tx_bytes:base64.encode(sim)})
  const gas=ceil(BigInt(integer(result.gas_info?.gas_used,1,8000000))*14n,10n)
  const cost=ceil(gas*BigInt(network.gas),1000n)
  for(const denom of new Set([network.denom,input?.id].filter(Boolean))){
    const available=await spendable(api,chain,owner,denom)
    const required=(network.denom===denom?cost:0n)+(denom===input?.id?input.amount:0n)
    check(available>=required,t('可用餘額不足，請預留網路費。','Insufficient spendable balance including fees.'))
  }
  const authInfoBytes=auth(gas,[coin(network.denom,cost)])
  const doc={chainId:chain,accountNumber:String(acct.account_number),bodyBytes:base64.encode(bodyBytes),authInfoBytes:base64.encode(authInfoBytes)}
  const digest=sha256(encode(SignDoc,{chainId:chain,accountNumber:BigInt(acct.account_number),bodyBytes,authInfoBytes}))
  const till=Date.now()+reviewMs
  const valid=()=>{
    wallet.valid()
    receiver?.valid()
    check(Date.now()<till,t('委託已過期，請重新預覽。','Order expired. Preview again.'))
  }
  let submitted=false
  return {till,lines:[...lines,[t('網路費','Network fee'),token(cost,network)]],async send(){
    valid()
    check(!submitted)
    const {signature,signed}=await wallet.request('cosmos_signDirect',{signerAddress:owner,signDoc:{...doc}})
    check(signed?.bodyBytes===doc.bodyBytes&&signed.authInfoBytes===doc.authInfoBytes&&
      signed.chainId===chain&&String(signed.accountNumber)===doc.accountNumber&&signature.pub_key.value===key.pubkey,
      t('錢包變更了交易或費用。請重新核對。','Transaction or fees changed. Review again.'))
    const sig=base64.decode(signature.signature)
    check(sig.length===64&&secp256k1.verify(sig,digest,keyBytes))
    valid()
    check(!submitted)
    submitted=true
    return broadcast(api,chain,bytes(authInfoBytes,sig))
  }}
}
