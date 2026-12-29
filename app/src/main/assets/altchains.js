// Read-only queries. The caller chooses the approved node and commits only a
// completed chain. No previous balance is mutated if a request fails.
import osmosisDecimals from './vendor/osmosis.js'
import {readOrders} from './orders.js'
import {discoverTokens} from './evm-discovery.js'
import {watchTransfers} from './evm-watch.js'

const nativeDenom = {tia:'utia', sei:'usei', osmosis:'uosmo'}
const evmAddress = /^0x[0-9a-fA-F]{40}$/
const owns = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)

function check(ok, message = '節點回傳的餘額資料不完整，已保留先前的紀錄。') {
  if (!ok) throw new Error(message)
}

function denom(key) {
  check(typeof key === 'string' && key.length > 0 && key.length <= 512
    && !/[\x00-\x20]/.test(key) && !['@native','__proto__','prototype','constructor'].includes(key))
  return key
}

function exponent(n) {
  check((Number.isInteger(n) || (typeof n === 'string' && /^\d{1,3}$/.test(n))) && n >= 0 && n <= 255)
  return Number(n)
}

// Sum in integer units before converting to display values.
// Distribution rewards can contain fractional micro-units.
function accumulator(chain) {
  const totals = new Map([['@native', [0n, 0]]])
  function add(key, value, decimals) {
    const mint = key === nativeDenom[chain] ? '@native' : key
    check(typeof value === 'string' || (Number.isSafeInteger(value) && value >= 0))
    const parts = /^(\d{1,100})(?:\.(\d{1,36}))?$/.exec(value)
    check(parts)
    const fraction = parts[2] || ''
    merge(mint, BigInt(parts[1] + fraction), exponent(decimals) + fraction.length)
  }
  function merge(mint, units, scale) {
    const [old, previous] = totals.get(mint) || [0n, 0]
    const digits = Math.max(scale, previous)
    totals.set(mint, [old * 10n ** BigInt(digits - previous) + units * 10n ** BigInt(digits - scale), digits])
  }
  function balances() {
    const result = {}
    for (const [mint, [units, digits]] of totals) {
      const amount = Number(units.toString() + 'e-' + digits)
      check(Number.isFinite(amount))
      result[mint] = amount
    }
    return result
  }
  const snapshot=()=>Array.from(totals,([key,[units,scale]])=>[key,units.toString(),scale])
  return {add, balances, snapshot, merge}
}

async function evm(chain, cfg, owners, url, request, add, options, details) {
  const {step}=options
  const scan=options.heldOnly||options.evmBatch||options.evmPage
  const tokens = Object.entries(cfg.tokens||{}).filter(([id])=>!options.incremental||options.watchContracts?.includes(id.toLowerCase()))
  const tracked = new Map()
  for (const [contract, rule] of tokens) {
    check(evmAddress.test(contract), 'ERC-20 合約地址格式有誤。')
    check(!tracked.has(contract.toLowerCase()), 'ERC-20 合約地址重複，請檢查大小寫。')
    const decimals=scan&&rule.decimals==null?null:exponent(rule.decimals ?? 18)
    tracked.set(contract.toLowerCase(),{key:contract,decimals,positive:false})
  }
  let id = 0
  async function rpc(method, params, optional=false, retry=false) {
    const body = {jsonrpc:'2.0', id:++id, method, params}
    const reply = await request(url, body, undefined, optional?{optional,retry}:undefined)
    check(reply && reply.error == null && (reply.id === undefined || reply.id === body.id)
      && typeof reply.result === 'string' && /^0x[0-9a-fA-F]{1,64}$/.test(reply.result),
      'EVM 節點未回傳有效餘額，請確認網路與合約地址。')
    // balanceOf returns an ABI uint256, unlike the compact native balance.
    if (method === 'eth_call') check(reply.result.length === 66,
      'EVM 節點回傳的代幣餘額不完整，已保留上次餘額。')
    return BigInt(reply.result).toString()
  }
  const mainnet=chain==='ethereum'
  check(await rpc('eth_chainId', []) === (mainnet?'1':'42161'),
    mainnet?'請使用 Ethereum 主網節點，已保留上次餘額。':'請使用 Arbitrum One 主網節點，已保留上次餘額。')
  step?.()
  const changes=await watchTransfers(chain,owners,rpc,options,details)
  for (const owner of owners) {
    add('@native', await rpc('eth_getBalance', [owner, 'latest']), 18)
    step?.()
    const data = '0x70a08231' + owner.slice(2).padStart(64,'0')
    for (const [to] of tokens) {
      // Keep configured zeroes in the snapshot without polling them again
      // until discovery runs. New and unverified positions still need a read.
      if(options.heldOnly&&options.previousBalances?.[to]===0&&!changes.has(to.toLowerCase())){
        add(to,'0',0)
        step?.()
        continue
      }
      const units = await rpc('eth_call', [{to, data}, 'latest'])
      const token=tracked.get(to.toLowerCase())
      if(token.decimals===null)token.decimals=exponent(await rpc('eth_call',[{to,data:'0x313ce567'},'latest']))
      if(units!=='0')token.positive=true
      add(to, units, token.decimals)
      step?.()
    }
  }
  if(scan)await discoverTokens(chain,owners,tracked,rpc,add,{...options,changes},details)
}

