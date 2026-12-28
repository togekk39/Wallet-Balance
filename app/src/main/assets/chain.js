import {uiText} from './language.js'
import {evmId,evmBalanceTokens} from './price-assets.js'
// Pure parsers for local files and previously fetched transaction objects.
const chains = ['solana', 'ethereum', 'arbitrum', 'tia', 'sei', 'osmosis'];
const cosmos = { tia: 'utia', sei: 'usei', osmosis: 'uosmo' };
export const stable = {
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'
};
export const cleanSum = (a, b) => {
  const c = a + b
  return Math.abs(c) < 1e-12 * Math.max(Math.abs(a), Math.abs(b)) ? 0 : c
}

export const CASH = new Set(Object.values(stable))

// Count only unambiguous net payments, after cancellation of internal transfers.
export function stablePayment(deltas) {
  let received = 0, spent = 0, otherInput = false
  for (const [mint, delta] of deltas) {
    if (CASH.has(mint)) spent -= delta
    else if (mint !== '@native') {
      if (delta > 0) received++
      if (delta < 0) otherInput = true
    }
  }
  const reason = !Number.isFinite(spent) || spent <= 0 ? 'payment' :
    received !== 1 ? 'multiple' : otherInput ? 'mixed' : null
  return {usd:reason ? null : spent, reason}
}

// Inspect all token legs for one signature, including a separate paying owner.
export function transactionPayment(rows, signature) {
  const deltas = new Map(), owners = new Set()
  for (const row of rows) {
    if (row.signature !== signature || owners.has(row.owner)) continue
    owners.add(row.owner)
    for (const [mint, delta] of Object.entries(row.deltas)) {
      deltas.set(mint, cleanSum(deltas.get(mint) || 0, delta))
    }
  }
  return {...stablePayment(deltas), usdc:-(deltas.get(stable.USDC)||0), usdt:-(deltas.get(stable.USDT)||0)}
}

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObject = o => o && typeof o === 'object' && !Array.isArray(o);
const validKey = k => typeof k === 'string' && k.length > 0 && k.length <= 512 &&
  !['__proto__', 'constructor', 'prototype'].includes(k) && !/[\x00-\x1f]/.test(k);

function requireData(ok, message = uiText('匯入資料格式有誤或數量無效')) {
  if (!ok) throw new Error(typeof message==='function'?message():message);
}
function quantity(n) {
  requireData((typeof n === 'number' || (typeof n === 'string' && /^\d+(\.\d+)?$/.test(n))) &&
              Number.isFinite(+n) && +n >= 0);
  return Number(n);
}

// An EVM snapshot only covers contracts queried at sync time. Mark a new
// one as unknown until balanceOf runs, retaining any matching cached amount.
export function editedEvmBalances(balances, before = {}, after = {}) {
  const added = Object.keys(after).filter(id => evmId(id) && !own(before, id));
  const pending = Object.keys(before).filter(id => !own(after, id) && balances[id] === null);
  if (!added.length && !pending.length) return balances;
  const result = {...balances};
  for (const id of pending) delete result[id];
  const cached = new Map(Object.keys(balances).map(id => [id.toLowerCase(), id]));
  for (const id of added) {
    const key = cached.get(id.toLowerCase());
    if (key && key !== id) delete result[key];
    result[id] = key ? balances[key] : null;
  }
  return result;
}

function hasSolana(sol) {
  return sol && (sol.addresses?.length || Object.keys(sol.tokens || {}).length || sol.portfolios?.length);
}
function add(map, key, n) {
  requireData(validKey(key) && Number.isFinite(n));
  const total = (own(map, key) ? map[key] : 0) + n;
  requireData(Number.isFinite(total));
  map[key] = total;
}
function parseCache(raw) {
  let cache;
  try { cache = JSON.parse(raw.trim()); }
  catch { throw new Error(uiText('無法讀取 wallet_cache.json')); }
  requireData(isObject(cache), uiText('無法讀取 wallet_cache.json'));
  return cache;
}

/** Only historical cost is reusable. Cached P&L was tied to an older quote. */
export function cliCosts(raw) {
  const source = parseCache(raw).sol?.sol_cost_pnl_by_symbol;
  const result = {};
  if (source == null) return result;
  requireData(isObject(source), uiText('快取的成本欄位格式不符。'));
  for (const [symbol, row] of Object.entries(source)) {
    requireData(validKey(symbol) && isObject(row), uiText('快取的成本欄位格式不符。'));
    result[symbol] = quantity(row.cost_usd);
  }
  return result;
}

