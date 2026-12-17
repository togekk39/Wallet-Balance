import {SOL,walletChain,coins,check,address,solKey,t} from './trade-core.js'
import {hex} from './vendor/protocol.js'

// WalletConnect pairing keys, account approvals and the session never enter the portfolio vault.
function volatileStore(){
  const items=new Map()
  return {
    getKeys:async()=>[...items.keys()],getEntries:async()=>[...items.entries()],
    getItem:async k=>items.get(k),setItem:async(k,v)=>{items.set(k,v)},
    removeItem:async k=>{items.delete(k)}
  }
}
export function permissions(session,chain){
  const id=walletChain(chain),key=id.split(':')[0]
  const ns=session.namespaces[id]||session.namespaces[key]
  const account=ns?.accounts?.find(a=>typeof a==='string'&&a.startsWith(id+':'))?.slice(id.length+1)
  check((!ns?.chains||ns.chains.includes(id))&&account&&(chain===SOL?solKey(account):address(account,coins.find(c=>c.chain===chain)?.prefix)),
    t('錢包未授權此主網帳戶。','No account approved for this mainnet.'))
  return {account,methods:Array.isArray(ns.methods)?ns.methods:[]}
}
async function init(project){
  const {SignClient}=await import('./vendor/walletconnect.js')
  return SignClient.init({
    projectId:project,relayUrl:'wss://relay.walletconnect.org',
    // Do not let the SDK's global Core cache revive keys after logout.
    storage:volatileStore(),customStoragePrefix:'luma-'+hex.encode(crypto.getRandomValues(new Uint8Array(16))),
    telemetryEnabled:false,logger:'silent',
    metadata:{name:'Luma',description:'Luma · Android',url:'https://appassets.androidplatform.net',
      icons:['https://github.com/togekk39.png']}
  })
}
const disconnected={code:6000,message:'User disconnected'}

export const unsupported=()=>t('錢包未授權此主網的必要簽署方式，請改用相容錢包。','Wallet did not grant signing for this mainnet. Choose a compatible wallet.')
export const unavailable=()=>t('無法開啟錢包，請檢查是否已安裝官方版本。','Wallet unavailable. Check the official app is installed.')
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
      if(['timeout','changed'].includes(e.code||e.message))this.listeners.get('disconnect')?.()
      throw Error(walletError(e))
    }finally{clearTimeout(timer);this.cancelRequest=null}
  }
}

