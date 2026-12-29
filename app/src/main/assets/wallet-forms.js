import {locale, uiText, watchText} from './language.js'
import {esc, icon, mark} from './icons.js'
import {editConfig, editToken} from './config.js'
import {trackedInstrument} from './portfolio.js'
import {isXStock} from './stock-identity.js'
import {mintListings} from './market-directory.js'
import {addressChains, secureEndpoint, isCosmos, watchEndpoint} from './rpc.js'
import {automaticSolana} from './solana-directory.js'
import {solanaPresets,basketCatalog} from './basket-tokens.js'
import {canonicalId, tokenSymbols} from './quotes.js'
import {cosmosDenoms, denomGecko, evmId} from './price-assets.js'
import {contractMarket} from './contract-market.js'
import {solKey} from './spl.js'
import osmosisDecimals, {symbols as osmosisSymbols} from './vendor/osmosis.js'

// New labels also work offline with previously downloaded language packs.
export const walletText = (tw,cn,en) => locale==='zh-TW'?tw:locale==='zh-CN'?cn:en
const t=walletText
const $=selector=>document.querySelector('#modal '+selector)
const off='autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"'
const isEvm=chain=>['ethereum','arbitrum'].includes(chain)
const button=(id,label,cls='textbtn')=>`<button type="button" id="${id}" class="${cls}">${label}</button>`
const check=(id,label,on)=>`<label class="check"><input type="checkbox" id="${id}" ${on?'checked':''}>${label}</label>`
const more=(label,body,open=false)=>`<details ${open?'open':''}><summary>${label}${icon('down',18)}</summary>${body}</details>`
const hint=text=>`<small class="formHint">${text}</small>`
const publicOnly=()=>t('只需要公開地址。請勿輸入私鑰或助記詞。','只需公开地址。请勿输入私钥或助记词。','Only enter a public address. Never enter a private key or seed phrase.')
function invalid(input,message){
  const details=input.closest('details')
  if(details)details.open=true
  input.setAttribute('aria-invalid','true')
  input.focus()
  input.scrollIntoView({block:'center'})
  throw Error(message)
}
function clearError(){
  $('#error').hidden=true
  $('[aria-invalid]')?.removeAttribute('aria-invalid')
}
function nodeField(value,evm){
  return `<label>${evm?'HTTPS / WSS':'HTTPS'} RPC<input id="endpoint" type="url" ${off} value="${esc(value)}" placeholder="${evm?uiText('查詢前請指定 RPC'):uiText('留空使用預設節點')}"></label>`+
    (evm?hint(t('填入 HTTPS 網址會先嘗試同址的加密 WebSocket。填入 WSS 網址則只用 WebSocket。',
      '填入 HTTPS 网址会先尝试同址的加密 WebSocket。填入 WSS 网址则只用 WebSocket。',
      'HTTPS endpoints try secure WebSocket at the same URL first. WSS endpoints use WebSocket only.')):'')
}
function nodeChange(chain,item){
  const field=$('#endpoint'),endpoint=field.value.trim()
  if(endpoint===(item.endpoint||''))return []
  try{if(endpoint)secureEndpoint(endpoint,chain)}
  catch(e){invalid(field,e.message)}
  return [{path:[chain,'endpoint'],value:endpoint,remove:!endpoint}]
}
const keyOf=(chain,address)=>isEvm(chain)?address.trim().toLowerCase():address.trim()

export function addAddress({sheet,raw,cfg,names,save}){
  let chain=''
  const endpoints={}
  sheet(uiText('新增地址'),
    `<label>${uiText('公開地址')}<textarea id="newAddress" rows="2" ${off} placeholder="${uiText('貼上公開地址')}"></textarea></label>`+
    hint(publicOnly())+'<div id="networkChoice" aria-live="polite"></div><div id="rpcChoice"></div>',
    uiText('儲存'),()=>{
      const address=input.value.trim(),item=cfg[chain]||{}
      if(!addressChains(address).includes(chain))invalid(input,uiText('錢包地址格式有誤。'))
      const list=item.addresses||[]
      if(list.some(a=>keyOf(chain,a)===keyOf(chain,address)))invalid(input,uiText('請移除重複地址'))
      const ops=[{path:[chain,'addresses'],value:[...list,address]}]
      if($('#endpoint'))ops.push(...nodeChange(chain,item))
      return save(editConfig(raw,ops))
    },'walletForm')
  const input=$('#newAddress'),networks=$('#networkChoice'),ok=$('[data-action=ok]')
  function choose(key){
    if($('#endpoint'))endpoints[chain]=$('#endpoint').value
    clearError()
    chain=key
    ok.disabled=!chain
    for(const b of networks.querySelectorAll('button'))b.setAttribute('aria-pressed',b.value===key)
    $('#rpcChoice').innerHTML=isEvm(key)&&!cfg[key]?.endpoint?
      nodeField(endpoints[key],true)+hint(t('同步前要先設定節點，也可以稍後再填。','同步前需设置节点，也可以稍后填写。','An RPC is needed to sync. You can add it later.')):''
  }
  networks.onclick=e=>{
    const b=e.target.closest('button')
    if(b&&b.value!==chain)choose(b.value)
  }
  input.oninput=()=>{
    const value=input.value.trim(),matches=addressChains(value)
    if(matches.length===1){
      const key=matches[0]
      networks.innerHTML=`<div class="networkMatch">${mark({solana:'SOL',tia:'TIA',sei:'SEI',osmosis:'OSMO'}[key])}${names[key]}${icon('check',18)}</div>`
    }else if(matches.length){
      networks.innerHTML=hint(uiText('選擇區塊鏈'))+'<div class="choiceRow">'+matches.map(key=>
        `<button type="button" value="${key}">${names[key]}</button>`).join('')+'</div>'
    }else networks.innerHTML=hint(!value?t('貼上後會自動辨識區塊鏈。','粘贴后会自动识别区块链。','The network is detected from the address.'):
      /\s/.test(value)?uiText('地址不能含空格，請勿輸入助記詞'):uiText('錢包地址格式有誤。'))
    choose(matches.length===1?matches[0]:'')
  }
  input.oninput()
  input.focus()
}

