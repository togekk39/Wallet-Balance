// Common 24-unit grid. The four navigation glyphs have closed contours so
// the selected state can add a tint without filling the spaces between lines.
const paths={
  home:'M3 10.7q0-1.2 1-2L10.4 3q1.6-1.3 3.2 0L20 8.7q1 .8 1 2V18q0 3-3 3H6q-3 0-3-3ZM9.5 16.8h5',
  market:'M3 10q0-1 1-1h2q1 0 1 1v6q0 1-1 1H4q-1 0-1-1Zm2-4v3m0 8v3M10 6q0-1 1-1h2q1 0 1 1v6q0 1-1 1h-2q-1 0-1-1Zm2-4v3m0 8v3M17 13q0-1 1-1h2q1 0 1 1v4q0 1-1 1h-2q-1 0-1-1Zm2-4v3m0 6v3',
  pie:'M10.5 3a9.1 9.1 0 1 0 10.5 10.5H11.5a1 1 0 0 1-1-1ZM14 2.5a9 9 0 0 1 7.5 7.5H15a1 1 0 0 1-1-1Z',
  wallet:'M3 7.5q0-2.2 2.1-2.6l10.2-2q2.7-.6 2.7 2.1v2H5.5Q3.4 7 3 8.9M3 7.5v10Q3 21 6.5 21h11Q21 21 21 17.5v-7Q21 7 17.5 7ZM21 12h-4a2 2 0 0 0 0 4h4Z',
  sliders:'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm7 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
  layers:'m12 2 10 5-10 5L2 7Zm-10 10 10 5 10-5M2 17l10 5 10-5',
  arrowRight:'M4 12h16m-7-7 7 7-7 7',
  chevronUp:'m6 15 6-6 6 6',
  list:'M3.5 5.5h.3m4.2 0h12.5M3.5 12h.3M8 12h12.5M3.5 18.5h.3m4.2 0h12.5',
  grid:'M5 3h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm11 0h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM5 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2Zm11 0h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2Z',
  trend:'m2.5 17.5 6.7-6.7 4.1 4.1 8.2-8.2m-6-.2h6v6',
  coins:'M15 9A6 6 0 1 1 3 9a6 6 0 1 1 12 0ZM9 7v4m.9 7.1A6 6 0 1 0 18 9.8M16.5 15v2',
  building:'M2.5 21h19M5 21V5q0-2 2-2h7q2 0 2 2v16m0-12h2.5q2 0 2 2v10M9 7h3m-3 4h3m-3 4h3m-1.5 3v3',
  searchClear:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM9 9l6 6m0-6-6 6',
  moon:'M21 13.3A9.1 9.1 0 0 1 10.7 3a9.1 9.1 0 1 0 10.3 10.3Z',
  import:'M12 3v12m-5-5 5 5 5-5M3.5 15.5V18q0 3 3 3h11q3 0 3-3v-2.5',
  export:'M12 15V3M7 8l5-5 5 5M3.5 15.5V18q0 3 3 3h11q3 0 3-3v-2.5',
  eye:'M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  hide:'M3 3l18 18M9 5.5q8-2.2 13 6.5-1.1 2.4-3 4M6 7a15 15 0 0 0-4 5q5.3 9.3 14.4 6.1M10 10a3 3 0 0 0 4 4',
  right:'m9.5 6 6 6-6 6',down:'m6 9 6 6 6-6',back:'M20 12H4m7-7-7 7 7 7',
  sort:'M7 20V4m-4 4 4-4 4 4m6-4v16m-4-4 4 4 4-4',
  up:'M5.5 18.5 18.5 5.5m-11 0h11v11',fall:'M5.5 5.5l13 13m-11 0h11v-11',
  close:'M5.5 5.5l13 13m-13 0 13-13',more:'M5 12h.25M12 12h.25M19 12h.25',
  minus:'M5 12h14',
  plus:'M5 12h14M12 5v14',check:'m4 12.5 5 5L20 6.5',
  refresh:'M21 9A9 9 0 0 0 6.2 5.2L3 8.5M3 3.5v5h5M3 15a9 9 0 0 0 14.8 3.8l3.2-3.3m0 5v-5h-5',
  lock:'M7 10V7a5 5 0 0 1 10 0v3M7 10h10q3 0 3 3v5q0 3-3 3H7q-3 0-3-3v-5q0-3 3-3Zm5 4v3',
  shield:'M12 22s8-3 8-10V5l-8-3-8 3v7c0 7 8 10 8 10Zm-3-10 2 2 4-5',
  file:'M5 5q0-2 2-2h6.5L19 8.5V19q0 2-2 2H7q-2 0-2-2Zm8-2v4q0 2 2 2h4M9 13h6m-6 4h4',
  folder:'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  history:'M3 12a9 9 0 1 0 2-6L3 9m0-5v5h5m4-2v5l4 2.5',
  pen:'M4 16 17 3l4 4-13 13-5 1 1-5zm10-10 4 4',
  delete:'M3 6h18M9 6V3h6v3M5 6l1 13q0 2 2 2h8q2 0 2-2l1-13m-9 4v7m4-7v7',
  search:'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 5.5 5.5',
  offline:'M4 4l16 16M6 8a15 15 0 0 0-4 3m7-5a15 15 0 0 1 13 5M6 15a9 9 0 0 1 5-3m1 7v.01',
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v5m0-9h.01'
}

