import {call} from './bridge.js'
import {runQuoteUpdate} from './quote-update.js'
import {stockStream,indexStream} from './stock-stream.js'

// This WebView belongs to the service. It never receives wallet data and
// must not use document visibility, screen navigation or throttled timers.
async function start(){
  const plan=JSON.parse(await call('plan'))
  const cache=JSON.parse(await call('cache')||'{}')
  // Only the native transport can attach an optional Jupiter key. The plan
  // contains a scoped list of public descriptors, never a configuration.
  await runQuoteUpdate(plan,cache,{
    valid:()=>navigator.onLine!==false,
    stream:stockStream(window),indexStream:indexStream(window),
    get:async(url,index)=>JSON.parse(await call(index?'indexPrice':'price',url)),
    save:()=>call('save',JSON.stringify(cache)),
    report:(hits,charts,done,total)=>window.Luma.progress(hits,charts,done,total)
  })
}
start().then(()=>window.Luma.finish(true),()=>window.Luma.finish(false))
