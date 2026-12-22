// Token accounts have the same base layout in SPL Token and Token-2022.
// Keep the mint list local when checking both program indexes. A mint-specific
// request is only used for unresolved positions under the approved scope.
export const tokenPrograms = [
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
]
export const solKey = s => typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)
const digits = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const commitment = 'finalized'
function check(ok, message = '代幣帳戶資料不完整，保留上次餘額') {
  if (!ok) throw Error(message)
}
function address(bytes, offset) {
  let n = 0n, leading = 0, result = ''
  for (let i = 0; i < 32; i++) {
    n = n * 256n + BigInt(bytes.charCodeAt(offset + i))
    if (!n) leading++
  }
  while (n) {
    result = digits[Number(n % 58n)] + result
    n /= 58n
  }
  return '1'.repeat(leading) + result
}
function decode(raw) {
  check(Array.isArray(raw) && raw[1] === 'base64' && typeof raw[0] === 'string')
  const data = atob(raw[0])
  check(data.length >= 109 && [1, 2].includes(data.charCodeAt(108)))
  let units = 0n
  for (let i = 71; i >= 64; i--) units = units * 256n + BigInt(data.charCodeAt(i))
  return {mint:address(data, 0), owner:address(data, 32), units:String(units)}
}
function amount(token) {
  const raw = token?.amount
  const display = token?.uiAmountString ?? token?.uiAmount
  if (raw != null) {
    check(/^\d{1,20}$/.test(String(raw)) && BigInt(raw) <= 18446744073709551615n)
    check(Number.isInteger(token.decimals) && token.decimals >= 0 && token.decimals <= 255)
  }
  // Token-2022 can scale the displayed units (e.g. a stock split). Prefer
  // the node's UI string, but never round positive base units down to zero.
  if (display != null) {
    check((typeof display === 'number' || typeof display === 'string' && /^\d+(?:\.\d+)?$/.test(display))
      && Number.isFinite(+display) && +display >= 0)
    if (raw == null || (+display > 0) === (BigInt(raw) > 0n)) return +display
    check(BigInt(raw) > 0n)
  }
  check(raw != null)
  return Number(raw) / 10 ** token.decimals
}

export function watchedMints(config) {
  const watched = new Set(Object.keys(config.solana.tokens || {}))
  for (const group of config.solana.portfolios || []) {
    for (const mint of Object.keys(group.tokens || {})) watched.add(mint)
  }
  return watched
}

// Prior evidence guides verification only. A trade is not proof that the
// investor still holds the asset. Do not reconstruct a balance from deltas.
export function balanceHints(options) {
  const hints = new Set()
  for (const [mint, qty] of Object.entries(options.previous || {})) {
    if (qty > 0 || qty === null) hints.add(mint)
  }
  // An old index may have captured only the sender of an internal transfer.
  // Consider that mint when checking every approved wallet in this profile.
  for (const row of options.rows || []) {
    for (const mint of Object.keys(row.deltas)) hints.add(mint)
  }
  return hints
}