export function icon(key,size=22){
  const weight=key==='more'?3.1:size<19?2:1.8
  return `<svg class="uiIcon" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${weight}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]||''}"/></svg>`
}
export const brand=`<svg class="brandMark" aria-hidden="true" width="32" height="30" viewBox="0 0 68 46" stroke-linejoin="round" stroke-width="2">
  <path fill="#2062f5" stroke="#2062f5" d="M2 43 24 3h13L15 43Z"/>
  <path fill="#2889fa" stroke="#2889fa" d="M23 43 38.5 15h13L36 43Z"/>
  <path fill="#0fc69e" stroke="#0fc69e" d="M44 43 52.5 28h13L57 43Z"/>
</svg>`
export const esc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))
export const colors=['#2167f6','#12b8a2','#8965ed','#f4a635','#eb628c','#42afe1','#5c78a4','#ed7854','#86b847','#be65b0']

const logos={
  NVDA:['#76b900','<path fill="white" d="M10 4h12v16H10v-2c3 .1 7-1.4 10-4.6l-2.5-2c-2.3 2.8-5.1 4.3-7.5 4.2v-1.2q3.2-.3 5.6-3.2Q13 8.5 10 8.4V7.1q4.3 0 7.9 3.3l2-1.9Q15.8 5.3 10 5.5Zm0 1.5v1.6q-4 .5-6.7 4.2 2.9 4.1 6.7 4.3V18q-5.5-.7-9.3-6.7Q5 6 10 5.5ZM10 8.4v1.4q-1.5.1-2.3 1.6 1.1 1.4 2.3 1.5v1.5Q7.3 14 5.5 11.4 7.7 8.7 10 8.4Zm0 1.4 2.1 2.4-2.1.7Z"/>'],
  AAPL:['#16191f','<path fill="white" d="M16.6 1.4c.1 2.3-1.8 4.8-4.4 4.7-.1-2.2 1.7-4.4 4.4-4.7ZM12 7.5C10.8 7.5 9.8 6.4 8 6.5c-3.3.2-5.9 3.4-5 8.2.6 3.2 3.2 7.9 5.5 7.7 1.3 0 2-1 3.9-1s2.5 1.1 4 1c1.9-.1 4.1-3.8 4.8-6-3.9-1.5-4.4-6-.8-8.2-1.4-1.6-3.4-2.1-5.3-1.7-.9.2-2.3 1-3.1 1Z"/>'],
  MSFT:['#f5f7fb','<path fill="#f35325" d="M4 4h7.5v7.5H4z"/><path fill="#81bc06" d="M12.5 4H20v7.5h-7.5z"/><path fill="#05a6f0" d="M4 12.5h7.5V20H4z"/><path fill="#ffba08" d="M12.5 12.5H20V20h-7.5z"/>'],
  SOL:['#13151a','<path fill="#3df7c3" d="M6 5h15l-3 3H3Z"/><path fill="#6e9efa" d="M3 10.5h15l3 3H6Z"/><path fill="#b465ff" d="M6 16h15l-3 3H3Z"/>'],
  ETH:['#607fea','<path fill="white" d="M12 1 5 13l7 4 7-4zm-7 13 7 9 7-9-7 4z"/><path fill="#b7c9ff" d="M12 1v16l7-4zM12 18v5l7-9z"/>'],
  TSLA:['#df2332','<path fill="white" d="M2 4.5q10-3.5 20 0l-.6 1.3q-9.4-3.3-18.8 0ZM3.2 6.8Q6 5.5 10.5 5.5L12 7l1.5-1.5q4.5 0 7.3 1.3l-2.2 2.6q-.5-1.1-4.3-1.4L12 22 9.7 8q-3.8.3-4.3 1.4Z"/>'],
  AMZN:['#1f2e43','<path fill="white" fill-rule="evenodd" d="M7.7 6c.4-4 8.6-4.8 8.6.3v5.1q0 1 .9 1.9l-1.9 1.5-1.4-1.4c-2.3 2.3-6.5 1.6-6.5-1.8 0-3.5 3.5-4.1 6.1-4.2v-1c0-1.8-2.8-1.9-3.2.1ZM13.5 9.3q-3.4.1-3.4 2.1c0 1.8 3.4 1.7 3.4-1Z"/><path d="M3.5 16q8.5 5.3 17 0-7 8.2-17 0M17 15q2.7-1.4 5-.4.2 2.2-1.8 4.4l.5-3.4Z" fill="#ffaf22"/>'],
  BTC:['#f89b1c','<path transform="rotate(14 12 12)" fill="white" fill-rule="evenodd" d="M6 5h3V2h1.7v3h2V2h1.7v3c4.5.4 5.2 5.2 2 6.3 4.1.8 3.3 7.1-2 7.7v3h-1.7v-3h-2v3H9v-3H6v-2l1.7-.1V7L6 6.9Zm4.7 2v3.8c5.7.5 5.8-4.1 0-3.8Zm0 5.9V17c6.9.6 6.7-4.6 0-4.1Z"/>'],
  USDC:['#2775ca','<path fill="none" stroke="white" stroke-width="1.55" stroke-linecap="round" d="M7.3 3.7a9.6 9.6 0 0 0 0 16.6M16.7 3.7a9.6 9.6 0 0 1 0 16.6M12 5v2m0 10v2m3.3-9.2c-.4-3.9-7.8-3.3-6.5.5 1.1 2.8 7.5.5 6.4 4.9-.9 3-6.1 2.6-6.7-.7"/>'],
  USDT:['#21aa88','<path fill="white" d="M4 4h16v3H14v4h-4V7H4Zm6 9h4v7h-4Z"/><ellipse fill="none" stroke="white" stroke-width="1.1" cx="12" cy="11.3" rx="9.4" ry="2"/>'],
  COIN:['#1662ff','<path fill="white" d="M21 10.7a9 9 0 1 0 0 2.6h-4.9a4.3 4.3 0 1 1 0-2.6Z"/>'],
  META:['#f3f7ff','<path fill="none" stroke="#0879ed" stroke-width="3" d="M12 10.4C8 3.1 3 5 2 14c-.5 5.6 4.2 5.4 6.2 2.7L14 8c3.6-5.5 8 1.7 8 7 0 4.2-4.3 4.2-6.4 1.5Z"/>']
}
logos.GOOGL=logos.GOOG=['#f5f7fb','<path stroke-width="3.8" fill="none" stroke="#4285f4" d="M12 11.9h7.8a7.6 7.6 0 0 1-3.2 6.5"/><path stroke="#34a853" stroke-width="3.8" fill="none" d="M16.8 18.3A7.9 7.9 0 0 1 5 15.6"/><path stroke="#fbbc04" stroke-width="3.8" fill="none" d="M5 15.6a7.9 7.9 0 0 1 0-7.2"/><path stroke="#ea4335" stroke-width="3.8" fill="none" d="M5 8.4a7.9 7.9 0 0 1 12.5-2.2"/>']

