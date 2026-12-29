import {uiText} from './language.js'
import {isXStock} from './stock-identity.js'
// The original YAML is the source of truth. Never export the normalized view:
// Rust accepts repeated portfolios and multiple equivalent token representations.
import { parseDocument, isMap, isSeq, isScalar, isAlias } from './vendor/yaml.js'

const cosmos = ['tia', 'sei', 'osmosis']
const evm = ['ethereum', 'arbitrum']
const chains = ['solana', ...cosmos, ...evm]
const known = [...chains, 'include_sol_stake', 'include_spl', 'fiat', 'price']
const unsafe = key => ['__proto__', 'prototype', 'constructor'].includes(key)
const owns = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)
const keyOf = pair => isScalar(pair.key) ? pair.key.value : pair.key
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const isText = v => typeof v === 'string' && v.trim().length > 0
const isList = v => Array.isArray(v) && v.every(isText)
class ConfigError extends Error {}
function check(ok, message) {
  if (!ok) throw new ConfigError(typeof message==='function'?message():message)
}

// Unquoted EVM addresses and all-digit base58 addresses must never become
// floating-point numbers. Retain literal precision of untouched numeric fields.
function tags(schema) {
  return schema.filter(t => t.format !== 'HEX').map(t => {
    if (!['tag:yaml.org,2002:int', 'tag:yaml.org,2002:float'].includes(t.tag)) return t
    return {
      ...t,
      resolve(s, ...args) {
        return /^\d{16,}$/.test(s) ? s : t.resolve(s, ...args)
      },
      stringify(node, ...args) {
        if (node.source && Number(node.source) === node.value) return node.source
        return t.stringify(node, ...args)
      }
    }
  })
}

function documentFor(raw) {
  check(typeof raw === 'string' && raw.trim(), uiText('請選擇有內容的 YML 設定檔。'))
  check(raw.length <= 2097152, uiText('設定檔過大，請使用 2 MB 以內的 YML。'))
  const doc = parseDocument(raw, {
    schema: 'core', customTags: tags, stringKeys: true, uniqueKeys: false,
    resolveKnownTags: false, logLevel: 'error', prettyErrors: false
  })
  const issue = doc.errors[0] || doc.warnings[0]
  if (issue) {
    const lines = raw.slice(0, issue.pos?.[0] || 0).split('\n')
    const col = lines[lines.length - 1].length + 1
    throw new ConfigError(`YML ${uiText('第')} ${lines.length} ${uiText('行、第')} ${col} ${uiText('欄格式錯誤，請檢查縮排、引號和符號。')}`)
  }
  check(isMap(doc.contents), uiText('設定檔最外層應為欄位與值，例如 solana 或 fiat。'))
  return doc
}

// Do not use YAML's generic mapping-to-object conversion, which would keep
// only the last portfolio. Only the two CLI portfolio scopes allow repetitions.
function readTree(doc) {
  const anchors = new Map()
  let remaining = 100000, aliases = 100, textBudget = 4194304
  function read(node, scope, depth) {
    check(depth < 50 && --remaining >= 0, uiText('設定檔層次過深或項目過多。'))
    if (node == null) return null
    if (isAlias(node)) {
      check(--aliases >= 0 && anchors.has(node.source), uiText('YML 引用不存在、循環或數量過多。'))
      return read(anchors.get(node.source), scope, depth + 1)
    }
    if (node.anchor) anchors.set(node.anchor, node)
    if (isScalar(node)) {
      if (typeof node.value === 'string') textBudget -= node.value.length
      check(textBudget >= 0, uiText('YML 引用展開後過大。'))
      check(typeof node.value !== 'number' || Number.isFinite(node.value), uiText('YML 含有無效數值。'))
      return node.value
    }
    if (isSeq(node)) return node.items.map(v => read(v, '', depth + 1))
    check(isMap(node), uiText('無法讀取 YML 項目。'))
    const groups = []
    let obj = {}
    for (const pair of node.items) {
      const k = keyOf(pair)
      check(isText(k) && !unsafe(k), uiText('YML 欄位名稱無效。'))
      textBudget -= k.length
      check(textBudget >= 0, uiText('YML 引用展開後過大。'))
      if (scope === 'portfolio' && k === 'name' && owns(obj, 'name')) {
        // Older files put several name/tokens pairs under one portfolio key.
        groups.push(obj)
        obj = {}
      }
      if ((scope === 'solana' || scope === 'solana.tokens') && k === 'portfolio') {
        const value = read(pair.value, 'portfolio', depth + 1)
        if (!owns(obj, k)) obj[k] = []
        if (value != null) for (const entry of [].concat(value)) obj[k].push(entry)
        continue
      }
      check(!owns(obj, k), uiText('YML 欄位重複，請確認同一層的設定。'))
      const sub = scope === 'root' && k === 'solana' ? 'solana'
        : scope === 'solana' && k === 'tokens' ? 'solana.tokens' : ''
      obj[k] = read(pair.value, sub, depth + 1)
    }
    return groups.length ? [...groups, obj] : obj
  }
  return read(doc.contents, 'root', 0)
}

