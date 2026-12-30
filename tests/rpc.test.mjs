import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressChains, endpoints, readBalances, syncTransactions, solscanSignatures } from '../app/src/main/assets/rpc.js';

// Fully synthetic keys and mocked calls. No live blockchain request in this suite.
const owner = 'A'.repeat(44), bob = 'B'.repeat(44), mint = 'M'.repeat(44);
const account = 'C'.repeat(44), stake = 'D'.repeat(44);
const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const node = 'https://node.test/path?apikey=example';
const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const sig = n => alphabet[n].repeat(88);
const header = n => ({signature:sig(n), slot:n, blockTime:1700000000+n, err:null});
const token = (owner, mint, amount, accountIndex = 1) =>
  ({ owner, mint, accountIndex, uiTokenAmount: {amount:String(amount), decimals:6} });
const tx = n => ({
  transaction: {signatures:[sig(n)]}, slot:n, blockTime:1700000000+n,
  meta: {err:null, preTokenBalances:[token(owner,usdc,120000000,2)],
    postTokenBalances:[token(owner,mint,n*1000000), token(bob,mint,2000000,3)]}
});
const clone = value => JSON.parse(JSON.stringify(value));
const config = {solana:{endpoint:node, addresses:[owner,owner],
  portfolios:[{tokens:{[mint]:{symbol:'XYZx'}}}]}, include_spl:true, include_sol_stake:true};

test('guided entry detects only supported public address formats and leaves the EVM choice open', () => {
  assert.deepEqual(addressChains(' '+owner+'\n'),['solana']);
  for(const [prefix,chain] of Object.entries({celestia:'tia',sei:'sei',osmo:'osmosis'})){
    const address=prefix+'1'+'x'.repeat(32);
    assert.deepEqual(addressChains(address),[chain]);
    assert.deepEqual(Object.keys(endpoints({[chain]:{addresses:[address]}})),[chain]);
  }
  for(const prefix of ['umee','ux'])assert.deepEqual(addressChains(prefix+'1'+'q'.repeat(38)),[])
  assert.deepEqual(addressChains('0x'+'aB'.repeat(20)),['ethereum','arbitrum']);
  for(const input of ['', 'invalid', owner+' '+bob, 'secret seed words', '0x'+'a'.repeat(64), 'X'.repeat(88)])
    assert.deepEqual(addressChains(input),[]);
});

function fixture(index, get = tx) {
  const calls = [], details = [];
  const request = async (url, {jsonrpc,id,method,params}) => {
    assert.equal(url,node);
    assert.equal(jsonrpc,'2.0');
    assert.ok(Number.isInteger(id));
    calls.push({method,params});
    const [key, opts] = params;
    assert.equal(opts.commitment, 'finalized');
    if (method === 'getSignaturesForAddress') {
      const list = index[key].map(n => typeof n === 'number' ? header(n) : n);
      const start = opts.before ? list.findIndex(v => v.signature === opts.before) + 1 : 0;
      const end = opts.until ? list.findIndex(v => v.signature === opts.until) : list.length;
      if (opts.before) assert.ok(start > 0);
      assert.ok(end >= 0);
      return {id,result:list.slice(start,end).slice(0,opts.limit)};
    }
    assert.equal(method,'getTransaction');
    assert.equal(opts.encoding,'jsonParsed');
    assert.equal(opts.maxSupportedTransactionVersion,1);
    const n = alphabet.indexOf(key[0]);
    details.push(n);
    return {id,result:await get(n)};
  };
  return {request,calls,details};
}

test('only eligible HTTPS nodes with configured addresses are exposed', async () => {
  assert.deepEqual(endpoints(config),{solana:node});
  assert.deepEqual(endpoints({solana:{addresses:[owner]}}), {solana:'https://api.mainnet-beta.solana.com/'});
  const eth = '0x'+'a'.repeat(40);
  assert.deepEqual(endpoints({ethereum:{addresses:[eth],endpoint:node},arbitrum:{addresses:[eth]}}), {ethereum:node});
  for (const endpoint of ['http://localhost','https://user:p@node.test','https://node.test/#x',
    'https://node.test/foo%2fbar','https://node.test//nested','https://host.test/?token=a&token=b']) {
    assert.deepEqual(endpoints({solana:{addresses:[owner], endpoint}}), {});
  }
  let calls = 0;
  await assert.rejects(readBalances({solana:{addresses:[owner,'placeholder']}},'solana',() => ++calls));
  await assert.rejects(syncTransactions(owner, 'http://node.test', {}, () => ++calls));
  assert.equal(calls, 0);
});

