import test from 'node:test'
import assert from 'node:assert/strict'
import {basketCatalog,solanaPresets} from '../app/src/main/assets/basket-tokens.js'
import {instrument} from '../app/src/main/assets/equities.js'
import {directory,findListings,mintListings} from '../app/src/main/assets/market-directory.js'
import {parseConfig,upsertPortfolio} from '../app/src/main/assets/config.js'
import {buildPortfolio} from '../app/src/main/assets/portfolio.js'
import {priceTargets} from '../app/src/main/assets/price-router.js'
import {stockByMint} from '../app/src/main/assets/stock-identity.js'
import {validMint} from '../app/src/main/assets/price-assets.js'
import {canonicalId} from '../app/src/main/assets/quotes.js'
import stockTokens from '../app/src/main/assets/vendor/stock-tokens.js'

const {choices,search}=basketCatalog([])
const symbols=term=>search(term).map(a=>a.symbol)

test('CoinGecko mappings retain their unique IDs and mint-only xStocks have verified pins',()=>{
  const ids=new Set(),listings=directory('token')
  for(const [ticker,rows] of Object.entries(stockTokens)){
    for(const [suffix,mint,,,id] of rows){
      assert(validMint(mint))
      assert.equal(canonicalId(id),id)
      assert(!ids.has(id))
      ids.add(id)
      const {symbol,coingecko}=choices.get(mint)
      assert.equal(coingecko,id)
      assert.equal(listings.get(id).symbol.toLowerCase(),symbol.toLowerCase())
      assert.deepEqual(instrument({symbol,coingecko}),{ticker,issuer:suffix==='on'?'Ondo':'xStocks',ratio:1})
    }
  }
  for(const [mint,{symbol}] of mintListings()){
    assert(validMint(mint))
    assert.equal(stockByMint(mint).issuer,'xStocks')
    assert.equal(stockByMint(mint).symbol,symbol)
    assert.equal(choices.get(mint).coingecko,'')
  }
  assert.equal(choices.size,ids.size+mintListings().size+2)
  assert.deepEqual(solanaPresets.map(row=>row[1]),['USDC','USDT','NVDAx','NVDAon','SPCXx'])
})

test('tickers, company names, aliases, ETFs, token names and exact mints find actionable results',()=>{
  // The leveraged NVDL ETF also mentions NVDA. Exact issuer matches come first.
  assert.deepEqual(symbols(' nvda '),['NVDAx','NVDAon','NVDLx'])
  for(const term of ['NVIDIA','輝達','英伟达'])assert.deepEqual(symbols(term),['NVDAx','NVDAon'])
  assert.deepEqual(symbols('台積電'),symbols('TSMC'))
  assert.deepEqual(symbols('台積電').sort(),['TSMon','TSMx'])
  assert.deepEqual(symbols('Apple').sort(),['AAPLon','AAPLx'])
  assert.deepEqual(symbols('BRK.B'),['BRK.Bx'])
  assert.equal(search('BAX')[0].instrument.ticker,'BAX')
  assert.equal(search('bax')[0].instrument.ticker,'BAX')
  assert.equal(search('BAx')[0].instrument.ticker,'BA')
  assert.deepEqual(symbols('QQQ').slice(0,2).sort(),['QQQon','QQQx'])
  assert.equal(symbols('Costco')[0].slice(0,4),'COST')
  assert.deepEqual(symbols('apple-xstock'),['AAPLx'])
  assert.deepEqual(symbols('泰達幣'),['USDT'])
  const [apple]=search('aaplon')
  assert.equal(apple.name,'Apple Inc.')
  assert.equal(apple.coingecko,'apple-ondo-tokenized-stock')
  assert.deepEqual(search(apple.mint),[apple])
  assert.deepEqual(search(apple.mint.toLowerCase()),[])
  assert(search('Ondo').slice(0,10).every(a=>a.instrument.issuer==='Ondo'))
})

