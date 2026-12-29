import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseDocument } from '../app/src/main/assets/vendor/yaml.js'
import { editConfig, editToken, parseConfig, upsertPortfolio, portableConfig } from '../app/src/main/assets/config.js'

const sample = readFileSync(new URL('./fixtures/config.sample.yaml', import.meta.url), 'utf8')

test('0.9.0 sample keeps both portfolio blocks and both token forms', () => {
  const cfg = parseConfig(sample)
  assert.equal(Object.keys(cfg.solana.tokens).length, 5)
  const [a, b] = cfg.solana.portfolios
  assert.equal(a.name, 'US Tech Basket')
  assert.equal(b.name, 'US Tech Basket2')
  assert.equal(a.tokens.MINT_ADDR_AAPLx.target_pct, 60)
  assert.equal(a.tokens.MINT_ADDR_NVDAx.coingecko, 'nvidia-xstock')
  assert.equal(b.tokens.MINT_ADDR_ASMLx.coingecko, 'asml-xstock')
  assert.equal(cfg.solana.tokens.MINT_ADDR_NVDAx.coingecko, 'nvdax')
  assert.equal(cfg.solana.tokens.MINT_ADDR_INTCx.manual_cost.amount, 25000)
  assert.equal(cfg.solana.tokens.MINT_ADDR_ASMLx.hide_cost_pnl, true)
  assert.equal(cfg.solana.tokens.MINT_ADDR_TSLAx.exclude_from_subtotal_and_total, true)
  assert.equal(cfg.secret.owners[0].permit_file, 'permit.json')
  assert.equal(cfg.price.sources[1].api_key_env, 'CRYPTOCOMPARE_API_KEY')
  assert.deepEqual(cfg.fiat, ['USD', 'EUR', 'TWD'])
  assert.equal(editConfig(sample, []), sample)
  assert.equal(editConfig(sample, [{path: ['solana','addresses'],value:cfg.solana.addresses}]), sample)
})

