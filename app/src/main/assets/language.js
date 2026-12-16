// This synchronous bridge call returns only bundled or verified local data.
// A sync worker has no language bridge and keeps its protocol locale-neutral.
export const packs={current:'zh-TW',mode:'system',system:'zh-TW',cached:[],text:{},logos:false}
if(typeof window!=='undefined' && window.Luma?.language){
  try{Object.assign(packs,JSON.parse(window.Luma.language()))}catch{}
}
export let locale=packs.current
function setDirection(){
  if(typeof document==='undefined')return
  document.documentElement.lang=locale
  document.documentElement.dir=locale==='ar'?'rtl':'ltr'
}
setDirection()
export const languages={
  'zh-TW':'繁體中文','zh-CN':'简体中文',en:'English',es:'Español (España)','es-419':'Español (Latinoamérica)',
  fr:'Français',de:'Deutsch',it:'Italiano',pt:'Português',nl:'Nederlands',pl:'Polski',ru:'Русский',
  tr:'Türkçe',ja:'日本語',ko:'한국어',hi:'हिन्दी',id:'Bahasa Indonesia',vi:'Tiếng Việt',th:'ไทย',
  ar:'العربية',sw:'Kiswahili',af:'Afrikaans',yo:'Yorùbá'
}
// Replace the dictionary, including the empty built-in zh-TW dictionary.
// Preserve independently downloaded logo packs and the device's icon choice.
export function applyLanguage(mode,selection){
  const {current,system,text}=selection
  if(selection.mode!==mode||current!==(mode==='system'?system:mode)||!Object.prototype.hasOwnProperty.call(languages,current)||
    !text||typeof text!=='object'||Array.isArray(text)||(current!=='zh-TW'&&!text['總覽']))throw Error('language')
  Object.assign(packs,{current,mode,system,text})
  if(current!=='zh-TW'&&current!=='en'&&!packs.cached.includes('lang-'+current))packs.cached.push('lang-'+current)
  locale=current
  setDirection()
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
const launchLabels={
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
}
export const launchLabel=()=>launchLabels[locale]||launchLabels.en

const launchHints={
  'zh-TW':'啟動時會在背景同步已授權的鏈，可在設定中關閉。',
  'zh-CN':'启动时会在后台同步已授权的链，可在设置中关闭。',
  en:'Approved chains sync in the background at startup. Turn this off in Settings.',
  es:'Las redes autorizadas se sincronizan en segundo plano al iniciar. Puedes desactivarlo en Ajustes.',
  'es-419':'Al abrir la app se sincronizan las redes autorizadas en segundo plano. Puedes desactivarlo en Configuración.',
  fr:'Au démarrage, les réseaux autorisés se synchronisent en arrière-plan. Vous pouvez désactiver cette option dans les réglages.',
  de:'Autorisierte Netzwerke werden beim Start im Hintergrund synchronisiert. In den Einstellungen kannst du das ausschalten.',
  it:'All’avvio le reti autorizzate si sincronizzano in background. Puoi disattivare la funzione nelle impostazioni.',
  pt:'As redes autorizadas são sincronizadas em segundo plano ao iniciar. Você pode desativar isso nas configurações.',
  nl:'Goedgekeurde netwerken synchroniseren bij het starten op de achtergrond. Je kunt dit uitzetten in de instellingen.',
  pl:'Po uruchomieniu zatwierdzone sieci synchronizują się w tle. Możesz to wyłączyć w ustawieniach.',
  ru:'При запуске разрешённые сети синхронизируются в фоне. Это можно отключить в настройках.',
  tr:'Onaylanan ağlar açılışta arka planda eşitlenir. Bunu ayarlardan kapatabilirsiniz.',
  ja:'起動時に許可済みのチェーンをバックグラウンドで同期します。設定でオフにできます。',
  ko:'앱을 시작하면 승인한 체인이 백그라운드에서 동기화됩니다. 설정에서 끌 수 있습니다.',
  hi:'ऐप खोलने पर अनुमति दी गई चेन बैकग्राउंड में सिंक होती हैं। इसे सेटिंग में बंद कर सकते हैं।',
  id:'Saat aplikasi dibuka, jaringan yang disetujui disinkronkan di latar belakang. Matikan fitur ini di pengaturan.',
  vi:'Khi mở ứng dụng, các mạng đã cấp phép sẽ đồng bộ trong nền. Bạn có thể tắt trong phần cài đặt.',
  th:'เมื่อเปิดแอป เครือข่ายที่อนุญาตจะซิงค์ในเบื้องหลัง ปิดได้ในการตั้งค่า',
  ar:'تتم مزامنة الشبكات المصرّح بها في الخلفية عند بدء التشغيل. يمكنك إيقاف ذلك في الإعدادات.',
  sw:'Mitandao iliyoidhinishwa husawazishwa chinichini unapofungua programu. Unaweza kuzima kipengele hiki kwenye mipangilio.',
  af:'Goedgekeurde netwerke sinkroniseer in die agtergrond wanneer jy die toepassing oopmaak. Skakel dit in Instellings af.',
  yo:'Àwọn nẹ́tíwọ́ọ̀kì tí o fọwọ́ sí máa ń bára wọn mu ní abẹ́lẹ̀ nígbà tí o bá ṣí ìṣàfilọ́lẹ̀. O lè pa èyí nínú ètò.'
}
export const launchHintText=()=>launchHints[locale]||launchHints.en

// Short warning also works with previously cached, hash-pinned dictionaries.
const costWarnings={
  'zh-TW':'成本尚未完全核對','zh-CN':'成本尚未完全核对',en:'Cost not fully verified',
  es:'Coste sin verificar por completo','es-419':'Costo sin verificar por completo',
  fr:'Coût non entièrement vérifié',de:'Kosten nicht vollständig geprüft',it:'Costo non del tutto verificato',
  pt:'Custo não verificado por completo',nl:'Kosten niet volledig gecontroleerd',pl:'Koszt nie w pełni zweryfikowany',
  ru:'Стоимость проверена не полностью',tr:'Maliyet tam olarak doğrulanmadı',
  ja:'取得原価に未確認分があります',ko:'취득 원가 일부 미확인',hi:'लागत की पूरी पुष्टि नहीं हुई है',
  id:'Biaya belum sepenuhnya diverifikasi',vi:'Giá vốn chưa được xác minh đầy đủ',th:'ยังตรวจสอบต้นทุนไม่ครบ',
  ar:'لم يتم التحقق من التكلفة بالكامل',sw:'Gharama haijathibitishwa kikamilifu',
  af:'Koste nie volledig bevestig nie',yo:'A kò tíì jẹ́rìí sí gbogbo iye owó náà'
}
export const costWarning=()=>costWarnings[locale]||costWarnings.en
