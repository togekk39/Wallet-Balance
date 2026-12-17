// Same narrow network surface as Trading.java. No bridge, proxy, cookies or redirect fallback.
const endpoints={
  jup:'https://api.jup.ag',solana:'https://api.mainnet-beta.solana.com',sqs:'https://sqs.osmosis.zone',
  'osmosis-1':'https://osmosis-rest.publicnode.com','cosmoshub-4':'https://cosmos-rest.publicnode.com',
  'celestia':'https://celestia-api.polkachu.com','noble-1':'https://noble-api.polkachu.com'
}
const allowed=ok=>{if(!ok)throw Error('unsupported')}
export function endpoint({service,path,patch,body,token}){
  allowed(Object.hasOwn(endpoints,service)&&/^\/[A-Za-z0-9_./?=%&:+-]{0,2048}$/.test(path)&&
    !/\/\/|\.\.|%0/.test(path))
  const post=body!==undefined,route=path.split('?')[0]
  if(post)allowed(route===path&&typeof body==='string'&&JSON.parse(body))
  if(token)allowed(service==='jup'&&path.startsWith('/trigger/v2/')&&/^[A-Za-z0-9._-]{16,4096}$/.test(token))
  if(patch)allowed(post&&token&&/^\/trigger\/v2\/orders\/price\/[a-fA-F0-9-]{36}$/.test(path))
  else if(service==='jup')allowed(post?
    /^\/(swap\/v2\/execute|recurring\/v1\/(cancelOrder|execute)|trigger\/v1\/(createOrder|cancelOrder|execute)|trigger\/v2\/(auth\/(challenge|verify|logout|refresh)|deposit\/craft|orders\/(price|dca)(\/(cancel|confirm-cancel)\/[a-fA-F0-9-]{36})?))$/.test(route):
    /^\/(tokens\/v2\/search|swap\/v2\/order|recurring\/v1\/getRecurringOrders|trigger\/v1\/getTriggerOrders|trigger\/v2\/(vault(\/register)?|orders\/history(\/dca)?))$/.test(route))
  else if(service==='solana')allowed(post&&route==='/'&&
    /^(getBalance|getTokenAccountsByOwner|getAccountInfo|getFeeForMessage|getSignatureStatuses|simulateTransaction)$/.test(JSON.parse(body).method))
  else if(service==='sqs')allowed(!post&&/^\/(router\/quote|pools\/canonical-orderbooks|passthrough\/active-orders)$/.test(route))
  else allowed(post?/^\/cosmos\/tx\/v1beta1\/(simulate|txs)$/.test(route):
    /^\/(cosmos\/(auth\/v1beta1\/accounts\/[a-z0-9]{38,90}|bank\/v1beta1\/spendable_balances\/[a-z0-9]{38,90}\/by_denom|base\/tendermint\/v1beta1\/node_info|tx\/v1beta1\/txs\/[A-F0-9]{64})|ibc\/core\/channel\/v1\/channels\/channel-[0-9]+\/ports\/transfer)$/.test(route)||
    service==='osmosis-1'&&/^\/(cosmwasm\/wasm\/v1\/contract\/osmo1[a-z0-9]{58}\/smart\/[A-Za-z0-9+=]{8,128}|osmosis\/poolmanager\/v1beta1\/pools\/[0-9]+)$/.test(route))
  return endpoints[service]+path
}
export async function webRequest(op,value){
  allowed(op==='tradeRequest'&&value.length<=100000)
  const query=JSON.parse(value),url=endpoint(query)
  const {body,token,patch}=query,headers={Accept:'application/json'}
  if(token)headers.Authorization='Bearer '+token
  if(body)headers['Content-Type']='application/json'
  const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),20000)
  try{
    const res=await fetch(url,{method:patch?'PATCH':body?'POST':'GET',body,headers,redirect:'error',
      credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal:abort.signal})
    if(!res.ok){
      const retry=res.headers.get('Retry-After')
      const wait=retry&&(/^\d+$/.test(retry)?Number(retry)*1000:Date.parse(retry)-Date.now())
      throw Object.assign(Error('HTTP'),{status:res.status,retryAfterMs:Math.max(0,wait||0)})
    }
    const reader=res.body.getReader(),decoder=new TextDecoder()
    let text='',size=0
    while(true){
      const {done,value:chunk}=await reader.read()
      if(done)return text+decoder.decode()
      size+=chunk.length
      if(size>4194304){abort.abort();throw Error('size')}
      text+=decoder.decode(chunk,{stream:true})
    }
  }finally{clearTimeout(timer)}
}
