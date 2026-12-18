import {spotKey,usesDirectPrice} from './price-assets.js'
import {uiText} from './language.js'
// Read-only public prices. This module has no access to the wallet or RPC client.
// Only the public CoinGecko ID and display currency enter the URL builder.
import {bound,historyGap,startTolerance,periodStart} from './chart.js'
const CG = 'https://api.coingecko.com/api/v3'
const CC = 'https://min-api.cryptocompare.com/data'
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const MAX_ENTRIES = 128
const retention = 732
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)
const positive = value => Number.isFinite(value) && value > 0

// The CLI sample has both ticker shorthand and canonical IDs for the same assets.
// Normalize lookups only, leaving the imported configuration unchanged.
const stockIds = {
  spcxx:'spacex-xstocks', nvdax:'nvidia-xstock', aaplx:'apple-xstock', intcx:'intel-xstock',
  asmlx:'asml-xstock', tslax:'tesla-xstock', amdx:'amd-xstock',
  tsmx:'tsmc-xstock', msftx:'microsoft-xstock', metax:'meta-xstock',
  googlx:'alphabet-xstock', avgox:'broadcom-xstock', amznx:'amazon-xstock',
  pltrx:'palantir-xstock', coinx:'coinbase-xstock', mstrx:'microstrategy-xstock',
  hoodx:'robinhood-xstock', crclx:'circle-xstock', nflxx:'netflix-xstock',
  gldx:'gold-xstock', spyx:'sp500-xstock', qqqx:'nasdaq-xstock',
  smhx:'vaneck-semiconductor-etf-xstock', voox:'vanguard-s-p-500-xstock',
  nvdaon:'nvidia-ondo-tokenized-stock', aaplon:'apple-ondo-tokenized-stock',
  tslaon:'tesla-ondo-tokenized-stock', msfton:'microsoft-ondo-tokenized-stock',
  amznon:'amazon-ondo-tokenized-stock', googlon:'alphabet-class-a-ondo-tokenized-stock'
}

export function stockAlias(id) {
  const canonical = canonicalId(id)
  return Object.keys(stockIds).find(key => stockIds[key] === canonical)
}

// Avoid pricing an unrelated asset with a matching ticker. In particular,
// tokenized shares must never fall back to the underlying stock price.
const ccSymbols = {
  bitcoin:'BTC', ethereum:'ETH', solana:'SOL', tether:'USDT', 'usd-coin':'USDC',
  celestia:'TIA', 'sei-network':'SEI', osmosis:'OSMO', secret:'SCRT',
  cosmos:'ATOM', sui:'SUI', stellar:'XLM', polkadot:'DOT', cardano:'ADA',
  ripple:'XRP', litecoin:'LTC', 'bitcoin-cash':'BCH', arbitrum:'ARB',
  dogecoin:'DOGE', 'avalanche-2':'AVAX', chainlink:'LINK', dai:'DAI',
  uniswap:'UNI', binancecoin:'BNB', tron:'TRX', aave:'AAVE', near:'NEAR'
}

export const quoteTokens = Object.freeze({TIA:'celestia', SOL:'solana', ATOM:'cosmos', OSMO:'osmosis'})

// The watchlist picker shares the price adapters' exact public IDs.
export const tokenSymbols=new Map([
  ...Object.entries(ccSymbols),
  ...Object.entries(stockIds).map(([name,id])=>{
    const suffix=name.endsWith('on')?'on':'x'
    return [id,name.slice(0,-suffix.length).toUpperCase()+suffix]
  })
])

export function canonicalId(value) {
  if (typeof value !== 'string') return ''
  const id = value.trim().toLowerCase()
  // Reject separators, URL components and long address-like strings.
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(id) || /[a-z0-9]{32}/.test(id)) return ''
  if (/^0x[0-9a-f]{8}/.test(id) || id === 'constructor' || id === 'prototype') return ''
  if (id === 'spacex-xstock') return 'spacex-xstocks'
  return own(stockIds, id) ? stockIds[id] : id
}

