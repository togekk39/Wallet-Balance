import {uiText} from './language.js'
// Only real observations are plotted. Downsample dense plots by pixel bucket,
// retaining the local extrema in time order.
function thin(points,limit) {
  if(points.length<=limit*2) return points
  const result=[points[0]]
  for(let i=0;i<limit;i++){
    const start=Math.floor(i*(points.length-2)/limit)+1
    const end=Math.floor((i+1)*(points.length-2)/limit)+1
    let hi=start,lo=start
    for(let k=start+1;k<end;k++){
      if(points[hi][1]<points[k][1]) hi=k
      if(points[lo][1]>points[k][1]) lo=k
    }
    result.push(points[Math.min(hi,lo)])
    if(hi!==lo) result.push(points[Math.max(hi,lo)])
  }
  result.push(points[points.length-1])
  return result
}
// Presets set the initial viewport and the reset target. Keep a separate
// timeline, so moving across a preset boundary never discards cached points.
const day=86400000
export const exchangeTolerance=4*day
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n))

// Half-open indices for observations in [from,to].
export function bound(points,time,after=false){
  let l=0,h=points.length
  while(l<h){
    const mid=(l+h)>>1,t=points[mid][0]
    if(t<time||after&&t===time)l=mid+1
    else h=mid
  }
  return l
}
// The last price known at the left edge can be a few seconds outside the
// window by the time a request completes. Keep its actual time for inspection.
// Limit carry-in by the sampling interval, allowing for exchange holidays.
export function startTolerance(age,exchange=false){
  if(exchange)return exchangeTolerance
  // A calendar quarter can span 91 or 92 days. Beyond the provider's
  // trailing 90 hourly days the boundary is covered by a daily observation.
  const hours=age<=1.05*day?1:age<=8*day?2:age<=31*day?4:age<=90*day?8:36
  return hours*3600000
}
// Check what is actually visible, not just the age of the oldest cached
// observation. Two tiny islands of quotes can bracket a very large hole.
// Bound the expected density by the chart width and allow market holidays.
export function historyGap(series,from,to,now,exchange=false){
  if(!(to>from))return null
  const i=bound(series,from),end=bound(series,to,true)
  if(i===end)return {from,to}
  let first=Infinity,last=-Infinity
  // Narrow historical windows can be fetched hourly even when a previous
  // annual request provided just one observation per day.
  const toleranceAt=time=>!exchange&&to-from<=14*day&&now-time<=365*day?
    3600000:startTolerance(now-time,exchange)
  const missing=(a,b,edge)=>{
    const tolerance=toleranceAt(a)
    // A provider can sample just before one UTC hour and just after the
    // next. Hourly cache buckets then leave a gap of nearly two hours.
    const threshold=exchange?tolerance:Math.max((to-from)/100,edge?tolerance:2.25*tolerance)
    if(b-a<=threshold)return
    first=Math.min(first,a)
    last=Math.max(last,b)
  }
  const left=series[i][0]
  const before=i>0&&from-series[i-1][0]<=toleranceAt(from)
  const slack=exchange?Math.min(3600000,(to-from)*.025):Math.min(300000,(to-from)*.01)
  if(!before&&left-from>slack){
    first=from
    last=left
  }else missing(from,left,true)
  for(let j=i+1;j<end;j++)missing(series[j-1][0],series[j][0],false)
  missing(series[end-1][0],to,true)
  if(first<last)return {from:first,to:last}
  if(end-i===1&&to-from>=toleranceAt(from))return {from,to}
  return null
}
function windowData(timeline,from,to){
  // A portfolio's common history can be much shorter than its members'
  // cached histories. Resolve again on every pan, pinch, restore and reset.
  if(timeline.holdings){
    const {series,subset,count,breaks}=timeline.holdings(from,to)
    timeline={...timeline,points:series,subset,count,breaks}
  }
  const series=timeline.points
  const start=bound(series,from),end=bound(series,to,true)
  const duration=to-from
  const tolerance=startTolerance(timeline.to-from,timeline.exchange)
  const carry=start>0&&start<end&&series[start][0]!==from&&!timeline.breaks?.has(series[start][0])&&
    from-series[start-1][0]<=tolerance
  const points=series.slice(carry?start-1:start,end)
  let low=null,high=null,gap=false
  for(const [t,v] of points){
    if(t!==points[0][0]&&timeline.breaks?.has(t))gap=true
    if(low===null||v<low)low=v
    if(high===null||v>high)high=v
  }
  const lateStart=!points.length||points[0][0]-from>Math.min(duration*.08,tolerance)
  const tail=timeline.exchange?tolerance:Math.min(duration*.08,1.5*day)
  return {timeline,points,from,to,low,high,carry,lateStart,
    partial:points.length<2||lateStart||gap||to-points[points.length-1][0]>tail}
}

