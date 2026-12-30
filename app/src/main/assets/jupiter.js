import {base58,base64,hex,sha256,ed25519,getTransactionEncoder,getTransactionDecoder,getCompiledTransactionMessageDecoder} from './vendor/protocol.js'
import {SOL,SOL_MINT,check,solKey,t,raw,ratePrice,units,power,integer,ceil,textBytes,params,unitPrice} from './trade-core.js'
import {tokenPrograms} from './spl.js'
import {tokenSystem,associated,compute,ata,u64} from './solana-instructions.js'
import {orderEngine,fixedStockQuote,verifyMakerShortfall} from './jupiter-rfq.js'

const recurring='/recurring/v1'
const v2='/trigger/v2',v1='/trigger/v1',swap='/swap/v2'
const maxSol=(1n<<64n)-1n
const same=(a,b)=>a.length===b.length&&a.every((b1,i)=>b1===b[i])
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s)
const stale=message=>Object.assign(Error(message),{quoteExpired:true})
function expired(till){
  if(Date.now()>=till)throw stale(t('委託已過期，請重新預覽。','Order expired. Preview again.'))
}
const safeId=value=>typeof value==='string'&&value.length>0&&value.length<128
async function rpcResult(api,method,params){
  const res=await api('solana','/',{jsonrpc:'2.0',id:1,method,params})
  check(!res.error&&res.result&&res.id===1,t('Solana 節點未能核對資料。','Solana RPC check failed.'))
  return res.result
}
async function rpc(api,method,params){
  return (await rpcResult(api,method,params)).value
}
export async function searchTokens(api,query){
  check(/^[A-Za-z0-9 ._-]{1,48}$/.test(query))
  const results=await api('jup','/tokens/v2/search?'+params({query}))
  return results.filter(a=>a.isVerified===true&&solKey(a.id)&&/^[A-Za-z0-9.$_-]{1,22}$/.test(a.symbol)&&
    Number.isInteger(a.decimals)&&a.decimals>=0&&a.decimals<=18)
    .map(a=>({id:a.id,d:a.decimals,symbol:a.symbol,stock:a.tags?.some(x=>['xstocks','stocks','equities'].includes(x))||false}))
}
export async function mintInfo(api,mint){
  check(solKey(mint))
  if(mint===SOL_MINT)return {d:9}
  const result=await rpc(api,'getAccountInfo',[mint,{encoding:'jsonParsed',commitment:'confirmed'}])
  const parsed=result?.data?.parsed
  check(tokenPrograms.includes(result?.owner)&&parsed?.type==='mint'&&parsed.info?.isInitialized===true)
  const d=integer(parsed.info.decimals,0,18)
  const restricted=parsed.info.extensions?.some(e=>['transferHook','transferFeeConfig'].includes(e.extension))
  const state=parsed.info.extensions?.find(e=>e.extension==='scaledUiAmountConfig')?.state
  const info={d,tokenProgram:result.owner,...(restricted?{restricted:true}:{})}
  if(!state)return info
  const multiplier=String(Number(state.newMultiplierEffectiveTimestamp)*1000<=Date.now()?state.newMultiplier:state.multiplier)
  return {...info,multiplier:raw(multiplier,18)}
}
export async function solBalance(api,owner,asset){
  if(asset.id===SOL_MINT){
    const n=await rpc(api,'getBalance',[owner,{commitment:'confirmed'}])
    return BigInt(integer(n))
  }
  const items=await rpc(api,'getTokenAccountsByOwner',[owner,{mint:asset.id},{encoding:'jsonParsed',commitment:'confirmed'}])
  return items.reduce((sum,r)=>{
    const a=r.account?.data?.parsed?.info
    check(a.owner===owner&&a.mint===asset.id&&a.tokenAmount?.decimals===asset.d&&/^\d+$/.test(a.tokenAmount.amount))
    return a.state==='initialized'?sum+BigInt(a.tokenAmount.amount):sum
  },0n)
}

export async function quoteSwap(api,x,owner,excludeRouters){
  const query={inputMint:x.input.id,outputMint:x.output.id,amount:String(x.amount),slippageBps:x.bps}
  if(owner)query.taker=owner
  if(excludeRouters)query.excludeRouters=excludeRouters
  const r=await api('jup',swap+'/order?'+params(query))
  return verifyQuote(r,x,owner)
}
// Token-2022 wallets may display a scaled quantity. This string is for
// comparison only. Verify and sign using the untouched atomic out/min values.
function displayOutput(asset,amount){
  if(!asset.multiplier||asset.multiplier===power(18))return ''
  const exact=units(amount*asset.multiplier,asset.d+18)
  return exact.replace(/(\.\d{12})\d+$/,'$1…')+' '+asset.symbol
}
function verifyQuote(r,x,owner){
  if(['NO_ROUTES_FOUND','COULD_NOT_FIND_ANY_ROUTE','TOKEN_NOT_TRADABLE'].includes(r.errorCode)||
    typeof r.error==='string'&&/^(no route(s)?( found)?|could not find any route|failed to get quotes)$/i.test(r.error))
    throw Object.assign(Error(t('Jupiter 暫時沒有可用路徑。','No Jupiter route available.')),{missingQuote:true})
  check(!r.error&&!r.errorCode,t('無可用報價或餘額不足。','No quote or insufficient funds.'))
  check(r.inputMint===x.input.id&&r.outputMint===x.output.id&&r.swapMode==='ExactIn'&&
    r.inAmount===String(x.amount)&&(!owner||r.taker===owner))
  const out=raw(r.outAmount,0,maxSol),min=raw(r.otherAmountThreshold,0,maxSol)
  const bps=integer(r.slippageBps,0,x.bps)
  check(min<=out&&min>=out*BigInt(10000-bps)/10000n)
  const scaledOut=displayOutput(x.output,out)
  const lines=[[scaledOut?t('預估收到（鏈上）','Est. on-chain'):t('預估收到','Est. proceeds'),units(out,x.output.d)+' '+x.output.symbol]]
  if(scaledOut)lines.push([t('預估收到（顯示量）','Est. display amount'),scaledOut])
  lines.push(unitPrice(x,out),[scaledOut?t('最低收到（鏈上）','Min. on-chain'):t('最低收到','Minimum'),units(min,x.output.d)+' '+x.output.symbol])
  if(scaledOut&&out!==min)lines.push([t('最低收到（顯示量）','Min. display amount'),displayOutput(x.output,min)])
  lines.push([t('滑價上限','Max slippage'),x.bps/100+'%'])
  if(bps<x.bps)lines.push([t('Jupiter 報價滑價','Jupiter quoted slippage'),bps/100+'%'])
  lines.push([t('路由','Route'),r.router||'Jupiter'])
  if(r.feeBps!=null)lines.push([t('路由費率','Route fee'),integer(r.feeBps,0,10000)/100+'%'])
  if(r.priceImpact!=null&&Number.isFinite(+r.priceImpact))lines.push([t('價格影響','Price impact'),Number(r.priceImpact).toFixed(3)+'%'])
  // For a wallet order the review uses the rent checked against that transaction.
  if(!owner&&r.rentFeeLamports)lines.push([t('帳戶租金','Rent'),units(integer(r.rentFeeLamports),9)+' SOL'])
  return {r,out,min,lines,scaledOut,trade:tradeAmounts(x,out)}
}

