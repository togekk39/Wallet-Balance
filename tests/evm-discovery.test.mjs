import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import batchReply from './evm-batch.cjs'
import {decodeBalances,scanMarket} from '../app/src/main/assets/evm-fallback.js'
import {readBalances} from '../app/src/main/assets/rpc.js'
import {buildPortfolio} from '../app/src/main/assets/portfolio.js'
import {priceTargets} from '../app/src/main/assets/price-router.js'
import {contractMarket} from '../app/src/main/assets/contract-market.js'
import {ethereum,arbitrum} from '../app/src/main/assets/vendor/token-contracts.js'
import {tokens} from '../app/src/main/assets/vendor/markets.js'
import {logoKey} from '../app/src/main/assets/icons.js'

const user='0x'+'ab'.repeat(20),second='0x'+'cd'.repeat(20)
const arb='0x912ce59144191c1204e64559fe8253a0e49e6548'
const eur='0x5f7827fdeb7c20b443265fc2f40845b715385ff2'
const other='0x'+'23'.repeat(20),spam='0x'+'34'.repeat(20)
const config=chain=>({[chain]:{addresses:[user,user.toUpperCase().replace('0X','0x'),second],
  endpoint:'https://rpc.test/key?secret=hidden'}})
const entry=(address_hash,symbol,extras={})=>({value:'1234567',token:{address_hash,symbol,type:'ERC-20',
  exchange_rate:'99',decimals:'18',icon_url:'https://not-a-provider.test/',...extras}})
const page=(items,next_page_params=null)=>({items,next_page_params})
const word=amount=>({result:'0x'+BigInt(amount).toString(16).padStart(64,'0')})
const rpc=(chain,read)=>async(url,{method,params})=>{
  if(method==='eth_chainId')return {result:chain==='ethereum'?'0x1':'0xa4b1'}
  if(method==='eth_getBalance')return {result:'0x0'}
  assert.equal(method,'eth_call')
  return read(params[0].to,params[0].data)
}

test('every bundled market mapping matches the local directory and is unique within one chain',()=>{
  const known=new Map(tokens().map(([id,symbol])=>[id,symbol]))
  for(const [chain,entries] of Object.entries({ethereum,arbitrum})){
    const contracts=new Set()
    for(const [address,id,symbol] of entries()){
      assert.match(address,/^0x[0-9a-f]{40}$/)
      assert(!contracts.has(address))
      contracts.add(address)
      assert.equal(known.get(id),symbol)
      assert.deepEqual(contractMarket(chain,address.toUpperCase()),{coingecko:id,symbol})
    }
    assert(contracts.size>1000)
  }
  assert(!contractMarket('ethereum',arb))
  assert(!contractMarket('arbitrum',eur))
})

test('page through two owners, verify distinct ERC-20s on Arbitrum and do not price labels, owners or spam',async()=>{
  const cfg=config('arbitrum'),calls=[],pages=[],breakdown={},warnings=[]
  const cursor={id:91233456,value:'48271345678000000000000',fiat_value:'1.23E-9',items_count:50}
  const balances=await readBalances(cfg,'arbitrum',rpc('arbitrum',(id,data)=>{
    calls.push([id,data])
    return word(data==='0x313ce567'?6:data.endsWith(user.slice(2))?1500000:1250000)
  }),{breakdown,onWarning:w=>warnings.push(w),evmPage:async query=>{
    pages.push(query)
    if(query.cursor)return page([entry(other,'ARB'),entry(spam,'Free',{name:'Claim at www.bad.example'})])
    return page([entry(arb,'USDC'),entry(user,'USDC'),entry(null,'unknown'),entry('0x'+'45'.repeat(20),'NFT',{type:'ERC-721'}),
      entry(arb.toUpperCase().replace('0X','0x'),'OTHER')],cursor)
  }})
  assert.deepEqual(warnings,[])
  assert.deepEqual(pages.map(p=>p.owner),[user,user,second,second])
  assert.deepEqual(pages[1].cursor,{id:String(cursor.id),value:cursor.value,fiat_value:cursor.fiat_value})
  assert(!JSON.stringify(pages).includes('hidden'))
  assert.equal(calls.length,9)
  assert.deepEqual(balances,{'@native':0,[arb]:2.75,[other]:2.75,[spam]:2.75})
  assert(!JSON.stringify(breakdown).includes('https:'))
  const assets=buildPortfolio(cfg,{arbitrum:balances},[],()=>({price:2}),'USD',Date.now(),{},null,{},new Map(),new Map(),
    {arbitrum:breakdown}).assets.filter(a=>a.mint!=='@native')
  assert.deepEqual(assets.map(a=>[a.symbol,a.coingecko,a.value]),[['ARB','arbitrum',5.5],['ARB',null,null]])
  assert.equal(logoKey(assets[1]),'')
  assert.deepEqual(priceTargets(assets,true),{assets:[{chain:'arbitrum',assetId:arb,coingecko:'arbitrum'}],ids:[]})
  assert.deepEqual(priceTargets(assets,false),{ids:['arbitrum']})
})

