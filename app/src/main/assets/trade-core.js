import {locale} from './language.js'
import {base58,bech32,hex,sha256,qrcode} from './vendor/protocol.js'
import decimals,{symbols} from './vendor/osmosis.js'

export const t=(zh,en)=>locale==='zh-TW'?zh:en
export const SOL='solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'
export const OSMO='osmosis-1'
export const textBytes=s=>new TextEncoder().encode(s)
export const bytesText=b=>new TextDecoder().decode(b)
export const short=s=>s?.length>17?s.slice(0,7)+'…'+s.slice(-6):s
export function check(ok,message=t('回應與委託不符，已停止。','Response did not match the order. Stopped.')){
  if(!ok)throw Error(message)
}
export function solKey(key){
  try{return typeof key==='string'&&key.length<=44&&base58.decode(key).length===32}catch{return false}
}
export function address(key,prefix='osmo',length=20){
  try{
    const value=bech32.decode(key)
    return key===key.toLowerCase()&&value.prefix===prefix&&bech32.fromWords(value.words).length===length
  }catch{return false}
}
export function qr(data){
  const code=qrcode(0,'M')
  code.addData(data)
  code.make()
  return code.createSvgTag({cellSize:4,margin:16,scalable:true})
}
export const power=n=>10n**BigInt(n)
export const ceil=(x,y)=>(x+y-1n)/y
export function integer(s,low=0,high=Number.MAX_SAFE_INTEGER){
  check(/^\d{1,16}$/.test(String(s))&&+s>=low&&+s<=high,t('請檢查數值範圍。','Check the numeric range.'))
  return +s
}
export function raw(s,d=0,max=(1n<<128n)-1n){
  check(typeof s==='string'&&/^(?:0|[1-9]\d{0,38})(?:\.\d{1,36})?$/.test(s),
    t('請輸入正數，不含逗號或科學記號。','Enter a positive decimal without commas or exponents.'))
  const [whole,f='']=s.split('.')
  check(f.length<=d,t('最多可輸入 ','Maximum decimal places ')+d)
  const n=BigInt(whole+f.padEnd(d,'0'))
  check(n>0n&&n<=max,t('金額為零或超出上限。','Zero or out of range.'))
  return n
}
export function units(n,d){
  const digits=BigInt(n).toString().padStart(d+1,'0')
  return d?(digits.slice(0,-d)+'.'+digits.slice(-d)).replace(/\.?0+$/,''):digits
}
export function ticket(form){
  const {base,quote,side,mode,chain}=form
  check(base.id!==quote.id&&['buy','sell'].includes(side))
  const buy=side==='buy',input=buy?quote:base,output=buy?base:quote
  const amount=raw(form.amount,input.d,chain===SOL?(1n<<64n)-1n:undefined)
  const bps=integer(form.bps,1,500)
  return {chain,base,quote,input,output,buy,amount,bps,mode}
}
// The ticket and confirmation always show quote per base, even for a buy.
export function unitPrice(x,out){
  const base=x.buy?out:x.amount,quote=x.buy?x.amount:out
  const n=quote*power(18+x.base.d)/(base*power(x.quote.d))
  return [t('預估均價','Est. price'),(n?units(n,18):'< 0.000000000000000001')+' '+x.quote.symbol+' / '+x.base.symbol]
}
export function ratePrice(s){
  const p=raw(s,18)
  check(Number.isFinite(+s)&&p<=10n**34n&&String(p).replace(/0+$/,'').length<=15,
    t('價格精度過高。','Too many price digits.'))
  return +s
}
export const mints=[
  ['SOL','So11111111111111111111111111111111111111112',9],
  ['USDC','EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',6],
  ['USDT','Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',6],
  ['JUP','JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',6],
  ['WBTC','3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh',8],
  ['NVDAx','Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',8,true],
  ['NVDAon','gEGtLTPNQ7jcg25zTetkbmF7teoDLcrfTnQfmn2ondo',9,true],
  ['AAPLx','XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp',8,true],
  ['TSLAx','XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB',8,true],
  ['MSFTx','XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX',8,true],
  ['SPYx','XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W',8,true],
].map(([symbol,id,d,stock=false])=>({symbol,id,d,stock}))
export const SOL_MINT=mints[0].id
export const osmoAssets=Object.entries(symbols).filter(([id])=>decimals[id]<=36)
  .map(([id,symbol])=>({symbol,id,d:decimals[id]}))
