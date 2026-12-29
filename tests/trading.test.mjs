import {test} from 'node:test'
import assert from 'node:assert/strict'
import {coins,mints,OSMO,SOL,raw,units,ticket,address,solKey,unitPrice} from '../app/src/main/assets/trade-core.js'
import {Wallets,WalletAdapter} from '../app/src/main/assets/wallet-session.js'
import {ed25519,base64,base58,bech32,hex,sha256,ripemd160,secp256k1,SignDoc,TxBody,TxRaw,AuthInfo,MsgExecuteContract,MsgSend,MsgTransfer,getTransactionDecoder} from '../app/src/main/assets/vendor/protocol.js'
import {inspectSolana,Jupiter,quoteSwap,exactTerms,triggerTerms,signSolana,searchTokens,mintInfo,swapDeadline,solStatus} from '../app/src/main/assets/jupiter.js'
import {marketRoute,limitTick,swapMessage,osmoOrder,manageBook,transfer,prepareCosmos,cosmosStatus} from '../app/src/main/assets/osmosis-trade.js'
import {tickPrice} from '../app/src/main/assets/orders.js'
import {getProgramDerivedAddress} from '../app/src/main/assets/vendor/protocol.js'

// The browser build of Solana Kit requires the secure appassets origin for WebCrypto.
globalThis.isSecureContext=true
const secret=new Uint8Array(32).fill(7) // local fixture only
const publicKey=secp256k1.getPublicKey(secret)
const osmo=bech32.encode('osmo',bech32.toWords(ripemd160(sha256(publicKey))))
const owner=base58.encode(ed25519.getPublicKey(secret))
const addr=(prefix,n=20)=>bech32.encode(prefix,bech32.toWords(new Uint8Array(n).fill(3)))
const sol={chain:SOL,base:mints[0],quote:mints[1],amount:'100',side:'buy',mode:'market',bps:'50'}
const osm={...sol,chain:OSMO,base:coins[0],quote:coins[3]}
const fold=v=>JSON.parse(new TextDecoder().decode(v))
const book=addr('osmo',32)
const id='12345678-1234-1234-1234-123456789abc'
const denied=()=>assert.fail('unexpected network or signing call')
const valid=()=>{}
const auth={accessToken:'local',refreshToken:'local-refresh',expiresAt:new Date(Date.now()+120000).toISOString()}