test('a removed Solana stock and discovered Ethereum balances use separate price and account metadata',()=>{
  const now=Date.now(),sold='XsfsBjSZoXXKJsxoSt8TyLYsjhBAKFaDPZTCQbFRirP'
  const cfg={...config('ethereum'),solana:{addresses:['owner']},include_spl:true}
  const holdings={solana:{},ethereum:{[eur]:2,[spam]:100}}
  const rows=[{time:now-3600000,owner:'owner',signature:'sold',deltas:{[sold]:-1}}]
  const historyIds=new Map([[sold,'custom-stock']])
  const nativeDetails={ethereum:{discovered:{[spam]:{spam:true}}}}
  const quote=a=>a.coingecko==='custom-stock'?{series:[[now-7200000,300]]}:{price:1.1}
  const book=buildPortfolio(cfg,holdings,rows,quote,'USD',now,{},null,{},new Map(),historyIds,nativeDetails)
  assert.equal(book.total.value,2.2)
  assert.equal(book.assets.find(a=>a.mint===eur).symbol,'EURCV')
  assert(!book.assets.some(a=>a.mint===spam||a.mint===sold))
  assert.deepEqual(book.journalStocks.map(a=>[a.symbol,a.qty,a.quoteApproved]),[['GEx',0,false]])
  assert.deepEqual(book.closedHistory.map(a=>[a.mint,a.coingecko]),[[sold,'custom-stock']])
  assert.deepEqual(book.total.historyAssets.find(a=>a.mint===sold).valueSeries,[[now-7200000,300],[now-3600000,0]])
})

test('a positive index and a zero node result never create a confirmed value or disappear as zero',async()=>{
  for(const configured of [true,false]){
    const cfg=config('ethereum'),breakdown={},warnings=[]
    const id=configured?'0x5F7827FDeb7c20b443265Fc2F40845B715385Ff2':eur
    if(configured)cfg.ethereum.tokens={[id]:{symbol:'Personal',coingecko:'custom'}}
    const balances=await readBalances(cfg,'ethereum',rpc('ethereum',(_,data)=>word(data==='0x313ce567'?6:0)),
      {breakdown,onWarning:w=>warnings.push(w),evmPage:async()=>page([entry(eur,'BAD'),entry(eur,'BAD')])})
    assert.deepEqual(balances,{'@native':0,[id]:null})
    assert.equal(breakdown.discovered[eur].indexed,2.469134)
    assert.equal(warnings.length,1)
    const asset=buildPortfolio(cfg,{ethereum:balances},[],()=>({price:5}),'USD',Date.now(),{},null,{},new Map(),new Map(),
      {ethereum:breakdown}).assets.find(a=>a.mint===id)
    assert.equal(asset.symbol,configured?'Personal':'EURCV')
    assert.equal(asset.qty,null)
    assert.equal(asset.value,null)
  }
})

test('a full balance list recovers a bad cursor without repeating hints, valuing NFTs or rescanning the directory',async()=>{
  const breakdown={},calls=[],warnings=[]
  const balances=await readBalances(config('ethereum'),'ethereum',rpc('ethereum',(id,data)=>{
    assert([eur,other].includes(id))
    return word(data==='0x313ce567'?6:id===eur?0:500000)
  }),{breakdown,onWarning:w=>warnings.push(w),evmPage:async query=>{
    calls.push(query)
    if(!query.all)return page([entry(eur,'EURCV')],{id:7,value:'bad'})
    return [entry(eur,'EURCV'),entry(other,'OTHER'),entry(spam,'NFT',{type:'ERC-721'})]
  },evmBatch:async({contracts})=>batchReply(contracts)})
  assert.deepEqual(calls.map(q=>[q.owner,!!q.all]),[[user,false],[user,true],[second,false],[second,true]])
  assert.deepEqual(balances,{'@native':0,[eur]:null,[other]:1})
  assert.equal(breakdown.discovered[eur].indexed,2.469134)
  assert.equal(breakdown.recovery.alternate,2)
  assert.equal(breakdown.recovery.scans,2)
  assert.equal(warnings.length,1)
  assert.match(warnings[0],/節點回覆 0/)
})

test('decode an ethers ABI tryAggregate response and reject mismatched, truncated or misaligned results',()=>{
  const {response}=JSON.parse(readFileSync(new URL('./fixtures/multicall-balances.json',import.meta.url)))
  assert.deepEqual(decodeBalances(response,3),[false,null,true])
  assert.throws(()=>decodeBalances(response,2),SyntaxError)
  const data=response.result
  for(const reply of [{...response,id:2},{result:data.slice(0,-64),id:1},
    {id:1,result:data+'0'.repeat(64)},{id:1,result:data.slice(0,130)+'0'.repeat(64)+data.slice(194)}]){
    assert.throws(()=>decodeBalances(reply,3),SyntaxError)
  }
})

