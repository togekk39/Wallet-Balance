import {uiText} from './language.js'
import {tickerPattern} from './equities.js'
// No remote HTML is inserted in the page. Proposal links below are built
// from known destinations and typed IDs, never from third-party metadata.
const networks={tia:'celestia',sei:'sei',osmosis:'osmosis',ux:'umee'}
const forums={ethereum:'ethereum-magicians.org',solana:'forum.solana.com',arbitrum:'forum.arbitrum.foundation'}
const repos={solana:'anza-xyz/agave',ethereum:'ethereum/go-ethereum',arbitrum:'OffchainLabs/nitro',
  tia:'celestiaorg/celestia-app',sei:'sei-protocol/sei-chain',osmosis:'osmosis-labs/osmosis',ux:'umee-network/umee'}
const drafts={solana:'solana-foundation/solana-improvement-documents',ethereum:'ethereum/EIPs'}
const snapshot='https://snapshot.box/#/s:arbitrumfoundation.eth'
const trim=(s,n=160)=>typeof s==='string'?s.replace(/[\u0000-\u001f\u202A-\u202E\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,n):''
const idNumber=n=>/^[1-9][0-9]{0,15}$/.test(String(n))
const requireData=ok=>{if(!ok)throw Error(uiText('無法辨識公開資料'))}
const rows=a=>{requireData(Array.isArray(a));return a.slice(0,100)}
const realTime=x=>Number.isSafeInteger(x)&&x>0&&x<8640000000000000
const newest=list=>list.filter(x=>x?.title&&realTime(x.time)).sort((a,b)=>b.time-a.time).slice(0,5)
export const isStockNews=k=>typeof k==='string'&&k.startsWith('stock:')&&tickerPattern.test(k.slice(6))

export function portals(k){
  if(networks[k])return [[uiText('Keplr 投票'),'https://wallet.keplr.app/chains/'+networks[k]+'?tab=governance'],
    [uiText('查看提案'),'https://www.mintscan.io/'+networks[k]+'/proposals']]
  if(k==='arbitrum')return [[uiText('鏈上投票'),'https://vote.arbitrum.foundation/'],[uiText('Snapshot 投票'),snapshot]]
  if(k==='solana')return [[uiText('Solana 提案與投票'),'https://governance.solana.com/proposals'],[uiText('投票指引'),'https://docs.governance.solana.com/']]
  return [[uiText('Ethereum 治理流程'),'https://ethereum.org/zh-tw/governance/']]
}

export function readVotes(k,data){
  if(k==='arbitrum'){
    requireData(!data.errors)
    return rows(data.data?.proposals).map(row=>{
      const start=row.start*1000,end=row.end*1000,title=trim(row.title)
      requireData(/^0x[0-9a-fA-F]{64}$/.test(row.id)&&title&&realTime(start)&&realTime(end)&&end>start)
      return {title,source:'Snapshot',start,end,url:snapshot+'/proposal/'+row.id}
    })
  }
  requireData(networks[k]&&!data.code&&!data.error)
  return rows(data.proposals).filter(row=>[2,'2','PROPOSAL_STATUS_VOTING_PERIOD'].includes(row?.status)).map(row=>{
    const id=row.id??row.proposal_id,end=Date.parse(row.voting_end_time),start=Date.parse(row.voting_start_time)
    requireData(idNumber(id)&&realTime(end)&&(!realTime(start)||start<end))
    const title=trim(row.title)||trim(row.content?.title)||trim(row.messages?.[0]?.content?.title)||uiText('治理提案')
    return {title:'#'+id+' '+title,source:uiText('鏈上治理'),end,start:realTime(start)?start:0,
      url:'https://www.mintscan.io/'+networks[k]+'/proposals/'+id}
  }).sort((a,b)=>a.end-b.end)
}

// SGP numbers identify documents. On-chain votes use a different account
// key, so never infer a ballot URL or deadline from an SGP number.
export function readSolanaProposals(data){
  requireData(Array.isArray(data))
  return data.flatMap(row=>{
    const match=/^sgp-([0-9]{4,8})-([a-z0-9-]{1,120})\.md$/.exec(row?.name)
    if(!match||row.type!=='file')return []
    return [{id:+match[1],source:'SGP-'+match[1]+uiText(' · 提案文件'),
      title:match[2].replaceAll('-',' ').replace(/^\w/,v=>v.toUpperCase()),
      url:'https://github.com/solana-foundation/solana-governance-proposals/blob/main/proposals/'+match[0]}]
  }).sort((a,b)=>b.id-a.id).slice(0,5)
}

export function readProject(k,data,discussion){
  const items=rows(data).map(row=>{
    const title=trim(row.title||row.name||row.tag_name)
    if(discussion){
      if(!drafts[k]||!idNumber(row.number))return null
      return {title,time:Date.parse(row.created_at),source:k==='solana'?uiText('SIMD 草案'):uiText('EIP 草案'),
        url:'https://github.com/'+drafts[k]+'/pull/'+row.number}
    }
    if(!repos[k]||row.draft||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/.test(row.tag_name))return null
    return {title,time:Date.parse(row.published_at),source:'GitHub · '+repos[k].split('/')[1],
      url:'https://github.com/'+repos[k]+'/releases/tag/'+row.tag_name}
  })
  return newest(items)
}

export function readRSS(k,xml,discussion){
  requireData(typeof xml==='string'&&!/<!DOCTYPE|<!ENTITY/i.test(xml))
  const doc=new DOMParser().parseFromString(xml,'application/xml')
  requireData(!doc.querySelector('parsererror')&&doc.querySelector('rss > channel'))
  const items=[...doc.querySelectorAll('channel > item')].slice(0,100).map(item=>{
    const field=(name,n)=>trim(item.querySelector(name)?.textContent,n)
    const time=Date.parse(field('pubDate')),url=field('link',2048)
    const title=field('title')
    if(discussion){
      const found=/^https:\/\/([^/]+)\/t\/(?:[^/?#]+\/)?([1-9][0-9]{0,11})\/?$/.exec(url)
      if(!found||found[1]!==forums[k]||!/propos|vot|governance|SIMD|EIP|AIP|ballot|election|upgrade|RFC/i.test(title+' '+field('category')))return null
      return {title,time,source:uiText('社群討論'),url:'https://'+forums[k]+'/t/'+found[2]}
    }
    if(!/^https:\/\/news\.google\.com\/rss\/articles\/[a-zA-Z0-9_-]{6,1900}(\?oc=5)?$/.test(url))return null
    const source=field('source',64)||uiText('Google 新聞')
    return {title:title.endsWith(' - '+source)?title.slice(0,-3-source.length):title,time,source,url}
  })
  return newest(items)
}

export function bulletinFeed(cache,request,enabled,clock=Date.now){
  const pending=new Set(),failed=new Map()
  const entry=(k,section)=>cache.bulletins?.[k]?.[section]
  const sections=k=>[...(networks[k]||k==='arbitrum'?['votes']:[]),...(k==='solana'?['sgp']:[]),
    ...(forums[k]?['forum']:[]),'news']
  async function read(k,section){
    const get=async key=>{
      if(!enabled())throw Error()
      return request(k+':'+key)
    }
    // An empty stock feed is valid. Only chains have project release fallbacks.
    if(isStockNews(k))return readRSS(k,await get('news'),false)
    if(section==='sgp')return readSolanaProposals(JSON.parse(await get(section)))
    if(section==='votes'){
      try{return readVotes(k,JSON.parse(await get('votes')))}
      catch(error){
        if(!networks[k]||k==='sei')throw error
        return readVotes(k,JSON.parse(await get('fallback')))
      }
    }
    const discussion=section==='forum'
    try{
      const list=readRSS(k,await get(section),discussion)
      if(list.length||discussion&&!drafts[k])return list
    }catch(error){if(discussion&&!drafts[k])throw error}
    const list=readProject(k,JSON.parse(await get(discussion?'drafts':'releases')),discussion)
    requireData(list.length)
    return list
  }
  function view(k,section){
    const key=k+section
    const data=entry(k,section)
    return {...data,items:data?.items||[],loading:pending.has(key),failed:failed.has(key)}
  }
  async function refresh(k,force=false,onChange=()=>{}){
    if(!enabled()||!isStockNews(k)&&!Object.prototype.hasOwnProperty.call(repos,k))return false
    let changed=false
    await Promise.all(sections(k).map(async section=>{
      const key=k+section,old=entry(k,section)
      if(!force&&failed.get(key)>clock())return
      if(pending.has(key)||!force&&old&&clock()>=old.time&&clock()-old.time<(section==='votes'?5:20)*60000)return
      pending.add(key)
      try{
        const items=await read(k,section)
        if(!enabled())return
        cache.bulletins??={}
        cache.bulletins[k]??={}
        cache.bulletins[k][section]={items,time:clock()}
        if(isStockNews(k)){
          // Custom watchlists can introduce arbitrarily many tickers.
          const stocks=Object.keys(cache.bulletins).filter(isStockNews)
          if(stocks.length>128){
            stocks.sort((a,b)=>entry(a,'news').time-entry(b,'news').time)
            for(const id of stocks.slice(0,-128))delete cache.bulletins[id]
          }
        }
        changed=true
        failed.delete(key)
      }catch{if(enabled())failed.set(key,clock()+120000)}
      finally{pending.delete(key);if(enabled())onChange()}
    }))
    return changed
  }
  return {sections,view,refresh}
}