// The preset identifiers 30/90/365 also select the provider's resolution.
// The visible month, quarter and year are calendar intervals in local time.
export function periodStart(days,now,first=0){
  if(days===999)return first
  const months=days===30?1:days===90?3:days===365?12:0
  if(!months)return now-days*day
  const date=new Date(now),dayOfMonth=date.getDate()
  date.setMonth(date.getMonth()-months,1)
  const last=new Date(date.getFullYear(),date.getMonth()+1,0).getDate()
  date.setDate(Math.min(dayOfMonth,last))
  return date.getTime()
}

// Even "All" ends at the phone's current time. A stale close remains at
// its actual timestamp instead of becoming the end of the time axis.
export function chartWindow(series,days,now=Date.now(),historyDays=0,exchange=false,holdings){
  const all=days===999
  const end=bound(series,now,true)
  const points=end===series.length?series:series.slice(0,end)
  const first=points[0]?.[0]??now
  const to=now
  const from=periodStart(days,now,first)
  const earliest=Math.min(first,now-historyDays*day)
  const timeline={points,from:Math.min(earliest,from),earliest,to,now,exchange,holdings}
  const preset=windowData(timeline,from,to)
  preset.days=days
  if(all&&!preset.timeline.breaks?.size)preset.partial=false
  return preset
}

export function resetRange(range){
  return range.base||range
}

// For providers with trailing periods only, size the request by the oldest
// visible time. A zoomed view inside a yearly preset may need hourly data.
export function historyPeriod(range){
  if(!range.base)return range.days
  const age=(range.timeline.now-range.from)/day
  return [1,7,30,90,365,730].find(n=>n>=age)||730
}

// Save actual timestamps, not a zoom ratio. A translated viewport can have
// exactly the preset's width or be wider. New quotes must not move it.
export function restoreRange(range,start,end){
  const base=resetRange(range)
  const {timeline,days}=base
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return range
  const duration=Math.min(end-start,timeline.to-timeline.from)
  const from=clamp(start,timeline.from,timeline.to-duration)
  const to=from+duration
  if(from===base.from&&to===base.to)return base
  if(from===range.from&&to===range.to)return range
  return {...windowData(timeline,from,to),days,base}
}

export function zoomRange(range,factor,anchor=.5){
  if(!Number.isFinite(factor)||factor<=0||factor===1||!Number.isFinite(anchor))return range
  const {from,to,points,timeline}=range
  const length=to-from
  if(!length||factor>1&&points.length<2)return range
  let duration=clamp(Math.round(length/factor),1,timeline.to-timeline.from)
  let start=Math.round(from+(length-duration)*clamp(anchor,0,1))
  // When magnifying, keep at least two real observations around the anchor.
  // Zooming out and panning always use the complete timeline instead.
  if(duration<length){
    const i=bound(points,start)
    if(i+1>=points.length||points[i+1][0]>start+duration){
      const center=start+duration/2
      let index=0,best=Infinity
      for(let j=0;j+1<points.length;j++){
        const distance=Math.abs((points[j][0]+points[j+1][0])/2-center)
        if(distance<best){index=j;best=distance}
      }
      const first=Math.max(from,points[index][0]),second=points[index+1][0]
      duration=Math.max(duration,second-first)
      if(duration>=length)return range
      start=clamp(start,Math.max(from,second-duration),Math.min(first,to-duration))
    }
  }
  return restoreRange(range,start,start+duration)
}