test('native stake account counted once, SPL programs aggregated, tracked account IDs returned', async () => {
  const calls = [], accounts = {};
  const result = await readBalances(config, 'solana', async (url,body) => {
    assert.equal(url, node);
    const {method,params} = body;
    calls.push(method);
    if (method === 'getBalance') return {result:{value:1500000000}};
    if (method === 'getProgramAccounts') {
      assert.equal(params[1].filters[0].memcmp.bytes,owner);
      assert.ok([12,44].includes(params[1].filters[0].memcmp.offset));
      const info = {meta:{authorized:{staker:owner,withdrawer:owner}}};
      return {result:[{pubkey:stake,account:{lamports:2500000000,data:{parsed:{info}}}}]};
    }
    assert.equal(params[2].encoding,'jsonParsed');
    const legacy = params[1].programId.startsWith('Tokenkeg');
    const entry = (mint, pubkey, amount) => ({pubkey,account:{data:{parsed:{info:{
      mint, owner,tokenAmount:{amount,decimals:6}
    }}}}});
    return {result:{value:legacy ? [entry(usdc,bob,'6000000')] :
      [entry(mint,account,'2000000'),entry(mint,stake,'500000')]}};
  },{accounts});
  assert.deepEqual(result,{'@native':4,[mint]:2.5,[usdc]:6});
  assert.deepEqual(accounts,{[owner]:[account,stake]});
  assert.deepEqual(calls,['getBalance','getTokenAccountsByOwner','getTokenAccountsByOwner',
    'getProgramAccounts','getProgramAccounts']);
});

test('stake failure requires an explicit partial-data warning or atomic rejection', async () => {
  const cfg = {...config,include_spl:false};
  const request = async (_,body) => body.method === 'getBalance' ?
    {result:{value:1e9}} : {error:{message:'internal-node-error'}};
  await assert.rejects(readBalances(cfg,'solana',request),/getProgramAccounts/);
  let warning;
  const balances = await readBalances(cfg,'solana',request,{onWarning:s => {warning=s;}});
  assert.equal(balances['@native'],1);
  assert.match(warning,/質押/);
  assert.ok(!warning.includes('internal-node-error'));
  await assert.rejects(readBalances(cfg,'solana',async()=>({result:{value:'NaN'}})));
});

test('next refresh uses until, reads only new details, includes incoming token-account transfers', async () => {
  const index = {[owner]:[3,2,1],[account]:[3,2,1]};
  const {calls,request,details} = fixture(index);
  const options = {accounts:[account,account]};
  const first = await syncTransactions(owner,node,{},request,undefined,options);
  assert.equal(first.complete,true);
  assert.deepEqual(details,[3,2,1]);
  assert.deepEqual(first.rows[0],{owner,signature:sig(3),time:1700000003000,slot:3,deltas:{[usdc]:-120,[mint]:3}});
  index[owner].unshift(5);
  index[account].unshift(5,4);
  const second = await syncTransactions(owner,node,clone(first),request,undefined,options);
  assert.deepEqual(details.slice(3).sort(), [4,5]);
  assert.equal(calls[5].params[1].until,sig(3));
  assert.equal(calls[6].params[1].until,sig(3));
  assert.deepEqual(second.rows.map(r => r.slot),[5,4,3,2,1]);
  const third = await syncTransactions(owner,node,clone(second),request,undefined,options);
  assert.equal(details.length,5);
  assert.deepEqual(third,second);
});

test('manual Solscan recovery parses only public mainnet transaction links locally',()=>{
  const url='https://solscan.io/tx/'+sig(1);
  assert.deepEqual(solscanSignatures('  '),[]);
  assert.deepEqual(solscanSignatures(url+'\n'+url+'?cluster=mainnet-beta'),[sig(1)]);
  for(const invalid of [sig(1),'https://solscan.io/account/'+sig(1),'https://solscan.io.evil.test/tx/'+sig(1),
    'https://solscan.io/tx/0','https://user@solscan.io/tx/'+sig(1),url+'?cluster=devnet',url+'?key=secret',
    url+'#fragment',url+'\nsecret',Array(11).fill(url).join('\n')])
    assert.equal(solscanSignatures(invalid),null);
});

