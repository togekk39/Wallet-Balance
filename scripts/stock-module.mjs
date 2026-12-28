// The Android WebView permits bundled script imports but blocks JSON fetches.
// Generate the JS index from the native registry, without a second network source.
import {readFileSync,writeFileSync} from 'node:fs'
const assets=new URL('../app/src/main/assets/',import.meta.url)
const {tickers,issuers,tokenOnly}=JSON.parse(readFileSync(new URL('stock-mints.json',assets)))
const tags=Object.keys(issuers)
const rows=Object.entries(tickers).map(([ticker,pins])=>[ticker,...tags.map(tag=>pins[tag]||'')])
writeFileSync(new URL('vendor/stock-mints.js',assets),
  '// Generated from stock-mints.json by scripts/stock-module.mjs.\n'+
  'export const issuers='+JSON.stringify(tags.map(tag=>[issuers[tag].name,issuers[tag].suffix]))+'\n'+
  'export default [\n'+rows.map(row=>'  '+JSON.stringify(row)).join(',\n')+'\n]\n'+
  'export const tokenOnly=[\n'+tokenOnly.map(row=>'  '+JSON.stringify(row)).join(',\n')+'\n]\n')