// Keep the actual quantities for display. A slippage floor or a rounded
// string from the review would give a different per-share price.
function tradeAmounts({input,output,amount,mode,buy},out){
  const token=({id,d,multiplier})=>({id,d,multiplier})
  return {input:token(input),output:token(output),amount,out,mode,buy}
}
export async function solStatus(api,id){
  check(typeof id==='string'&&id.length<=88&&base58.decode(id).length===64)
  const {value:[status],context}=await rpcResult(api,'getSignatureStatuses',[[id],{searchTransactionHistory:true}])
  if(!['confirmed','finalized'].includes(status?.confirmationStatus)||
    !(status.err===null||typeof status.err==='string'&&status.err.length>0||
      status.err&&typeof status.err==='object'&&!Array.isArray(status.err)&&Object.keys(status.err).length))return {pending:true}
  const finalized=status.confirmationStatus==='finalized'
  // A subscription proves finality at a particular bank, not the exact
  // execution slot. Only getSignatureStatuses or getTransaction supplies that.
  if(finalized&&status.err===null&&status.slot===undefined&&Number.isSafeInteger(context?.slot)&&context.slot>0)
    return {pending:false,failed:false,finalized,contextSlot:context.slot}
  return {pending:false,failed:status.err!==null,slot:status.slot,finalized}
}
export function swapDeadline(expireAt,now=Date.now()){
  const cap=now+20000
  if(expireAt==null)return cap
  const end=/^\d+$/.test(expireAt)?Number(expireAt)*(Number(expireAt)<1e12?1000:1):Date.parse(expireAt)
  check(Number.isFinite(end),t('無效的報價期限。','Invalid quote deadline.'))
  if(end<=now)throw stale(t('報價已過期，請重新預覽。','Quote expired. Preview again.'))
  return Math.min(cap,end)
}

// V1 exact rate is expressed as integer input/output totals. Round in the user's favour.
export function exactTerms(x,price,days,now=Date.now()){
  const p=raw(price,18)
  const want=x.buy?ceil(x.amount*power(18+x.output.d),p*power(x.input.d)):
    ceil(x.amount*p*power(x.output.d),power(18+x.input.d))
  check(want>0n&&want<=maxSol)
  return {makingAmount:String(x.amount),takingAmount:String(want),expiredAt:String(Math.floor(now/1000)+integer(days,1,365)*86400)}
}
export function triggerTerms(x,form,now=Date.now()){
  const lines=[],body={inputMint:x.input.id,outputMint:x.output.id,inputAmount:String(x.amount)}
  if(x.mode==='dca'){
    const orderCount=integer(form.count,2,100000),intervalSeconds=integer(form.interval,1,525600)*60
    const each=x.amount/BigInt(orderCount)
    check(each>0n)
    Object.assign(body,{orderType:'time_based',orderCount,intervalSeconds})
    lines.push([t('執行次數','Rounds'),orderCount],[t('間隔（分鐘）','Interval (min)'),intervalSeconds/60],
      [t('每期投入，餘數併入末期','Per round, remainder in last'),units(each,x.input.d)+' '+x.input.symbol])
    if(form.min||form.max){
      body.orderType='price_conditional'
      body.triggerMint=x.base.id
      if(form.min)body.minPriceUsd=ratePrice(form.min)
      if(form.max)body.maxPriceUsd=ratePrice(form.max)
      check(!(form.min&&form.max)||body.minPriceUsd<body.maxPriceUsd,t('下限必須小於上限。','Minimum must be below maximum.'))
      lines.push([x.base.symbol+' · USD',(form.min||'—')+' – '+(form.max||'—')])
    }
    if(form.start){
      const time=Date.parse(form.start)
      check(time>now&&time<=now+30*86400000,t('開始時間需在未來 30 天內。','Start within the next 30 days.'))
      body.beginFillAt=new Date(time).toISOString()
    }
    lines.push([t('開始','Start'),body.beginFillAt||t('立即','Now')],[t('滑價','Slippage'),t('由 Jupiter 每期決定','Set by Jupiter each round')])
  }else{
    check(x.mode==='trigger'&&['single','oco','otoco','trail'].includes(form.variant))
    const type=form.variant==='trail'?'single':form.variant
    const expiresAt=form.expiresAt??(now+integer(form.days,1,365)*86400000)
    check(Number.isSafeInteger(expiresAt)&&expiresAt>now&&expiresAt<=now+365*86400000,
      t('委託已過期或超出有效期限。','Order expired or outside the allowed term.'))
    Object.assign(body,{orderType:type,triggerMint:x.base.id,expiresAt})
    if(type!=='oco'){
      const trailing=form.variant==='trail'
      body.triggerCondition=trailing?(x.buy?'above':'below'):form.condition
      check(['above','below'].includes(body.triggerCondition))
      body.slippageBps=x.bps
      if(trailing)body.trailingBps=integer(form.trail,50,9000)
      else body.triggerPriceUsd=ratePrice(form.price)
      lines.push([x.base.symbol+' · '+(body.triggerCondition==='below'?t('跌至','Below'):t('升至','Above')),
        trailing?t('移動觸發 ','Trailing ')+body.trailingBps/100+'%':form.price+' USD'])
    }
    if(type!=='single'){
      check(type===(x.buy?'otoco':'oco'))
      body.tpPriceUsd=ratePrice(form.tp)
      body.slPriceUsd=ratePrice(form.sl)
      check(body.tpPriceUsd>body.slPriceUsd,t('停利價需高於停損價。','Take profit must exceed stop loss.'))
      body.tpSlippageBps=x.bps
      body.slSlippageBps=x.bps
      lines.push([t('停利 / 停損','TP / SL'),form.tp+' / '+form.sl+' USD'])
    }
    lines.push([t('到期','Expires'),new Date(body.expiresAt).toLocaleString()],
      [t('滑價上限','Max slippage'),x.bps/100+'%'])
  }
  return {body,lines}
}

const limitProgram='j1o2qRpjcyUwEvwtcfhEQefh773ZgjxcVRry7LDqg5X'
// Trigger V2 may create separate SPL accounts for each order, including both legs of OTOCO.
function accountRent(data,code,destination,terms){
  check(terms.vault&&solKey(destination)&&[terms.deposit,terms.takeProfit].includes(destination))
  let start=4
  if(code===3){
    const seedBytes=u64(data,36)
    check(seedBytes<=32n)
    start=44+Number(seedBytes)
    const key=sha256(new Uint8Array([...data.slice(4,36),...data.slice(44,start),...data.slice(start+16)]))
    check(base58.encode(key)===destination)
  }
  check((code===0||code===3)&&data.length===start+48&&u64(data,start+8)>=165n&&
    u64(data,start+8)<=1024n&&tokenPrograms.includes(base58.encode(data.slice(start+16))))
  const rent=u64(data,start)
  check(rent<=10000000n)
  return rent
}

