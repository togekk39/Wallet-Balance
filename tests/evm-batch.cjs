// Mock a Multicall3 Result[] with per-contract raw balances or empty results.
module.exports = function batchReply(contracts,outcome=()=>0){
  const hex=n=>BigInt(n).toString(16).padStart(64,'0')
  const offsets=[],records=[]
  let offset=32*contracts.length
  for(const id of contracts){
    offsets.push(hex(offset))
    const value=outcome(id)
    const data=value==null?'':hex(value)
    const record=hex(1)+hex(64)+hex(data.length/2)+data
    records.push(record)
    offset+=record.length/2
  }
  return {id:1,result:'0x'+hex(32)+hex(contracts.length)+offsets.join('')+records.join('')}
}
