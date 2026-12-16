import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cliBalances, cliCosts, mergeTransactions } from '../app/src/main/assets/chain.js';
import { parseConfig } from '../app/src/main/assets/config.js';
import { buildPortfolio } from '../app/src/main/assets/portfolio.js';

const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const usdt = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
const config = {solana: { addresses: ['alice'] }};
const multiple = {solana: { addresses: ['alice', 'bob'] }};
const t = 1797282000;
const json = JSON.stringify;
const journal = (extra = {}) => ({signature:'s1', time:t, mint:'stock', delta:1, ...extra});
const token = (owner, mint, amount, accountIndex, decimals=6) =>
  ({ owner, mint, accountIndex, uiTokenAmount: {amount, decimals} });
const getTx = (before, after) => ({
  blockTime: t, slot: 10, transaction: {signatures: ['s1']},
  meta: {err:null, preTokenBalances:before, postTokenBalances:after}
});
const example = name => readFileSync(new URL('../examples/' + name, import.meta.url), 'utf8');

test('CLI cache amounts stay in human units and count stake, escrow and rewards once', () => {
  const raw = json({
    sol: {liq:5, stk:2, unbd:1, rewards_native:1, tok_agg:{m:12},
      sol_cost_pnl_by_symbol:{ NVDAx:{cost_usd:33, pnl_usd:-12} }},
    tia: {liq:1, stk:2, unbd:4, rewards_native:8, tok_agg:{utia:1, ibis:5}, reward_tokens:{ibis:1}},
    osmosis: {liq:12, stk:4, tok_agg:{uosmo:12, a:2}, osmosis_orders:{locked:{uosmo:10, a:1}}},
    ethereum: {liq:1.5, tok_agg:{'0xabc':2}, address_balances:{owner:{liq:1.5}}},
    arbitrum: {liq:2, tok_agg:{'0xdf':5}},
    ux: {collateral_value:2, borrowed_value:0}
  });
  const cfg = {...config, tia:{}, osmosis:{}, ethereum:{tokens:{'0xABC':{}}}, arbitrum:{}, ux:{}};
  assert.deepEqual(cliBalances(raw, cfg), {
    solana:{'@native':7, m:12}, tia:{'@native':15, ibis:6},
    osmosis:{'@native':16, a:2},
    ethereum:{'@native':1.5, '0xABC':2}, arbitrum:{'@native':2,'0xdf':5}
  });
  assert.deepEqual(cliBalances(raw, config), { solana:{'@native':7, m:12} });
  assert.deepEqual(cliBalances(raw, parseConfig('tia: { addresses: [example] }')), {tia:{'@native':15, ibis:6}});
  assert.deepEqual(cliCosts(raw), {NVDAx:33});
  assert.deepEqual(cliCosts('{}'), {});
});

test('CLI cache rejects mismatches, invalid quantities and unsafe keys', () => {
  for (const raw of ['bad', '{}', '[]', '{"sol":{"liq":-1}}','{"sol":{"liq":1e1000}}',
    '{"sol":{"tok_agg":{"@native":99}}}','{"sol":{"tok_agg":{"__proto__":7}}}',
    '{"sol":{"tok_agg":{"v":null}}}', '{"sol":{"tok_agg":{"v":false}}}']) {
    assert.throws(() => cliBalances(raw, config));
  }
  for (const n of [null, false, -2, 'Infinity']) {
    assert.throws(() => cliCosts(json({sol:{sol_cost_pnl_by_symbol:{NVDAx:{cost_usd:n}}}})));
  }
});

test('separate mint legs join once across CSV, JSONL and journal imports', () => {
  const input = '\uFEFFsignature,Time,mint,Delta,notes\r\ns1,1797282000,stock,+1,"test, ""quoted"""\r\n' +
    's1,2026-12-15T05:00:00+08:00,USDC,-120.25,"a\nb"\r\n';
  const first = mergeTransactions(input, config);
  assert.deepEqual(first, {added:1, skipped:0, rows:[
    {signature:'s1', time:t*1000, owner:'alice', deltas:{stock:1,[usdc]:-120.25}}]});
  const fresh = {signature:'s2', owner:'alice', time:(t+1)*1000, deltas:{stock:-1, USDT:124}};
  const next = mergeTransactions(json(journal()) + '\n' + json(fresh), config, first.rows);
  assert.deepEqual(next, {added:1,skipped:1,rows:[
    {signature:'s2', owner:'alice', time:(t+1)*1000, deltas:{stock:-1,[usdt]:124}},
    ...first.rows
  ]});
  const again = mergeTransactions(json({transactions:[fresh,journal()]}), config, next.rows);
  assert.deepEqual(again, {added:0,skipped:2,rows:next.rows});
  assert.deepEqual(mergeTransactions(json({rows:next.rows}),config).rows, next.rows);
});

