import {uiText} from './language.js'
import {CASH,stable,stablePayment,cleanSum} from './chain.js'
import {instrument, compareIssuers} from './equities.js'
import {stockByMint} from './stock-identity.js'
import stockTokens from './vendor/stock-tokens.js'
import {bound,startTolerance,exchangeTolerance} from './chart.js'
import {symbols as osmosisSymbols} from './vendor/osmosis.js'
import {denomGecko,wrapped,validMint} from './price-assets.js'
import {contractMarket} from './contract-market.js'
import {canonicalId} from './quotes.js'

// Pure valuation of the local wallet snapshot. Monetary values are display
// estimates in the selected currency. Null means unknown, including for cost.
const NATIVE = {
  solana: ['SOL', 'solana'],
  ethereum: ['ETH', 'ethereum'],
  arbitrum: ['ETH', 'ethereum'],
  tia: ['TIA', 'celestia', 'utia'],
  sei: ['SEI', 'sei-network', 'usei'],
  osmosis: ['OSMO', 'osmosis', 'uosmo']
}
const AS_OF_LIMIT = 36 * 3600_000
// Exact public mint pins for old journals that predate saved price mappings.
const solanaIds = new Map([
  [stable.USDC,'usd-coin'], [stable.USDT,'tether'], [wrapped.solana,'solana'],
  ['JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN','jupiter-exchange-solana'],
  ['3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh','wrapped-btc-wormhole']
])
for (const rows of Object.values(stockTokens)) {
  for (const [,mint,,,id] of rows) if (mint) solanaIds.set(mint,id)
}
// An underlying share can close on Friday and next trade on Tuesday.
// Tokenized shares priced by issuers still trade throughout the weekend.
const quoteLimit = asset => asset.source==='stock' ? exchangeTolerance : AS_OF_LIMIT
const known = Number.isFinite
const number = x => known(x) ? x : null
const positive = x => known(x) && x > 0
const own = (obj, key) => obj != null && Object.prototype.hasOwnProperty.call(obj, key)
const byTime = (a, b) => a[0] - b[0]
const byValue = (a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity)

// A configured Solana mint identifies its issuer even with a custom display
// symbol. Keep user-specified share conversions and support unlisted issuers.
export function trackedInstrument(mint, rule) {
  const listed = stockByMint(mint)
  if (!listed) return instrument(rule)
  return listed.ticker ? {ticker:listed.ticker, issuer:listed.issuer, ratio:rule.shares_per_token ?? 1} : null
}

