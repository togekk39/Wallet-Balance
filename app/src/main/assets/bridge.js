// Avoid matching late replies from the previous document after switching languages.
let serial = Math.floor(Math.random()*0x40000000)
const open = new Map()
window.receive = (id, ok, encoded, status=0, retryAfterMs=0, transport) => {
  const pending = open.get(id)
  if (!pending) return
  open.delete(id)
  // Transport is supplied by Android separately from the untrusted RPC body.
  // Keep it bound to this request even if a different chain finishes first.
  if(pending.trace&&transport){
    pending.trace.via=transport.via
    pending.trace.issue=transport.issue
  }
  const bin = atob(encoded), data = new Uint8Array(bin.length)
  for (let i=0; i<bin.length; i++) data[i] = bin.charCodeAt(i)
  const result = new TextDecoder('utf-8', {ignoreBOM:true}).decode(data)
  if (ok) pending.resolve(result)
  else pending.reject(Object.assign(new Error(result), {status,retryAfterMs}))
}
export function call(operation, value='', trace) {
  return new Promise((resolve,reject) => {
    const id = ++serial
    open.set(id, {resolve,reject,trace})
    window.Luma.post(id, operation, value)
  })
}
