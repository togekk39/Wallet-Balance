import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {buildPortfolio, unheldChange} from '../app/src/main/assets/portfolio.js'
import {parseConfig} from '../app/src/main/assets/config.js'

const NOW = Date.UTC(2026, 4, 15)
const HOUR = 3600_000
const t = h => NOW + HOUR * h
const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const usdt = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'
const a = {symbol: 'NVDAx', coingecko: 'nvidia-xstock'}
test('an unconfigured stock receipt is searchable without inferring a current position or a quote grant',()=>{
  const ge='XsfsBjSZoXXKJsxoSt8TyLYsjhBAKFaDPZTCQbFRirP'
  const rows=[{owner:'owner',signature:'fill',time:t(-1),deltas:{[ge]:0.05307875,[usdc]:-19.2138,irrelevant:3}}]
  const model=buildPortfolio({solana:{addresses:['owner']}},{solana:{'@native':0}},rows,a=>{
    assert.notEqual(a.mint,ge)
  },'USD',NOW)
  const stock=model.assets.find(a=>a.mint===ge)
  assert.equal(stock.symbol,'GEx')
  assert.equal(stock.hasMovements,true)
  assert.equal(stock.qty,0)
  assert.equal(stock.stock,true)
  assert.equal(stock.quoteApproved,false)
  assert(!model.assets.some(a=>a.mint==='irrelevant'))
})
const b = {symbol: 'AAPLx', coingecko: 'apple-xstock'}
const quotes = (prices) => (asset, currency) => {
  const q = prices[asset.coingecko]?.[currency]
  if (q == null) return {}
  return typeof q === 'number' ? {price: q, time: NOW} : q
}
const basket = (tokens, defaults = {}) => ({
  solana: {tokens: defaults, portfolios: [{name: '科技', tokens}]}
})
const tx = (h, deltas, owner = 'owner', signature = 'sig' + h) => ({owner, signature, time:t(h), deltas})
const model = (tokens, holdings, rows, prices, currency = 'USD') =>
  buildPortfolio(basket(tokens), {solana:holdings}, rows, quotes(prices), currency, NOW)
const usd = price => ({USD:price})
const prices = {[a.coingecko]: usd(50), [b.coingecko]: usd(30)}
const asset = (portfolio, mint) => portfolio.assets.find(x => x.mint === mint)

test('CLI sample keeps both portfolios, inherits cost and flags, and prices native coins once', () => {
  const cfg = parseConfig(readFileSync(new URL('./fixtures/config.sample.yaml', import.meta.url), 'utf8'))
  const holdings = {solana: {MINT_ADDR_INTCx: 2, MINT_ADDR_NVDAx: 4, MINT_ADDR_TSLAx: 10, MINT_ADDR_AAPLx: 10},
    tia: {'@native': 1}}
  const market = {'intel-xstock': {TWD:15000}, 'nvidia-xstock': {TWD:2000},
    'tesla-xstock': {TWD:150000}, 'apple-xstock': {TWD:1200}, celestia:{TWD:50}}
  const {portfolios, total} = buildPortfolio(cfg, holdings, [], quotes(market), 'TWD', NOW)
  assert.deepEqual(portfolios.map(p => p.name), ['US Tech Basket', 'US Tech Basket2'])
  assert.deepEqual([...new Set(total.assets.map(a => a.chain))].sort(),
    ['arbitrum', 'ethereum', 'osmosis', 'sei', 'solana', 'tia'])
  assert.equal(total.assets.filter(a => a.chain === 'tia').length, 1)
  assert.equal(asset(total, 'MINT_ADDR_NVDAx').stock, true)
  assert.equal(asset(total, 'MINT_ADDR_ASMLx').hideCost, true)
  assert.equal(portfolios[0].score, 10)
  assert.equal(asset(portfolios[0], 'MINT_ADDR_NVDAx').actual_pct, 40)
  assert.equal(asset(portfolios[0], 'MINT_ADDR_TSLAx').actual_pct, null)
  assert.equal(portfolios[0].value, 20000)
  assert.equal(portfolios[1].cost, 25000)
  assert.equal(portfolios[1].pnl, 5000)
  assert.equal(total.value, 50050)
  assert.equal(total.partial, true)
  assert.equal(total.costPartial, true)
})

