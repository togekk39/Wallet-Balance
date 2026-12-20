import {isTheme,themes,themeChoices} from '../../app/src/main/assets/appearance.js'
import {esc,icon} from '../../app/src/main/assets/icons.js'
import {uiText} from '../../app/src/main/assets/language.js'
import {t} from '../../app/src/main/assets/trade-core.js'

const key='luma.wallet-balance.appearance.v1'
const choices={system:'跟隨系統',...themes}

// Keep the last app theme even while the user prefers an independent web theme.
// Before the first handoff the saved value is a plain theme ID, as in 1.9.2.
function readPreference(){
  try{
    const value=localStorage.getItem(key)
    if(Object.hasOwn(choices,value))return {mode:value}
    const saved=JSON.parse(value)
    if(isTheme(saved?.app)&&(saved.mode==='app'||saved.mode==='system'||isTheme(saved.mode)))
      return {mode:saved.mode,app:saved.app}
  }catch{}
  return {mode:'system'}
}

export function setupAppearance(){
  const root=document.documentElement
  const media=matchMedia('(prefers-color-scheme: dark)')
  const trigger=document.getElementById('appearance')
  const dialog=document.getElementById('modal')
  const close=document.getElementById('closeAppearance')
  const list=document.getElementById('themeChoices')
  const status=document.getElementById('status')
  let {mode,app}=readPreference()
  let timer

  function apply(){
    root.dataset.theme=mode==='app'?app:mode==='system'?(media.matches?'dark':'light'):mode
    document.querySelector('meta[name="theme-color"]').content=getComputedStyle(root).getPropertyValue('--bg').trim()
  }

  function render(){
    apply()
    const options=app?{app:t('跟隨 Luma','Follow Luma')+' · '+uiText(themes[app]),...choices}:choices
    const name=uiText(options[mode])
    const compact=mode==='app'?'Luma':mode==='system'?t('系統','System'):mode==='oled'?'OLED':name
    const label=t('外觀','Appearance')
    trigger.setAttribute('aria-label',label+' · '+name)
    trigger.title=label+' · '+name
    trigger.innerHTML=icon('moon',17)+'<span>'+esc(compact)+'</span>'
    trigger.hidden=false
    document.getElementById('appearanceTitle').textContent=label
    close.setAttribute('aria-label',t('關閉','Close'))
    close.innerHTML=icon('close')
    list.innerHTML=themeChoices(mode,options,app)
    document.getElementById('themeHint').textContent=app&&mode!=='app'?
      t('選「跟隨 Luma」可套用 App 最近傳來的外觀。','Choose Follow Luma to use the last theme received from the app.'):
      t('開啟 Luma 提供的新網址，或套用從 App 複製的配置時，外觀會一起更新。','The theme updates when you open a new link from Luma or apply an allocation copied from the app.')
    if(dialog.open)list.querySelector('[aria-pressed=true]').focus()
  }

  function save(){
    render()
    try{
      localStorage.setItem(key,app?JSON.stringify({mode,app}):mode)
    }catch{
      status.textContent=t('瀏覽器無法儲存外觀，這次開啟期間仍會套用。','Storage unavailable. This appearance applies until you reload.')
      status.hidden=false
      clearTimeout(timer)
      timer=setTimeout(()=>{status.hidden=true},4000)
    }
  }

  function receive(theme){
    if(!isTheme(theme))return
    // Follow automatically on first transfer. A later manual choice wins.
    if(!app)mode='app'
    app=theme
    save()
  }

  function takeLink(){
    const theme=location.hash.slice('#theme='.length)
    if(!location.hash.startsWith('#theme=')||!isTheme(theme))return false
    // Consume the fragment once so a reload or bookmark cannot replay it.
    try{history.replaceState(history.state,'',location.pathname+location.search)}catch{}
    receive(theme)
    return true
  }

  trigger.onclick=()=>{
    status.hidden=true
    dialog.showModal()
    list.querySelector('[aria-pressed=true]').focus()
  }
  close.onclick=()=>dialog.close()
  dialog.onclick=event=>{
    if(event.target===dialog)return dialog.close()
    const id=event.target.closest('button[data-action=theme]')?.dataset.id
    if(!Object.hasOwn(choices,id)&&!(id==='app'&&app))return
    mode=id
    dialog.close()
    save()
  }
  media.addEventListener('change',()=>{if(mode==='system')apply()})
  window.addEventListener('hashchange',takeLink)
  window.addEventListener('storage',event=>{
    if(event.key!==key&&event.key!==null)return
    const next=readPreference()
    if(mode===next.mode&&app===next.app)return
    mode=next.mode
    app=next.app
    render()
  })
  return {receive,render:()=>{if(!takeLink())render()}}
}