function restClient(url, request) {
  return async function get(route, query = {}) {
    const target = new URL(url)
    target.pathname = target.pathname.replace(/\/$/, '') + route
    for (const [key, value] of Object.entries(query)) target.searchParams.set(key, value)
    const reply = await request(target.href)
    check(reply && typeof reply === 'object' && !Array.isArray(reply) && !reply.error && !reply.code)
    return reply
  }
}

async function pages(get, path, field, visit) {
  const query = {'pagination.limit':'500'}
  const seen = new Set()
  for (;;) {
    const reply = await get(path, query)
    check(Array.isArray(reply[field]))
    for (const item of reply[field]) visit(item)
    const key = reply.pagination?.next_key ?? reply.pagination?.nextKey
    if (key == null || key === '') return
    check(typeof key === 'string' && /^[a-zA-Z0-9+/=_-]{1,2048}$/.test(key)
      && !seen.has(key) && seen.size < 100, '分頁資料無效或重複，已停止查詢。')
    seen.add(key)
    query['pagination.key'] = key
  }
}

async function warn(options, message) {
  check(typeof options.onWarning === 'function', message)
  await options.onWarning(message)
}

const fields=['liquid','staked','unbonding','rewards']
export function cosmosSections({orderRequest,cosmosWatch,previousDetails,watchOnly}){
  const all=orderRequest?[...fields,'orders']:fields
  const saved=previousDetails?.cosmosParts
  if(!cosmosWatch||saved?.scope!==cosmosWatch||!watchOnly||watchOnly==='all'||
     !all.every(k=>Array.isArray(saved[k])&&saved[k].length)||orderRequest&&!previousDetails.orders)return all
  return watchOnly.split('+').map(k=>k==='bank'?'liquid':k)
}