export function panRange(range,fraction){
  if(!Number.isFinite(fraction)||!fraction)return range
  const length=range.to-range.from
  // A partially cached annual preset may start before the earliest sample.
  // Do not let the user pan further into that empty margin.
  const floor=Math.min(range.from,range.timeline.earliest)
  const start=clamp(Math.round(range.from+length*fraction),floor,range.timeline.to-length)
  return restoreRange(range,start,start+length)
}

function coordinates(points,w,h,range){
  let hi=-Infinity,lo=Infinity
  for(const [,v] of points){hi=Math.max(v,hi);lo=Math.min(v,lo)}
  const begin=range?.from??points[0][0], last=range?.to??points[points.length-1][0]
  return ([t,v])=>[+(Math.max(0,t-begin)*w/(last-begin||1)).toFixed(2),+(hi===lo?h/2:(hi-v)*h/(hi-lo)).toFixed(2)]
}
function geometry(points,w,h,step=false,range){
  const xy=coordinates(points,w,h,range)
  const breaks=range?.timeline?.breaks
  const [left,start]=xy(points[0]),[right,end]=xy(points.at(-1))
  // Split before thinning so even a short outage in a dense series survives.
  let path='',area='',first=0
  for(let i=1;i<=points.length;i++){
    if(i<points.length&&!breaks?.has(points[i][0]))continue
    const segment=first===0&&i===points.length?points:points.slice(first,i)
    const limit=Math.max(1,Math.floor(w*.65*segment.length/points.length))
    const shown=thin(segment,limit).map(xy)
    const line=shown.map(([x,y],j)=>j===0?`M${x},${y}`:step?`H${x}V${y}`:`L${x},${y}`).join('')
    path+=shown.length===1?line+'h0':line
    area+=line+`V${h+24}H${shown[0][0]}Z`
    first=i
  }
  return {path,area,start,end,left,right}
}
export function spark(points,change){
  if(points.length<2) return '<span class="nospark">—</span>'
  const {path}=geometry(points,76,25)
  const ink=change<0?'var(--red)':'var(--green)'
  return `<svg class="spark" aria-hidden="true" viewBox="0 -2 76 29">
    <path d="${path}V27H0Z" fill="${ink}" opacity=".075"/>
    <path fill="none" stroke="${ink}" stroke-width="1.65" stroke-linejoin="round" d="${path}"/></svg>`
}