test('exact quantities never pass through floats or silently round user input',()=>{
  assert.equal(raw('1000000000.123456789',9),1000000000123456789n)
  assert.equal(units(1000000000123456789n,9),'1000000000.123456789')
  for(const bad of ['0','-1','1,2','0.0000001','1.','1e-6',' 5','NaN'])assert.throws(()=>raw(bad,6))
  assert.throws(()=>ticket({...sol,amount:'18446744073710'}))
  assert.throws(()=>ticket({...osm,quote:osm.base}))
  assert.throws(()=>ticket({...osm,bps:'10000'}))
  assert(mints.every(a=>solKey(a.id)))
})
test('a signing session requires a valid account for the selected chain and signing methods',async()=>{
  for(const [chain,account,methods] of [[OSMO,owner,['cosmos_getAccounts','cosmos_signDirect']],
    [SOL,osmo,['solana_signTransaction']],[OSMO,osmo,['cosmos_signAmino']],[SOL,owner,['solana_signAndSendTransaction']]]){
    const wallet=Object.assign(new WalletAdapter(chain,'Test wallet'),{account,methods,connect:valid})
    const wallets=new Wallets(valid)
    await assert.rejects(wallets.connect(wallet))
    assert.equal(wallets.sessions.size,0)
  }
})
test('account changes while wallet is signing invalidate the pending transaction',async()=>{
  const wallets=new Wallets(valid)
  const w=await wallets.connect(Object.assign(new WalletAdapter(SOL,'Test wallet'),{connect:valid,
    account:owner,methods:['solana_signTransaction'],invoke:async()=>{wallets.drop(SOL);return {}}}))
  await assert.rejects(w.request('solana_signMessage',{}))
  await assert.rejects(w.request('solana_signTransaction',{}))
  assert.equal(wallets.sessions.size,0)
})
test('stock token search rejects lookalikes and applies current Token-2022 ratio only to display',async()=>{
  const a=mints[5],row={id:a.id,symbol:a.symbol,decimals:8,isVerified:true,tags:['xstocks']}
  const list=await searchTokens(async()=>[row,{...row,isVerified:false},{...row,id:'malformed'}],'NVDAx')
  assert.deepEqual(list,[a])
  const info=await mintInfo(async()=>({id:1,result:{value:{owner:'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
    data:{parsed:{type:'mint',info:{isInitialized:true,decimals:8,extensions:[{extension:'scaledUiAmountConfig',
      state:{multiplier:'0.5',newMultiplier:'1.012345678901234',newMultiplierEffectiveTimestamp:1}}]}}}}}}),a.id)
  assert.equal(units(info.multiplier*raw('2',8),26),'2.024691357802468')
  assert.equal(ticket({...sol,base:a,side:'sell',amount:'2'}).amount,200000000n)
})
test('scaled GEx display matches the wallet while both raw thresholds remain in mint units',async()=>{
  const ge={id:'XsfsBjSZoXXKJsxoSt8TyLYsjhBAKFaDPZTCQbFRirP',symbol:'GEx',d:8,multiplier:raw('1.0019773541283725',18)}
  const x=ticket({...sol,base:ge,amount:'19'})
  const quote={inputMint:x.input.id,outputMint:ge.id,inAmount:'19000000',outAmount:'5267816',otherAmountThreshold:'5267816',
    swapMode:'ExactIn',slippageBps:0,router:'jupiterz',guaranteedPrice:true}
  const result=await quoteSwap(async()=>quote,x)
  assert.equal(result.min,5267816n)
  assert.equal(result.out,5267816n)
  assert.equal(result.scaledOut,'0.052782323377… GEx')
  const lines=new Map(result.lines)
  assert.equal(lines.get('預估收到（顯示量）'),result.scaledOut)
  assert.equal(lines.get('最低收到（鏈上）'),'0.05267816 GEx')
  const variable=await quoteSwap(async()=>({...quote,slippageBps:50,otherAmountThreshold:'5250000'}),x)
  assert.equal(variable.min,5250000n)
  assert.equal(new Map(variable.lines).get('最低收到（顯示量）'),'0.052603811091… GEx')
  const unchanged=await quoteSwap(async()=>quote,ticket({...sol,amount:'19',base:{...ge,multiplier:raw('1',18)}}))
  assert.equal(unchanged.scaledOut,'')
})
test('Jupiter swap quote binds the mints, amount, signer and user slippage',async()=>{
  const x=ticket(sol)
  const quote={inputMint:x.input.id,outputMint:x.output.id,inAmount:String(x.amount),outAmount:'1000000',
    otherAmountThreshold:'995000',swapMode:'ExactIn',taker:owner,slippageBps:50}
  const r=await quoteSwap(async(s,path)=>{
    assert.equal(s,'jup')
    assert(path.startsWith('/swap/v2/order?')&&path.includes('taker='+owner))
    return quote
  },x,owner)
  assert.equal(r.min,995000n)
  assert.equal(new Map(r.lines).get('滑價上限'),'0.5%')
  assert(!new Map(r.lines).has('Jupiter 報價滑價'))
  for(const patch of [{taker:''},{inputMint:x.output.id},{inAmount:'200'},{otherAmountThreshold:'900000'},
    {slippageBps:51},{slippageBps:0},{error:'No route'}])
    await assert.rejects(quoteSwap(async()=>({...quote,...patch}),x,owner))
})
test('a stricter Jupiter quote keeps the selected cap separate from quoted slippage',async()=>{
  const x=ticket({...sol,bps:'200'})
  for(const [slippageBps,otherAmountThreshold,expected] of [[0,'1000000','0%'],[30,'997000','0.3%']]){
    const result=await quoteSwap(async(s,path)=>{
      assert.equal(new URLSearchParams(path.split('?')[1]).get('slippageBps'),'200')
      return {inputMint:x.input.id,outputMint:x.output.id,inAmount:String(x.amount),outAmount:'1000000',
        otherAmountThreshold,swapMode:'ExactIn',slippageBps}
    },x)
    const lines=new Map(result.lines)
    assert.equal(lines.get('滑價上限'),'2%')
    assert.equal(lines.get('Jupiter 報價滑價'),expected)
    assert.equal(result.min,BigInt(otherAmountThreshold))
  }
})
test('fixed-rate buy/sell orders round output upwards including across decimal scales',()=>{
  const x=ticket({...sol,amount:'1',base:mints[5]})
  const buy=exactTerms(x,'3','1',1000)
  assert.deepEqual(buy,{makingAmount:'1000000',takingAmount:'33333334',expiredAt:'86401'})
  assert.equal(exactTerms(ticket({...sol,amount:'0.00000001',base:mints[5],side:'sell'}),'10',7).takingAmount,'1')
})
test('the price is always quote per base and the earlier RFQ expiry wins',()=>{
  assert.equal(unitPrice(ticket(sol),2000000000n)[1],'50 USDC / SOL')
  assert.equal(unitPrice(ticket({...sol,amount:'2',side:'sell'}),100000000n)[1],'50 USDC / SOL')
  const now=1790000000000
  assert.equal(swapDeadline(null,now),now+20000)
  assert.equal(swapDeadline('1790000004',now),now+4000)
  assert.equal(swapDeadline(new Date(now+10000).toISOString(),now),now+10000)
  assert.throws(()=>swapDeadline(String(now-1),now))
})
test('Jupiter V2 supports buy/sell triggers, TP/SL, trailing, and scheduled price-banded DCA',()=>{
  const x=ticket({...sol,mode:'trigger'})
  const f={days:'7',condition:'below',price:'52.25',tp:'80',sl:'40',variant:'otoco'}
  const {body}=triggerTerms(x,f,0)
  assert.equal(body.orderType,'otoco')
  assert.equal(body.triggerMint,sol.base.id)
  assert.equal(body.triggerPriceUsd,52.25)
  assert.equal(body.tpSlippageBps,50)
  assert.equal(body.expiresAt,604800000)
  assert.throws(()=>triggerTerms(x,{...f,tp:'30'}))
  const y=ticket({...sol,side:'sell',mode:'trigger'})
  assert.equal(triggerTerms(y,{...f,variant:'oco'}).body.orderType,'oco')
  assert.equal(triggerTerms(y,{...f,variant:'trail',trail:'190'}).body.triggerCondition,'below')
  const d=ticket({...sol,mode:'dca'})
  const g={count:'7',interval:'60',min:'10',max:'500',start:'1970-01-02T00:00:00Z'}
  const schedule=triggerTerms(d,g,0).body
  assert.equal(schedule.orderType,'price_conditional')
  assert.equal(schedule.intervalSeconds,3600)
  assert.equal(schedule.orderCount,7)
  assert.equal(schedule.inputAmount,'100000000')
  assert.equal(schedule.beginFillAt,'1970-01-02T00:00:00.000Z')
  for(const patch of [{min:'900'},{count:'1'},{interval:'0'},{start:'1975-01-01'}])assert.throws(()=>triggerTerms(d,{...g,...patch},0))
})
test('auth signs a Jupiter-only challenge and sends a verified base58 signature',async()=>{
  const challenge='Sign this message to authenticate with Jupiter that you are the owner of '+owner+'.\n\nThis challenge expires at 2027-10-10T00:00:00.000Z with the nonce of '+id+'.'
  const j=new Jupiter(async(s,path,body)=>{
    if(path.endsWith('challenge'))return {challenge,type:'message'}
    assert.equal(path,'/trigger/v2/auth/verify')
    assert.equal(body.authMode,'access_refresh')
    assert(ed25519.verify(base58.decode(body.signature),new TextEncoder().encode(challenge),base58.decode(owner)))
    return auth
  },{valid,account:owner,request:async(method,p)=>{
    assert.equal(method,'solana_signMessage')
    return {signature:base58.encode(ed25519.sign(base58.decode(p.message),secret))}
  }})
  await j.authenticate()
  assert.equal(j.auth,auth)
  j.api=async()=>({challenge:'some other payload '+owner,type:'message'})
  j.wallet.request=denied
  await assert.rejects(j.authenticate())
})

