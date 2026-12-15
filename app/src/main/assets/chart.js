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
function geometry(points,w,h,step=false){
  let hi=-Infinity,lo=Infinity
  for(const [,v] of points){hi=Math.max(v,hi);lo=Math.min(v,lo)}
  const begin=points[0][0], last=points[points.length-1][0]
  const xy=([t,v])=>[+((t-begin)*w/(last-begin||1)).toFixed(2),+(hi===lo?h/2:(hi-v)*h/(hi-lo)).toFixed(2)]
  const shown=thin(points,w*.65|0).map(xy)
  const path=shown.map(([x,y],i)=>i===0?`M0,${y}`:step?`H${x}V${y}`:`L${x},${y}`).join('')
  return {xy,path,start:shown[0][1],end:shown[shown.length-1][1]}
}
export function spark(points,change){
  if(points.length<2) return '<span class="nospark">—</span>'
  const {path}=geometry(points,76,25)
  return `<svg class="spark" viewBox="0 -2 76 29"><path fill="none" stroke="${change<0?'#f3546b':'#00ad86'}" stroke-width="1.65" stroke-linejoin="round" d="${path}"/></svg>`
}
export function plot(points,days,step){
  const {path,start,end}=geometry(points,360,142,step)
  const first=points[0][0],last=points[points.length-1][0]
  const labels=Array.from({length:5},(_,i)=>{
    const d=new Date(first+(last-first)*i/4)
    return '<span>'+(days===1||last-first<86400000?d.toTimeString().slice(0,5):(d.getMonth()+1)+'/'+d.getDate())+'</span>'
  })
  return `<div id="chart" aria-label="趨勢圖，左右滑動查看數值">
  <svg class="curve" viewBox="0 -14 374 180" preserveAspectRatio="none">
    <defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="#1a79ff" stop-opacity=".19"/><stop offset="1" stop-color="#1a79ff" stop-opacity=".005"/>
    </linearGradient></defs>
    <path stroke="#aab6cb" stroke-width="1.1" stroke-dasharray="3 4" d="M0,${start}H374"/>
    <path d="${path}V166H0Z" fill="url(#fade)"/>
    <path d="${path}" stroke="#1570ff" fill="none" stroke-width="2.65" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="360" cy="${end}" r="10" fill="#176aff" opacity=".14"/>
    <circle cx="360" cy="${end}" r="4.5" fill="#176aff"/>
    <g id="cursor" style="display:none"><path stroke="#90a7c7" stroke-width="1.3" stroke-dasharray="3 3" d="M0,-14V166"/>
      <circle id="dot" cy="0" r="6" stroke="white" stroke-width="2.5" fill="#176aff"/></g>
  </svg><div class="axis">${labels.join('')}</div></div>`
}
export function scrub(points, show, step){
  const chart=document.getElementById('chart')
  if(!chart || points.length<2) return
  const {xy}=geometry(points,360,142,step)
  const cursor=document.getElementById('cursor'),dot=document.getElementById('dot')
  let active=false, previous=-1
  const move=e=>{
    if(!active)return
    const box=chart.getBoundingClientRect()
    const t=points[0][0]+(points[points.length-1][0]-points[0][0])*(e.clientX-box.left)/box.width*374/360
    let l=0,h=points.length-1
    while(l<h){
      const mid=(l+h)>>1
      if(points[mid][0]<t) l=mid+1
      else h=mid
    }
    const idx=l>0&&t-points[l-1][0]<points[l][0]-t?l-1:l
    if(previous===idx)return
    previous=idx
    const [x,y]=xy(points[idx])
    cursor.style.display=''
    cursor.setAttribute('transform','translate('+x+' 0)')
    dot.setAttribute('cy',y)
    show(points[idx])
  }
  chart.onpointerdown=e=>{active=true;chart.setPointerCapture(e.pointerId);move(e)}
  chart.onpointermove=move
  chart.onlostpointercapture=chart.onpointercancel=chart.onpointerup=()=>{
    if(!active)return
    active=false
    previous=-1
    cursor.style.display='none'
    show(null)
  }
}
