const paths={
  moon:'M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z',
  home:'M3 10L12 3l9 7v9a2 2 0 0 1-2 2h-4v-7H9v7H5a2 2 0 0 1-2-2Z',
  market:'M3 18l6-7 4 4 8-10m-6 0h6v6',
  pie:'M10 3a9 9 0 1 0 11 11H10V3Zm4-1v8h8a9 9 0 0 0-8-8Z',
  wallet:'M20 8V6H5a2 2 0 0 1 0-4h12v4M3 4v14a2 2 0 0 0 2 2h15v-5m-3-5h4v5h-4a2.5 2.5 0 0 1 0-5Z',
  import:'M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  export:'M12 15V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  eye:'M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  hide:'M3 3l18 18M9 6a10 10 0 0 1 13 6 17 17 0 0 1-3 4m-3 2C9 21 4 16 2 12a18 18 0 0 1 4-5m3 3a3 3 0 0 0 4 4',
  right:'M9 6l6 6-6 6', down:'M6 9l6 6 6-6', back:'M20 12H4m7-7-7 7 7 7',
  sort:'M7 20V4m-4 4 4-4 4 4m6-4v16m-4-4 4 4 4-4',
  up:'M5 17 18 4M7 4h11v11',fall:'M5 6l13 13M7 19h11V8',
  close:'M5 5l14 14M5 19 19 5',more:'M5 12h.1M12 12h.1M19 12h.1',
  plus:'M5 12h14M12 5v14',check:'M4 12l5 5L20 6',
  refresh:'M21 10A9 9 0 0 0 6 5L3 8m0-5v5h5m-5 6a9 9 0 0 0 15 5l3-3m0 5v-5h-5',
  lock:'M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5zM12 14v3',
  shield:'M12 22s8-3 8-10V5l-8-3-8 3v7c0 7 8 10 8 10Zm-3-10 2 2 4-5',
  file:'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h5',
  folder:'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  history:'M3 12a9 9 0 1 0 2-6L3 9m0-5v5h5m4-2v6l4 2',
  pen:'M4 16 17 3l4 4-13 13-5 1 1-5zm10-10 4 4',
  delete:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15m-9 4v7m4-7v7',
  search:'M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0zm-2 6 5 5',
  offline:'M4 4l16 16M6 8a15 15 0 0 0-4 3m7-5a15 15 0 0 1 13 5M6 15a9 9 0 0 1 5-3m1 7v.01',
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v5m0-9h.01'
}
export const icon=(key,size=22)=>`<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]||''}"/></svg>`
export const brand=`<svg width="32" height="30" viewBox="0 0 66 44"><path fill="#1768f7" d="M0 42 22 1H37L15 42ZM21 42 37 13H52L36 42Z"/><path fill="#14c39d" d="M42 42 51 26H66L57 42Z"/></svg>`
export const esc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))
export const colors=['#196aff','#31d4c0','#885efa','#ffbd49','#ef6595','#6288a2','#ff744d','#429bf4']
const logos={
  NVDA:['#78b900','<path fill="white" d="M2 12q8-8 20-5v11h-9v-2q4 0 7-4-3-4-7-4v1q3 0 5 3-5 6-9 0 2-2 4-2v3l-1-2-1 1q2 3 5 0-3-4-8 0 1 4 5 4v2Q6 18 2 12m11-7v2q-6 1-9 5 4 5 9 5v-1q-5-1-7-4 3-4 7-4V5z"/>'],
  AAPL:['#11151b','<path fill="white" d="M16 2q0 4-4 4 0-3 4-4M12 7C5 4 2 11 6 18q2 4 5 2 1-1 3 0 4 2 6-5-5-3-1-7-3-3-7-1Z"/>'],
  MSFT:['#f4f6fb','<path fill="#f55325" d="M4 4h7.5v7.5H4z"/><path fill="#80bc04" d="M12.5 4H20v7.5h-7.5z"/><path fill="#05a5ed" d="M4 12.5h7.5V20H4z"/><path fill="#ffba08" d="M12.5 12.5H20V20h-7.5z"/>'],
  SOL:['#13151a','<path fill="#42f6c6" d="M6 5h15l-3 3H3Z"/><path fill="#6e9efa" d="M3 10.5h15l3 3H6Z"/><path fill="#b465ff" d="M6 16h15l-3 3H3Z"/>'],
  ETH:['#647eee','<path fill="white" d="M12 1 5 13l7 4 7-4zm-7 13 7 9 7-9-7 4z"/><path fill="#b7c9ff" d="M12 1v16l7-4zM12 18v5l7-9z"/>'],
  TSLA:['#de2333','<path fill="white" d="M2 6q10-4 20 0v1Q12 4 2 7zm1 2q4-2 8-1l1 2 1-2q4-1 8 1l-2 3-1-2-4-1-2 14-2-14-4 1-1 2z"/>'],
  AMZN:['#1f2e43','<text x="7" y="15" font-size="16" font-weight="bold" fill="white">a</text><path fill="#ffaf22" d="M4 16q9 3 15 0-6 7-15 0"/>'],
  BTC:['#ff9e20','<text x="6" y="18" font-size="16" font-weight="bold" fill="white">₿</text>']
}
export function mark(symbol){
  const ticker=symbol.replace(/x$|on$/,'')
  const data=Object.prototype.hasOwnProperty.call(logos,ticker)?logos[ticker]:null
  return `<span class="mark" style="background:${data?data[0]:colors[ticker.charCodeAt(0)%8]}">${data?`<svg width="32" height="32" viewBox="0 0 24 24">${data[1]}</svg>`:esc(ticker.slice(0,3))}</span>`
}
export function ring(group,size=46){
  let offset=0
  const slices=group.assets.filter(a=>a.value>0&&!a.excluded)
  const sum=slices.reduce((s,a)=>s+a.value,0)
  const paths=slices.slice(0,100).map((a,i)=>{
    const pct=a.value/sum*100
    const c=`<circle stroke="${colors[i%colors.length]}" cx="20" cy="20" r="15.9155" stroke-dasharray="${Math.max(0,pct-(slices.length>1?1.7:0))} 100" stroke-dashoffset="${-offset}"/>`
    offset+=pct
    return c
  })
  return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" fill="none" stroke-width="6.7" style="transform:rotate(-90deg)">${paths.join('')||'<circle stroke="#e3eaf5" cx="20" cy="20" r="15.9155"/>'}</svg>`
}