function fiat(value) {
  return typeof value === 'string' && /^[a-z]{3,5}$/i.test(value) ? value.toUpperCase() : ''
}

function entryKey(id, currency) {
  return currency + ':' + id
}

function entry(cache, id, currency) {
  return cache.entries?.[entryKey(id, currency)] || {}
}

function store(cache, id, currency, data) {
  if (!cache.entries) cache.entries = {}
  const entries = cache.entries
  entries[entryKey(id, currency)] = data
  const keys = Object.keys(entries)
  if (keys.length > MAX_ENTRIES) {
    const age = key => entries[key].checked || 0
    keys.sort((a, b) => age(a) - age(b))
    for (const key of keys.slice(0, -MAX_ENTRIES)) delete entries[key]
  }
}

// Keep fine detail near the present and progressively coarser samples with age.
// Each bucket gets the most recent actual observation. No synthetic prices.
function mergeSeries(old, rows, now, focus) {
  const buckets = new Map()
  const month=periodStart(30,now),quarter=periodStart(90,now),year=periodStart(365,now)
  for (const row of [...(old || []), ...rows]) {
    if (!Array.isArray(row)) continue
    const [t, p] = row
    const age = now - t
    if (!positive(t) || !positive(p) || age > retention * DAY || age < -5 * MIN) continue
    const detailed = focus && t>=focus.from && t<=focus.to
    const step = age < 25 * HOUR ? 5 * MIN : age < 8 * DAY || detailed ? HOUR :
      age < 31 * DAY ? 3 * HOUR : age < 91 * DAY ? 6 * HOUR : DAY
    // A fixed UTC bucket can straddle a rolling cutoff. Keep the last
    // pre-cutoff price even when a newer sample is in that same bucket.
    const band = t<=year?5:t<=quarter?4:t<=month?3:age>=7*DAY?2:age>=DAY?1:0
    const key = step + ':' + Math.floor(t / step) + ':' + band
    if (!buckets.has(key) || t >= buckets.get(key)[0]) buckets.set(key, [t, p])
  }
  return [...buckets.values()].sort((a, b) => a[0] - b[0])
}

function dailyChange(series, time, price) {
  const target = time - DAY
  let best = null
  for (const point of series) {
    if (Math.abs(point[0] - target) <= HOUR &&
        (!best || Math.abs(point[0] - target) < Math.abs(best[0] - target))) best = point
  }
  const pct = best ? (price / best[1] - 1) * 100 : null
  return Number.isFinite(pct) ? pct : null
}

export function getQuote(asset, currency, cache = {}, useChain=true) {
  const code=fiat(currency)
  const item=entry(cache,canonicalId(asset?.coingecko),code)
  const series=item.series||[]
  const key=asset?.chain&&useChain&&usesDirectPrice(asset)?spotKey(asset,code):null
  const spot=key&&cache.spots?.[key]
  const issue=key&&cache.spotErrors?.[key]
  const last=series[series.length-1]
  const newerLegacy=useChain==='offline'&&item.spotChecked&&(item.observedAt??item.spotChecked)>(spot?.observedAt??spot?.fetchedAt)
  if(positive(spot?.price)&&!newerLegacy){
    // Keep chain observations separate from the shared ID-based chart.
    const price=spot.price
    const time=spot.observedAt??spot.fetchedAt
    const stale=spot.stale||Date.now()-time>5*MIN||spot.fetchedAt>Date.now()+MIN
    const history=series.filter(([t])=>t<time)
    history.push([time,price])
    return {price,time,change:spot.change24h,series:history,
      quoteInfo:{...spot,price,stale,error:issue||spot.error}}
  }
  const result={price:null,change:null,time:null,series}
  if(last){
    const [time,price]=last
    const useSpotChange=Number.isFinite(item.change)&&Math.abs(time-item.time)<5*MIN
    Object.assign(result,{price,time,change:useSpotChange?item.change:dailyChange(series,time,price)})
  }
  if(asset?.chain&&(last||issue)){
    const recent=last&&item.spotChecked&&result.time===item.time
    result.quoteInfo={source:recent?item.spotSource:null,observedAt:recent?item.observedAt:result.time,
      fetchedAt:recent?item.spotChecked:null,stale:!!issue&&!newerLegacy||!!last&&Date.now()-result.time>5*MIN,
      fallback:!!recent&&item.spotSource==='CryptoCompare',error:newerLegacy?null:issue||null}
  }
  return result
}