export const coins=[
  {chain:OSMO,prefix:'osmo',denom:'uosmo',symbol:'OSMO',gas:25},
  {chain:'cosmoshub-4',prefix:'cosmos',denom:'uatom',symbol:'ATOM',from:'channel-141',to:'channel-0',gas:25},
  {chain:'celestia',prefix:'celestia',denom:'utia',symbol:'TIA',from:'channel-2',to:'channel-6994',gas:10},
  {chain:'noble-1',prefix:'noble',denom:'uusdc',symbol:'USDC.n',from:'channel-1',to:'channel-750',gas:100}
].map(c=>({...c,d:6,id:!c.to?c.denom:'ibc/'+hex.encode(sha256(textBytes('transfer/'+c.to+'/'+c.denom))).toUpperCase()}))
export const params=obj=>new URLSearchParams(obj).toString()
export function apiBridge(call){
  return async(service,path,body,token,patch=false)=>{
    let reply
    try{
      reply=await call('tradeRequest',JSON.stringify({service,path,patch,body:body===undefined?undefined:JSON.stringify(body),token}))
    }catch(e){
      const quote=service==='jup'&&e.status===400&&path.startsWith('/swap/v2/order?')
      const missingQuote=quote&&e.message==='quote-unavailable'
      const message=missingQuote?t('Jupiter 暫時無法提供這筆報價，請稍後重新試算。','Jupiter could not quote this swap. Try quoting again later.'):
        quote?t('Jupiter 拒絕報價請求，請核對代幣與數量。','Jupiter rejected the quote request. Check the tokens and amount.'):
        e.status===429?t('請求過多，請稍後再試。','Rate limited. Try again later.'):
        e.status===403?t('服務拒絕存取，請確認地區及端點權限。','Service denied access. Check region and endpoint permissions.'):
        e.status===401?t('請檢查 API 金鑰或重新驗證錢包。','Check the API key or authenticate again.'):
        t('請檢查網路、訂單條件與餘額。','Check connection, order terms and balance.')
      throw Object.assign(Error(service+' · '+(e.status?'HTTP '+e.status+' · ':'')+message),{status:e.status,retryAfterMs:e.retryAfterMs,missingQuote})
    }
    try{return JSON.parse(reply)}catch{throw Error(t('無法讀取交易回應。','Invalid trading response.'))}
  }
}

// Only public, owner-free reads may be shared. Creating, signing, cancelling
// and executing orders always have their own request and are never replayed.
export function jupiterLimits(api,now=Date.now,pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
  const cache=new Map(),pending=new Map()
  const bucket=()=>({next:0,blocked:0,tail:Promise.resolve()})
  const normal=bucket(),execute=bucket()
  let generation=0,keyed=false
  function limited(service,path,body,token,patch,guard){
    guard?.()
    if(service!=='jup')return api(service,path,body,token,patch)
    const queue=path==='/swap/v2/execute'?execute:normal
    const ttl=body===undefined&&!token&&!patch&&!guard?
      path.startsWith('/tokens/v2/search?')?60000:path.startsWith('/swap/v2/order?')&&!/[?&]taker=/.test(path)?3500:0:0
    const hit=cache.get(path),epoch=generation
    if(ttl&&hit?.until>now())return Promise.resolve(hit.data)
    if(ttl&&pending.has(path))return pending.get(path)
    function throttled(){
      const retryAfterMs=queue.blocked-now()
      return Object.assign(Error('Jupiter · HTTP 429 · '+t('請稍候 ','Try again in ')+Math.ceil(retryAfterMs/1000)+t(' 秒再試。',' s.')),{status:429,retryAfterMs})
    }
    async function request(retried){
      if(queue.blocked>now())throw throttled()
      const interval=queue===execute?55:keyed?1010:2010
      const paired=patch&&guard?.beforeDispatch
      // Reserve two quota slots for the final history read and the edit. Keep
      // them together, with no further queue wait after observing the order.
      const wait=queue.next+(paired?interval:0)-now()
      if(wait>0)await pause(wait)
      const valid=()=>{
        check(epoch===generation,t('帳戶或服務已變更，請重新操作。','Account or service changed. Try again.'))
        guard?.()
      }
      try{
        if(paired){
          let read=false
          valid()
          await guard.beforeDispatch(async history=>{
            check(!read&&token&&/^\/trigger\/v2\/orders\/history\?state=active&limit=20&offset=\d+$/.test(history))
            valid()
            read=true
            queue.next=now()+interval
            return api(service,history,undefined,token,false)
          })
          check(read)
        }
        valid()
        queue.next=now()+interval*(paired?2:1)
        if(paired)guard.onDispatch()
        const data=await api(service,path,body,token,patch)
        if(ttl&&epoch===generation&&!data.error&&!data.errorCode&&!data.transaction){
          if(cache.size>=32)cache.delete(cache.keys().next().value)
          cache.set(path,{data,until:now()+ttl})
        }
        if(ttl)check(epoch===generation)
        return data
      }catch(e){
        if(e.status===429||e.retryAfterMs>0){
          queue.blocked=now()+(e.retryAfterMs||5000)
          if(e.status===429)throw throttled()
        }else if(!retried&&ttl&&path.startsWith('/swap/v2/order?')&&e.status===400&&e.missingQuote&&epoch===generation){
          // A market maker can miss one quote. Keep the same queue slot,
          // request terms and rate limit, and recheck the session after waiting.
          return request(true)
        }
        throw e
      }
    }
    const task=queue.tail.then(()=>request(false)).finally(()=>{if(pending.get(path)===task)pending.delete(path)})
    queue.tail=task.catch(()=>{})
    if(ttl)pending.set(path,task)
    return task
  }
  limited.invalidate=()=>{generation++;cache.clear();pending.clear()}
  limited.configure=hasKey=>{keyed=!!hasKey}
  limited.guardedPatch=true
  return limited
}