function flags(obj, keys) {
  for (const key of keys) {
    check(!owns(obj, key) || typeof obj[key] === 'boolean', `${key} ${uiText('請填寫 true 或')} false。`)
  }
}

function validateRules(chain, tokens) {
  check(isObject(tokens), `${chain}.tokens ${uiText('應以代幣識別碼對應代幣設定。')}`)
  for (const [mint,rule] of Object.entries(tokens)) {
    check(isObject(rule), `${chain} ${uiText('的代幣設定格式錯誤。')}`)
    if(owns(rule,'stock_ticker'))check(isText(rule.stock_ticker)&&/^[A-Za-z]{1,6}(?:[.-][A-Za-z])?$/.test(rule.stock_ticker),uiText('stock_ticker 請填寫股票代號。'))
    if(owns(rule,'shares_per_token'))check(Number.isFinite(rule.shares_per_token)&&rule.shares_per_token>0,uiText('shares_per_token 應為正數。'))
    if(owns(rule,'issuer'))check(isText(rule.issuer)&&rule.issuer.trim().length>0,uiText('issuer 請填寫發行商名稱。'))
    if (chain === 'solana' || evm.includes(chain)) {
      // An empty string keeps the CLI string field without inventing a
      // CoinGecko ID for an xStock priced only by its verified Solana mint.
      const mintOnly=chain==='solana'&&rule.coingecko===''&&isXStock(mint)
      const pegged=chain==='solana'&&rule.coingecko==null&&isText(rule.peg?.base)&&
        Number.isFinite(rule.peg.ratio)&&rule.peg.ratio>0
      check(isText(rule.symbol) && (isText(rule.coingecko)||mintOnly||pegged), `${chain} ${uiText('的代幣需填寫 symbol 和')} coingecko。`)
    } else {
      check((rule.symbol == null || isText(rule.symbol)) && (rule.coingecko == null || isText(rule.coingecko)),
        `${chain} ${uiText('的 symbol 和 coingecko 應為文字。')}`)
      const peg = rule.peg
      check(peg == null || (isText(peg.base) && Number.isFinite(peg.ratio)), `${chain} ${uiText('的 peg 需填寫 base 和')} ratio。`)
    }
    if (evm.includes(chain) && owns(rule, 'decimals')) {
      check(Number.isInteger(rule.decimals) && rule.decimals >= 0 && rule.decimals <= 255, uiText('decimals 應為 0 到 255 的整數。'))
    }
    if (chain !== 'solana') continue
    flags(rule, ['exclude_from_pnl', 'exclude_from_chain_summary', 'hide_cost_pnl', 'exclude_from_subtotal_and_total'])
    if (owns(rule, 'exclude_from_chain_summary')) {
      check(!owns(rule, 'exclude_from_pnl'), uiText('請只保留 exclude_from_pnl 或舊版欄位其中之一。'))
      rule.exclude_from_pnl = rule.exclude_from_chain_summary
      delete rule.exclude_from_chain_summary
    }
    const cost = rule.manual_cost
    check(cost == null || (Number.isFinite(cost.amount) && isText(cost.currency)), uiText('manual_cost 需填寫金額 amount 和幣別 currency。'))
    check(rule.target_pct == null || Number.isFinite(rule.target_pct), uiText('target_pct 應為數字。'))
  }
}