// A provider's rate limit applies to the whole batch, not just a single asset.
// Remember only a numeric status and deadline, never a response or URL.
async function request(provider, path, cache, get) {
  const source=provider===CG?'gecko':'compare'
  const blocked=source+'Retry'
  if (cache[blocked] > Date.now()) return null
  try {
    const data=await get(provider+path)
    if(Number(data?.status?.error_code)===429)throw Object.assign(Error('429'),{status:429})
    return data
  } catch (error) {
    const status=Number(String(error?.status||error?.message||'').match(/\b(429|401|403)\b/)?.[0])
    if(status){
      const delay=status===429?(error?.retryAfterMs>0?Math.max(1000,error.retryAfterMs):MIN):HOUR
      const until=Date.now()+delay
      if(!(cache[blocked]>until)){
        cache[blocked]=until
        cache[source+'Status']=status
      }
    }
    return null
  }
}

export function saveSpot(cache, id, currency, price, change, stamp, source) {
  const now = Date.now()
  const time = positive(stamp) ? stamp * 1000 : now
  const previous = entry(cache, id, currency)
  if (!positive(price) || time < now - 367 * DAY || time > now + 5 * MIN ||
      time < previous.time) return false
  const series = mergeSeries(previous.series, [[time, price]], now, previous.focus)
  store(cache, id, currency, {
    ...previous, checked:now, spotChecked:now, time, series, spotSource:source, observedAt:positive(stamp)?time:null,
    change:Number.isFinite(change) ? change : null
  })
  return true
}

// Return the number of unique prices found (including fresh local hits).
// The caller owns cache persistence and can distinguish no data from a price of 0.
export async function refreshPrices(assets, currency, cache, get, force = false, receive = null, compare = true) {
  const code = fiat(currency)
  if (!code) return 0
  const base = quoteTokens[code]
  const vs = base ? 'usd' : code.toLowerCase()
  const ids = [...new Set(assets.map(asset => canonicalId(asset?.coingecko)).filter(Boolean))]
  const due = force ? ids : ids.filter(id => {
    const age = Date.now() - entry(cache, id, code).spotChecked
    return !(age >= 0 && age < MIN)
  })
  const accept=receive||((...args)=>saveSpot(cache,...args))
  let count = ids.length - due.length
  const size = base ? 23 : 24
  for (let start = 0; start < due.length; start += size) {
    const group = due.slice(start, start + size)
    const query = base && !group.includes(base) ? [...group,base] : group
    const data = await request(CG, '/simple/price?ids=' + query.join(',') +
      '&vs_currencies=' + (vs === 'usd' ? vs : vs + ',usd') + '&include_24hr_change=true&include_last_updated_at=true&precision=full', cache, get)
    const missing = []
    for (const id of group) {
      const item = data?.[id]
      // Cost and market value need the same timestamp. A second USD
      // batch used to be dropped when the first batch exhausted quota.
      if (code !== 'USD') accept(id,'USD',item?.usd,item?.usd_24h_change,item?.last_updated_at,'CoinGecko')
      let price=item?.[vs], change=item?.[vs+'_24h_change'], stamp=item?.last_updated_at
      if(base){
        const ref=data?.[base], delta=ref?.usd_24h_change
        const valid=positive(price)&&positive(ref?.usd)&&positive(stamp)&&positive(ref.last_updated_at)&&
          Math.abs(stamp-ref.last_updated_at)<=15*60
        price=valid?price/ref.usd:null
        change=id===base?0:Number.isFinite(change)&&Number.isFinite(delta)&&delta>-100?
          100*(change-delta)/(100+delta):null
        stamp=valid?Math.min(stamp,ref.last_updated_at):null
      }
      if (accept(id,code,price,change,stamp,'CoinGecko')) count++
      else if (compare && own(ccSymbols, id)) missing.push(id)
    }
    if (!missing.length) continue
    const symbols = missing.map(id => ccSymbols[id])
    const fallback = await request(CC, '/pricemulti?fsyms=' + symbols.join(',') + '&tsyms=' + code, cache, get)
    for (const id of missing) {
      if (accept(id,code,fallback?.[ccSymbols[id]]?.[code],null,null,'CryptoCompare')) count++
    }
  }
  return count
}