test('scalar editing preserves BOM, line endings, comments, unknown keys and original CLI fields', () => {
  const raw = '\ufeff' + (sample + 'extra: {version: 1.12345678901234567890123}\n').replaceAll('\n','\r\n')
  const updated = editConfig(raw, [
    {path:['solana','addresses',0], value:'Address #1'},
    {path:['include_spl'], value:false},
    {path:['sei','addresses',0],value:'sei1example'}
  ])
  assert.equal(updated, raw.replace('你的SOL地址1','Address #1')
    .replace('include_spl: true', 'include_spl: false').replace('sei1xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'sei1example'))
})

test('structural edits round-trip every unrelated setting including repeated portfolio keys', () => {
  const raw = sample + 'extra: {precision: 1.12345678901234567890123}\n'
  const cfg = parseConfig(raw)
  const mod = editConfig(raw, [
    {path:['solana','addresses',0],remove:true},
    {path:['solana','addresses',1],value:'third'},
    {path:['arbitrum','addresses'],value:[]},
    {path:['solana','tokens','NEW'],value:{symbol:'TEST',coingecko:'test'}},
    {path:['ethereum','endpoint'],remove:true},
    {path:['fiat'],value:['TWD','USD']}
  ])
  cfg.solana.addresses = ['你的SOL地址2','third']
  cfg.arbitrum.addresses = []
  cfg.solana.tokens.NEW = {symbol:'TEST',coingecko:'test'}
  assert.equal(cfg.ux,undefined)
  delete cfg.ethereum.endpoint
  cfg.fiat = ['TWD','USD']
  assert.deepEqual(parseConfig(mod), cfg)
  assert.equal(mod.match(/^  portfolio:/gm).length, 2)
  assert.match(mod, /# Solana token rule/)
  assert.match(mod, /1\.12345678901234567890123/)
  assert.doesNotMatch(mod, /portfolios:/)
})

test('nested portfolios, repeated name/tokens, sequence portfolios and legacy exclusion', () => {
  const cfg = parseConfig(`
solana:
  tokens:
    aaa: &a {symbol: AAAx, coingecko: aaa-xstock, exclude_from_chain_summary: true}
    portfolio:
      # from an older CLI template
      name: Nested
      tokens:
        - aaa: *a
      name: Empty
      tokens:
  portfolio:
    - name: One
      tokens: {aaa: *a}
    - name: Two
      tokens: []
  portfolio:
    name: Last
    tokens: {}
`)
  assert.deepEqual(cfg.solana.portfolios.map(p=>p.name), ['One','Two','Last','Nested','Empty'])
  assert.equal(cfg.solana.portfolios[3].tokens.aaa.exclude_from_pnl, true)
  assert.equal(cfg.solana.tokens.aaa.exclude_from_pnl, true)
  assert.deepEqual(cfg.solana.portfolios[4].tokens, {})
  assert.equal(cfg.solana.portfolio, undefined)
  assert.equal(cfg.solana.tokens.portfolio, undefined)
  assert.equal(cfg.include_spl, false)
  assert.equal(cfg.include_sol_stake, false)
})

test('token changes target only the requested chain or portfolio, including list-style members', () => {
  const cfg = parseConfig(sample)
  const key = 'MINT_ADDR_INTCx'
  const member = {chain:'solana',group:1,previous:key,mint:key}
  assert.equal(editToken(sample, member), sample)
  const changes = {target_pct:25,exclude_from_pnl:true,manual_cost:{amount:87.5,currency:'USD'}}
  const updated = editToken(sample, {...member,changes})
  Object.assign(cfg.solana.portfolios[1].tokens[key], changes)
  assert.deepEqual(parseConfig(updated), cfg)
  assert.equal(updated.match(/^  portfolio:/gm).length, 2)
  assert.match(updated, /# Solana token rule/)
  const removed = editToken(updated, {...member,remove:true})
  delete cfg.solana.portfolios[1].tokens[key]
  assert.deepEqual(parseConfig(removed), cfg)
  const cleared = editToken(removed, {chain:'solana',previous:key,mint:key,changes:{manual_cost:null}})
  delete cfg.solana.tokens[key].manual_cost
  assert.deepEqual(parseConfig(cleared), cfg)
})

test('correcting a mint preserves legacy flags, unknown fields, comments and other groups', () => {
  const raw = `solana:
  tokens:
    portfolio:
      name: A
      tokens: {old: {symbol: A, coingecko: a}}
      name: B
      tokens:
        old:
          symbol: B
          coingecko: b
          exclude_from_chain_summary: true
          manual_cost: {amount: 1.25, currency: USD, note: keep}
          custom: 1.1234567890123456789 # retained
`
  const updated = editToken(raw, {chain:'solana',group:1,previous:'old',mint:'new',changes:{
    exclude_from_pnl:false,manual_cost:{amount:30,currency:'TWD'}
  }})
  const [a,b] = parseConfig(updated).solana.portfolios
  assert.deepEqual(a.tokens,{old:{symbol:'A',coingecko:'a'}})
  assert.deepEqual(b.tokens.new.manual_cost,{amount:30,currency:'TWD',note:'keep'})
  assert.equal(b.tokens.old,undefined)
  assert.equal(b.tokens.new.exclude_from_pnl,false)
  assert.match(updated,/exclude_from_chain_summary: false/)
  assert.match(updated,/1\.1234567890123456789 # retained/)
})

test('add and remove chain rules, including Cosmos pegs and EVM contract case checks', () => {
  const contract = '0x'+'aB'.repeat(20)
  const add = {chain:'ethereum',mint:contract,changes:{symbol:'USD',coingecko:'usd-coin',decimals:6}}
  const raw = editToken('{}',add)
  assert.deepEqual(parseConfig(raw).ethereum.tokens,{[contract]:add.changes})
  assert.throws(()=>editToken(raw,{...add,mint:contract.toUpperCase()}))
  const both = editToken(raw,{...add,chain:'arbitrum'})
  const peg = {symbol:'stTIA',peg:{base:'TIA',ratio:1.25}}
  const updated = editToken(both,{chain:'tia',mint:'stTIA',changes:peg})
  assert.deepEqual(parseConfig(updated).tia.tokens.stTIA,peg)
  const removed = parseConfig(editToken(updated,{chain:'ethereum',previous:contract,remove:true}))
  assert.deepEqual(removed.ethereum.tokens,{})
  assert.deepEqual(removed.arbitrum.tokens,{[contract]:add.changes})
})

test('token editor rejects unsafe identifiers, shared YAML nodes and invalid destinations', () => {
  const raw = 'solana: {tokens: {A: &shared {symbol: A, coingecko: a}, B: *shared}}'
  const add = {chain:'solana',mint:'C',changes:{symbol:'C',coingecko:'c'}}
  for (const mint of ['__proto__','constructor','@native','portfolio','','A','x y'])
    assert.throws(()=>editToken(raw,{...add,mint}))
  for (const previous of ['A','B','missing'])
    assert.throws(()=>editToken(raw,{...add,previous}))
  for (const options of [{chain:'secret'},{group:9},{remove:true},{changes:{coingecko:null}}])
    assert.throws(()=>editToken(raw,{...add,...options}))
})

test('Ethereum address, contract and all-digit base58 mint never become JS numbers', () => {
  const eth = '0xA0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
  const sol = '1'.repeat(32)
  const raw = `ethereum:
  addresses: [${eth}]
  tokens:
    ${eth}: {symbol: USDC, coingecko: usd-coin, decimals: 6}
solana:
  addresses: [${sol}]
  tokens:
    ${sol}: {symbol: SOL, coingecko: solana}
`
  const changed = editConfig(raw, [{path:['fiat'],value:['USD']}])
  for (const input of [raw,changed]) {
    const cfg = parseConfig(input)
    assert.deepEqual(cfg.ethereum.addresses, [eth])
    assert.equal(cfg.ethereum.tokens[eth].decimals, 6)
    assert.deepEqual(cfg.solana.addresses, [sol])
    assert.equal(cfg.solana.tokens[sol].symbol,'SOL')
  }
})

test('supports empty profiles, new sections and safely quoted text', () => {
  const value = 'first # wallet\nsolana: {addresses: [forged]}'
  const cfg = parseConfig(editConfig('{}',[
    {path:['tia','addresses',0],value:'celestia1demo'},
    {path:['solana','addresses'],value:[value]},
    {path:['osmosis','addresses',0],value:'osmo1demo'}
  ]))
  assert.deepEqual(cfg.tia.addresses,['celestia1demo'])
  assert.deepEqual(cfg.solana.addresses,[value])
  assert.deepEqual(cfg.osmosis.addresses,['osmo1demo'])
  assert.deepEqual(parseConfig('fiat: [TWD]').solana,{addresses:[],tokens:{},portfolios:[]})
})

test('rejects malformed documents without including wallet contents in errors', () => {
  const cases = [
    '', '---', 'bad: [', 'foo: bar', 'solana: {}\n---\nsolana: {}',
    'solana: {addresses: secretVALUE}', 'solana: {}\nsolana: {}',
    'solana: {portfolio: {name: X, tokens: {A: {symbol: A}}}}',
    'solana: {tokens: {foo: {symbol: AAA, coingecko: aaa, manual_cost: {amount: .nan}}}}',
    'ethereum: {tokens: {abc: {symbol: AAA, coingecko: aaa, decimals: -1}}}',
    'include_sol_stake: "true"', 'price: {sources: [{}]}',
    'sol: {tok_agg: {}}\ntia: {}', 'fiat: [USD, ]\nsolana: &a {tokens: *a}',
    'solana: {__proto__: {polluted: true}}', 'solana: !!js/function secretVALUE',
    'solana: {addresses: [secretVALUE,}', 'solana: {addresses: [*bad]}',
    'solana: {tokens: {constructor: {prototype: {polluted: true}}}}'
  ]
  for (const raw of cases) {
    assert.throws(() => parseConfig(raw), e=> /[\u4e00-\u9fff]/.test(e.message) && !e.message.includes('secretVALUE'), raw)
  }
  assert.equal({}.polluted,undefined)
})

test('refuses ambiguous editor targets and invalid final settings', () => {
  assert.throws(() => editConfig(sample,[{path:['solana','portfolio','name'],value:'ambiguous'}]))
  assert.throws(() => editConfig(sample,[{path:['solana','addresses'],value:[null]}]))
  assert.throws(() => editConfig(sample,[{path:['__proto__','polluted'],value:true}]))
  assert.throws(() => editConfig('solana: {addresses: &list [a]}\ntia: {addresses: *list}',[
    {path:['solana','addresses',0],value:'breach'}
  ]))
  assert.equal({}.polluted,undefined)
})

test('inactive sections round-trip as opaque extensions', () => {
  const raw = 'solana: {}\nnamada: inactive\nsecret: {owners: legacy}\n'
  const edited = editConfig(raw,[{path:['solana','addresses',0],value:'test'}])
  assert.equal(parseConfig(edited).namada,'inactive')
  assert.deepEqual(parseConfig(edited).secret,{owners:'legacy'})
})

test('a blank optional endpoint with a comment can be filled or removed', () => {
  const raw = 'solana:\n  endpoint: # local choice\n  addresses: [one]\n'
  const path = ['solana','endpoint']
  const value = 'https://rpc.example'
  const edited = editConfig(raw, [{path,value}])
  assert.match(edited, /local choice/)
  assert.equal(parseConfig(edited).solana.endpoint,value)
  assert.equal(parseConfig(editConfig(edited,[{path,remove:true}])).solana.endpoint,undefined)
})

const aapl = {symbol:'AAPLx',coingecko:'apple-xstock'}
const nvda = {symbol:'NVDAx',coingecko:'nvidia-xstock'}
const legacy = `solana:
  addresses: [one]
  tokens:
    a: {symbol: AAPLx, coingecko: aaplx}
    portfolio:
      name: Nested
      category: growth
      tokens:
        - b: {symbol: NVDAx, coingecko: nvdax, target_pct: 50, exclude_from_chain_summary: true}
      name: Nested again
      tokens:
        - a: {symbol: AAPLx, coingecko: aaplx}
  portfolio:
    - name: Top
      tokens: {}
  # keep this heading
  portfolio:
    name: Another
    tokens:
      a: # special case
        symbol: AAPLx
        coingecko: apple-xstock
        target_pct: 80
        manual_cost: {amount: 100, currency: TWD}
        hide_cost_pnl: true
        custom: {note: retained}
      b: {symbol: NVDAx, coingecko: nvidia-xstock}
`

test('portable export consolidates repeated keys, comments and repeated names without changing normalized values', () => {
  for (const raw of [sample,legacy]) {
    const out = portableConfig(raw)
    assert.deepEqual(parseDocument(out,{uniqueKeys:true}).errors,[])
    assert.deepEqual(parseConfig(out),parseConfig(raw))
    assert.equal(out.match(/^ +portfolio:/gm).length,1)
    assert.match(out,/^  portfolio:\n    - name:/m)
    assert.equal(portableConfig(out),out)
    assert.doesNotMatch(out,/portfolios:/)
  }
  assert.match(portableConfig(sample),/# Solana token rule/)
  assert.match(portableConfig(legacy),/# keep this heading/)
  assert.equal(portableConfig('solana: {portfolio: {name: A}}'),'solana: {portfolio: {name: A}}')
})

test('portfolio creation appends after nested groups, no existing membership or rule changes', () => {
  for (const raw of ['{}','fiat: [TWD]\n',sample,legacy,'solana: {tokens: {portfolio: {name: Only}}}']) {
    const expected = parseConfig(raw)
    const tokens = {a:{...aapl,target_pct:40},b:{...nvda,target_pct:60}}
    const name = 'Portfolio: #4'
    const mod = upsertPortfolio(raw,-1,name,tokens)
    expected.solana.portfolios.push({name,tokens})
    assert.deepEqual(parseConfig(mod),expected)
    assert.equal(mod.match(/\bportfolio:/g).length,1)
    assert.equal(portableConfig(mod),mod)
  }
})

test('portfolio edit updates the selected group, clears omitted weights and preserves token settings', () => {
  const expected = parseConfig(legacy)
  const group = expected.solana.portfolios[1]
  const mod = upsertPortfolio(legacy,1,'Edited',{a:aapl,c:nvda})
  group.name = 'Edited'
  delete group.tokens.a.target_pct
  delete group.tokens.b
  group.tokens.c = nvda
  assert.deepEqual(parseConfig(mod),expected)
  assert.match(mod,/special case/)
  assert.match(mod,/keep this heading/)
  assert.match(mod,/exclude_from_chain_summary/)
})

test('editing a nested token list preserves group extensions, legacy flags and its list form', () => {
  const expected = parseConfig(legacy)
  const group = expected.solana.portfolios[2]
  group.name = '更名'
  Object.assign(group.tokens.b,nvda,{target_pct:0})
  group.tokens.a = aapl
  const mod = upsertPortfolio(legacy,2,group.name,group.tokens)
  assert.deepEqual(parseConfig(mod),expected)
  assert.match(mod,/exclude_from_chain_summary: true/)
  assert.match(mod,/- b: /)
  assert.match(mod,/category: growth/)
})

test('edit a single original group, append to a valid YAML sequence, leave unknown fields untouched', () => {
  const input = 'solana: {portfolio: {name: original, other: retained}}\n'
  const mod = upsertPortfolio(input,0,'changed',{a:aapl})
  const mod2 = upsertPortfolio(mod,-1,'next',{b:nvda})
  const mod3 = upsertPortfolio(mod2,1,'last',{})
  assert.deepEqual(parseConfig(mod3).solana.portfolios,[
    {name:'changed',tokens:{a:aapl},other:'retained'},
    {name:'last',tokens:{}}
  ])
})

test('portfolio editor refuses invalid rules, bad indices, prototype keys and shared anchors', () => {
  const shared = 'solana:\n  tokens: {a: &a {symbol: A, coingecko: x}}\n  portfolio: {name: test, tokens: {a: *a}}\n'
  assert.equal(portableConfig(shared),shared)
  assert.throws(()=>upsertPortfolio(shared,0,'x',{a:aapl}),/原文/)
  assert.throws(()=>upsertPortfolio(legacy,4,'missing',{}),/找不到/)
  assert.throws(()=>upsertPortfolio(legacy,1,' ',{}),/名稱/)
  assert.throws(()=>upsertPortfolio(legacy,1,'x',{a:{symbol:'A'}}),/coingecko/)
  assert.throws(()=>upsertPortfolio(legacy,1,'x',{a:{...aapl,target_pct:'5%'}}),/target_pct/)
  assert.throws(()=>upsertPortfolio(legacy,1,'x',{['__proto__']:aapl}))
  assert.throws(()=>portableConfig(shared+'  portfolio: {name: other}\n'),/原文/)
})

test('retired-only wallets still open and keep their source when adding a monitored chain',()=>{
  const raw='ux: {addresses: [umee1old]} # legacy\ncustom: old\n'
  assert.equal(parseConfig(raw).ux,undefined)
  const endpoint='wss://events.test/websocket?project=my-wallet'
  const edit=editConfig(raw,[{path:['tia','wss_endpoint'],value:endpoint}])
  assert(edit.startsWith(raw))
  assert.equal(parseConfig(edit).tia.wss_endpoint,endpoint)
  assert.equal(parseConfig(edit).ux,undefined)
  assert.throws(()=>parseConfig('sei: {wss_endpoint: 1}'),/wss_endpoint/)
})