// A present chain is a complete balance response, so an omitted mint has
// quantity zero. A missing chain (e.g. before first sync) has no known amounts.
function descriptors(config, holdings, transactions, nativeDetails) {
  const bases = new Map(Object.values(NATIVE).map(([symbol, id]) => [symbol, id]))
  const all = []
  const owners=new Set(Object.keys(NATIVE).flatMap(k=>config[k]?.addresses||[])
    .map(a=>String(a).toLowerCase()))
  for (const chain of new Set([...Object.keys(config), ...Object.keys(holdings)])) {
    if (!own(NATIVE, chain)) continue
    const cfg = config[chain] || {}
    let balances = holdings[chain]
    const [symbol, coingecko, denom] = NATIVE[chain]
    const rules = new Map(Object.entries(cfg.tokens || {}))
    const discoveries=nativeDetails[chain]?.discovered
    // Keep configured spellings and combine case variants into one position.
    if ((chain === 'ethereum'||chain === 'arbitrum') && balances) {
      const keys = new Map([...rules.keys()].map(id=>[id.toLowerCase(),id]))
      const normalized = {}
      for (const [id, qty] of Object.entries(balances)) {
        const lower = id.toLowerCase()
        const mint = keys.get(lower) || id
        keys.set(lower,mint)
        if (!own(normalized,mint) || id === mint) normalized[mint] = qty
      }
      balances = normalized
      for (const [mint,qty] of Object.entries(balances)) {
        const id=mint.toLowerCase()
        if (rules.has(mint)) continue
        if (discoveries?.[id]?.spam) {
          if(!discoveries[id].visible)delete balances[mint]
          continue
        }
        if (!positive(qty)||owners.has(id)||discoveries?.[id]?.unverified) continue
        const market=contractMarket(chain,id)
        if (market) rules.set(mint,market)
      }
    }
    for (const p of chain === 'solana' ? cfg.portfolios || [] : []) {
      for (const [mint, rule] of Object.entries(p.tokens)) {
        // Portfolio pricing wins. Keep an explicitly configured manual cost
        // or exclusion when the portfolio contains only a target and price ID.
        const inherited = cfg.tokens?.[mint] || {}
        const exclude = rule.exclude_from_pnl ?? rule.exclude_from_chain_summary
          ?? inherited.exclude_from_pnl ?? inherited.exclude_from_chain_summary
        rules.set(mint, {...inherited, ...rule, exclude_from_pnl: exclude})
      }
    }
    if (!balances && !rules.size && !cfg.addresses?.length) continue
    const nativeRule = rules.get(denom)
    rules.delete(denom)
    rules.delete('@native')
    const tokens = new Map([['@native', {...nativeRule, symbol, coingecko: nativeRule?.coingecko || coingecko}], ...rules])
    for (const mint of Object.keys(balances || {})) {
      if (!tokens.has(mint) && mint !== denom) tokens.set(mint, {})
    }
    // Keep unlisted stock movements searchable. A final sale plus a complete
    // SPL snapshot belongs only in the journal and historical valuation.
    const journalMints = new Set()
    if (chain === 'solana') for (const [mint,changes] of transactions) {
      if (!changes.length || tokens.has(mint) || !stockByMint(mint)) continue
      if (balances && config.include_spl !== false && changes.at(-1).delta < 0) journalMints.add(mint)
      tokens.set(mint,{})
    }
    for (const [mint, rule] of tokens) {
      const key = mint === '@native' && denom && !own(balances, mint) ? denom : mint
      const skipped = chain === 'solana' && mint !== '@native' && config.include_spl === false
      const qty = !balances ? null : own(balances, key) ? number(balances[key]) : skipped ? null : 0
      // Recognize a cached contract for display without granting a price lookup.
      const localSymbol=chain==='solana'?stockByMint(mint)?.symbol:
        chain==='osmosis'&&own(osmosisSymbols,mint)?osmosisSymbols[mint]:
        discoveries?.[mint.toLowerCase()]?.symbol
      const label = rule.symbol || localSymbol || (mint.length > 16 ? mint.slice(0, 6) + '…' + mint.slice(-4) : mint)
      // A new contract cannot change pricing for an unrelated configured peg.
      if (rule.symbol && rule.coingecko && (chain!=='ethereum'&&chain!=='arbitrum'||own(cfg.tokens,mint)))
        bases.set(rule.symbol, rule.coingecko)
      const quoteApproved=rules.has(mint)&&!owners.has(mint.toLowerCase())&&!(rule.peg&&!rule.coingecko)
      all.push({id: chain + ':' + mint, chain, mint, symbol: label, rule, qty,quoteApproved, journalOnly:journalMints.has(mint)})
    }
  }
  return all.map(({rule, ...asset}) => {
    // Never infer a price query from an unconfigured address or raw mint.
    const sol = asset.chain === 'solana'
    const base = rule.peg?.base ?? rule.symbol
    // A mint-only xStock must not borrow another asset's ID via its label.
    const mintOnly = sol && rule.coingecko === ''
    const coingecko = mintOnly ? null : rule.coingecko || (asset.chain==='osmosis'&&!rule.peg&&denomGecko(asset.mint)) || bases.get(base) || null
    const multiplier = !rule.coingecko && rule.peg ? rule.peg.ratio : 1
    const underlying = sol && asset.quoteApproved ? trackedInstrument(asset.mint,rule) : instrument(rule)
    const stock = !!underlying || /xstock|ondo-tokenized/i.test(coingecko) || !!(sol && stockByMint(asset.mint))
    return {
      ...asset, coingecko, multiplier, pegged:!!rule.peg&&!rule.coingecko, stock, instrument:underlying,
      target_pct: sol ? number(rule.target_pct) : null,
      excluded: sol && !!rule.exclude_from_subtotal_and_total,
      excludePnl: sol && !!(rule.exclude_from_pnl ?? rule.exclude_from_chain_summary),
      hideCost: sol && !!rule.hide_cost_pnl,
      manual: sol ? rule.manual_cost : null
    }
  })
}

// An RPC signature can occur on multiple watched accounts. Deduplicate each
// owner first, then net watched owners together to cancel internal transfers.
// Detail rows and cost/quantity charts must agree about the same signature.
export function tokenMovements(rows, mint) {
  const groups = new Map()
  for (const row of rows) {
    const delta = row.deltas[mint]
    if (!known(delta) || !delta) continue
    if (!groups.has(row.signature)) groups.set(row.signature, {
      signature: row.signature, time: row.time, slot: row.slot, delta: 0, legs: new Map()
    })
    const entry = groups.get(row.signature)
    if (entry.legs.has(row.owner)) continue
    entry.delta = cleanSum(entry.delta, delta)
    entry.legs.set(row.owner,delta)
  }
  return [...groups.values()].sort((a,b) => b.time - a.time || (b.slot || 0) - (a.slot || 0))
}

// Local decisions are separate from the transaction journal. A signature can
// have many owners and several received mints, so never key by signature alone.
export function receiptExclusions(pairs = []) {
  const index = new Map()
  for (const [mint, signature] of pairs) {
    if (!index.has(mint)) index.set(mint, new Set())
    index.get(mint).add(signature)
  }
  return index
}

function movements(rows, now) {
  const transactions = new Map()
  for (const row of rows) {
    if (!row.signature || !positive(row.time) || row.time > now || !row.deltas) continue
    if (!transactions.has(row.signature)) {
      transactions.set(row.signature, {signature:row.signature, time: row.time, slot: row.slot || 0, owners: new Set(), deltas: new Map()})
    }
    const tx = transactions.get(row.signature)
    if (tx.owners.has(row.owner)) continue
    tx.owners.add(row.owner)
    for (const [mint, delta] of Object.entries(row.deltas)) {
      if (known(delta)) tx.deltas.set(mint, cleanSum(tx.deltas.get(mint) || 0, delta))
    }
  }
  const index = new Map()
  const ordered = [...transactions.values()].sort((a, b) => (a.time - b.time) || (a.slot - b.slot))
  for (const {time, signature, deltas} of ordered) {
    const payment = stablePayment(deltas)
    for (const [mint, delta] of deltas) {
      if (!index.has(mint)) index.set(mint, [])
      if (!delta) continue
      const buy = delta > 0 && !CASH.has(mint) && mint !== '@native'
      index.get(mint).push({time, signature, delta, usd:buy ? payment.usd : null, reason:payment.reason})
    }
  }
  return index
}

