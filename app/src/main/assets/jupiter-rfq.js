// JupiterZ v1 permissioned tokens can be supplied atomically at settlement.
// This verifier deliberately recognizes only a direct Order Engine fill.
// https://developers.jup.ag/docs/swap/routing/rfq/v1/webhook-api#permissioned-tokens
// https://github.com/jup-ag/rfq-webhook-toolkit/blob/main/programs/order-engine/src/instructions/fill.rs
import {getCompiledTransactionMessageDecoder,hex} from './vendor/protocol.js'
import {SOL,check,mints,solKey} from './trade-core.js'
import {tokenPrograms} from './spl.js'
import {stockByMint} from './stock-identity.js'
import {tokenSystem,associated,compute,ata,u64} from './solana-instructions.js'

export const orderEngine='61DFfeTKM7trxYcPQCM78bJ794ddZprZpAwAnLiwTpYH'
const [spl,token22]=tokenPrograms
const usdc=mints[1].id
const xStocksAuthority='7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj'
const same=(actual,expected)=>Array.isArray(actual)&&actual.length===expected.length&&expected.every((v,i)=>actual[i]===v)
const lamports=n=>Number.isSafeInteger(n)&&n>=0

// Cheap prefilter only. Never use the quote JSON by itself to authorize signing.
export function fixedStockQuote(r,x){
  const pin=stockByMint(x.output.id)
  return x.chain===SOL&&x.mode==='market'&&x.buy&&x.input.id===usdc&&x.input.symbol==='USDC'&&x.input.d===6&&x.input.tokenProgram===spl&&
    x.output.tokenProgram===token22&&pin?.issuer==='xStocks'&&x.output.symbol===pin.symbol&&x.output.d===8&&
    r.router==='jupiterz'&&r.swapType==='rfq'&&r.guaranteedPrice===true&&r.swapMode==='ExactIn'&&
    r.slippageBps===0&&r.otherAmountThreshold===r.outAmount
}

function verifyMint(account,mint){
  const parsed=account?.data?.parsed,info=parsed?.info
  check(account?.owner===token22&&parsed?.type==='mint'&&info?.isInitialized===true&&info.decimals===8&&
    info.mintAuthority===xStocksAuthority&&Array.isArray(info.extensions))
  for(const {extension,state} of info.extensions){
    if(extension==='transferHook')check(state?.programId===null)
    else if(extension==='pausableConfig')check(state?.paused===false)
    else if(extension==='defaultAccountState')check(state?.accountState==='initialized')
    else if(extension==='tokenMetadata')check(state?.mint===mint)
    else check(['metadataPointer','permanentDelegate','scaledUiAmountConfig','confidentialTransferMint'].includes(extension))
  }
}

function tokenBalance(rows,index,owner,mint){
  const found=rows.filter(a=>a.accountIndex===index)
  check(found.length===1)
  const [a]=found,amount=a.uiTokenAmount
  check(a.owner===owner&&a.mint===mint&&a.programId===(mint===usdc?spl:token22)&&
    amount?.decimals===(mint===usdc?6:8)&&typeof amount.amount==='string'&&/^\d{1,20}$/.test(amount.amount))
  return BigInt(amount.amount)
}

function cpi(ix,program,type){
  check(ix?.programId===program&&ix.stackHeight===2&&ix.parsed?.type===type&&ix.parsed.info)
  return ix.parsed.info
}

// The failed fill rolled back the ATA creation too. Use its actual CPI,
// never Jupiter's 165-byte estimate or the post-rollback token balances.
function creationRent(group,payer,address,owner,mint){
  const ops=group.instructions
  check(group.index===2&&ops.length===4)
  check(cpi(ops[0],token22,'getAccountDataSize').mint===mint)
  const create=cpi(ops[1],tokenSystem,'createAccount')
  check(create.source===payer&&create.newAccount===address&&create.owner===token22&&
    Number.isInteger(create.space)&&create.space>=165&&create.space<=1024&&
    lamports(create.lamports)&&create.lamports>0&&create.lamports<=20000000)
  check(cpi(ops[2],token22,'initializeImmutableOwner').account===address)
  const init=cpi(ops[3],token22,'initializeAccount3')
  check(init.account===address&&init.owner===owner&&init.mint===mint)
  return create.lamports
}

function verifyFailure(sim,index,accounts,input,output){
  const err=sim.err?.InstructionError
  check(Object.keys(sim.err).length===1&&Array.isArray(err)&&err.length===2&&err[0]===index&&
    err[1]?.Custom===1&&Object.keys(err[1]).length===1)
  const [owner,maker,from,to,receiver,source,,,mint]=accounts
  const fill=sim.innerInstructions[sim.innerInstructions.length-1]
  check(fill.index===index&&fill.instructions.length===2)
  const debit=cpi(fill.instructions[0],spl,'transfer')
  check(debit.authority===owner&&debit.source===from&&debit.destination===to&&debit.amount===input)
  const credit=cpi(fill.instructions[1],token22,'transferChecked')
  check(credit.authority===maker&&credit.source===source&&credit.destination===receiver&&credit.mint===mint&&
    credit.tokenAmount?.decimals===8&&credit.tokenAmount.amount===output)
  // Match runtime records, not untrusted "Program log:" text.
  const trace=sim.logs.filter(line=>/^Program [1-9A-HJ-NP-Za-km-z]{32,44} (invoke |success|failed: )/.test(line))
  const failed=' failed: custom program error: 0x1'
  check(same(trace.slice(-6),['Program '+orderEngine+' invoke [1]','Program '+spl+' invoke [2]',
    'Program '+spl+' success','Program '+token22+' invoke [2]','Program '+token22+failed,'Program '+orderEngine+failed]))
}

