// The visible rows are the draft. Only Done copies their IDs to the profile.
// Keep the original touch target alive when a hold becomes a drag.
export function bindWatchRows(main,enabled){
  let list,gesture,timer,frame
  function edit(row){
    list=row.parentElement
    // Preserve the pressed position when quote notes give rows different heights.
    const rows=[...list.children],heights=rows.map(el=>el.offsetHeight)
    rows.forEach((el,i)=>el.style.minHeight=heights[i]+'px')
    main.classList.add('editingWatch')
    main.querySelector('.marketHead').setAttribute('inert','')
    document.querySelector('nav').setAttribute('inert','')
    for(const button of main.querySelectorAll('.watchRow .asset,.watchAccess')){
      button.tabIndex=-1
      button.setAttribute('aria-disabled','true')
    }
  }
  function reset(){
    finish(false)
    if(!list)return
    list=null
    main.classList.remove('editingWatch')
    document.querySelector('nav').removeAttribute('inert')
  }
  main.addEventListener('contextmenu',e=>{
    if(e.target.closest('.watchRow'))e.preventDefault()
  })
  main.addEventListener('click',e=>{
    if(!list)return
    const row=e.target.closest('.watchRow')
    if(!row&&!e.target.closest('.watchAccess'))return
    e.stopPropagation()
    if(row&&!gesture&&enabled()&&e.target.closest('[data-action=watchRemove]')){
      const next=row.nextElementSibling||row.previousElementSibling
      row.remove()
      const focus=next?.querySelector('[data-action=watchRemove]')||main.querySelector('[data-action=watchDone]')
      focus.focus({preventScroll:true})
    }
  })
  main.addEventListener('keydown',e=>{
    const row=e.target.closest('.watchRow')
    if(!row||gesture||!enabled())return
    if(!list&&(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')){
      e.preventDefault()
      edit(row)
      row.querySelector('[data-action=watchDrag]').focus({preventScroll:true})
    }else if(list&&e.target.matches('[data-action=watchDrag]')&&['ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault()
      if(e.key==='ArrowUp')row.previousElementSibling?.before(row)
      else row.nextElementSibling?.after(row)
      e.target.focus()
      row.scrollIntoView({block:'nearest'})
    }
  })
  main.addEventListener('pointerdown',e=>{
    if(gesture)return finish(false)
    const target=e.target.closest(list?'[data-action=watchDrag]':'.watchRow .asset')
    if(!target||!e.isPrimary||e.button!==0||!enabled())return
    gesture={id:e.pointerId,row:target.closest('.watchRow'),x:e.clientX,y:e.clientY}
    target.setPointerCapture(e.pointerId)
    if(list)start()
    else timer=setTimeout(start,420)
  })
  function start(){
    const g=gesture
    if(!g.row.isConnected||!enabled())return finish(false)
    if(!list)edit(g.row)
    g.rows=[...list.children]
    g.rects=g.rows.map(row=>row.getBoundingClientRect())
    g.to=g.from=g.rows.indexOf(g.row)
    g.scroll=scrollY
    g.bottom=main.querySelector('.editBar').getBoundingClientRect().top
    g.row.classList.add('dragged')
  }
  // Native swipes scroll as usual until the hold threshold. Afterwards the
  // finger owns the reorder, including when it started at scroll position 0.
  main.addEventListener('touchmove',e=>{
    if(!gesture?.rows||!e.cancelable)return
    e.preventDefault()
  },{passive:false})
  main.addEventListener('pointermove',e=>{
    const g=gesture
    if(!g||g.id!==e.pointerId)return
    if(!g.rows){
      if(Math.hypot(e.clientX-g.x,e.clientY-g.y)>8)finish(false)
      return
    }
    cancelAnimationFrame(frame)
    drag(e.clientY)
  })
  function drag(y){
    const {rects,rows,row,from,scroll,bottom}=gesture
    const origin=rects[from]
    const dy=Math.max(rects[0].top-origin.top,Math.min(rects.at(-1).bottom-origin.bottom,y-gesture.y+scrollY-scroll))
    // Swap as the leading edge passes the neighbour's midpoint. Even the
    // first and last rows can be reached when their heights differ.
    let to=from
    while(dy<0&&to>0&&origin.top+dy<rects[to-1].top+rects[to-1].height/2)to--
    while(dy>0&&to<rows.length-1&&origin.bottom+dy>rects[to+1].top+rects[to+1].height/2)to++
    row.style.transform='translateY('+dy+'px)'
    if(gesture.to!==to){
      gesture.to=to
      rows.forEach((other,i)=>{
        if(i===from)return
        const shift=i>=to&&i<from?1:i>from&&i<=to?-1:0
        other.style.transform=shift?'translateY('+shift*origin.height+'px)':''
      })
    }
    const speed=y<48?-7:y>bottom-48?7:0
    if(speed)frame=requestAnimationFrame(()=>{
      const before=scrollY
      scrollBy(0,speed)
      if(scrollY!==before)drag(y)
    })
  }
  for(const type of ['pointerup','pointercancel','lostpointercapture']){
    main.addEventListener(type,e=>{
      if(gesture?.id===e.pointerId)finish(type==='pointerup')
    })
  }
  function finish(commit){
    const g=gesture
    gesture=null
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    if(!g?.rows)return
    if(commit&&g.to!==g.from){
      if(g.to<g.from)g.rows[g.to].before(g.row)
      else g.rows[g.to].after(g.row)
    }
    g.row.classList.remove('dragged')
    for(const row of g.rows)row.style.transform=''
  }
  return {
    get active(){return !!(list||gesture)},
    get editing(){return !!list},
    get ids(){return [...list.querySelectorAll('.asset')].map(el=>el.dataset.id)},
    reset
  }
}