// Share the denominator across assets in the same chart window.
const referenceCharts=new WeakMap()
async function chartPrices(id,code,window,cache,get){
  const base=quoteTokens[code]
  const unit=base?'usd':code.toLowerCase()
  const path=window.days?'/market_chart?vs_currency='+unit+'&days='+window.days:
    '/market_chart/range?vs_currency='+unit+'&from='+window.from/1000+'&to='+window.to/1000
  const fetchChart=coin=>request(CG,'/coins/'+coin+path,cache,get)
  if(!base)return fetchChart(id)
  const key=base+path
  let ref=referenceCharts.get(cache)
  if(ref?.key!==key||Date.now()-ref.at>=MIN){
    ref={key,at:Date.now(),data:fetchChart(base)}
    referenceCharts.set(cache,ref)
  }
  const data=await ref.data
  if(!Array.isArray(data?.prices)||!data.prices.length){
    referenceCharts.delete(cache)
    return null
  }
  const rates=data.prices.filter(row=>Array.isArray(row)&&positive(row[0])&&positive(row[1]))
    .sort((a,b)=>a[0]-b[0])
  if(id===base)return {prices:rates.map(([t])=>[t,1])}
  const asset=await fetchChart(id)
  if(!Array.isArray(asset?.prices))return null
  // CoinGecko samples coins independently. Allow more drift for hourly and daily data.
  const span=window.days?window.days*DAY:window.to-window.from
  const tolerance=span>90*DAY?12*HOUR:span>DAY?30*MIN:5*MIN
  const prices=[]
  for(const row of asset.prices){
    if(!Array.isArray(row)||!positive(row[0])||!positive(row[1]))continue
    const [time,value]=row
    const i=bound(rates,time)
    const nearest=i>0&&(!rates[i]||time-rates[i-1][0]<=rates[i][0]-time)?rates[i-1]:rates[i]
    if(nearest&&Math.abs(nearest[0]-time)<=tolerance)prices.push([time,value/nearest[1]])
  }
  return {prices}
}

async function compareHistory(id, code, days, cache, get) {
  if (!own(ccSymbols, id)) return []
  const daily = days > 90
  const interval = daily ? DAY : HOUR
  const aggregate = !daily && days * 24 > 2000 ? 2 : 1
  const limit = Math.ceil(days * DAY / (aggregate * interval))
  const response = await request(CC, '/v2/histo' + (daily ? 'day' : 'hour') +
    '?fsym=' + ccSymbols[id] + '&tsym=' + code + '&limit=' + limit + '&aggregate=' + aggregate, cache, get)
  const rows = response?.Data?.Data
  if (!Array.isArray(rows)) return []
  return rows.filter(row => positive(row?.time) && positive(row?.close)).map(row =>
    [Math.min(Date.now(), row.time * 1000 + aggregate * interval), row.close])
}

// Older daily closes are only available for the existing unambiguous CC
// identifiers. Never look up a token as if it were the underlying stock.
export function historyDepth(asset){
  return own(ccSymbols,canonicalId(asset?.coingecko))?730:365
}

