import {uiText} from './language.js'
import {icon} from './icons.js'

// Decide the direction once so a horizontal chart scrub or carousel swipe
// cannot turn into a refresh when the finger drifts down.
export function pullToRefresh(main,indicator,enabled,refresh){
  const threshold=76
  let start=null, dragging=false, loading=false
  function show(mode,y){
    if(indicator.hidden||mode!==indicator.className){
      indicator.className=mode
      indicator.innerHTML=mode==='loading'?icon('refresh',18)+uiText('更新行情中…'):
        icon('down',18)+(mode==='ready'?uiText('放開更新價格'):uiText('下拉更新價格'))
    }
    indicator.style.transform='translate(-50%,'+y+'px)'
    indicator.hidden=false
  }
  function clear(){
    start=null
    dragging=false
    if(!loading)indicator.hidden=true
  }
  main.addEventListener('touchstart',event=>{
    clear()
    if(loading||!enabled()||scrollY>0||event.touches.length!==1||
        event.target.closest('input,textarea,select'))return
    start=event.touches[0]
  },{passive:true})
  main.addEventListener('touchmove',event=>{
    if(!start)return
    if(event.touches.length!==1||!event.cancelable||scrollY>0||!enabled())return clear()
    const {clientX,clientY}=event.touches[0]
    const dx=Math.abs(clientX-start.clientX),dy=clientY-start.clientY
    if(!dragging){
      if(Math.max(dx,Math.abs(dy))<5)return
      if(dy<=dx)return clear()
      dragging=true
    }
    event.preventDefault()
    show(dy>=threshold?'ready':'',Math.min(30,Math.max(-50,dy*.82-50)))
  },{passive:false})
  main.addEventListener('touchcancel',clear,{passive:true})
  main.addEventListener('touchend',async()=>{
    const ready=dragging&&indicator.className==='ready'&&enabled()&&scrollY<=0
    clear()
    if(!ready)return
    loading=true
    show('loading',12)
    try{await refresh()}
    finally{loading=false;clear()}
  },{passive:true})
}
