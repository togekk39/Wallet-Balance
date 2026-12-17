// Keep the selected tab in view without scrolling the market page or index cards.
export function bindWatchTabs(strip,move,left=0,focused=false){
  const tabs=[...strip.children],selected=strip.querySelector('[aria-selected=true]')
  const direction=getComputedStyle(strip).direction==='rtl'?-1:1
  let gesture,hold,frame,blockClick=false
  strip.scrollLeft=left
  if(focused)selected.focus({preventScroll:true})
  if(tabs.length<2)return

  function edges(){
    const max=strip.scrollWidth-strip.clientWidth
    const x=direction===1?strip.scrollLeft:max+strip.scrollLeft
    strip.classList.toggle('moreLeft',x>1)
    strip.classList.toggle('moreRight',x<max-1)
  }
  function reveal(){
    if(gesture||!strip.isConnected)return
    const box=strip.getBoundingClientRect(),active=selected.getBoundingClientRect()
    if(active.left<box.left)strip.scrollLeft+=active.left-box.left
    else if(active.right>box.right)strip.scrollLeft+=active.right-box.right
    edges()
  }
  // Runs on the first layout and when rotating the device.
  new ResizeObserver(reveal).observe(strip)
  strip.onscroll=edges
  strip.onkeydown=e=>{
    if(e.key==='Escape'&&gesture)return finish(false)
    if(gesture||e.altKey||e.ctrlKey||e.metaKey)return
    const i=tabs.indexOf(e.target),n=tabs.length
    const next={ArrowLeft:(i-direction+n)%n,ArrowRight:(i+direction+n)%n,Home:0,End:n-1}[e.key]
    if(!Number.isInteger(next))return
    e.preventDefault()
    tabs[next].focus({preventScroll:true})
    tabs[next].click()
  }
  strip.onclick=e=>{
    if(blockClick&&e.detail)e.stopPropagation()
    else if(selected.contains(e.target))reveal()
  }
  strip.oncontextmenu=e=>e.preventDefault()
  strip.onpointerdown=e=>{
    if(gesture)return finish(false)
    const tab=e.target.closest('[role=tab]')
    if(!tab||!e.isPrimary||e.button!==0||strip.classList.contains('dragging'))return
    blockClick=false
    const swipe=e.pointerType==='touch'&&strip.scrollWidth>strip.clientWidth
    gesture={id:e.pointerId,tab,from:tabs.indexOf(tab),x:e.clientX,y:e.clientY,swipe}
    tab.setPointerCapture(e.pointerId)
    // Leave quick swipes to native scrolling when the row overflows.
    if(e.pointerType==='touch')hold=setTimeout(start,280)
  }
  function start(){
    clearTimeout(hold)
    const g=gesture
    if(!strip.isConnected)return
    blockClick=true
    g.left=strip.scrollLeft
    g.edge=strip.getBoundingClientRect()
    g.rects=tabs.map(tab=>tab.getBoundingClientRect())
    g.to=g.from
    strip.classList.add('dragging')
    g.tab.classList.add('dragged')
  }
  strip.addEventListener('touchmove',e=>{
    if(!gesture?.rects||!e.cancelable)return
    e.preventDefault()
    e.stopPropagation() // A drag must not also start pull-to-refresh.
  },{passive:false})
  strip.onpointermove=e=>{
    const g=gesture
    if(!g||e.pointerId!==g.id)return
    if(!g.rects){
      const dx=Math.abs(e.clientX-g.x),dy=Math.abs(e.clientY-g.y)
      if(Math.max(dx,dy)<6)return
      if(g.swipe||dy>dx){
        blockClick=true
        return finish(false)
      }
      start()
    }
    cancelAnimationFrame(frame)
    drag(e.clientX)
  }
  function drag(x){
    if(!strip.isConnected)return
    const {from,rects,edge,tab}=gesture
    const origin=rects[from],first=rects[0],last=rects[rects.length-1]
    const min=Math.min(first.left,last.left)-origin.left,max=Math.max(first.right,last.right)-origin.right
    const dx=Math.max(min,Math.min(max,x-gesture.x+strip.scrollLeft-gesture.left))
    // Preview the insertion with transforms. The DOM and saved order stay
    // untouched until release, even if the pointer reverses or is cancelled.
    const step=dx>0?direction:-direction
    let to=from,distance=0
    while(rects[to+step]&&Math.abs(dx)>distance+rects[to+step].width/2){
      to+=step
      distance+=rects[to].width
    }
    tab.style.transform='translateX('+dx+'px)'
    if(gesture.to!==to){
      gesture.to=to
      tabs.forEach((other,i)=>{
        if(i===from)return
        const shift=i>=to&&i<from?1:i>from&&i<=to?-1:0
        other.style.transform=shift?'translateX('+shift*direction*origin.width+'px)':''
      })
    }
    const scroll=x<edge.left+28?-6:x>edge.right-28?6:0
    if(scroll)frame=requestAnimationFrame(()=>{
      const before=strip.scrollLeft
      strip.scrollLeft+=scroll
      if(strip.scrollLeft!==before)drag(x)
    })
  }
  strip.onpointerup=strip.onpointercancel=strip.onlostpointercapture=e=>{
    if(gesture?.id===e.pointerId)finish(e.type==='pointerup')
  }
  async function finish(commit){
    const g=gesture
    gesture=null
    clearTimeout(hold)
    cancelAnimationFrame(frame)
    if(!g.rects)return
    if(!commit)strip.scrollLeft=g.left
    if(commit&&g.to!==g.from){
      g.tab.focus({preventScroll:true})
      await move(g.from,g.to)
    }
    strip.classList.remove('dragging')
    g.tab.classList.remove('dragged')
    for(const tab of tabs)tab.style.transform=''
  }
}