// Jupiter can estimate the rent of a 165-byte SPL account even when the
// receiving Token-2022 account needs more space. Only consider a direct ATA
// create for this signer and output mint. A v0 lookup may hide the address
// in the message, so also require the derived address in the simulated CPI.
async function outputRentAccount(tx,owner,slot,mint){
  const {staticAccounts:keys,instructions}=getCompiledTransactionMessageDecoder().decode(tx.messageBytes)
  const program=tokenPrograms[1],address=await ata(owner,mint,program)
  const expected=[owner,address,owner,mint,tokenSystem,program]
  for(const [index,ins] of instructions.entries()){
    const indices=ins.accountIndices||[]
    if(keys[ins.programAddressIndex]!==associated||indices[0]!==slot||indices[2]!==slot)continue
    if(ins.data?.length&&(ins.data.length!==1||ins.data[0]>1))continue
    if(expected.every((key,i)=>indices[i]>=keys.length||keys[indices[i]]===key))
      return {index,indices,keys,expected}
  }
}

function outputRent(sim,account){
  const {index,indices,keys,expected}=account
  const [owner,address,,mint,,program]=expected,accountIndex=indices[1]
  const group=sim.innerInstructions.find(g=>g.index===index)
  const create=group?.instructions.find(ix=>ix.programId===tokenSystem&&ix.parsed?.type==='createAccount')
  // An idempotent create can be a no-op. An estimate alone must not
  // authorize a SOL debit when the receiving account already exists.
  if(!create)return 0n
  const {writable=[],readonly=[]}=sim.loadedAddresses||{}
  const resolved=keys.concat(writable,readonly)
  const info=create.parsed.info
  check(Array.isArray(writable)&&Array.isArray(readonly)&&expected.every((key,i)=>resolved[indices[i]]===key)&&
    create.stackHeight===2&&info?.source===owner&&info.newAccount===address&&info.owner===program&&
    Number.isSafeInteger(info.space)&&info.space>=165&&info.space<=1024&&
    Number.isSafeInteger(info.lamports)&&info.lamports>0&&info.lamports<=20000000&&
    sim.preBalances[accountIndex]===0&&sim.postBalances[accountIndex]===info.lamports&&
    sim.postTokenBalances.some(row=>row.accountIndex===accountIndex&&row.owner===owner&&row.mint===mint&&row.programId===program),
    t('無法核對新代幣帳戶或租金，已停止簽署。','Could not verify the new token account or rent. Signing stopped.'))
  return BigInt(info.lamports)
}

function checkTokenInstruction(parsed,owner){
  // Both SPL programs encode a batch as a flat list of parsed instructions.
  // A batch must never make an otherwise forbidden instruction acceptable.
  const failed=t('代幣指令含額外授權或無法核對，已停止簽署。','Extra approval or unverified token instruction. Signing stopped.')
  const items=parsed?.type==='batch'?parsed.info?.instructions:[parsed]
  check(Array.isArray(items)&&items.length>0,failed)
  for(const item of items){
    const {type,info}=item||{}
    check(info&&typeof info==='object'&&!Array.isArray(info)&&
      ['transfer','transferChecked','transferCheckedWithFee','syncNative','closeAccount',
        'initializeImmutableOwner','getAccountDataSize','initializeAccount','initializeAccount2','initializeAccount3',
        'mintTo','mintToChecked','burn','burnChecked'].includes(type),failed)
    if(type==='closeAccount'){
      check(solKey(info.destination)&&solKey(info.owner??info.authority??info.multisigOwner),failed)
      if(info.owner===owner||info.authority===owner||info.multisigOwner===owner)check(info.destination===owner,failed)
    }
  }
}

// Custom codes belong to the program that failed. A nested transfer can
// propagate the same number through the router. Never display RPC log text.
function simulationFailure(sim,x,stage){
  const {err}=sim,logs=Array.isArray(sim.logs)?sim.logs:[]
  const pair=units(x.amount,x.input.d)+' '+x.input.symbol+' → '+x.output.symbol
  const parts=[stage,pair,t('Solana 交易模擬失敗','Solana simulation failed')].filter(Boolean)
  const ix=err.InstructionError
  const detail=Array.isArray(ix)&&Number.isInteger(ix[0])&&ix[0]>=0&&ix[0]<=255?ix[1]:null
  if(detail)parts.push(t('指令 #','Instruction #')+(ix[0]+1))
  const code=detail?.Custom
  let reason,outputShortage=false,quoteExpired=err==='BlockhashNotFound'
  if(err==='BlockhashNotFound')reason=t('交易區塊已過期。','Blockhash expired.')
  else if(err==='InsufficientFundsForFee'||err.InsufficientFundsForRent!=null)
    reason=t('SOL 不足以支付網路費或帳戶租金。','Insufficient SOL for fees or rent.')
  else if(err==='AccountInUse'||err==='WouldExceedMaxBlockCostLimit')
    reason=t('網路或帳戶忙碌，請稍後再試。','Network or account busy. Try again later.')
  else if(err==='AccountNotFound'||detail==='MissingAccount'||detail==='UninitializedAccount')
    reason=t('交易需要的帳戶不存在或尚未初始化。','A required account is missing or uninitialized.')
  else if(detail==='ComputationalBudgetExceeded')
    reason=t('交易超出運算上限。','Transaction exceeded the compute budget.')
  else if(detail==='InsufficientFunds')
    reason=t('交易中的轉出帳戶餘額不足。','A source account has insufficient funds.')
  else if(Number.isInteger(code)&&code>=0&&code<=0xffffffff){
    parts.push('Custom '+code)
    const failure=logs.find(line=>typeof line==='string'&&/^Program [1-9A-HJ-NP-Za-km-z]{32,44} failed: /.test(line))
    const program=failure?.endsWith(' failed: custom program error: 0x'+code.toString(16))?failure.split(' ')[1]:null
    if(tokenPrograms.includes(program)){
      parts.push(program===tokenPrograms[1]?'Token-2022':'SPL Token')
      if(code===1){
        // The token program enforces balances for its own mints only. The
        // failing transfer may be a maker's or an intermediate route leg.
        const otherSide=tokenPrograms.includes(x.input.tokenProgram)&&program!==x.input.tokenProgram
        outputShortage=otherSide&&x.output.tokenProgram===program
        reason=outputShortage?
          t('路由中可能是 '+x.output.symbol+' 供應端或中間帳戶餘額不足。這個錯誤無法判定你缺少 '+x.input.symbol+' 或 SOL。',
            'The '+x.output.symbol+' provider or an intermediate account may lack tokens. This does not indicate a shortage of your '+x.input.symbol+' or SOL.'):
          t('路由中的代幣轉出帳戶餘額不足，無法確認是哪個帳戶。','A token source on this route has insufficient funds. The account could not be identified.')
      }
      if(code===17)reason=t('路由中的代幣帳戶已凍結。','A token account on this route is frozen.')
    }else if(program===tokenSystem&&code===1&&logs.some(line=>typeof line==='string'&&/^Transfer: insufficient lamports \d+, need \d+$/.test(line))){
      reason=t('轉帳所需的 SOL 不足，請核對費用與新帳戶租金。','Insufficient SOL for a transfer. Check fees and new account rent.')
    }else if(program==='JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'&&code===6001){
      reason=t('Jupiter 報價已超出滑價上限。','Jupiter slippage limit exceeded.')
    }else if(program===orderEngine&&code===2506){
      // JupiterZ order-engine fill checks expire_at with Anchor require_gte!.
      quoteExpired=true
      reason=t('JupiterZ 報價已過期。','JupiterZ quote expired.')
    }
  }
  if(reason)parts.push(reason)
  parts.push(t('本筆未簽署，請重新預覽。','Not signed. Preview this swap again.'))
  return Object.assign(Error(parts.join(' · ')),{simulationFailed:true,outputShortage,quoteExpired})
}

