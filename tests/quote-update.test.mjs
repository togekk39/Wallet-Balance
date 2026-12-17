import {test} from 'node:test'
import assert from 'node:assert/strict'
import {quotePlan,runQuoteUpdate} from '../app/src/main/assets/quote-update.js'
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