test('overlapping exports may add a new mint, conflicts abort without changing prior rows', () => {
  const rows = mergeTransactions(json(journal()), config).rows;
  const frozen = json(rows);
  const extra = journal({mint:'USDC', delta:-120});
  const merged = mergeTransactions(json(extra), config, rows);
  assert.equal(merged.added,1);
  assert.deepEqual(merged.rows[0].deltas,{stock:1,[usdc]:-120});
  assert.equal(json(rows), frozen);
  for (const conflict of [journal({delta:4}), journal({time:t+1}), journal({delta:-1})]) {
    assert.throws(() => mergeTransactions(json([extra, conflict]), config, rows), /衝突/);
    assert.equal(json(rows), frozen);
  }
  assert.throws(() => mergeTransactions(json([journal({slot:3}),journal({slot:4})]),config), /衝突/);
});

test('Solana getTransaction supports multiple owners, closed accounts, T-2022 and exact integer differences', () => {
  const tx = getTx([
    token('alice', 'stock', '12345678912345678900', 1, 9),
    token('alice', 'closed', '2000000', 2),
    token('bob', 'stock', '12345678912345678901', 3, 9),
    token('alice', 'fixed', '1200000',5),
    token('other', 'stock', '3000000',6)
  ],[
    token('alice', 'stock', '12345678912345678901', 1, 9),
    token('bob', 'stock', '12345678912345678900', 3, 9),
    {owner:'alice', mint:'new', uiTokenAmount:{ uiAmountString: '0.24' }},
    {owner:'alice', mint:'fixed', uiTokenAmount:{uiAmount: 1.2}}
  ]);
  const result = mergeTransactions(json([{result:tx}, tx]), multiple);
  assert.equal(result.added,2);
  assert.deepEqual(result.rows, [
    {signature:'s1',time:t*1000,slot:10,owner:'alice',deltas:{stock:1e-9,closed:-2,new:0.24}},
    {signature:'s1',time:t*1000,slot:10,owner:'bob',deltas:{stock:-1e-9}}
  ]);
  assert.equal(mergeTransactions(json(tx), multiple, result.rows).skipped,2);
});

test('multiple token accounts net once. Failed, unrelated and internally offset transactions have no effect', () => {
  const tx = getTx(
    [token('alice','a','1000000',1),token('alice','a','2000000',2)],
    [token('alice','a','3000000',3)]
  );
  const foreign = getTx([], [token('outsider','stock','3000000',1)]);
  const failed = {...foreign,meta:{err:{InstructionError:[0,1]}}};
  assert.deepEqual(mergeTransactions(json([tx,failed,foreign]),config),{rows:[],added:0,skipped:3});
});

test('ambiguous, unrelated and malformed transaction files fail closed', () => {
  assert.throws(() => mergeTransactions(json(journal()), multiple), /owner/);
  assert.throws(() => mergeTransactions(json(journal({owner:'other'})), config), /owner/);
  assert.throws(() => mergeTransactions(json(journal()), {}), /Solana/);
  for (const tx of [journal({delta:true}), journal({time:'2026-02-30T00:00:00Z'}),
    journal({delta:'NaN'}), journal({time:'2026-12-13'}),journal({signature:' '}),
    journal({mint:'__proto__'}), journal({mint:'foo',deltas:{foo:1}}),
    journal({delta:null}), getTx([], [token(undefined,'stock','1',1)]),
    getTx([], [token('alice','stock','1',1),token('alice','stock','1',1)]),
    {result:null}, {result:{meta:{}}}, []]) {
    assert.throws(() => mergeTransactions(json(tx), config));
  }
  for (const raw of ['signature,time,mint,delta\nabc,1797282000,a,"1',
    'signature,time,mint,delta\na,1,2', '  ', '{bad}', '1,2,3\n4,5,6', json(journal())+'\n{']) {
    assert.throws(() => mergeTransactions(raw,config));
  }
});

test('bundled examples build an offline portfolio and re-import without doubling anything', () => {
  const cfg = parseConfig(example('config.yml'));
  const holdings = cliBalances(example('wallet_cache.json'),cfg);
  const files = ['01-buy.csv','02-sell.jsonl','03-same-buy.json'];
  let rows = [], added = 0;
  for (const file of [...files, ...files]) {
    const tx = mergeTransactions(example('trades/' + file), cfg, rows);
    rows = tx.rows;
    added += tx.added;
  }
  assert.equal(added,2);
  assert.equal(rows.length,2);
  const q = {price:125, time:(t+90000)*1000};
  const p = buildPortfolio(cfg, holdings, rows, () => q, 'USD', q.time);
  assert.equal(p.portfolios[0].cost,240);
  assert.equal(p.portfolios[0].value,250);
  assert.equal(p.portfolios[0].pnl,10);
});

test('overlap of two 5,000-record exports yields exactly 1,000 additions', () => {
  const batch = start => json(Array.from({length:5000},(_,i) =>
    journal({signature:'tx'+(start+i),time:t+start+i})));
  const first = mergeTransactions(batch(0),config);
  const second = mergeTransactions(batch(1000),config,first.rows);
  assert.equal(second.added,1000);
  assert.equal(second.skipped,4000);
  assert.equal(second.rows.length,6000);
  assert.equal(second.rows[0].signature,'tx5999');
});