export async function readTokens(owner, watched, rpc, options) {
  const tracked = [...watched].filter(solKey)
  const {hints} = options
  const entries = new Map(), uncertain = new Set(), unresolved = new Map()
  const audit = options.audit
  let floor = options.minContextSlot || 0
  const slotOf = response => {
    const slot = response?.context?.slot
    if (slot == null) return 0
    check(Number.isSafeInteger(slot) && slot >= floor, '節點回傳較舊的代幣帳戶資料，保留上次餘額')
    return slot
  }
  const settings = () => floor ? {commitment,minContextSlot:floor} : {commitment}
  const positive = () => new Set([...entries.values()].filter(e=>e.qty>0).map(e=>e.mint))
  const lookup = async (filter, binary, alternate=false) => {
    const config = binary ? {...settings(),encoding:'base64',dataSlice:{offset:0,length:109}} :
      {...settings(),encoding:'jsonParsed'}
    const extra = binary || !!filter.mint
    if (extra) options.reserve(1)
    const response = await rpc('getTokenAccountsByOwner',[owner,filter,config],
      extra ? {balanceCheck:true,alternate} : undefined)
    check(Array.isArray(response?.value))
    const slot = slotOf(response)
    floor = Math.max(slot,floor)
    for (const entry of response.value) {
      const {pubkey,account} = entry || {}
      check(solKey(pubkey))
      if (account?.owner) check(filter.programId ? account.owner === filter.programId : tokenPrograms.includes(account.owner))
      const info = account?.data?.parsed?.info || decode(account?.data)
      check(solKey(info.mint) && (!info.owner || info.owner === owner), '代幣帳戶持有人不符，保留上次餘額')
      const {mint} = info
      check(!filter.mint || mint === filter.mint, '節點回傳其他代幣，保留上次餘額')
      const before = entries.get(pubkey)
      check(!before || before.mint === mint)
      // The raw second pass only needs to fill in configured token accounts.
      if (binary && !watched.has(mint)) continue
      let qty, rawQty, units = info.units ?? info.tokenAmount?.amount, observed = slot
      if (info.tokenAmount) {
        qty = amount(info.tokenAmount)
        if (units != null) rawQty = Number(units + 'e-' + info.tokenAmount.decimals)
      }
      else if (units === '0') qty = 0
      else if (before?.units === units && before.qty > 0) { qty = before.qty; rawQty = before.rawQty }
      else {
        if (!watched.has(mint)) {
          options.onWarning?.('有未追蹤的代幣帳戶缺少可解析的數量。')
          continue
        }
        // Never guess decimals or use a human-readable ticker as an identifier.
        options.reserve(1)
        let reply
        try {
          reply = await rpc('getTokenAccountBalance',[pubkey,{commitment}],{balanceCheck:true,floor})
        } catch (error) {
          if (!error.unsupportedCheck) throw error
          unresolved.set(pubkey,mint)
          options.step()
          continue
        }
        observed = slotOf(reply) || slot
        if (slot && observed === slot) check(reply.value?.amount === units)
        qty = amount(reply?.value)
        units = reply.value.amount
        if (units != null) rawQty = Number(units + 'e-' + reply.value.decimals)
        options.step()
      }
      if (before && before.qty !== qty) check(observed > (before.slot || 0), '節點回傳衝突的代幣數量，保留上次餘額')
      unresolved.delete(pubkey)
      entries.set(pubkey,{mint,qty,rawQty,units,slot:observed})
    }
    options.step()
  }
  for (const programId of tokenPrograms) await lookup({programId},false)
  const listed = positive()
  const missing = tracked.filter(mint=>!listed.has(mint))
  if (missing.length || options.recheck && tracked.length) {
    // jsonParsed may silently omit accounts whose mint metadata the RPC
    // failed to load. Query the base account layout for both programs.
    let fallback = false
    for (const programId of tokenPrograms) {
      try {
        await lookup({programId},true)
      } catch (error) {
        if (!error.unsupportedCheck) throw error
        fallback = true
        options.step()
      }
    }
    const confirmed = positive()
    const pending = new Set(unresolved.values())
    const verify = tracked.filter(m=>pending.has(m) ||
      !confirmed.has(m) && (hints.has(m) || options.recheck || fallback))
    for (const [i,mint] of verify.entries()) {
      try {
        await lookup({mint},false,i===0)
      } catch (error) {
        if (!error.unsupportedCheck) throw error
        uncertain.add(mint)
        options.step()
      }
    }
    if (audit) {
      const found = positive()
      audit.recovered += missing.filter(m=>found.has(m)).length
      audit.lookups += verify.length
    }
  }
  for (const mint of unresolved.values()) uncertain.add(mint)
  const accounts = [], balances = {}
  for (const [pubkey,{mint,qty,rawQty}] of entries) {
    if (watched.has(mint)) {
      accounts.push(pubkey)
      // Keep raw quantities separate from UI balances. NaN disqualifies
      // the entire mint if even one positive account lacks base units.
      if (options.rawTotals && qty) {
        const totals = options.rawTotals
        totals.set(mint, (totals.get(mint) ?? 0) + rawQty)
      }
    }
    if (qty) balances[mint] = (balances[mint] || 0) + qty
  }
  return {accounts,balances,uncertain}
}
