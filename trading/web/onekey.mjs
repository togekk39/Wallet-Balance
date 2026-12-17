// Only the HTTPS trading page runs inside the wallet. Never inject a provider into the APK.
import {WalletAdapter} from '../../app/src/main/assets/wallet-session.js'
import {SOL,coins,address} from '../../app/src/main/assets/trade-core.js'
import {base58,base64,bech32,sha256,ripemd160,secp256k1} from '../../app/src/main/assets/vendor/protocol.js'

const mainnet='solana:mainnet',sign='solana:signTransaction',message='solana:signMessage'
function requireGrant(ok,code='unsupported'){
  if(!ok)throw Object.assign(Error(code),{code})
}
function discover(scope,chain,registry){
  if(!scope.isSecureContext||scope.top!==scope||scope.location.protocol!=='https:')return {reason:'insecure'}
  const hub=scope.$onekey
  if(!hub)return {reason:'missing'}
  if(chain===SOL){
    const solana=hub.solana
    if(solana?.isOneKey!==true)return {reason:'network'}
    // OneKey registers Aptos and Solana under the same name, plus other wallet
    // aliases. Only count usable, mainnet Solana Wallet Standard entries.
    const matches=registry.get().filter(w=>{
      if(w?.name!=='OneKey'||!Array.isArray(w.chains)||!w.chains.includes(mainnet))return false
      const f=w.features
      return typeof f?.['standard:connect']?.connect==='function'&&
        typeof f['standard:events']?.on==='function'&&typeof f[sign]?.signTransaction==='function'
    })
    if(!matches.length)return {reason:'network'}
    if(matches.length!==1)return {reason:'conflict'}
    const wallet=matches[0],binding=wallet.features['onekey:']
    if(binding!==undefined&&binding?.onekey!==solana)return {reason:'conflict'}
    return {wallet}
  }else if(coins.some(c=>c.chain===chain)){
    const p=hub.cosmos
    if(p?.isOneKey===true&&['enable','getKey','signDirect','on'].every(k=>typeof p[k]==='function'))return {wallet:p}
  }
  return {reason:'network'}
}

class DirectWallet extends WalletAdapter {
  constructor(chain,find){
    super(chain,'OneKey')
    this.find=find
    this.provider=find()
    this.cleanup=[]
  }
  isAvailable(){return !!this.provider&&this.provider===this.find()}
  pending(){requireGrant(this.manager.pending===this&&this.isAvailable(),'changed')}
  changed(){
    this.listeners.get('changed')?.()
    throw Error('changed')
  }
  valid(){
    super.valid()
    if(!this.isAvailable())this.changed()
  }
  async disconnect(){
    for(const remove of this.cleanup.splice(0))remove()
    // OneKey revokes the whole website. Keep the other IBC or Solana grants alive.
    if(this.authorized&&!this.manager.sessions.size&&!this.manager.pending){
      if(this.chain===SOL)await this.provider.features['standard:disconnect']?.disconnect()
      else await this.provider.disconnect?.()
    }
  }
}

