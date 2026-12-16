import {test} from 'node:test'
import assert from 'node:assert/strict'
import {solanaRows,stable,transactionPayment} from '../app/src/main/assets/chain.js'
import {setHoldingCost,parseConfig} from '../app/src/main/assets/config.js'
import {getQuote,refreshPrices} from '../app/src/main/assets/quotes.js'
import {readBalances,reviewTransaction,applyReview} from '../app/src/main/assets/rpc.js'
import {buildPortfolio} from '../app/src/main/assets/portfolio.js'

const mint='Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8'
const owner='A'.repeat(44),payer='B'.repeat(44),signature='C'.repeat(88)
const stock={symbol:'SPCXx',coingecko:'spacex-xstocks'}
const cfg={include_spl:true,solana:{addresses:[owner],tokens:{[mint]:stock}}}
const now=Date.now()-10000
const row=(delta,usd,seq=1)=>({owner,signature:signature+seq,time:now-10000+seq,
  deltas:{[mint]:delta,...(usd?{[stable.USDC]:-usd}:{})}})
const quote=(a,unit)=>a.mint===mint?{price:unit==='TWD'?4800:150,time:now}:{}
function run(qty,rows,currency='USD',raw={}){
  const result=buildPortfolio(cfg,{solana:{[mint]:qty}},rows,quote,currency,now,{}, {},raw)
  const asset=result.assets.find(a=>a.mint===mint)
  return {...asset,total:result.total,equity:result.stockView.assets.find(a=>a.symbol==='SPCX')}
}

test('USDC and USDT purchases retain the actual remaining cost in USD, TWD and merged stock view',()=>{
  const second={...row(2,null,2),deltas:{[mint]:2,[stable.USDT]:-245,[stable.USDC]:5}}
  for(const currency of ['TWD','USD']){
    const rate=currency==='USD'?1:32
    const a=run(2,[row(-2,-270,3),second,row(2,200)],currency)
    assert.equal(a.cost,220*rate)
    assert.equal(a.pnl,80*rate)
    assert.equal(a.equity.cost,a.cost)
    assert.equal(a.equity.pnl,a.pnl)
    assert.equal(a.costInfo.reason,null)
    assert.equal(a.costInfo.usd,220)
  }
})

test('small first fill survives subtraction round-off, real missing base units are not forgiven',()=>{
  const rows=[row(1e-8,1e-6),row(1,120,2)]
  assert.equal(run(1.00000001,rows).cost,120.000001)
  assert.equal(run(1.00000002,rows).costInfo.reason,'opening')
  assert.equal(run(0.99999999,rows).costInfo.reason,'balance')
  assert.equal(run(0.99999999,rows).cost,null)
  const fills=Array.from({length:3000},(_,i)=>row(.001,.12,i))
  assert(Math.abs(run(3,fills).cost-360)<1e-9)
})

test('raw SPL snapshot reconciles scaled quantities without changing the displayed balance',async()=>{
  const breakdown={}
  const balances=await readBalances(cfg,'solana',async(_,{method,params})=>{
    if(method==='getBalance')return {result:{value:0}}
    const tokenAmount={amount:'200000000',decimals:8,uiAmountString:'2.1'}
    const entry={pubkey:payer,account:{data:{parsed:{info:{owner,mint,tokenAmount}}}}}
    return {result:{value:params[1].programId.startsWith('Tokenz')?[entry]:[]}}
  },{breakdown})
  const a=run(balances[mint],[row(2,240)],'USD',breakdown.rawBalances)
  assert.deepEqual(breakdown.rawBalances,{[mint]:2})
  assert.equal(a.qty,2.1)
  assert.equal(a.cost,240)
  assert.equal(a.pnl,75)
})