export function editAddresses({sheet,chain,cfg,names,raw,nodes,save}){
  const item=cfg[chain]||{},list=item.addresses||[],sol=chain==='solana'
  const options=sol?check('include_spl',uiText('查詢 SPL 代幣與股票交易'),cfg.include_spl)+
    check('include_sol_stake',uiText('計入 SOL 質押'),cfg.include_sol_stake):''
  const backups=sol?check('solanaAuto',uiText('同步前自動更新公共備援'),cfg.solanaAuto)+
    hint(uiText('從 GitHub 下載 Solana 主網節點清單，不附帶錢包資料。新節點會先請你確認。'))+
    `<label>${uiText('手動備援（選填）')}<textarea id="backups" rows="2" ${off} placeholder="${uiText('每行一個')} HTTPS RPC ${uiText('網址')}">${esc(nodes.join('\n'))}</textarea></label>`+
    hint(uiText('遇到限流、連線失敗或缺少交易資料時，依序切到手動備援、公共備援，再輪回主節點。備援清單只存本機。')):''
  const socket=isCosmos(chain)?
    `<label>${t('前景監聽節點','前台监听节点','Foreground monitoring')} (WSS)<input id="watchEndpoint" type="url" ${off} value="${esc(item.wss_endpoint||'')}" placeholder="${esc(watchEndpoint({},chain))}"></label>`+
    hint(t('留空使用預設節點。開啟監聽並授權後才會連線。','留空使用默认节点。开启监听并授权后才会连接。','Leave blank for the default. Connects only after you enable and approve monitoring.')):''
  sheet(names[chain],
    `<div class="between"><b>${uiText('公開地址')}</b>${button('appendAddress',icon('plus',16)+uiText('新增地址'))}</div>
    <div id="addressRows"></div>`+hint(publicOnly())+options+
    more(isEvm(chain)||socket?t('HTTPS / WSS 節點','HTTPS / WSS 节点','HTTPS / WSS endpoint'):uiText('HTTPS 節點'),nodeField(item.endpoint,isEvm(chain))+backups+socket,isEvm(chain)||!!item.endpoint||!!item.wss_endpoint||sol&&nodes.length>0),
    uiText('儲存'),()=>{
      const entries=[],seen=new Set()
      for(const field of rows.querySelectorAll('textarea')){
        const address=field.value.trim()
        if(!address)continue
        const key=keyOf(chain,address)
        if(seen.has(key))invalid(field,uiText('請移除重複地址'))
        if(/\s/.test(address))invalid(field,uiText('地址不能含空格，請勿輸入助記詞'))
        // Existing CLI placeholders may be kept for offline imports.
        if(!list.includes(address)&&!addressChains(address).includes(chain))invalid(field,uiText('錢包地址格式有誤。'))
        seen.add(key)
        entries.push(address)
      }
      const ops=nodeChange(chain,item)
      if(socket){
        const field=$('#watchEndpoint'),value=field.value.trim()
        if(value&&!watchEndpoint({[chain]:{wss_endpoint:value}},chain))
          invalid(field,t('請輸入有效的 WSS 網址。','请输入有效的 WSS 网址。','Enter a valid WSS URL.'))
        if(value!==(item.wss_endpoint||''))ops.push({path:[chain,'wss_endpoint'],value,remove:!value})
      }
      if(JSON.stringify(entries)!==JSON.stringify(list))ops.push({path:[chain,'addresses'],value:entries})
      if(sol)for(const key of ['include_spl','include_sol_stake']){
        if(cfg[key]!==$('#'+key).checked)ops.push({path:[key],value:!cfg[key]})
      }
      const manual=sol?$('#backups').value.split(/\n/).map(s=>s.trim()).filter(Boolean):nodes
      // Adding the first manual backup or dropping the last changes the
      // default. Honour the switch shown when the user tapped Save.
      const auto=sol&&(touched||manual.length!==nodes.length||$('#solanaAuto').checked!==cfg.solanaAuto)
        ?$('#solanaAuto').checked:undefined
      return save(editConfig(raw,ops),manual,auto)
    },'walletForm')
  const rows=$('#addressRows')
  function add(value='',after=rows.lastElementChild){
    const row=document.createElement('div')
    row.className='addressRow'
    row.innerHTML=`<textarea rows="2" ${off} aria-label="${uiText('公開地址')}" placeholder="${uiText('貼上公開地址')}"></textarea>
      <button class="iconbtn neg" type="button" aria-label="${watchText().remove}">${icon('delete',18)}</button>`
    const field=row.querySelector('textarea')
    field.value=value
    if(!after){rows.append(row);field.id='addresses'}
    else after.after(row)
    field.oninput=()=>{
      const lines=field.value.trim().split(/\n/).map(s=>s.trim()).filter(Boolean)
      if(lines.length<2)return
      field.value=lines.shift()
      for(const line of lines.reverse())add(line,row)
    }
    row.querySelector('button').onclick=()=>{
      clearError()
      if(rows.childElementCount===1){field.value='';field.focus()}
      else{row.remove();rows.querySelector('textarea').id='addresses'}
    }
    return field
  }
  for(const value of list.length?list:[''])add(value)
  $('#appendAddress').onclick=()=>add().focus()
  $('.body').oninput=clearError
  let touched=false
  if(sol){
    const checkbox=$('#solanaAuto')
    checkbox.onchange=()=>{touched=true}
    $('#endpoint').oninput=()=>{
      if(!touched)checkbox.checked=automaticSolana({solanaNodes:nodes},$('#endpoint').value.trim())
    }
  }
}