// Validate the current simulated balance changes, including routed instructions
// and v0 lookup tables. Never broadcast from RPC. Fail closed on incomplete data.
export function checkSwapEffects(sim,owner,slot,x,minimum,fee,quotedRent,rentAccount,stage){
  const failed=t('Solana 節點未提供完整的模擬資料，已停止簽署。','Incomplete Solana simulation data. Signing stopped.')
  if(sim?.err!=null)throw simulationFailure(sim,x,stage)
  check(sim?.err===null&&Array.isArray(sim.preTokenBalances)&&Array.isArray(sim.postTokenBalances)&&
    Array.isArray(sim.preBalances)&&Array.isArray(sim.postBalances)&&Array.isArray(sim.innerInstructions),failed)
  check(sim.fee==null||sim.fee===fee,t('模擬網路費與預覽不符，請重新預覽。','Simulated fee differs from review. Preview again.'))
  for(const group of sim.innerInstructions){
    check(Array.isArray(group?.instructions),failed)
    for(const ix of group.instructions){
      check(solKey(ix?.programId),failed)
      if(tokenPrograms.includes(ix.programId))checkTokenInstruction(ix.parsed,owner)
      if(ix.programId===tokenSystem&&ix.parsed?.info?.source===owner)
        check(['transfer','createAccount','createAccountWithSeed'].includes(ix.parsed.type),
          t('無法核對 SOL 帳戶指令，已停止簽署。','Unverified SOL account instruction. Signing stopped.'))
    }
  }
  const delta=new Map()
  for(const [list,sign] of [[sim.preTokenBalances,-1n],[sim.postTokenBalances,1n]]){
    for(const row of list){
      check(solKey(row?.owner)&&solKey(row.mint)&&typeof row.uiTokenAmount?.amount==='string'&&/^\d+$/.test(row.uiTokenAmount.amount),failed)
      if(row.owner===owner)delta.set(row.mint,(delta.get(row.mint)||0n)+sign*BigInt(row.uiTokenAmount.amount))
    }
  }
  for(const [mint,amount] of delta)if(mint!==x.input.id)check(amount>=0n,
    t('模擬發現其他代幣被扣款，已停止簽署。','Simulation debits another token. Signing stopped.'))
  const before=sim.preBalances[slot],after=sim.postBalances[slot]
  check(Number.isSafeInteger(before)&&before>=0&&Number.isSafeInteger(after)&&after>=0,failed)
  const sol=BigInt(after)-BigInt(before)+BigInt(slot===0?fee:0)
  const rent=rentAccount?outputRent(sim,rentAccount):quotedRent
  const native=x.input.id===SOL_MINT
  if(native)check((delta.get(SOL_MINT)||0n)>=0n,
    t('這筆交易會減少錢包中原有的 WSOL，已停止簽署。','This swap would reduce your existing WSOL balance. Signing stopped.'))
  check(native?sol<=-x.amount:delta.get(x.input.id)===-x.amount,
    t('模擬支付數量與委託不符，已停止簽署。','Simulated input differs from the order. Signing stopped.'))
  check(sol>=-(native?x.amount:0n)-rent,
    t('模擬扣除的 SOL 超過支付金額、網路費與帳戶租金，已停止簽署。','SOL debit exceeds the payment, fee and rent. Signing stopped.'))
  check((x.output.id===SOL_MINT?sol:delta.get(x.output.id))>=minimum,
    t('模擬收到的數量低於最低收款量，請重新預覽。','Simulated proceeds below the minimum. Preview again.'))
  return rent
}

// Check the signing slot, lamport transfers, SPL authority operations and V1 terms locally.
export async function inspectSolana(tx,owner,terms={}){
  const m=getCompiledTransactionMessageDecoder().decode(tx.messageBytes),keys=m.staticAccounts
  const slot=keys.slice(0,m.header.numSignerAccounts).indexOf(owner)
  check(slot>=0&&m.instructions.length>0&&tx.signatures[owner]===null)
  const {x,limit,cancel,vault}=terms
  let match=false,route=false,funded=false,transferred=0n,tokenDebits=0n,rent=0n
  const orderProgram=terms.recurring?'DCA265Vj8a9CEuX1eb1LWRnDT7uK6q1xMipnNyatn23M':limitProgram
  for(const ins of m.instructions){
    const program=keys[ins.programAddressIndex],accounts=(ins.accountIndices||[]).map(i=>keys[i]),data=ins.data||new Uint8Array()
    check(program)
    const utility=[tokenSystem,...tokenPrograms,associated,compute].includes(program)
    if(program===tokenSystem&&accounts.includes(owner)&&accounts[0]!==owner)
      check(accounts[1]===owner&&data.length===12&&data[0]===2)
    if(limit||cancel)check(utility||program===orderProgram)
    if(!utility&&accounts.includes(owner)&&data.length){
      route=true
      if(vault&&accounts.includes(vault)&&accounts.includes(terms.deposit))funded=true
    }
    if(program===tokenSystem&&accounts[0]===owner){
      const code=new DataView(data.buffer,data.byteOffset,data.byteLength).getUint32(0,true)
      if(code===0||code===3){
        rent+=accountRent(data,code,accounts[1],terms)
        check(rent<=20000000n)
        continue
      }
      check(code===2&&data.length===12&&x?.input.id===SOL_MINT)
      transferred+=u64(data,4)
      check(transferred<=x.amount)
      if(vault&&accounts[1]&&[vault,terms.deposit,await ata(vault,SOL_MINT,tokenPrograms[0])].includes(accounts[1])){
        check(transferred===x.amount)
        funded=true
      }else check(accounts[1]===await ata(owner,SOL_MINT,tokenPrograms[0]))
    }
    if(tokenPrograms.includes(program)){
      check([1,3,9,12,16,17,18,21,22].includes(data[0]))
      if(data[0]===9&&accounts[2]===owner)check(accounts[1]===owner&&accounts[0]===await ata(owner,SOL_MINT,program))
      if([3,12].includes(data[0])&&accounts[data[0]===3?2:3]===owner){
        tokenDebits+=u64(data,1)
        check(vault&&x&&accounts[0]===await ata(owner,x.input.id,program)&&tokenDebits===x.amount)
        if(data[0]===12)check(accounts[1]===x.input.id&&data[9]===x.input.d)
        const dest=accounts[data[0]===3?1:2]
        check(dest&&dest===(terms.deposit||await ata(vault,x.input.id,program)))
        funded=true
      }
    }
    if(program===orderProgram){
      check(!match)
      if(limit)check(accounts[0]===owner&&accounts[1]===owner&&accounts[2]===terms.order&&
        accounts[7]===x.input.id&&accounts[8]===x.output.id&&hex.encode(data.slice(0,8))==='856e4aaf709ff59f'&&
        u64(data,16)===x.amount&&u64(data,24)===BigInt(limit.takingAmount)&&
        data[32]===1&&u64(data,33)===BigInt(limit.expiredAt))
      if(cancel)check(accounts.includes(cancel)&&accounts.includes(owner))
      match=true
    }
  }
  if(limit||cancel)check(match)
  if(x?.mode==='market')check(route)
  if(vault)check(funded)
  if(rent&&terms.lines)terms.lines.push([t('新代幣帳戶租金','New token account rent'),units(rent,9)+' SOL'])
  return slot
}
export async function signSolana(wallet,transaction,terms){
  const tx=getTransactionDecoder().decode(base64.decode(transaction))
  await inspectSolana(tx,wallet.account,terms)
  const message=tx.messageBytes
  terms?.guard?.()
  wallet.valid()
  terms?.onRequest?.()
  const reply=await (wallet.signTransaction?wallet.signTransaction(transaction):wallet.request('solana_signTransaction',{transaction}))
  wallet.valid()
  let sig
  if(reply.transaction||reply.signedTransaction){
    const signed=getTransactionDecoder().decode(base64.decode(reply.transaction||reply.signedTransaction))
    check(same(message,signed.messageBytes))
    sig=signed.signatures[wallet.account]
  }else sig=base58.decode(reply.signature)
  check(sig?.length===64&&ed25519.verify(sig,message,base58.decode(wallet.account)))
  return base64.encode(getTransactionEncoder().encode({...tx,signatures:{...tx.signatures,[wallet.account]:sig}}))
}

