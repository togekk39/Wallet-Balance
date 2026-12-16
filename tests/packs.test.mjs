import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {core,index} from '../app/src/main/assets/vendor/marks.js'
import {logoKey,mark} from '../app/src/main/assets/icons.js'
import {languages} from '../app/src/main/assets/language.js'

const bytes=path=>readFileSync(new URL('../'+path,import.meta.url))
const {revision,files}=JSON.parse(bytes('app/src/main/assets/packs.json'))
const english=JSON.parse(bytes('app/src/main/assets/strings.json'))
const pack=name=>JSON.parse(bytes('packs/'+name+'.json'))

test('all data files match the hashes, size limit and names in the APK',()=>{
  assert.match(revision,/^[0-9a-f]{40}$/)
  for(const [name,hash] of Object.entries(files)){
    assert.match(name,/^(lang-[a-z]{2}(-[A-Z0-9]{2,3})?|marks-[0-9]{1,3})$/)
    const body=bytes('packs/'+name+'.json')
    assert(body.length<512*1024)
    assert.equal(createHash('sha256').update(body).digest('hex'),hash)
  }
})
test('all locale choices have matching keys and plain text',()=>{
  for(const code of Object.keys(languages)){
    if(code==='zh-TW')continue
    const data=code==='en'?english:pack('lang-'+code)
    assert.deepEqual(Object.keys(data),Object.keys(english))
    for(const [key,value] of Object.entries(data)){
      assert(value.trim(),key)
      assert.doesNotMatch(value,/[<>"\u0000-\u001f]|&(?:#|\w+;)/)
    }
  }
  assert.notEqual(pack('lang-es').錢包,pack('lang-es-419').錢包)
})
test('token issuers use one stock logo with distinct badges, separate from coins',()=>{
  const asset=issuer=>({instrument:{ticker:'NVDA',issuer},symbol:'NVDA'})
  assert.equal(logoKey(asset('Ondo')),'S-NVDA')
  assert.equal(logoKey(asset('xStocks')),'S-NVDA')
  assert.equal(logoKey({...asset('Ondo'),equity:true}),'S-NVDA')
  for(const [issuer,tag] of [['xStocks','x'],['Ondo','on']]){
    const body=mark(asset(issuer))
    assert(body.includes(core['S-NVDA'])&&body.includes('<i>'+tag+'</i>'))
    assert(!mark({...asset(issuer),equity:true}).includes('<i>'))
  }
  assert.equal(logoKey('SOL'),'C-SOL')
  assert.match(mark({symbol:'SPCXx',instrument:{ticker:'SPCX',issuer:'xStocks'}}),/<img .*<i>x<\/i>/)
  assert(!mark('<a>').includes('<a>'))
  assert(!mark('UNKNOWN').includes('data-logo='))
})
test('uppercase stock-token suffixes, share classes and crypto lookalikes',()=>{
  for(const [symbol,coingecko,ticker] of [['COSTX','costco-xstock','COST'],['COSTON','costco-ondo-tokenized-stock','COST'],['BRK.BON','berkshire-ondo-tokenized-stock','BRK-B']]){
    const token={symbol,coingecko,instrument:{ticker:symbol,issuer:symbol.endsWith('ON')?'Ondo':'xStocks'}}
    assert.equal(logoKey(token),'S-'+ticker)
    assert.equal(logoKey({symbol,equity:true,members:[token]}),'S-'+ticker)
  }
  assert.equal(logoKey({symbol:'TRX',coingecko:'tron'}),'C-TRX')
  assert.equal(logoKey({symbol:'TON',coingecko:'the-open-network'}),'C-TON')
  assert.equal(logoKey({symbol:'STRD',coingecko:'stride'}),'C-STRD')
  assert.equal(logoKey({symbol:'STRCx',instrument:{issuer:'xStocks',ticker:'STRC'}}),'S-MSTR')
})
test('each deferred logo has one pack and only passive image formats are used',()=>{
  const all={...core}
  for(const name of Object.keys(files).filter(k=>k.startsWith('marks-'))){
    for(const [key,value] of Object.entries(pack(name))){
      assert.equal('marks-'+index[key],name)
      assert(!all[key])
      all[key]=value
    }
  }
  assert.equal(Object.keys(all).length,Object.keys(core).length+Object.keys(index).length)
  for(const value of Object.values(all)){
    assert.match(value,/^data:image\/(?:png|svg\+xml);base64,[A-Za-z0-9+/]+=*$/)
    if(value.startsWith('data:image/svg')){
      const svg=Buffer.from(value.split(',')[1],'base64').toString()
      assert.doesNotMatch(svg,/<(?:script|image|foreignObject|!|style)|\son[a-z]+\s*=|href=["'](?!#)|url\((?!#)/i)
    }
  }
})
