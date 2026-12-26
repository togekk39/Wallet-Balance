import {SOL,coins,check,address,solKey,t} from './trade-core.js'
import {base58,base64,getTransactionDecoder} from './vendor/protocol.js'

export const unsupported=()=>t('錢包未授權此主網的必要簽署方式。','Wallet did not grant signing for this mainnet.')
export const unavailable=()=>t('無法開啟所選錢包，請重新偵測並核對簽署憑證。','Wallet unavailable. Check again and verify its signing certificate.')
const changed=()=>t('錢包授權已變更，請重新連線。','Wallet session changed. Reconnect.')
const error=code=>Object.assign(Error(code),{code})
export function walletError(e){
  const code=e?.code||e?.message
  if([4001,5000,5001,5002,5003,'rejected'].includes(code))return t('已在錢包拒絕或取消。','Request rejected or cancelled in wallet.')
  if(['timeout',408].includes(code))return t('等待錢包逾時，請重新嘗試。','Wallet timed out. Try again.')
  if(code==='cancel')return t('已取消。','Cancelled.')
  if(code==='changed')return changed()
  if(code==='wallet-unavailable')return unavailable()
  if([5100,5101,5102,5103,5104,4200,-32601,'unsupported'].includes(code))return unsupported()
  return t('無法完成錢包請求，請檢查連線與主網權限。','Wallet request failed. Check the connection and mainnet permissions.')
}
export class WalletAdapter {
  constructor(chain,name){
    this.chain=chain
    this.name=name
    this.listeners=new Map()
    this.methods=[]
  }
  isAvailable(){return true}
  async connect(){throw error('unsupported')}
  async disconnect(){}
  getAccount(){return this.account}
  getCapabilities(){return [...this.methods]}
  signTransaction(transaction){return this.request('solana_signTransaction',{transaction})}
  signMessage(message){return this.request('solana_signMessage',{pubkey:this.account,message})}
  onAccountChanged(fn){this.listeners.set('changed',fn)}
  onDisconnect(fn){this.listeners.set('disconnect',fn)}
  valid(){check(this.manager?.sessions.get(this.chain)===this,changed())}
  async request(method,params){
    this.valid()
    check(!this.cancelRequest&&this.methods.includes(method),unsupported())
    let timer
    const deadline=Date.now()+120000
    const stop=new Promise((_,reject)=>{
      this.cancelRequest=()=>reject(error('changed'))
      timer=setTimeout(()=>reject(error('timeout')),120000)
    })
    try{
      const result=await Promise.race([this.invoke(method,params),stop])
      if(Date.now()>=deadline)throw error('timeout')
      this.valid()
      return result
    }catch(e){
      if(['timeout','changed','unsupported'].includes(e.code||e.message))this.listeners.get('disconnect')?.()
      const rejected=[4001,5000,5001,5002,5003,'rejected','cancel'].includes(e.code||e.message)
      throw Object.assign(Error(walletError(e)),{rejected})
    }finally{clearTimeout(timer);this.cancelRequest=null}
  }
}

const transaction='solana_signTransaction',message='solana_signMessage'
export const salmonPackages=Object.freeze({
  salmon:'io.salmonwallet.app',
  salmonTest:'io.github.togekk39.salmonwallet.mwatest',
  salmonCommunity:'io.github.togekk39.salmonwallet'
})
export const hotWallets=Object.freeze({
  salmon:'Salmon Wallet',salmonTest:'Salmon Wallet · MWA Test',
  salmonCommunity:'Salmon Wallet · Community',gem:'Gem Wallet'
})
// Only offer a side build that Android detected. Never substitute it for another app.
export function salmonEditions(options){
  const installed=Object.keys(salmonPackages).filter(k=>options[k]&&options[k]!=='missing')
  return installed.length?installed:['salmon']
}
export const walletRoute=(kind,options,chain)=>Object.hasOwn(hotWallets,kind)&&
  chain===SOL&&options?.[kind]==='mwa'