// Use only exact chain identifiers from the bundled registry, CLI sample
// and recorded Jupiter assets. Symbols alone are never pricing identities.
const presets={
  solana:solanaPresets,
  osmosis:Object.values(cosmosDenoms).filter(denomGecko).map(id=>[id,osmosisSymbols[id],denomGecko(id),osmosisDecimals[id]])
}
function lookup(chain,mint,details){
  const listing=chain==='solana'&&mintListings().get(mint)
  if(listing)return [mint,listing.symbol,'']
  if(isEvm(chain)){
    const market=contractMarket(chain,mint)
    const info=details?.[chain]?.discovered?.[mint.toLowerCase()]
    if(market||info)return [mint,market?.symbol||info?.symbol,market?.coingecko,info?.decimals]
  }
  if(chain==='osmosis'&&Object.prototype.hasOwnProperty.call(osmosisSymbols,mint))return [mint,osmosisSymbols[mint],denomGecko(mint),osmosisDecimals[mint]]
  return presets[chain]?.find(([id])=>id===mint)
}
export function tokenList(cfg,assets,names){
  const entries=[],seen=new Set()
  function append(chain,tokens,group=-1){
    for(const [mint,rule] of Object.entries(tokens||{})){
      if(mint==='@native')continue
      entries.push({chain,mint,group,rule})
      seen.add(chain+':'+keyOf(chain,mint))
    }
  }
  for(const chain of Object.keys(names))append(chain,cfg[chain]?.tokens)
  cfg.solana.portfolios.forEach((p,i)=>append('solana',p.tokens,i))
  for(const {chain,mint} of assets){
    if(mint!=='@native'&&!seen.has(chain+':'+keyOf(chain,mint)))entries.push({chain,mint})
  }
  return entries
}

const field=(id,label,value='',placeholder='',mode='text')=>
  `<label>${label}<input id="${id}" ${off} inputmode="${mode}" value="${esc(value)}" placeholder="${esc(placeholder)}"></label>`
