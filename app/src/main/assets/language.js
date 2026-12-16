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

// The confirmation must also work offline with an older verified language pack.
const receiptLabels={
  'zh-TW':['不計入成本與損益','恢復計入成本與損益','已排除','僅套用於這筆入帳的剩餘數量。持倉、市值和交易紀錄不變，可隨時在此撤銷。'],
  'zh-CN':['不计入成本与盈亏','恢复计入成本与盈亏','已排除','仅应用于这笔入账的剩余数量。持仓、市值和交易记录不变，可随时在此撤销。'],
  en:['Exclude from cost and P&L','Restore to cost and P&L','Excluded','Only the remaining units from this receipt are affected. Holdings, value and history stay unchanged. Undo here anytime.'],
  es:['Excluir del coste y del resultado','Volver a incluir en el coste y el resultado','Excluido','Solo afecta a las unidades restantes de esta entrada. Se conservan las posiciones, el valor y el historial. Puedes deshacerlo aquí.'],
  'es-419':['Excluir del costo y del resultado','Volver a incluir en el costo y el resultado','Excluido','Solo afecta a las unidades restantes de este ingreso. Se conservan las posiciones, el valor y el historial. Puedes deshacerlo aquí.'],
  fr:['Exclure du coût et du résultat','Réintégrer au coût et au résultat','Exclu','Seules les unités restantes de cette entrée sont concernées. Positions, valeur et historique inchangés. Annulable ici.'],
  de:['Von Kosten und Gewinn/Verlust ausschließen','Wieder in Kosten und Gewinn/Verlust einbeziehen','Ausgeschlossen','Betrifft nur die übrigen Einheiten dieses Zugangs. Bestand, Wert und Verlauf bleiben erhalten. Hier jederzeit umkehrbar.'],
  it:['Escludi da costo e profitti/perdite','Reincludi in costo e profitti/perdite','Escluso','Vale solo per le unità residue di questa entrata. Posizioni, valore e cronologia restano invariati. Puoi annullare qui.'],
  pt:['Excluir do custo e do resultado','Reincluir no custo e no resultado','Excluído','Apenas as unidades restantes desta entrada são afetadas. Posições, valor e histórico não mudam. Você pode desfazer aqui.'],
  nl:['Uitsluiten van kosten en resultaat','Weer meetellen bij kosten en resultaat','Uitgesloten','Alleen de resterende eenheden van deze ontvangst. Bezit, waarde en historie blijven gelijk. Hier ongedaan te maken.'],
  pl:['Pomiń w kosztach i wyniku','Przywróć w kosztach i wyniku','Pominięto','Dotyczy tylko pozostałych jednostek tego wpływu. Pozycje, wartość i historia nie zmienią się. Możesz to tutaj cofnąć.'],
  ru:['Исключить из затрат и прибыли','Снова учесть в затратах и прибыли','Исключено','Только для остатка этого поступления. Количество, стоимость и история не изменятся. Здесь можно отменить действие.'],
  tr:['Maliyet ve kâr/zarardan çıkar','Maliyet ve kâr/zarara geri ekle','Hariç','Sadece bu girişten kalan birimleri etkiler. Varlıklar, değer ve geçmiş değişmez. Buradan geri alabilirsiniz.'],
  ja:['取得原価と損益から除外','取得原価と損益に戻す','除外済み','この入庫の残存分だけが対象です。保有数量・評価額・履歴は変わりません。ここでいつでも元に戻せます。'],
  ko:['원가 및 손익에서 제외','원가 및 손익에 다시 포함','제외됨','이 입금의 잔여 수량에만 적용됩니다. 보유량, 평가액, 거래 내역은 유지되며 여기서 되돌릴 수 있습니다.'],
  hi:['लागत और लाभ-हानि से हटाएँ','लागत और लाभ-हानि में फिर जोड़ें','हटाया गया','केवल इस प्राप्ति की शेष इकाइयों पर लागू होगा। होल्डिंग, मूल्य और इतिहास नहीं बदलेंगे। यहाँ से बदलाव वापस ले सकते हैं।'],
  id:['Kecualikan dari biaya dan laba rugi','Sertakan kembali dalam biaya dan laba rugi','Dikecualikan','Hanya berlaku untuk sisa unit penerimaan ini. Kepemilikan, nilai dan riwayat tetap sama. Dapat dibatalkan di sini.'],
  vi:['Loại khỏi giá vốn và lãi lỗ','Tính lại vào giá vốn và lãi lỗ','Đã loại','Chỉ áp dụng cho số lượng còn lại của lần nhận này. Số dư, giá trị và lịch sử không đổi. Có thể hoàn tác tại đây.'],
  th:['ไม่นับในต้นทุนและกำไรขาดทุน','กลับมานับในต้นทุนและกำไรขาดทุน','ไม่นับ','มีผลเฉพาะหน่วยที่เหลือจากรายการรับนี้ ยอดถือครอง มูลค่า และประวัติไม่เปลี่ยนแปลง ย้อนกลับได้ที่นี่'],
  ar:['استبعاد من التكلفة والربح والخسارة','إعادة احتساب التكلفة والربح والخسارة','مستبعد','ينطبق على الوحدات المتبقية من هذا الإيداع فقط. لا تتغير الحيازات والقيمة والسجل. يمكنك التراجع هنا.'],
  sw:['Ondoa kwenye gharama na faida au hasara','Jumuisha tena katika gharama na faida au hasara','Imeondolewa','Huhusu tu kiasi kilichobaki cha muamala huu. Salio, thamani na historia havibadiliki. Unaweza kutengua hapa.'],
  af:['Sluit uit by koste en wins of verlies','Tel weer by koste en wins of verlies','Uitgesluit','Slegs die oorblywende eenhede van dié ontvangs word geraak. Besit, waarde en geskiedenis bly dieselfde. Ontdoen dit hier.'],
  yo:['Yọ kúrò nínú iye owó àti èrè tàbí àdánù','Dá padà sínú iye owó àti èrè tàbí àdánù','A ti yọ ọ́','Ìyókù ohun tí o gbà yìí nìkan ló kan. Iye tí o ní, iye ọjà àti ìtàn kò yí padà. O lè dá a padà níbí.']
}
export function receiptText(){
  const [exclude,restore,excluded,explanation]=receiptLabels[locale]||receiptLabels.en
  return {exclude,restore,excluded,explanation}
}