export class SolanaMobileWalletAdapter extends WalletAdapter {
  constructor(kind,options,call){
    super(SOL,hotWallets[kind])
    Object.assign(this,{kind,options,call})
  }
  isAvailable(){return walletRoute(this.kind,this.options,this.chain)}
  async native(method,data){
    const result=JSON.parse(await this.call('mwa',JSON.stringify({wallet:this.kind,method,data,account:this.key})))
    const chain=method==='probe'?'solana:devnet':'solana:mainnet'
    if(result.chain!==chain||this.key&&result.account!==this.key)throw error('changed')
    return result
  }
  async probe(){
    check(this.kind==='salmonTest'&&!this.key,unsupported())
    const grant=await this.native('probe')
    const address=base58.encode(base64.decode(grant.account))
    check(solKey(address)&&address!=='1'.repeat(32),unsupported())
    return address
  }
  async connect(){
    const grant=await this.native('connect')
    this.key=grant.account
    this.account=base58.encode(base64.decode(this.key))
    if(!solKey(this.account)||!grant.versions?.some(x=>x===0||x==='legacy'))throw error('unsupported')
    this.versions=grant.versions
    this.methods=grant.messages?[transaction,message]:[transaction]
  }
  async disconnect(){await this.call('mwaClear')}
  async invoke(method,params){
    if(method===message){
      const reply=await this.native('message',base64.encode(base58.decode(params.message)))
      return {signature:base58.encode(base64.decode(reply.signature))}
    }
    const tx=getTransactionDecoder().decode(base64.decode(params.transaction))
    if(!this.versions.includes(tx.messageBytes[0]&128?0:'legacy'))throw error('unsupported')
    const reply=await this.native('transaction',params.transaction)
    return {transaction:reply.transaction}
  }
}

export class Wallets {
  constructor(onChange,timeout=120000){
    this.sessions=new Map()
    Object.assign(this,{onChange,timeout})
  }
  async connect(adapter,{probe=false}={}){
    const {chain}=adapter
    check(!this.pending&&!this.sessions.has(chain)&&adapter.isAvailable(),unsupported())
    adapter.manager=this
    this.pending=adapter
    const deadline=Date.now()+this.timeout
    let timer
    const stopped=new Promise((_,reject)=>{
      adapter.cancel=()=>reject(error('cancel'))
      timer=setTimeout(()=>reject(error('timeout')),this.timeout)
    })
    try{
      const result=await Promise.race([probe?adapter.probe():adapter.connect(),stopped])
      if(Date.now()>=deadline)throw error('timeout')
      // An address from the Devnet check never becomes a tradeable session.
      if(probe){
        check(this.pending===adapter,unsupported())
        return result
      }
      const owner=adapter.getAccount()
      const network=coins.find(coin=>coin.chain===chain)
      check(this.pending===adapter&&(chain===SOL?solKey(owner):network&&address(owner,network.prefix)),unsupported())
      const methods=chain===SOL?[transaction]:['cosmos_getAccounts','cosmos_signDirect']
      check(methods.every(m=>adapter.methods.includes(m)),unsupported())
      const lost=()=>{if(this.sessions.get(chain)===adapter)this.drop(chain)}
      adapter.onAccountChanged(lost)
      adapter.onDisconnect(lost)
      this.sessions.set(chain,adapter)
      adapter.valid()
      return adapter
    }finally{
      clearTimeout(timer)
      if(this.pending===adapter){
        this.pending=null
        if(this.sessions.get(chain)!==adapter)this.release(adapter)
      }
    }
  }
  release(adapter){
    adapter.cancelRequest?.()
    adapter.disconnect().catch(()=>{})
  }
  abort(){
    const pending=this.pending
    this.pending=null
    if(pending){pending.cancel();this.release(pending)}
  }
  drop(chain){
    const session=this.sessions.get(chain)
    if(!session)return
    this.sessions.delete(chain)
    this.release(session)
    this.onChange(chain)
  }
  disconnect(){
    this.abort()
    for(const key of this.sessions.keys())this.drop(key)
  }
}