/** Rust BalanceCache v0.9.0 stores already-normalized units, including escrow
 * in Osmosis totals. Its UX entry has fiat aggregates only, no token counts. */
export function cliBalances(raw, config, breakdown = {}) {
  const cache = parseCache(raw);
  const message = uiText('找不到符合目前設定的 CLI 餘額快取');
  const result = {};
  for (const chain of chains) {
    if (!config[chain] || (chain === 'solana' && !hasSolana(config.solana))) continue;
    const record = cache[chain === 'solana' ? 'sol' : chain];
    if (record == null) continue;
    requireData(isObject(record) && (own(record, 'liq') || isObject(record.tok_agg)), message);
    const map = { '@native': quantity(record.liq ?? 0) };
    add(map, '@native', quantity(record.stk ?? 0));
    if (chain !== 'solana') {
      add(map, '@native', quantity(record.unbd ?? 0) + quantity(record.rewards_native ?? 0));
    }
    const evm = chain === 'ethereum' || chain === 'arbitrum';
    const byLower = evm && new Map(evmBalanceTokens(chain, config[chain].tokens).map(([k]) => [k.toLowerCase(),k]));
    for (const field of ['tok_agg', 'reward_tokens']) {
      if (!own(record, field)) continue;
      requireData(isObject(record[field]), message);
      for (const [key, amount] of Object.entries(record[field])) {
        requireData(validKey(key) && key !== '@native', message);
        if (key === cosmos[chain]) continue; // already in liq or rewards_native
        const token = evm && byLower.has(key.toLowerCase()) ? byLower.get(key.toLowerCase()) : key;
        add(map, token, quantity(amount));
      }
    }
    result[chain] = map;
    const part = {imported:true};
    for (const [k,field] of Object.entries({liq:'liquid',stk:chain==='solana'?'stakeAccounts':'staked',
      unbd:'unbonding',rewards_native:'rewards'})) {
      if (chain==='solana' && ['unbd','rewards_native'].includes(k)) continue;
      if (evm && k!=='liq' && !record[k]) continue;
      if (record[k]!=null) part[field]=quantity(record[k]);
    }
    // Rust already included escrow in liq and tok_agg. Split it for display
    // only. CLI snapshots have no order IDs, prices or per-order fills.
    if(chain==='osmosis'&&record.osmosis_orders!=null){
      requireData(isObject(record.osmosis_orders));
      const orders={locked:{},claimable:{}};
      for(const field of ['locked','claimable']){
        const amounts=record.osmosis_orders[field]??{};
        requireData(isObject(amounts));
        for(const [key,v] of Object.entries(amounts)){
          requireData(validKey(key)&&key!=='@native');
          const n=quantity(v);
          if(n)orders[field][key]=n;
        }
      }
      const included=(orders.locked.uosmo||0)+(orders.claimable.uosmo||0);
      if(part.liquid!=null){
        requireData(included<=part.liquid+1e-12*Math.max(1,included));
        part.liquid=Math.max(0,part.liquid-included);
      }
      part.orders=orders;
    }
    breakdown[chain]=part;
  }
  requireData(Object.keys(result).length, message);
  return result;
}

// Journal rows describe a net change for a mint, not one row per fill.
// A second copy of the same export must not count a trade twice.
const conflict = () => uiText('相同交易的時間、區塊或數量互相衝突，請核對原始檔。');
const badTime = () => uiText('交易時間請填 Unix 秒、毫秒或含時區的 ISO 8601 日期。');
function milliseconds(input) {
  const value = typeof input === 'string' ? input.trim() : input;
  let ms;
  if (typeof value === 'number' || (typeof value === 'string' && /^\d+(\.\d{1,3})?$/.test(value))) {
    ms = +value < 1e11 ? Math.round(+value * 1000) : +value;
  } else {
    requireData(typeof value === 'string' &&
      /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/i.test(value), badTime);
    const date = new Date(value.slice(0, 10) + 'T00:00:00Z');
    requireData(Number.isFinite(+date) && date.toISOString().slice(0, 10) === value.slice(0, 10), badTime);
    ms = Date.parse(value);
  }
  requireData(Number.isSafeInteger(ms) && ms > 0 && ms <= 8640000000000000, badTime);
  return ms;
}
function signed(n) {
  requireData((typeof n === 'number' || (typeof n === 'string' &&
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(n))) && Number.isFinite(+n) && +n !== 0,
  uiText('交易數量應為非零數字，增加填正數、減少填負數。'));
  return Number(n);
}
function journalRow(entry, owners) {
  let owner = entry.owner;
  if (owner == null || owner === '') {
    requireData(owners.size <= 1, uiText('設定了多個 Solana 地址，交易檔必須填寫 owner。'));
    owner = owners.size ? owners.values().next().value : '';
  }
  requireData((validKey(owner) || owner === '') && (!owners.size || owners.has(owner)),
    uiText('交易的 owner 不在目前 Solana 地址清單中。'));
  const hasMap = own(entry, 'deltas');
  requireData(hasMap ? isObject(entry.deltas) && !own(entry, 'mint') && !own(entry, 'delta') :
    validKey(entry.mint) && own(entry, 'delta'), uiText('每筆交易請提供 deltas 或 mint、delta。'));
  const deltas = {};
  for (const [key, amount] of (hasMap ? Object.entries(entry.deltas) : [[entry.mint, entry.delta]])) {
    requireData(validKey(key) && key.trim() === key, uiText('交易的 mint 無效。'));
    const mint = own(stable, key) ? stable[key] : key;
    const value = signed(amount);
    requireData(!own(deltas, mint) || value === deltas[mint], conflict);
    deltas[mint] = value;
  }
  requireData(Object.keys(deltas).length, uiText('交易的 deltas 不可空白。'));
  return {owner, signature: entry.signature, time: milliseconds(entry.time), deltas, slot: entry.slot};
}