// A local wire fixture. No executable network service in these tests.
function unsigned(n=0){
  const msg=new Uint8Array([1,0,1,2,...base58.decode(owner),...base58.decode('ComputeBudget111111111111111111111111111111'),
    ...new Uint8Array(32).fill(n),1,1,0,5,2,32,161,7,0])
  return base64.encode(new Uint8Array([1,...new Uint8Array(64),...msg]))
}
const depositAccount=base58.encode(new Uint8Array(32).fill(27))
async function depositTx(amount,destination=depositAccount){
  const spl='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
  const [source]=await getProgramDerivedAddress({
    programAddress:'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
    seeds:[owner,spl,sol.quote.id].map(k=>base58.decode(k))
  })
  const data=new Uint8Array(10)
  data[0]=12
  new DataView(data.buffer).setBigUint64(1,amount,true)
  data[9]=6
  const keys=[owner,source,destination,sol.quote.id,spl].flatMap(k=>[...base58.decode(k)])
  return base64.encode(new Uint8Array([1,...new Uint8Array(64),1,0,2,5,...keys,
    ...new Uint8Array(32),1,4,4,1,3,2,0,10,...data]))
}
const signWallet={valid,account:owner,request:async(method,{transaction})=>{
  assert.equal(method,'solana_signTransaction')
  const tx=getTransactionDecoder().decode(base64.decode(transaction))
  return {signature:base58.encode(ed25519.sign(tx.messageBytes,secret))}
}}
test('verify the wallet signature and reject replaced messages, missing signer and wrong signature',async()=>{
  const result=await signSolana(signWallet,unsigned())
  const decoded=getTransactionDecoder().decode(base64.decode(result))
  assert(ed25519.verify(decoded.signatures[owner],decoded.messageBytes,base58.decode(owner)))
  await assert.rejects(inspectSolana(decoded,owner))
  await assert.rejects(signSolana({...signWallet,account:mints[1].id},unsigned()))
  await assert.rejects(signSolana({...signWallet,request:async()=>({transaction:unsigned(2)})},unsigned()))
  await assert.rejects(signSolana({...signWallet,request:async()=>({signature:base58.encode(new Uint8Array(64))})},unsigned()))
})
test('reject empty market routes and changed deposit instructions even if response metadata matches',async()=>{
  await assert.rejects(signSolana({...signWallet,request:denied},unsigned(),{x:ticket(sol)}))
  const terms={x:ticket({...sol,mode:'dca'}),vault:mints[3].id,deposit:depositAccount}
  const inspect=wire=>inspectSolana(getTransactionDecoder().decode(base64.decode(wire)),owner,terms)
  await assert.rejects(inspect(unsigned()))
  await assert.rejects(inspect(await depositTx(100000001n)))
  await assert.rejects(inspect(await depositTx(100000000n,mints[4].id)))
  assert.equal(await inspect(await depositTx(100000000n)),0)
})
test('V2 craft matches the authenticated vault. Submit signed DCA only on send()',async()=>{
  let created=0,wrong=true
  const transaction=await depositTx(100000000n)
  const api=async(service,path,b,token)=>{
    if(service==='solana')return {id:1,result:{value:5000}}
    assert.equal(token,auth.accessToken)
    if(path.startsWith('/trigger/v2/orders/history/dca?'))return {orders:[],pagination:{total:0}}
    if(path==='/trigger/v2/vault')return {userPubkey:owner,vaultPubkey:mints[3].id}
    if(path==='/trigger/v2/deposit/craft'){
      assert.equal(b.orderType,'dca')
      assert(!('orderSubType' in b))
      return {transaction,inputTokenAccount:depositAccount,requestId:id,tokenDecimals:6,amount:b.amount,mint:b.inputMint,receiverAddress:mints[wrong?4:3].id}
    }
    assert.equal(path,'/trigger/v2/orders/dca')
    assert.equal(b.inputAmount,'100000000')
    assert.equal(b.orderType,'time_based')
    assert.notEqual(b.depositSignedTx,transaction)
    created++
    return {id,txSignature:'local'}
  }
  const j=new Jupiter(api,signWallet)
  j.auth=auth
  const args=[ticket({...sol,mode:'dca'}),{count:'5',interval:'60'}]
  await assert.rejects(j.prepare(...args))
  wrong=false
  const p=await j.prepare(...args)
  assert.equal(created,0)
  assert.equal((await p.send()).order,id)
  assert.equal(created,1)
})
test('V2 edits require the open order owner and a separate authenticated confirmation',async()=>{
  let sent=0
  const j=new Jupiter(async(s,path,body,token,patch)=>{
    assert.equal(path,'/trigger/v2/orders/price/'+id)
    assert.equal(token,auth.accessToken)
    assert.equal(patch,true)
    assert.deepEqual(body,{orderType:'single',triggerPriceUsd:50.12,slippageBps:50})
    sent++
    return {id}
  },{account:owner,valid,request:denied})
  j.auth=auth
  const row={id,kind:'trigger',orderType:'single',state:'open',userPubkey:owner}
  const fields={price:'50.12',bps:'50'}
  for(const invalid of [{kind:'dca'},{state:'filled'},{userPubkey:mints[0].id}]){
    assert.throws(()=>j.updatePlan({...row,...invalid},fields))
  }
  const plan=j.updatePlan(row,fields)
  assert.equal(sent,0)
  assert.equal((await plan.send()).updated,true)
  assert.equal(sent,1)
})
test('Jupiter V2 paginated listing isolates the owner and separates withdrawal initiation from signing',async()=>{
  const calls=[]
  let wrong=true
  const j=new Jupiter(async(s,path,b)=>{
    calls.push(path)
    if(s==='solana')return {id:1,result:{value:5000}}
    if(path.includes('/history/'))return {orders:[{userPubkey:wrong?'other':owner,id,state:'withdrawing',inputMint:mints[0].id,outputMint:mints[1].id}],pagination:{total:50}}
    if(path.includes('/confirm-cancel/')){
      assert.equal(b.cancelRequestId,id)
      return {id,txSignature:'local'}
    }
    return {id,requestId:id,transaction:unsigned()}
  },signWallet)
  j.auth=auth
  await assert.rejects(j.list('dca',false))
  wrong=false
  const r=await j.list('dca',false,2)
  assert(r.more&&calls[1].includes('offset=20'))
  const p=await j.cancel(r.orders[0])
  assert.equal(calls[2],'/trigger/v2/orders/dca/cancel/'+id)
  assert(!calls.some(c=>c.includes('confirm-cancel')))
  await p.send()
  assert.equal(calls.at(-1),'/trigger/v2/orders/dca/confirm-cancel/'+id)
})
test('SQS single-route quote encodes every hop and enforces positive min out',async()=>{
  const x=ticket(osm),r={amount_in:{denom:x.input.id,amount:String(x.amount)},amount_out:'1001',
    route:[{in_amount:String(x.amount),out_amount:'1001',pools:[{id:11,token_out_denom:'uatom'},{id:124,token_out_denom:'uosmo'}]}]}
  const result=await marketRoute(async(s,path)=>{assert(path.includes('singleRoute=true'));return r},x)
  assert.equal(result.min,996n)
  const msg=swapMessage(osmo,x,result)
  assert.equal(msg.typeUrl,'/osmosis.poolmanager.v1beta1.MsgSwapExactAmountIn')
  assert(hex.encode(msg.value).includes('1209080b12057561746f6d1209087c1205756f736d6f'))
  assert(hex.encode(msg.value).endsWith('2203393936'))
  r.route[0].pools[1].token_out_denom='bad'
  await assert.rejects(marketRoute(async()=>r,x))
})
test('tick search uses opposite rounding for bids and asks at nonrepresentable prices and varying decimals',()=>{
  for(const [b,q] of [[6,6],[8,6],[6,18],[18,6]]){
    const price='1.234567895',base={d:b},quote={d:q}
    const bid=limitTick(price,base,quote,true),ask=limitTick(price,base,quote,false)
    assert.equal(bid+1,ask)
    const target=raw(price,18)*10n**BigInt(q)
    assert(tickPrice(bid)*10n**BigInt(b)<target)
    assert(tickPrice(ask)*10n**BigInt(b)>target)
  }
})
const row={owner:osmo,order_id:99,orderbookAddress:book,order_direction:'ask',tick_id:0,
  base_asset:{symbol:'uosmo'},quote_asset:{symbol:coins[3].id},claim_bounty:'',
  placed_quantity:'100000000',quantity:'100000000',totalFilled:'0',status:'open'}