const width=360, viewWidth=374, height=142
const pad=n=>String(n).padStart(2,'0')
const date=d=>(d.getMonth()+1)+'/'+d.getDate()
const clock=d=>pad(d.getHours())+':'+pad(d.getMinutes())
function timestamp(time){
  const d=new Date(time)
  return d.getFullYear()+'/'+date(d)+' '+clock(d)
}
// Portfolio presets have one more slider position at the right edge: the
// current total. It is not a price sample, and never enters the curve or P&L.
const liveEdge=range=>!range.base&&!!range.timeline.holdings&&range.points.length>0
const sliderEnd=range=>liveEdge(range)?range.points.length:Math.max(0,range.points.length-1)
export function plot(range,step){
  const {points,from,to}=range
  const {path,area,start,end,left,right}=points.length?geometry(points,width,height,step,range):{}
  const dates=new Date(from).toDateString()!==new Date(to).toDateString()
  const years=new Date(from).getFullYear()!==new Date(to).getFullYear()
  const endpoints=!range.base&&to-from>=4*60_000
  const labels=Array.from({length:5},(_,i)=>{
    const d=new Date(from+(to-from)*i/4)
    const label=endpoints&&i%4===0?(years?d.getFullYear()+'/':'')+date(d)+' '+clock(d):
      to-from<4*60_000?clock(d)+':'+pad(d.getSeconds()):
      to-from<=day?(i%4===0&&dates?date(d)+' ':'')+clock(d):to-from<4*day?date(d)+' '+pad(d.getHours())+uiText('時'):
      to-from>365*day?d.getFullYear()+'/'+pad(d.getMonth()+1):date(d)
    return '<span>'+label+'</span>'
  })
  const last=sliderEnd(range)
  const endTime=liveEdge(range)?to:points[last]?.[0]
  const hint=range.base?uiText('輕點兩下還原'):uiText('雙指或輕點兩下放大')
  return `<div id="chart" data-from="${from}" data-to="${to}" data-points="${points.length}" tabindex="0" role="slider"
    aria-valuemin="0" aria-valuemax="${last}" aria-valuenow="${last}" aria-valuetext="${points.length?timestamp(endTime):uiText('此區間無資料')}"
    aria-label="${uiText('趨勢圖，右拖看較早、左拖看較新、長按查價')}、${hint}">
  <svg class="curve" aria-hidden="true" pointer-events="none" viewBox="0 -14 ${viewWidth} 180" preserveAspectRatio="none">
    <defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="#1570ff" stop-opacity=".235"/><stop offset=".62" stop-color="#2685ff" stop-opacity=".07"/>
      <stop offset="1" stop-color="#4099ff" stop-opacity="0"/>
    </linearGradient></defs>
    ${points.length?`<path stroke="var(--muted)" opacity=".54" stroke-width="1" stroke-dasharray="2 4" d="M${left},${start}H${right}"/>
    <path d="${area}" fill="url(#fade)"/>
    <path d="${path}" stroke="#1570ff" fill="none" stroke-width="2.25" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${right}" cy="${end}" r="9.5" fill="#1570ff" opacity=".16"/>
    <circle cx="${right}" cy="${end}" r="4.7" stroke="var(--bg)" stroke-width="1.75" fill="#1570ff"/>`:
      uiText('<text x="187" y="76" fill="var(--secondary)" font-size="14" text-anchor="middle">此區間暫無資料</text>')}
    <g id="cursor" style="display:none"><path stroke="var(--blue)" opacity=".7" stroke-width="1.2" stroke-dasharray="3 3" d="M0,-14V166"/>
      <circle id="dot" cy="0" r="6" stroke="var(--bg)" stroke-width="2.5" fill="var(--blue)"/></g>
  </svg><div class="axis${endpoints||to-from<4*day&&dates?' detailed':''}" style="pointer-events:none">${labels.join('')}</div><span class="chartStamp" aria-hidden="true" hidden></span></div>`
}

// Preserve capture while replacing the graphics under the fingers.
export function repaintChart(range,step){
  const chart=document.getElementById('chart')
  if(!chart)return
  const fragment=document.createElement('div')
  fragment.innerHTML=plot(range,step)
  const next=fragment.firstElementChild
  for(const attr of next.attributes)chart.setAttribute(attr.name,attr.value)
  chart.textContent=''
  while(next.firstChild)chart.appendChild(next.firstChild)
}

// The SVG reserves space after its last point for the halo. Dragging into
// that margin should reach the latest observation, not clear the selection.
function nearest({points,from,to,carry,timeline},fraction){
  if(!points.length)return -1
  const t=from+(to-from)*Math.max(0,Math.min(1,fraction*viewWidth/width))
  const grace=(to-from)*.025
  if(carry&&t<=(from+points[1][0])/2)return 0
  if(t<points[0][0]-grace||t>points[points.length-1][0]+grace)return -1
  let l=0,h=points.length-1
  while(l<h){
    const mid=(l+h)>>1
    if(points[mid][0]<t)l=mid+1
    else h=mid
  }
  // Leave the gap blank, allowing a pixel at either end to hit the point.
  if(l>0&&timeline.breaks?.has(points[l][0])&&
      Math.min(t-points[l-1][0],points[l][0]-t)>(to-from)/width)return -1
  return l>0&&t-points[l-1][0]<points[l][0]-t?l-1:l
}