const flagLabels=()=>({
  exclude_from_pnl:uiText('不納入損益小計'),
  hide_cost_pnl:t('隱藏成本與損益','隐藏成本与盈亏','Hide cost and P&L'),
  exclude_from_subtotal_and_total:uiText('不納入總計')
})
const optional=()=>uiText('選填')
const get=id=>$('#'+id).value.trim()
function sharedTarget(entry,cfg){
  const {chain,mint,rule,group=-1}=entry
  if(chain!=='solana'||!rule)return
  const tokens=(group>=0?cfg.solana.portfolios[group]:cfg.solana).tokens
  const tickerFor=id=>{
    const item={...cfg.solana.tokens[id],...tokens[id]}
    return !item.exclude_from_subtotal_and_total&&trackedInstrument(id,item)?.ticker
  }
  const ticker=tickerFor(mint)
  if(!ticker)return
  const peers=Object.keys(tokens).filter(id=>id!==mint&&tickerFor(id)===ticker)
  if(!peers.length)return
  const values=new Set([mint,...peers].map(id=>tokens[id].target_pct).filter(Number.isFinite))
  return {ticker,peers,conflict:values.size>1,value:values.size===1?[...values][0]:undefined}
}
function tokenFields(chain,entry,cfg,cur,concealed,shared){
  const sol=chain==='solana',evm=isEvm(chain),cosmos=!sol&&!evm
  const {mint='',group=-1,rule={}}=entry
  const base=group>=0?cfg.solana.tokens[mint]:null
  const quick=entry.rule||mint?'':(presets[chain]||[]).map(([,symbol,coingecko],i)=>
    `<button type="button" class="pill" aria-pressed="false" value="${i}">${mark({symbol,coingecko})}${esc(symbol)}</button>`).join('')
  const cost=rule.manual_cost
  const costFields=concealed?hint(uiText('顯示金額後即可設定總成本。')):
    '<div class="fieldPair">'+field('costAmount',uiText('總成本'),cost?.amount,optional(),'decimal')+
    field('costCurrency',uiText('幣別'),cost?.currency||cur,'USD')+'</div>'+
    hint(base?.manual_cost?t('留空時沿用 Solana 的總成本。','留空时沿用 Solana 的总成本。','Leave blank to use the total cost set under Solana.'):
      t('填寫全部持倉的買入總額，留空可移除手動成本。','填写全部持仓的买入总额，留空可移除手动成本。','Enter the total paid for this holding. Clear the amount to remove manual cost.'))
  const ticker=rule.stock_ticker
  const idLabel=sol?t('代幣地址（Mint）','代币地址（Mint）','Token address (mint)'):evm?t('代幣合約地址','代币合约地址','Token contract'):t('代幣識別碼（denom）','代币标识（denom）','Token denom')
  return (quick?`<div class="quickTokens">${quick}</div>`:'')+
    (sol&&!cfg.include_spl?check('enableSpl',uiText('查詢 SPL 代幣與股票交易'),false)+
      hint(t('勾選後，下次同步才會查詢代幣餘額。','勾选后，下次同步才会查询代币余额。','Enable this to check token balances on the next sync.')):'')+
    `<label>${idLabel}<textarea id="tokenId" rows="2" ${off} placeholder="${sol?uiText('代幣鑄造地址'):evm?'0x…':'ibc/…'}">${esc(mint)}</textarea></label>`+
    (cosmos||entry.rule?'':hint(t('請向發行商核對代幣地址，勿貼上自己的錢包地址。','请向发行商核对代币地址，勿粘贴自己的钱包地址。','Use the token address from its issuer. Keep wallet addresses out of this field.')))+
    '<div class="fieldPair">'+field('tokenSymbol',uiText('代號'),rule.symbol,cosmos?optional():'USDC')+
    (sol?field('target_pct',uiText('目標')+' %',shared?shared.value:rule.target_pct,optional(),'decimal'):
      field('decimals',t('小數位數','小数位数','Decimals'),rule.decimals,evm?'18':optional(),'numeric'))+'</div>'+
    (shared?hint(esc(shared.ticker)+' · '+(shared.conflict?t('原有目標不同，請重新設定共用比重。','原有目标不同，请重新设置共用比重。','Targets differ. Set a new shared target.'):
      t('同一檔股票的不同發行商共用這個目標比重。','同一只股票的不同发行商共用这个目标比重。','All issuers of this stock share this target.'))):'')+
    field('tokenGecko',t('報價代號（CoinGecko ID）','报价代码（CoinGecko ID）','Price ID on CoinGecko'),rule.coingecko,cosmos?optional():'usd-coin')+
    '<div id="geckoSuggestion"></div>'+
    (sol?more(uiText('手動成本')+(cost&&!concealed?' · '+esc(cost.currency):''),costFields)+
      more(t('損益與顯示','盈亏与显示','Totals and visibility'),Object.entries(flagLabels()).map(([key,label])=>
        check(key,label,rule[key]??base?.[key])).join('')):'')+
    (cosmos?more(t('掛鉤價格','挂钩价格','Pegged price'),
      hint(t('CoinGecko ID 留空時，依基準幣的價格乘以倍率估值。','CoinGecko ID 留空时，按基准币价格乘以倍率估值。','Leave CoinGecko ID blank to use the base price times the ratio.'))+
      '<div class="fieldPair">'+field('pegBase',t('基準幣','基准币','Base'),rule.peg?.base,'TIA')+
      field('pegRatio',t('倍率','倍率','Ratio'),rule.peg?.ratio,'1','decimal')+'</div>',!!rule.peg):'')+
    more(uiText('股票代幣')+(ticker?' · '+esc(ticker):''),
      '<div class="fieldPair">'+field('stock_ticker',t('股票代號','股票代码','Ticker'),ticker,'NVDA')+
      field('shares_per_token',t('每枚股數','每枚股数','Shares per token'),rule.shares_per_token,'1','decimal')+'</div>'+
      field('issuer',t('發行商','发行商','Issuer'),rule.issuer,'xStocks'))+
    (entry.rule?button('removeToken',icon('delete',17)+watchText().remove+' · '+esc(rule.symbol||idLabel),'remove'):'')
}

function tokenChanges(chain,entry,cfg,names){
  const {rule={},group=-1}=entry,sol=chain==='solana',evm=isEvm(chain)
  const mint=get('tokenId'),previous=entry.rule?entry.mint:undefined
  const symbol=get('tokenSymbol'),gecko=get('tokenGecko')
  const changes={}
  function change(key,value){
    if((rule[key]??null)!==value)changes[key]=value
  }
  function numeric(id,positive=false){
    const v=get(id)
    if(!v)return null
    if(!/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v)||!Number.isFinite(+v)||positive&&+v<=0)
      invalid($('#'+id),positive?t('請輸入大於零的數字','请输入大于零的数字','Enter a positive number'):uiText('請輸入有效數量'))
    return +v
  }
  if(!mint||/\s/.test(mint)||mint.length>512||['__proto__','prototype','constructor','@native','portfolio'].includes(mint))
    invalid($('#tokenId'),uiText('請檢查代幣識別碼。'))
  if(previous!==mint){
    if(sol&&!solKey(mint))invalid($('#tokenId'),t('請貼上完整的 Solana Mint','请粘贴完整的 Solana Mint','Paste the full Solana mint.'))
    if(evm&&!evmId(mint))invalid($('#tokenId'),uiText('合約地址格式有誤。'))
    if(Object.keys(names).some(k=>cfg[k]?.addresses?.some(a=>a.trim().toLowerCase()===mint.toLowerCase())))
      invalid($('#tokenId'),t('這是你的錢包地址，請改填代幣地址。','这是你的钱包地址，请填写代币地址。','This is a wallet address. Enter the token address.'))
    const section=group>=0?cfg.solana.portfolios[group]:cfg[chain]
    if(Object.keys(section?.tokens||{}).some(id=>id!==previous&&keyOf(chain,id)===keyOf(chain,mint)))
      invalid($('#tokenId'),t('已有這個代幣，請從「管理代幣」編輯。','已有此代币，请从「管理代币」编辑。','This token already exists. Edit it in Manage tokens.'))
  }
  if(!symbol&&(sol||evm))invalid($('#tokenSymbol'),uiText('請填寫代幣代號'))
  const pegged=sol&&!gecko&&rule.peg&&rule.coingecko==null
  const mintOnly=sol&&!pegged&&!gecko&&isXStock(mint)
  if(!pegged&&!mintOnly&&(gecko||sol||evm)&&!canonicalId(gecko)&&gecko!==rule.coingecko)invalid($('#tokenGecko'),uiText('請填入有效的 CoinGecko ID'))
  change('symbol',symbol||null)
  change('coingecko',mintOnly?'':gecko||null)
  if(sol){
    const base=group>=0?cfg.solana.tokens[entry.mint]:null
    for(const key of Object.keys(flagLabels())){
      const checked=$('#'+key).checked
      if(checked!==!!(rule[key]??base?.[key]))change(key,checked)
    }
    const target=numeric('target_pct')
    if(target>100&&target!==rule.target_pct)invalid($('#target_pct'),uiText('目標比重請填 0 到 100'))
    change('target_pct',target)
    if($('#costAmount')){
      const amount=numeric('costAmount'),currency=get('costCurrency').toUpperCase()
      if(amount===null)change('manual_cost',null)
      else if(!/^[A-Z]{3,5}$/.test(currency))invalid($('#costCurrency'),uiText('請確認成本和幣別。'))
      else if(amount!==rule.manual_cost?.amount||currency!==rule.manual_cost?.currency.toUpperCase())changes.manual_cost={amount,currency}
    }
  }else{
    const decimals=numeric('decimals')
    if(decimals!==null&&(!Number.isInteger(decimals)||decimals>255))invalid($('#decimals'),uiText('decimals 應為 0 到 255 的整數。'))
    change('decimals',decimals)
    if(!evm){
      const base=get('pegBase'),ratio=numeric('pegRatio',true)
      if(!base&&ratio===null)change('peg',null)
      else if(!base||ratio===null)invalid(!base?$('#pegBase'):$('#pegRatio'),t('請同時填寫基準幣與倍率','请同时填写基准币和倍率','Enter both the base and ratio.'))
      else if(base!==rule.peg?.base||ratio!==rule.peg.ratio)changes.peg={base,ratio}
    }
  }
  const ticker=get('stock_ticker')
  if(ticker&&!/^[a-z]{1,6}(?:[.-][a-z])?$/i.test(ticker))invalid($('#stock_ticker'),uiText('請填寫股票代號。'))
  change('stock_ticker',ticker||null)
  change('issuer',get('issuer')||null)
  change('shares_per_token',numeric('shares_per_token',true))
  return {chain,group,previous,mint,changes}
}

