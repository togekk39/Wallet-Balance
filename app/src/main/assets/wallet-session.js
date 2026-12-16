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
  const account=ns?.accounts.find(a=>a.startsWith(id+':'))?.slice(id.length+1)
  check(account&&(chain===SOL?solKey(account):address(account,coins.find(c=>c.chain===chain)?.prefix)),
    t('錢包未授權此主網帳戶。','No account approved for this mainnet.'))
  return {account,methods:ns.methods}
}
async function init(project){
  const {SignClient}=await import('./vendor/walletconnect.js')
  return SignClient.init({
    projectId:project,relayUrl:'wss://relay.walletconnect.org',
    // Do not let the SDK's global Core cache revive keys after logout.
    storage:volatileStore(),customStoragePrefix:'luma-'+hex.encode(crypto.getRandomValues(new Uint8Array(16))),
    telemetryEnabled:false,logger:'silent',
    metadata:{name:'Luma',description:'Luma · Android',url:'https://github.com/togekk39/Wallet-Balance',
      icons:['https://github.com/togekk39.png']}
  })
}
const disconnected={code:6000,message:'User disconnected'}
export class Wallets {
  constructor(onChange,create=init){
    this.sessions=new Map()
    this.onChange=onChange
    this.create=create
  }
  async open(project,chain,show){
    check(/^[0-9a-f]{32}$/.test(project),t('請先設定 Reown Project ID。','Set the Reown Project ID first.'))
    check(!this.pending&&!this.sessions.has(chain))
    const attempt=this.pending={}
    try{
      if(!this.client||this.project!==project){
        check(!this.sessions.size)
        const client=await this.create(project)
        if(this.pending!==attempt){await client.core.relayer.transportClose();return}
        this.project=project
        this.client=client
        for(const event of ['session_delete','session_expire','session_update','session_event']){
          client.on(event,data=>{
            if(this.client!==client)return
            if(event==='session_event'&&!['accountsChanged','chainChanged'].includes(data.params?.event?.name))return
            for(const [k,v] of this.sessions){
              if(data.topic===v.topic)this.drop(k)
            }
          })
        }
      }
      const client=this.client
      const namespace=chain===SOL?'solana':'cosmos'
      const chains=[walletChain(chain)]
      const methods=chain===SOL?['solana_signTransaction']:['cosmos_getAccounts','cosmos_signDirect']
      const {uri,approval}=await client.connect({
        optionalNamespaces:{[namespace]:{chains,methods:chain===SOL?[...methods,'solana_signMessage']:methods,events:[]}}
      })
      const approved=approval()
      if(this.pending===attempt&&uri)show(uri)
      const session=await approved
      try{
        if(this.pending!==attempt)return await client.disconnect({topic:session.topic,reason:disconnected})
        const {account,methods:allowed}=permissions(session,chain)
        check(methods.every(m=>allowed.includes(m)))
        const wallet={account,chain,topic:session.topic,methods:allowed,
          valid:()=>{
            check(this.sessions.get(chain)===wallet&&Date.now()<session.expiry*1000&&
              permissions(client.session.get(session.topic),chain).account===account,
              t('錢包授權已變更，請重新連線。','Wallet session changed. Reconnect.'))
          },
          request:async(method,params)=>{
            wallet.valid()
            check(allowed.includes(method),t('錢包未授權此簽署方式。','Signing method unavailable.'))
            const response=await client.request({topic:session.topic,chainId:walletChain(chain),request:{method,params}})
            wallet.valid()
            return response
          }
        }
        this.sessions.set(chain,wallet)
        return wallet
      }catch(e){
        await client.disconnect({topic:session.topic,reason:disconnected}).catch(()=>{})
        throw e
      }
    }finally{
      if(this.pending===attempt)this.pending=null
      this.closeIdle()
    }
  }
  closeIdle(){
    if(!this.client||this.pending||this.sessions.size)return
    const client=this.client
    this.client=null
    const wait=this.closing
    this.closing=null
    // Revoke locally at once, let the SDK send session_delete before closing the transport.
    Promise.resolve(wait).then(()=>client.core?.relayer.transportClose()).catch(()=>{})
  }
  abort(){this.pending=null;this.closeIdle()}
  drop(chain){
    const session=this.sessions.get(chain)
    if(!session)return
    this.sessions.delete(chain)
    this.onChange(chain)
    const sent=this.client.disconnect({topic:session.topic,reason:disconnected}).catch(()=>{})
    this.closing=Promise.all([this.closing,sent])
    this.closeIdle()
  }
  disconnect(){
    this.abort()
    for(const key of this.sessions.keys())this.drop(key)
  }
}
