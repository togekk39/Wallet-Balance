import {uiText} from './language.js'
import {esc,icon,mark} from './icons.js'
import {symbols} from './vendor/osmosis.js'

// Convert to fiat only where this wallet already has a quote. Combining
// different units without quotes would present an incorrect total.
export function orderView(info,{assets,fmt,money,privateText,dt,stampFull,btn,note,toggle}){
  const data=info?.orders
  const rows=data?.rows||[]
  const byDenom=new Map(assets.filter(a=>a.chain==='osmosis').map(a=>[a.mint==='@native'?'uosmo':a.mint,a]))
  const short=s=>s.length>19?s.slice(0,8)+'…'+s.slice(-6):s
  const name=k=>byDenom.get(k)?.symbol||symbols[k]||short(k)
  const label=k=>esc(short(name(k)))
  const denoms=data?[...new Set([...Object.keys(data.locked),...Object.keys(data.claimable)])]:[]
  const precise=n=>n.toLocaleString('en-US',{maximumSignificantDigits:15})
  const amount=(n,key)=>privateText(precise(n))+(key?' '+label(key):'')
  function value(field){
    let total=0,priced=0,missing=0
    for(const [key,n] of Object.entries(data[field])){
      const price=byDenom.get(key)?.price
      if(price>0&&Number.isFinite(n*price)){total+=n*price;priced++}
      else if(n>0)missing++
    }
    return `<b>${privateText(!priced&&missing?'—':money(total))}</b>${missing?'<small>'+(priced?uiText('部分估值'):uiText('缺少報價'))+'</small>':''}`
  }
  function summary(compact=false){
    if(!data)return note(uiText('同步 Osmosis 並勾選查詢限價單，即可查看掛單鎖定與成交待領金額。'))
    const stamp=note((info.imported?uiText('CLI 快取 · 匯入於 '):uiText('上次同步 '))+dt(info.ordersAt??info.time))
    if(!denoms.length&&!rows.length)return note(uiText('這次查詢沒有掛單或待領成交。'))+stamp
    const list=denoms.slice(0,compact?3:undefined)
    return `<div class="orderSummary"><div class="orderTotals">
      <div><small>${uiText('鎖定估值')}</small>${value('locked')}</div>
      <div><small>${uiText('待領估值')}</small>${value('claimable')}</div></div>
      <div class="orderAmounts"><small style="text-align:left">${uiText('幣別')}</small><small>${uiText('掛單鎖定')}</small><small>${uiText('成交待領')}</small></div>
      ${list.map(key=>`<div class="orderAmounts"><b title="${esc(key)}">${label(key)}</b>
        <span>${data.locked[key]?amount(data.locked[key]):'—'}</span>
        <span>${data.claimable[key]?amount(data.claimable[key]):'—'}</span></div>`).join('')}
      ${denoms.length>list.length?uiText('<small>另有 ')+(denoms.length-list.length)+uiText(' 種代幣</small>'):''}</div>`+stamp
  }
  const badge=r=>r.locked===0?uiText('已成交待領'):r.filled>0?uiText('部分成交'):uiText('掛單中')
  const pair=r=>label(r.base)+' / '+label(r.quote)
  const side=r=>r.side==='bid'?uiText('買入'):uiText('賣出')
  function card({row:r,i}){
    const progress=Math.max(0,Math.min(100,100*r.filled/r.placed))
    return btn('orderDetail',`<span class="orderName">${mark(byDenom.get(r.base)||name(r.base))}<span class="stretch">
      <b>${pair(r)}</b><small>${side(r)} · ${uiText('限價')} ${amount(r.price,r.quote)}</small></span>
      <span class="orderBadge ${r.locked===0?'ready':''}">${badge(r)}</span>${icon('right',15)}</span>
      <span class="orderLine"><span>${uiText('鎖定')} <b>${amount(r.locked,r.input)}</b></span>
        <span>${uiText('待領')} <b>${amount(r.claimable,r.output)}</b></span></span>
      <progress max="100" value="${progress}" aria-label="${uiText('成交進度')}"></progress>
      <span class="orderLine"><small>${uiText('已成交')} ${fmt(progress,0,2)}%</small><small>${r.time?dt(r.time):uiText('單號 ')+r.id}</small></span>`,i,'orderCard')
  }
  function list(filter='all',limit=25){
    if(!data)return ''
    if(!data.rows)return note(uiText('CLI 快取只有各幣合計。同步後可查看每筆限價單。'))
    if(!rows.length)return ''
    const orderRows=rows.map((row,i)=>({row,i})).filter(({row})=>filter==='all'||
      (filter==='locked'?row.locked>0:row.claimable>0))
    const tabs=[['all',uiText('全部')],['locked',uiText('未成交完')],['claimable',uiText('有待領')]]
    return `<div class="chips" role="group" aria-label="${uiText('掛單篩選')}">${tabs.map(([key,text])=>toggle('orderFilter',key,text,key===filter)).join('')}</div>`+
      (orderRows.slice(0,limit).map(card).join('')||note(uiText('沒有符合條件的掛單。')))+
      (orderRows.length>limit?btn('more',uiText('顯示更多'),'','soft'):'')+
      note(uiText('部分成交的訂單可能同時有鎖定與待領金額。兩者已按幣別計入持倉，待領金額已扣除掛單費與代領獎勵。'))
  }
  function detail(i){
    const r=rows[i]
    if(!r)return ''
    const line=(title,body)=>`<div><span>${title}</span><b>${body}</b></div>`
    const id=(title,key)=>`<dt>${title}</dt><dd>${esc(key)}</dd>`
    return `<div class="orderInfo"><h3>${side(r)} ${pair(r)}</h3><span class="orderBadge">${badge(r)}</span></div>`+
      `<div class="nativeCard orderFacts">${line(uiText('限價'),amount(r.price,r.quote)+' / '+label(r.base))}
      ${line(uiText('原始投入'),amount(r.placed,r.input))}${line(uiText('累計成交'),amount(r.filled,r.input))}
      ${line(uiText('已領取對應投入'),amount(r.claimed,r.input))}${line(uiText('掛單鎖定'),amount(r.locked,r.input))}
      ${line(uiText('待領毛額'),amount(r.gross,r.output))}${line(uiText('掛單手續費'),amount(r.maker,r.output))}
      ${line(uiText('代領獎勵'),amount(r.bounty,r.output))}${line(uiText('成交待領淨額'),amount(r.claimable,r.output))}</div>`+
      `<dl class="orderIds">${id(uiText('掛單時間'),r.time?stampFull(r.time):'—')+id(uiText('訂單編號'),r.id)+id(uiText('價格刻度'),r.tick)+
        id(uiText('錢包地址'),privateText(r.owner))+id(uiText('訂單簿合約'),r.book)+id(uiText('基礎資產'),r.base)+id(uiText('報價資產'),r.quote)+
        (r.tx?id(uiText('掛單交易'),privateText(r.tx)):'')}</dl>`+
      note(uiText('依同步時的訂單簿估算，未扣除未來領取交易的網路費。'))
  }
  return {summary,list,detail,count:rows.length}
}