function bookApi(patch={},poolBook=book){
  return async(s,path)=>{
    if(path.startsWith('/passthrough'))return {orders:[{...row,...patch}],is_best_effort:false}
    if(path.startsWith('/pools'))return [{base:'uosmo',quote:coins[3].id,contract_address:book,pool_id:1933}]
    if(path.startsWith('/osmosis'))return {pool:{pool_id:'1933',contract_address:poolBook,'@type':'/osmosis.cosmwasmpool.v1beta1.CosmWasmPool'}}
    const query=fold(base64.decode(path.split('/').at(-1)))
    return {data:query.denoms?{base_denom:'uosmo',quote_denom:coins[3].id}:query.is_active?true:'0.001'}
  }
}
test('Osmosis limit orders bind the canonical contract, order side and exact attached funds',async()=>{
  for(const side of ['buy','sell']){
    const x=ticket({...osm,side,mode:'limit'})
    const plan=await osmoOrder(bookApi(),x,'0.01',osmo)
    const msg=MsgExecuteContract.decode(plan.message.value)
    assert.equal(msg.contract,book)
    assert.equal(fold(msg.msg).place_limit.order_direction,side==='buy'?'bid':'ask')
    assert.deepEqual(msg.funds,[{denom:x.input.id,amount:'100000000'}])
    await assert.rejects(osmoOrder(bookApi({},osmo),x,'0.1',osmo))
  }
})
test('recheck owner and fills, disallow a partial cancel until claimed',async()=>{
  const cancel=await manageBook(bookApi(),osmo,{...row,book,id:99,tick:0,base:'uosmo',quote:coins[3].id,side:'ask'},false)
  const msg=MsgExecuteContract.decode(cancel.message.value)
  assert.deepEqual(fold(msg.msg),{cancel_limit:{tick_id:0,order_id:99}})
  assert.deepEqual(msg.funds,[])
  const order={owner:osmo,id:99,tick:0,book,side:'ask',base:'uosmo',quote:coins[3].id}
  const partial=bookApi({totalFilled:'20000000',status:'partiallyFilled'})
  await assert.rejects(manageBook(partial,osmo,order,false))
  await assert.rejects(manageBook(bookApi(),osmo,{...order,owner:'other'},false))
  const claim=await manageBook(partial,osmo,order,true)
  assert.deepEqual(fold(MsgExecuteContract.decode(claim.message.value).msg),{claim_limit:{tick_id:0,order_id:99}})
})
test('transfers validate Bech32, route, IBC direction, on-chain port, denom and timeout',async()=>{
  assert(address(osmo))
  assert(!address(osmo.slice(0,-1)+'!'))
  const send=await transfer(denied,osmo,coins[0],1n,addr('osmo'),false,false,'123')
  assert.equal(MsgSend.decode(send.message.value).toAddress,addr('osmo'))
  await assert.rejects(transfer(denied,osmo,coins[0],1n,osmo,false,false,''))
  for(const c of coins.slice(1))for(const deposit of [false,true]){
    const from=deposit?addr(c.prefix):osmo,to=deposit?osmo:addr(c.prefix)
    const api=async(chain,path)=>{
      assert.equal(chain,deposit?c.chain:OSMO)
      assert(path.includes('/'+(deposit?c.from:c.to)+'/'))
      return {channel:{version:'ics20-1',state:'STATE_OPEN',counterparty:{port_id:'transfer',channel_id:deposit?c.to:c.from}}}
    }
    await assert.rejects(transfer(api,from,c,19n,to,deposit,true,'{"forward":{}}',10))
    const plan=await transfer(api,from,c,19n,to,deposit,true,'86753',10)
    const msg=MsgTransfer.decode(plan.message.value)
    assert.equal(msg.memo,'86753')
    assert.equal(msg.receiver,to)
    assert.equal(msg.token.denom,deposit?c.denom:c.id)
    assert.equal(msg.timeoutTimestamp,600010000000n)
    await assert.rejects(transfer(async()=>({channel:{state:'STATE_CLOSED'}}),from,c,19n,to,deposit,true,''))
  }
})
test('Cosmos simulate, sign and validate exact protobuf bytes. An uncertain broadcast is never retried',async t=>{
  let sends=0,wrong=true
  const api=async(chain,p,b)=>{
    if(p.endsWith('node_info'))return {default_node_info:{network:chain}}
    if(p.includes('/auth/'))return {account:{address:osmo,account_number:'42',sequence:'17'}}
    if(p.includes('/spendable_'))return {balance:{denom:'uosmo',amount:'100000'}}
    if(p.endsWith('/simulate')){
      assert.equal(TxRaw.decode(base64.decode(b.tx_bytes)).signatures[0].length,64)
      return {gas_info:{gas_used:'100000'}}
    }
    assert.equal(p,'/cosmos/tx/v1beta1/txs')
    sends++
    const tx=TxRaw.decode(base64.decode(b.tx_bytes))
    assert.equal(TxBody.decode(tx.bodyBytes).memo,'123')
    assert.equal(AuthInfo.decode(tx.authInfoBytes).fee.amount[0].amount,'3500')
    throw Error('network timeout')
  }
  const pubkey=base64.encode(publicKey)
  const wallet={chain:OSMO,valid,account:osmo,request:async(method,p)=>{
    if(method==='cosmos_getAccounts')return [{address:osmo,algo:'secp256k1',pubkey}]
    assert.equal(method,'cosmos_signDirect')
    const signed=p.signDoc
    const digest=sha256(SignDoc.encode(SignDoc.fromPartial({...signed,accountNumber:42n,bodyBytes:base64.decode(signed.bodyBytes),
      authInfoBytes:base64.decode(signed.authInfoBytes)})).finish())
    const signature=base64.encode(secp256k1.sign(digest,secret).toCompactRawBytes())
    return {signed:wrong?{...signed,chainId:'other'}:signed,signature:{signature,pub_key:{value:pubkey}}}
  }}
  const intent=await transfer(denied,osmo,coins[0],10n,addr('osmo'),false,false,'123')
  await assert.rejects(prepareCosmos(api,wallet,{...intent,input:{id:'uosmo',amount:99999n}}))
  const plan=await prepareCosmos(api,wallet,intent)
  await assert.rejects(plan.send())
  assert.equal(sends,0)
  wrong=false
  const result=await plan.send()
  assert.equal(sends,1)
  assert(result.pending&&/^[0-9A-F]{64}$/.test(result.id))
  const slow=await prepareCosmos(api,wallet,intent)
  const request=wallet.request
  wallet.request=async(...args)=>{
    const reply=await request(...args)
    t.mock.method(Date,'now',()=>slow.till+1)
    return reply
  }
  await assert.rejects(slow.send())
  assert.equal(sends,1)
})
test('pending receipt lookup is read-only and verifies the transaction ID',async()=>{
  const hash='A'.repeat(64),id=base58.encode(new Uint8Array(64).fill(2))
  const status=await cosmosStatus(async(chain,path,body)=>{
    assert.equal(path,'/cosmos/tx/v1beta1/txs/'+hash)
    assert.equal(body,undefined)
    return {tx_response:{txhash:hash,height:'50',code:0}}
  },OSMO,hash)
  assert(!status.pending&&!status.failed)
  await assert.rejects(cosmosStatus(async()=>({tx_response:{txhash:'B'.repeat(64)}}),OSMO,hash))
  const result=await solStatus(async(service,path,body)=>{
    assert.equal(body.method,'getSignatureStatuses')
    assert.deepEqual(body.params[0],[id])
    return {result:{value:[{confirmationStatus:'confirmed',err:{InstructionError:1}}]},id:1}
  },id)
  assert(!result.pending&&result.failed)
})

