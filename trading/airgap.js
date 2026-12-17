import {SolSignRequest,SolSignature} from '@keystonehq/bc-ur-registry-sol'
import {UREncoder,URDecoder} from '@ngraveio/bc-ur'
import {Buffer} from 'buffer'

// OneKey's Solana AirGap uses the Keystone registry and signs serialized message bytes.
export function solRequest(data,path,xfp,type,uuid,publicKeyHex){
  const request=SolSignRequest.constructSOLRequest(Buffer.from(data),path,xfp,type,uuid,publicKeyHex,'Luma')
  return new UREncoder(request.toUR(),180).encodeWhole()
}
export function solSignature(text,uuid){
  if(!/^ur:sol-signature\/[a-z]{1,970}$/i.test(text))throw Error('UR')
  const ur=URDecoder.decode(text)
  const sig=SolSignature.fromCBOR(ur.cbor)
  if(sig.getRequestId()?.toString('hex')!==uuid.replaceAll('-','')||sig.getSignature()?.length!==64)throw Error('UR')
  return new Uint8Array(sig.getSignature())
}
