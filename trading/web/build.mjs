import {build} from 'esbuild'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'

const out='../build/onekey'
mkdirSync(out,{recursive:true})
await build({entryPoints:['web/desk.js'],outfile:out+'/desk.js',format:'esm',bundle:true,minify:true,target:'es2022',legalComments:'eof'})
// Keep relative paths for project Pages. Pin each asset to this exact build.
let html=readFileSync('web/index.html','utf8')
for(const file of ['desk.js','desk.css']){
  const hash=createHash('sha384').update(readFileSync(out+'/'+file)).digest()
  html=html.replace(`"./${file}"`,`"./${file}?v=${hash.toString('hex').slice(0,16)}" integrity="sha384-${hash.toString('base64')}"`)
}
const revision=process.env.LUMA_WEB_REVISION
if(revision){
  if(!/^[a-f0-9]{40}$/.test(revision))throw Error('Invalid site revision')
  html=html.replace('</head>',`  <meta name="luma-revision" content="${revision}">\n</head>`)
}
writeFileSync(out+'/index.html',html)
const vendor='../app/src/main/assets/vendor/'
const files=['LICENSE-trading.txt','LICENSE-chain-registry.txt','LICENSE-global-stock-logos.txt','LICENSE-trustwallet.txt']
const licenses=files.map(f=>readFileSync(vendor+f,'utf8'))
licenses.push('@wallet-standard/app\n'+readFileSync('node_modules/@wallet-standard/app/LICENSE','utf8'))
writeFileSync(out+'/LICENSES.txt',licenses.join('\n\n'))
