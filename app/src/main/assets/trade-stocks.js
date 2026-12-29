import {tradeGapPercent,stockSpot,tickerPattern} from './equities.js'
import {stockSession} from './stock-session.js'
import {stockByMint} from './stock-identity.js'
import {updateStocks} from './stock-stream.js'
import {getQuote} from './quotes.js'
import {SOL_MINT,mints,t} from './trade-core.js'
import {esc,icon} from './icons.js'

const positive=n=>Number.isFinite(n)&&n>0
const stable=new Map([mints[1],mints[2]].map(a=>[a.id,a.symbol]))
const tracked=(assets,id)=>assets.find(a=>a.chain==='solana'&&a.mint===(id===SOL_MINT?'@native':id))

// Never send a symbol supplied by a DEX to Yahoo. Use the mint directory or
// the user's local mapping for that exact mint. A pin without a ticker is
// intentionally token-only.
function underlying(token,assets){
  const pin=stockByMint(token.id),local=tracked(assets,token.id)?.instrument
  const ticker=pin?pin.ticker:local?.ticker
  if(!ticker||!tickerPattern.test(ticker))return
  const ratio=local?.ticker===ticker?local.ratio??1:1
  if(positive(ratio))return {ticker,ratio}
}

function displayUnits(token,atomic){
  if(typeof atomic!=='bigint'||!Number.isInteger(token.d))return
  const scale=token.multiplier==null?1:Number(token.multiplier)/1e18
  const units=Number(atomic)/10**token.d*scale
  if(positive(units))return units
}

export function stockTrade(trade,assets=[]){
  if(!trade)return
  const {input,output,amount,out,mode}=trade
  const sold=underlying(input,assets),bought=underlying(output,assets)
  // With two stock mints, compare the ticket's base. The same swap can
  // represent a sale of the input or a purchase of the output.
  const buy=!!bought&&(!sold||trade.buy!==false)
  const stock=buy?bought:sold
  if(!stock)return
  const shares=displayUnits(buy?output:input,buy?out:amount)*stock.ratio
  const counter=buy?input:output
  const quantity=displayUnits(counter,buy?amount:out)
  const unitPrice=quantity/shares
  return {...stock,buy,mode,counter:counter.id,other:buy?sold:bought,
    unitPrice:positive(unitPrice)?unitPrice:null}
}

function dollarRate(row,assets,cache,now,chainQuotes){
  const {counter,other}=row
  if(other){
    const q=stockSpot(cache,other.ticker,now)
    if(q&&!q.stockStatus&&now-q.time<=60000)return {price:q.price*other.ratio,source:other.ticker}
    return
  }
  const fresh=q=>positive(q?.price)&&q.time<=now&&now-q.time<=60000&&!q.quoteInfo?.stale&&!q.quoteInfo?.error
  if(counter===SOL_MINT){
    const sol=cache.stocks?.['SOL-USD'],inverse=cache.stocks?.['USD/SOL']
    if(fresh(sol)&&!sol.delayed)return {price:sol.price,source:'SOL'}
    if(fresh(inverse))return {price:1/inverse.price,source:'SOL'}
  }
  const token=tracked(assets,counter)
  if(token?.quoteApproved){
    const quote=getQuote(token,'USD',cache,chainQuotes)
    if(fresh(quote))return {price:quote.price,source:stable.get(counter)||token.symbol}
  }
  const symbol=stable.get(counter)
  if(symbol)return {price:1,source:symbol,approx:true}
}

export function compareTrade(row,assets,cache,now=Date.now(),{chainQuotes=false,tradeGapBps}={}){
  const limit=tradeGapPercent(tradeGapBps)
  const yahoo=stockSpot(cache,row.ticker,now)
  const rate=row.unitPrice&&dollarRate(row,assets,cache,now,chainQuotes)
  const price=rate&&row.unitPrice*rate.price
  if(!yahoo||!positive(price))return {yahoo,rate,price,limit}
  const difference=price-yahoo.price
  const percent=difference/yahoo.price*100
  const warning=Math.abs(percent)>=limit-1e-9
  const adverse=row.buy?percent>0:percent<0
  return {yahoo,rate,price,limit,difference,percent,warning,adverse}
}