export function checkDcaCapacity(page){
  check(!page.more&&page.orders.length<10&&(page.total??page.orders.length)<10,
    t('每個錢包最多 10 張進行中的 DCA 委託，請先核對現有委託。','A wallet can have up to 10 active DCA orders. Check existing orders first.'))
}

// Previous quotes are informational. The actual transaction still has to
// meet its own verified minimum and the selected slippage cap.
function minimumChange(x,previous,minimum){
  if(!previous||minimum>=previous)return ''
  const bps=(previous-minimum)*10000n/previous
  const loss=(bps?units(bps,2):'<0.01')+'%'
  const amount=n=>units(n,x.output.d)+' '+x.output.symbol
  return t('鏈上最低收款減少 '+loss,'On-chain minimum down '+loss)+' · '+amount(previous)+' → '+amount(minimum)
}

// Never switch transactions during signing. A wallet-bound order may already
// have switched away from the public JupiterZ quote before the first simulation.
async function marketReview(api,x,owner,{previewMinimum,previewRouter},review){
  let first
  try{first=await quoteSwap(api,x,owner)}
  catch(e){
    // Only a failed initial GET is eligible to move to the back of a batch.
    // Keep validation, simulation, RFQ exceptions and execution out of it.
    if(e.missingQuote||e.status===0||e.status===408||e.status===429||e.status>=500)e.orderUnavailable=true
    throw e
  }
  if(first.r.transaction===''||first.r.transaction==null)
    throw Object.assign(Error(t('Jupiter 未提供可簽署的交易。','Jupiter returned no transaction.')),{orderUnavailable:true})
  const switched=previewRouter==='jupiterz'&&first.r.router!=='jupiterz'
  if(switched)first.lines.push([t('路由變更','Route change'),'JupiterZ → '+(first.r.router||'Jupiter')])
  try{return await review(first,switched,previewMinimum)}
  catch(e){
    if(!e.outputShortage||first.r.router!=='jupiterz')throw e
    try{
      const alternate=await quoteSwap(api,x,owner,'jupiterz')
      check(['metis','dflow','okx'].includes(alternate.r.router))
      alternate.lines.push([t('替代路由','Alternate route'),'JupiterZ → '+alternate.r.router])
      return await review(alternate,true,first.min)
    }catch(error){
      if(error.missingQuote||error.simulationFailed||error.retryAfterMs>0||error.status===429||error.status>=500||error.status===0){
        error.simulationFailed=true
        error.message=e.message+' · '+error.message
      }
      throw error
    }
  }
}

// The background check gets no wallet adapter or execute callback. Always
// discard this unsigned order, even after a successful simulation.
export async function probeMarket(api,x,owner,form={}){
  check(x.mode==='market'&&solKey(owner))
  await marketReview(api,x,owner,form,({r,min})=>inspectOrder(api,owner,r,{x,minimum:min},[],true))
}

// Offers are single use, local to one wallet session and carry no transaction.
// Neither a form field nor a persisted skipped order can opt into this review.
const offers=new WeakMap()
function checkIntent(prior,wallet,x){
  check(prior&&prior.wallet===wallet&&prior.owner===wallet.account&&x.chain===SOL&&
    prior.input===x.input.id&&prior.output===x.output.id&&prior.amount===x.amount&&prior.bps===x.bps)
}
function checkFresh(prior,r){
  if(!r.transaction||r.requestId===prior.requestId||prior.quoteId&&r.quoteId===prior.quoteId||
      same(sha256(base64.decode(r.transaction)),prior.digest))
    throw stale(prior.fixed?t('尚未取得新的 JupiterZ 固定價。','No fresh fixed JupiterZ price yet.'):
      t('尚未取得新的交易。','A fresh transaction is not available yet.'))
}
async function repriceRfq(api,wallet,x,prior,review){
  checkIntent(prior,wallet,x)
  check(x.buy)
  const fresh=await quoteSwap(api,x,prior.owner,'metis,dflow,okx')
  const {r}=fresh
  if(!fixedStockQuote(r,x)||!r.quoteId)
    throw stale(t('尚未取得新的 JupiterZ 固定價。','No fresh fixed JupiterZ price yet.'))
  checkFresh(prior,r)
  return review(fresh,false,prior.minimum)
}