export function editWalletToken({sheet,confirmBox,entry={},cfg,names,cur,concealed,raw,save,nativeDetails}){
  const {rule,group=-1}=entry
  const shared=sharedTarget(entry,cfg)
  const initial=entry.chain||Object.keys(names).find(k=>cfg[k]?.addresses?.length)||'solana'
  const scope=group<0?names[initial]:names[initial]+' · '+cfg.solana.portfolios[group].name
  const heading=entry.chain?`<b class="scope">${esc(scope)}</b>`:
    `<label>${uiText('區塊鏈')}<select id="tokenChain">${Object.entries(names).map(([k,name])=>
      `<option value="${k}" ${k===initial?'selected':''}>${name}</option>`).join('')}</select></label>`
  sheet(rule?t('編輯代幣','编辑代币','Edit token'):t('新增代幣','添加代币','Add token'),
    heading+'<div id="tokenFields"></div>',uiText('儲存'),()=>{
      const update=tokenChanges($('#tokenChain')?.value||initial,entry,cfg,names)
      let updated=editToken(raw,update)
      if(shared){
        const item={...cfg.solana.tokens[update.mint],...rule,...update.changes}
        if(!item.exclude_from_subtotal_and_total&&trackedInstrument(update.mint,item)?.ticker===shared.ticker){
          if(shared.conflict&&!get('target_pct'))invalid($('#target_pct'),t('請重新設定共用比重。','请重新设置共用比重。','Set a new shared target.'))
          const value=get('target_pct')?+get('target_pct'):null
          if(shared.conflict||value!==(shared.value??null)){
            for(const mint of shared.peers)updated=editToken(updated,{chain:'solana',group,previous:mint,mint,changes:{target_pct:value}})
          }
        }
      }
      return save($('#enableSpl')?.checked?editConfig(updated,[{path:['include_spl'],value:true}]):updated)
    },'walletForm')
  const container=$('#tokenFields')
  const drafts=new Map()
  function render(chain){
    clearError()
    container.textContent=''
    if(drafts.has(chain))return container.append(drafts.get(chain))
    const panel=document.createElement('div')
    panel.innerHTML=tokenFields(chain,entry,cfg,cur,concealed,shared)
    container.append(panel)
    drafts.set(chain,panel)
    const id=$('#tokenId'),symbol=$('#tokenSymbol'),gecko=$('#tokenGecko'),decimals=$('#decimals')
    const suggestion=$('#geckoSuggestion')
    function suggest(){
      suggestion.innerHTML=''
      if(!symbol.value.trim()||gecko.value.trim())return
      if(chain==='solana'&&mintListings().has(id.value.trim())){
        suggestion.innerHTML=hint(mintPricingHint())
        return
      }
      const match=[...tokenSymbols].find(([,s])=>s.toLowerCase()===symbol.value.trim().toLowerCase())
      if(!match)return
      suggestion.innerHTML=button('useGecko',icon('plus',16)+esc(match[1])+' · '+esc(match[0]),'pill')
      $('#useGecko').onclick=()=>{gecko.value=match[0];suggest();clearError()}
    }
    symbol.oninput=gecko.oninput=suggest
    // Do not overwrite hand-entered fields on paste. Clear a previous
    // automatic match if its identifier is removed or replaced.
    const filled=new Map()
    function fill(preset,explicit=false){
      for(const b of container.querySelectorAll('.quickTokens button'))b.setAttribute('aria-pressed',presets[chain][b.value]===preset)
      const [,code,price,digits]=preset||[]
      for(const [input,value] of [[symbol,code],[gecko,price],[decimals,digits]]){
        if(!input||!explicit&&input.value&&input.value!==filled.get(input))continue
        input.value=value??''
        filled.set(input,input.value)
      }
      suggest()
    }
    if(!rule){
      id.oninput=()=>fill(lookup(chain,id.value.trim(),nativeDetails))
      if(id.value)id.oninput()
      const quick=$('.quickTokens')
      if(quick)quick.onclick=e=>{
        const pick=e.target.closest('button')
        if(!pick)return
        const preset=presets[chain][pick.value]
        id.value=preset[0]
        fill(preset,true)
        clearError()
      }
    }else{
      suggest()
      $('#removeToken').onclick=()=>confirmBox(t('移除代幣設定？','移除代币设置？','Remove token settings?'),
        `<b>${esc(rule.symbol||entry.mint)} · ${esc(scope)}</b><br>`+
        t('只移除這筆設定。其他組合、餘額和交易紀錄都會保留。','只移除这项设置。其他组合、余额和交易记录都会保留。','Only this rule is removed. Other portfolios, balances and transactions are kept.'),
        uiText('確認移除'),()=>save(editToken(raw,{chain,group,previous:entry.mint,remove:true})),'danger')
    }
  }
  render(initial)
  if($('#tokenChain'))$('#tokenChain').onchange=e=>render(e.target.value)
  container.oninput=clearError
}

