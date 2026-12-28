import test from 'node:test'
import assert from 'node:assert/strict'
import { readOther } from '../app/src/main/assets/altchains.js'
import { cliBalances, editedEvmBalances } from '../app/src/main/assets/chain.js'
import { buildPortfolio } from '../app/src/main/assets/portfolio.js'
import { evmPreset } from '../app/src/main/assets/price-assets.js'
import { priceTargets } from '../app/src/main/assets/price-router.js'
import { readBalances } from '../app/src/main/assets/rpc.js'

const base = 'https://node.invalid/tenant/?api-key=only%2Bthis'
const evm1 = '0x' + '12'.repeat(20), evm2 = '0x' + '34'.repeat(20)
const usd = '0x' + 'AB'.repeat(20), token = '0x' + '0a'.repeat(20)
const eurcv='0x5f7827fdeb7c20b443265fc2f40845b715385ff2'
const zchf='0xb58e61c3098d85632df34eecfb899a1ed80921cb'

test('Ethereum recognizes imported EURCV and ZCHF by contract, without pricing unknown or absent assets', () => {
  const rules={}
  for (const [id,code,price] of [[eurcv,'EURCV','societe-generale-forge-eurcv'],[zchf,'ZCHF','frankencoin']]) {
    const [contract,symbol,coingecko,decimals]=evmPreset('ethereum',id)
    assert.deepEqual([contract.toLowerCase(),symbol,coingecko,decimals],[id,code,price,18])
    assert.equal(evmPreset('arbitrum',id),undefined)
    rules[contract]={symbol,coingecko,decimals}
  }
  const cache=JSON.stringify({ethereum:{liq:0,tok_agg:{[eurcv]:2,[zchf]:3,[token]:4}}})
  const balances=cliBalances(cache,{ethereum:{}}).ethereum
  const now=Date.now()
  const portfolio=(tokens,ethereum)=>buildPortfolio({ethereum:{tokens}},{ethereum},[],
    a=>({price:{'societe-generale-forge-eurcv':1.1,frankencoin:1.2}[a.coingecko]}),'USD',now)
  const detected=portfolio({},balances).assets.filter(a=>a.mint!=='@native')
  assert.deepEqual(detected.slice(0,2).map(a=>[a.symbol,a.qty,a.price]),[['ZCHF',3,1.2],['EURCV',2,1.1]])
  assert.deepEqual(priceTargets(detected,true).assets.map(a=>a.assetId),[zchf,eurcv])
  assert.deepEqual(priceTargets(detected,false),{ids:['frankencoin','societe-generale-forge-eurcv']})
  for(const snapshot of [undefined,{'@native':0},{[eurcv]:0,[zchf]:0}]){
    assert.deepEqual(priceTargets(portfolio({},snapshot).assets.filter(a=>a.mint!=='@native'),true),{ids:[]})
  }
  const saved=editedEvmBalances(balances,{},rules)
  assert.deepEqual(saved,cliBalances(cache,{ethereum:{tokens:rules}}).ethereum)
  const tracked=portfolio(rules,saved).assets.filter(a=>a.quoteApproved)
  assert.deepEqual(tracked,detected.slice(0,2))
  assert.equal(editedEvmBalances(saved,rules,{})[Object.keys(rules)[0]],2)
})

test('Ethereum checks defaults once per owner and preserves existing case-insensitive overrides and YML', async () => {
  const cfg={ethereum:{endpoint:base,addresses:[evm1,evm2],tokens:{[eurcv]:{symbol:'Custom',coingecko:'custom-id',decimals:18}}}}
  const before=structuredClone(cfg), calls=[]
  const ethereum=await readBalances(cfg,'ethereum',async(url,{method,params})=>{
    if(method==='eth_chainId')return {result:'0x1'}
    if(method==='eth_getBalance')return {result:'0x0'}
    const {to,data}=params[0]
    calls.push(to.toLowerCase())
    const qty=to===eurcv?2n:data.endsWith(evm1.slice(2))?3n:0n
    return {result:'0x'+(qty*10n**18n).toString(16).padStart(64,'0')}
  })
  assert.deepEqual(cfg,before)
  assert.deepEqual(calls,[eurcv,zchf,eurcv,zchf])
  assert.deepEqual(ethereum,{'@native':0,[eurcv]:4,[evmPreset('ethereum',zchf)[0]]:3})
  const held=buildPortfolio(cfg,{ethereum},[],()=>null,'USD',Date.now()).assets.filter(a=>a.qty>0)
  assert.deepEqual(held.map(a=>[a.symbol,a.coingecko,a.qty]).sort(),[['Custom','custom-id',4],['ZCHF','frankencoin',3]])
})

