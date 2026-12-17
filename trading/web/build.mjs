import {build} from 'esbuild'
import {copyFileSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs'

const out='../build/onekey'
mkdirSync(out,{recursive:true})
await build({entryPoints:['web/desk.js'],outfile:out+'/desk.js',format:'esm',bundle:true,minify:true,target:'es2022',legalComments:'eof'})
copyFileSync('web/index.html',out+'/index.html')
const vendor='../app/src/main/assets/vendor/'
const files=['LICENSE-trading.txt','LICENSE-chain-registry.txt','LICENSE-global-stock-logos.txt','LICENSE-trustwallet.txt']
const licenses=files.map(f=>readFileSync(vendor+f,'utf8'))
licenses.push('@wallet-standard/app\n'+readFileSync('node_modules/@wallet-standard/app/LICENSE','utf8'))
writeFileSync(out+'/LICENSES.txt',licenses.join('\n\n'))