// Undo disposals at the moving average. A sale dilutes all earlier lots
// equally. Only the surviving fraction of each verified purchase contributes.
// A missing payment does not erase known purchases or make a transfer free.
function remainingCost(qty, changes, exclusions) {
  let balance = qty, retained = 1, usd = 0, covered = 0, ignored = 0
  let scale = qty, correction = 0, issue = null
  for (let i = changes.length - 1; i >= 0 && balance > 0; i--) {
    const trade = changes[i]
    const {delta} = trade
    scale = Math.max(scale, Math.abs(delta), balance)
    // Compensate for rounding when unwinding many small fills.
    const change = -delta - correction
    let before = balance + change
    correction = (before - balance) - change
    // A tiny first fill may follow subtraction of a much larger amount.
    // Only forgive machine rounding, never a fixed token quantity.
    if (delta > 0 && Math.abs(before) <= 8 * Number.EPSILON * scale) before = 0
    if (before < 0) {
      issue = {reason:'balance', signature:trade.signature}
      break
    }
    if (delta < 0) retained *= balance / before
    // Still unwind the movement. Only its surviving units leave the P&L basis.
    else if (exclusions?.has(trade.signature)) ignored += delta * retained
    else if (positive(trade.usd)) {
      usd += trade.usd * retained
      covered += delta * retained
    } else if (!issue) issue = {reason:trade.reason, signature:trade.signature}
    balance = before
  }
  if (balance > 0 && !issue) issue = {reason:changes.length ? 'opening' : 'empty'}
  // Use the known leg when reconciled so a fully excluded position is
  // exactly empty after partial disposals, even with floating point dust.
  const included = !ignored ? 1 : issue ? Math.max(0,1-ignored/qty) : Math.min(1,covered/qty)
  return {usd:number(usd), fraction:Math.min(included,covered/qty), included, ...issue}
}

function market(asset, quote, currency, now) {
  const q = asset.coingecko||asset.quoteApproved||asset.historyOnly||asset.chain==='osmosis' ? quote(asset, currency) || {} : {}
  const prices = new Map()
  const factor = asset.multiplier
  function record(time, price) {
    if (positive(time) && time <= now && positive(price) && positive(factor) && known(price * factor)) {
      prices.set(time, price * factor)
    }
  }
  for (const [time, price] of q.series || []) record(time, price)
  record(q.time, q.price)
  // Cold quotes may extend a sold token's chart, but cannot supply a
  // current price, issuer average or conversion rate.
  let series = [...prices].sort(byTime)
  const latest = series[series.length - 1]
  if (q.closedSeries?.length) {
    for (const [t,p] of q.closedSeries) if (!prices.has(t)) record(t,p)
    series = [...prices].sort(byTime)
  }
  const undated = positive(q.price) && positive(factor) && !q.time
  const time = undated ? null : latest?.[0] ?? null
  const price = undated ? number(q.price * factor) : latest?.[1] ?? null
  const change = price === null ? null : number(q.change)
  const value = asset.qty === 0 ? 0 : price !== null && known(asset.qty) ? number(price * asset.qty) : null
  const dayPnl = known(value) && known(change) && change > -100 ? number(value * change / (100 + change)) : null
  return {...asset, price, change, dayPnl, time, series, value,quoteInfo:q.quoteInfo}
}

// Journal deltas are in unscaled units. Only the current Token-2022 display
// factor is known, so express the entire chart in today's units. Leave the
// original movements untouched for payment and cost reconciliation.
function displayMovements(changes, raw, qty) {
  if (!positive(raw) || !positive(qty) || raw === qty) return changes
  const factor = qty / raw
  return changes.map(({time, delta}) => ({time, delta: delta * factor}))
}

// Walk backwards from the actual balance to reconstruct historical quantities.
function history(asset, changes, now, {scaled = false, since = 0} = {}) {
  const {qty, series} = asset
  const qtySeries = [], valueSeries = [], balanceChanges = []
  const historyBreaks = new Set()
  if (qty === null) return {qtySeries, valueSeries, historyMode: 'none', historyPartial: true}
  let initial = qty
  let start = 0
  for (let i = changes.length - 1; i >= 0; --i) {
    const before = cleanSum(initial, -changes[i].delta)
    if (changes[i].time <= since || !known(before) || before < 0) {
      start = i + 1
      since = Math.max(since, changes[i].time)
      break
    }
    initial = before
  }
  let amount = initial
  let i = start, j = 0, priceTime, lastPrice
  let unpriced = false
  while (j < series.length && series[j][0] < since) j++
  while (i < changes.length || j < series.length) {
    const t = Math.min(changes[i]?.time ?? Infinity, series[j]?.[0] ?? Infinity)
    const previous = amount
    while (i < changes.length && changes[i].time === t) {
      amount = cleanSum(amount, changes[i++].delta)
    }
    // The snapshot is authoritative after the last movement. Keep balance
    // changes even when the price is missing at the time of a trade.
    if (i === changes.length) amount = qty
    if (series[j]?.[0] === t) [priceTime, lastPrice] = series[j++]
    const balance = [t, amount]
    qtySeries.push(balance)
    if (amount !== previous) balanceChanges.push(balance)
    const priced = t - priceTime <= quoteLimit(asset) && known(lastPrice * amount)
    if (priced || amount === 0 && valueSeries.length) {
      if (unpriced && valueSeries.length) historyBreaks.add(t)
      valueSeries.push([t, amount === 0 ? 0 : lastPrice * amount])
      unpriced = false
    } else unpriced = true
  }
  if (qtySeries[qtySeries.length - 1]?.[0] !== now) qtySeries.push([now, qty])
  const historyMode = start === changes.length ? 'current' : scaled ? 'mixed' : 'trades'
  return {qtySeries, valueSeries, historyBreaks, historyMode, historyPartial: since > 0, historyFrom: since,
    openingQty: initial, balanceChanges}
}

