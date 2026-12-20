import {themes,themeChoices} from '../../app/src/main/assets/appearance.js'
import {esc,icon} from '../../app/src/main/assets/icons.js'
import {uiText} from '../../app/src/main/assets/language.js'
import {t} from '../../app/src/main/assets/trade-core.js'

const key='luma.wallet-balance.appearance.v1'
const choices={system:'跟隨系統',...themes}

// The wallet browser has its own storage. A blocked preference must never
// prevent the desk from starting or affect an in-progress trade.
function readPreference(){
  try{
    const id=localStorage.getItem(key)
    if(Object.hasOwn(choices,id))return id
  }catch{}
  return 'system'
}

export function setupAppearance(){
  const root=document.documentElement
  const media=matchMedia('(prefers-color-scheme: dark)')
  const trigger=document.getElementById('appearance')
  const dialog=document.getElementById('modal')
  const close=document.getElementById('closeAppearance')
  const list=document.getElementById('themeChoices')
  const status=document.getElementById('status')
  let preference=readPreference(),timer

  function apply(){
    root.dataset.theme=preference==='system'?(media.matches?'dark':'light'):preference
    document.querySelector('meta[name="theme-color"]').content=getComputedStyle(root).getPropertyValue('--bg').trim()
  }

  function render(){
    const label=t('外觀','Appearance')
    const name=uiText(choices[preference])
    const compact=preference==='system'?t('系統','System'):preference==='oled'?'OLED':name
    trigger.setAttribute('aria-label',label+' · '+name)
    trigger.title=label+' · '+name
    trigger.innerHTML=icon('moon',17)+'<span>'+esc(compact)+'</span>'
    trigger.hidden=false
    document.getElementById('appearanceTitle').textContent=label
    close.setAttribute('aria-label',t('關閉','Close'))
    close.innerHTML=icon('close')
    list.innerHTML=themeChoices(preference,choices)
    if(dialog.open)list.querySelector('[aria-pressed=true]').focus()
  }

  trigger.onclick=()=>{
    status.hidden=true
    dialog.showModal()
    list.querySelector('[aria-pressed=true]').focus()
  }
  close.onclick=()=>dialog.close()
  dialog.onclick=event=>{
    if(event.target===dialog)return dialog.close()
    const option=event.target.closest('button[data-action=theme]')
    if(!option||!Object.hasOwn(choices,option.dataset.id))return
    preference=option.dataset.id
    dialog.close()
    apply()
    render()
    try{
      localStorage.setItem(key,preference)
    }catch{
      status.textContent=t('瀏覽器無法儲存外觀，這次開啟期間仍會套用。','Storage unavailable. This appearance applies until you reload.')
      status.hidden=false
      clearTimeout(timer)
      timer=setTimeout(()=>{status.hidden=true},4000)
    }
  }
  media.addEventListener('change',()=>{if(preference==='system')apply()})
  window.addEventListener('storage',event=>{
    if(event.key!==key&&event.key!==null)return
    const next=readPreference()
    if(preference===next)return
    preference=next
    apply()
    render()
  })
  apply()
  return render
}