const fmt=(n,d=2)=>n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:d})
const usd=n=>'$'+fmt(n,n<1?6:2)
const signed=n=>n>0?'+':n<0?'−':''
const priceLabel=row=>row.mode==='limit'?t('委託價','Limit'):
  row.buy?t('預估買價','Est. buy'):t('預估賣價','Est. sell')
function warningText(buy,higher,limit){
  const side=buy?t('買價','Buy price'):t('賣價','Sell price')
  const direction=higher?t('高於',' above '):t('低於',' below ')
  return t(side+direction+'市價 '+limit+'% 以上，仍可交易。',
    side+' is '+limit+'% or more'+direction+'market. You can still trade.')
}
function status(q,live,now){
  if(!q)return ''
  const open=stockSession(now)
  const label=q.stockStatus==='closed'||!open?t('休市','Closed'):
    q.stockStatus==='delayed'||q.time<open||now-q.time>60000?t('延遲','Delayed'):
    live&&q.streamed?t('即時更新','Streaming'):t('最近成交','Last trade')
  const time=new Date(q.time)
  const stamp=[time.getHours(),time.getMinutes(),time.getSeconds()].map(n=>String(n).padStart(2,'0')).join(':')
  return label+' · '+(time.toDateString()===new Date(now).toDateString()?'':(time.getMonth()+1)+'/'+time.getDate()+' ')+stamp
}

// Keep the settings button mounted across price ticks, including while
// its dialog is open. Only announce changes to the warning itself.
function createCard(node,row){
  node.innerHTML='<div class="tradeStock">'+
    '<div class="tradeStockHead"><strong>'+esc(row.ticker)+' · Yahoo Finance</strong><small></small></div>'+
    '<div class="tradeStockPrices">'+
    '<div><small>'+t('每股市價','Stock / share')+'</small><b></b></div>'+
    '<div><small>'+priceLabel(row)+t('／股',' / share')+'</small><b></b></div>'+
    '<div><small></small><b></b></div></div>'+
    '<div class="tradeStockFoot"><small></small>'+
    '<button type="button" class="pill" data-action="tradeGap" aria-haspopup="dialog">'+
      icon('sliders',15)+'<span></span></button></div>'+
    '<div role="status"></div></div>'
  return node.firstElementChild
}
function paintCard(entry,assets,feed,loading,expired){
  const {row,node}=entry
  const now=Date.now(),{cache,stream}=feed
  const {yahoo,rate,price,limit,difference,percent,warning,adverse}=compareTrade(row,assets,cache,now,feed)
  const stamp=status(yahoo,stream?.live(row.ticker),now)
  const compared=!expired&&Number.isFinite(percent)
  const warn=compared&&warning
  const tone=warn?(adverse?' costly':' favorable'):''
  const priceText=!expired&&positive(price)?usd(price):'—'
  const gap=compared?signed(percent)+fmt(Math.abs(percent))+'%':'—'
  const delta=compared?signed(difference)+usd(Math.abs(difference)):''
  const note=expired?t('等待更新交易報價','Waiting for a fresh order'):
    !row.unitPrice?t('尚無交易報價','No swap quote yet'):
    !rate?t('缺少美元換算價，無法比較','USD conversion unavailable'):
    !yahoo?loading?t('正在取得股價…','Loading stock price…'):t('暫無有效股價，仍可交易','Stock price unavailable. You can still trade.'):
    (rate.approx?'1 '+rate.source+' ≈ $1':t('依 ','Via ')+rate.source+t(' 換算',''))+' · '+t('行情可能延遲','May be delayed')
  const panel=entry.panel??=createCard(node,row)
  const set=(selector,value)=>{
    const el=panel.querySelector(selector)
    if(el.textContent!==value)el.textContent=value
  }
  if(panel.className!=='tradeStock'+tone)panel.className='tradeStock'+tone
  set('.tradeStockHead small',stamp)
  set('.tradeStockPrices div:first-child b',yahoo?usd(yahoo.price):'—')
  set('.tradeStockPrices div:nth-child(2) b',priceText)
  set('.tradeStockPrices div:last-child small',t('價差','Gap')+(delta?' '+delta:''))
  set('.tradeStockPrices div:last-child b',gap)
  set('.tradeStockFoot small',note)
  set('[data-action=tradeGap] span',t('價差警示 ','Alert ')+limit+'%')
  const message=warn?warningText(row.buy,percent>0,limit):''
  if(entry.message!==message){
    panel.querySelector('[role=status]').innerHTML=message?
      '<div class="tradeStockWarn">'+icon('info',16)+'<span>'+esc(message)+'</span></div>':''
    entry.message=message
  }
}