// Per-asset, in-memory suppression of repeated empty replies for the same
// interval. A different hole in the same preset can be requested immediately.
const triedWindows=new WeakMap()
export async function backfillHistory(asset,currency,cache,get,view,force=false,valid=()=>true){
  const id=canonicalId(asset?.coingecko),code=fiat(currency)
  if(!valid()||!id||!code)return false
  const now=Date.now(),cached=entry(cache,id,code)
  const gap=historyGap(cached.series||[],view.from,view.to,now)
  if(!gap)return true
  const key=entryKey(id,code)
  if(!triedWindows.has(cache))triedWindows.set(cache,new Map())
  const attempts=triedWindows.get(cache)
  const last=attempts.get(key)
  const fine=view.to-view.from<=14*DAY
  if(!force&&last?.until>now&&last.from<=gap.from&&last.to>=gap.to&&(!fine||last.fine))return false
  // One request buys almost 90 days of hourly prices. Crossing 90 days
  // changes CoinGecko's sampling to daily, so only do that for a large gap.
  // Extend those daily requests to the beginning of the public year.
  const earliest=Math.ceil((now-365*DAY+MIN)/HOUR)*HOUR
  const to=Math.min(Math.floor(now/MIN)*MIN,Math.ceil((gap.to+2*HOUR)/HOUR)*HOUR)
  const start=Math.floor(gap.from/HOUR)*HOUR-2*HOUR
  const from=to-start>90*DAY?earliest:
    Math.max(earliest,Math.min(start,Math.floor(to/HOUR)*HOUR-89*DAY))
  // Keep the already visible part detailed as well. Fetching the left
  // edge must not throw away the hourly prices on the right.
  const detailTo=view.to-view.from<=90*DAY?Math.max(to,Math.ceil(view.to/HOUR)*HOUR):to
  const focus=to-from<=90*DAY&&from<to?{from:Math.max(from,detailTo-90*DAY),to:detailTo}:null
  let rows=[]
  if(from<to&&gap.to>now-365*DAY){
    const data=await chartPrices(id,code,{from,to},cache,get)
    if(!valid())return false
    if(Array.isArray(data?.prices))rows=mergeSeries([],data.prices,now,focus)
      .filter(([time])=>time>=from&&time<=to)
    // Some deployments can serve only trailing periods. A response
    // containing only unrelated dates is also a miss.
    if(data?.prices?.length!==0&&!rows.some(([t])=>t>=gap.from-HOUR&&t<=gap.to+HOUR)&&
        !(cache.geckoRetry>now)){
      const days=now-gap.from<=89*DAY?90:365
      const fallback=await chartPrices(id,code,{days},cache,get)
      if(Array.isArray(fallback?.prices))rows=mergeSeries(fallback.prices,rows,now,focus)
    }
  }
  if(!valid())return false
  const older=gap.from<now-365*DAY-HOUR
  if((older||!rows.length)&&own(ccSymbols,id)){
    const days=older?732:[1,7,30,90,365].find(n=>now-gap.from<=n*DAY)||365
    const extra=await compareHistory(id,code,days,cache,get)
    rows=mergeSeries(extra.filter(([time])=>time>=gap.from-2*DAY&&time<=gap.to+HOUR),rows,now,focus)
  }
  // Another task can commit a spot quote or a preset while this is in flight.
  if(!valid())return false
  const current=entry(cache,id,code)
  const detail=focus||current.focus
  const series=rows.length?mergeSeries(rows,current.series||[],Date.now(),detail):current.series||[]
  if(rows.length)store(cache,id,code,{...current,series,focus:detail,checked:Date.now()})
  const missing=historyGap(series,view.from,view.to,now)
  if(missing&&!(cache.geckoRetry>Date.now())&&!(own(ccSymbols,id)&&cache.compareRetry>Date.now())){
    // Suppress only the failed view. The extra prefetch margin was never
    // evidence that other periods had no data. A 429 is not an empty reply.
    attempts.set(key,{from:gap.from,to:gap.to,fine,until:Date.now()+MIN})
    if(attempts.size>MAX_ENTRIES)attempts.delete(attempts.keys().next().value)
  }else attempts.delete(key)
  return !missing
}

