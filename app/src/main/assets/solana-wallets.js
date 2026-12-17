import {WalletAdapter} from './wallet-session.js'
import {SOL,solKey,textBytes} from './trade-core.js'
import {base58,base64,hex,ed25519,getTransactionDecoder} from './vendor/protocol.js'

const transaction='solana_signTransaction',message='solana_signMessage'

export class SolanaMobileWalletAdapter extends WalletAdapter {
  constructor(app,call){
    super(SOL,app?.name||'Solana Mobile')
    this.pkg=app?.pkg
    this.call=call
  }
  isAvailable(){return !!this.pkg}
  async native(method,data){
    const result=JSON.parse(await this.call('mwa',JSON.stringify({pkg:this.pkg,method,data,account:this.key})))
    if(result.chain!=='solana:mainnet'||this.key&&result.account!==this.key)throw Error('changed')
    return result
  }
  async connect(){
    const grant=await this.native('connect')
    this.key=grant.account
    this.account=base58.encode(base64.decode(this.key))
    if(!solKey(this.account)||!grant.versions?.some(x=>x===0||x==='legacy'))throw Error('unsupported')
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
    if(!this.versions.includes(tx.messageBytes[0]&128?0:'legacy'))throw Error('unsupported')
    const reply=await this.native('transaction',params.transaction)
    return {transaction:reply.transaction}
  }
}

// A public address alone never creates a signing session. Prove control with a
// fresh, human-readable, non-transaction challenge on the hardware device.
export class AirGapAdapter extends WalletAdapter {
  constructor({account,xfp,path},scan){
    super(SOL,'AirGap QR')
    Object.assign(this,{account,xfp,path,scan})
    this.methods=[transaction,message]
  }
  isAvailable(){
    return solKey(this.account)&&/^[a-fA-F0-9]{8}$/.test(this.xfp)&&
      /^m\/44'\/501'\/\d{1,9}'(?:\/\d{1,9}')?$/.test(this.path)
  }
  async connect(){
    const challenge='Luma · Solana Mainnet\nVerify address '+this.account+'\nNonce '+crypto.randomUUID()+'\nNo transaction or spending permission.'
    await this.proof(textBytes(challenge),2,challenge)
  }
  async proof(bytes,type,challenge){
    const {solRequest,solSignature}=await import('./vendor/airgap.js')
    if(this.closed)throw Error('cancel')
    const key=base58.decode(this.account),uuid=crypto.randomUUID()
    const frames=solRequest(bytes,this.path,this.xfp,type,uuid,hex.encode(key))
    const text=await this.scan(frames,challenge)
    const sig=solSignature(text,uuid)
    if(this.closed||!ed25519.verify(sig,bytes,key))throw Error('changed')
    return {signature:base58.encode(sig)}
  }
  async invoke(method,params){
    return method===message?this.proof(base58.decode(params.message),2):
      this.proof(getTransactionDecoder().decode(base64.decode(params.transaction)).messageBytes,1)
  }
  async disconnect(){this.closed=true}
}
