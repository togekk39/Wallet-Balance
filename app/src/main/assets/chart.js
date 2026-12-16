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
// Fixed periods are wall-clock windows, even when the only cached samples
// cover the last hour. Only "all" fits the plot to the actual observations.
const day=86400000
export function chartWindow(series,days,now=Date.now()){
  const all=days===999
  const to=all&&series.length?series[series.length-1][0]:now
  const from=all?series[0]?.[0]??now:now-days*day
  const points=series.filter(([t])=>t>=from&&t<=to)
  let low=null,high=null
  for(const [,v] of points){
    if(low===null||v<low)low=v
    if(high===null||v>high)high=v
  }
  return {points,from,to,days,low,high,
    partial:!all&&(points.length<2||points[0][0]-from>days*day*.08||
      to-points[points.length-1][0]>Math.min(days*day*.08,1.5*day))}
}

export function resetRange(range){
  return range.base||range
}

// Half-open indices for observations in [from,to]. Keep original timestamps
// and avoid copying the entire series for each movement in a long pinch.
function bound(points,time,after=false){
  let l=0,h=points.length
  while(l<h){
    const mid=(l+h)>>1,t=points[mid][0]
    if(t<time||after&&t===time)l=mid+1
    else h=mid
  }
  return l
}
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n))
function viewport(range,start,duration){
  const base=resetRange(range)
  const {days}=base
  const length=range.to-range.from
  // Magnification must not admit observations outside the current view.
  const bounds=duration<length?range:base
  const {points}=bounds
  if(points.length<2||duration>=bounds.to-bounds.from)return bounds
  let from=clamp(start,bounds.from,bounds.to-duration)
  const i=bound(points,from)
  if(i+1>=points.length||points[i+1][0]>from+duration){
    // Snap a gap to a nearby pair of real observations. Preserve the scale
    // when panning and never expand past the original wall-clock interval.
    const center=from+duration/2
    let index=-1,best=Infinity
    for(let j=0;j+1<points.length;j++){
      const a=points[j][0],b=points[j+1][0]
      if(b-a>duration&&duration>=length)continue
      const distance=Math.abs((a+b)/2-center)
      if(distance<best){index=j;best=distance}
    }
    if(index<0)return range
    const first=points[index][0],second=points[index+1][0]
    duration=Math.max(duration,second-first)
    if(duration>=bounds.to-bounds.from)return bounds
    from=clamp(from,Math.max(bounds.from,second-duration),Math.min(first,bounds.to-duration))
  }
  const to=from+duration
  if(from===range.from&&to===range.to)return range
  const visible=points.slice(bound(points,from),bound(points,to,true))
  let low=Infinity,high=-Infinity
  for(const [,v] of visible){low=Math.min(low,v);high=Math.max(high,v)}
  return {base,from,to,days,points:visible,low,high,
    partial:visible[0][0]-from>duration*.08||to-visible[visible.length-1][0]>Math.min(duration*.08,1.5*day)}
}
export function zoomRange(range,factor,anchor=.5){
  if(!Number.isFinite(factor)||factor<=0||factor===1||!Number.isFinite(anchor))return range
  const length=range.to-range.from
  const duration=Math.max(1,Math.round(length/factor))
  return viewport(range,Math.round(range.from+(length-duration)*clamp(anchor,0,1)),duration)
}
export function panRange(range,fraction){
  if(!range.base||!Number.isFinite(fraction)||!fraction)return range
  const length=range.to-range.from
  return viewport(range,Math.round(range.from+length*fraction),length)
}