function converter(assets, quote, currency) {
  const rates = new Map([[currency, 1]])
  return (amount, unit) => {
    if (!known(amount) || !unit) return null
    const source = unit.trim().toUpperCase()
    if (!rates.has(source)) {
      // Like the CLI, derive a fiat conversion from a shared pair. Reject
      // quotes far apart in time instead of silently treating a stale price as FX.
      let rate = null
      for (const a of assets) {
        if (!positive(a.price) || !a.coingecko&&!a.quoteInfo) continue
        const other = quote(a, source)
        if (positive(other?.price) && (!a.time || !other.time || Math.abs(a.time - other.time) <= AS_OF_LIMIT)) {
          rate = a.price / (other.price * a.multiplier)
          break
        }
      }
      if (!positive(rate)) {
        const coin = assets.find(a => a.symbol.toUpperCase() === source || a.coingecko?.toUpperCase() === source)
        rate = coin?.price
      }
      rates.set(source, positive(rate) ? rate : null)
    }
    return rates.get(source) === null ? null : number(amount * rates.get(source))
  }
}

// A transfer changes the balance independently of the last valid valuation.
// A confirmed zero needs no price, but ceases to be worth zero at the next buy.
function combinedHistory(assets) {
  if (assets.length === 0) return {series:[]}
  if (assets.length === 1) return {series:assets[0].valueSeries, breaks:assets[0].historyBreaks}
  const times = new Set()
  for (const a of assets) {
    for (const [t] of a.valueSeries) times.add(t)
    for (const [t] of a.balanceChanges) times.add(t)
  }
  let ordered = [...times].sort((a, b) => a - b)
  // Independent provider timestamps can differ by milliseconds. Bound chart
  // work for large baskets by retaining the last real observation per bucket.
  if (ordered.length > 4096) {
    const latest = ordered[ordered.length - 1]
    const day = 86400_000
    const buckets = new Map()
    for (const t of ordered) {
      const age = (latest - t) / day
      const step = age < 1 ? 60_000 : age < 7 ? 900_000 : age < 30 ? 3600_000 :
        age < 90 ? 10800_000 : day
      buckets.set(step + ':' + Math.floor(t / step), t)
    }
    ordered = [...buckets.values()]
  }
  const balanceCursors = assets.map(() => -1)
  const quoteCursors = assets.map(() => -1)
  const series = [], breaks = new Set()
  let unpriced = false
  for (const t of ordered) {
    let sum = 0
    for (let i = 0; i < assets.length; ++i) {
      const {balanceChanges, openingQty, historyFrom, series: prices} = assets[i]
      if (t < historyFrom) { sum = null; break }
      while (balanceChanges[balanceCursors[i] + 1]?.[0] <= t) balanceCursors[i]++
      const amount = balanceChanges[balanceCursors[i]]?.[1] ?? openingQty
      if (amount === 0) continue
      while (prices[quoteCursors[i] + 1]?.[0] <= t) quoteCursors[i]++
      const lastQuote = prices[quoteCursors[i]]
      if (!lastQuote || lastQuote[0] < historyFrom || t - lastQuote[0] > quoteLimit(assets[i])) {
        sum = null
        break
      }
      sum += amount * lastQuote[1]
    }
    // Never connect the two sides of an unpriced interval. A successful
    // trade may precede its first usable quote by only a few minutes.
    if (known(sum)) {
      if (unpriced && series.length) breaks.add(t)
      series.push([t, sum])
      unpriced = false
    } else unpriced = true
  }
  return {series, breaks}
}

// Allocation, scoring and zero-balance estimates share the same grouping.
// Keep each mint in group.assets for independent prices and transactions.
function weights(assets, total) {
  const rows = new Map()
  let targetConflict = false
  for (const a of assets) {
    if (a.excluded) continue
    const stock = a.instrument?.ticker || null
    const key = stock ? 'stock:' + stock : a.id
    if (!rows.has(key)) rows.set(key, {symbol: a.symbol, ids: [], value: 0, target_pct: null})
    const r = rows.get(key)
    r.ids.push(a.id)
    if (r.ids.length > 1) r.symbol = stock
    r.value = known(a.value) && known(r.value) ? r.value + a.value : null
    if (a.target_pct !== null && !r.targetConflict) {
      if (r.target_pct !== null && r.target_pct !== a.target_pct) {
        r.targetConflict = targetConflict = true
        r.target_pct = null
      } else r.target_pct = a.target_pct
    }
  }
  const allocations = [...rows.values()].sort(byValue)
  let diff = null
  for (const r of allocations) {
    r.actual_pct = positive(total) && known(r.value) ? 100 * r.value / total : null
    if (r.actual_pct !== null && r.target_pct !== null) {
      diff = (diff || 0) + Math.abs(r.actual_pct - r.target_pct)
    }
  }
  const score = diff === null || targetConflict ? null : Math.max(0, (100 - diff / 2) / 10)
  return {allocations, score, targetConflict}
}