const direct=['cosmos_getAccounts','cosmos_signDirect']
export const hotWallets=Object.freeze({gem:'Gem Wallet',onekey:'OneKey'})
export function walletRoute(kind,options){
  const route=options?.[kind]
  if(!Object.hasOwn(hotWallets,kind))return false
  return route===kind||kind==='onekey'&&route==='onekeyAppLink'
}
export class WalletConnectAdapter extends WalletAdapter {
  constructor(project,chain,show,{kind='wc',call}={}){
    super(chain,hotWallets[kind]||'WalletConnect')
    Object.assign(this,{project,show,kind,call})
    this.required=chain===SOL?['solana_signTransaction']:direct
  }
  isAvailable(){return /^[0-9a-f]{32}$/.test(this.project)}
  async connect(){
    const {chain,kind,manager}=this
    const client=this.client=await manager.relay(this)
    if(manager.pending!==this)throw error('cancel')
    const namespace=chain===SOL?'solana':'cosmos'
    const methods=chain===SOL?[...this.required,'solana_signMessage']:this.required
    // Gem Android advertises no Solana events. We still invalidate any event the wallet emits.
    const events=kind==='gem'&&chain===SOL?[]:['accountsChanged','chainChanged']
    const {uri,approval}=await client.connect({
      optionalNamespaces:{[namespace]:{chains:[walletChain(chain)],methods,events}}
    })
    this.pairing=uri?.split('@')[0].slice(3)
    const result=approval().then(session=>{
      if(manager.pending!==this){
        client.disconnect({topic:session.topic,reason:disconnected}).catch(()=>{})
        throw error('cancel')
      }
      this.topic=session.topic
      return session
    })
    if(manager.pending!==this||!uri){result.catch(()=>{});throw error('cancel')}
    const [session]=await Promise.all([result,this.show(uri)])
    if(!session.topic||!(session.expiry*1000>Date.now()))throw error('timeout')
    let grant
    try{grant=permissions(session,chain)}catch{throw error('unsupported')}
    if(!this.required.every(m=>grant.methods.includes(m)))throw error('unsupported')
    this.account=grant.account
    this.allowed=methods.filter(method=>grant.methods.includes(method))
    this.methods=[...this.allowed]
    const name=session.peer?.metadata?.name
    if(kind==='wc'&&typeof name==='string')this.name=name.slice(0,48).replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,'')||this.name
  }
  valid(){
    super.valid()
    try{
      const session=this.client.session.get(this.topic),grant=permissions(session,this.chain)
      check(session.expiry*1000>Date.now()&&grant.account===this.account&&this.allowed.every(m=>grant.methods.includes(m)))
    }catch{
      this.listeners.get('changed')?.()
      throw Error(changed())
    }
  }
  async invoke(method,params){
    const {kind,chain}=this
    if(!this.allowed.includes(method))throw error('unsupported')
    const pending=this.client.request({topic:this.topic,chainId:walletChain(chain),request:{method,params}})
    if(this.call&&Object.hasOwn(hotWallets,kind)&&method!=='cosmos_getAccounts')
      this.call('walletFocus',kind).catch(()=>{})
    const response=await pending
    // Reown may deliver the Gem Android JSON result as a string or an object.
    // Only accept a signature envelope. Jupiter independently verifies the exact bytes.
    if(kind==='gem'&&chain===SOL){
      if(typeof response==='string'&&response.length>4096)throw error('unsupported')
      const result=typeof response==='string'?JSON.parse(response):response
      if(!result||typeof result!=='object'||Array.isArray(result)||
        !(typeof result.signature==='string'||method==='solana_signTransaction'&&
          (typeof result.transaction==='string'||typeof result.signedTransaction==='string')))throw error('unsupported')
      return result
    }
    return response
  }
  async disconnect(){
    if(this.topic)await this.client.disconnect({topic:this.topic,reason:disconnected}).catch(()=>{})
    if(this.pairing)await this.client?.core?.pairing?.disconnect({topic:this.pairing}).catch(()=>{})
  }
}
export class OneKeyWalletConnectAdapter extends WalletConnectAdapter {
  constructor(project,show,call,chain=SOL){super(project,chain,show,{kind:'onekey',call})}
}
export class GemWalletConnectAdapter extends WalletConnectAdapter {
  constructor(project,show,call,chain=SOL){super(project,chain,show,{kind:'gem',call})}
}

export class Wallets {
  constructor(onChange,create=init,timeout=120000){
    this.sessions=new Map()
    Object.assign(this,{onChange,create,timeout})
  }
  async relay(adapter){
    if(this.client&&this.project===adapter.project)return this.client
    check(!this.client)
    const client=await this.create(adapter.project)
    if(this.pending!==adapter){
      await client.core?.relayer.transportClose()
      throw error('cancel')
    }
    this.client=client
    this.project=adapter.project
    for(const event of ['session_delete','session_expire','session_update','session_event']){
      client.on(event,data=>{
        if(this.client!==client)return
        if(event==='session_event'&&!['accountsChanged','chainChanged'].includes(data.params?.event?.name))return
        for(const v of this.sessions.values())if(v.topic&&v.topic===data.topic)
          v.listeners.get(['session_update','session_event'].includes(event)?'changed':'disconnect')?.()
      })
    }
    return client
  }
  async open(project,chain,show){return this.connect(new WalletConnectAdapter(project,chain,show))}
  async connect(adapter){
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
      await Promise.race([adapter.connect(),stopped])
      if(Date.now()>=deadline)throw error('timeout')
      check(this.pending===adapter&&adapter.getAccount())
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
    const closing=adapter.disconnect().catch(()=>{})
    if(!adapter.client)return
    this.closing=Promise.all([this.closing,closing])
    if(this.pending||[...this.sessions.values()].some(w=>w.client===this.client))return
    const client=this.client
    this.client=null
    this.closing.then(()=>client?.core?.relayer.transportClose()).catch(()=>{})
    this.closing=null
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