test('partial costs match only their remaining shares, omit them from whole-position totals and reset on exit',()=>{
  const missing=row(2,null,2)
  const rows=[row(2,200),missing,row(-2,-270,3),row(1,120,4)]
  const a=run(3,rows,'TWD')
  assert.equal(a.costInfo.reason,'payment')
  assert.equal(a.costInfo.signature,missing.signature)
  assert.equal(a.costInfo.covered,2)
  assert.equal(a.costInfo.partCost,220*32)
  assert.equal(a.costInfo.partPnl,80*32)
  for(const item of [a,a.total,a.equity]){
    assert.equal(item.cost,null)
    assert.equal(item.pnl,null)
  }
  const b=run(1,[...rows,row(-3,-399,5),row(1,105,6)])
  assert.equal(b.cost,105)
  assert.equal(b.costInfo.reason,null)
})

test('multiple receipts, extra payments, missing FX, missing history and masked basis remain distinct',()=>{
  for(const [other,reason] of [[1,'multiple'],[-1,'mixed']]){
    const r=row(1,120)
    r.deltas.extra=other
    assert.equal(run(1,[r]).costInfo.reason,reason)
  }
  assert.equal(run(1,[]).costInfo.reason,'empty')
  const query=cfg=>buildPortfolio(cfg,{solana:{[mint]:1}},[row(1,120)],(a,u)=>u==='USD'?{}:quote(a,u),'TWD',now)
    .assets.find(a=>a.mint===mint)
  assert.equal(query(cfg).costInfo.reason,'fx')
  assert.equal(query(cfg).costInfo.usd,120)
  assert.equal(query({...cfg,solana:{tokens:{[mint]:{...stock,hide_cost_pnl:true}}}}).costInfo,null)
})

test('a payment missing from a stock-only journal can be recovered once, only on confirmation',async()=>{
  const old=[{owner,signature,slot:5,time:now,deltas:{[mint]:1}}]
  const leg=(owner,mint,n)=>({owner,mint,uiTokenAmount:{amount:String(n),decimals:6}})
  const tx={slot:5,blockTime:Math.floor(now/1000),transaction:{signatures:[signature]},
    meta:{err:null,preTokenBalances:[leg(payer,stable.USDT,120000000)],postTokenBalances:[leg(owner,mint,1000000)]}}
  const config={...cfg,solana:{...cfg.solana,addresses:[owner,payer]}}
  const check=(rows=old)=>reviewTransaction(config,async()=>({result:tx}),rows,{signature,mint})
  const review=await check()
  assert.equal(run(1,old).cost,null)
  assert.equal(review.payments[0].delta,-120)
  const next=applyReview(old,review)
  assert.equal(run(1,next).cost,120)
  assert.equal(transactionPayment(next,signature).usdt,120)
  assert.equal((await check(next)).different,false)
  assert.throws(()=>applyReview(next,review))
  assert.equal(old.length,1)
  tx.meta.postTokenBalances.push(leg(owner,'other',1))
  assert.equal((await check()).payments,undefined)
  tx.meta.postTokenBalances=[leg(owner,mint,2000000)]
  assert.equal((await check()).payments,undefined)
  assert.equal(solanaRows(tx,new Set([owner]))[0].deltas[mint],2)
})

test('SPCXx aliases use one request and one canonical cache for contemporaneous TWD and USD prices',async()=>{
  const cache={},urls=[]
  const inputs=[stock,{coingecko:'SPCXx'},{coingecko:'spacex-xstock'}]
  assert.equal(await refreshPrices(inputs,'TWD',cache,async url=>{
    urls.push(new URL(url))
    return {'spacex-xstocks':{usd:150,twd:4800,last_updated_at:Math.floor(now/1000)}}
  }),1)
  assert.equal(urls.length,1)
  assert.equal(urls[0].searchParams.get('ids'),'spacex-xstocks')
  assert.equal(urls[0].searchParams.get('vs_currencies'),'twd,usd')
  assert.equal(getQuote(inputs[1],'USD',cache).price,150)
  assert.equal(getQuote(inputs[2],'TWD',cache).price,4800)
})