function sumOrNull(assets, key) {
  let total = null
  for (const a of assets) if (known(a[key])) total = (total ?? 0) + a[key]
  return number(total)
}

// Only estimate market movement for confirmed zero balances. Keep it
// separate from returns and P&L on actual holdings.
export function unheldChange({assets, allocations, targetConflict}) {
  if (!allocations.length || assets.some(a => !a.excluded && a.qty !== 0)) return null
  const weighted = !targetConflict &&
    allocations.every(a => known(a.target_pct) && a.target_pct >= 0) &&
    allocations.some(a => a.target_pct > 0)
  const changes = new Map(assets.map(a => [a.id, a.change]))
  let total = 0, sum = 0
  for (const {ids, target_pct} of allocations) {
    // Multiple tokens for the same stock share one allocation in token mode.
    const available = ids.map(id => changes.get(id)).filter(known)
    if (!available.length) continue
    const change = available.reduce((sum, value) => sum + value, 0) / available.length
    const weight = weighted ? target_pct : 1
    sum += weight * change
    total += weight
  }
  return total ? number(sum / total) : null
}

// A tracked token that has been traded still matters when it is currently
// sold out or awaiting a quote. Don't draw just the other half of its trade.
const historyMember = a => !a.excluded && (a.qty !== 0 && known(a.value) ||
  a.balanceChanges?.length && (a.coingecko || a.quoteApproved || a.equity || a.series.length))

function group(id, name, members, costs, closed = []) {
  const included = members.filter(a => !a.excluded)
  const held = included.filter(a => a.qty !== 0)
  const priced = held.filter(a => known(a.value))
  const partial = priced.length !== held.length
  const value = held.length ? sumOrNull(priced, 'value') : included.length ? 0 : null
  const assets = members.map(a => ({
    ...a, actual_pct: !a.excluded && known(a.value) && positive(value) ? 100 * a.value / value : null
  })).sort(byValue)
  const allocation = weights(assets, partial ? null : value)
  // The allocation view groups the same share across issuers. Keep the raw
  // assets intact for mint-specific quotes, history and order preparation.
  let positions = assets
  if (allocation.allocations.length < included.length) {
    const byId = new Map(assets.map(a => [a.id, a]))
    positions = allocation.allocations.map(row => {
      if (row.ids.length === 1) return byId.get(row.ids[0])
      const issuerAssets = row.ids.map(id => byId.get(id))
      // A partial quote can contribute to the priced subtotal, but cannot
      // establish the stock's weight or justify a comparison to its target.
      return {...row, id:'issuers:' + row.symbol, issuerAssets, partial:!known(row.value),
        value:sumOrNull(issuerAssets,'value'), actual_pct:known(row.value) ? sumOrNull(issuerAssets,'actual_pct') : null}
    }).concat(assets.filter(a => a.excluded)).sort(byValue)
  }
  const counted = held.filter(a => a.costQty !== 0)
  const basis = counted.map(a => costs.get(a.id))
  const eligible = counted.filter(a => !a.excludePnl)
  const pnlRows = eligible.map(a => costs.get(a.id))
  const dayRows = eligible.filter(a => known(a.dayPnl))
  const dayPnl = sumOrNull(dayRows, 'dayPnl')
  const prior = sumOrNull(dayRows, 'pnlValue') - dayPnl
  const change = known(dayPnl) && positive(prior) ? number(100 * dayPnl / prior) : null
  const historyAssets = members.filter(historyMember).concat(closed)
  const modes = new Set(historyAssets.map(a => a.historyMode))
  const historyMode = modes.size > 1 ? 'mixed' : historyAssets[0]?.historyMode ?? 'none'
  const {series:valueSeries, breaks:historyBreaks} = combinedHistory(historyAssets)
  return {
    id, name, assets, positions, value, partial, historyAssets, valueSeries, historyBreaks, historyMode,
    historyPartial: partial || !!historyBreaks?.size || valueSeries.length < 2 ||
      historyAssets.some(a => a.historyPartial || !a.valueSeries.length),
    cost: sumOrNull(basis, 'cost'), costPartial: basis.some(a => a.cost === null),
    pnl: sumOrNull(pnlRows, 'pnl'), pnlPartial: pnlRows.some(a => a.pnl === null),
    change, dayPnl, dayPartial: dayRows.length !== eligible.length,
    ...allocation
  }
}

// A partial basis belongs to the detail view, never to the full-position
// totals. Convert covered tokens to shares first, then use this view's quote.
// Summing token P&Ls would silently mix issuer prices and the stock price.
function equityCoverage(held, price) {
  let covered=0, partCost=null, partPnl=null, unconverted=0
  const missing=held.filter(a=>!known(a.cost))
  for (const a of held) {
    const basis=a.cost??a.costInfo?.partCost
    const units=known(a.cost)?a.costQty:a.costInfo?.covered
    if (!positive(units)) continue
    const shares=units*a.instrument.ratio
    if (!known(basis)) { unconverted+=shares; continue }
    covered+=shares
    partCost=(partCost??0)+basis
    if (!a.excludePnl && positive(price)) {
      partPnl=(partPnl??0)+shares*price-basis
    }
  }
  const reasons=new Set(missing.map(a=>a.costInfo?.reason))
  const reason=reasons.size===1?missing[0]?.costInfo?.reason:null
  // With no FX quote at all, keep the reconciled quantity visible even
  // though neither money figure can be shown in the selected currency.
  return {covered:number(covered||unconverted),partCost:number(partCost),partPnl:number(partPnl),
    reason,missingFx:unconverted>0||reasons.has('fx')}
}