test('missing chains and unconfigured mints remain unknown, never used in price requests', () => {
  const cfg = basket({A: a})
  const query = (q, c) => {
    assert.ok([a.coingecko, 'solana'].includes(q.coingecko))
    return quotes(prices)(q, c)
  }
  const absent = buildPortfolio(cfg, {}, [], query, 'USD', NOW)
  assert.equal(absent.total.value, null)
  assert.equal(asset(absent, 'A').qty, null)
  assert.equal(asset(absent, 'A').price, 50)
  assert.deepEqual(asset(absent, 'A').valueSeries, [])
  const unknown = buildPortfolio(cfg, {solana: {unmapped: 10}}, [], query, 'USD', NOW)
  assert.equal(unknown.total.value, null)
  assert.equal(asset(unknown, 'A').qty, 0)
  assert.equal(asset(unknown, 'unmapped').value, null)
  assert.equal(asset(unknown, 'unmapped').coingecko, null)
  assert.equal(unknown.portfolios[0].value, 0)
  assert.equal(unknown.total.partial, true)
  assert.equal(unknown.total.historyMode, 'none')
})

test('reverse transaction deltas, owner deduplication and weighted-average basis through partial sales', () => {
  const buy = tx(-3, {A: 2, [usdc]: -30})
  const rows = [tx(-1, {A: -1, [usdc]: 40}), buy, tx(-2, {A: 1, [usdt]: -30}), buy,
    tx(-0.5, {A: -1}), tx(-0.5, {A: 1}, 'second')]
  const market = {[a.coingecko]: usd({series: [[t(-4), 10], [t(-3), 15], [t(-2), 30], [t(-1), 40]],
    time: NOW, price: 50})}
  const {total} = model({A:a}, {A:2}, rows, market)
  assert.equal(total.cost, 40)
  assert.equal(total.pnl, 60)
  assert.equal(asset(total, 'A').costSource, 'trades')
  assert.equal(total.historyMode, 'trades')
  assert.deepEqual(total.valueSeries, [[t(-4), 0], [t(-3), 30], [t(-2), 90], [t(-1), 80], [NOW, 100]])
  assert.deepEqual(asset(total, 'A').qtySeries.map(x=>x[1]), [0, 2, 3, 2, 2])
})

test('unknown opening balance, ambiguous swaps, and transfers have no invented basis', () => {
  for (const deltas of [{A:1, [usdc]:-30}, {A:2}, {A:2, B:1, [usdc]:-70}]) {
    const {total} = model({A:a}, {A:2}, [tx(-2, deltas)], prices)
    assert.equal(total.cost, null)
    assert.equal(total.pnl, null)
    assert.equal(total.costPartial, true)
  }
  const {total} = model({A:a}, {A:2}, [tx(-3,{A:-5}), tx(-2,{A:2, [usdc]:-70})], prices)
  assert.equal(total.cost, 70, 'after exiting a position the new lot has a known basis')
})

test('manual costs win, hidden details still aggregate, exclusion flags affect only requested sums', () => {
  const rule = (base, amount, flags) => ({...base, manual_cost:{amount, currency:'USD'}, ...flags})
  const cfg = basket({
    A: rule(a, 10, {exclude_from_chain_summary:true}),
    B: rule(b, 40, {hide_cost_pnl:true}),
    C: rule(a, 10000, {exclude_from_subtotal_and_total:true})
  })
  const {total} = buildPortfolio(cfg, {solana:{A:1,B:2,C:1}}, [tx(-2,{A:1,[usdc]:-20})],
    quotes({[a.coingecko]:usd({price:50,time:NOW,change:25}), [b.coingecko]:usd({price:30,time:NOW,change:20})}),
    'USD', NOW)
  assert.equal(total.value, 110)
  assert.equal(total.cost, 50)
  assert.equal(total.pnl, 20)
  assert.equal(total.dayPnl, 10)
  assert.equal(total.change, 20)
  assert.equal(asset(total, 'A').costSource, 'manual')
  assert.equal(asset(total, 'A').pnl, 40)
  assert.equal(asset(total, 'B').cost, null)
  assert.equal(asset(total, 'B').pnl, null)
  assert.equal(asset(total, 'C').value, 50)
  assert.equal(asset(total, 'C').excluded, true)
})