test('an imported EURCV contract and a configured spelling share a single position',()=>{
  const canonical=evmPreset('ethereum',eurcv)[0]
  const cfg={ethereum:{tokens:{[eurcv]:{symbol:'EURCV',coingecko:'custom-id',decimals:18}}}}
  for(const snapshot of [{[canonical]:1.25},{[canonical]:1.25,[eurcv]:1.25}]){
    const model=buildPortfolio(cfg,{ethereum:snapshot},[],()=>null,'USD')
    const rows=model.assets.filter(a=>a.symbol==='EURCV')
    assert.deepEqual(rows.map(a=>[a.mint,a.qty,a.coingecko]),[[eurcv,1.25,'custom-id']])
  }
})

test('adding a contract distinguishes unqueried balances from zero, and cancelling leaves no phantom token', () => {
  const prior={'@native':1,[usd]:0}, before={[usd]:{}}, after={...before,[token]:{}}
  const pending=editedEvmBalances(prior,before,after)
  assert.deepEqual(pending,{'@native':1,[usd]:0,[token]:null})
  assert.deepEqual(editedEvmBalances(pending,after,before),prior)
  assert.deepEqual(prior,{'@native':1,[usd]:0})
})

test('EVM uses only read-only calls at the selected endpoint, aggregated across unique owners', async () => {
  for (const chain of ['ethereum', 'arbitrum']) {
    const cfg = {[chain]: {endpoint:base, addresses:[evm1, evm1, evm2], tokens:{[usd]:{decimals:6},[token]:{}}}}
    const perOwner = chain === 'ethereum' ? 5 : 3
    const calls = []
    const balances = await readBalances(cfg, chain, async (url, message) => {
      assert.equal(url,base)
      assert.equal(message.jsonrpc,'2.0')
      assert.equal(message.id,calls.length + 1)
      if(chain==='ethereum'&&!calls.length){
        assert.equal(message.method,'eth_chainId')
        assert.deepEqual(message.params,[])
        calls.push(message.method)
        return {result:'0x1'}
      }
      const owner = calls.length < perOwner + Number(chain==='ethereum') ? evm1 : evm2
      const [params,block] = message.params
      assert.equal(block,'latest')
      calls.push(message.method)
      if (message.method === 'eth_getBalance') {
        assert.equal(params,owner)
        return {id:message.id,result:'0xde0b6b3a7640000'}
      }
      assert.equal(message.method,'eth_call')
      assert.equal(params.data,'0x70a08231' + '0'.repeat(24) + owner.slice(2))
      if (chain === 'ethereum' && [eurcv,zchf].includes(params.to.toLowerCase())) return {result:'0x'+'0'.repeat(64)}
      assert.ok(params.to === usd || params.to === token)
      return {id:message.id,result:'0x'+(params.to === usd ? '16e360' : '1').padStart(64,'0')}
    })
    const cache = {[chain]:{liq:2,tok_agg:{[usd.toLowerCase()]:3,[token]:2e-18}}}
    assert.equal(calls.length,2*perOwner + Number(chain==='ethereum'))
    assert.deepEqual(balances,{'@native':2,[usd]:3,[token]:2e-18})
    assert.deepEqual(balances,cliBalances(JSON.stringify(cache),cfg)[chain])
  }
})

test('EVM rejects errors, wrong IDs, invalid hex, duplicate contracts and path-like input', async () => {
  const call = async result => readOther({},'ethereum',base,[evm1],async()=>result)
  for (const bad of [{error:{code:42}},{id:99,result:'0x0'},{result:'0x'},{result:'0x-'},{result:'0x' + 'f'.repeat(65)}]) {
    await assert.rejects(call(bad))
  }
  let sent = false
  const request = () => {sent = true}
  const cfg = {arbitrum:{tokens:{[usd]:{},[usd.toLowerCase()]:{}}}}
  await assert.rejects(readOther(cfg,'arbitrum',base,[evm1],request))
  await assert.rejects(readOther({},'tia',base,['a/../other'],request))
  await assert.rejects(readOther({},'sei','http://node.invalid',['sei1demo'],request))
  assert.equal(sent,false)
})

