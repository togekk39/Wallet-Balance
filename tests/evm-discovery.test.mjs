import test from 'node:test'
import assert from 'node:assert/strict'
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
  const assets=buildPortfolio(cfg,{arbitrum:balances},[],()=>({price:2}),'USD',Date.now(),{},null,{},new Map(),
    {arbitrum:breakdown}).assets.filter(a=>a.mint!=='@native')
  assert.deepEqual(assets.map(a=>[a.symbol,a.coingecko,a.value]),[['ARB','arbitrum',5.5],['ARB',null,null]])
  assert.equal(logoKey(assets[1]),'')
  assert.deepEqual(priceTargets(assets,true),{assets:[{chain:'arbitrum',assetId:arb,coingecko:'arbitrum'}],ids:[]})
  assert.deepEqual(priceTargets(assets,false),{ids:['arbitrum']})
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
    const asset=buildPortfolio(cfg,{ethereum:balances},[],()=>({price:5}),'USD',Date.now(),{},null,{},new Map(),
      {ethereum:breakdown}).assets.find(a=>a.mint===id)
    assert.equal(asset.symbol,configured?'Personal':'EURCV')
    assert.equal(asset.qty,null)
    assert.equal(asset.value,null)
  }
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
  assert.equal(n,4)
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