function coordinates(points,w,h,range){
  let hi=-Infinity,lo=Infinity
  for(const [,v] of points){hi=Math.max(v,hi);lo=Math.min(v,lo)}
  const begin=range?.from??points[0][0], last=range?.to??points[points.length-1][0]
  return ([t,v])=>[+((t-begin)*w/(last-begin||1)).toFixed(2),+(hi===lo?h/2:(hi-v)*h/(hi-lo)).toFixed(2)]
}
function geometry(points,w,h,step=false,range){
  const xy=coordinates(points,w,h,range)
  const shown=thin(points,w*.65|0).map(xy)
  const path=shown.map(([x,y],i)=>i===0?`M${x},${y}`:step?`H${x}V${y}`:`L${x},${y}`).join('')
  return {xy,path,start:shown[0][1],end:shown[shown.length-1][1],left:shown[0][0],right:shown[shown.length-1][0]}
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
export function plot(range,step){
  const {points,days,from,to}=range
  const {path,start,end,left,right}=geometry(points,width,height,step,range)
  const labels=Array.from({length:5},(_,i)=>{
    const d=new Date(from+(to-from)*i/4)
    const label=to-from<4*60_000?clock(d)+':'+pad(d.getSeconds()):
      to-from<=day?clock(d):to-from<4*day?date(d)+' '+pad(d.getHours())+'時':
      to-from>180*day?String(d.getFullYear()).slice(-2)+'/'+pad(d.getMonth()+1):date(d)
    return '<span>'+label+'</span>'
  })
  const last=points.length-1
  return `<div id="chart" data-from="${from}" data-to="${to}" data-points="${points.length}" tabindex="0" role="slider"
    aria-valuemin="0" aria-valuemax="${last}" aria-valuenow="${last}" aria-valuetext="${timestamp(points[last][0])}"
    aria-label="${range.base?'趨勢圖，滑動平移、按住查價、輕點兩下還原':'趨勢圖，左右滑動查價、雙指或輕點兩下放大'}">
  <svg class="curve" aria-hidden="true" pointer-events="none" viewBox="0 -14 ${viewWidth} 180" preserveAspectRatio="none">
    <defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="#1570ff" stop-opacity=".235"/><stop offset=".62" stop-color="#2685ff" stop-opacity=".07"/>
      <stop offset="1" stop-color="#4099ff" stop-opacity="0"/>
    </linearGradient></defs>
    <path stroke="var(--muted)" opacity=".54" stroke-width="1" stroke-dasharray="2 4" d="M${left},${start}H${right}"/>
    <path d="${path}V166H${left}Z" fill="url(#fade)"/>
    <path d="${path}" stroke="#1570ff" fill="none" stroke-width="2.25" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${right}" cy="${end}" r="9.5" fill="#1570ff" opacity=".16"/>
    <circle cx="${right}" cy="${end}" r="4.7" stroke="var(--bg)" stroke-width="1.75" fill="#1570ff"/>
    <g id="cursor" style="display:none"><path stroke="var(--blue)" opacity=".7" stroke-width="1.2" stroke-dasharray="3 3" d="M0,-14V166"/>
      <circle id="dot" cy="0" r="6" stroke="var(--bg)" stroke-width="2.5" fill="var(--blue)"/></g>
  </svg><div class="axis${to-from<4*day&&to-from>day?' detailed':''}" style="pointer-events:none">${labels.join('')}</div><span class="chartStamp" aria-hidden="true" hidden></span></div>`
}

// Preserve capture while replacing the graphics under the fingers.
export function repaintChart(range,step){
  const chart=document.getElementById('chart')
  if(!chart||range.points.length<2)return
  const fragment=document.createElement('div')
  fragment.innerHTML=plot(range,step)
  const next=fragment.firstElementChild
  for(const attr of next.attributes)chart.setAttribute(attr.name,attr.value)
  chart.textContent=''
  while(next.firstChild)chart.appendChild(next.firstChild)
}

// The SVG reserves space after its last point for the halo. Dragging into
// that margin should reach the latest observation, not clear the selection.
function nearest({points,from,to},fraction){
  const t=from+(to-from)*Math.max(0,Math.min(1,fraction*viewWidth/width))
  const grace=(to-from)*.025
  if(t<points[0][0]-grace||t>points[points.length-1][0]+grace)return -1
  let l=0,h=points.length-1
  while(l<h){
    const mid=(l+h)>>1
    if(points[mid][0]<t)l=mid+1
    else h=mid
  }
  return l>0&&t-points[l-1][0]<points[l][0]-t?l-1:l
}

export function scrub(range,show,step,onZoom){
  let {points}=range
  const chart=document.getElementById('chart')
  if(!chart||points.length<2)return
  let xy,cursor,dot,stamp,last
  let gesture=null,pinch=null,tap=null,previous=-1
  function bind(){
    points=range.points
    last=points.length-1
    xy=coordinates(points,width,height,range)
    cursor=chart.querySelector('#cursor')
    dot=chart.querySelector('#dot')
    stamp=chart.querySelector('.chartStamp')
  }
  bind()
  function applyRange(next){
    if(!onZoom||range===next||next.points.length<2)return
    select(-1)
    range=next
    onZoom(next)
    bind()
  }
  function select(idx){
    if(previous===idx)return
    previous=idx
    const active=idx>=0
    cursor.style.display=active?'':'none'
    stamp.hidden=!active
    const point=points[active?idx:last]
    const when=timestamp(point[0])
    if(active){
      const [x,y]=xy(point)
      cursor.setAttribute('transform','translate('+x+' 0)')
      dot.setAttribute('cy',y)
      stamp.style.setProperty('--position',x/viewWidth*100+'%')
      stamp.classList.toggle('below',y<height*.38)
      stamp.textContent=when
    }
    show(active?point:null)
    chart.setAttribute('aria-valuenow',active?idx:last)
    // Respect the same currency, precision and privacy mask as the header.
    const text=active?document.querySelector('#reading .big')?.textContent:''
    chart.setAttribute('aria-valuetext',text?when+' · '+text:when)
  }
  const read=e=>{
    const box=chart.getBoundingClientRect()
    if(box.width)select(nearest(range,(e.clientX-box.left)/box.width))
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
        return
      }
      gesture.mode=onZoom&&range.base&&e.timeStamp-gesture.start<260?'pan':'read'
    }
    if(gesture.mode==='pan'){
      select(-1)
      applyRange(panRange(gesture.range,-dx/chart.getBoundingClientRect().width*viewWidth/width))
    }else read(e)
  }
  chart.onlostpointercapture=chart.onpointercancel=chart.onpointerup=e=>{
    if(!gesture||gesture.id!==e.pointerId)return
    const short=onZoom&&e.type==='pointerup'&&!gesture.mode&&e.timeStamp-gesture.start<260
    gesture=null
    select(-1)
    if(short&&tap&&e.timeStamp-tap.time<340&&Math.hypot(e.clientX-tap.x,e.clientY-tap.y)<28){
      tap=null
      applyRange(range.base?resetRange(range):zoomRange(range,2,anchor(e.clientX)))
    }else tap=short?{time:e.timeStamp,x:e.clientX,y:e.clientY}:null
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
      if(range.base&&e.shiftKey&&['ArrowLeft','ArrowRight'].includes(e.key)){
        e.preventDefault()
        applyRange(panRange(range,e.key==='ArrowLeft'?-.5:.5))
        return
      }
    }
    const i=previous<0?last:previous, jump=Math.max(1,Math.round(last/10))
    const index={ArrowLeft:i-1,ArrowDown:i-1,ArrowRight:i+1,ArrowUp:i+1,
      Home:0,End:last,PageUp:i+jump,PageDown:i-jump}[e.key]
    if(e.key==='Escape'){select(-1);return}
    if(!Number.isInteger(index))return
    e.preventDefault()
    select(Math.max(0,Math.min(last,index)))
  }
  chart.onblur=()=>{if(!gesture)select(-1)}
  return applyRange
}