export function editCurrencies({sheet,units,builtInUnits,cur,raw,save}){
  const selected=new Set(units)
  selected.add(cur)
  const codes=new Set([...selected,...builtInUnits,'JPY','HKD','CNY','GBP'])
  const codeLabel=t('其他幣別','其他币种','Other currency')
  sheet(uiText('顯示幣別'),`<label>${uiText('顯示幣別')}<select id="displayUnit"></select></label>`+
    hint(t('勾選常用幣別，就能在總覽快速切換。','勾选常用币种，即可在总览快速切换。','Select currencies for quick switching on Overview.'))+
    '<div class="choiceRow" id="fiatChoices"></div>'+
    '<div class="customUnit">'+field('extraUnit',codeLabel,'','CAD')+button('addUnit',icon('plus',16)+uiText('新增'),'pill')+'</div>',
    uiText('儲存'),()=>{
      if(get('extraUnit')&&!add())return
      if(select.value===cur&&selected.size===original.length&&original.every(code=>selected.has(code)))return save(raw)
      const value=select.value,fiat=[value,...[...selected].filter(code=>code!==value)]
      if(fiat.some(code=>!/^[A-Z]{3,5}$/.test(code)))throw Error(uiText('fiat 應為幣別清單，例如 [USD, TWD]。'))
      return save(editConfig(raw,[{path:['fiat'],value:fiat}]),value)
    },'walletForm')
  const choices=$('#fiatChoices'),select=$('#displayUnit'),input=$('#extraUnit')
  const original=[...selected]
  function render(display){
    select.innerHTML=[...selected].map(code=>`<option>${esc(code)}</option>`).join('')
    select.value=display
    choices.innerHTML=[...codes].map(code=>`<button type="button" value="${esc(code)}" aria-pressed="${selected.has(code)}">${selected.has(code)?icon('check',14):''}${esc(code)}</button>`).join('')
  }
  function add(){
    const code=input.value.trim().toUpperCase()
    if(!/^[A-Z]{3,5}$/.test(code)){
      $('#error').textContent=t('請輸入 3 到 5 個英文字母，例如 CAD。','请输入 3 到 5 个英文字母，例如 CAD。','Enter 3 to 5 letters, such as CAD.')
      $('#error').hidden=false
      input.setAttribute('aria-invalid','true')
      input.focus()
      return false
    }
    codes.add(code)
    selected.add(code)
    render(select.value)
    input.value=''
    clearError()
    return true
  }
  choices.onclick=e=>{
    const code=e.target.closest('button')?.value
    if(!code)return
    clearError()
    if(!selected.has(code))selected.add(code)
    else if(selected.size>1)selected.delete(code)
    render(selected.has(select.value)?select.value:[...selected][0])
  }
  input.oninput=clearError
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();add()}}
  $('#addUnit').onclick=add
  render(cur)
}

const shortMint=mint=>mint.length>16?mint.slice(0,6)+'…'+mint.slice(-5):mint
const mintPricingHint=()=>t('可留空。開啟分鏈報價後，會用 Mint 向 Jupiter 查價。',
  '可留空。开启分链报价后，会用 Mint 向 Jupiter 查价。','Optional. Chain pricing uses the mint to check Jupiter.')
function basketResult(a){
  const issuer=a.instrument?.issuer||a.issuer,name=a.name
  return `<button type="button" class="basketResult" value="${esc(a.mint)}">
    ${mark(a,false)}<span class="stretch">
      <strong dir="auto">${esc(a.symbol)}</strong>${issuer?' <span class="issuer">'+esc(issuer)+'</span>':''}
      <small>${name!==a.symbol?'<span dir="auto">'+esc(name)+'</span>':''}<bdi>${esc(shortMint(a.mint))}</bdi></small>
    </span><span class="pickAction" role="img"></span></button>`
}