// getTransaction's raw amount is a decimal string holding a u64. Subtract
// before converting to a JS Number so a tiny delta on a large balance survives.
function tokenUnits(amount) {
  if (amount?.amount != null) {
    const raw = amount.amount;
    requireData((typeof raw === 'string' && /^\d{1,20}$/.test(raw)) ||
      (Number.isSafeInteger(raw) && raw >= 0), uiText('代幣原始數量無效。'));
    const decimals = quantity(amount.decimals);
    requireData(Number.isInteger(decimals) && decimals <= 255);
    return [BigInt(raw), decimals];
  }
  const ui = amount?.uiAmountString ?? amount?.uiAmount;
  requireData(typeof ui === 'string' || typeof ui === 'number', uiText('交易缺少代幣數量。'));
  const m = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(ui));
  requireData(m && m[0].length <= 256);
  const d = (m[2]?.length || 0) - Number(m[3] || 0);
  requireData(d >= -255 && d <= 255);
  return [BigInt(m[1] + (m[2] || '')), d];
}
export function solanaRows(tx, owners) {
  requireData(isObject(tx?.meta), uiText('交易檔缺少可解析的 Solana meta。'));
  if (tx.meta.err != null) return [];
  requireData(owners.size, uiText('請先設定 Solana 地址，以辨識交易中屬於你的持倉。'));
  const totals = new Map();
  for (const [side, sign] of [['preTokenBalances', -1n], ['postTokenBalances', 1n]]) {
    const tokens = tx.meta[side];
    requireData(Array.isArray(tokens), uiText('Solana 交易缺少代幣前後餘額。'));
    const seen = new Set();
    for (const token of tokens) {
      requireData(validKey(token?.owner), uiText('Solana 交易中缺少代幣帳戶的 owner。'));
      if (!owners.has(token.owner)) continue;
      const {owner, mint, accountIndex} = token;
      requireData(validKey(mint) && mint !== '@native', uiText('Solana 交易中缺少 mint。'));
      if (accountIndex != null) {
        requireData(Number.isInteger(accountIndex) && accountIndex >= 0 && !seen.has(accountIndex),
          uiText('Solana 代幣帳戶索引有誤或重複。'));
        seen.add(accountIndex);
      }
      if (!totals.has(owner)) totals.set(owner, new Map());
      const byMint = totals.get(owner);
      const [n, d] = tokenUnits(token.uiTokenAmount);
      const [old, previous] = byMint.get(mint) || [0n, d];
      const scale = Math.max(d, previous);
      byMint.set(mint, [old * 10n ** BigInt(scale - previous) + sign * n * 10n ** BigInt(scale - d), scale]);
    }
  }
  const rows = [];
  for (const [owner, byMint] of totals) {
    const deltas = {};
    for (const [mint, [n, decimals]] of byMint) {
      if (n !== 0n) deltas[mint] = signed(Number(n.toString() + 'e' + (-decimals)));
    }
    if (Object.keys(deltas).length) {
      rows.push({owner, signature: tx.transaction?.signatures?.[0] ?? tx.signature,
        time: milliseconds(tx.blockTime ?? tx.time), slot: tx.slot, deltas});
    }
  }
  return rows;
}

