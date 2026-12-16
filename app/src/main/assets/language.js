// This synchronous bridge call returns only bundled or verified local data.
// A sync worker has no language bridge and keeps its protocol locale-neutral.
export const packs={current:'zh-TW',mode:'system',system:'zh-TW',cached:[],text:{},logos:false}
if(typeof window!=='undefined' && window.Luma?.language){
  try{Object.assign(packs,JSON.parse(window.Luma.language()))}catch{}
}
export const locale=packs.current
if(typeof document!=='undefined'){
  document.documentElement.lang=locale
  document.documentElement.dir=locale==='ar'?'rtl':'ltr'
}
export const languages={
  'zh-TW':'繁體中文','zh-CN':'简体中文',en:'English',es:'Español (España)','es-419':'Español (Latinoamérica)',
  fr:'Français',de:'Deutsch',it:'Italiano',pt:'Português',nl:'Nederlands',pl:'Polski',ru:'Русский',
  tr:'Türkçe',ja:'日本語',ko:'한국어',hi:'हिन्दी',id:'Bahasa Indonesia',vi:'Tiếng Việt',th:'ไทย',
  ar:'العربية',sw:'Kiswahili',af:'Afrikaans',yo:'Yorùbá'
}
const phrases=/[\u3400-\u9fff]+(?:(?:[，、。！？：／「」（）]+| [A-Za-z0-9.／\-]+ )?[\u3400-\u9fff]+)*(?:[。！？…]+)?/gu
// Only static UI fragments go through this function, never a rendered page.
// Downloaded translations are plain text even inside HTML templates.
export function uiText(source){
  if(locale==='zh-TW'||typeof source!=='string')return source
  return source.replace(phrases,key=>{
    const text=packs.text[key]
    return typeof text==='string' && !/[<>"\u0000-\u001f]|&(?:#|\w+;)/.test(text)?text:key
  })
}

// Keep the launch setting readable with existing, offline language packs.
export const launchLabel=({
  'zh-TW':'啟動時同步全部鏈','zh-CN':'启动时同步所有链',en:'Sync all chains at startup',
  es:'Sincronizar todas las cadenas al iniciar','es-419':'Sincronizar todas las redes al abrir la app',
  fr:'Synchroniser toutes les chaînes au démarrage',de:'Beim Start alle Chains synchronisieren',
  it:'Sincronizza tutte le reti all’avvio',pt:'Sincronizar todas as redes ao iniciar',
  nl:'Alle netwerken synchroniseren bij het opstarten',pl:'Synchronizuj wszystkie sieci przy uruchomieniu',
  ru:'Синхронизировать все сети при запуске',tr:'Başlangıçta tüm ağları eşitle',
  ja:'起動時に全チェーンを同期',ko:'앱 시작 시 모든 체인 동기화',
  hi:'ऐप खोलते ही सभी चेन सिंक करें',id:'Sinkronkan semua jaringan saat aplikasi dibuka',
  vi:'Đồng bộ tất cả mạng khi mở ứng dụng',th:'ซิงค์ทุกเครือข่ายเมื่อเปิดแอป',
  ar:'مزامنة كل الشبكات عند بدء التشغيل',sw:'Sawazisha mitandao yote wakati wa kuanza',
  af:'Sinkroniseer alle kettings by aanvang',yo:'Mú gbogbo nẹ́tíwọ́ọ̀kì dọ́gba nígbà ìbẹ̀rẹ̀'
})[locale]||'Sync all chains at startup'