test('a token-account hit can repair a checked signature or an exact debit but cannot change a different payment',async()=>{
  const ge='XsfsBjSZoXXKJsxoSt8TyLYsjhBAKFaDPZTCQbFRirP';
  const index={[owner]:[5],[account]:[5,4,3,2,1]};
  const old=n=>({owner,signature:sig(n),time:header(n).blockTime*1000,slot:n,deltas:{[usdc]:-120}});
  const state={checked:[sig(5)],rows:[old(4),{...old(3),deltas:{[usdc]:-119}},old(2),old(1)]};
  const {request,details}=fixture(index,n=>{
    const fill=tx(n);
    fill.meta.postTokenBalances[0].mint=ge;
    if(n===2)fill.meta.postTokenBalances.push(token(owner,mint,1,4));
    if(n===1)fill.meta.err={failure:true};
    return fill;
  });
  const options={accounts:[account],recent:true,drain:true};
  const result=await syncTransactions(owner,node,state,request,undefined,options);
  assert.equal(result.rows.length,5);
  assert.deepEqual(result.checked,[]);
  assert.deepEqual(result.rows.map(r=>r.deltas[ge]),[5,4,undefined,undefined,undefined]);
  assert.deepEqual(result.rows.map(r=>r.deltas[usdc]),[-120,-120,-119,-120,-120]);
  await syncTransactions(owner,node,result,request,undefined,options);
  assert.equal(result.rows.length,5);
  assert.equal(details.filter(n=>n>=4).length,2);
});

test('only a recent repair with approved backup retries an empty history page on another provider',async()=>{
  for(const [recent,hasBackup] of [[false,true],[true,false],[true,true]]){
    let checks=0;
    const request=async(url,{method},checkpoint,policy)=>{
      if(method==='getTransaction')return {result:tx(1)};
      checks++;
      return {result:policy?.alternate?[header(1)]:[]};
    };
    const result=await syncTransactions(owner,node,{},request,undefined,{recent,hasBackup});
    assert.equal(result.rows.length,Number(recent&&hasBackup));
    assert.equal(checks,1+Number(recent&&hasBackup));
  }
});

test('explicit recent repair overlaps the saved head without duplicating older ranges or previous fills',async()=>{
  const index={[owner]:[7,5,4,3,2,1],[account]:[7,5]};
  const {request,details}=fixture(index);
  const options={pageSize:4,accounts:[account],limit:2};
  const state=await syncTransactions(owner,node,{},request,undefined,options);
  assert.deepEqual(state.cursors[owner].ranges,[{before:sig(3),until:null}]);
  index[owner].splice(1,0,6);
  index[account].splice(1,0,6);
  const repaired=await syncTransactions(owner,node,state,request,undefined,{...options,recent:true,drain:true});
  assert.equal(repaired.complete,true);
  assert.deepEqual(repaired.rows.map(r=>r.slot),[7,6,5,4,3,2,1]);
  assert.equal(details.length,7);
  assert.deepEqual(repaired.cursors[owner],{head:sig(7),ranges:[]});
  await syncTransactions(owner,node,repaired,request,undefined,{...options,recent:true,drain:true});
  assert.equal(details.length,7);
});

test('a mismatched or unconfirmed receipt cannot create a journal entry',async()=>{
  for(const change of [{slot:3},{transaction:{signatures:[sig(3)]}},{meta:{...tx(2).meta,err:undefined}},
    {meta:{...tx(2).meta,err:{InstructionError:[4,{Custom:1}]}}}]){
    const {request}=fixture({[owner]:[]},()=>({...tx(2),...change}));
    const state={pending:[{signature:sig(2),slot:2,receipt:true}]};
    const run=syncTransactions(owner,node,state,request);
    if(change.slot||change.transaction)await assert.rejects(run,/交易簽章或區塊不符/);
    else await run;
    assert.deepEqual(state.rows,[]);
    if(!change.meta?.err)assert.equal(state.pending.length,1);
  }
});

test('bounded backfill resumes while new pages appear and leaves no holes', async () => {
  const index = {[owner]:[7,6,5,4,3,2,1]};
  const {calls,request,details} = fixture(index);
  const run = s => syncTransactions(owner,node,clone(s),request,undefined,{limit:2,pageSize:2});
  let state = await run({});
  assert.equal(state.complete,false);
  assert.deepEqual(details,[7,6]);
  assert.deepEqual(state.cursors[owner].ranges,[{before:sig(6),until:null}]);
  index[owner].unshift(12,11,10,9,8);
  for (let i=0; i<10 && !state.complete; i++) state = await run(state);
  assert.ok(calls.some(c => c.params[1].before === sig(11) && c.params[1].until === sig(7)));
  assert.equal(state.complete,true);
  assert.equal(details.length,12);
  assert.deepEqual(state.rows.map(r => r.slot),index[owner]);
});