test('mint-only xStocks round-trip in YML without borrowing a same-symbol price or US ticker',()=>{
  const [saro]=search('sarox'),[mtu]=search('MTX.DEx')
  assert.equal(saro.mint,'XsScSiWdZBvumincHmN2Prz9TFHgwojNh8g7BTWV2AR')
  assert.equal(mtu.mint,'XsQjhmAtvidv654AAcbagbRiPnhibNpdmpirHyefKch')
  assert.equal(search('StandardAero')[0],saro)
  for(const term of ['MTX.DE',' mtx-dex ','MTU Aero Engines',mtu.mint])assert.equal(search(term)[0],mtu)
  const local=basketCatalog([{chain:'solana',mint:mtu.mint,quoteApproved:true,symbol:'Aero'}])
  assert.equal(local.search('MTX.DEx')[0].symbol,'Aero')
  assert.equal(mtu.instrument,null)
  for(const [symbol,name] of [['ANTOx','Antofagasta'],['EXPNx','Experian'],['MODx','Modine Manufacturing']]){
    const [token]=search(symbol)
    assert.equal(token.name,name+' xStock')
    assert.equal(token.instrument,null)
  }
  assert.equal(saro.instrument.ticker,'SARO')
  const rules=Object.fromEntries([saro,mtu].map(({mint,symbol,coingecko})=>[mint,{symbol,coingecko}]))
  const raw=upsertPortfolio('solana: {tokens: {other: {symbol: SAROx, coingecko: unrelated}}}',-1,'Aero',rules)
  const cfg=parseConfig(raw)
  assert.deepEqual(cfg.solana.portfolios[0].tokens,rules)
  const {assets}=buildPortfolio(cfg,{},[],()=>null,'USD').portfolios[0]
  assert(assets.every(a=>a.stock&&a.quoteApproved&&!a.coingecko))
  assert.equal(assets.find(a=>a.mint===mtu.mint).instrument,null)
  assert.deepEqual(priceTargets(assets,false),{ids:[]})
  assert.deepEqual(priceTargets(assets,true),{ids:[],assets:[saro,mtu].map(a=>({chain:'solana',assetId:a.mint}))})
  assert.throws(()=>parseConfig(raw.replace(mtu.mint,mtu.mint.toLowerCase())),/coingecko/)
  assert.throws(()=>parseConfig('ethereum: {tokens: {'+mtu.mint+': {symbol: MTX.DEx, coingecko: ""}}}'),/coingecko/)
  const balances=buildPortfolio(parseConfig('solana: {}'),{solana:{[mtu.mint]:1}},[],()=>null,'USD')
  const held=balances.assets.find(a=>a.mint===mtu.mint)
  assert.equal(held.symbol,'MTX.DEx')
  assert.equal(held.quoteApproved,false)
  assert.deepEqual(priceTargets([held],true),{ids:[]})
})

test('basket searches never create a mint from a quote or alter watchlist search results',()=>{
  assert.deepEqual(search('比特幣'),[])
  assert(findListings('token','比特幣').has('bitcoin'))
  assert.deepEqual(search('比特幣'),[])
  assert(findListings('token','比特幣').has('bitcoin'))
  assert.deepEqual(search('NOT-A-LISTING'),[])
})

test('configured SPL tokens take precedence by mint without copying targets, costs or exclusions',()=>{
  const [nvda]=search('NVDAx')
  const local={chain:'solana',mint:nvda.mint,symbol:'Local NVDA',coingecko:'nvdax',
    target_pct:75,manual_cost:{amount:10,currency:'USD'},excluded:true}
  const other={chain:'solana',mint:'MINT_ADDR_NVDAx',symbol:'NVDAx',coingecko:'nvidia-xstock'}
  const catalog=basketCatalog([local,other,{...local,chain:'ethereum',mint:'0x123'},
    {...local,mint:'@native'},{...other,mint:'unknown',coingecko:null}])
  assert.equal(catalog.choices.size,choices.size+1)
  const matches=catalog.search('輝達')
  assert.deepEqual(matches.map(a=>a.mint),[local.mint,other.mint,search('NVDAon')[0].mint])
  assert.deepEqual(matches[0],{...nvda,symbol:local.symbol,coingecko:local.coingecko})
  assert.deepEqual(catalog.search('MINT_ADDR'),[matches[1]])
  assert.equal(catalog.search('')[0],matches[0])
})