// Rebuild amounts and history from the group's own members. Reference prices
// use the same issuer universe across groups. An excluded position can never
// leak into the total just because another issuer tracks the same stock.
function stockView(total, portfolios, costs, displayTx, prices, now, closed) {
  const byTicker = new Map()
  for (const a of total.assets) {
    if (!a.instrument) continue
    const {ticker} = a.instrument
    if (!byTicker.has(ticker)) byTicker.set(ticker,[])
    byTicker.get(ticker).push(a)
  }
  const references = new Map()
  for (const [ticker,members] of byTicker) {
    references.set(ticker,compareIssuers(members,prices.get?.(ticker),prices.requested,now))
  }
  function reprice(g) {
    const rows = [], buckets = new Map(), basis = new Map(costs)
    let conflict = false
    for (const a of g.assets) {
      if (!a.instrument) { rows.push(a); continue }
      const key = 'equity:'+a.instrument.ticker+(a.excluded?':excluded':'')
      if (!buckets.has(key)) buckets.set(key,[])
      buckets.get(key).push(a)
    }
    for (const [id,members] of buckets) {
      const symbol = members[0].instrument.ticker
      const ref = references.get(symbol)
      const toShares = a => a.qty*a.instrument.ratio
      const qty = members.every(a=>known(a.qty))?members.reduce((n,a)=>n+toShares(a),0):null
      const value = qty===0?0:known(qty)&&positive(ref.price)?number(qty*ref.price):null
      const targets = new Set(members.map(a=>a.target_pct).filter(known))
      if (targets.size>1 && !members[0].excluded) conflict=true
      const changes = members.filter(a=>a.chain==='solana').flatMap(a=>
        (displayTx.get(a.mint)||[]).map(r=>({time:r.time,delta:r.delta*a.instrument.ratio}))).sort((a,b)=>a.time-b.time)
      // Another issuer's balance cannot fill a gap in this mint's journal.
      const since = members.reduce((t,a)=>Math.max(t,a.historyFrom || 0),0)
      const scaled = members.some(a=>a.historyMode === 'mixed')
      const series = history({qty,series:ref.series,source:ref.source},changes,now,{since,scaled})
      const held = members.filter(a=>a.qty!==0)
      const counted = held.filter(a=>a.costQty!==0)
      const costShares = a => a.costQty*a.instrument.ratio
      const costQty = known(qty)?counted.reduce((n,a)=>n+costShares(a),0):null
      const ignoredQty = held.reduce((n,a)=>n+a.ignoredQty*a.instrument.ratio,0)
      const eligible = counted.filter(a=>!a.excludePnl)
      const includedValue = eligible.length&&positive(ref.price)&&eligible.every(a=>known(a.costQty))?
        number(eligible.reduce((n,a)=>n+costShares(a)*ref.price,0)):null
      const dayPnl = known(includedValue)&&known(ref.change)&&ref.change>-100?
        number(includedValue*ref.change/(100+ref.change)):null
      const costOf = list => list.length&&list.every(a=>known(costs.get(a.id).cost))?
        list.reduce((n,a)=>n+costs.get(a.id).cost,0):null
      const cost = costOf(counted), eligibleCost = costOf(eligible)
      const pnl = known(includedValue)&&known(eligibleCost)?number(includedValue-eligibleCost):null
      basis.set(id,{cost,pnl})
      const hideCost=held.some(a=>a.hideCost)
      const costInfo=!hideCost && counted.length && !known(cost)?equityCoverage(counted,ref.price):
        !hideCost && ignoredQty>0?{covered:costQty}:null
      rows.push({...ref,...series,id,symbol,qty,value,dayPnl,members,equity:true,stock:true,costInfo,
        costQty,ignoredQty,pnlValue:includedValue,
        excluded:members[0].excluded,excludePnl:!eligible.length,hideCost,
        cost:hideCost?null:cost,pnl:hideCost?null:pnl,hasMovements:members.some(a=>a.hasMovements),
        target_pct:targets.size===1?[...targets][0]:null, targetConflict:targets.size>1&&!members[0].excluded})
    }
    const result=group(g.id,g.name,rows,basis,g===total?closed:[])
    if(conflict){result.targetConflict=true;result.score=null}
    return result
  }
  const all = reprice(total)
  return {assets:all.assets,total:all,portfolios:portfolios.map(reprice)}
}

// Retain the pricing rule, never the balance, cost or a network permission.
// Older profiles stored just an ID for directly priced tokens.
export function archivedPrice(a) {
  const id = canonicalId(a.coingecko)
  if (a.excluded || a.pegged && !id) return null
  return a.pegged ? {coingecko:id, pegged:true, multiplier:a.multiplier} : id || undefined
}

function heldIntervals(a) {
  const intervals = []
  let start = a.openingQty > 0 ? a.historyFrom : null
  for (const [t,qty] of a.balanceChanges) {
    if (qty > 0) start ??= t
    else if (start !== null) {
      if (t > start) intervals.push([start,t])
      start = null
    }
  }
  return intervals
}