export function scrub(range,show,step,onZoom,onSettled=()=>{}){
  let {points}=range
  const chart=document.getElementById('chart')
  if(!chart)return
  let xy,cursor,dot,stamp,last
  let gesture=null,pinch=null,tap=null,previous=-1,changed=false,deferred=null
  function bind(){
    points=range.points
    last=sliderEnd(range)
    xy=coordinates(points,width,height,range)
    cursor=chart.querySelector('#cursor')
    dot=chart.querySelector('#dot')
    stamp=chart.querySelector('.chartStamp')
  }
  bind()
  function settle(){
    if(gesture||pinch)return
    if(changed){
      changed=false
      onSettled(range)
    }
    const redraw=deferred
    deferred=null
    redraw?.()
  }
  function applyRange(next){
    if(!onZoom||range===next||range.from===next.from&&range.to===next.to)return
    select(-1)
    range=next
    onZoom(next)
    bind()
    changed=true
    settle()
  }
  function select(idx){
    if(previous===idx||!points.length)return
    previous=idx
    const missing=idx===null,active=!missing&&idx>=0,current=idx===points.length
    cursor.style.display=active?'':'none'
    stamp.hidden=!active
    const point=active&&!current?points[idx]:null
    const when=missing?uiText('此區間無資料'):timestamp(points[active?idx:last]?.[0]??range.to)
    const caption=show(point,missing)?.caption
    stamp.classList.toggle('subtotal',!!caption)
    if(active){
      // Place the timestamp clear of the last dot, even for the live edge.
      const [sampleX,y]=xy(point||points.at(-1))
      const x=current?width:sampleX
      cursor.setAttribute('transform','translate('+x+' 0)')
      dot.style.display=current?'none':''
      if(!current)dot.setAttribute('cy',y)
      stamp.style.setProperty('--position',x/viewWidth*100+'%')
      stamp.classList.toggle('below',y<height*.38)
      stamp.textContent=caption?when+'\n'+caption:when
    }
    chart.setAttribute('aria-valuenow',active?idx:last)
    // Respect the same currency, precision and privacy mask as the header.
    const text=caption||(active?document.querySelector('#reading .big')?.textContent:'')
    chart.setAttribute('aria-valuetext',text?when+' · '+text:when)
  }
  const read=e=>{
    const box=chart.getBoundingClientRect()
    if(!box.width)return
    const fraction=(e.clientX-box.left)/box.width
    if(liveEdge(range)&&fraction*viewWidth>=width-1)return select(last)
    const idx=nearest(range,fraction)
    // During portfolio inspection the live total is not a historical sample.
    select(idx<0&&range.timeline.holdings?null:idx)
  }
  const anchor=x=>{
    const box=chart.getBoundingClientRect()
    return box.width?clamp((x-box.left)/box.width*viewWidth/width,0,1):.5
  }
  // Pinch start, move and end stay on the same element. Suppress the
  // browser gesture only for two fingers, leaving vertical scroll intact.
  const pair=([a,b])=>({
    span:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY),
    at:anchor((a.clientX+b.clientX)/2)
  })
  chart.ontouchstart=e=>{
    if(!onZoom||e.touches.length<2)return
    if(e.cancelable)e.preventDefault()
    gesture=tap=null
    select(-1)
    stamp.hidden=true
    const {span,at}=pair(e.touches)
    pinch={range,span:Math.max(1,span),at}
  }
  chart.ontouchmove=e=>{
    if(!pinch||e.touches.length!==2)return
    if(e.cancelable)e.preventDefault()
    const {span,at}=pair(e.touches)
    const zoom=zoomRange(pinch.range,Math.max(1,span)/pinch.span,pinch.at)
    applyRange(panRange(zoom,pinch.at-at))
  }
  chart.ontouchend=chart.ontouchcancel=e=>{
    if(e.touches.length<2)pinch=null
    settle()
  }
  chart.onpointerdown=e=>{
    if(gesture||pinch||e.isPrimary===false||e.button!==0)return
    gesture={id:e.pointerId,x:e.clientX,y:e.clientY,start:e.timeStamp,range}
    chart.setPointerCapture(e.pointerId)
    read(e)
  }
  chart.onpointermove=e=>{
    if(!gesture||gesture.id!==e.pointerId)return
    const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y
    if(!gesture.mode){
      if(Math.max(Math.abs(dx),Math.abs(dy))<5)return
      tap=null
      // Never steal vertical scrolling or a pull-to-refresh.
      if(e.pointerType==='touch'&&Math.abs(dy)>Math.abs(dx)){
        gesture=null
        select(-1)
        settle()
        return
      }
      const movable=range.from>range.timeline.earliest||range.to<range.timeline.to
      gesture.mode=onZoom&&(movable||range.base)&&e.timeStamp-gesture.start<260?'pan':'read'
    }
    if(gesture.mode==='pan'){
      select(-1)
      // Keep the observation under the finger. Dragging the line right
      // moves the visible time window earlier, just like a two-finger pan.
      const shift=-dx/chart.getBoundingClientRect().width
      const next=panRange(gesture.range,shift*viewWidth/width)
      applyRange(next)
      if(dx<0&&next.to===next.timeline.to||dx>0&&next.from<=next.timeline.earliest){
        // Discard overscroll so reversing direction works on the next pixel.
        gesture.x=e.clientX
        gesture.range=next
        stamp.style.setProperty('--position','50%')
        stamp.classList.toggle('below',false)
        stamp.textContent=next.from<=next.timeline.earliest&&next.to===next.timeline.to?
          uiText('已顯示完整範圍'):dx<0?uiText('已到最新，右拖看較早'):uiText('已到最早，左拖看較新')
        stamp.hidden=false
      }else if(dx)stamp.hidden=true
    }else read(e)
  }
  chart.onlostpointercapture=chart.onpointercancel=chart.onpointerup=e=>{
    if(!gesture||gesture.id!==e.pointerId)return
    const short=onZoom&&e.type==='pointerup'&&!gesture.mode&&e.timeStamp-gesture.start<260
    gesture=null
    select(-1)
    stamp.hidden=true
    if(short&&tap&&e.timeStamp-tap.time<340&&Math.hypot(e.clientX-tap.x,e.clientY-tap.y)<28){
      tap=null
      applyRange(range.base?resetRange(range):zoomRange(range,2,anchor(e.clientX)))
    }else tap=short?{time:e.timeStamp,x:e.clientX,y:e.clientY}:null
    settle()
  }
  chart.onkeydown=e=>{
    if(gesture||pinch||e.altKey||e.metaKey||e.ctrlKey)return
    if(onZoom){
      const next={'+':2,'=':2,'-':.5}[e.key]
      if(typeof next==='number'||e.key==='0'){
        e.preventDefault()
        applyRange(next?zoomRange(range,next):resetRange(range))
        return
      }
      if(e.shiftKey&&['ArrowLeft','ArrowRight'].includes(e.key)){
        e.preventDefault()
        applyRange(panRange(range,e.key==='ArrowLeft'?-.5:.5))
        return
      }
    }
    const i=previous===null||previous<0?last:previous, jump=Math.max(1,Math.round(last/10))
    const index={ArrowLeft:i-1,ArrowDown:i-1,ArrowRight:i+1,ArrowUp:i+1,
      Home:0,End:last,PageUp:i+jump,PageDown:i-jump}[e.key]
    if(e.key==='Escape'){select(-1);return}
    if(!Number.isInteger(index))return
    e.preventDefault()
    select(Math.max(0,Math.min(last,index)))
  }
  chart.onblur=()=>{if(!gesture)select(-1)}
  // Replacing the screen during an asynchronous price refresh would also
  // discard pointer capture. Coalesce refreshes until the last finger lifts.
  applyRange.defer=redraw=>{
    if(!gesture&&!pinch)return false
    deferred=redraw
    return true
  }
  // Swap the data under an active drag or pinch without replacing the DOM
  // element holding pointer capture. Retain the gesture's original anchor
  // too, or the next move would silently restore the old, empty timeline.
  applyRange.rebase=base=>{
    if(!pinch&&gesture?.mode!=='pan')return false
    const updated=view=>restoreRange(base,view.from,view.to)
    if(gesture)gesture.range=updated(gesture.range)
    if(pinch)pinch.range=updated(pinch.range)
    range=updated(range)
    onZoom(range,true)
    bind()
    return true
  }
  return applyRange
}
