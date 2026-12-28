// Synthetic v0 Order Engine fill. All keys, balances and simulation results
// are local fixtures. No live orders, signatures or RPC calls are needed.
import {base58,base64,ed25519,hex} from '../app/src/main/assets/vendor/protocol.js'
import {ata,associated,compute,tokenSystem} from '../app/src/main/assets/solana-instructions.js'
import {orderEngine} from '../app/src/main/assets/jupiter-rfq.js'
import {tokenPrograms} from '../app/src/main/assets/spl.js'
import {mints} from '../app/src/main/assets/trade-core.js'

const [spl,t22]=tokenPrograms
const usdc=mints[1].id
const key=n=>base58.encode(ed25519.getPublicKey(new Uint8Array(32).fill(n)))
const u64=n=>Array.from({length:8},(_,i)=>Number(BigInt(n)>>BigInt(i*8)&255n))
const balance=(accountIndex,owner,mint,amount)=>({accountIndex,owner,mint,programId:mint===usdc?spl:t22,
  uiTokenAmount:{amount,decimals:mint===usdc?6:8}})
const cpi=(programId,type,info)=>({programId,stackHeight:2,parsed:{type,info}})
const ge={id:'XsfsBjSZoXXKJsxoSt8TyLYsjhBAKFaDPZTCQbFRirP',symbol:'GEx',d:8}

export async function rfqFixture({stock=ge,inAmount='19213800',outAmount='5307875',sponsored=false,existing=false}={}){
  const owner=key(7),maker=key(8),payer=sponsored?key(9):owner,mint=stock.id
  const [from,to,receiver,source]=await Promise.all([ata(owner,usdc,spl),ata(maker,usdc,spl),
    ata(owner,mint,t22),ata(maker,mint,t22)])
  const signers=sponsored?[maker,payer,owner]:[maker,owner],n=signers.length
  const keys=[...signers,from,to,receiver,source,tokenSystem,compute,spl,t22,mint,orderEngine,...(existing?[]:[associated]),usdc]
  const ix=(program,accounts,data)=>[keys.indexOf(program),accounts.length,...accounts.map(k=>keys.indexOf(k)),data.length,...data]
  const feeBps=sponsored?34:10,fee=n*5000+200,rent=790525
  const expires=String(Math.floor(Date.now()/1000)+120)
  function quote(serial=1){
    const ops=[ix(compute,[],[3,...u64(1000)]),ix(compute,[],[2,64,13,3,0])]
    if(!existing)ops.push(ix(associated,[payer,receiver,owner,mint,tokenSystem,t22],[1]))
    ops.push(ix(orderEngine,[owner,maker,from,to,receiver,source,usdc,spl,mint,t22,tokenSystem],
      [...hex.decode('a860b7a35c0a28a0'),...u64(inAmount),...u64(outAmount),...u64(expires),feeBps,0,0,0,0]))
    const transaction=base64.encode(Uint8Array.from([n,...new Uint8Array(64*n),128,n,0,existing?7:8,keys.length,
      ...keys.flatMap(k=>[...base58.decode(k)]),...new Uint8Array(32).fill(serial),ops.length,...ops.flat(),0]))
    const pair={inputMint:usdc,outputMint:mint,inAmount,outAmount}
    return {...pair,router:'jupiterz',swapType:'rfq',swapMode:'ExactIn',guaranteedPrice:true,slippageBps:0,
      otherAmountThreshold:outAmount,maker,taker:owner,requestId:'order-'+serial,quoteId:'quote-'+serial,
      routePlan:[{percent:100,bps:10000,swapInfo:{label:'JupiterZ',ammKey:maker,...pair}}],
      feeBps,signatureFeePayer:maker,prioritizationFeePayer:maker,signatureFeeLamports:n*5000,
      prioritizationFeeLamports:200,rentFeePayer:payer,rentFeeLamports:existing?0:754475,expireAt:expires,transaction}
  }
  function simulation(){
    const preBalances=keys.map(()=>10000000),rows=[balance(n,owner,usdc,inAmount),balance(n+1,maker,usdc,'10000'),
      balance(n+3,maker,mint,'1')]
    const innerInstructions=[],index=existing?2:3
    if(existing)rows.push(balance(n+2,owner,mint,'200'))
    else{
      preBalances[n+2]=0
      innerInstructions.push({index:2,instructions:[
        cpi(t22,'getAccountDataSize',{mint}),
        cpi(tokenSystem,'createAccount',{source:payer,newAccount:receiver,owner:t22,lamports:rent,space:179}),
        cpi(t22,'initializeImmutableOwner',{account:receiver}),
        cpi(t22,'initializeAccount3',{account:receiver,owner,mint})]})
    }
    innerInstructions.push({index,instructions:[
      cpi(spl,'transfer',{authority:owner,source:from,destination:to,amount:inAmount}),
      cpi(t22,'transferChecked',{authority:maker,source,destination:receiver,mint,tokenAmount:{amount:outAmount,decimals:8}})]})
    return {fee,err:{InstructionError:[index,{Custom:1}]},preBalances,postBalances:preBalances.map((b,i)=>i?b:b-fee),
      preTokenBalances:rows,postTokenBalances:structuredClone(rows),innerInstructions,
      logs:[orderEngine+' invoke [1]',spl+' invoke [2]',spl+' success',t22+' invoke [2]',
        t22+' failed: custom program error: 0x1',orderEngine+' failed: custom program error: 0x1'].map(x=>'Program '+x)}
  }
  const mintData={owner:t22,data:{parsed:{type:'mint',info:{mintAuthority:'7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj',
    isInitialized:true,decimals:8,extensions:[{extension:'transferHook',state:{programId:null}},
      {extension:'scaledUiAmountConfig',state:{multiplier:'1.0019773541283725',newMultiplier:'1.0019773541283725',newMultiplierEffectiveTimestamp:0}}]}}}}
  return {owner,maker,receiver,fee,quote,simulation,mintData,base:{...stock,tokenProgram:t22},cash:{...mints[1],tokenProgram:spl}}
}
