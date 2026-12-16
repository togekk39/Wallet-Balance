// The native bridge only fetches one fixed, public JSON resource. Never use a
// wallet-configured URL as the directory or accept RPCs from the YML as a list.
export const mainnet='https://api.mainnet-beta.solana.com/'
const secondOfficial='https://api.mainnet.solana.com/'
export const mainnetGenesis='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
const bundled=[
  'https://solana-rpc.publicnode.com/',
  'https://solana-mainnet.gateway.tatum.io/',
  mainnet,secondOfficial
]
const official=url=>url===mainnet||url===secondOfficial
const origin=value=>{
  try{return new URL(value||mainnet).origin+'/'}
  catch{return ''}
}

export function automaticSolana(state,primary){
  // Existing private providers and hand-ordered backup lists remain opt-in.
  return state.solanaAuto??(!state.solanaNodes?.length&&official(origin(primary)))
}

// Downloaded metadata is untrusted. Only accept complete, public, keyless
// mainnet HTTPS origins. The exact host is displayed for consent before use.
function publicOrigin(value){
  if(typeof value!=='string'||value.length>262||
     !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\/?$/i.test(value))return false
  return !/\.(local|localhost|internal|lan|home|arpa|example|test|invalid|onion|alt|localdomain)\/?$/i.test(value)
}

export function parseDirectory(text){
  const {endpoints}=JSON.parse(text)
  if(!Array.isArray(endpoints))throw Error('節點清單格式有誤')
  const nodes=new Set()
  for(const entry of endpoints){
    if(entry?.network!=='mainnet'||entry.auth!==null||!publicOrigin(entry.http))continue
    nodes.add(origin(entry.http))
  }
  if(!nodes.size)throw Error('找不到公開的 Solana 主網節點')
  // Two official hostnames may share a quota. Prefer independent providers.
  return [...nodes].sort((a,b)=>Number(official(a))-Number(official(b)))
}

export async function refreshDirectory(call,cached,primary){
  const usable=urls=>Array.isArray(urls)&&urls.every(publicOrigin)&&urls.some(url=>origin(url)!==origin(primary))
  try{
    const urls=parseDirectory(await call('solanaDirectory'))
    if(usable(urls))return {urls,source:'live'}
  }catch{
    // A temporary outage or malformed response cannot wipe a known list.
  }
  return usable(cached)?{urls:cached,source:'cache'}:{urls:bundled.slice(),source:'bundled'}
}

export function withNodes(parsed,state){
  const manual=state.solanaNodes||[]
  const primary=parsed.solana?.endpoint
  const auto=automaticSolana(state,primary)
  const seen=new Set([origin(primary),...manual.map(origin)])
  const discovered=[]
  if(auto)for(const url of state.solanaDirectory||[]){
    if(!publicOrigin(url)||seen.has(origin(url)))continue
    seen.add(origin(url))
    discovered.push(origin(url))
  }
  // Local preferences override any similarly named extensions in the YML.
  return {...parsed,solanaAuto:auto,solanaNodes:[...manual,...discovered],discovered}
}