// Keep unpriced candidates separate from the chart. Otherwise the absence
// of an initial quote would prevent the very first history request.
function closedPositions(tx, sol, ids, quote, unit, now, config, rows) {
  const closed = [], candidates = []
  const owners = new Set(Object.keys(NATIVE).flatMap(k=>config[k]?.addresses||[]).map(a=>String(a).trim()))
  for (const {owner} of rows) owners.add(owner)
  for (const [mint, changes] of tx) {
    const exit = changes.at(-1)
    if (!exit || exit.delta >= 0 || mint === '@native') continue
    const current = sol.get(mint)
    if (current && (current.qty !== 0 || current.excluded)) continue
    let a = current
    if (!a || !(a.quoteApproved || a.coingecko || a.pegged)) {
      const rule = ids.has(mint) ? ids.get(mint) : solanaIds.get(mint)
      if (rule === null) continue // explicitly excluded or ambiguous
      const pegged = rule?.pegged === true
      const coingecko = pegged ? rule.coingecko : rule
      const multiplier = pegged ? rule.multiplier : 1
      if (pegged && (!positive(multiplier) || !canonicalId(coingecko))) continue
      a = market({chain:'solana', mint, coingecko, multiplier, pegged, qty:0, historyOnly:true}, quote, unit, now)
      a.series = a.series.slice(0,bound(a.series,exit.time))
      Object.assign(a,history(a,changes,now))
      if (a.valueSeries.some(([,value]) => value > 0)) closed.push(a)
    }
    if (!owners.has(mint) && validMint(mint) && (!a.pegged || canonicalId(a.coingecko))) {
      const intervals = heldIntervals(a)
      if (intervals.length) candidates.push({mint,coingecko:canonicalId(a.coingecko),pegged:a.pegged,intervals,series:a.series})
    }
  }
  return {closed,candidates}
}

export function buildPortfolio(config, holdings, rows, quote, currency, now = Date.now(), cachedCosts = {}, prices = null, rawBalances = {}, exclusions = new Map(), historyIds = new Map(), nativeDetails = {}) {
  const unit = currency.toUpperCase()
  const tx = movements(rows, now)
  const displayTx = new Map()
  const marketRows = descriptors(config, holdings, tx, nativeDetails).map(a => market(a, quote, unit, now))
  const convert = converter(marketRows, quote, unit)
  const costs = new Map()
  // The CLI cache is keyed by symbol. Never allocate an aggregate cost to
  // multiple mints or interpret the CLI's zero-on-lookup-failure as real cost.
  const symbols = new Map()
  for (const a of marketRows) {
    if (a.chain === 'solana' && a.mint !== '@native' && a.coingecko) {
      symbols.set(a.symbol, (symbols.get(a.symbol) || 0) + 1)
    }
  }
  const assets = marketRows.map(a => {
    const changes = a.chain === 'solana' ? tx.get(a.mint) || [] : []
    // getTransaction records base units. Token-2022 display units may differ.
    const raw = a.chain === 'solana' ? rawBalances[a.mint] : null
    const displayed = displayMovements(changes, raw, a.qty)
    if (changes.length) displayTx.set(a.mint, displayed)
    const series = history(a, displayed, now, {scaled: displayed !== changes})
    const balance = positive(raw) ? raw : a.qty
    const info = positive(balance) && !a.manual && a.chain === 'solana' &&
      a.mint !== '@native' && !CASH.has(a.mint) ? remainingCost(balance, changes, exclusions.get(a.mint)) : null
    const costQty = info && positive(a.qty) ? a.qty * info.included : a.qty
    const ignoredQty = positive(a.qty) ? a.qty - costQty : 0
    const pnlValue = ignoredQty ? positive(a.price) ? number(costQty*a.price) : null : a.value
    const dayPnl = ignoredQty ? positive(costQty)&&known(a.dayPnl) ? number(a.dayPnl*info.included) : null : a.dayPnl
    const {manual, ...asset} = a
    let cost = null, source = null
    if (positive(a.qty)) {
      if (manual) {
        source = 'manual'
        if (manual.amount >= 0) cost = convert(manual.amount, manual.currency)
      } else if (positive(info?.usd) && !info.reason) {
        source = 'trades'
        cost = convert(info.usd, 'USD')
      } else if (!ignoredQty && a.chain === 'solana' && a.mint !== '@native' && a.coingecko &&
          symbols.get(a.symbol) === 1 && own(cachedCosts, a.symbol)) {
        const entry = cachedCosts[a.symbol]
        const usd = entry?.cost_usd ?? entry
        if (positive(usd)) {
          source = 'cache'
          cost = convert(usd, 'USD')
        }
      }
    }
    const pnl = cost !== null && known(pnlValue) ? number(pnlValue - cost) : null
    costs.set(a.id, {cost, pnl})
    let costInfo = null
    if (!a.hideCost && positive(a.qty) && (source || info)) {
      const reason = source ? cost === null ? 'fx' : null : info.reason
      const partial = !source && positive(info.usd) && positive(info.fraction)
      const partCost = partial ? convert(info.usd, 'USD') : null
      costInfo = {reason, signature:source ? null : info.signature, manual,
        usd:source === 'trades' || partial ? info.usd : null,
        covered:partial ? a.qty * info.fraction : null, partCost,
        partPnl:known(partCost) && known(a.value) ? number(a.value * info.fraction - partCost) : null}
    }
    const costSource = a.hideCost || cost === null ? null : source
    return {...asset, ...series, costQty, ignoredQty, pnlValue, dayPnl, hasMovements: a.chain === 'solana' && tx.has(a.mint),
      costInfo, costSource, cost: a.hideCost ? null : cost, pnl: a.hideCost ? null : pnl}
  }).sort(byValue)
  const sol = new Map(assets.filter(a => a.chain === 'solana').map(a => [a.mint, a]))
  const portfolios = (config.solana?.portfolios || []).map((p, i) => {
    const members = Object.entries(p.tokens).filter(([mint]) => sol.has(mint)).map(([mint, rule]) => ({
      ...sol.get(mint), target_pct: number(rule.target_pct)
    }))
    return group('p' + i, p.name, members, costs)
  })
  const {closed,candidates} = holdings.solana && config.include_spl !== false ?
    closedPositions(tx, sol, historyIds, quote, unit, now, config, rows) : {closed:[],candidates:[]}
  const journalStocks = assets.filter(a => a.journalOnly)
  const total = group('total', uiText('全部資產'), assets.filter(a => !a.journalOnly), costs, closed)
  const result = {assets: total.assets, portfolios, total, closedHistory:candidates, journalStocks}
  if (prices) result.stockView = stockView(total, portfolios, costs, displayTx, prices, now, closed)
  return result
}