class Solana extends DirectWallet {
  async connect(){
    const wallet=this.provider
    const {accounts}=await wallet.features['standard:connect'].connect()
    this.pending()
    const a=accounts?.[0]
    requireGrant(a?.chains.includes(mainnet)&&a.features.includes(sign)&&a.publicKey?.length===32&&
      base58.encode(a.publicKey)===a.address&&wallet.accounts.includes(a))
    this.key=a
    this.account=a.address
    this.authorized=true
    this.methods=['solana_signTransaction']
    if(a.features.includes(message)&&wallet.features[message]?.signMessage)this.methods.push('solana_signMessage')
    this.cleanup.push(wallet.features['standard:events'].on('change',()=>{
      this.listeners.get('changed')?.()
    }))
    // OneKey can notify accountChanged before synchronizing the Standard account.
    const source=wallet.features['onekey:']?.onekey
    if(typeof source?.on==='function'&&typeof source.removeListener==='function'){
      const changed=()=>this.listeners.get('changed')?.()
      source.on('accountChanged',changed)
      this.cleanup.push(()=>source.removeListener('accountChanged',changed))
    }
  }
  valid(){
    super.valid()
    if(!this.provider.accounts.includes(this.key)||this.key.address!==this.account||
      !this.key.chains.includes(mainnet)||!this.key.features.includes(sign))this.changed()
  }
  async invoke(method,params){
    const f=this.provider.features
    if(method==='solana_signMessage'){
      const replies=await f[message].signMessage({account:this.key,message:base58.decode(params.message)})
      requireGrant(replies.length===1&&replies[0].signature?.length===64&&
        base58.encode(replies[0].signedMessage)===params.message)
      return {signature:base58.encode(replies[0].signature)}
    }
    requireGrant(method==='solana_signTransaction')
    const replies=await f[sign].signTransaction({account:this.key,chain:mainnet,transaction:base64.decode(params.transaction)})
    requireGrant(replies.length===1&&replies[0].signedTransaction?.length<=1232)
    // Jupiter verifies the exact transaction message and Ed25519 signature before execution.
    return {transaction:base64.encode(replies[0].signedTransaction)}
  }
}

class Cosmos extends DirectWallet {
  async keyInfo(){
    const key=await this.provider.getKey(this.chain)
    const prefix=coins.find(c=>c.chain===this.chain).prefix
    // OneKey's _getKeyFromAccount also spells this "secp251k1". Never trust that label alone.
    const pub=key?.pubKey
    requireGrant(!key?.isNanoLedger&&['secp256k1','secp251k1'].includes(key?.algo)&&
      pub instanceof Uint8Array&&pub.length===33&&address(key.bech32Address,prefix))
    secp256k1.ProjectivePoint.fromHex(pub).assertValidity()
    const owner=bech32.encode(prefix,bech32.toWords(ripemd160(sha256(pub))))
    requireGrant(owner===key.bech32Address)
    return {address:owner,algo:'secp256k1',pubkey:base64.encode(pub)}
  }
  async connect(){
    const p=this.provider
    requireGrant(await p.enable(this.chain)!==false,'rejected')
    this.pending()
    this.key=await this.keyInfo()
    this.pending()
    this.account=this.key.address
    this.methods=['cosmos_getAccounts','cosmos_signDirect']
    this.authorized=true
    for(const event of ['keplr_keystorechange','disconnect']){
      const notify=()=>this.listeners.get('changed')?.()
      p.on(event,notify)
      this.cleanup.push(()=>p.removeListener?.(event,notify))
    }
  }
  async verify(){
    let now
    try{now=await this.keyInfo()}catch{this.changed()}
    this.valid()
    if(now.pubkey!==this.key.pubkey||now.address!==this.account)this.changed()
  }
  async invoke(method,{signerAddress,signDoc}){
    await this.verify()
    if(method==='cosmos_getAccounts')return [{...this.key}]
    requireGrant(method==='cosmos_signDirect'&&this.account===signerAddress&&signDoc.chainId===this.chain)
    const doc={...signDoc,bodyBytes:base64.decode(signDoc.bodyBytes),authInfoBytes:base64.decode(signDoc.authInfoBytes)}
    const {signed,signature}=await this.provider.signDirect(this.chain,this.account,doc,
      {preferNoSetFee:true,preferNoSetMemo:true},{typeLongToString:true})
    await this.verify()
    // Keep the signed values exactly as returned for prepareCosmos to compare, including fees.
    return {signature,signed:{chainId:signed.chainId,accountNumber:String(signed.accountNumber),
      bodyBytes:base64.encode(signed.bodyBytes),authInfoBytes:base64.encode(signed.authInfoBytes)}}
  }
}
export function oneKey(scope,registry){
  const find=chain=>discover(scope,chain,registry)
  return {
    options(chain){
      const {wallet,reason}=find(chain)
      return wallet?{onekey:'provider'}:{onekey:'unavailable',reason}
    },
    create:chain=>new (chain===SOL?Solana:Cosmos)(chain,()=>find(chain).wallet)
  }
}
