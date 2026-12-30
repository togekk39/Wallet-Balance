import {uiText} from './language.js'
// Entirely synthetic example. Never co-mingled with the user's local profile.
export function demo(now) {
  const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
  const meta = [
    ['NVDAx','nvidia-xstock',147.32,48,2.68,50],
    ['AAPLx','apple-xstock',224.75,19,-0.86,30],
    ['MSFTx','microsoft-xstock',415.24,7,1.42,20],
    ['TSLAx','tesla-xstock',284.67,8,-1.84,55],
    ['AMZNx','amazon-xstock',193.38,10,2.46,45],
    ['SOL','solana',145.82,28.5,3.62],
    ['ETH','ethereum',2836.57,0.81,1.52],
    // Quotes available in the picker, without adding any demo holdings.
    ['BTC','bitcoin',94650,null,1.87],
    ['AMDx','amd-xstock',157.36,null,-1.26]
  ]
  const portfolios = [{name:uiText('科技龍頭'),tokens:{}},{name:uiText('未來生活'),tokens:{}}]
  const holdings = {solana:{},ethereum:{}}, rows = [], quotes = {}
  let seed = 1027
  const rand = () => ((seed = (Math.imul(1664525,seed)+1013904223)>>>0)/4294967296)-0.5
  const knot = [0,0.05,0.19,0.14,0.28,0.24,0.3,0.21,0.1,0.15,0.08,0.19,0.22,0.35,0.43,0.37,0.42,0.54,0.47,0.5,0.66,0.73,0.65,0.68,0.61,0.67,0.58,0.62,0.78,0.73,0.79,0.91,0.85,0.87,1]
  const day = 86400000
  const times = [
    ...Array.from({length:335},(_,i)=>365-i),
    ...Array.from({length:232},(_,i)=>30-i/8),
    ...Array.from({length:97},(_,i)=>1-i/96)
  ]
  const base = times.map(t=>{
    let u = (1-Math.min(1,t/30))*(knot.length-1)
    let k = Math.floor(u)
    return t>30 ? .9+.06*Math.sin(t*.062)-t*.00043 : .898+.102*(knot[k]+((knot[k+1]??1)-knot[k])*(u-k)+rand()*.09)
  })
  meta.forEach(([symbol,coingecko,price,qty,change,target_pct],i)=>{
    if(i<5){
      const mint='demo'+i
      portfolios[i<3?0:1].tokens[mint]={symbol,coingecko,target_pct}
      holdings.solana[mint]=qty
      const when = [290,108,34]
      let amount=qty
      when.forEach((days,k)=>{
        const delta=k===2?amount:Math.floor(qty*.35)
        rows.push({time:now-days*day,owner:'demo',signature:'sample-'+i+'-'+k,deltas:{[mint]:delta,[usdc]:-price*delta*(.72+k*.075)}})
        amount-=delta
      })
    } else if(qty!=null)holdings[i===5?'solana':'ethereum']['@native']=qty
    const series=times.map((t,j)=>{
      const wave=.016*Math.sin(t*.65+i*2)+.007*Math.cos(t*1.7+i*2)+rand()*.009
      const factor=t>1?base[j]+wave:1-change/(100+change)*t+.0028*Math.sin(t*17+i)+rand()*.005
      return [Math.round(now-day*t),t===0?price:price*factor]
    })
    quotes[coingecko]={series,time:now,price,change}
  })
  return {
    cfg:{solana:{tokens:{},addresses:[],portfolios},ethereum:{addresses:[]},fiat:['USD']},
    holdings,rows,quote:a=>quotes[a.coingecko],
    pools(a){
      const price=this.quote(a)?.price
      if(!price)return []
      const amount=price>10000?12:price>1000?325:4200
      const usd=amount*price
      return [{venue:uiText('示範'),usd:2*usd,sides:[{symbol:a.symbol,amount},{symbol:'USDC',amount:usd}]}]
    },
    book(a){
      const price=(a.equity?this.stock(a.symbol):this.quote(a))?.price
      if(!price)return null
      const side=(direction,sizes)=>sizes.map((size,i)=>[
        (Math.round(price*100)+direction*(i+1))/100,a.equity?size:size/100
      ])
      return {bids:side(-1,[320,850,415,630,160]),asks:side(1,[250,485,960,325,510])}
    },
    stock(symbol){
      const id=meta.find(row=>row[0]===symbol+'x')?.[1]
      const q=quotes[id]
      if(q)return {...q,sourceTime:now,price:q.price*1.005,series:q.series.map(([t,p])=>[t,p*1.005])}
    }
  }
}