// Recompute membership from current inputs, keeping draft values on each row
// so removing the first issuer transfers the target to the next one.
function syncRuleTargets(rules,cfg,portfolio,targetConflict){
  const groups=new Map()
  for(const node of rules.querySelectorAll('.rule')){
    const mint=node.querySelector('.mint').value.trim()
    const rule={...cfg.solana.tokens?.[mint],...portfolio?.tokens[mint],
      symbol:node.querySelector('.symbol').value.trim(),coingecko:node.querySelector('.gecko').value.trim()}
    const ticker=!rule.exclude_from_subtotal_and_total&&trackedInstrument(mint,rule)?.ticker
    const key=ticker||node
    if(!groups.has(key))groups.set(key,[])
    const rows=groups.get(key)
    rows.push(node)
  }
  for(const [key,rows] of groups){
    const shared=rows.length>1
    const values=new Set(rows.map(row=>row.dataset.target).filter(Boolean))
    const conflict=values.size>1
    const value=conflict?'':[...values][0]||''
    const label=shared?esc(key):esc(rows[0].querySelector('.ruleInfo strong').textContent)
    const slot=rows[0].querySelector('.ruleTarget')
    slot.innerHTML=`<label><input class="weight" aria-label="${label} · ${uiText('目標')} %" placeholder="—" inputmode="decimal" value="${esc(value)}">%</label>`
    const field=slot.querySelector('.weight'),warning=rows[0].querySelector('.ruleWarning')
    const update=()=>{
      for(const row of rows)row.dataset.target=field.value.trim()
      field.removeAttribute('aria-invalid')
      delete field.dataset.conflict
      warning.hidden=true
    }
    if(conflict){
      field.dataset.conflict='true'
      field.setAttribute('aria-invalid','true')
      warning.textContent=[...values].map(v=>v+'%').join(' / ')+' · '+targetConflict()
      warning.hidden=false
    }else update()
    field.oninput=()=>{update();$('#error').hidden=true}
    for(const row of rows.slice(1)){
      const other=row.querySelector('.ruleTarget')
      other.innerHTML=`<button type="button">${t('共用','共用','Shared')} · ${esc(key)}</button>`
      other.querySelector('button').onclick=()=>field.focus()
      row.querySelector('.ruleWarning').hidden=true
    }
  }
}
function expandRule(node,open){
  node.querySelector('.ruleInputs').hidden=!open
  node.querySelector('.ruleInfo').setAttribute('aria-expanded',open)
}
function addRule(rows,a={}){
  const node=document.createElement('div')
  node.className='rule'
  node.dataset.target=a.target_pct??''
  const input=(key,label,value,placeholder)=>
    `<label>${label}<input class="${key}" ${off} value="${esc(value)}" placeholder="${esc(placeholder)}"></label>`
  node.innerHTML=`<div class="fields">
    <button type="button" class="ruleInfo"><span class="stretch"><strong dir="auto"></strong><small></small></span>${icon('down',16)}</button>
    <div class="ruleTarget"></div>
    <button type="button" class="iconbtn neg">${icon('delete',18)}</button></div>
    <small class="ruleWarning" hidden></small>
    <div class="ruleInputs">
      ${input('symbol',uiText('代號'),a.symbol,'NVDAx')}
      ${input('mint','Solana Mint',a.mint,uiText('代幣鑄造地址'))}
      ${input('gecko','CoinGecko ID',a.coingecko,isXStock(a.mint)?optional():'nvidia-xstock')}
      ${!a.coingecko&&isXStock(a.mint)?hint(mintPricingHint()):''}
    </div>`
  const info=node.querySelector('.ruleInfo'),inputs=node.querySelector('.ruleInputs')
  function describe(){
    const symbol=node.querySelector('.symbol').value.trim()||uiText('手動新增代幣')
    const mint=node.querySelector('.mint').value.trim()
    info.querySelector('strong').textContent=symbol
    info.querySelector('small').textContent=shortMint(mint)||'Solana Mint'
    node.querySelector('.iconbtn').setAttribute('aria-label',uiText('移除成分')+' · '+symbol)
  }
  info.onclick=()=>{
    expandRule(node,inputs.hidden)
    node.scrollIntoView({block:'nearest'})
  }
  inputs.oninput=describe
  expandRule(node,!a.mint)
  describe()
  rows.append(node)
  return node
}

function readRules(rows,choices,addresses,targetConflict){
  const tokens=Object.create(null)
  for(const el of rows.children){
    const value=key=>el.querySelector('.'+key).value.trim()
    const mint=value('mint'),symbol=value('symbol'),coingecko=value('gecko'),target=el.dataset.target.trim()
    const conflict=el.querySelector('.weight[data-conflict]')
    if(conflict)invalid(conflict,targetConflict())
    const reject=(key,message)=>{
      if(key!=='weight')expandRule(el,true)
      invalid(el.querySelector('.'+key)||el.querySelector('.ruleTarget button'),message)
    }
    if(!symbol)reject('symbol',uiText('請填寫代幣代號'))
    if(!canonicalId(coingecko)&&(coingecko||!isXStock(mint)))reject('gecko',uiText('請填入有效的 CoinGecko ID'))
    if(!mint||/\s/.test(mint)||['__proto__','prototype','constructor','@native','portfolio'].includes(mint)||tokens[mint]||
      !choices.has(mint)&&!solKey(mint))reject('mint',uiText('代幣重複或 Mint 格式有誤'))
    if(addresses.includes(mint))reject('mint',t('這是你的錢包地址，請改填代幣地址。','这是你的钱包地址，请填写代币地址。','This is a wallet address. Enter the token address.'))
    if(target&&(!/^\d+(\.\d+)?$/.test(target)||+target>100))reject('weight',uiText('目標比重請填 0 到 100'))
    tokens[mint]={symbol,coingecko,...(target!==''?{target_pct:+target}:{})}
  }
  if(!Object.keys(tokens).length)invalid($('#basketSearch'),uiText('請加入至少一種代幣'))
  return tokens
}