test('fiat conversion uses shared quotes and missing FX never becomes zero', () => {
  const tokens = {A: {...a, manual_cost:{amount:2000,currency:'TWD'}}}
  const market = {[a.coingecko]: {USD:100,TWD:3200}}
  assert.equal(model(tokens,{A:2},[],market).total.cost, 62.5)
  assert.equal(model(tokens,{A:2},[],prices).total.cost, null)
  const {total} = model({A:a}, {A:2}, [tx(-2,{A:2, [usdc]:-70})], market, 'TWD')
  assert.equal(total.cost, 2240)
})

test('stock wrappers retain separate price histories and combine once in allocation score', () => {
  const c = {symbol:'NVDAon',coingecko:'nvidia-ondo-tokenized-stock'}
  const tokens = {A: {...a,target_pct:60}, C: {...c,target_pct:60}, B: {...b,target_pct:40}}
  const {portfolios:[group]} = model(tokens, {A:1,C:1,B:1}, [], {...prices, [c.coingecko]:usd(20)})
  assert.equal(group.assets.length, 3)
  assert.equal(group.allocations.length, 2)
  assert.deepEqual(group.allocations[0].ids.sort(), ['solana:A','solana:C'])
  assert.equal(group.allocations[0].symbol, 'NVDA')
  assert.equal(group.allocations[0].actual_pct, 70)
  assert.equal(group.score, 9)
  tokens.C.target_pct = 40
  const mixed = model(tokens, {A:1,C:1,B:1}, [], {...prices, [c.coingecko]:usd(20)}).portfolios[0]
  assert.equal(mixed.score, null)
  assert.equal(mixed.targetConflict, true)
})

test('portfolio aggregation aligns observations without looking ahead or reusing stale prices', () => {
  const market = {
    [a.coingecko]:usd({series:[[t(-100),1],[t(-60),10],[t(-2),10],[NOW,15]]}),
    [b.coingecko]:usd({series:[[t(-99),5],[t(-1),6],[NOW,7]]})
  }
  const p = model({A:a,B:b},{A:1,B:2},[],market)
  assert.deepEqual(p.total.valueSeries, [[t(-99),11],[t(-1),22],[NOW,29]])
  assert.equal(p.total.historyMode, 'current')
  const mixed = model({A:a,B:b},{A:1,B:2},[tx(-1.5,{A:1})],market)
  assert.equal(mixed.total.historyMode, 'mixed')
  assert.deepEqual(mixed.total.valueSeries, [[t(-99),10],[t(-1),22],[NOW,29]])
})

test('inconsistent older deltas cannot create negative holdings or fake returns', () => {
  const p = model({A:a},{A:1},[tx(-2,{A:3,[usdc]:-100})],
    {[a.coingecko]:usd({series:[[t(-3),50],[t(-1),40],[NOW,60]]})})
  assert.deepEqual(p.total.valueSeries, [[t(-1),40],[NOW,60]])
  assert.equal(p.total.cost,null)
  assert.equal(p.total.historyPartial,true)
})

test('Cosmos pegged assets use underlying ID and ratio across price history', () => {
  const p = buildPortfolio({tia:{tokens:{utia:{symbol:'TIA'},st:{symbol:'stTIA',peg:{base:'TIA',ratio:1.2}}}}},
    {tia:{'@native': 3, st: 1}}, [], quotes({celestia:usd({series:[[t(-2),5],[NOW,10]]})}), 'USD', NOW)
  assert.equal(p.assets.length, 2)
  assert.equal(asset(p, 'st').price,12)
  assert.equal(asset(p, 'st').coingecko,'celestia')
  assert.deepEqual(p.total.valueSeries, [[t(-2),21],[NOW,42]])
})

test('two named baskets can share a mint without doubling the overall wallet or overwriting targets', () => {
  const cfg = {solana: {portfolios: [basket({A:{...a,target_pct:100}}).solana.portfolios[0],
    {name:'第二組', tokens:{A:{...a,target_pct:20},B:{...b,target_pct:80}}}]}}
  const p = buildPortfolio(cfg,{solana:{A:1,B:1}},[],quotes(prices),'USD',NOW)
  assert.equal(p.total.value, 80)
  assert.equal(p.portfolios[0].value, 50)
  assert.equal(p.portfolios[0].score, 10)
  assert.equal(p.portfolios[1].value, 80)
  assert.equal(asset(p.portfolios[1], 'A').target_pct, 20)
})