function amounts(desk,key){
  if(key==='review')return desk.plan?.trade
  if(key==='quote')return desk.quote?.trade
  const leg=desk.batch?.legs[Number(key)]
  if(!leg||leg.skipped||leg.receipt)return
  if(leg.trade&&leg.amount===leg.trade.amount)return leg.trade
  const buy=leg.side==='buy'
  return {input:buy?mints[1]:leg.asset,output:buy?leg.asset:mints[1],mode:desk.batch.form.mode}
}

// The trading tab owns the existing foreground Yahoo channel while visible.
// Only comparison cards are updated on ticks. Never rerender the order form,
// the risk acknowledgement, the countdown, or any signing control.
export class TradeStocks {
  constructor(desk,market){
    this.desk=desk
    this.market=market
  }
  stop(){
    if(!this.current)return
    const {stream,timer}=this.current
    this.current=null
    clearInterval(timer)
    stream?.stop()
  }
  visible(){
    const s=this.desk
    return s.active()&&s.foreground.visible&&!document.hidden&&!window.Luma?.quoteReturnPending?.()
  }
  mount(){
    const s=this.desk
    if(!this.visible()||!s.sol||s.task)return this.stop()
    const nodes=document.querySelectorAll('.desk [data-trade-stock]')
    if(!nodes.length)return this.stop()
    const feed=this.market()
    const assets=s.getAssets()
    const rows=[]
    for(const node of nodes){
      // A settings sheet makes #main inert, but quotes can renew behind it.
      if(node.closest('.desk [inert]'))continue
      const key=node.dataset.tradeStock
      const row=stockTrade(amounts(s,key),assets)
      if(row)rows.push({row,node,key})
    }
    if(!rows.length)return this.stop()
    if(!feed.enabled){
      this.stop()
      rows[0].node.innerHTML='<div class="tradeStockOpt"><b>Yahoo Finance</b>'+
        (feed.personal?'<button type="button" data-action="priceSource" data-id="stock" class="pill">'+
          t('開啟股票報價','Enable stock quotes')+'</button>':
          '<small>'+t('示範模式不提供即時股價','Live prices unavailable in demo mode')+'</small>')+'</div>'
      return
    }
    const codes=[...new Set(rows.flatMap(({row})=>row.other?[row.ticker,row.other.ticker]:[row.ticker]))].sort()
    const unit=rows.some(({row})=>row.counter===SOL_MINT)?'SOL':'USD'
    const key=unit+':'+codes.join(',')
    if(this.current?.key===key){
      this.current.rows=rows
      return this.paint()
    }
    this.stop()
    const job=this.current={key,rows,stream:feed.stream,loading:true}
    job.timer=setInterval(()=>this.paint(),15000)
    this.paint()
    this.load(job,feed,codes,unit)
  }
  async load(job,feed,codes,unit){
    const valid=()=>this.current===job&&this.visible()&&this.market().enabled
    try{
      await feed.grant
      if(!valid())return
      feed.stream?.watch(codes,unit)
      await this.market().worker
      if(!valid())return
      const hits=await updateStocks(feed.stream,codes,unit,feed.cache,feed.get,0,false,valid,false)
      if(hits&&valid())feed.save()
    }catch{ /* An unavailable reference must never interrupt a trade. */ }
    finally{
      if(valid()){job.loading=false;this.paint()}
    }
  }
  paint(){
    if(!this.current||!this.visible())return
    const feed=this.market()
    if(!feed.enabled)return this.stop()
    const assets=this.desk.getAssets()
    for(const entry of this.current.rows){
      const {node,key}=entry
      if(!node.isConnected)continue
      const expired=key==='review'&&this.desk.plan?.till<=Date.now()
      paintCard(entry,assets,feed,this.current.loading,expired)
    }
  }
}