// The model is immutable between quote updates. Cache the last basket and
// cumulative unpriced time so a drag needn't re-sum all holdings per pixel.
const baskets=new WeakMap(),outages=new WeakMap()
function coverage(values,from,to,tolerance,limit=AS_OF_LIMIT){
  const exchange=limit===exchangeTolerance
  if(exchange)tolerance=limit
  const start=bound(values,from),end=bound(values,to,true)
  const carry=start>0&&from-values[start-1][0]<=tolerance&&values[start]?.[0]!==from
  const i=carry?start-1:start
  // A window can sit entirely within a market closure. A single spot
  // without any historical bars cannot establish coverage.
  if(end-i<2&&!(exchange&&carry&&values.length>1))return null
  const cached=outages.get(values)
  let gaps=cached?.limit===limit?cached.gaps:null
  if(!gaps){
    gaps=[0]
    for(let j=1;j<values.length;j++){
      gaps.push(gaps[j-1]+Math.max(0,values[j][0]-values[j-1][0]-limit))
    }
    outages.set(values,{limit,gaps})
  }
  const first=carry?from:values[i][0]
  const last=values[end-1][0]
  // Match the as-of join. A different token can supply the next timestamp
  // while this one's last quote is still usable.
  const through=Math.min(to,last+limit)
  return {first,duration:through-first-(gaps[end-1]-gaps[i])}
}
// Choose a single basket over the *visible* interval. A lone old quote and
// a fresh cluster must not hide a longer history in another holding.
export function chartHoldings(item,from,to){
  const full={series:item.valueSeries,breaks:item.historyBreaks,subset:''}
  if(!item.assets)return full
  // Only a position held during this window may determine its coverage.
  // Old, closed positions can have a long but entirely flat price history.
  const required=new Set()
  const members=(item.historyAssets||item.assets.filter(historyMember)).filter(a=>{
    const changes=a.balanceChanges
    const next=bound(changes,from)
    // An unreconciled trade cuts off older balances. Dropping that position
    // instead would show just the disposal on the other side of the cutoff.
    const traded=changes[next]?.[0]<=to || a.historyFrom>from&&a.historyFrom<=to
    if(!traded&&a.historyFrom<=from&&(changes[next-1]?.[1]??a.openingQty)===0)return false
    // Panning before the sale can put both trades outside the window.
    // Even one valid price then contributes at the other assets' timestamps.
    if(traded||a.qty===0&&a.series[bound(a.series,to,true)-1]?.[0]>=Math.max(a.historyFrom,from-quoteLimit(a)))required.add(a)
    return true
  })
  if(members.length<2)return full
  // Price carry-in and acceptable chart coverage are different. Starting
  // half a day late on a month chart needn't discard a whole position.
  const tolerance=startTolerance(to-from),slack=Math.min(AS_OF_LIMIT,(to-from)*.08)
  const spans=members.map(a=>{
    const prices=coverage(a.series,from,to,tolerance,quoteLimit(a))
    const values=coverage(a.valueSeries,from,to,tolerance,quoteLimit(a))
    return prices&&values?{first:Math.max(prices.first,values.first),
      duration:Math.min(prices.duration,values.duration)}:null
  })
  const longest=Math.max(...spans.map(s=>s?.duration??-Infinity))
  const candidates=spans.map(s=>s&&s.duration>=longest-slack?s.first:Infinity)
  const best=Math.min(...candidates)
  if(!known(best))return full
  // The two sides of a swap may have barely overlapping price histories.
  const usable=members.filter((a,i)=>required.has(a)||candidates[i]<=best+slack)
  if(!usable.length||usable.length===members.length)return full
  // Reuse the expensive join, but assess coverage and counts in this window.
  let last=baskets.get(item)
  if(!last||last.usable.length!==usable.length||!usable.every((a,i)=>a===last.usable[i])){
    last={usable,...combinedHistory(usable)}
    baskets.set(item,last)
  }
  const {series,breaks}=last
  if(!coverage(series,from,to,tolerance))return full
  const count=`${usable.length} / ${members.length}`
  return {series,breaks,count,subset:`${uiText('走勢與漲跌僅含有歷史報價的')} ${count} ${uiText('項資產')}`}
}