function normalizeSolana(sol) {
  flags(sol, ['portfolio_summary_only'])
  if (!owns(sol, 'addresses')) sol.addresses = []
  if (sol.tokens == null) sol.tokens = {}
  check(isObject(sol.tokens), uiText('solana.tokens 應以 mint 對應代幣設定。'))
  check(!owns(sol, 'portfolios'), uiText('CLI 的投資組合欄位為 portfolio，請移除字尾的 s。'))
  sol.portfolios = [...(sol.portfolio || []), ...(sol.tokens.portfolio || [])]
  delete sol.portfolio
  delete sol.tokens.portfolio
  validateRules('solana', sol.tokens)
  for (const p of sol.portfolios) {
    check(isObject(p) && typeof p.name === 'string', uiText('每個 portfolio 需填寫 name。'))
    const tokens = {}
    for (const map of [].concat(p.tokens ?? {})) {
      validateRules('solana', map)
      for (const [mint, rule] of Object.entries(map)) {
        check(!owns(tokens, mint), uiText('同一個投資組合含有重複的代幣。'))
        tokens[mint] = rule
      }
    }
    p.tokens = tokens
  }
}

function normalize(cfg) {
  // Leave obsolete CLI sections intact in the source document only.
  check(!Object.keys(cfg).length || owns(cfg, 'ux') || known.some(k => owns(cfg, k)), uiText('找不到錢包設定，請選擇原 CLI 的 YML 檔。'))
  delete cfg.ux
  check(!cfg.sol?.tok_agg && !cfg.tia?.tok_agg, uiText('這是餘額快取，請改用 YML 設定檔。'))
  flags(cfg, ['include_sol_stake', 'include_spl'])
  cfg.include_sol_stake = cfg.include_sol_stake ?? false
  cfg.include_spl = cfg.include_spl ?? false
  cfg.fiat = cfg.fiat ?? ['USD', 'EUR', 'TWD']
  check(isList(cfg.fiat), uiText('fiat 應為幣別清單，例如 [USD, TWD]。'))
  for (const chain of chains) {
    if (!owns(cfg, chain)) continue
    const item = cfg[chain]
    check(isObject(item), `${chain} ${uiText('需填寫鏈的設定。')}`)
    check(item.endpoint == null || typeof item.endpoint === 'string', `${chain}.endpoint ${uiText('應為網址文字。')}`)
    if (cosmos.includes(chain)) check(item.wss_endpoint == null || typeof item.wss_endpoint === 'string', `${chain}.wss_endpoint ${uiText('應為網址文字。')}`)
    check(!owns(item, 'addresses') || isList(item.addresses), `${chain}.addresses ${uiText('應為地址清單。')}`)
    if (chain !== 'solana' && owns(item, 'tokens')) validateRules(chain, item.tokens)
  }
  if (owns(cfg, 'price')) {
    check(isObject(cfg.price), uiText('price 需填寫報價設定。'))
    flags(cfg.price, ['show_current_prices', 'overlay_solana_prices_from_jupiter'])
    if (owns(cfg.price, 'sources')) {
      check(Array.isArray(cfg.price.sources), uiText('price.sources 應為報價來源清單。'))
      for (const source of cfg.price.sources) {
        check((source?.kind === 'coingecko' && isText(source.simple_price_url))
          || (source?.kind === 'cryptocompare' && isText(source.price_url)), uiText('請檢查 price.sources 的種類和報價網址。'))
      }
    }
  }
  if (!cfg.solana) cfg.solana = {}
  normalizeSolana(cfg.solana)
  return cfg
}