// CoinGecko uses 5-minute, hourly or daily sampling based on the requested span.
// Cache coverage separately so a daily chart never blocks loading intraday detail.
export async function refreshHistory(asset, currency, cache, get, days = 30, force = false, basket = false) {
  const id = canonicalId(asset?.coingecko)
  const code = fiat(currency)
  if (!id || !code) return 0
  const span = [1, 7, 30, 90, 365].find(n => n >= days) || 365
  const cached = entry(cache, id, code)
  const history = cached.history || {}
  const compatible = span === 1 || span === 365 ? [span] : [7, 30, 90].filter(n => n >= span)
  const since = Math.max(...compatible.map(n => history[n] || 0))
  const elapsed = Date.now() - since
  const ttl = span === 1 ? 5 * MIN : span === 365 ? 6 * HOUR : 30 * MIN
  // Older builds recorded success even for a spot-only or truncated reply.
  // Never use that timestamp alone as proof that the full range is cached.
  const samples = cached.series || []
  function coversStart(points,at) {
    const start=periodStart(span,at), i=bound(points,start)
    const tolerance=startTolerance(at-start)
    return i>0&&start-points[i-1][0]<=tolerance ||
      i<points.length&&points[i][0]-start<=tolerance
  }
  const covered = samples.length > 1 && coversStart(samples,since) && coversStart(samples,Date.now()) &&
    samples[samples.length - 1][0] >= since - Math.min(span * DAY * .08, 1.5 * DAY)
  const lastTry = Date.now() - cached.shortReply?.[span]
  if (!force && (elapsed >= 0 && elapsed < ttl && covered || lastTry >= 0 && lastTry < MIN)) {
    return samples.length > 1 ? 1 : 0
  }
  const gap = covered && !force && elapsed > 0 ? Math.ceil((elapsed + MIN) / DAY) : span
  // On a portfolio, one week, one month and three months can share a
  // single hourly download per ID. Still request intraday samples for 1d.
  const wide=basket&&gap>=span&&[7,30,90].includes(span)
  // Three calendar months may exceed 90 days. If the hourly page is
  // already fresh, only fetch the daily page that covers the earlier days.
  const needDaily=wide&&span===90&&elapsed>=0&&elapsed<ttl&&
    periodStart(span,since)<since-90*DAY&&samples[0]?.[0]<=since-90*DAY+HOUR
  const windowDays = needDaily?365:wide?90:Math.min(span, gap)
  let focus=cached.focus
  async function gecko(n) {
    const response = await chartPrices(id,code,{days:n},cache,get)
    const at=Date.now()
    if(basket&&n===90&&response?.prices?.length)focus={from:at-90*DAY,to:at}
    return mergeSeries([], Array.isArray(response?.prices) ? response.prices : [], at,focus)
  }
  let rows = await gecko(windowDays)
  // Some successful responses contain only today's readings. Keep intraday
  // samples, but retry once with a padded window, never beyond the API year.
  const needsStart=()=>!coversStart(rows,Date.now())&&!coversStart(samples,Date.now())
  const anchor=Date.now(),start=periodStart(span,anchor)
  const hasReference=points=>{
    const i=bound(points,start,true)-1
    return i>=0&&start-points[i][0]<=startTolerance(anchor-start)
  }
  if (rows.length && windowDays<365 && span<365 && !hasReference(rows) && !hasReference(samples)&&
      (!wide||span===90&&needsStart())) {
    const extraDays=Math.ceil((anchor-start)/DAY)+1
    const padding=basket&&span===1?90:wide?365:Math.max(span+1,extraDays)
    rows=mergeSeries(await gecko(padding),rows,Date.now(),focus)
  }
  if (!rows.length || needsStart()) {
    const extra=await compareHistory(id,code,rows.length?span:windowDays,cache,get)
    rows = mergeSeries(extra, rows, Date.now(),focus)
  }
  if (!rows.length) return 0
  const now = Date.now()
  // Re-read the item after the network await so a parallel spot refresh survives.
  const previous = entry(cache, id, code)
  if(focus===cached.focus)focus=previous.focus
  const series = mergeSeries(previous.series, rows, now, focus)
  const complete = series.length>1 && coversStart(series,now) &&
    series[series.length-1][0]>=now-Math.min(span*DAY*.08,1.5*DAY)
  const saved={...previous.history}, shortReply={...previous.shortReply}
  if(complete){
    saved[span]=now
    delete shortReply[span]
    if(wide&&rows[0][0]<=now-90*DAY+HOUR)saved[90]=now
    if(wide&&rows[0][0]<=now-364*DAY)saved[365]=now
  }
  else{
    delete saved[span]
    if(cache.geckoRetry>now)delete shortReply[span]
    else shortReply[span]=now
  }
  store(cache,id,code,{...previous,series,focus,checked:now,history:saved,shortReply})
  return 1
}

