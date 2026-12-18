import {uiText} from './language.js'
// The native bridge has the same fixed list. No ticker, URL or currency from
// a wallet is accepted by this feed. Values are index points in every locale.
import {chartReader, chartPeriod, barSeries, mergeBars, previousClose} from './equities.js'

export const benchmarks=[
  ['GSPC','S&P 500','標普 500','標準普爾 sp500 spx'],
  ['DJI','道瓊工業','道瓊工業平均指數','dow jones djia'],
  ['IXIC','那斯達克','那斯達克綜合指數','nasdaq composite 納斯達克'],
  ['SOX','費城半導體','費城半導體指數','費半 phlx semiconductor'],
  ['NDX','Nasdaq 100','那斯達克 100','納斯達克 nasdaq100'],
  ['RUT','羅素 2000','羅素 2000','russell 2000'],
  ['VIX','VIX 恐慌','VIX 波動率指數','恐慌指數 volatility cboe']
].map(([id,name,title,alias])=>({
  id,get name(){return uiText(name)},get title(){return uiText(title)},get alias(){return uiText(alias)}
}))
const codes=new Set(benchmarks.map(b=>b.id))
const minute=60_000, day=1440*minute
const positive=n=>Number.isFinite(n)&&n>0
const timestamp=n=>positive(n)?n*1000:0

export const indexSymbols=ids=>[...new Set(ids)].filter(id=>codes.has(id)).sort().map(id=>'^'+id)

export function applyIndexTick(cache,tick,now=Date.now()){
  const {code,time,price,previous}=tick
  const id=code.slice(1)
  if(code[0]!=='^'||!codes.has(id)||!positive(price)||!Number.isSafeInteger(time)||
      time>now+minute||time<now-5*day)return false
  const entries=cache.indices??={}
  const old=entries[id]
  if(old?.time>time&&old.time<=now+minute)return false
  if(old?.streamed&&old.time===time&&old.price===price&&!cache.indexErrors?.[id+'1d'])return false
  const same=old?.start>0&&old.start<=time&&time<=old.end
  const next={time,price,checked:now,streamed:true,series:[[time,price]],fetched:old?.fetched,
    previous:previousClose(old,time,previous),
    start:same?old.start:0,end:same?old.end:0,delay:same?old.delay:null}
  mergeBars(old,next,now)
  entries[id]=next
  if(cache.indexErrors)delete cache.indexErrors[id+'1d']
  return true
}

export function parseIndex(data,id,days,now=Date.now(),singleSession=days===1){
  const row=data?.chart?.result?.[0],meta=row?.meta
  if(!codes.has(id)||data?.chart?.error||meta?.symbol!=='^'+id||
      meta.instrumentType!=='INDEX'||meta.currency!=='USD')return null
  const time=timestamp(meta.regularMarketTime), price=meta.regularMarketPrice
  if(!positive(price)||!time||time>now+minute||time<now-10*day)return null
  // chartPreviousClose for a monthly chart is the close before that entire
  // month. Never substitute it for the previous trading day's close.
  const previous=meta.previousClose??meta.regularMarketPreviousClose??(singleSession?meta.chartPreviousClose:null)
  const period=meta.currentTradingPeriod?.regular
  const start=timestamp(period?.start),end=timestamp(period?.end)
  const delay=meta.exchangeDataDelayedBy
  return {price,time,checked:now,previous:positive(previous)?previous:null,
    start,end,delay:Number.isFinite(delay)&&delay>=0?delay:null,
    series:barSeries(row,time,price,now)}
}