// An order, a staking reward and a liquid balance may share a denomination.
// Replace complete sections, then add their exact units, never rounded deltas.
async function cosmos(chain, cfg, owners, get, total, options, breakdown) {
  const native = nativeDenom[chain]
  const missing = new Set()
  const sections=cosmosSections(options)
  const parts=Object.fromEntries(sections.map(k=>[k,accumulator(chain)]))
  const previous=options.previousDetails
  let unlockAt = parts.unbonding ? Infinity : previous.unlockAt
  function coin(row, field) {
    const key = denom(row?.denom)
    const known = chain === 'osmosis' && owns(osmosisDecimals, key) ? osmosisDecimals[key] : null
    const decimals = key === native ? 6 : (cfg.tokens?.[key]?.decimals ?? known)
    // Unknown IBC assets can have 18 decimals. Assuming 6 would overstate
    // their display amount by a trillion.
    if (chain === 'osmosis' && decimals == null) {
      missing.add(key)
      return
    }
    parts[field].add(key, row.amount, decimals ?? 6)
  }
  for (const owner of owners) {
    if(parts.liquid){
      await pages(get, '/cosmos/bank/v1beta1/balances/' + owner, 'balances', row=>coin(row,'liquid'))
      options.step?.()
    }
    if(parts.staked){
      await pages(get, '/cosmos/staking/v1beta1/delegations/' + owner, 'delegation_responses', row => {
        check(row?.balance?.denom === native)
        coin(row.balance,'staked')
      })
      options.step?.()
    }
    if(parts.unbonding){
      const unbonding = '/cosmos/staking/v1beta1/delegators/' + owner + '/unbonding_delegations'
      await pages(get, unbonding, 'unbonding_responses', row => {
        check(Array.isArray(row?.entries))
        for (const entry of row.entries) {
          coin({denom:native,amount:entry?.balance},'unbonding')
          const end=Date.parse(entry.completion_time ?? entry.completionTime)
          if (Number.isFinite(end) && end>0 && Number(entry.balance)>0) unlockAt=Math.min(unlockAt,end)
        }
      })
      options.step?.()
    }
    if(parts.rewards){
      const rewards = await get('/cosmos/distribution/v1beta1/delegators/' + owner + '/rewards')
      check(Array.isArray(rewards.total))
      for (const reward of rewards.total) coin(reward,'rewards')
      options.step?.()
    }
  }
  if (missing.size) await warn(options, `Osmosis 有 ${missing.size} 種代幣缺少小數位資訊，未計入餘額。請設定 decimals。`)
  if(parts.orders){
    options.onOrders?.()
    breakdown.orders=await readOrders(cfg,owners,options.orderRequest,parts.orders.add,options)
  }else if(options.orderRequest)breakdown.orders=previous.orders
  const exact={scope:options.cosmosWatch}
  for(const k of options.orderRequest?[...fields,'orders']:fields){
    const rows=exact[k]=parts[k]?parts[k].snapshot():previous.cosmosParts[k]
    for(const [key,units,scale] of rows){
      total.merge(key,BigInt(units),scale)
      if(key==='@native'&&k!=='orders')breakdown[k]=Number(units+'e-'+scale)
    }
  }
  if(options.cosmosWatch)breakdown.cosmosParts=exact
  if (Number.isFinite(unlockAt)) breakdown.unlockAt=unlockAt
}

export async function readOther(config, chain, url, owners, request, options = {}) {
  const isEvm = chain === 'ethereum' || chain === 'arbitrum'
  check(!options.orderRequest || chain === 'osmosis')
  check(isEvm || owns(nativeDenom, chain), '不支援此網路。')
  check(Array.isArray(owners) && owners.length && owners.every(owner =>
    typeof owner === 'string' && (isEvm ? evmAddress : /^[a-zA-Z0-9]{1,128}$/).test(owner)), '錢包地址格式有誤。')
  const endpoint = new URL(url)
  check((endpoint.protocol === 'https:' || isEvm && endpoint.protocol === 'wss:') &&
    !endpoint.username && !endpoint.password && !endpoint.hash,
    isEvm?'請使用 HTTPS 或 WSS 節點。':'請使用 HTTPS 節點。')
  const cfg = config[chain] || {}
  const total=accumulator(chain)
  const {add, balances} = total
  const details = {}
  if (isEvm) {
    await evm(chain, cfg, owners, url, request, add, options, details)
    details.liquid=balances()['@native']
  } else {
    const get=restClient(url,request)
    await cosmos(chain,cfg,owners,get,total,options,details)
  }
  const result=balances()
  for(const [id,info] of Object.entries(details.discovered||{}))if(info.unverified)result[info.key||id]=null
  if (options.breakdown) Object.assign(options.breakdown,details)
  return result
}
