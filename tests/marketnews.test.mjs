import {test} from 'node:test'
import assert from 'node:assert/strict'
import {indexStatus,indexFeed,parseIndex,benchmarks} from '../app/src/main/assets/indices.js'
import {readVotes,portals,bulletinFeed,readProject,readSolanaProposals} from '../app/src/main/assets/bulletins.js'
const now=1780000000000,s=now/1000
const ticker=(id,extra={})=>({chart:{result:[{meta:{instrumentType:'INDEX',symbol:'^'+id,currency:'USD',
  regularMarketPrice:101,regularMarketTime:s-10,previousClose:100,exchangeDataDelayedBy:0,
  currentTradingPeriod:{regular:{start:s-3600,end:s+3600}},...extra},
  timestamp:[s-240,s-180,s-120,s-60],indicators:{quote:[{close:[99,null,100,101]}]}}]}})
const code=url=>url.split('%5E')[1].split('?')[0]
test('fixed US index feeds, previous close over last session and stale/closed states',()=>{
  assert.equal(benchmarks.length,7)
  const q=parseIndex(ticker('GSPC'),'GSPC',1,now)
  assert.deepEqual(q.series.map(p=>p[1]),[99,100,101])
  assert.equal(indexStatus(q,false,now),'即時')
  assert.equal(indexStatus({...q,delay:null},false,now),'盤中')
  assert.equal(indexStatus({...q,delay:15},false,now),'延遲')
  assert.equal(indexStatus({...q,end:now-1},false,now),'休市')
  assert.equal(indexStatus({...q,time:now-150000},false,now),'延遲')
  assert.equal(indexStatus(q,true,now),'快取')
  assert.equal(indexStatus(q,false,now+400000),'快取')
  assert.equal(parseIndex(ticker('SOX',{previousClose:null,chartPreviousClose:82}),'SOX',365,now).previous,null)
  assert.equal(parseIndex(ticker('SOX',{previousClose:null,chartPreviousClose:82}),'SOX',1,now).previous,82)
})
test('index mismatches, invalid times, securities and unsupported symbols rejected',()=>{
  for(const patch of [{regularMarketTime:s+500},{regularMarketTime:s-1000000},{currency:'TWD'},{symbol:'^RUT'},
    {instrumentType:'ETF'},{regularMarketPrice:0}])assert.equal(parseIndex(ticker('DJI',patch),'DJI',1,now),null)
  assert.equal(parseIndex(ticker('AAA'),'AAA',1,now),null)
})
test('Yahoo index fallback retains the encoded benchmark and checks permission before retrying',async()=>{
  for(const revoke of [false,true]){
    let active=true
    const urls=[]
    const feed=indexFeed({},async url=>{
      urls.push(url)
      if(urls.length===1){
        active=!revoke
        throw Object.assign(Error(),{status:403})
      }
      return ticker('GSPC')
    },()=>active,()=>now)
    assert.equal(await feed.refresh(['GSPC','NVDA']),!revoke)
    assert.equal(urls.length,revoke?1:2)
    if(!revoke)assert.equal(urls[1],urls[0].replace('query1.','query2.'))
    assert(urls.every(url=>url.endsWith('/v8/finance/chart/%5EGSPC?interval=1m&range=1d')))
  }
})
test('US benchmarks only send fixed codes, coalesce requests, obey time and retain good quotes on errors',async()=>{
  let t=now,error=false
  const urls=[],feed=indexFeed({},async url=>{
    urls.push(url)
    if(error)throw Object.assign(Error(),{status:429,retryAfterMs:70000})
    return ticker(code(url))
  },()=>true,()=>t)
  const ids=['IXIC','IXIC','NDX','X&key=secret']
  await Promise.all([feed.refresh(ids),feed.refresh(ids)])
  await feed.refresh(ids)
  assert.equal(urls.length,2)
  assert.equal(Math.round(feed.quote('IXIC').change),1)
  assert(urls.every(v=>/^https:\/\/query1.finance.yahoo.com\/v8\/finance\/chart\/%5E(IXIC|NDX)\?interval=1m&range=1d$/.test(v)))
  await feed.refresh(ids,365)
  assert(urls.at(-1).endsWith('interval=1d&range=2y'))
  t+=30000;error=true
  await feed.refresh(ids)
  assert(feed.blocked())
  assert.equal(feed.quote('NDX').status,'快取')
  assert.equal(feed.quote('NDX').price,101)
  assert.equal(await feed.refresh(ids,1,true),false)
  t+=70001;error=false
  assert(await feed.refresh(ids))
  assert(!feed.loading()&&!feed.failed('NDX',1))
})
test('leaving the page stops scheduled index requests and revoked access discards in-flight data',async()=>{
  let enabled=true,count=0
  const cache={},feed=indexFeed(cache,url=>{count++;enabled=false;return ticker(code(url))},()=>enabled,()=>now)
  await feed.refresh(['RUT'],1,false,()=>false)
  assert.equal(count,0)
  await feed.refresh(['RUT','VIX'])
  assert.equal(count,1)
  assert(!cache.indices)
  assert(!feed.loading())
})
test('an older historical snapshot cannot displace a newer level or its reference',async()=>{
  const feed=indexFeed({},async url=>ticker(code(url),url.includes('2y')?{regularMarketTime:s-500,regularMarketPrice:85,previousClose:90}:{}),()=>true,()=>now)
  await feed.refresh(['DJI'])
  await feed.refresh(['DJI'],365)
  assert.equal(feed.quote('DJI').previous,100)
  assert.equal(feed.quote('DJI').price,101)
})
test('a synchronous feed error permits another attempt',async()=>{
  let calls=0
  const feed=indexFeed({},()=>{calls++;throw Error()},()=>true,()=>now)
  await feed.refresh(['RUT']);await feed.refresh(['RUT'])
  assert.equal(calls,2)
})
const voted={id:'71',title:'Test',status:'PROPOSAL_STATUS_VOTING_PERIOD',voting_end_time:'2026-08-16T00:00:00Z',metadata:'https://evil.test/'}
test('Cosmos v1 and legacy proposals use ID only, never an untrusted link',()=>{
  for(const k of ['tia','sei','osmosis','ux']){
    const result=readVotes(k,{proposals:[voted,{...voted,status:3},{status:2,proposal_id:'72',content:{title:'Legacy'},voting_end_time:voted.voting_end_time}]})
    assert.equal(result.length,2)
    assert.equal(result[1].title,'#72 Legacy')
    assert(result[0].url.endsWith('/proposals/71')&&!result[0].url.includes('evil'))
    assert(portals(k)[0][1].startsWith('https://wallet.keplr.app/'))
  }
  for(const id of ['../2','12?wallet=1','0'])assert.throws(()=>readVotes('tia',{proposals:[{...voted,id}]}))
  assert.throws(()=>readVotes('sei',{code:12}))
})
test('Arbitrum active voting links and protocol-only governance routes',()=>{
  const id='0x'+'a'.repeat(64),poll={id,start:s,end:s+12000,title:'Example'}
  const [row]=readVotes('arbitrum',{data:{proposals:[poll]}})
  assert.equal(row.url,'https://snapshot.box/#/s:arbitrumfoundation.eth/proposal/'+id)
  assert.equal(row.end,(s+12000)*1000)
  assert.throws(()=>readVotes('arbitrum',{data:{proposals:[{...poll,id:'https://evil.test'}]}}))
  assert(portals('ethereum')[0][0].includes('治理流程'))
  assert.equal(portals('solana')[0][1],'https://governance.solana.com/proposals')
})
test('Solana governance filings are separate from open on-chain ballots',()=>{
  const data=['.keep','sgp-0001-network-proposal.md','sgp-0002-another.md','sgp-0011-../bad.md']
  const items=readSolanaProposals(data.map(name=>({name,type:'file',html_url:'https://evil.test'})))
  assert.deepEqual(items.map(i=>i.id),[2,1])
  assert(items[0].url.endsWith('/proposals/sgp-0002-another.md')&&!items[0].end)
})
test('third-party release links and draft descriptions are not trusted',()=>{
  const row={title:'v2',tag_name:'v2',html_url:'https://evil.test/',number:73,published_at:voted.voting_end_time,created_at:voted.voting_end_time}
  const [release]=readProject('sei',[row,{...row,tag_name:'../evil'}],false)
  assert.equal(release.url,'https://github.com/sei-protocol/sei-chain/releases/tag/v2')
  assert.equal(readProject('ethereum',[row],true)[0].url,'https://github.com/ethereum/EIPs/pull/73')
})
test('independent bulletin refresh, safe fallbacks, TTL, offline cache and revoked consent',async()=>{
  const cache={},calls=[]
  let enabled=true,fail=false,t=now
  const feed=bulletinFeed(cache,key=>{
    calls.push(key)
    if(fail)throw Error()
    if(key==='tia:fallback')return JSON.stringify({proposals:[voted]})
    if(key==='tia:releases')return JSON.stringify([{name:'Protocol update',tag_name:'v1',published_at:voted.voting_end_time}])
    throw Error('unavailable')
  },()=>enabled,()=>t)
  assert(await feed.refresh('tia'))
  assert.equal(feed.view('tia','votes').items.length,1)
  assert.equal(feed.view('tia','news').items.length,1)
  assert.equal(calls.length,4)
  assert(!await feed.refresh('tia'))
  fail=true;t+=300001
  assert(!await feed.refresh('tia'))
  assert(feed.view('tia','votes').failed&&!feed.view('tia','news').failed)
  assert.equal(feed.view('tia','votes').items.length,1)
  assert.equal(calls.length,6)
  enabled=false
  assert(!await feed.refresh('sei',true))
  assert.equal(calls.length,6)
})
test('stock news only accepts normalized tickers and never falls back to chain requests',async()=>{
  const calls=[],cache={bulletins:{'stock:BRK-B':{news:{items:[{title:'Cached'}],time:now-1200000}}}}
  const feed=bulletinFeed(cache,key=>{calls.push(key);throw Error('offline')},()=>true,()=>now)
  for(const key of ['NVDA','stock:','stock:NVDAx','stock:AAPL:news','stock:BRK.B','stock:BTC-USD','stock:^GSPC','stock:A&B']){
    assert(!await feed.refresh(key,true))
  }
  assert.deepEqual(calls,[])
  assert.deepEqual(feed.sections('stock:BRK-B'),['news'])
  assert(!await feed.refresh('stock:BRK-B'))
  assert(!await feed.refresh('stock:BRK-B'))
  assert(feed.view('stock:BRK-B','news').failed)
  assert.equal(feed.view('stock:BRK-B','news').items[0].title,'Cached')
  assert(!await feed.refresh('stock:QQQ'))
  assert.deepEqual(calls,['stock:BRK-B:news','stock:QQQ:news'])
})
test('benchmark detail includes the prior session, retaining the real time of its last bar',async()=>{
  const calls=[]
  const feed=indexFeed({},async url=>{
    calls.push(url)
    const detail=url.endsWith('range=5d')
    const data=ticker('DJI',detail?{previousClose:undefined,chartPreviousClose:1,dataGranularity:'1m'}:{})
    if(detail){
      const row=data.chart.result[0]
      row.timestamp.unshift(s-86460)
      row.indicators.quote[0].close.unshift(96)
    }
    return data
  },()=>true,()=>now)
  await feed.refresh(['DJI'])
  await feed.refresh(['DJI'],1)
  assert.deepEqual(calls.map(u=>u.split('range=')[1]),['1d','5d'])
  assert.deepEqual(feed.quote('DJI').series[0],[now-86400000,96])
  assert.equal(feed.quote('DJI').previous,100)
})