// Rebuild all four associated accounts and reconcile the order, signed message,
// two CPIs and pre-state. Any unknown instruction or incomplete evidence fails.
export async function verifyMakerShortfall({tx,r,x,owner,minimum,fee,sim,readMint}){
  check(fixedStockQuote(r,x)&&r.taker===owner&&r.inputMint===usdc&&r.outputMint===x.output.id&&
    r.inAmount===String(x.amount)&&r.outAmount===String(minimum)&&minimum>0n&&
    solKey(r.maker)&&r.maker!==owner&&typeof r.quoteId==='string'&&r.quoteId.length>0&&r.quoteId.length<=128)
  const {maker,outputMint:mint}=r
  const hop=r.routePlan?.[0],info=hop?.swapInfo
  check(r.routePlan?.length===1&&hop.percent===100&&hop.bps===10000&&info?.label==='JupiterZ'&&info.ammKey===maker&&
    info.inputMint===usdc&&info.outputMint===mint&&info.inAmount===r.inAmount&&info.outAmount===r.outAmount)
  const msg=getCompiledTransactionMessageDecoder().decode(tx.messageBytes)
  const {header,staticAccounts:keys,instructions:ix}=msg,n=header.numSignerAccounts
  const setup=ix.length===4,index=ix.length-1
  check(msg.version===0&&!msg.addressTableLookups?.length&&(setup||ix.length===3)&&
    (n===2||n===3&&setup)&&keys[0]===maker&&keys[n-1]===owner&&keys.slice(0,n).every(k=>tx.signatures[k]===null)&&
    header.numReadonlySignerAccounts===0&&header.numReadonlyNonSignerAccounts===(setup?8:7)&&
    keys.length===n+4+header.numReadonlyNonSignerAccounts&&new Set(keys).size===keys.length)
  check(r.signatureFeePayer===maker&&r.prioritizationFeePayer===maker&&lamports(r.signatureFeeLamports)&&
    lamports(r.prioritizationFeeLamports)&&r.signatureFeeLamports+r.prioritizationFeeLamports===fee&&fee===sim.fee)
  const [price,limit]=ix
  check([price,limit].every(i=>keys[i.programAddressIndex]===compute&&!i.accountIndices?.length)&&
    price.data?.length===9&&price.data[0]===3&&hex.encode(limit.data)==='02400d0300'&&
    (u64(price.data,1)+4n)/5n===BigInt(r.prioritizationFeeLamports))
  const fill=ix[index],data=fill.data
  check(keys[fill.programAddressIndex]===orderEngine&&fill.accountIndices.length===11&&
    hex.encode(data.slice(0,8))==='a860b7a35c0a28a0'&&u64(data,8)===x.amount&&u64(data,16)===minimum&&
    /^\d{10}$/.test(r.expireAt)&&u64(data,24)===BigInt(r.expireAt)&&Date.now()<Number(r.expireAt)*1000)
  // Only the plain Anchor payload or the observed fee-bps trailer.
  check(data.length===32||data.length===37&&data[32]===r.feeBps&&data.slice(33).every(b=>b===0))
  const [from,to,receiver,source]=await Promise.all([ata(owner,usdc,spl),ata(maker,usdc,spl),
    ata(owner,mint,token22),ata(maker,mint,token22)])
  const accounts=[owner,maker,from,to,receiver,source,usdc,spl,mint,token22,tokenSystem]
  const indices=fill.accountIndices
  check(same(Array.from(indices,i=>keys[i]),accounts)&&
    Array.from(indices.slice(2,6)).every(i=>i>=n&&i<n+4))
  const payer=keys[1]
  if(setup)check(keys[ix[2].programAddressIndex]===associated&&hex.encode(ix[2].data)==='01'&&
    same(Array.from(ix[2].accountIndices,i=>keys[i]),[payer,receiver,owner,mint,tokenSystem,token22]))
  check(!sim.loadedAddresses?.writable?.length&&!sim.loadedAddresses?.readonly?.length&&
    Array.isArray(sim.innerInstructions)&&Array.isArray(sim.logs)&&Array.isArray(sim.preTokenBalances)&&
    Array.isArray(sim.postTokenBalances)&&sim.preBalances.length===keys.length&&sim.postBalances.length===keys.length)
  verifyFailure(sim,index,accounts,r.inAmount,r.outAmount)
  const fresh=sim.preBalances[indices[4]]===0
  check(sim.innerInstructions.length===(fresh?2:1)&&(!fresh||setup&&r.rentFeePayer===payer))
  const rent=fresh?creationRent(sim.innerInstructions[0],payer,receiver,owner,mint):0
  check(sim.preBalances[1]>=rent&&sim.preBalances.every((b,i)=>lamports(b)&&lamports(sim.postBalances[i])&&
    sim.postBalances[i]===b-(i===0?fee:0)))
  const rows=sim.preTokenBalances
  check(rows.length===(fresh?3:4)&&rows.length===sim.postTokenBalances.length)
  for(const i of [2,3,4,5]){
    if(i===4&&fresh)continue
    check(sim.preBalances[indices[i]]>0)
    const authority=i%2?maker:owner,token=i<4?usdc:mint
    const quantity=tokenBalance(rows,indices[i],authority,token)
    check(tokenBalance(sim.postTokenBalances,indices[i],authority,token)===quantity)
    if(i===2)check(quantity>=x.amount)
    if(i===5)check(quantity<minimum)
  }
  verifyMint(await readMint(),mint)
  return {receiver,rent:payer===owner?BigInt(rent):0n}
}