test('CLI costs are a conservative last resort after manual basis and local trade evidence', () => {
  const cached = {NVDAx: {cost_usd: 30, pnl_usd: 999999}}
  const run = (cfg, rows, source=cached) =>
    asset(buildPortfolio(cfg,{solana:{A:1}},rows,quotes(prices),'USD',NOW, source), 'A')
  const cfg = basket({A:a})
  assert.equal(run(cfg, []).costSource, 'cache')
  assert.equal(run(cfg, []).cost, 30)
  assert.equal(run(cfg, [], {NVDAx: 30}).pnl, 20)
  assert.equal(run(cfg, [], {NVDAx: {cost_usd:0}}).cost, null)
  assert.equal(run(cfg, [], {NVDAx: {cost_usd:-1}}).cost, null)
  assert.equal(run(cfg, [], {NVDAx: {cost_usd:'unknown'}}).cost, null)
  assert.equal(run(basket({A:a,B:a}), []).cost, null)
  assert.equal(run(cfg, [tx(-1,{A:1,[usdc]:-10})]).cost, 10)
  const manual = basket({A:{...a, manual_cost:{amount:20,currency:'USD'}}})
  assert.equal(run(manual, [tx(-1,{A:1,[usdc]:-10})]).cost, 20)
})

test('extra keys outside CLI portfolio scope cannot change counts, price or accounting flags', () => {
  const cfg = parseConfig(`
tia:
  portfolios: { unexpected: true }
  tokens:
    utia: { symbol: TIA, coingecko: celestia, exclude_from_subtotal_and_total: true }
    second: { symbol: X, coingecko: celestia, manual_cost: { currency: 100, amount: 2 } }
unknown_extension:
  portfolios: true
  tokens: []
`)
  const model = buildPortfolio(cfg,{tia:{utia:2,second:1},unknown_extension:{'@native':1}},[],
      quotes({celestia:usd(5)}),'USD',NOW)
  assert.equal(model.portfolios.length, 0)
  assert.equal(model.total.value,15)
  assert.equal(model.total.cost,null)
})

test('a transfer cannot refresh an old price in a portfolio chart', () => {
  const market = {
    [a.coingecko]:usd({series:[[t(-50),10],[NOW,50]]}),
    [b.coingecko]:usd({series:[[t(-50),20],[t(-5),25],[NOW,30]]})
  }
  const {total} = model({A:a,B:b},{A:2,B:1},[tx(-20,{A:1})],market)
  assert.deepEqual(total.valueSeries, [[t(-50),30],[t(-20),40],[NOW,130]])
})

test('dense, offset observations retain real timestamps and the latest combined value', () => {
  const series = Array.from({length:3000},(_,i)=>[NOW-(2999-i)*15000,i+1])
  const market = {
    [a.coingecko]:usd({series}),
    [b.coingecko]:usd({series:series.map(([t,v])=>[t-1234,v*2])})
  }
  const {total} = model({A:a,B:b},{A:1,B:2},[],market)
  assert.ok(total.valueSeries.length > 1 && total.valueSeries.length < 4096)
  assert.deepEqual(total.valueSeries.at(-1), [NOW,15000])
  const stamps = new Set([...series.map(x=>x[0]),...series.map(x=>x[0]-1234)])
  assert.ok(total.valueSeries.every(([t])=>stamps.has(t)))
})

test('Token-2022 display units reconcile before the first fill, including reverse scaling and partial sales', () => {
  const rows = [tx(-3,{A:4,[usdc]:-120}), tx(-1,{A:-2,[usdc]:90})]
  const before = structuredClone(rows)
  const market = quotes({[a.coingecko]:usd({series:[[t(-4),10],[t(-2),20],[NOW,50]]})})
  for (const display of [2.1,1,2]) {
    const book = buildPortfolio(basket({A:a}),{solana:{A:display}},rows,market,'USD',NOW,{}, {},
      display === 2 ? {} : {A:2})
    const token = asset(book.total,'A')
    assert.deepEqual(token.qtySeries.map(p=>p[1]),[0,display*2,display*2,display,display])
    assert.equal(token.historyPartial,false)
    assert.equal(token.cost,60)
    assert.equal(token.pnl,display*50-60)
    for (const group of [book.total,book.portfolios[0],book.stockView.total,book.stockView.portfolios[0]]) {
      assert.deepEqual(group.valueSeries.map(p=>p[1]),[0,display*20,display*40,display*20,display*50])
      assert.equal(group.valueSeries.at(-1)[1],group.value)
    }
  }
  assert.deepEqual(rows,before)
})