const denomByChain = {tia:'utia',sei:'usei',osmosis:'uosmo'}
const wrapped = 'ibc/044B7B28AFE93CEC769CF529ADC626DA09EA0EFA3E0E3284D540E9E00E01E24A'
test('Cosmos display units, pagination keys, non-native rewards and stake match CLI import', async () => {
  for (const [chain, native] of Object.entries(denomByChain)) {
    const owners = ['owner1','owner2']
    const cfg = {[chain]: {addresses:owners, tokens:{other:{decimals:6}}}}
    const calls = []
    const exponent = chain === 'osmosis' ? 18 : 6
    const request = async (url, body) => {
      calls.push(url)
      assert.equal(body,undefined)
      const u = new URL(url)
      assert.equal(u.origin,'https://node.invalid')
      assert.equal(u.searchParams.get('api-key'),'only+this')
      assert.ok(u.pathname.startsWith('/tenant/cosmos/'))
      const path = u.pathname.slice('/tenant'.length)
      const owner = calls.length <= 5 ? 'owner1' : 'owner2'
      if (path === '/cosmos/distribution/v1beta1/delegators/' + owner + '/rewards') {
        return {total:[{denom:native,amount:'125000.50000000000000'}, {denom:'other',amount:'1000000'}]}
      }
      assert.equal(u.searchParams.get('pagination.limit'),'500')
      if (path === '/cosmos/bank/v1beta1/balances/' + owner) {
        const key = u.searchParams.get('pagination.key')
        if (key) {
          assert.equal(key,'/st+0==')
          return {balances:[{denom:wrapped, amount:'2' + '0'.repeat(exponent)}],pagination:{next_key:''}}
        }
        return {balances:[{denom:native,amount:'1000000'}],pagination:{next_key:'/st+0=='}}
      }
      if (path === '/cosmos/staking/v1beta1/delegations/' + owner) {
        return {delegation_responses:[{balance:{denom:native,amount:'2500000'}}]}
      }
      assert.equal(path,'/cosmos/staking/v1beta1/delegators/' + owner + '/unbonding_delegations')
      return {unbonding_responses:[{entries:[{balance:'250000'},{balance:'500000'}]}]}
    }
    const result = await readOther(cfg,chain,base,owners,request)
    assert.equal(calls.length,10)
    assert.deepEqual(result,{'@native':8.750001,[wrapped]:4,other:2})
    const cache = {[chain]:{liq:2,stk:5,unbd:1.5,rewards_native:0.250001,tok_agg:{[native]:2,[wrapped]:4},
      reward_tokens:{[native]:0.250001,other:2}}}
    assert.deepEqual(result, cliBalances(JSON.stringify(cache),cfg)[chain])
  }
})

test('Cosmos refuses incomplete, malformed and repeated pages instead of returning a partial chain', async () => {
  for (const bad of [{}, {balances:[{denom:'__proto__',amount:'1'}]}, {balances:[{denom:'@native',amount:'1'}]},
    {balances:[{denom:'utia',amount:'-1'}]}, {balances:[],pagination:{next_key:'&injected=1'}},
    {balances:[],pagination:{next_key:'repeating'}}, {balances:[]}]) {
    let calls = 0
    await assert.rejects(readOther({},'tia',base,['owner'],async()=>{calls++; return bad}))
    assert.ok(calls <= 2)
  }
})

test('UX nets uToken collateral and token debt before rounding, retains negative amounts', async () => {
  const calls = []
  const request = async url => {
    calls.push(url)
    const target = new URL(url)
    assert.equal(target.searchParams.get('api-key'),'only+this')
    if (target.pathname.includes('/cosmos/')) return {balances:[],delegation_responses:[],unbonding_responses:[],total:[]}
    if (target.pathname === '/tenant/umee/leverage/v1/registered_tokens') {
      return {registry:[{base_denom:'uumee',exponent:6}, {base_denom:'ibc/w',exponent:'18'}, {base_denom:'uusd',exponent:6}]}
    }
    assert.equal(target.pathname,'/tenant/umee/leverage/v1/account_balances')
    assert.equal(target.searchParams.get('address'),'umee' + (calls.length - 1))
    return {collateral:[{denom:'u/uumee',amount:'1000000'},{denom:'u/ibc/w',amount:'10000000000000000001'}],
      borrowed:[{denom:'ibc/w',amount:'10000000000000000000'},{denom:'uusd',amount:'3000000'}]}
  }
  const result = await readOther({},'ux',base,['umee1','umee2'],request)
  assert.equal(calls.length,11)
  assert.deepEqual(result,{'@native':2,'ibc/w':2e-18,uusd:-6})
})

test('UX reports a decimal fallback explicitly or fails if the caller cannot surface it', async () => {
  const request = async url => url.includes('registered_tokens') ? {registry:[]} :
    {collateral:[{denom:'u/unknown',amount:'1000000'}],borrowed:[],balances:[],delegation_responses:[],unbonding_responses:[],total:[]}
  await assert.rejects(readOther({},'ux',base,['umee'],request),/6/)
  let warning
  const result = await readOther({},'ux',base,['umee'],request,{onWarning:async msg=>{warning=msg}})
  assert.match(warning,/6/)
  assert.equal(result.unknown,1)
})

test('Osmosis skips unrecognized assets and warns instead of estimating units', async () => {
  const sample = {denom:'ibc/NEW', amount:'1000000000000000000'}
  const request = async () => ({
    balances:[sample], total:[sample], delegation_responses:[], unbonding_responses:[]
  })
  await assert.rejects(readOther({},'osmosis',base,['owner'],request), /Osmosis/)
  let warning
  const result = await readOther({},'osmosis',base,['owner'],request,{onWarning:msg=>{warning=msg}})
  assert.match(warning,/1 種/)
  assert.deepEqual(result,{'@native':0})
  const cfg = {osmosis:{tokens:{'ibc/NEW':{decimals:18}}}}
  assert.deepEqual(await readOther(cfg,'osmosis',base,['owner'],request),{'@native':0,'ibc/NEW':2})
})