// Never propagate an exception that embeds raw wallet contents into the UI.
function guarded(fn) {
  try { return fn() }
  catch (error) {
    if (error instanceof ConfigError) throw error
    throw new ConfigError(uiText('無法處理此 YML，請檢查結構與欄位。'))
  }
}

export function parseConfig(raw) {
  return guarded(() => normalize(readTree(documentFor(raw))))
}

function serialize(doc, raw) {
  let output = doc.toString({lineWidth: 0, flowCollectionPadding: false})
  if (!raw.endsWith('\n')) output = output.replace(/\n$/, '')
  if (raw.includes('\r\n')) output = output.replace(/\n/g, '\r\n')
  if (raw.startsWith('\uFEFF')) output = '\uFEFF' + output
  return output
}

// Paths refer to original YAML keys (never the normalized portfolios array).
// Change scalars in place to retain comments, quoting and unrelated bytes.
// Structural changes use the YAML document tree, retaining duplicate keys.
export function editConfig(raw, ops) {
  return guarded(() => {
    const doc = documentFor(raw)
    const before = JSON.stringify(readTree(doc))
    const replacements = new Map()
    let structural = false
    const setScalar = (node, value) => {
      if (node.value === value) return
      if (!node.range || node.range[0] === node.range[1] || node.type?.startsWith('BLOCK') || node.tag) structural = true
      else {
        const [start, end] = node.range
        const single = node.type === 'QUOTE_SINGLE' && typeof value === 'string' && !/[\x00-\x1f]/.test(value)
        const text = single ? "'" + value.replace(/'/g, "''") + "'" : JSON.stringify(value)
        replacements.set(start, { start, end, text })
      }
      node.value = value
    }
    for (const {path, value, remove} of ops) {
      check(Array.isArray(path) && path.length && path.length < 50
        && path.every(key => (isText(key) && !unsafe(key)) || (Number.isInteger(key) && key >= 0 && key < 100000)),
        uiText('欄位路徑無效。'))
      check(!(path[0] === 'solana' && (path[1] === 'portfolio' || (path[1] === 'tokens' && path[2] === 'portfolio'))),
        uiText('投資組合請在 YML 原文中修改。'))
      for (let i = 1; i <= path.length; i++) {
        const item = doc.getIn(path.slice(0, i), true)
        check(!item?.anchor, uiText('此設定使用共用的 YML 錨點，請在原文中修改。'))
        if (i !== path.length) check(!isAlias(item), uiText('此欄位為 YML 引用，請在原文中修改。'))
      }
      if (remove) {
        if (doc.hasIn(path)) {
          doc.deleteIn(path)
          structural = true
        }
        continue
      }
      const node = doc.getIn(path, true)
      check(value !== undefined, uiText('請填寫欄位內容。'))
      if (isScalar(node) && (value === null || typeof value !== 'object')) {
        setScalar(node, value)
      } else if (isSeq(node) && node.items.every(isScalar) && isList(value)) {
        if (node.items.length !== value.length) structural = true
        node.items.length = Math.min(node.items.length, value.length)
        for (let i = 0; i < value.length; i++) {
          if (!node.items[i]) node.add(doc.createNode(value[i]))
          else {
            check(!node.items[i].anchor, uiText('此地址使用共用的 YML 錨點，請在原文中修改。'))
            setScalar(node.items[i], value[i])
          }
        }
      } else {
        structural = true
        const next = doc.createNode(value)
        if (node) for (const key of ['comment', 'commentBefore', 'spaceBefore', 'flow']) {
          if (node[key] != null) next[key] = node[key]
        }
        doc.setIn(path, next)
      }
    }
    const intended = JSON.stringify(readTree(doc))
    let output = raw
    if (intended !== before) {
      if (structural) {
        output = serialize(doc, raw)
      } else {
        for (const {start, end, text} of [...replacements.values()].sort((a, b) => b.start - a.start)) {
          output = output.slice(0, start) + text + output.slice(end)
        }
      }
    }
    const roundTrip = readTree(documentFor(output))
    check(JSON.stringify(roundTrip) === intended, uiText('無法完整保留原設定，請改在 YML 原文中編輯。'))
    normalize(roundTrip)
    return output
  })
}

const rawEdit = () => uiText('組合使用共用錨點或特殊 YML 格式，請改在 YML 原文中編輯。')

function checkEditable(node) {
  check(!node?.anchor && !isAlias(node), rawEdit)
  if (isSeq(node)) node.items.forEach(checkEditable)
  if (isMap(node)) for (const pair of node.items) {
    checkEditable(pair.key)
    checkEditable(pair.value)
  }
}

// CLI files can use one map with several name/tokens pairs, separate
// portfolio keys, a proper sequence, or portfolios nested under tokens.
function groupsOf(doc, node) {
  if (isSeq(node)) return node.items
  if (!isMap(node)) return []
  const starts = []
  node.items.forEach((pair, i) => { if (keyOf(pair) === 'name') starts.push(i) })
  if (starts.length <= 1) return [node]
  starts[0] = 0
  return starts.map((start, i) => {
    const part = doc.createNode({})
    part.items = node.items.slice(start, starts[i+1])
    if (!i) part.commentBefore = node.commentBefore
    if (i === starts.length-1) part.comment = node.comment
    return part
  })
}

function sequenceFor(doc, count, purpose) {
  let sol = doc.get('solana', true)
  const tokens = isMap(sol) ? sol.get('tokens', true) : undefined
  const pairs = []
  for (const parent of [sol, tokens]) {
    if (!isMap(parent)) continue
    for (const pair of parent.items) {
      if (keyOf(pair) === 'portfolio') pairs.push({parent, pair, groups:groupsOf(doc, pair.value)})
    }
  }
  const consolidate = pairs.length > 1 || pairs.some(p => isMap(p.pair.value) && p.groups.length > 1)
  if (purpose === 'export' && !consolidate) return null
  check(!doc.contents.anchor && !sol?.anchor && !isAlias(sol) && !isAlias(tokens), rawEdit)
  const groups = []
  for (const {parent, pair, groups:items} of pairs) {
    check(!parent.anchor && !pair.key.anchor, rawEdit)
    checkEditable(pair.value)
    groups.push(...items)
  }
  check(groups.length === count, rawEdit)
  if (!consolidate && purpose === 'edit') return groups
  if (!sol) {
    sol = doc.createNode({})
    doc.set('solana', sol)
  }
  const seq = doc.createNode([])
  seq.items = groups
  // Keep the first root key and its position. Move comments above any
  // removed headings onto that heading's first group.
  let root = false
  for (const {parent,pair,groups:items} of pairs) {
    const retain = parent === sol && !root
    const source = pair.value
    const notes = [!retain && pair.key.commentBefore, !retain && pair.key.comment,
      !isMap(source) && source?.commentBefore].filter(Boolean)
    const target = items[0] || seq
    if (notes.length) target.commentBefore = [...notes,target.commentBefore].filter(Boolean).join('\n')
    if (!isMap(source) && source?.comment) {
      const last = items[items.length-1] || seq
      last.comment = [last.comment,source.comment].filter(Boolean).join('\n')
    }
    if (retain) {
      root = true
      pair.value = seq
    } else {
      parent.items.splice(parent.items.indexOf(pair), 1)
    }
  }
  if (!root) sol.set('portfolio', seq)
  return groups
}

function updateGroup(doc, group, name, tokens) {
  group.get('name', true).value = name
  let list = group.get('tokens', true)
  if (!isSeq(list) && !isMap(list)) {
    list = doc.createNode({})
    group.set('tokens', list)
  }
  const pending = new Map(Object.entries(tokens))
  for (const map of isSeq(list) ? list.items : [list]) {
    map.items = map.items.filter(pair => {
      const mint = keyOf(pair)
      if (!pending.has(mint)) return false
      const input = pending.get(mint)
      pending.delete(mint)
      const rule = pair.value
      if (!owns(input, 'target_pct')) rule.delete('target_pct')
      patchRule(doc, rule, input)
      return true
    })
  }
  if (isSeq(list)) list.items = list.items.filter(map => map.items.length)
  for (const [mint,rule] of pending) {
    if (isSeq(list)) list.add(doc.createNode({[mint]:rule}))
    else list.set(mint, doc.createNode(rule))
  }
}

function writeGroups(raw, edit) {
  return guarded(() => {
    const doc = documentFor(raw)
    const cfg = normalize(readTree(doc))
    const groups = cfg.solana.portfolios
    const purpose = !edit ? 'export' : edit.index === -1 ? 'add' : 'edit'
    const nodes = sequenceFor(doc, groups.length, purpose)
    if (!nodes) return raw
    if (edit) {
      const {index,name,tokens} = edit
      check(Number.isInteger(index) && index >= -1 && index < groups.length, uiText('找不到指定的投資組合。'))
      check(isText(name), uiText('請輸入投資組合名稱。'))
      check(isObject(tokens) && Object.keys(tokens).every(k => isText(k) && !unsafe(k)), uiText('請檢查代幣識別碼。'))
      // Validate copies so alias normalization cannot mutate UI state.
      const updates = {}
      for (const [mint,rule] of Object.entries(tokens)) {
        check(isObject(rule), uiText('請檢查代幣設定。'))
        updates[mint] = {...rule}
        if (updates[mint].target_pct === undefined) delete updates[mint].target_pct
      }
      validateRules('solana', updates)
      if (index === -1) nodes.push(doc.createNode({name,tokens:updates}, {aliasDuplicateObjects:false}))
      else updateGroup(doc, nodes[index], name, updates)
    }
    const intended = normalize(readTree(doc))
    if (!edit) check(JSON.stringify(intended) === JSON.stringify(cfg), rawEdit)
    const output = serialize(doc, raw)
    check(JSON.stringify(parseConfig(output)) === JSON.stringify(intended), rawEdit)
    return output
  })
}

/** Index is in parseConfig(raw).solana.portfolios order. Use -1 to append.
 * The supplied map determines membership. Omitted targets are cleared while
 * unedited cost, exclusion flags and extension fields stay on retained mints. */
export function upsertPortfolio(raw, index, name, tokens) {
  return writeGroups(raw, {index,name,tokens})
}

/** Consolidate duplicate CLI portfolio keys for strict YAML tools. */
export function portableConfig(raw) {
  return writeGroups(raw, null)
}

// Match normalizeSolana's order without consolidating repeated portfolio keys.
function portfolioNodes(doc, sol, count) {
  const groups = []
  for (const parent of [sol, sol.get('tokens', true)]) {
    check(!isAlias(parent) && !parent?.anchor, rawEdit)
    if (!isMap(parent)) continue
    for (const pair of parent.items) if (keyOf(pair) === 'portfolio') {
      checkEditable(pair.value)
      groups.push(...groupsOf(doc, pair.value))
    }
  }
  check(groups.length === count, rawEdit)
  return groups
}

// Only apply fields the user edited. Keep unknown fields, comments, and the
// original spelling of legacy flags, even when the identifier is corrected.
function patchRule(doc, rule, changes) {
  for (const [key, value] of Object.entries(changes)) {
    check(!unsafe(key), rawEdit)
    const field = key === 'exclude_from_pnl' && rule.has('exclude_from_chain_summary')
      ? 'exclude_from_chain_summary' : key
    const old = rule.get(field, true)
    if (value === null) rule.delete(field)
    else if (isMap(old) && isObject(value)) patchRule(doc, old, value)
    else if (isScalar(old) && !isObject(value)) old.value = value
    else rule.set(field, doc.createNode(value))
  }
}

/** Edit one chain rule or one existing portfolio member. A null field
 * clears the override, allowing the chain default to take effect again. */
export function editToken(raw, {chain, group = -1, previous, mint, changes = {}, remove = false}) {
  return guarded(() => {
    const doc = documentFor(raw)
    const cfg = normalize(readTree(doc))
    check(chains.includes(chain) && !doc.contents.anchor, rawEdit)
    check(group === -1 || (chain === 'solana' && Number.isInteger(group) && cfg.solana.portfolios[group] && previous), rawEdit)
    const valid = key => isText(key) && !unsafe(key) && !['@native','portfolio'].includes(key) && !/\s/.test(key)
    check(previous === undefined || valid(previous), uiText('請檢查代幣識別碼。'))
    check(remove ? !!previous : valid(mint), uiText('請檢查代幣識別碼。'))
    let section = doc.get(chain, true)
    if (!section) doc.set(chain, section = doc.createNode({}))
    check(isMap(section) && !section.anchor, rawEdit)
    if (group !== -1) section = portfolioNodes(doc, section, cfg.solana.portfolios.length)[group]
    let list = section.get('tokens', true)
    check(!list?.anchor && !isAlias(list), rawEdit)
    if (!list || isScalar(list) && list.value == null) section.set('tokens', list = doc.createNode({}))
    const maps = isSeq(list) ? list.items : [list]
    const map = previous ? maps.find(m => m.has(previous)) : list
    check(isMap(map) && (!previous || map.has(previous)), rawEdit)
    const pair = map.items.find(p => keyOf(p) === previous)
    if (pair) {
      checkEditable(pair.key)
      checkEditable(pair.value)
    }
    if (remove) {
      map.delete(previous)
      if (isSeq(list) && !map.items.length) list.items.splice(list.items.indexOf(map), 1)
    } else {
      const identity = key => evm.includes(chain) ? key.toLowerCase() : key
      check(!maps.some(m => m.items.some(p => p !== pair && identity(keyOf(p)) === identity(mint))),
        evm.includes(chain) ? uiText('合約地址重複，請檢查大小寫。') : uiText('代幣重複或 Mint 格式有誤'))
      if (pair) pair.key.value = mint
      else map.set(mint, doc.createNode({}))
      patchRule(doc, map.get(mint, true), changes)
    }
    const expected = normalize(readTree(doc))
    if (JSON.stringify(expected) === JSON.stringify(cfg)) return raw
    const output = serialize(doc, raw)
    check(JSON.stringify(parseConfig(output)) === JSON.stringify(expected), rawEdit)
    return output
  })
}

// Edit only the effective rule for this mint. Do not consolidate legacy
// duplicate "portfolio" keys or copy a portfolio's flags into another one.
export function setHoldingCost(raw, mint, cost) {
  return guarded(() => {
    const doc = documentFor(raw)
    const cfg = normalize(readTree(doc))
    const sol = doc.get('solana', true)
    check(isMap(sol) && !doc.contents.anchor && !sol.anchor && !unsafe(mint), rawEdit)
    const tokens = sol.get('tokens', true)
    check(!isAlias(tokens) && !tokens?.anchor, rawEdit)
    const base = isMap(tokens) ? tokens.get(mint, true) : null
    const groups = portfolioNodes(doc, sol, cfg.solana.portfolios.length)
    let rule = base
    for (const group of groups) {
      const list = group.get('tokens',true)
      for (const map of isSeq(list) ? list.items : [list]) {
        if (isMap(map) && map.has(mint)) rule = map.get(mint,true)
      }
    }
    if (isMap(rule) && !rule.has('manual_cost') && isMap(base) && base.has('manual_cost')) rule = base
    check(isMap(rule), rawEdit)
    checkEditable(rule)
    if (cost === null) rule.delete('manual_cost')
    else {
      check(Number.isFinite(cost.amount) && cost.amount >= 0 && /^[A-Z]{3,5}$/.test(cost.currency), uiText('請確認成本和幣別。'))
      const old = rule.get('manual_cost',true)
      if (isMap(old)) {
        old.set('amount',cost.amount)
        old.set('currency',cost.currency)
      } else rule.set('manual_cost',doc.createNode(cost))
    }
    const intended = normalize(readTree(doc))
    const output = serialize(doc,raw)
    check(JSON.stringify(parseConfig(output)) === JSON.stringify(intended),rawEdit)
    return output
  })
}