test('stock charts apply each mint’s display conversion before its share ratio, even in a subset', () => {
  const X={...a,shares_per_token:2}
  const O={symbol:'NVDAon',coingecko:'nvidia-ondo-tokenized-stock',shares_per_token:.5}
  const cfg=basket({X,O})
  cfg.solana.portfolios.push({name:'Ondo',tokens:{O}})
  const rows=[tx(-2,{X:2,[usdc]:-180}),tx(-1,{O:4,[usdc]:-65})]
  const live={requested:true,get:()=>({price:100,time:NOW,series:[[t(-3),100],[NOW,100]]})}
  const book=buildPortfolio(cfg,{solana:{X:2.1,O:2}},rows,()=>({}),'USD',NOW,{},live,{X:2,O:4})
  for(const group of [book.stockView.total,book.stockView.portfolios[0]]){
    const stock=group.assets.find(a=>a.symbol==='NVDA')
    assert.deepEqual(stock.qtySeries.map(p=>p[1]),[0,4.2,5.2,5.2])
    assert.deepEqual(group.valueSeries.map(p=>p[1]),[0,420,520,520])
    assert.equal(stock.cost,245)
  }
  assert.deepEqual(book.stockView.portfolios[1].valueSeries.map(p=>p[1]),[0,100,100])
})

test('another issuer cannot cover an inconsistent scaled mint before its first reliable snapshot', () => {
  const O={symbol:'NVDAon',coingecko:'nvidia-ondo-tokenized-stock'}
  const market=quotes({[a.coingecko]:usd({series:[[t(-3),50],[t(-1),40],[NOW,60]]})})
  const book=buildPortfolio(basket({X:a,O}),{solana:{X:2.1,O:10}},[tx(-2,{X:3})],
    market,'USD',NOW,{}, {},{X:2})
  for(const entry of [asset(book.total,'X'),book.stockView.assets.find(a=>a.equity)]){
    assert.equal(entry.historyPartial,true)
    assert.deepEqual(entry.valueSeries.map(p=>p[0]),[t(-1),NOW])
    assert.deepEqual(entry.qtySeries.map(p=>p[0]),[t(-1),NOW])
  }
})

test('one share target per portfolio across issuer mints, including aliases and custom issuers', () => {
  const x = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'
  const on = 'gEGtLTPNQ7jcg25zTetkbmF7teoDLcrfTnQfmn2ondo'
  const tokens = {
    [x]: {symbol:'Custom1',coingecko:'first',target_pct:70},
    [on]: {symbol:'Custom2',coingecko:'second',shares_per_token:0.5},
    third: {symbol:'Other',coingecko:'third',stock_ticker:'nvda',issuer:'Custom',target_pct:70},
    ignored: {...a,target_pct:10,exclude_from_subtotal_and_total:true},
    ordinary: {symbol:'NVDA',coingecko:'not-a-stock',target_pct:30}
  }
  const balances = {solana:{[x]:1,[on]:2,third:1,ignored:10,ordinary:1}}
  const market = {...prices,first:usd(20),second:usd(15),third:usd(20),'not-a-stock':usd(30)}
  const compute = () => buildPortfolio(basket(tokens),balances,[],quotes(market),'USD',NOW,{}, {})
  const m = compute()
  const group = m.portfolios[0]
  assert.equal(group.assets.length,5)
  assert.equal(group.positions.length,3)
  assert.equal(group.score,10)
  const merged = group.positions.find(p=>p.issuerAssets)
  assert.equal(merged.symbol,'NVDA')
  assert.deepEqual(merged.issuerAssets.map(t=>t.instrument.issuer).sort(),['Custom','Ondo','xStocks'])
  assert.equal(merged.target_pct,70)
  assert.equal(merged.actual_pct,70)
  assert.equal(merged.value,70)
  const equity = m.stockView.portfolios[0].positions.find(p=>p.equity&&!p.excluded)
  assert.equal(equity.target_pct,70)
  assert.equal(equity.qty,3)
  assert.equal(equity.members.length,3)
  tokens[on].target_pct = 50
  const conflicting = compute()
  for(const view of [conflicting,conflicting.stockView]){
    const g = view.portfolios[0]
    const row = g.positions.find(p=>p.targetConflict)
    assert.equal(row.symbol,'NVDA')
    assert.equal(row.target_pct,null)
    assert.equal(g.targetConflict,true)
    assert.equal(g.score,null)
  }
})

