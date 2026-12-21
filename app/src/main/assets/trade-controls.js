import {stockByMint} from './stock-identity.js'
import {esc as e,icon,mark} from './icons.js'

const button=(id,html,cls='',label='',extra='')=>`<button type="button" data-desk="${e(id)}" class="${cls}" ${label?'aria-label="'+e(label)+'"':''} ${extra}>${html}</button>`
const note=msg=>`<p class="note">${e(msg)}</p>`
const section=(label,right='')=>`<div class="heading"><h2>${e(label)}</h2>${right}</div>`
const bar=(k,items,active,cls='',extra='')=>`<div class="deskBar ${cls}">${items.map(([id,title])=>button(k+':'+id,title,id===active?'on':'','','aria-pressed="'+(id===active)+'"')).join('')}${extra}</div>`
const field=(label,k,value='',unit='',placeholder='0.00',type='text',mode='decimal')=>
  `<label class="deskField"><span>${e(label)}</span><span class="deskBox"><input data-field="${k}" autocomplete="off" spellcheck="false" type="${type}" inputmode="${mode}" placeholder="${e(placeholder)}" value="${e(value)}" maxlength="${k==='key'?512:128}">${unit?'<b>'+e(unit)+'</b>':''}</span></label>`
function select(k,value,items,label){
  return `<label class="deskSelect">${label?'<span>'+e(label)+'</span>':''}<span><select data-choice="${k}" aria-label="${e(label||k)}">${items.map(([id,text])=>`<option value="${e(id)}" ${String(id)===String(value)?'selected':''}>${e(text)}</option>`).join('')}</select>${icon('down',16)}</span></label>`
}
const facts=lines=>`<dl class="deskFacts">${lines.map(([name,value])=>`<div><dt>${e(name)}</dt><dd dir="auto">${e(value)}</dd></div>`).join('')}</dl>`
const idCard=(label,id)=>`<div class="deskId"><small>${e(label)}</small><div dir="ltr">${e(id)}</div></div>`
const main=(id,title,cls='')=>button(id,title,'primary '+cls)
export function tokenMark(a){
  const pin=stockByMint(a.id)
  if(pin)return mark({symbol:pin.symbol,instrument:pin})
  if(a.manualTicker)return mark({symbol:a.symbol,instrument:{ticker:a.manualTicker}})
  if(a.stock){
    const on=a.symbol.endsWith('on')
    return mark({symbol:a.symbol,instrument:{ticker:a.symbol.slice(0,on?-2:-1),issuer:on?'Ondo':'xStocks'}})
  }
  return mark(a.symbol==='USDC.n'?'USDC':a.symbol)
}

export {button,note,section,bar,field,select,facts,idCard,main}
