import {test} from 'node:test'
import assert from 'node:assert/strict'
import {quotePlan,addedQuotes,runQuoteUpdate} from '../app/src/main/assets/quote-update.js'
import {stockQuote,stockIssues} from '../app/src/main/assets/equities.js'
import {indexFeed} from '../app/src/main/assets/indices.js'
import {getQuote} from '../app/src/main/assets/quotes.js'

const stamp=Math.floor(Date.now()/1000)-5
const asset={coingecko:'spcxx',instrument:{ticker:'SPCX',issuer:'private issuer'},
  qty:333,account:'private public address',mint:'private mint',cost:93}
const stockPlan=()=>quotePlan([asset,{...asset,coingecko:'spacex-xstock'}],'TWD',
  {history:[asset],basket:true,tickers:new Set(['SPCX'])},30)
function chart(symbol,price,type='EQUITY'){
  return {chart:{result:[{meta:{symbol,regularMarketPrice:price,regularMarketTime:stamp,
    currency:type==='CURRENCY'?'TWD':'USD',instrumentType:type}}]}}
}
test('quote plans freeze public identifiers and dates without wallet fields, chart contents or a default stock grant',()=>{
  assert.deepEqual(stockPlan(),{days:30,indices:[],unit:'TWD',ids:['spacex-xstocks'],basket:true,
    charts:[['spacex-xstocks','SPCX']],tickers:['SPCX'],window:null})
  const token=quotePlan([asset],'USD',{history:[asset],basket:false,tickers:new Set()},7,[],
    {from:100,to:200,timeline:[asset]})
  assert.deepEqual(token.window,{from:100,to:200})
  assert(!/private|SPCX/.test(JSON.stringify(token)))
  assert.deepEqual(quotePlan([asset],'USD',null,1,['DJI']),{days:1,indices:['DJI']})
})
test('a startup follow-up adds the new stock and its history without repeating earlier requests',async()=>{
  const held={coingecko:'nvdax',instrument:{ticker:'NVDA'}}
  const wallet=[held,asset]
  const before=quotePlan(wallet,'USD',{history:[held],basket:true,tickers:new Set(['NVDA'])},30)
  const after=quotePlan(wallet,'USD',{history:wallet,basket:true,tickers:new Set(['NVDA','SPCX'])},30)
  const extra=addedQuotes(before,after)
  assert.deepEqual(extra,{...after,ids:[],tickers:['SPCX'],charts:[['spacex-xstocks','SPCX']],automatic:true})
  assert(!JSON.stringify(extra).includes('private'))
  const urls=[],cache={}
  await runQuoteUpdate(extra,cache,{
    async get(url){urls.push(url);return chart('SPCX',125)},save(){},report(){}
  })
  assert.equal(stockQuote(cache,'SPCX','USD').price,125)
  assert.equal(urls.length,1)
  assert.match(urls[0],/\/SPCX\?interval=1h&range=3mo$/)
  assert.equal(addedQuotes(after,after),null)
  assert.equal(addedQuotes(after,before),null)
  assert.equal(addedQuotes(before,{...after,unit:'TWD'}),null)
})
test('a newly held token can add only a chart without stock permission or a duplicate spot request',()=>{
  const before=quotePlan([asset],'USD',{history:[],basket:true,tickers:new Set()},30)
  const after=quotePlan([asset],'USD',{history:[asset],basket:true,tickers:new Set()},30)
  const extra=addedQuotes(before,after)
  assert.deepEqual(extra.ids,[])
  assert.deepEqual(extra.tickers,[])
  assert.deepEqual(extra.charts,[['spacex-xstocks',null]])
  assert(!JSON.stringify(extra).includes('SPCX'))
})
test('background SPCX and FX are saved while tokens wait and the issuer history is skipped',async()=>{
  const saved=[],reports=[],urls=[],cache={bulletins:{test:1}}
  let release,checkpoint
  const pending=new Promise(resolve=>release=resolve)
  const first=new Promise(resolve=>checkpoint=resolve)
  const work=runQuoteUpdate(stockPlan(),cache,{
    async get(url){
      urls.push(url)
      if(url.includes('/simple/price'))return pending
      return url.includes('TWD=X')?chart('TWD=X',32,'CURRENCY'):chart('SPCX',125)
    },
    save(){saved.push(structuredClone(cache));checkpoint()},
    report(...args){reports.push(args)}
  })
  await first
  assert.equal(stockQuote(saved[0],'SPCX','TWD').price,4000)
  release({'spacex-xstocks':{twd:4800,usd:150,last_updated_at:stamp}})
  await work
  assert.equal(getQuote(asset,'TWD',saved.at(-1)).price,4800)
  assert.deepEqual(saved.at(-1).bulletins,{test:1})
  assert.deepEqual(reports.at(-1),[2,0,0,0])
  assert.equal(urls.length,3)
  assert(!urls.some(url=>url.includes('private')||url.includes('market_chart')))
})
test('failed stock requests preserve safe error details and finish the issuer history',async()=>{
  const cache={},reports=[]
  await runQuoteUpdate(stockPlan(),cache,{
    async get(url){
      if(url.includes('TWD=X'))return chart('TWD=X',32,'CURRENCY')
      if(url.includes('/SPCX?'))throw Object.assign(Error('private body'),{status:403})
      if(url.includes('market_chart'))return {prices:[[stamp*1000-40*86400000,4200],[stamp*1000,4800]]}
      return {}
    },
    save(){},report(...args){reports.push(args)}
  })
  assert.equal(stockIssues(cache,'SPCX','TWD')[0].status,403)
  assert(!JSON.stringify(cache).includes('private'))
  assert.equal(getQuote(asset,'TWD',cache).price,4800)
  assert.deepEqual(reports.at(-1).slice(2),[1,1])
})
test('an independent index refresh never requests wallet prices and its error clears after retry',async()=>{
  const cache={},plan=quotePlan([asset],'USD',null,30,['DJI','SOX']),urls=[]
  const feed=indexFeed(cache,()=>{},()=>true)
  let online=false
  const job=()=>runQuoteUpdate(plan,cache,{
    async get(url,index){
      urls.push([url,index])
      if(!online)throw Error('private')
      return chart(url.includes('DJI')?'^DJI':'^SOX',123,'INDEX')
    },save(){},report(){}
  })
  await job()
  assert.equal(feed.quote('SOX').status,'無法取得')
  online=true
  await job()
  assert.equal(feed.quote('SOX').price,123)
  assert(!feed.failed('SOX',0))
  assert.equal(urls.length,4)
  assert(urls.every(([u,index])=>index&&/%5E(DJI|SOX)\?interval=1m&range=1d$/.test(u)))
})
test('cache write failures cannot be reported as completed progress',async()=>{
  const plan=quotePlan([asset],'USD',{history:[asset],tickers:new Set(),basket:true},30)
  let reports=0
  await assert.rejects(runQuoteUpdate(plan,{},{
    get:async()=>({}),save:async()=>{throw Error('disk')},report(){reports++}
  }),/disk/)
  assert.equal(reports,0)
})

test('a later token batch supplies the USD denominator for an already received stock',async()=>{
  const cache={}
  const plan={...stockPlan(),unit:'SOL',charts:[],days:0}
  let release
  const pending=new Promise(resolve=>release=resolve)
  await runQuoteUpdate(plan,cache,{
    async get(url){
      if(url.includes('/SPCX?'))return chart('SPCX',120)
      if(url.includes('ids=spacex-xstocks,solana'))return pending
      return {}
    },
    save(){release({solana:{usd:30,last_updated_at:stamp},'spacex-xstocks':{usd:126,last_updated_at:stamp}})},
    report(){}
  })
  assert.equal(stockQuote(cache,'SPCX','SOL').price,4)
  assert.equal(getQuote(asset,'SOL',cache).price,4.2)
})
