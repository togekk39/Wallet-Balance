// The official WebView script is used only in an isolated Chrome test. Native
// replies are simulated with the same ephemeral fixtures as the offline suite.
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {execFileSync}=require('node:child_process')
const {createHash}=require('node:crypto')

function bridge(){
  window.testMethods=[]
  window.ReactNativeWebView={async postMessage(text){
    const {id,scope,data}=JSON.parse(text)
    if(!['solana','cosmos'].includes(scope))return
    window.testMethods.push(scope+'.'+data.method)
    const reply=await window.testWalletRequest(scope,data)
    window.$onekey.jsBridge.receive({id,scope,type:'RESPONSE',...reply})
  }}
}

exports.install=async (page,{injection,sign,owner,osmo,key,site,base58,hex,ripemd160,sha256})=>{
  // @onekeyfe/cross-inpage-provider-injected 2.2.79, pinned by OneKey Android 6.8.0.
  const archive=readFileSync(injection)
  assert.equal(createHash('sha512').update(archive).digest('base64'),
    'ob9JDjAYJxwwIvwWNKgyPnHcD0cAFkQfkms8xC/NvmAUwX0gjERv3Qj8zggqPwS0IqKFgVuMbIpFRVGLP5/XYw==')
  const source=execFileSync('tar',['-xzOf','-','package/dist/injected/injectedNative.js'],
    {input:archive,encoding:'utf8',maxBuffer:4*1024*1024})
  let reject=true
  await page.exposeFunction('testWalletRequest',(scope,{method,params})=>{
    const ok=result=>({data:{result}})
    switch(scope+'.'+method){
      case 'solana.connect':
        if(reject){
          reject=false
          return {error:{code:4001,message:'User rejected request'}}
        }
        return ok({publicKey:owner})
      case 'solana.signTransaction':
        return ok(base58.encode(Uint8Array.from(sign('transaction',base58.decode(params.message)))))
      case 'solana.signMessage':
        return ok({publicKey:owner,signature:base58.encode(Uint8Array.from(sign('message',base58.decode(params.message))))})
      case 'cosmos.enable':
        assert.deepEqual(params,['osmosis-1'])
        return ok(true)
      case 'cosmos.getKey':
        assert.equal(params,'osmosis-1')
        return ok({bech32Address:osmo,algo:'secp251k1',pubKey:hex.encode(key),address:hex.encode(ripemd160(sha256(key)))})
      case 'cosmos.signDirect':{
        const {signDoc}=params
        assert.equal(params.signer,osmo)
        assert.equal(signDoc.chainId,'osmosis-1')
        const signature=sign('cosmos',{...signDoc,bodyBytes:hex.decode(signDoc.bodyBytes),authInfoBytes:hex.decode(signDoc.authInfoBytes)})
        return ok({signed:signDoc,signature})
      }
      case 'cosmos.disconnect':case 'solana.disconnect':return ok(true)
      default:throw Error('Unexpected wallet request: '+scope+'.'+method)
    }
  })
  await page.addInitScript({content:`if(location.href===${JSON.stringify(site)}){
    (${bridge.toString()})();
    ${source}
  }`})
}