async function inspectOrder(api,owner,r,terms,lines,probe=false){
  check(safeId(r.requestId)&&r.transaction,t('Jupiter 未提供可簽署的交易。','Jupiter returned no transaction.'))
  const {transaction}=r
  const tx=getTransactionDecoder().decode(base64.decode(transaction))
  const slot=await inspectSolana(tx,owner,{...terms,lines})
  const readFee=async(read=api)=>{
    const fee=await rpc(read,'getFeeForMessage',[base64.encode(tx.messageBytes),{commitment:'processed'}])
    if(fee===null)throw stale(t('交易區塊已過期。','Blockhash expired.'))
    return fee
  }
  const simulate=(read=api)=>rpc(read,'simulateTransaction',[transaction,{encoding:'base64',sigVerify:false,
    replaceRecentBlockhash:false,commitment:'processed',innerInstructions:true}])
  const market=terms.x?.mode==='market'
  const quotedRent=market&&(!r.rentFeePayer||r.rentFeePayer===owner)?BigInt(integer(r.rentFeeLamports??0,0,20000000)):0n
  const rentAccount=quotedRent>0n&&terms.x.output.id!==SOL_MINT?
    await outputRentAccount(tx,owner,slot,terms.x.output.id):undefined
  terms.guard?.()
  // Only the initial inspection runs under the retry clock. A later user
  // signature must recheck this exact transaction through the normal API.
  const retry=terms.retryRead
  const candidate=market&&!probe&&!retry&&!terms.guard&&terms.wallet&&fixedStockQuote(r,terms.x)
  const read=retry||terms.renewRead
  const [fee,preview]=await Promise.all([readFee(read),(probe||read||rentAccount||terms.alternate||terms.recheck||candidate)&&simulate(read)])
  check(Number.isSafeInteger(fee)&&fee>=0,t('區塊已過期或無法核對費用。','Expired blockhash or fee unavailable.'))
  const effects=(sim,stage)=>checkSwapEffects(sim,owner,slot,terms.x,terms.minimum,fee,quotedRent,rentAccount,stage)
  if(probe){
    effects(preview,t('背景模擬','Background simulation'))
    swapDeadline(r.expireAt)
    return
  }
  const {x,wallet,minimum}=terms
  // An isolated fill can fail before the maker supplies the stock at settlement.
  // Only an independently verified failure qualifies for a manual review.
  const verify=candidate?async(sim,failure,reader=api)=>{
    if(!failure.outputShortage)throw failure
    let proof
    try{
      proof=await verifyMakerShortfall({tx,r,x,owner,minimum,fee,sim,
        readMint:()=>rpc(reader,'getAccountInfo',[x.output.id,{encoding:'jsonParsed',commitment:'processed'}])})
    }catch{throw failure}
    wallet.valid()
    check(wallet.account===owner)
    swapDeadline(r.expireAt)
    return proof
  }:null
  const inspected={slot,readFee,simulate,market,fee,effects,verify}
  if(!read&&!terms.alternate&&!rentAccount&&!terms.recheck&&!candidate)return {...inspected,rent:quotedRent}
  const stage=retry?t('背景模擬','Background simulation'):terms.alternate?t('替代路由','Alternate route'):
    rentAccount?t('預覽租金','Rent preview'):t('重新模擬','Recheck')
  try{return {...inspected,rent:effects(preview,stage)}}
  catch(e){
    if(!verify)throw e
    const rfq=await verify(preview,e,read)
    return {...inspected,rent:rfq.rent,rfq}
  }
}