test('interruption after checkpoint resumes without refetching persisted details', async () => {
  const {request,details} = fixture({[owner]:[8,7,6,5,4,3,2,1]});
  let saved;
  await assert.rejects(syncTransactions(owner,node,{},request,state => {
    saved = clone(state);
    if (state.rows.length === 5) throw new Error('stopped');
  }), /stopped/);
  assert.equal(saved.pending.length,3);
  assert.equal(saved.complete,false);
  const result = await syncTransactions(owner,node,saved,request);
  assert.equal(result.rows.length,8);
  assert.equal(result.complete,true);
  assert.deepEqual(details,[8,7,6,5,4,3,2,1]);
});

test('unavailable details retry next run, known failed signatures and unchanged transfers stay skipped', async () => {
  const failed = {...header(4),err:{InstructionError:[0,0]}};
  let available = false;
  const {request,details} = fixture({[owner]:[failed,3,2,1]}, n => {
    if (n === 3 && !available) return null;
    const value = tx(n);
    if (n === 2) value.meta.postTokenBalances = value.meta.preTokenBalances;
    return value;
  });
  const first = await syncTransactions(owner,node,{},request);
  assert.equal(first.complete,false);
  assert.deepEqual(first.pending.map(v=>v.slot),[3]);
  assert.deepEqual(first.rows.map(r=>r.slot),[1]);
  assert.deepEqual(first.checked,[sig(2)]);
  available = true;
  const next = await syncTransactions(owner,node,clone(first),request);
  assert.equal(next.complete,true);
  assert.deepEqual(details,[3,2,1,3]);
  assert.deepEqual(next.rows.map(r=>r.slot),[3,1]);
});

test('a transport error checkpoints known records and keeps the missing signature retryable', async () => {
  let fail = true;
  const {request,details} = fixture({[owner]:[3,2,1]},n => {
    if (n === 2 && fail) throw new Error('offline');
    return tx(n);
  });
  let saved;
  await assert.rejects(syncTransactions(owner,node,{},request,s=>{saved=clone(s);}),/offline/);
  assert.deepEqual(saved.rows.map(v=>v.slot),[3]);
  assert.deepEqual(saved.pending.map(v=>v.slot),[1,2]);
  fail = false;
  const state = await syncTransactions(owner,node,saved,request);
  assert.equal(state.complete,true);
  assert.deepEqual(details,[3,2,1,2]);
  assert.deepEqual(state.rows.map(v=>v.slot),[3,2,1]);
});

test('owner cache isolation, in-memory cross-owner dedupe and response identity checks', async () => {
  const options = {memo:new Map()};
  const {request,details} = fixture({[owner]:[1],[bob]:[1]});
  const a = await syncTransactions(owner,node,{},request,undefined,options);
  const b = await syncTransactions(bob,node,{},request,undefined,options);
  assert.deepEqual(details,[1]);
  assert.equal(a.rows[0].deltas[mint],1);
  assert.equal(b.rows[0].deltas[mint],2);
  await assert.rejects(syncTransactions(bob,node,a,request),/快取/);
  const bad = fixture({[owner]:[1]},() => tx(2));
  let saved;
  await assert.rejects(syncTransactions(owner,node,{},bad.request,s=>{saved=clone(s);}),/不符/);
  assert.equal(saved.pending.length,1);
  assert.equal(saved.rows.length,0);
});

test('unavailable first page never starves backfill; local import can settle a missing signature', async () => {
  const {request,details} = fixture({[owner]:[4,3,2,1]},n => n > 2 ? null : tx(n));
  const options = {pageSize:2,limit:2};
  const first = await syncTransactions(owner,node,{},request,undefined,options);
  assert.equal(first.pending.length,2);
  const second = await syncTransactions(owner,node,clone(first),request,undefined,options);
  assert.deepEqual(second.rows.map(v=>v.slot),[2,1]);
  assert.deepEqual(details,[4,3,2,1]);
  second.rows.push({owner,signature:sig(4),slot:4,deltas:{[mint]:1},time:1700000004000});
  const third = await syncTransactions(owner,node,second,request,undefined,options);
  assert.deepEqual(details,[4,3,2,1,3]);
  assert.equal(third.pending.length,1);
  assert.equal(third.rows.length,3);
});

