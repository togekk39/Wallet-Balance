// Common 24-unit grid. The navigation glyphs have closed contours so
// the selected state can add a tint without filling the spaces between lines.
const paths={
  radio:'M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm2.25-4.25a6 6 0 0 1 0 8.5m-8.5 0a6 6 0 0 1 0-8.5M19 5a10 10 0 0 1 0 14M5 19A10 10 0 0 1 5 5',
  trade:'M3 7h17l-4-4m5 14H4l4 4M3 7l4 4m14 6-4-4',
  bell:'M5.5 10a6.5 6.5 0 0 1 13 0c0 3.6 1 5 2 6.2.6.8.1 1.8-.9 1.8H4.4c-1 0-1.5-1-.9-1.8 1-1.2 2-2.6 2-6.2ZM12 2v1.5M9.7 21a3.6 3.6 0 0 0 4.6 0',
  globe:'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0ZM2 12h20M12 2C6 7 6 17 12 22C18 17 18 7 12 2Z',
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
  grip:'M4 7h16M4 12h16M4 17h16',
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

import {core,index} from './vendor/marks.js'

const palette=['#345cc1','#087b73','#7254ba','#a84d29','#ae466a','#326e8b']
// Both token issuers and the combined equity share the same company image.
// Keep this mapping independent of portfolio membership and valuation.
export function logoKey(asset){
  // A label supplied by an index must never impersonate a known coin's icon.
  if((asset.chain==='ethereum'||asset.chain==='arbitrum')&&asset.mint!=='@native'&&asset.quoteApproved===false&&!asset.coingecko)return ''
  if(asset.equity&&asset.members?.length)return logoKey(asset.members[0])
  const {symbol,instrument,equity,coingecko}=typeof asset==='string'?{symbol:asset}:asset
  const code=symbol.trim().toUpperCase().replace('.','-')
  const id=String(coingecko||'').toLowerCase()
  let ticker=equity?code:instrument?.ticker?.toUpperCase().replace('.','-')
  if(!equity&&(!ticker||ticker===code)){
    // Some imports uppercase the issuer suffix too. Require an issuer ID so
    // ordinary coins such as TRX and TON never become stock logos.
    if(id.includes('xstock')&&code.endsWith('X'))ticker=code.slice(0,-1)
    if(id.includes('ondo-tokenized')&&code.endsWith('ON'))ticker=code.slice(0,-2)
  }
  if(!ticker)return 'C-'+symbol.trim().toUpperCase()
  // Strategy preferred shares have the same company mark.
  if(['STRC','STRD','STRF','STRK'].includes(ticker))ticker='MSTR'
  return 'S-'+ticker
}
export function mark(asset,download=true){
  const key=logoKey(asset)
  const symbol=typeof asset==='string'?asset:asset.symbol
  const id=String(asset.coingecko||'').toLowerCase()
  const issuer=asset.instrument?.issuer||(id.includes('xstock')?'xStocks':id.includes('ondo-tokenized')?'Ondo':'')
  const name=issuer.toLowerCase()
  const src=core[key]
  const tag=name==='xstocks'?'x':name==='ondo'?'on':issuer.slice(0,1)
  const badge=!asset.equity&&key.startsWith('S-')&&tag?'<i>'+esc(tag)+'</i>':''
  let hash=0
  for(let i=0;i<symbol.length;i++)hash=(hash*31+symbol.charCodeAt(i))>>>0
  const body=src?'<img alt="" src="'+src+'">':'<span>'+esc(Array.from(symbol).slice(0,3).join(''))+'</span>'
  const logo=src||download&&index[key]?' data-logo="'+esc(key)+'"':''
  return '<span class="mark'+(src?' hasLogo':'')+'" aria-hidden="true"'+logo+
    ' style="--monogram:'+palette[hash%palette.length]+'">'+body+badge+'</span>'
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