test('a payload limit shrinks remaining calls once, a node error ends the scan without publishing its text',async()=>{
  const calls=[]
  let reserved=0
  const result=await scanMarket('arbitrum',user,()=>true,{
    reserve:n=>{reserved+=n},
    evmBatch:async({contracts})=>{
      calls.push(contracts)
      if(calls.length===1)throw Object.assign(Error(),{status:413})
      return {id:1,error:{code:-32000,message:'private URL'}}
    }
  },()=>assert.fail('unexpected candidate'))
  assert.equal(calls.length,2)
  assert.equal(calls[0].length,128)
  assert.deepEqual(calls[1],calls[0].slice(0,32))
  assert.equal(reserved,0)
  assert.equal(result.checked,0)
  assert.equal(result.failure,'RPC -32000')
})

const limited=async()=>{throw Object.assign(Error(),{status:429})}

test('empty subcalls are checked once per distinct owner and never double count a later positive result',async()=>{
  const breakdown={},calls=[]
  const balances=await readBalances(config('arbitrum'),'arbitrum',rpc('arbitrum',(id,data)=>{
    calls.push([id,data])
    return word(data==='0x313ce567'?6:data.endsWith(user.slice(2))?1000000:2000000)
  }),{breakdown,evmPage:limited,evmBatch:async({contracts,owner})=>
    batchReply(contracts,id=>id!==arb?0:owner===user?null:1)})
  assert.deepEqual(balances,{'@native':0,[arb]:3})
  assert.deepEqual(calls.map(([id])=>id),[arb,arb,arb])
  assert.equal(breakdown.recovery.retried,1)
  assert.equal(breakdown.recovery.checked,breakdown.recovery.total)
})

test('a broken batch cannot cause thousands of individual calls or create unowned tokens',async()=>{
  const breakdown={},seen=new Set()
  const balances=await readBalances(config('ethereum'),'ethereum',rpc('ethereum',(id,data)=>{
    seen.add(id+data)
    return data.endsWith(user.slice(2))?word(0):{result:'0x'}
  }),{breakdown,evmPage:limited,evmBatch:async({contracts})=>batchReply(contracts,()=>null)})
  assert.equal(seen.size,16*2)
  assert.equal(breakdown.recovery.checked,0)
  assert.equal(breakdown.recovery.unresolved.length,16)
  assert.deepEqual(breakdown.discovered,{})
  assert.deepEqual(balances,{'@native':0})
})

test('a batch hint followed by a direct zero stays unconfirmed without an invented indexed amount',async()=>{
  const breakdown={}
  const balances=await readBalances(config('ethereum'),'ethereum',rpc('ethereum',()=>word(0)),{
    breakdown,evmPage:limited,evmBatch:async({contracts})=>batchReply(contracts,id=>id===eur?1:0)})
  assert.equal(balances[eur],null)
  assert.equal(breakdown.discovered[eur].batchPositive,true)
  assert.equal(breakdown.discovered[eur].indexUnits,undefined)
})

test('broken cursor, per-owner failures and missing decimals leave other holdings intact',async()=>{
  let n=0
  const breakdown={},warnings=[]
  const balances=await readBalances(config('ethereum'),'ethereum',rpc('ethereum',(id,data)=>{
    if(id===other&&data.endsWith(second.slice(2)))return {result:'0x0'}
    return word(data==='0x313ce567'?(id===spam?256:6):500000)
  }),{breakdown,onWarning:w=>warnings.push(w),evmPage:async()=>{
    n++
    return page([entry(eur,'EURCV'),entry(other,'MISSING'),entry(spam,'NO-DECIMALS')],{id:12,value:'12',fiat_value:null})
  }})
  assert.equal(n,6)
  assert.deepEqual(balances,{'@native':0,[eur]:1,[other]:null,[spam]:null})
  assert.equal(breakdown.discovered[spam].units,'1000000')
  assert.equal(breakdown.discovered[other].units,undefined)
  assert(warnings.some(w=>w.includes('Blockscout')))
})

test('wrong Arbitrum chain fails before disclosing addresses to the RPC or the index',async()=>{
  let requests=0
  await assert.rejects(readBalances(config('arbitrum'),'arbitrum',async(_,body)=>{
    requests++
    assert.equal(body.method,'eth_chainId')
    assert.deepEqual(body.params,[])
    return {result:'0x1'}
  },{evmPage:async()=>{requests++}}),/Arbitrum One/)
  assert.equal(requests,1)
})
