// The caller obtains consent for a single TLS endpoint. Never follow a
// redirect, discover a fallback host, or send a configuration file to the node.
import { solanaRows, CASH, transactionPayment } from './chain.js';
import { readOther, cosmosSections } from './altchains.js';
import { solKey, tokenPrograms, watchedMints, readTokens, balanceHints } from './spl.js';
export { watchedMints } from './spl.js';
import { mainnet } from './solana-directory.js';
import { solanaParts, solanaRewards } from './native.js';
import { isXStock } from './stock-identity.js';

const defaults = {
  solana: mainnet,
  tia: 'https://celestia-api.polkachu.com',
  sei: 'https://rest.sei-apis.com',
  osmosis: 'https://lcd.osmosis.zone',
  ethereum: '', arbitrum: ''
};
const prefixes = { tia: 'celestia', sei: 'sei', osmosis: 'osmo' };
const stakeProgram = 'Stake11111111111111111111111111111111111111';
const finalized = { commitment: 'finalized' };
const parsed = { encoding: 'jsonParsed', ...finalized };
// The RPC version is a ceiling. A request for v1 also covers legacy and v0.
// Both sync and manual review read finalized token balances, not instructions.
const transactionOptions = { ...parsed, maxSupportedTransactionVersion: 1 };
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
export const solSignature = s => typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(s);
const isEvm = chain => chain === 'ethereum' || chain === 'arbitrum';

