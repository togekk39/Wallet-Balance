import {check,integer,raw,solKey,t,units} from './trade-core.js'
import {weights} from './basket.js'
import {basketAsset,positionKey} from './basket-assets.js'

const max=(1n<<64n)-1n
// Persist only the user's intent. In particular a rebalance valuation can be
// for the entire holding, and must never be converted into a sell instruction.
function asset({id,symbol,stock,manualTicker}){
  check(typeof symbol==='string'&&symbol.length>0&&symbol.length<=64)
  const a=basketAsset({id,symbol,stock:!!stock,manualTicker})
  return {id,symbol:a.symbol,stock:!!a.stock,...(a.manualTicker?{manualTicker:a.manualTicker}:{})}
}
function intent({account,name,mode,bps,rows,amount,minimum,targets}){
  check(solKey(account)&&typeof name==='string'&&name.length<=256)
  const base={account,name,mode,bps:integer(bps,1,500)}
  weights(rows)
  if(mode==='invest'){
    check(rows.length===1&&!rows[0].others)
    return {...base,rows:[{asset:asset(rows[0].asset),weight:'100'}],amount:units(raw(amount,6,max),6),
      ...(minimum?{minimum:String(raw(minimum,0,max))}:{})}
  }
  check(mode==='rebalance'&&Array.isArray(targets)&&targets.length&&targets.length<=rows.length)
  const positions=rows.map(r=>({asset:asset(r.asset),weight:r.weight,...(r.others?{others:r.others.map(asset)}:{})}))
  check(targets.every(key=>positions.some(r=>positionKey(r.asset)===key)))
  return {...base,rows:positions,targets:[...new Set(targets)]}
}

export function skippedIntents(wallet,draft,items){
  const {name,mode,bps,rows}=draft
  const base={account:wallet.account,name,mode,bps}
  check(items.length>0)
  if(mode==='rebalance')return [intent({...base,rows,targets:items.map(l=>positionKey(l.asset))})]
  return items.map(l=>{
    check(l.side==='buy'&&l.amount>0n)
    const minimum=l.previewMinimum // Display only. The next quote sets its own minimum.
    return intent({...base,rows:[{asset:l.asset,weight:'100'}],amount:units(l.amount,6),minimum:minimum?String(minimum):undefined})
  })
}

const key=({account,name,mode,bps,rows,amount})=>JSON.stringify([account,name,mode,bps,rows,amount])
// Refreshing a previously unquoted order can append its first minimum after
// the storage metadata. Compare the fields in a stable order across reloads.
export function sameSkippedOrder(a,b){
  return a.id===b.id&&a.created===b.created&&key(a)===key(b)&&a.minimum===b.minimum&&
    JSON.stringify(a.targets)===JSON.stringify(b.targets)
}
const storageError=()=>Error(t('無法讀寫待重試清單，請重新開啟清單並檢查裝置空間。',
  'Could not access skipped orders. Reopen the list and check device storage.'))
export class SkippedOrders {
  constructor(call){this.call=call}
  async read(){
    try{
      const text=await this.call('skippedOrders','')
      if(text==='')return {revision:0,entries:[]}
      const {revision,entries}=JSON.parse(text)
      check(Number.isSafeInteger(revision)&&revision>=0&&entries.length<=40)
      const seen=new Set()
      return {revision,entries:entries.map(row=>{
        const {id,created,locked}=row
        check(typeof id==='string'&&/^\d+-\d+$/.test(id)&&!seen.has(id)&&Number.isSafeInteger(created)&&typeof locked==='boolean')
        seen.add(id)
        return {...intent(row),id,created,locked}
      })}
    }catch{throw storageError()}
  }
  async list(account){
    return (await this.read()).entries.filter(row=>row.account===account)
  }
  async update(edit){
    const data=await this.read()
    data.revision++
    const result=edit(data.entries,data.revision)
    check(data.entries.length<=40,t('待重試清單已滿，請先移除不用的項目。','Skipped orders full. Remove unused entries first.'))
    try{check(await this.call('skippedOrders',JSON.stringify(data))==='ok')}
    catch{throw storageError()}
    return result
  }
  save(items){
    return this.update((entries,revision)=>{
      return items.map((item,i)=>{
        const row=intent(item)
        const existing=entries.find(e=>key(e)===key(row))
        if(existing){
          check(!existing.locked,t('先前的交易狀態未明，請核對錢包。','Previous order unresolved. Check the wallet.'))
          if(row.targets)existing.targets=[...new Set([...existing.targets,...row.targets])]
          if(row.minimum)existing.minimum=row.minimum
          return existing
        }
        const saved={...row,id:revision+'-'+i,created:Date.now(),locked:false}
        entries.unshift(saved)
        return saved
      })
    })
  }
  // Claim the exact version before dispatch. A crash or ambiguous response
  // leaves it blocked across restarts until the user checks their wallet.
  change(entry,action){
    return this.update(entries=>{
      const index=entries.findIndex(e=>e.id===entry.id&&e.account===entry.account)
      const row=entries[index]
      check(row&&sameSkippedOrder(row,entry),
        t('清單已變更，請重新核對。','List changed. Review again.'))
      if(action==='remove'){
        check(row.locked===entry.locked)
        entries.splice(index,1)
      }else if(action==='lock'){
        check(!row.locked)
        row.locked=true
      }else{
        check(row.locked)
        if(action==='confirmed')entries.splice(index,1)
        else {check(action==='unlock');row.locked=false}
      }
    })
  }
}