function* csvRecords(text) {
  let fields = [], value = '', quoting = false, closed = false, headers;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n';
    if (quoting) {
      if (c === '"' && text[i + 1] === '"') { value += '"'; i++; }
      else if (c === '"') { quoting = false; closed = true; }
      else value += c;
    } else if (c === ',' || c === '\n' || c === '\r') {
      fields.push(value.trim());
      value = '';
      closed = false;
      if (c === ',') continue;
      if (c === '\r' && text[i + 1] === '\n') i++;
      if (fields.length > 1 || fields[0] !== '') {
        if (!headers) {
          headers = fields.map(name => name.toLowerCase());
          requireData(headers.every(validKey) && new Set(headers).size === headers.length &&
            ['signature', 'time', 'mint', 'delta'].every(name => headers.includes(name)),
          uiText('CSV 需要 signature、time、mint 和 delta 欄位。'));
        } else {
          requireData(headers.length === fields.length, uiText('CSV 欄位數與標題不符。'));
          const entry = {};
          for (const key of ['signature','time','mint','delta','owner']) {
            if (headers.includes(key)) entry[key] = fields[headers.indexOf(key)];
          }
          yield entry;
        }
      }
      fields = [];
    } else if (c === '"') {
      requireData(!closed && !value.length, uiText('CSV 引號格式有誤。'));
      quoting = true;
    } else {
      requireData(!closed || /\s/.test(c), uiText('CSV 引號後有多餘內容。'));
      value += c;
    }
  }
  requireData(!quoting, uiText('CSV 引號未結束。'));
}
function* records(text) {
  if (text[0] !== '[' && text[0] !== '{') {
    yield* csvRecords(text);
    return;
  }
  let data;
  try { data = JSON.parse(text); }
  catch {
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      let record;
      try { record = JSON.parse(line); }
      catch { throw new Error(uiText('無法解析交易 JSON 或 JSONL，請檢查格式。')); }
      yield record;
    }
    return;
  }
  const list = data?.rows ?? data?.transactions ?? data;
  if (Array.isArray(list)) yield* list;
  else yield list;
}

/** Import a complete local file atomically. A record is (signature, owner).
 * Repeated imports may add a previously unknown mint, but cannot overwrite
 * a cached amount. Inputs remain untouched if any row conflicts. */
export function mergeTransactions(raw, config, rows = []) {
  requireData(hasSolana(config.solana), uiText('請先設定 Solana 地址或代幣。'));
  requireData(typeof raw === 'string' && raw.trim(), uiText('請選擇有內容的交易檔。'));
  const owners = new Set(config.solana.addresses || []);
  const merged = new Map(), bySignature = new Map(), changed = new Set(), touched = new Set();
  let skipped = 0, count = 0;
  function put(row, incoming) {
    const {owner, signature, time, slot} = row;
    requireData(validKey(signature) && signature === signature.trim(), uiText('交易簽章 signature 不可空白。'));
    requireData(slot == null || (Number.isSafeInteger(slot) && slot >= 0), uiText('交易 slot 無效。'));
    const metadata = bySignature.get(signature) || {time, slot};
    requireData(time === metadata.time && (slot == null || metadata.slot == null || metadata.slot === slot), conflict);
    if (slot != null) metadata.slot = slot;
    bySignature.set(signature, metadata);
    const key = signature + '\0' + owner;
    const result = merged.get(key) || {signature, owner, time, deltas: {}};
    if (incoming) touched.add(key);
    for (const [mint, value] of Object.entries(row.deltas)) {
      if (own(result.deltas, mint)) {
        requireData(result.deltas[mint] === value, conflict);
      } else {
        result.deltas[mint] = value;
        if (incoming) changed.add(key);
      }
    }
    merged.set(key, result);
  }
  for (const row of rows) put(row, false);
  for (const entry of records(raw.trim())) {
    count++;
    requireData(isObject(entry), uiText('每筆交易都應為 JSON 物件。'));
    const data = own(entry, 'result') ? entry.result : entry;
    requireData(isObject(data), uiText('交易缺少可讀取的 result。'));
    if (own(data, 'meta') || own(data, 'transaction')) {
      const matches = solanaRows(data, owners);
      if (!matches.length) skipped++;
      for (const row of matches) put(row, true);
    } else put(journalRow(data, owners), true);
  }
  requireData(count > 0, uiText('交易檔沒有任何紀錄。'));
  const result = [...merged.values()];
  for (const row of result) {
    const {slot} = bySignature.get(row.signature);
    if (slot != null) row.slot = slot;
  }
  result.sort((a, b) => b.time - a.time || (b.slot || 0) - (a.slot || 0));
  return { rows: result, added: changed.size, skipped: skipped + touched.size - changed.size };
}