export class Jupiter {
  constructor(api,wallet){this.api=api;this.wallet=wallet}
  async authenticate(){
    const {wallet,api}=this
    wallet.valid()
    check(!wallet.methods||wallet.methods.includes('solana_signMessage'),t('此錢包不支援登入訊息，仍可使用市價交易。','No message signing. Market swaps are available.'))
    const owner=wallet.account
    const r=await api('jup',v2+'/auth/challenge',{walletPubkey:owner,type:'message'})
    const prefix='Sign this message to authenticate with Jupiter that you are the owner of '+owner+'.\n\nThis challenge expires at '
    check(r.type==='message'&&r.challenge.startsWith(prefix)&&
      /^[\dT:.Z-]+ with the nonce of [a-f0-9-]{36}\.$/i.test(r.challenge.slice(prefix.length)))
    const bytes=textBytes(r.challenge)
    const message=base58.encode(bytes)
    wallet.valid()
    const {signature}=await (wallet.signMessage?wallet.signMessage(message):wallet.request('solana_signMessage',{pubkey:owner,message}))
    wallet.valid()
    check(ed25519.verify(base58.decode(signature),bytes,base58.decode(owner)))
    const auth=await api('jup',v2+'/auth/verify',{type:'message',walletPubkey:owner,signature,authMode:'access_refresh'})
    wallet.valid()
    this.setAuth(auth)
  }
  setAuth(auth){
    check(auth.accessToken&&auth.refreshToken&&Date.parse(auth.expiresAt)>Date.now())
    this.auth=auth
  }
  logout(){
    const token=this.auth?.refreshToken
    this.auth=null
    if(token)this.api('jup',v2+'/auth/logout',{refreshToken:token}).catch(()=>{})
  }
  async authorized(path,body,patch=false,guard){
    this.wallet.valid()
    check(this.auth,t('請先簽署 Jupiter 登入訊息。','Sign the Jupiter login message first.'))
    const refresh=async()=>{
      const previous=this.auth
      const auth=await this.api('jup',v2+'/auth/refresh',{refreshToken:previous.refreshToken},undefined,false,guard)
      this.wallet.valid()
      check(this.auth===previous)
      this.setAuth(auth)
    }
    try{
      const due=Date.parse(this.auth.expiresAt)<Date.now()+60000
      if(due)await refresh()
      const read=async()=>{
        // A direct transport has no quota queue to run the dispatch checks.
        if(patch&&guard?.beforeDispatch&&!this.api.guardedPatch){
          await guard.beforeDispatch()
          guard()
          guard.onDispatch()
        }
        return this.api('jup',v2+path,body,this.auth.accessToken,patch,guard)
      }
      try{return await read()}
      catch(e){
        // Only history reads may be repeated. Even vault/register has a side effect.
        if(due||e.status!==401||body!==undefined||patch||!path.startsWith('/orders/history'))throw e
        await refresh()
        return await read()
      }
    }catch(e){if(e.status===401)this.logout();throw e}
  }
  async prepare(x,form,guard,offer,retryRead){
    const owner=this.wallet.account,api=this.api
    this.wallet.valid()
    if(retryRead)check(x.mode==='market'&&!guard&&!offer)
    if(offer)check(x.mode==='market'&&!guard)
    const lines=[]
    let r,execute,terms={x}
    if(x.mode==='market'){
      const direct=form.direct
      const {renewal,renewRead}=form
      if(renewal){
        check(!offer&&!direct&&!guard&&!retryRead&&typeof renewRead==='function')
        checkIntent(renewal,this.wallet,x)
      }
      if(direct)check(!offer&&!retryRead&&!guard)
      // The limiter calls this again after any wait, before sending the
      // wallet address. A skip or a paused foreground invalidates the GET.
      const valid=()=>{this.wallet.valid();check(this.wallet.account===owner);direct?.guard()}
      const read=(service,path,body)=>{valid();return api(service,path,body,undefined,false,valid)}
      const review=({r,min,lines},alternate,reference)=>{
        valid()
        if(renewal&&!renewal.fixed)checkFresh(renewal,r)
        const change=minimumChange(x,reference,min)
        const {requestId,lastValidBlockHeight}=r
        return this.signingPlan(r,{x,minimum:min,guard,alternate,retryRead,renewRead,recheck:!!form.recheck,
          change,wallet:this.wallet},lines,
          signedTransaction=>api('jup',swap+'/execute',{signedTransaction,requestId,
            ...(lastValidBlockHeight?{lastValidBlockHeight:String(lastValidBlockHeight)}:{})}))
      }
      if(offer){
        const prior=offers.get(offer)
        offers.delete(offer)
        return repriceRfq(read,this.wallet,x,prior,review)
      }
      if(renewal?.fixed)return repriceRfq(renewRead,this.wallet,x,renewal,review)
      return marketReview(retryRead||renewRead||read,x,owner,renewal?
        {previewMinimum:renewal.minimum,previewRouter:renewal.router}:form,review)
    }else if(x.mode==='limit'){
      const limit=exactTerms(x,form.price,form.days)
      terms.limit=limit
      r=await api('jup',v1+'/createOrder',{maker:owner,payer:owner,inputMint:x.input.id,outputMint:x.output.id,
        params:limit,computeUnitPrice:'auto',wrapAndUnwrapSol:true})
      check(solKey(r.order))
      terms.order=r.order
      lines.push([t('委託價','Limit'),form.price+' '+x.quote.symbol],
        [t('指定收款量','Target output'),units(limit.takingAmount,x.output.d)+' '+x.output.symbol],
        [t('到期','Expires'),new Date(+limit.expiredAt*1000).toLocaleString()])
      execute=signedTransaction=>api('jup',v1+'/execute',{signedTransaction,requestId:r.requestId})
    }else{
      const {body,lines:conditions}=triggerTerms(x,form)
      const dca=x.mode==='dca'
      check(!x.input.restricted&&!x.output.restricted,
        t('此代幣的轉帳擴充功能未核實可用於 Trigger。','Token transfer extensions are not verified for Trigger.'))
      if(dca&&!guard)checkDcaCapacity(await this.list('dca',false))
      let vault
      try{vault=await this.authorized('/vault',undefined,false,guard)}
      catch(e){
        if(e.status!==404)throw e
        vault=await this.authorized('/vault/register',undefined,false,guard)
      }
      check(vault.userPubkey===owner&&solKey(vault.vaultPubkey))
      terms.vault=vault.vaultPubkey
      r=await this.authorized('/deposit/craft',{inputMint:x.input.id,outputMint:x.output.id,userAddress:owner,
        amount:body.inputAmount,...(dca?{orderType:'dca'}:{orderType:'price',orderSubType:body.orderType})},false,guard)
      check(r.receiverAddress===terms.vault&&r.mint===x.input.id&&String(r.amount)===body.inputAmount&&r.tokenDecimals===x.input.d)
      check(solKey(r.inputTokenAccount)&&r.inputTokenAccount!==owner)
      terms.deposit=r.inputTokenAccount
      if(body.orderType==='otoco'){
        check(solKey(r.outputTokenAccount)&&r.outputTokenAccount!==r.inputTokenAccount)
        terms.takeProfit=r.outputTokenAccount
      }
      lines.push(...conditions,[t('Privy 託管金庫','Privy custodial vault'),terms.vault])
      lines.push([t('訂單存款帳戶','Order deposit account'),terms.deposit])
      if(terms.takeProfit)lines.push([t('停利停損帳戶','TP / SL account'),terms.takeProfit])
      execute=depositSignedTx=>this.authorized('/orders/'+(dca?'dca':'price'),{...body,userPubkey:owner,
        depositRequestId:r.requestId,depositSignedTx},false,guard)
    }
    return this.signingPlan(r,{...terms,guard},lines,execute)
  }
  async signingPlan(r,terms,lines,execute){
    const wallet=this.wallet
    const {transaction,requestId}=r,owner=wallet.account,api=this.api
    const deadline=terms.x?.mode==='market'?swapDeadline(r.expireAt):null
    const {slot,readFee,simulate,market,fee,effects,rent,verify,rfq:initialProof}=await inspectOrder(api,owner,r,terms,lines)
    if(rent)lines.push([t('帳戶租金上限','Maximum account rent'),units(rent,9)+' SOL'])
    lines.push([t('本帳戶網路費（另計租金）','Your network fee, excl. rent'),units(slot===0?fee:0,9)+' SOL'])
    const till=deadline??Math.min(Date.now()+60000,terms.guard?.deadline??Infinity)
    if(market)expired(till)
    const snapshot=()=>JSON.stringify([r.inputMint,r.outputMint,r.inAmount,r.outAmount,r.otherAmountThreshold,
      r.slippageBps,r.rentFeeLamports,r.rentFeePayer,r.lastValidBlockHeight,r.expireAt,terms.x?.bps,
      r.router,r.swapType,r.guaranteedPrice,r.maker,r.quoteId])
    const expected=snapshot()
    const checkCapacity=async()=>checkDcaCapacity(await this.list('dca',false,1,terms.guard))
    const checkOrder=()=>check(wallet.account===owner&&(!wallet.chain||wallet.chain===SOL)&&
      r.transaction===transaction&&requestId===r.requestId&&expected===snapshot())
    let requested=false
    // A renewal carries the exact intent and a fingerprint, never a signed
    // transaction or consent. Even a repeated price needs a new order.
    const x=terms.x
    const trade=x&&tradeAmounts(x,market?BigInt(r.outAmount):terms.limit?BigInt(terms.limit.takingAmount):undefined)
    const renewal=market?Object.freeze({wallet,owner,input:x.input.id,output:x.output.id,amount:x.amount,bps:x.bps,
      minimum:terms.minimum,router:r.router,fixed:fixedStockQuote(r,x),requestId,quoteId:r.quoteId,
      digest:sha256(base64.decode(transaction))}):undefined
    // A refresh consumes the same one-use handle as signing. The old order
    // can never be submitted after the user has asked for a different price.
    const makePlan=rfq=>{
      let used=false,rfqRefresh
      if(rfq){
        lines.push([t('JupiterZ 固定收款（鏈上）','JupiterZ fixed amount on-chain'),
          units(terms.minimum,x.output.d)+' '+x.output.symbol])
        rfqRefresh=Object.freeze({})
        offers.set(rfqRefresh,renewal)
      }
      return {lines,till,renewal,trade,minimum:terms.minimum,minimumChange:terms.change,
        rfqReceiver:rfq?.receiver,rfqRefresh,walletRequested:()=>requested,async send(beforeExecute,consent,beforeRequest){
          check(!used&&(!rfqRefresh||offers.delete(rfqRefresh)))
          used=true
          return submit(rfq,beforeExecute,consent,beforeRequest)
        }}
    }
    const submit=async(rfq,beforeExecute,consent,beforeRequest)=>{
      const confirm=()=>check(!rfq||typeof consent==='function'&&consent()===true,
        t('請在前景確認本筆模擬失敗的風險。','Confirm this failed simulation in the foreground.'))
      confirm()
      wallet.valid()
      expired(till)
      checkOrder()
      if(terms.x?.mode==='dca'){
        await checkCapacity()
        terms.guard?.()
        wallet.valid()
        expired(till)
      }
      const costs=readFee()
      if(market){
        const [current,sim]=await Promise.all([costs,simulate()])
        expired(till)
        check(current===fee,t('網路費已變更，請重新預覽。','Network fee changed. Preview again.'))
        check(expected===snapshot()&&verifyQuote(r,terms.x,owner).min===terms.minimum)
        const stage=t('簽署前核對','Pre-sign check')
        let currentRent
        if(verify&&sim?.err!=null){
          const failure=simulationFailure(sim,terms.x,stage)
          const proof=await verify(sim,failure)
          expired(till)
          checkOrder()
          // A late maker failure needs fresh consent, even if the initial
          // preview passed. Keep the same bytes, request ID and deadline.
          if(!rfq&&proof.rent===rent)throw Object.assign(failure,{rfqReview:makePlan(proof)})
          check(!rfq||proof.receiver===rfq.receiver)
          currentRent=proof.rent
        }else currentRent=effects(sim,stage)
        check(currentRent===rent,t('帳戶租金已變更，請重新預覽。','Account rent changed. Preview again.'))
      }else if(await costs!==fee){
        throw Object.assign(Error(t('網路費已變更，請重新預覽。','Network fee changed. Preview again.')),{feeChanged:true})
      }
      wallet.valid()
      expired(till)
      terms.guard?.()
      const signed=await signSolana(wallet,transaction,{...terms,onRequest:()=>{
        beforeRequest?.()
        confirm()
        expired(till)
        checkOrder()
        requested=true
      }})
      // Persist only the public transaction ID, never the signed wire. A crash
      // after dispatch can then be reconciled against a finalized deposit.
      if(terms.guard?.recordSigned){
        const first=Object.values(getTransactionDecoder().decode(base64.decode(signed)).signatures)[0]
        if(first)await terms.guard.recordSigned(base58.encode(first))
      }
      wallet.valid()
      // Only this point proves the wallet returned a signature but neither
      // the saved-order lock nor /execute has been touched. Discard the wire.
      if(market&&Date.now()>=till)throw Object.assign(stale(t('簽署時報價已過期，交易未送出。',
        'Quote expired while signing. Nothing submitted.')),{signedNotSent:true})
      expired(till)
      terms.guard?.()
      if(beforeExecute){
        await beforeExecute()
        wallet.valid()
        expired(till)
      }
      checkOrder()
      let res
      try{res=await execute(signed)}
      catch(e){
        const first=Object.values(getTransactionDecoder().decode(base64.decode(signed)).signatures)[0]
        if(first)return {id:base58.encode(first),chain:SOL,pending:true}
        throw Object.assign(Error(t('送出結果未知，請先查訂單及鏈上紀錄，切勿重複送出。','Unknown result. Check orders and chain before retrying.')),{unknown:true})
      }
      if(res?.status==='Failed')return {id:res.signature||r.requestId,failed:true,chain:SOL}
      if(res?.status==='Success'&&safeId(res.signature))return {id:res.signature,chain:SOL,slot:res.slot}
      if(!uuid(res?.id)||!safeId(res?.txSignature))throw Object.assign(Error(t('結果未知，請先查訂單再操作。','Unknown outcome. Check orders before retrying.')),{unknown:true})
      return {id:res.txSignature,order:res.id,pending:res.depositConfirmed!==true,chain:SOL,slot:res.slot}
    }
    return makePlan(initialProof)
  }
  async list(kind,past,page=1,guard,readActive){
    const user=this.wallet.account
    this.wallet.valid()
    const dcaV1=kind==='recurring',legacy=kind==='limit'||dcaV1
    const history='/orders/history'+(kind==='dca'?'/dca':'')+'?'+params({state:past?'past':'active',limit:20,offset:(page-1)*20})
    if(readActive)check(kind==='trigger'&&!past)
    const r=dcaV1?await this.api('jup',recurring+'/getRecurringOrders?'+params({user,orderStatus:past?'history':'active',page,recurringType:'time',includeFailedTx:false})):legacy?await this.api('jup',v1+'/getTriggerOrders?'+params({user,orderStatus:past?'history':'active',page})):
      readActive?await readActive(v2+history):await this.authorized(history,undefined,false,guard)
    if(dcaV1)r.orders=r.time
    check(Array.isArray(r.orders)&&(!legacy||r.user===user))
    const orders=r.orders.map(o=>{
      const id=legacy?o.orderKey:o.id
      check(o.userPubkey===user&&solKey(o.inputMint)&&solKey(o.outputMint)&&(legacy?solKey(id):uuid(id)))
      const state=legacy?(o.orderState||o.state||o.status||(past?'closed':'active')):
        (kind==='trigger'?o.orderState:o.state)||'unknown'
      if(dcaV1){
        const left=BigInt(o.rawInDeposited)-BigInt(o.rawInUsed)-BigInt(o.rawInWithdrawn)
        check(left>=0n)
        Object.assign(o,{inputAmountInitial:o.rawInDeposited,inputAmountRemaining:String(left),outputAmountTotal:o.rawOutReceived})
      }
      return {...o,id,kind,state,canCancel:!past&&(legacy||['open','pending_withdraw','ready_to_cancel','active','withdrawing'].includes(state))}
    })
    const total=legacy?undefined:r.pagination?.total
    if(total!==undefined)check(Number.isSafeInteger(total)&&total>=orders.length)
    return {orders,total,more:legacy?r.totalPages>page:total>page*20}
  }
  updatePlan(order,fields,guard){
    const {id,orderType}=order
    check(order.kind==='trigger'&&order.state==='open'&&order.userPubkey===this.wallet.account&&uuid(id))
    check(['single','oco','otoco'].includes(orderType))
    const body={orderType},lines=[[t('訂單編號','Order'),id]]
    if(orderType!=='oco'){
      if(order.trailingBps){
        body.trailingBps=integer(fields.trail,50,9000)
        lines.push([t('追蹤距離','Trail'),body.trailingBps/100+'%'])
      }else{
        body.triggerPriceUsd=ratePrice(fields.price)
        lines.push([t('觸發價','Trigger'),body.triggerPriceUsd+' USD'])
      }
    }
    if(orderType==='single'&&fields.bps){
      body.slippageBps=integer(fields.bps,1,500)
      lines.push([t('滑價上限','Max slippage'),body.slippageBps/100+'%'])
    }
    if(orderType!=='single'){
      body.tpPriceUsd=ratePrice(fields.tp)
      body.slPriceUsd=ratePrice(fields.sl)
      check(body.tpPriceUsd>body.slPriceUsd)
      lines.push(['TP / SL',body.tpPriceUsd+' / '+body.slPriceUsd+' USD'])
    }
    return {lines,update:true,send:async()=>{
      guard?.()
      const result=await this.authorized('/orders/price/'+id,body,true,guard)
      check(result.id===id)
      return {id,updated:true,chain:SOL}
    }}
  }
  // A V2 cancellation changes server state, so only initiate after explicit confirmation.
  async cancel(order){
    const {kind,id}=order,dcaV1=kind==='recurring',legacy=kind==='limit'||dcaV1,owner=this.wallet.account
    this.wallet.valid()
    check(order.canCancel&&order.userPubkey===owner&&(legacy?solKey(id):uuid(id)))
    const route='/orders/'+(kind==='dca'?'dca':'price')
    const r=dcaV1?await this.api('jup',recurring+'/cancelOrder',{user:owner,order:id,recurringType:'time'}):legacy?await this.api('jup',v1+'/cancelOrder',{maker:owner,order:id,computeUnitPrice:'auto'}):
      await this.authorized(route+'/cancel/'+id,{})
    check(legacy||r.id===id)
    const lines=[[t('訂單編號','Order'),id],[t('退回資產','Refund mint'),order.inputMint]]
    if(r.refundAmount)lines.push([t('退回最小單位','Refund in atomic units'),r.refundAmount])
    return this.signingPlan(r,legacy?{cancel:id,recurring:dcaV1}:{},lines,signedTransaction=>legacy?
      this.api('jup',(dcaV1?recurring:v1)+'/execute',{signedTransaction,requestId:r.requestId}):
      this.authorized(route+'/confirm-cancel/'+id,{signedTransaction,cancelRequestId:r.requestId}))
  }
}
