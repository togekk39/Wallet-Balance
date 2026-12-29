import {base58,getProgramDerivedAddress} from './vendor/protocol.js'

export const tokenSystem='11111111111111111111111111111111'
export const associated='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
export const compute='ComputeBudget111111111111111111111111111111'
export const u64=(data,offset)=>new DataView(data.buffer,data.byteOffset,data.byteLength).getBigUint64(offset,true)
export async function ata(owner,mint,program){
  const [id]=await getProgramDerivedAddress({programAddress:associated,seeds:[owner,program,mint].map(x=>base58.decode(x))})
  return id
}
