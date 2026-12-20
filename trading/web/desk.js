import {getWallets} from '@wallet-standard/app'
import {TradingDesk} from '../../app/src/main/assets/trading.js'
import {apiBridge,t} from '../../app/src/main/assets/trade-core.js'
import {applyLanguage} from '../../app/src/main/assets/language.js'
import {webRequest} from './api.mjs'
import {oneKey} from './onekey.mjs'
import {setupAppearance} from './appearance.js'
import '../../app/src/main/assets/styles.css'
import '../../app/src/main/assets/trading.css'
import './surface.css'

if(window.top===window&&window.isSecureContext&&location.protocol==='https:'){
  const appearance=setupAppearance()
  const app=document.getElementById('desk')
  const bar=document.querySelector('.walletBar')
  const registry=getWallets()
  const desk=new TradingDesk({active:()=>true,repaint:()=>{
    app.innerHTML=desk.render()
    bar.toggleAttribute('inert',!!desk.task||!!app.querySelector('.deskShade'))
  },getAssets:()=>[],
    webWallet:oneKey(window,registry),onAppTheme:appearance.receive,api:apiBridge(webRequest)})
  // Refresh the visible choices on late injection. Never request a grant on registration.
  const refresh=()=>desk.refreshWalletOptions()
  registry.on('register',refresh)
  registry.on('unregister',refresh)
  addEventListener('focus',refresh)
  let lang=navigator.language.startsWith('zh')?'zh-TW':'en'
  const toggle=document.getElementById('lang')
  function render(){
    applyLanguage(lang,{mode:lang,current:lang,system:lang,text:{
      '總覽':'Overview','跟隨系統':'Follow system','淺色':'Light','深色':'Dark','純黑':'Black'
    }})
    appearance.render()
    toggle.textContent=t('English','繁體中文')
    document.getElementById('risk').textContent=t(
      '主網交易測試版。請先用空帳戶驗證連線。簽署前請核對收款、費用和權限，請勿輸入私鑰或助記詞。',
      'Mainnet beta. Test with an empty account. Check amounts, fees and permissions before signing. Never enter a private key or seed phrase.')
    document.getElementById('bookmark').textContent=t(
      '在 OneKey 點右下角「⋯」加入書籤或釘選分頁，下次就不用再貼網址。',
      'For quick access, tap ⋯ in OneKey and bookmark Luma or pin this tab.')
    desk.paint()
  }
  toggle.onclick=()=>{
    if(desk.task||desk.screen)return
    lang=lang==='en'?'zh-TW':'en'
    render()
  }
  addEventListener('pagehide',()=>desk.disconnect())
  render()
}