export function editPortfolio({sheet,cfg,index,assets,save,targetConflict}){
  const current=cfg.solana.portfolios[index],{choices,search}=basketCatalog(assets)
  const placeholder=t('搜尋股票代號、公司或代幣','搜索股票代码、公司或代币',uiText('搜尋股票、代幣或發行商'))
  const copy=watchText()
  sheet(index<0?uiText('新增投資組合'):uiText('編輯投資組合'),
    field('basketName',uiText('組合名稱'),current?.name,uiText('例如，科技龍頭'))+
    `<div class="between" id="basketHeading"><b>Solana ${uiText('代幣')}</b>${button('appendRule',icon('plus',16)+uiText('手動新增代幣'))}</div>
    <div class="portfolioSearchBar">
      <div class="search">${icon('search',20)}
        <input type="search" id="basketSearch" ${off} aria-label="${placeholder}" placeholder="${placeholder}" enterkeyhint="search">
        <button type="button" id="clearBasketSearch" aria-label="${uiText('清除搜尋')}" hidden>${icon('searchClear',19)}</button>
      </div>${button('basketLess',uiText('收合'))}
    </div>
    <div id="basketResults"></div>
    <div class="between" id="basketEmpty" hidden>${hint(uiText('找不到符合的')+' Solana '+uiText('代幣'))}</div>
    ${button('basketMore','')}
    <div class="between ruleHeading"><b role="status">${copy.added} <span id="ruleCount"></span></b>
      <small>${uiText('目標')} % · ${optional()}</small></div>
    <div id="rules"></div>`+
    hint(uiText('目標比重可留空。移除成分只改變這個組合。匯出時會保留未修改的其他欄位。')),
    uiText('儲存組合'),()=>{
      const name=get('basketName')
      if(!name)invalid($('#basketName'),uiText('請輸入組合名稱'))
      return save(name,readRules(rows,choices,cfg.solana.addresses,targetConflict))
    },'walletForm basketForm')
  const rows=$('#rules'),fieldSearch=$('#basketSearch'),results=$('#basketResults')
  const clear=$('#clearBasketSearch'),more=$('#basketMore'),less=$('#basketLess')
  const body=$('.body'),tools=$('.portfolioSearchBar'),empty=$('#basketEmpty'),manual=$('#appendRule')
  for(const [mint,rule] of Object.entries(current?.tokens||{}))addRule(rows,{...rule,mint})

  const syncTargets=()=>syncRuleTargets(rows,cfg,current,targetConflict)
  syncTargets()

  // The form owns the draft. Searching and paging never replace typed inputs.
  function selection(){
    const selected=new Set([...rows.querySelectorAll('.mint')].map(el=>el.value.trim()))
    $('#ruleCount').textContent=rows.childElementCount
    for(const b of results.querySelectorAll('button')){
      const added=selected.has(b.value)
      if(b.getAttribute('aria-pressed')===String(added))continue
      b.setAttribute('aria-pressed',added)
      b.setAttribute('aria-disabled',added)
      const action=b.querySelector('.pickAction')
      action.innerHTML=icon(added?'check':'plus',20)
      action.setAttribute('aria-label',added?copy.added:copy.add)
    }
  }
  let matches,limit
  function render(reset=true){
    if(reset){
      // Leave room for existing positions until the user searches or browses.
      limit=!fieldSearch.value.trim()&&rows.childElementCount?0:4
      matches=search(fieldSearch.value)
    }
    clear.hidden=!fieldSearch.value
    less.hidden=limit<=4
    more.hidden=limit>=matches.length
    more.innerHTML=uiText(limit?'顯示更多':'選擇代幣')+icon('down',16)
    results.innerHTML=matches.slice(0,limit).map(basketResult).join('')
    empty.hidden=matches.length>0
    const heading=empty.hidden?$('#basketHeading'):empty
    if(manual.parentNode!==heading)heading.append(manual)
    selection()
    if(reset){
      // A phone keyboard can leave space for just the search and two results.
      const top=results.offsetTop-tools.offsetHeight
      const bottom=results.offsetTop+(empty.hidden?results:empty).offsetHeight
      body.scrollTop=fieldSearch.value&&bottom>body.clientHeight?top:Math.min(body.scrollTop,top)
    }
  }
  results.onclick=e=>{
    const b=e.target.closest('button')
    if(!b||b.getAttribute('aria-disabled')==='true')return
    clearError()
    addRule(rows,choices.get(b.value))
    syncTargets()
    selection()
  }
  fieldSearch.oninput=()=>render()
  fieldSearch.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)fieldSearch.blur()}
  clear.onclick=()=>{fieldSearch.value='';render();fieldSearch.focus()}
  more.onclick=()=>{limit+=20;render(false)}
  less.onclick=()=>render()
  manual.onclick=()=>{
    clearError()
    const row=addRule(rows)
    syncTargets()
    selection()
    row.querySelector('.symbol').focus()
    row.scrollIntoView({block:'nearest'})
  }
  rows.onclick=e=>{
    const drop=e.target.closest('.iconbtn')
    if(!drop)return
    clearError()
    drop.closest('.rule').remove()
    syncTargets()
    selection()
  }
  body.oninput=e=>{
    clearError()
    if(e.target.closest('.ruleInputs'))syncTargets()
    if(e.target.classList.contains('mint'))selection()
  }
  render()
}