test('editing total cost preserves rule order, legacy repeated portfolio keys, other mints and flags',()=>{
  const input=`solana:
  tokens:
    M: {symbol: SPCXx, coingecko: spcxx, exclude_from_pnl: true}
  portfolio:
    name: 第一組
    tokens:
      Q: {symbol: NVDAx, coingecko: nvdax}
  portfolio:
    name: 第二組
    tokens:
      - M: {symbol: SPCXx, coingecko: spacex-xstocks, target_pct: 60}
`
  const cost={amount:7400,currency:'TWD'}
  const edited=setHoldingCost(input,'M',cost)
  assert.deepEqual(parseConfig(edited).solana.portfolios[1].tokens.M.manual_cost,cost)
  assert.equal(edited.match(/portfolio:/g).length,2)
  assert.deepEqual(parseConfig(setHoldingCost(edited,'M',null)),parseConfig(input))
  assert.throws(()=>setHoldingCost(input,'Q',{...cost,amount:-1}))
  assert.throws(()=>setHoldingCost(input,'Z',cost))
})

test('SPCXx partial amounts follow the selected price in every stock detail without becoming a total',()=>{
  const config={...cfg,solana:{...cfg.solana,portfolios:[{name:'Space',tokens:cfg.solana.tokens}]}}
  for(const currency of ['TWD','USD']){
    const rate=currency==='USD'?1:32
    for(const live of [false,true]){
      const choice={requested:live,get:()=>({price:90*rate,time:now,series:[]})}
      const model=buildPortfolio(config,{solana:{[mint]:2}},[row(1,100),row(1,null,2)],quote,currency,now,{},choice)
      const token=model.assets.find(a=>a.mint===mint)
      assert.equal(token.costInfo.partCost,100*rate)
      assert.equal(token.costInfo.partPnl,50*rate)
      for(const group of [model.stockView.total,model.stockView.portfolios[0]]){
        const a=group.assets.find(a=>a.symbol==='SPCX')
        assert.equal(a.costInfo.reason,'payment')
        assert.equal(a.costInfo.covered,1)
        assert.equal(a.costInfo.partCost,100*rate)
        assert.equal(a.costInfo.partPnl,(live?-10:50)*rate)
        assert.equal(a.cost,null)
        assert.equal(a.pnl,null)
        assert.equal(group.cost,null)
        assert.equal(group.pnl,null)
      }
    }
  }
})

test('partial shares respect issuer ratios, zero manual cost, scoped portfolios, exclusions and hidden amounts',()=>{
  const second={symbol:'SPCXon',stock_ticker:'SPCX',issuer:'Ondo',shares_per_token:0.5,manual_cost:{amount:0,currency:'USD'}}
  const shares={...stock,shares_per_token:2}
  function merged(flags={},quotePrice=100){
    const tokens={[mint]:shares,O:{...second,...flags}}
    const config={...cfg,solana:{...cfg.solana,tokens,portfolios:[{name:'Only X',tokens:{[mint]:shares}}]}}
    const prices={requested:true,get:()=>({price:quotePrice,time:now,series:[]})}
    return buildPortfolio(config,{solana:{[mint]:3,O:2}},[row(1,100),row(1,null,2)],()=>({}),'USD',now,{},prices,{[mint]:2}).stockView
  }
  const find=g=>g.assets.find(a=>a.symbol==='SPCX'&&!a.excluded)
  const both=merged(), all=find(both), onlyX=find(both.portfolios[0])
  assert.equal(all.qty,7)
  assert.equal(all.costInfo.covered,4)
  assert.equal(all.costInfo.partCost,100)
  assert.equal(all.costInfo.partPnl,300)
  assert.equal(onlyX.costInfo.covered,3)
  assert.equal(onlyX.costInfo.partPnl,200)
  assert.equal(find(merged({exclude_from_subtotal_and_total:true})).costInfo.covered,3)
  assert.equal(find(merged({exclude_from_pnl:true})).costInfo.partPnl,200)
  assert.equal(find(merged({hide_cost_pnl:true})).costInfo,null)
  assert.equal(find(merged({},null)).costInfo.partPnl,null)
  const none=run(2,[row(2,null)]).equity
  assert.equal(none.costInfo.covered,0)
  assert.equal(none.costInfo.partCost,null)
  assert.equal(none.costInfo.partPnl,null)
})