test('an unpriced issuer cannot display a full allocation or create a balance score',()=>{
  const on = {symbol:'NVDAon',coingecko:'nvidia-ondo-tokenized-stock'}
  const tokens = {A:{...a,target_pct:100},C:on}
  const g = model(tokens,{A:1,C:1},[],prices).portfolios[0]
  assert.equal(g.positions.length,1)
  assert.equal(g.positions[0].value,50)
  assert.equal(g.positions[0].partial,true)
  assert.equal(g.positions[0].actual_pct,null)
  assert.equal(g.positions[0].target_pct,100)
  assert.equal(g.score,null)
  const zero = model(tokens,{A:1,C:0},[],prices).portfolios[0]
  assert.equal(zero.positions[0].partial,false)
  assert.equal(zero.positions[0].actual_pct,100)
  assert.equal(zero.score,10)
})

test('unheld portfolios show indicative changes without creating holding returns', () => {
  const market = {[a.coingecko]:usd({price:50,change:10}), [b.coingecko]:usd({price:30,change:-6})}
  const tokens = {a:{...a,target_pct:75},b:{...b,target_pct:25}}
  const empty = model(tokens, {}, [], market).portfolios[0]
  assert.equal(unheldChange(empty), 6)
  assert.equal(empty.change, null)
  assert.equal(empty.dayPnl, null)
  assert.equal(unheldChange(model({a,b}, {}, [], market).portfolios[0]), 2)
  assert.equal(unheldChange(model(tokens, {}, [], {[b.coingecko]:market[b.coingecko]}).portfolios[0]), -6)
  assert.equal(unheldChange(model(tokens, {}, [], prices).portfolios[0]), null)
  assert.equal(unheldChange(model(tokens, {a:1}, [], market).portfolios[0]), null)
  assert.equal(unheldChange(model(tokens, undefined, [], market).portfolios[0]), null)
})

test('unheld portfolios apply a stock target once across issuers in both views', () => {
  const c = {symbol:'NVDAon', coingecko:'nvidia-ondo-tokenized-stock'}
  const tokens = {A:{...a,target_pct:50}, C:{...c,target_pct:50}, B:{...b,target_pct:50}}
  const market = {
    [a.coingecko]:usd({price:110,change:10}),
    [c.coingecko]:usd({price:110,change:10}),
    [b.coingecko]:usd({price:100,change:0})
  }
  const live = {requested:true, get:ticker => ({price:100,change:ticker==='NVDA'?8:0,time:NOW,series:[]})}
  const book = buildPortfolio(basket(tokens), {solana:{}}, [], quotes(market), 'USD', NOW, {}, live)
  assert.equal(unheldChange(book.portfolios[0]), 5)
  assert.equal(unheldChange(book.stockView.portfolios[0]), 4)

  // Average the available token changes within each stock before weighting.
  const estimate = rules => unheldChange(model(rules, {}, [], market).portfolios[0])
  market[c.coingecko] = usd({price:102,change:2})
  assert.equal(estimate({A:a,C:c,B:b}), 3)
  const shared = {A:{...a,target_pct:75}, C:c, B:{...b,target_pct:25}}
  assert.equal(estimate(shared), 4.5)
  assert.equal(estimate({...shared,C:{...c,target_pct:50}}), 3)
  assert.equal(estimate({...shared,C:{...c,exclude_from_subtotal_and_total:true}}), 7.5)
  market[c.coingecko] = usd({price:102})
  assert.equal(estimate(shared), 7.5)
})

test('retired chain caches and rules never reach totals, search or the price provider',()=>{
  const raw='ux:\n  addresses: [umee1legacy]\n  tokens: {uumee: {symbol: UX}}\nsei:\n  addresses: [sei1example]\n'
  const cfg=parseConfig(raw),balances={ux:{'@native':999,uumee:42},sei:{'@native':1}}
  const model=buildPortfolio(cfg,balances,[],a=>{assert.notEqual(a.chain,'ux')},'USD',NOW)
  assert(!model.assets.some(a=>a.chain==='ux'||a.symbol==='UX'))
  assert.equal(model.assets.find(a=>a.chain==='sei').qty,1)
})