function check(ok, message = '節點回傳資料不完整') {
  if (!ok) throw new Error(message);
}
function quantity(n) {
  check((typeof n === 'number' || (typeof n === 'string' && /^\d+(\.\d+)?$/.test(n))) &&
    Number.isFinite(+n) && +n >= 0);
  return Number(n);
}
function addresses(config, chain) {
  const list = config[chain]?.addresses || [];
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map(value => {
    const key = typeof value === 'string' ? value.trim() : '';
    return isEvm(chain) ? key.toLowerCase() : key;
  }))];
}
function validAddress(key, chain) {
  if (chain === 'solana') return solKey(key);
  if (isEvm(chain)) return /^0x[0-9a-f]{40}$/.test(key);
  return key.startsWith(prefixes[chain] + '1') &&
    /^[a-z0-9]{30,96}$/.test(key);
}
// A public EVM address alone cannot distinguish Ethereum from Arbitrum.
// Prefer the explicit Cosmos prefix over a coincidental base58 match.
export function addressChains(value) {
  const key = value.trim();
  if (/^(?:umee|ux)1[a-z0-9]{28,}$/i.test(key)) return []; // Exclude retired Bech32 addresses from Solana inference.
  const matches = Object.keys(defaults).filter(chain =>
    validAddress(isEvm(chain) ? key.toLowerCase() : key, chain));
  return matches.some(chain => prefixes[chain]) ? matches.filter(chain => chain !== 'solana') : matches;
}
export function secureEndpoint(value, chain, subscription=false) {
  check(typeof value === 'string' && (/^https:\/\//i.test(value) || (subscription||isEvm(chain)) && /^wss:\/\//i.test(value)) &&
    !/[\s\\#]/.test(value), isEvm(chain)?'請使用 HTTPS 或 WSS 節點':'請使用 HTTPS 節點');
  let u;
  try { u = new URL(value); }
  catch { throw new Error('節點網址有誤'); }
  check(!u.username && !u.password && u.hostname, '請移除節點網址中的帳號與密碼');
  check(u.href.length <= 8192 && u.port !== '0' && /^[a-zA-Z0-9._~/-]*$/.test(u.pathname) &&
    !u.pathname.includes('//') && !u.search.includes(';'), '節點網址的路徑或參數有誤');
  const names = [...u.searchParams.keys()];
  check(names.every(Boolean) && names.length === new Set(names).size, '節點網址含空白或重複的參數名稱');
  return u.href;
}
// LCD and CometBFT RPC hosts are independent. Never copy an LCD key or
// assume an HTTPS grant also authorizes an address filter on another host.
export const cosmosSockets={
  tia:'wss://celestia-rpc.polkachu.com/websocket',
  sei:'wss://rpc.sei-apis.com/websocket',
  osmosis:'wss://rpc.osmosis.zone/websocket'
}
export function watchEndpoint(config,chain){
  const address=config[chain]?.wss_endpoint||cosmosSockets[chain]
  if(!own(cosmosSockets,chain)||typeof address!=='string'||!/^wss:\/\//i.test(address))return ''
  try{return secureEndpoint(address,chain,true)}
  catch{return ''}
}
// Backups are local settings, never supplied by an imported YML. A quota
// window is shared by all paths on an origin, so require distinct origins.
export function solanaBackups(primary, entries = []) {
  if (!entries.length) return [];
  const used = new Set([new URL(secureEndpoint(primary || defaults.solana)).origin]);
  return entries.map(value => {
    const url = secureEndpoint(value);
    const origin = new URL(url).origin;
    check(!used.has(origin), '主節點與備援節點請使用不同的 HTTPS 主機');
    used.add(origin);
    return url;
  });
}

export function endpoints(config) {
  const result = {};
  for (const chain of Object.keys(defaults)) {
    const keys = addresses(config, chain);
    if (!keys.length || !keys.every(k => validAddress(k, chain))) continue;
    try { result[chain] = secureEndpoint(config[chain].endpoint || defaults[chain],chain); }
    catch { /* Invalid endpoints are never eligible for network access. */ }
  }
  return result;
}

// Only a failed JSON-RPC envelope for a single detail is deferrable. A
// cancelled request, failed checkpoint or invalid signature must not be hidden.
class DetailQueryError extends Error {}

// Share the envelope check with node selection, before a failed page can
// escape the retry loop or be mistaken for the end of transaction history.
export function validRpcReply(reply, id) {
  return !!reply && !reply.error && (reply.id === undefined || reply.id === id) && own(reply, 'result');
}

function rpcAt(endpoint, request) {
  const url = secureEndpoint(endpoint);
  let id = 0;
  return async (method, params, policy) => {
    const result = await request(url, { jsonrpc: '2.0', id: ++id, method, params }, undefined, policy);
    if (policy?.balanceCheck && result?.error) {
      throw Object.assign(Error('節點不支援代幣帳戶核對'), {unsupportedCheck:true});
    }
    const valid = validRpcReply(result, id);
    if (!valid && method === 'getTransaction') throw new DetailQueryError('交易明細暫時無法取得');
    check(valid, method + ' 查詢失敗');
    return result.result;
  };
}
async function solanaBalances(config, rpc, owners, options) {
  const watched = watchedMints(config);
  const balances = options.tokensOnly ? {} : { '@native': 0 };
  const accountsByOwner = {};
  const emptyAccounts = {};
  const uncertain = new Set();
  const rawTotals = new Map();
  const tokenOptions = {...options,rawTotals,hints:balanceHints(options)};
  const commitment = options.minContextSlot ? {...finalized,minContextSlot:options.minContextSlot} : finalized;
  if (options.audit) Object.assign(options.audit,{recovered:0,lookups:0});
  for (const owner of owners) {
    if (!options.tokensOnly) {
      const native = await rpc('getBalance', [owner, commitment]);
      if (options.watchSlot) check(Number.isSafeInteger(native?.context?.slot) && native.context.slot>=options.watchSlot);
      balances['@native'] += quantity(native?.value) / 1e9;
      options.step();
    }
    if (!config.include_spl) continue;
    const result = await readTokens(owner, watched, rpc, tokenOptions);
    accountsByOwner[owner] = result.accounts;
    if (Object.keys(result.empty).length) emptyAccounts[owner] = result.empty;
    for (const [mint,qty] of Object.entries(result.balances)) balances[mint] = (balances[mint] || 0) + qty;
    for (const mint of result.uncertain) uncertain.add(mint);
  }
  const details=options.tokensOnly?{}:{liquid:balances['@native']};
  if (Object.keys(emptyAccounts).length) details.emptyAccounts=emptyAccounts;
  if (config.include_sol_stake && !options.tokensOnly) {
    // One stake account may match both authority filters, or several owners.
    // Its lamports include rewards and deactivating stake.
    const stakes = new Map();
    try {
      for (const owner of owners) {
        for (const offset of [12, 44]) {
          const rows = await rpc('getProgramAccounts', [stakeProgram,
            { ...parsed, filters: [{ memcmp: { offset, bytes: owner } }] }]);
          check(Array.isArray(rows));
          for (const {pubkey, account} of rows) {
            const auth = account?.data?.parsed?.info?.meta?.authorized;
            check(solKey(pubkey) && (auth?.staker === owner || auth?.withdrawer === owner));
            stakes.set(pubkey, {lamports:quantity(account.lamports),parsed:account.data.parsed});
          }
          options.step();
        }
      }
      for (const [key,{lamports}] of stakes) {
        if (owners.includes(key)) details.liquid-=lamports/1e9;
        else balances['@native'] += lamports/1e9;
      }
      if (options.breakdown) {
        Object.assign(details,solanaParts(stakes));
        try {
          const rewardKeys=[...stakes].filter(([,v])=>v.parsed.type!=='initialized').map(([id])=>id);
          Object.assign(details,await solanaRewards(rewardKeys,rpc));
        } catch (e) {
          if (e.name==='AbortError') throw e;
        }
        if (details.rewards==null) options.onWarning?.('上期 SOL 獎勵資料不完整，已保留質押帳戶總額。');
      }
    } catch (e) {
      // Throttling is temporary. Do not replace a previously complete balance
      // with liquid SOL alone when the node asks us to wait.
      if (!options.onWarning || e.status === 429 || e.retryable || e.name === 'AbortError') throw e;
      await options.onWarning('無法查詢 SOL 質押，本次餘額僅含可用 SOL 與已查詢的代幣。');
    }
  }
  check(Object.values(balances).every(Number.isFinite));
  if (uncertain.size) {
    check(options.onWarning, '節點不支援代幣帳戶核對');
    options.onWarning(uncertain.size + ' 種代幣未能核對持倉，請更換節點後再查。');
    for (const mint of uncertain) balances[mint] = null;
  }
  if (options.accounts) Object.assign(options.accounts, accountsByOwner);
  if (options.discoverStocks && options.audit) {
    options.audit.stocks = Object.keys(balances).filter(m=>isXStock(m) && balances[m]>0).length;
  }
  for (const [mint,qty] of rawTotals) {
    if (balances[mint] > 0 && Number.isFinite(qty) && qty > 0 && qty !== balances[mint]) {
      if (!details.rawBalances) details.rawBalances = {};
      details.rawBalances[mint] = qty;
    }
  }
  if (options.breakdown) Object.assign(options.breakdown,details);
  return balances;
}

/** Returns one chain's aggregate holdings across unique addresses, in UI units. */
export async function readBalances(config, chain, request, options = {}) {
  const url = endpoints(config)[chain];
  check(own(defaults, chain) && url, '請先確認地址與 HTTPS 節點');
  const owners = addresses(config, chain);
  // Count validated logical operations, not HTTP attempts or pagination.
  let total = chain === 'solana' ? owners.length *
    ((options.tokensOnly ? 0 : config.include_sol_stake ? 3 : 1) + (config.include_spl ? tokenPrograms.length : 0)) :
    isEvm(chain) ? owners.length * (1 + Object.keys(config[chain].tokens||{}).length + Number(!!options.evmBatch) + Number(!!options.evmPage))
      + 1 :
    cosmosSections(options).length * owners.length;
  let completed = 0;
  options.onBalance?.(completed, total);
  const tracked = {...options, onOrders:()=>{
    options.onOrders?.();
    options.onBalance?.(completed, total);
  }, reserve: n => {
    total += n;
    options.onBalance?.(completed, total);
  }, step: () => {
    // Only publish completion after the whole chain has been saved.
    if (++completed < total) options.onBalance?.(completed, total);
  }};
  if (chain === 'solana') return solanaBalances(config, rpcAt(url, request), owners, tracked);
  return readOther(config, chain, url, owners, request, tracked);
}

// Only accept complete public mainnet links. Never navigate to a pasted
// URL, send a query string, or treat a bare key as a transaction ID.
export function solscanSignatures(text) {
  const values = text.trim() ? text.trim().split(/\s+/) : [];
  if (values.length > 10) return null;
  const keys = new Set();
  for (const value of values) {
    const match = /^https:\/\/solscan\.io\/tx\/([^/?#]+)\/?(?:\?cluster=mainnet(?:-beta)?)?$/.exec(value);
    if (!match || !solSignature(match[1])) return null;
    keys.add(match[1]);
  }
  return [...keys];
}

async function finalizedTrade(read, signature, local) {
  let tx;
  try {
    tx = await read('getTransaction',[signature,transactionOptions]);
  } catch (error) {
    if (error instanceof DetailQueryError) return null;
    throw error;
  }
  if (tx == null) return null;
  check(tx.transaction?.signatures?.[0] === signature && Number.isSafeInteger(tx.slot) &&
    tx.slot >= 0 && local.every(row=>row.slot==null || row.slot===tx.slot),'交易簽章或區塊不符');
  return tx;
}

export async function missingTrade(config, request, rows, signature) {
  check(solSignature(signature), '交易簽章或區塊不符');
  const owners = new Set(addresses(config,'solana'));
  const local = rows.filter(row=>row.signature===signature && owners.has(row.owner));
  const tx = await finalizedTrade(rpcAt(endpoints(config).solana,request),signature,local);
  if (!tx?.meta || tx.meta.err === undefined || !tx.blockTime) return {status:'missing'};
  if (tx.meta.err !== null) return {status:'failed'};
  const verified = solanaRows(tx,owners);
  if (!verified.length) return {status:'unrelated'};
  // Never overwrite a local import or a previously reviewed amount.
  const added = verified.filter(row=>!local.some(prior=>prior.owner===row.owner));
  return {status:added.length?'added':'known',added};
}

// Explicit single-signature review bypasses the incremental cache without
// moving a cursor. The result stays separate until the user accepts the diff.
export async function reviewTransaction(config, request, rows, review) {
  const {signature, mint} = review;
  const owners = new Set(addresses(config,'solana'));
  const local = rows.filter(row => row.signature === signature && owners.has(row.owner));
  check(solSignature(signature) && solKey(mint) && local.some(row => row.deltas[mint]),
    '找不到指定的本機交易');
  const tx = await finalizedTrade(rpcAt(endpoints(config).solana,request),signature,local);
  if (tx == null) return null;
  check(tx.meta && tx.meta.err === null && Array.isArray(tx.meta.preTokenBalances) &&
    Array.isArray(tx.meta.postTokenBalances) &&
    [...tx.meta.preTokenBalances,...tx.meta.postTokenBalances].some(t=>t.mint===mint && owners.has(t.owner)),
    '無法核對此代幣的交易前後餘額，保留原紀錄');
  const verified = solanaRows({...tx,blockTime:tx.blockTime ?? local[0].time},owners);
  const matches = verified.filter(row=>row.deltas[mint]);
  const legs = matches.map(row=>({owner:row.owner,delta:row.deltas[mint]}));
  const prior = local.filter(row=>row.deltas[mint]);
  const different = prior.length !== legs.length ||
    legs.some(leg=>!prior.some(row=>row.owner===leg.owner && row.deltas[mint]===leg.delta));
  const result = {signature,mint,legs,different,slot:tx.slot,time:matches[0]?.time || local[0].time,at:Date.now()};
  // Old journals may only have the stock quantity. Offer a separate,
  // opt-in repair only for a matching, unambiguous single-token purchase.
  if (!different && !CASH.has(mint) && legs.reduce((n,l)=>n+l.delta,0)>0 &&
      !local.some(r=>Object.keys(r.deltas).some(k=>CASH.has(k))) &&
      transactionPayment(verified,signature).usd > 0) {
    const payments = verified.flatMap(row=>Object.entries(row.deltas)
      .filter(([key])=>CASH.has(key)).map(([key,delta])=>({owner:row.owner,mint:key,delta})));
    const candidate = addPayments(local,{signature,payments,slot:tx.slot});
    if (transactionPayment(candidate,signature).usd > 0) {
      result.payments = payments;
      result.different = true;
    }
  }
  return result;
}

function addPayments(rows, {signature,payments,slot}) {
  const local = rows.filter(r=>r.signature===signature);
  check(local.length && !local.some(r=>Object.keys(r.deltas).some(k=>CASH.has(k))), '付款紀錄已變更，請重新核對');
  const byOwner = new Map(local.map(row=>[row.owner,{...row,deltas:{...row.deltas}}]));
  for (const {owner,mint,delta} of payments) {
    check(CASH.has(mint) && Number.isFinite(delta),'付款紀錄無效');
    if (!byOwner.has(owner)) byOwner.set(owner,{signature,owner,slot,time:local[0].time,deltas:{}});
    byOwner.get(owner).deltas[mint] = delta;
  }
  return [...rows.filter(r=>r.signature!==signature), ...byOwner.values()]
    .sort((a,b)=>b.time-a.time || (b.slot||0)-(a.slot||0));
}

export function applyReview(rows, review) {
  if (review.payments) return addPayments(rows,review);
  const {signature,mint,legs,slot,time} = review;
  const changes = new Map(legs.map(leg=>[leg.owner,leg.delta]));
  const updated = [];
  for (const row of rows) {
    if (row.signature !== signature) {
      updated.push(row);
      continue;
    }
    const deltas = {...row.deltas};
    delete deltas[mint];
    if (changes.has(row.owner)) deltas[mint] = changes.get(row.owner);
    changes.delete(row.owner);
    if (Object.keys(deltas).length) updated.push({...row,deltas});
  }
  const stamp = rows.find(row=>row.signature===signature)?.time ?? time;
  for (const [owner,delta] of changes) updated.push({signature,owner,slot,time:stamp,deltas:{[mint]:delta}});
  return updated.sort((a,b)=>b.time-a.time || (b.slot||0)-(a.slot||0));
}

// Only append a receipt if the finalized transaction confirms the exact
// owner, time, slot and single debit. Prior values are never replaced here.
async function stockReceipt(read,prior) {
  const tx = await finalizedTrade(read,prior.signature,[prior]);
  if (tx?.meta?.err !== null || tx.blockTime * 1000 !== prior.time) return;
  const [row] = solanaRows(tx,new Set([prior.owner]));
  const [cash] = Object.keys(prior.deltas);
  if (row?.deltas[cash] !== prior.deltas[cash]) return;
  const received = Object.keys(row.deltas).filter(m=>m!==cash);
  if (received.length !== 1 || !isXStock(received[0]) || row.deltas[received[0]] <= 0) return;
  return {...prior,deltas:{...prior.deltas,[received[0]]:row.deltas[received[0]]}};
}

/**
 * Incrementally synchronize one owner, checkpointing into its private state.
 * Each watched address (wallet or token account) has its own high-water mark.
 * A full page leaves a (before, until) range to walk next. Recording that range
 * and queuing the details BEFORE advancing the mark avoids skipping a page
 * after process death, an unavailable transaction or an interrupted save.
 */
export async function syncTransactions(owner, endpoint, state, request, onProgress = () => {}, options = {}) {
  const {limit = 40, pageSize = 100, accounts = [], memo, drain = false} = options;
  check(solKey(owner) && accounts.every(solKey), '請確認 Solana 錢包或代幣帳戶地址');
  check(!state.owner || state.owner === owner, '交易快取與錢包不符');
  check(Number.isInteger(limit) && limit > 0 && Number.isInteger(pageSize) &&
    pageSize >= 1 && pageSize <= 1000, '同步筆數有誤');
  // The shared request policy also paces balance, stake and cross-owner calls.
  let dirty = false;
  const read = rpcAt(endpoint, (url, body, _, policy) => request(url, body, () => dirty ? checkpoint() : undefined, policy));

  const sources = [...new Set([owner, ...accounts])];
  state.owner = owner;
  state.rows = state.rows || [];
  state.pending = state.pending || [];
  state.checked = state.checked || []; // completed signatures with no SPL change
  state.cursors = state.cursors || {};
  state.complete = false;
  const seen = new Set(state.checked);
  // Revisit recent hits cached as having no changes or only a stablecoin
  // debit. Only finalized transaction data can supply the missing receipt.
  const empty = new Set(options.recent ? state.checked : []);
  const payments = new Map();
  for (const row of state.rows) {
    seen.add(row.signature);
    empty.delete(row.signature);
    if (!options.recent || row.owner !== owner || !Number.isSafeInteger(row.slot)) continue;
    const mints = Object.keys(row.deltas);
    if (mints.length === 1 && CASH.has(mints[0]) && row.deltas[mints[0]] < 0) payments.set(row.signature,row);
  }
  // A local import between refreshes may have supplied a pending transaction.
  state.pending = state.pending.filter(item => {
    if (seen.has(item.signature)) return false;
    seen.add(item.signature);
    return true;
  });
  const cursor = source => state.cursors[source] || { head: null, ranges: [] };
  function checkpoint() {
    dirty = false;
    // Don't mutate the caller's last successful save if a later write fails.
    // Rows, queued items and ranges themselves are immutable after creation.
    const cursors = {};
    for (const [key, c] of Object.entries(state.cursors)) {
      cursors[key] = { head: c.head, ranges: c.ranges.slice() };
    }
    return onProgress({...state, cursors, rows: state.rows.slice(), checked: state.checked.slice(),
      pending: state.pending.slice()});
  }

  let processed = 0, scanned = 0, more = !options.repairOnly, repairing = !!options.repairOnly;
  const deferred = new Set();
  function meter() {
    options.onMeter?.({current:processed, total:processed + state.pending.length, more,
      deferred:deferred.size, repairing});
  }
  meter();
  const walked = new Set();
  async function scan(source, older) {
    const current = cursor(source);
    const {before, until} = older ? current.ranges[0] : {until: current.head};
    const params = { ...finalized, limit: pageSize };
    if (options.minContextSlot) params.minContextSlot = options.minContextSlot;
    if (before) {
      const key = source + ':' + before;
      check(!walked.has(key), '節點重複回傳同一頁交易，已保留進度');
      walked.add(key);
      params.before = before;
    }
    // A previously incomplete index can put a fill *behind* our saved head.
    // On explicit repair, overlap one page without changing older ranges.
    const overlap = !older && options.recent && until;
    if (until && !overlap) params.until = until;
    let page = await read('getSignaturesForAddress', [source, params]);
    // A lagging address index can return a valid empty page. Only a manual
    // repair with an approved fallback may try another provider for it.
    if (!older && options.recent && options.hasBackup && Array.isArray(page) && !page.length) {
      page = await read('getSignaturesForAddress', [source, params], {alternate:true,retry:true});
    }
    check(Array.isArray(page) && page.length <= pageSize);
    const queue = [], rechecked = new Set();
    let tail, reachedHead = false;
    for (const item of page) {
      check(solSignature(item?.signature) && item.signature !== before, '交易簽章或分頁游標有誤');
      check((item.slot == null || Number.isSafeInteger(item.slot)) &&
        (item.blockTime == null || Number.isSafeInteger(item.blockTime)), '交易分頁資料不完整');
      if (item.signature === until) {
        reachedHead = true;
        if (!overlap) break;
      }
      tail = item.signature;
      if (item.err != null) continue;
      if (!older && empty.delete(tail)) {
        rechecked.add(tail);
        seen.delete(tail);
      }
      if (!older && payments.has(tail)) {
        const prior = payments.get(tail);
        payments.delete(tail);
        if (item.slot != null && item.slot !== prior.slot) continue;
        const complete = await stockReceipt(read,prior);
        if (!complete) continue;
        state.rows[state.rows.indexOf(prior)] = complete;
        options.onReceipt?.();
      }
      if (seen.has(tail)) continue;
      seen.add(tail);
      queue.push({signature: tail, blockTime: item.blockTime, slot: item.slot});
    }
    if (rechecked.size) state.checked = state.checked.filter(key=>!rechecked.has(key));
    if (older) current.ranges.shift();
    else if (page.length) current.head = page[0].signature;
    if (!reachedHead && tail && page.length === pageSize) current.ranges.unshift({before: tail, until});
    state.cursors[source] = current;
    if (older) state.pending.push(...queue);
    else state.pending.unshift(...queue);
    if (!older) scanned++;
    more = scanned < sources.length || sources.some(key => cursor(key).ranges.length > 0);
    meter();
    if (page.length || older) await checkpoint();
  }
  const watched = new Set([owner,...(options.owners || [])]);
  async function detail(item) {
    let tx = memo?.get(item.signature);
    if (!tx) {
      const value = await read('getTransaction', [item.signature, transactionOptions], item.retry?{retry:true}:undefined);
      if (value == null) return null; // Archive may be temporarily unavailable.
      check(value.transaction?.signatures?.[0] === item.signature &&
        (value.slot == null || item.slot == null || value.slot === item.slot), '交易簽章或區塊不符');
      if (item.receipt && (value.slot == null || !value.blockTime || value.meta?.err === undefined)) return null;
      // Only keep fields needed for decoding, even in the optional per-run
      // memory shared by multiple owners. Discard instructions and logs.
      tx = {signature: item.signature, slot: value.slot ?? item.slot,
        blockTime: value.blockTime ?? item.blockTime, meta: value.meta && {
          err: value.meta.err, preTokenBalances: value.meta.preTokenBalances,
          postTokenBalances: value.meta.postTokenBalances
        }};
      if (memo) {
        if (memo.size >= 128) memo.delete(memo.keys().next().value);
        memo.set(item.signature, tx);
      }
    }
    check(tx.slot == null || (Number.isSafeInteger(tx.slot) && tx.slot >= 0));
    if (item.receipt) {
      check(Number.isSafeInteger(tx.slot) && (item.slot == null || item.slot === tx.slot), '交易簽章或區塊不符');
      if (tx.meta?.err === undefined || !tx.blockTime) {
        memo?.delete(item.signature);
        return null;
      }
    }
    // A transfer can be indexed only under the sending wallet and
    // the recipient's token account. Keep both sides when known.
    const changes = solanaRows(tx, watched);
    for (const row of changes) if (row.owner !== owner) options.onRelated?.(row);
    return changes.filter(row => row.owner === owner);
  }

  const unavailable = new Set();
  async function readBatch(batch) {
    for (let i = 0; i < batch; i++) {
      const item = state.pending[0];
      let rows;
      try { rows = await detail(item); }
      catch (error) {
        if (error instanceof DetailQueryError) {
          // Finish other signatures and older pages first. Do not count this
          // signature as checked or turn a provider error into an empty trade.
          if (!repairing) deferred.add(item.signature);
          rows = null;
        } else {
          if (!error.retryable && error.name !== 'AbortError') state.pending.push({...state.pending.shift(), retry:true});
          await checkpoint();
          throw error;
        }
      }
      state.pending.shift();
      if (rows == null) {
        unavailable.add(item.signature);
        state.pending.push({...item,retry:true});
        meter();
      } else {
        if (rows.length) state.rows.push(...rows);
        else state.checked.push(item.signature);
        processed++;
        meter();
      }
      dirty = true;
      if ((i + 1) % 5 === 0 && i + 1 < batch) await checkpoint();
    }
    state.rows.sort((a,b) => b.time - a.time || (b.slot || 0) - (a.slot || 0));
  }

  // Confirmed fills have their own signatures. Save their finalized deltas
  // even if the address index is lagging or the first page is unavailable.
  if (!options.repairOnly) {
    const receipts = state.pending.filter(item => item.receipt);
    if (receipts.length) {
      state.pending = [...receipts, ...state.pending.filter(item => !item.receipt)];
      await readBatch(receipts.length);
      await checkpoint();
    }
    for (const source of sources) await scan(source, false);
  }
  // Scan new heads once. Continue from saved ranges between batches so an
  // active address cannot starve older history. A null archive reply is not
  // a 429. Leave that signature pending rather than spinning on it forever.
  const priority = item => unavailable.has(item.signature) ? 2 : item.retry ? 1 : 0;
  for (;;) {
    let pages = 3;
    for (const source of sources) {
      while (cursor(source).ranges.length && pages > 0 &&
             state.pending.filter(x => !x.retry).length < limit) {
        pages--;
        await scan(source, true);
      }
    }
    state.pending.sort((a,b) => priority(a) - priority(b));
    await readBatch(Math.min(limit, state.pending.length - unavailable.size));
    const hasOlder = sources.some(key => cursor(key).ranges.length);
    state.complete = !state.pending.length && !hasOlder;
    await checkpoint();
    if (!drain) break;
    if (!hasOlder && state.pending.length === unavailable.size) {
      if (!deferred.size) break;
      // One quick repair pass before advancing to the next owner. Further
      // retries are scheduled across owners with backoff by the coordinator.
      for (const signature of deferred) unavailable.delete(signature);
      deferred.clear();
      repairing = true;
      meter();
    }
  }
  return state;
}
