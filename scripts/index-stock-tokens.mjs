// Run on a saved https://api.jup.ag/tokens/v2/tag?query=verified response.
// Review the mint diff before shipping. The app never updates these pins online.
import {readFileSync,writeFileSync} from 'node:fs'
import {validMint} from '../app/src/main/assets/price-assets.js'
import {tickerPattern} from '../app/src/main/assets/equities.js'
import {tokenPrograms} from '../app/src/main/assets/spl.js'

// Backpack uses a different mint authority for each security.
const issuers={
  xstocks:{name:'xStocks',suffix:'x',mintAuthority:'7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj',
    freezeAuthority:['91XxqBuCppj6vL9zTqjB651Fb6GoNgv2NU4o7aAueZ8c']},
  ondo:{name:'Ondo',suffix:'on',mintAuthority:'9foMHsSDq7nMg4WPusSz9eY7tyxyukqborA8GyU5cUxD',
    freezeAuthority:['51QVCuHfL1FeNjd8BDeffCKhCcAYoULnVB3yjNhShiuK','Chm9dcASBc9C54FGxcSRGv9qC998TueQqr5XzGZkEVCc']},
  backpack:{name:'Backpack Securities',suffix:'',freezeAuthority:['2cVYpagTt7ZGc3mmTXBa7fAznUtx5DUu6aCq8uVDaf4a']}
}
// Verified xStocks whose symbols collide with unrelated US listings.
// Review the underlying before assigning a US ticker to these mints.
const collisions=new Set([
  'Xs1HiAY2BitDiQVebt2EJ6TFueRLia5ujSGqnh3vp3w', // Antofagasta (ANTO)
  'XscBXwj1Xq7g5ayDwJCFUGF3UDxxsVVCnZuwpxMxSQ6', // Experian (EXPN)
  'XsaiHwUCnDSFoBSZAuuQEWVnyjnzMAWdcbSBFYS2tkX'  // Modine Manufacturing (MOD)
])
const records=new Map(),tokenOnly=new Map(),seen=new Set()
for(const token of JSON.parse(readFileSync(process.argv[2],'utf8'))){
  const {tags,id,symbol,tokenProgram,mintAuthority,freezeAuthority}=token
  if(token.isVerified!==true||tokenProgram!==tokenPrograms[1]||
     !token.audit||typeof token.audit!=='object'||Array.isArray(token.audit)||
     token.audit.isSus!==undefined&&token.audit.isSus!==false||
     !Array.isArray(tags)||!tags.includes('verified')||!tags.includes('stocks')||tags.includes('unknown')||
     !validMint(id)||typeof symbol!=='string'||typeof token.name!=='string'||!token.name)continue
  const matches=Object.keys(issuers).filter(tag=>tags.includes(tag))
  if(matches.length!==1)continue
  const [tag]=matches,issuer=issuers[tag]
  if(!issuer.freezeAuthority.includes(freezeAuthority)||issuer.mintAuthority&&issuer.mintAuthority!==mintAuthority||
     !symbol.endsWith(issuer.suffix))continue
  const ticker=symbol.slice(0,symbol.length-issuer.suffix.length).replace('.','-')
  // A venue suffix such as .DE is part of the token symbol. It is not a
  // US share class and must never be stripped to create a US stock pin.
  if(!tickerPattern.test(ticker)||collisions.has(id)){
    if(tag!=='xstocks'||!/^[A-Z0-9]{1,8}(?:\.[A-Z]{2})?x$/.test(symbol))continue
    if(seen.has(id)||tokenOnly.has(symbol)||records.get(ticker)?.xstocks)throw Error('Duplicate xStock '+symbol)
    seen.add(id)
    tokenOnly.set(symbol,[id,token.name])
    continue
  }
  const row=records.get(ticker)||{}
  if(seen.has(id)||row[tag]||tag==='xstocks'&&tokenOnly.has(symbol))throw Error('Duplicate mint or issuer for '+ticker)
  seen.add(id)
  row[tag]=id
  records.set(ticker,row)
}
if(!records.size)throw Error('Missing verified stocks')
const rows=[...records.keys()].sort().map(ticker=>{
  const pins=records.get(ticker)
  return '    '+JSON.stringify(ticker)+': '+JSON.stringify(pins,Object.keys(issuers))
})
const metadata=JSON.stringify({program:tokenPrograms[1],issuers},null,2)
const extras=[...tokenOnly.keys()].sort().map(symbol=>'    '+JSON.stringify([symbol,...tokenOnly.get(symbol)]))
writeFileSync(new URL('../app/src/main/assets/stock-mints.json',import.meta.url),
  metadata.slice(0,-2)+',\n  "tickers": {\n'+rows.join(',\n')+'\n  },\n  "tokenOnly": [\n'+extras.join(',\n')+'\n  ]\n}\n')
console.log(records.size+' tickers, '+tokenOnly.size+' token-only xStocks, '+seen.size+' mints')
await import('./stock-module.mjs')
