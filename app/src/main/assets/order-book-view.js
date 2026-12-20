import {bookText,locale,uiText} from './language.js'
import {esc,icon} from './icons.js'
import {osmosisLabel} from './osmosis-book.js'

const clock=time=>new Date(time).toLocaleTimeString(locale,{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
const quantity=value=>value.toLocaleString('en-US',{maximumSignificantDigits:8,useGrouping:false})

function depthTable({bids,asks,quote='USD'},copy){
  const levels=[...bids,...asks]
  if(!levels.length)return `<small role="status">${copy.empty}</small>`
  const largest=Math.max(...levels.map(([,size])=>size))
  const width=row=>row?(row[1]/largest*100).toFixed(2)+'%':'0%'
  const decimals=Math.max(2,...levels.map(([price])=>{
    const [digits,exponent]=String(price).split('e-')
    return (digits.split('.')[1]||'').length+Number(exponent||0)
  }))
  const price=n=>decimals>12?Number(n.toPrecision(8)).toString():n.toFixed(decimals)
  const rows=Array.from({length:Math.max(bids.length,asks.length)},(_,i)=>{
    const bid=bids[i],ask=asks[i]
    return `<tr style="--bid:${width(bid)};--ask:${width(ask)}">
      <td>${bid?quantity(bid[1]):'—'}</td><td class="pos">${bid?price(bid[0]):'—'}</td>
      <td class="neg">${ask?price(ask[0]):'—'}</td><td>${ask?quantity(ask[1]):'—'}</td></tr>`
  }).join('')
  let spread=''
  if(bids.length&&asks.length){
    const bid=bids[0][0],ask=asks[0][0]
    const percent=(ask-bid)*200/(ask+bid)
    spread=`<span>${copy.spread} <bdi>${price(ask-bid)} ${esc(quote)} · ${percent>0&&percent<.001?'&lt;0.001':percent.toFixed(3)}%</bdi></span>`
  }
  return `<div class="bookDepth"><table dir="ltr" aria-label="${copy.title}"><thead><tr>
      <th scope="col">${copy.bidSize}</th><th scope="col">${copy.bid}</th>
      <th scope="col">${copy.ask}</th><th scope="col">${copy.askSize}</th></tr></thead>
      <tbody>${rows}</tbody></table></div>${spread?`<div class="bookSpread">${spread}</div>`:''}`
}

export function bookView(key,view,switchable=false){
  const copy=bookText()
  const osmo=key.startsWith('osmo:')
  const venue=view.demo?uiText('示範'):view.source?.startsWith('nasdaq:')?'Nasdaq · L1':
    key.startsWith('stock:')?'Cboe BZX':osmo?'Osmosis':'Kraken'
  const base=osmo?osmosisLabel(key.slice(5)):key.slice(6)
  const quote=osmo?view.book?.quote:'USD'
  const pair=key?`<bdi>${esc(base)}${quote?' / '+esc(quote):''}</bdi>`:''
  const name=switchable?'':`<h2>${copy.title}</h2>`
  if(!key)return `<div class="heading">${name}<small>${copy.unsupported}</small></div>`
  if(view.disabled)return `<button data-action="bookSettings" data-id="${osmo?'osmo':''}" class="bookIntro">
    <span class="stretch"><strong>${switchable?venue:copy.title}</strong><small>${switchable?'':venue+' · '}${pair}</small></span>
    ${uiText('開啟行情')}${icon('right',16)}</button>`
  const refresh=view.demo?'':`<button data-action="refreshBook" class="iconbtn" aria-label="${uiText('重新下載')} · ${copy.title}"
    ${view.offline||view.loading||view.retry>Date.now()?'disabled':''}>${icon('refresh',18)}</button>`
  const heading=`<div class="heading">${name}${pair}${switchable?'':'<small>'+venue+'</small>'}${refresh}</div>`
  if(!view.book){
    const status=view.retry?uiText('限流')+' · '+clock(view.retry)+' '+uiText('後可重試'):
      view.offline?uiText('網路中斷或逾時'):view.error==='unsupported'?copy.unsupported:
      view.error?uiText('暫時無法取得行情')+(view.status?' · HTTP '+view.status:''):uiText('更新行情中…')
    return heading+`<small role="status">${status}</small>`
  }
  const time=view.demo?'':`<small>${uiText('最後更新')} ${clock(view.time)} · ${uiText('報價可能延遲')}</small>`
  return heading+depthTable(view.book,copy)+time
}