export function indexStatus(q,failed=false,now=Date.now()){
  if(!q)return failed?uiText('無法取得'):uiText('更新中')
  if(failed||now<q.checked-minute||now-q.checked>6*minute||now-q.time>5*day)return uiText('快取')
  const session=q.start>0&&q.end>q.start
  if(session&&(now<q.start||now>=q.end))return uiText('休市')
  if(q.delay>0||now-q.time>2*minute)return uiText('延遲')
  // An unknown exchange delay is common. Do not advertise a real-time feed
  // based only on the device clock or the arrival of a stream frame.
  if(session&&q.time>=q.start&&q.time<=now&&q.delay===0)return uiText('即時')
  return session?uiText('盤中'):uiText('最新報價')
}

export function indexFeed(cache,get,enabled,clock=Date.now){
  // A service update can finish with no screen attached. Share only the
  // failed fixed code/range flags, never exception messages or responses.
  const pending=new Map()
  const failed=key=>!!cache.indexErrors?.[key]
  const value=id=>codes.has(id)?cache.indices?.[id]:null
  const blocked=()=>cache.indexRetry>clock()
  const readChart=chartReader(get,()=>enabled()&&!blocked(),clock)
  function quote(id){
    const q=value(id)
    const change=q?.previous?(q.price/q.previous-1)*100:null
    const status=indexStatus(q,failed(id+'1d')||blocked()&&!q?.streamed,clock())
    return {...q,id,change,status,series:q?.series||[]}
  }
  async function load(id,days,range,interval,key){
    try{
      const data=await readChart('%5E'+id,interval,range)
      if(!enabled())return false
      const now=clock()
      const next=parseIndex(data,id,days,now,range==='1d')
      if(!next)throw Error('index')
      const old=value(id)
      // An older, slower history response may add bars, never roll back the
      // displayed level or carry yesterday's reference into a new session.
      const useOld=old&&(old.time>next.time||(old.streamed||range!=='1d')&&old.time===next.time)
      const latest=useOld?{...old}:next
      if(useOld&&old.streamed&&next.start<=old.time&&old.time<=next.end){
        latest.start=next.start
        latest.end=next.end
        latest.delay=next.delay
        latest.previous??=next.previous
      }
      if(!latest.previous&&old?.start&&old.start===next.start)latest.previous=old.previous
      mergeBars(useOld?next:old,latest,now)
      latest.fetched={...old?.fetched,[range]:now}
      cache.indices??={}
      cache.indices[id]=latest
      if(cache.indexErrors)delete cache.indexErrors[key]
      return true
    }catch(error){
      if(enabled()){
        if([401,403,429].includes(error.status)){
          cache.indexRetry=clock()+Math.max(minute,error.retryAfterMs||0)
          cache.indexStatus=error.status
        }
        cache.indexErrors??={}
        cache.indexErrors[key]=true
      }
      return false
    }
  }
  function request(id,days,force){
    if(!enabled()||!codes.has(id)||blocked())return false
    const [range,interval]=chartPeriod(days)
    const key=id+range
    if(pending.has(key))return pending.get(key)
    const current=value(id), now=clock()
    const elapsed=now-current?.fetched?.[range]
    const closed=indexStatus(current,false,now)===uiText('休市')
    const ttl=days!==0?15*minute:closed?5*minute:25_000
    if(!force&&!failed(key)&&elapsed>=0&&elapsed<ttl)return false
    const task=load(id,days,range,interval,key).finally(()=>pending.delete(key))
    pending.set(key,task)
    return task
  }
  async function refresh(ids,days=0,force=false,visible=()=>true,onQuote=()=>{}){
    const list=[...new Set(ids)].filter(id=>codes.has(id))
    let next=0,changed=false
    async function worker(){
      while(next<list.length&&visible()&&enabled()&&!blocked()){
        const id=list[next++]
        if(await request(id,days,force)){
          changed=true
          if(visible()&&enabled())onQuote(id)
        }
      }
    }
    await Promise.all([worker(),worker()])
    return changed
  }
  return {quote,refresh,blocked,
    loading:id=>[...pending.keys()].some(k=>!id||k.startsWith(id)),
    failed:(id,days)=>blocked()||failed(id+chartPeriod(days)[0])}
}