// Use the entire ticker to avoid assigning identical colors to stocks that
// just start with the same letter. Keep white monograms legible in all themes.
const monograms=['#345cc1','#087b73','#7254ba','#a84d29','#ae466a','#326e8b']
export function mark(symbol){
  const ticker=symbol.replace(/x$|on$/,'')||symbol
  const data=Object.prototype.hasOwnProperty.call(logos,ticker)?logos[ticker]:null
  let hash=0
  for(let i=0;i<ticker.length;i++)hash=(hash*31+ticker.charCodeAt(i))>>>0
  const content=data?`<svg width="32" height="32" viewBox="0 0 24 24">${data[1]}</svg>`:esc(Array.from(ticker).slice(0,3).join(''))
  return `<span class="mark" aria-hidden="true" style="background:${data?data[0]:monograms[hash%monograms.length]}">${content}</span>`
}

export function ring(group,size=46){
  const values=group.assets.filter(a=>Number.isFinite(a.value)&&a.value>0&&!a.excluded).map(a=>a.value)
  // Cap the SVG work but retain the combined value of every remaining asset.
  if(values.length>100)values.splice(99,values.length-99,values.slice(99).reduce((sum,n)=>sum+n,0))
  const total=values.reduce((sum,n)=>sum+n,0)
  // Reserve the separators first. Every position gets the same proportion
  // of visible ink as its share, including holdings smaller than one gap.
  const gap=values.length<2?0:Math.min(1.25,7/values.length)
  const available=100-gap*values.length
  let offset=gap/2
  const arcs=values.map((value,i)=>{
    const length=value/total*available
    const dash=gap?`stroke-dasharray="${length} 100" stroke-dashoffset="-${offset}"`:''
    offset+=length+gap
    return `<circle cx="20" cy="20" r="16" pathLength="100" stroke="${colors[i%colors.length]}" ${dash}/>`
  }).join('')
  return `<svg aria-hidden="true" class="ring" width="${size}" height="${size}" viewBox="0 0 40 40" fill="none" stroke-width="7" style="transform:rotate(-90deg)">${arcs||'<circle cx="20" cy="20" r="16" stroke="currentColor" opacity=".13"/>'}</svg>`
}