// Import a completely local market history without touching the transport.
// Stage validation for every ID before modifying any existing chart.
export function mergePriceFile(rawText, cache) {
  const invalid = () => new Error(uiText('行情格式錯誤，請使用包含 currency 和 prices 的 JSON 檔案'))
  if (typeof rawText !== 'string') throw invalid()
  if (rawText.length > 12 * 1024 * 1024) throw new Error(uiText('行情檔案過大，請分批匯入'))
  let file
  try { file = JSON.parse(rawText.replace(/^\uFEFF/, '')) }
  catch { throw invalid() }
  const code = fiat(file?.currency)
  if (!code || !file.prices || typeof file.prices !== 'object' || Array.isArray(file.prices)) throw invalid()
  const items = Object.entries(file.prices)
  if (!items.length) throw new Error(uiText('行情檔案沒有價格資料'))
  if (items.length > MAX_ENTRIES) throw new Error(uiText('每次最多匯入 128 種資產'))
  const now = Date.now()
  const staged = new Map()
  let total = 0
  for (const [key, rows] of items) {
    const id = canonicalId(key)
    if (!id || staged.has(id)) throw new Error(uiText('行情檔案包含無效或重複的 CoinGecko 代號'))
    if (!Array.isArray(rows) || !rows.length) throw invalid()
    total += rows.length
    if (total > 200_000) throw new Error(uiText('每次最多匯入 20 萬筆價格'))
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 2 || !positive(row[1])) {
        throw new Error(uiText('每筆行情需為 [毫秒時間戳記, 正數價格]'))
      }
      if (!Number.isSafeInteger(row[0]) || row[0] < now - retention * DAY || row[0] > now + 5 * MIN) {
        throw new Error(uiText('請使用最近 732 天的 Unix 毫秒時間戳記'))
      }
    }
    const previous = entry(cache, id, code)
    const series = mergeSeries(previous.series, rows, now, previous.focus)
    const update = {...previous, series, checked:now}
    if (rows.some(([time]) => time >= previous.time)) {
      // Replacing the most recent observation invalidates the old daily change.
      update.change = null
      delete update.spotChecked
    }
    staged.set(id, update)
  }
  for (const [id, item] of staged) {
    store(cache,id,code,item)
    for(const [key,spot] of Object.entries(cache.spots||{})){
      if(spot.coingecko===id&&spot.currency===code&&item.series.at(-1)?.[0]>=(spot.observedAt??spot.fetchedAt)){
        delete cache.spots[key]
        if(cache.spotErrors)delete cache.spotErrors[key]
      }
    }
  }
  return staged.size
}