test('later failed writes cannot mutate the prior persisted snapshot', async () => {
  const {request} = fixture({[owner]:[3,2,1]});
  let snapshot;
  await assert.rejects(syncTransactions(owner,node,{},request,s=>{
    if (snapshot) throw Error('disk full');
    snapshot = s;
  }), /disk full/);
  assert.equal(snapshot.pending.length,3);
  assert.equal(snapshot.complete,false);
  assert.deepEqual(snapshot.rows,[]);
  assert.equal((await syncTransactions(owner,node,clone(snapshot),request)).rows.length,3);
});

test('continuous backfill drains ranges and does not loop on unavailable details', async () => {
  const index = {[owner]:Array.from({length:20},(_,i)=>20-i)};
  const {request,details,calls} = fixture(index,n=>n===20?null:tx(n));
  const result = await syncTransactions(owner,node,{},request,undefined,{pageSize:2,limit:3,drain:true});
  assert.equal(details.length,20);
  assert.equal(result.rows.length,19);
  assert.equal(result.complete,false);
  assert.deepEqual(result.pending.map(x=>x.slot),[20]);
  assert.deepEqual(result.cursors[owner].ranges,[]);
  assert.equal(calls.filter(c=>c.method==='getSignaturesForAddress'&&!c.params[1].before).length,1);
  const final = fixture(index);
  assert((await syncTransactions(owner,node,clone(result),final.request,undefined,{drain:true})).complete);
  assert.deepEqual(final.details,[20]);
});

test('a broken node looping between old pages stops without marking history complete', async () => {
  let checkpoint,reads=0;
  const request=async(url,{method,params})=>{
    if(method==='getTransaction')return {result:tx(alphabet.indexOf(params[0][0]))};
    reads++;
    if(reads>8)throw Error('unbounded loop');
    return {result:params[1].before===sig(3)?[header(2),header(1)]:[header(4),header(3)]};
  };
  await assert.rejects(syncTransactions(owner,node,{},request,s=>{checkpoint=s},{pageSize:2,limit:2,drain:true}),/重複回傳/);
  assert.equal(checkpoint.complete,false);
  assert.equal(reads,3);
});

test('getTransaction RPC errors defer just the affected signature, then repair after older pages', async () => {
  const index={[owner]:Array.from({length:11},(_,i)=>11-i)};
  const backend=fixture(index);
  const calls=[],progress=[];
  const request=async(url,body)=>{
    const {method,params,id}=body;
    if(method==='getTransaction'){
      const n=alphabet.indexOf(params[0][0]);
      calls.push(n);
      if(n===11 && calls.length===1)return {id,error:{code:-32004,message:'secret'}};
    }
    return backend.request(url,body);
  };
  const result=await syncTransactions(owner,node,{},request,undefined,
    {limit:3,pageSize:2,drain:true,onMeter:p=>progress.push(p)});
  assert.deepEqual(calls,[11,10,9,8,7,6,5,4,3,2,1,11]);
  assert.equal(result.rows.length,11);
  assert(result.complete);
  assert(progress.some(p=>p.deferred===1&&p.current===0));
  assert(progress.some(p=>p.repairing&&p.current===10&&p.total===11));
  assert.equal(progress.at(-1).current,11);
  assert(!JSON.stringify(result).includes('secret'));
});

test('persistent getTransaction error, missing result or wrong response ID stay pending across restarts',async()=>{
  const index={[owner]:[5,4,3,2,1]};
  const backend=fixture(index);
  const calls=[];
  let saved;
  const request=async(url,body)=>{
    if(body.method==='getTransaction'){
      const n=alphabet.indexOf(body.params[0][0]);
      calls.push(n);
      if(n===4)return {error:{code:-32015}};
      if(n===3)return {id:body.id};
      if(n===2)return {id:body.id+1,result:tx(2)};
    }
    return backend.request(url,body);
  };
  const result=await syncTransactions(owner,node,{},request,s=>{saved=clone(s);},{limit:2,drain:true});
  assert(!result.complete);
  assert.deepEqual(calls,[5,4,3,2,1,4,3,2]);
  assert.deepEqual(saved.pending.map(x=>x.slot),[4,3,2]);
  assert.deepEqual(saved.rows.map(x=>x.slot),[5,1]);
  const next=fixture(index);
  const fixed=await syncTransactions(owner,node,saved,next.request,undefined,{drain:true});
  assert.deepEqual(next.details,[4,3,2]);
  assert.equal(fixed.rows.length,5);
  assert(fixed.complete);
});