test('Trigger requires a configured personal API key before a login continuation',async()=>{
  globalThis.window??={}
  const {TradingDesk}=await import('../app/src/main/assets/trading.js')
  const desk={config:{hasKey:false},wallet:{methods:['solana_signMessage']},jup:{auth:{}}}
  assert.throws(()=>TradingDesk.prototype.auth.call(desk,denied),/API key/)
  desk.config.hasKey=true
  assert.equal(TradingDesk.prototype.auth.call(desk,()=>42),42)
})
test('Trigger mint checks flag transfer hooks and transfer fees independently of scaled amounts',async()=>{
  for(const extension of ['transferFeeConfig','transferHook']){
    const info=await mintInfo(async()=>({id:1,result:{value:{owner:'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
      data:{parsed:{type:'mint',info:{isInitialized:true,decimals:6,extensions:[{extension}]}}}}}}),mints[1].id)
    assert.equal(info.restricted,true)
    const x=ticket({...sol,mode:'dca'})
    await assert.rejects(new Jupiter(denied,signWallet).prepare({...x,input:{...x.input,...info}},{count:'5',interval:'60'}),/Trigger/)
  }
})
test('DCA checks the whole wallet at review and again before signing. A fee change is provably unsigned',async()=>{
  const transaction=await depositTx(100000000n)
  for(const scenario of ['already-full','became-full','fee','ok']){
    let lookups=0,fees=0,posts=0,requests=0
    const j=new Jupiter(async(service,path)=>{
      if(service==='solana')return {id:1,result:{value:++fees===2&&scenario==='fee'?6000:5000}}
      if(path.startsWith('/trigger/v2/orders/history/dca?')){
        lookups++
        const total=scenario==='already-full'||scenario==='became-full'&&lookups===2?10:9
        return {orders:[],pagination:{total}}
      }
      if(path==='/trigger/v2/vault')return {userPubkey:owner,vaultPubkey:mints[3].id}
      if(path==='/trigger/v2/deposit/craft')return {transaction,inputTokenAccount:depositAccount,requestId:id,
        tokenDecimals:6,amount:'100000000',mint:sol.quote.id,receiverAddress:mints[3].id}
      assert.equal(path,'/trigger/v2/orders/dca')
      posts++
      return {id,txSignature:'local'}
    },{...signWallet,request:(...args)=>{requests++;return signWallet.request(...args)}})
    j.auth=auth
    const review=()=>j.prepare(ticket({...sol,mode:'dca'}),{count:'5',interval:'60'})
    if(scenario==='already-full')await assert.rejects(review(),/10/)
    else{
      const plan=await review()
      if(scenario==='ok')await plan.send()
      else await assert.rejects(plan.send(),scenario==='fee'?e=>e.feeChanged===true:/10/)
      assert.equal(plan.walletRequested(),scenario==='ok')
    }
    assert.equal(requests,scenario==='ok'?1:0)
    assert.equal(posts,requests)
  }
})
