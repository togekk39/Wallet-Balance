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

const launchQuotesLabels={
  'zh-TW':'啟動時更新報價','zh-CN':'启动时更新报价',en:'Refresh prices at startup',
  es:'Actualizar precios al iniciar','es-419':'Actualizar precios al abrir la app',
  fr:'Actualiser les cours au démarrage',de:'Kurse beim Start aktualisieren',
  it:'Aggiorna i prezzi all’avvio',pt:'Atualizar preços ao iniciar',
  nl:'Koersen bijwerken bij het opstarten',pl:'Aktualizuj ceny przy uruchomieniu',
  ru:'Обновлять котировки при запуске',tr:'Başlangıçta fiyatları güncelle',
  ja:'起動時に価格を更新',ko:'앱 시작 시 가격 업데이트',
  hi:'ऐप खोलते ही कीमतें अपडेट करें',id:'Perbarui harga saat aplikasi dibuka',
  vi:'Cập nhật giá khi mở ứng dụng',th:'อัปเดตราคาเมื่อเปิดแอป',
  ar:'تحديث الأسعار عند بدء التشغيل',sw:'Sasisha bei wakati wa kuanza',
  af:'Werk pryse by wanneer die toepassing begin',yo:'Ṣe ìmúdójúìwọ̀n iye owó nígbà ìbẹ̀rẹ̀'
}
export const launchQuotesLabel=()=>launchQuotesLabels[locale]||launchQuotesLabels.en

const returnQuotesLabels={
  'zh-TW':'切回或解鎖時更新報價','zh-CN':'切回或解锁时更新报价',en:'Refresh prices on return or unlock',
  es:'Actualizar precios al volver o desbloquear','es-419':'Actualizar precios al volver o desbloquear',
  fr:'Actualiser les cours au retour ou au déverrouillage',de:'Kurse bei Rückkehr oder Entsperren aktualisieren',
  it:'Aggiorna i prezzi al rientro o allo sblocco',pt:'Atualizar preços ao voltar ou desbloquear',
  nl:'Koersen bijwerken bij terugkeer of ontgrendeling',pl:'Aktualizuj ceny po powrocie lub odblokowaniu',
  ru:'Обновлять котировки при возврате или разблокировке',tr:'Uygulamaya dönünce veya kilidi açınca fiyatları güncelle',
  ja:'アプリに戻ったときやロック解除時に価格を更新',ko:'앱 복귀 또는 잠금 해제 시 가격 업데이트',
  hi:'ऐप में लौटने या फ़ोन अनलॉक करने पर कीमतें अपडेट करें',id:'Perbarui harga saat kembali atau membuka kunci',
  vi:'Cập nhật giá khi quay lại hoặc mở khóa',th:'อัปเดตราคาเมื่อกลับเข้าแอปหรือปลดล็อก',
  ar:'تحديث الأسعار عند العودة أو فتح القفل',sw:'Sasisha bei unaporudi au kufungua simu',
  af:'Werk pryse by wanneer jy terugkeer of die foon ontsluit',yo:'Ṣe ìmúdójúìwọ̀n iye owó nígbà tí o bá padà tàbí ṣí fóònù'
}
export const returnQuotesLabel=()=>returnQuotesLabels[locale]||returnQuotesLabels.en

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

// Older downloaded packs say the market close always triggers token pricing.
const streamLabels={
  'zh-TW':'前景透過 WebSocket 接收報價，走勢和缺少的報價透過 HTTPS 查詢。',
  'zh-CN':'前台通过 WebSocket 接收报价，通过 HTTPS 查询走势和缺失的报价。',
  en:'Quotes stream over WebSocket while the app is visible. Charts and missing quotes use HTTPS.',
  es:'Con la aplicación visible, las cotizaciones llegan por WebSocket. Los gráficos y las cotizaciones que faltan usan HTTPS.',
  'es-419':'Con la app visible, las cotizaciones llegan por WebSocket. Las gráficas y las cotizaciones que faltan usan HTTPS.',
  fr:'Au premier plan, les cours arrivent par WebSocket. Les graphiques et les cours manquants utilisent HTTPS.',
  de:'Im Vordergrund werden Kurse per WebSocket empfangen. Diagramme und fehlende Kurse werden über HTTPS abgerufen.',
  it:'In primo piano le quotazioni arrivano via WebSocket. Per i grafici e i dati mancanti si usa HTTPS.',
  pt:'Em primeiro plano, as cotações chegam por WebSocket. Os gráficos e as cotações em falta usam HTTPS.',
  nl:'Op de voorgrond komen koersen binnen via WebSocket. Grafieken en ontbrekende koersen gebruiken HTTPS.',
  pl:'Gdy aplikacja jest widoczna, notowania są przesyłane przez WebSocket. Wykresy i brakujące notowania są pobierane przez HTTPS.',
  ru:'На переднем плане котировки поступают через WebSocket. Графики и недостающие котировки загружаются по HTTPS.',
  tr:'Uygulama ön plandayken fiyatlar WebSocket üzerinden gelir. Grafikler ve eksik fiyatlar için HTTPS kullanılır.',
  ja:'アプリの表示中は WebSocket で相場を受信し、チャートと不足分は HTTPS で取得します。',
  ko:'화면에 앱이 표시되면 WebSocket으로 시세를 받습니다. 차트와 누락된 시세는 HTTPS로 조회합니다.',
  hi:'ऐप खुला होने पर WebSocket से भाव मिलते हैं। चार्ट और छूटे हुए भाव HTTPS से मिलते हैं।',
  id:'Saat aplikasi terlihat, harga diterima melalui WebSocket. Grafik dan harga yang belum tersedia diambil melalui HTTPS.',
  vi:'Khi ứng dụng hiển thị, giá được cập nhật qua WebSocket. Biểu đồ và giá còn thiếu được tải qua HTTPS.',
  th:'เมื่อแอปอยู่เบื้องหน้า ระบบจะรับราคาผ่าน WebSocket และใช้ HTTPS สำหรับกราฟและราคาที่ขาดไป',
  ar:'عندما يكون التطبيق ظاهرًا، تصل الأسعار عبر WebSocket. تُجلب الرسوم البيانية والأسعار الناقصة عبر HTTPS.',
  sw:'Programu inapoonekana, bei hupokelewa kupitia WebSocket. Chati na bei zinazokosekana hupatikana kupitia HTTPS.',
  af:'Wanneer die toepassing sigbaar is, kom pryse via WebSocket. Grafieke en ontbrekende pryse gebruik HTTPS.',
  yo:'Nígbà tí ohun èlò bá wà lójú àwòrán, WebSocket ń fi iye ránṣẹ́. A máa ń lo HTTPS fún àwòrán àti iye tí kò sí.',
}
export const streamNotice=()=>streamLabels[locale]||streamLabels.en

// Keep the market and consent labels available with older offline packs.
const bookLabels={
  'zh-TW':['委託簿','買量','買價','賣價','賣量','價差','目前沒有掛單','此標的暫無委託簿','瀏覽詳情時，約每 5 秒向 Cboe BZX 查詢美股或 ETF，向 Kraken 或 Osmosis 查詢代幣，買賣各最多五檔。若 Cboe 拒絕連線，改向 Nasdaq 查詢最佳一檔。Osmosis 以 allUSDC 或 USDC.n 計價。服務會看到 IP 和代號或交易池 ID。'],
  'zh-CN':['订单簿','买量','买价','卖价','卖量','价差','暂无挂单','暂不支持此标的','浏览详情时，约每 5 秒向 Cboe BZX 查询美股或 ETF，向 Kraken 或 Osmosis 查询代币，买卖各最多五档。若 Cboe 拒绝连接，改向 Nasdaq 查询最优一档。Osmosis 以 allUSDC 或 USDC.n 计价。服务可见 IP 和代码或交易池 ID。'],
  en:['Order book','Bid size','Bid','Ask','Ask size','Spread','No open orders','No book for this asset','On the detail screen, Luma checks Cboe BZX for US stocks and ETFs or Kraken or Osmosis for tokens about every 5 seconds. Up to five levels per side are shown. If Cboe denies access, Luma checks Nasdaq for the best bid and ask only. Osmosis quotes in allUSDC or USDC.n. Providers see your IP and the symbol or pool ID.'],
  ja:['板情報','買数量','買値','売値','売数量','スプレッド','注文なし','この銘柄の板情報はありません','詳細画面では約5秒ごとに米国株・ETFは Cboe BZX / Nasdaq、トークンは Kraken / Osmosis に照会し、売買各5本まで表示します。Osmosis は allUSDC または USDC.n 建てです。各サービスには IP と銘柄またはプール ID が送信されます。'],
  ko:['호가창','매수량','매수호가','매도호가','매도량','스프레드','주문 없음','호가창 미지원','상세 화면에서 약 5초마다 미국 주식과 ETF는 Cboe BZX / Nasdaq, 토큰은 Kraken / Osmosis에 조회합니다. 매수와 매도 각 5단계까지 표시합니다. Osmosis는 allUSDC 또는 USDC.n 단위입니다. 서비스는 IP와 종목 코드 또는 풀 ID를 볼 수 있습니다.'],
  es:['Libro de órdenes','Vol. compra','Compra','Venta','Vol. venta','Diferencial','Sin órdenes','Sin libro para este activo','En los detalles se consultan Cboe BZX / Nasdaq para acciones de EE. UU. y ETF o Kraken / Osmosis para tokens cada 5 s aprox. Se muestran hasta cinco niveles por lado. Osmosis cotiza en allUSDC o USDC.n. El servicio ve tu IP y el símbolo o el ID del pool.'],
  fr:['Carnet d’ordres','Qté achat','Achat','Vente','Qté vente','Écart','Aucun ordre','Carnet indisponible pour cet actif','Sur la fiche, Luma consulte Cboe BZX / Nasdaq pour les actions et ETF américains ou Kraken / Osmosis pour les jetons toutes les 5 s environ. Jusqu’à cinq niveaux par côté sont affichés. Osmosis cote en allUSDC ou USDC.n. Le service voit votre IP et le symbole ou l’ID du pool.'],
  de:['Orderbuch','Kaufmenge','Geld','Brief','Verkaufsmenge','Spanne','Keine Orders','Kein Orderbuch verfügbar','In der Detailansicht fragt Luma etwa alle 5 s US-Aktien und ETFs bei Cboe BZX / Nasdaq oder Token bei Kraken / Osmosis ab. Pro Seite erscheinen bis zu fünf Preisstufen. Osmosis zeigt Preise in allUSDC oder USDC.n. Der Dienst sieht IP und Symbol oder Pool-ID.'],
  it:['Libro ordini','Qtà denaro','Denaro','Lettera','Qtà lettera','Spread','Nessun ordine','Libro non disponibile','Nei dettagli Luma consulta Cboe BZX / Nasdaq per azioni ed ETF USA o Kraken / Osmosis per i token ogni 5 s circa. Mostra fino a cinque livelli per lato. Osmosis quota in allUSDC o USDC.n. Il servizio vede il tuo IP e il simbolo o l’ID del pool.'],
  pt:['Livro de ordens','Qtd. compra','Compra','Venda','Qtd. venda','Diferença','Sem ordens','Livro indisponível','Nos detalhes, a Luma consulta a Cboe BZX / Nasdaq para ações e ETFs dos EUA ou a Kraken / Osmosis para tokens a cada 5 s. Mostra até cinco níveis de cada lado. A Osmosis usa allUSDC ou USDC.n. O serviço vê seu IP e o símbolo ou ID do pool.'],
  nl:['Orderboek','Aantal koop','Bied','Laat','Aantal verkoop','Spread','Geen orders','Geen orderboek','Bij details vraagt Luma ongeveer elke 5 s Amerikaanse aandelen en ETF’s op bij Cboe BZX / Nasdaq of tokens bij Kraken / Osmosis. Je ziet maximaal vijf niveaus per kant. Osmosis toont prijzen in allUSDC of USDC.n. De dienst ziet je IP en het symbool of de pool-ID.'],
  pl:['Arkusz zleceń','Ilość kupna','Kupno','Sprzedaż','Ilość sprzedaży','Spread','Brak zleceń','Brak arkusza','W szczegółach Luma co ok. 5 s pyta Cboe BZX / Nasdaq o akcje i ETF z USA lub Kraken / Osmosis o tokeny. Widać do pięciu poziomów na stronę. Osmosis podaje ceny w allUSDC lub USDC.n. Serwis widzi IP oraz symbol albo ID puli.'],
  ru:['Стакан','Объём покупки','Покупка','Продажа','Объём продажи','Спред','Нет заявок','Стакан недоступен','На экране актива Luma раз в 5 с запрашивает акции и ETF США у Cboe BZX / Nasdaq, а токены у Kraken / Osmosis. Видно до пяти уровней с каждой стороны. Цены на Osmosis указаны в allUSDC или USDC.n. Сервис видит IP и тикер или ID пула.'],
  tr:['Emir defteri','Alış miktarı','Alış','Satış','Satış miktarı','Fark','Emir yok','Emir defteri yok','Ayrıntılarda Luma yaklaşık 5 saniyede bir ABD hisseleri ve ETF’ler için Cboe BZX / Nasdaq’e, tokenler için Kraken / Osmosis’e bağlanır. Her iki tarafta en fazla beş seviye gösterilir. Osmosis fiyatları allUSDC veya USDC.n cinsindendir. Hizmet IP ve sembolü veya havuz kimliğini görür.'],
  hi:['ऑर्डर बुक','खरीद मात्रा','खरीद','बिक्री','बिक्री मात्रा','अंतर','कोई ऑर्डर नहीं','ऑर्डर बुक उपलब्ध नहीं','विवरण देखते समय लगभग हर 5 सेकंड में अमेरिकी शेयर और ETF के लिए Cboe BZX / Nasdaq या टोकन के लिए Kraken / Osmosis से भाव लिए जाते हैं। हर तरफ़ अधिकतम पाँच स्तर दिखते हैं। Osmosis पर भाव allUSDC या USDC.n में हैं। सेवा को आपका IP और प्रतीक या पूल ID दिखता है।'],
  id:['Buku pesanan','Jml. beli','Beli','Jual','Jml. jual','Selisih','Tanpa pesanan','Buku tidak tersedia','Di halaman detail, Luma memeriksa Cboe BZX / Nasdaq untuk saham dan ETF AS atau Kraken / Osmosis untuk token setiap sekitar 5 detik. Maksimal lima tingkat per sisi. Osmosis memakai allUSDC atau USDC.n. Layanan melihat IP dan simbol atau ID pool.'],
  vi:['Sổ lệnh','KL mua','Giá mua','Giá bán','KL bán','Chênh lệch','Không có lệnh','Không có sổ lệnh','Khi xem chi tiết, cứ khoảng 5 giây Luma hỏi Cboe BZX / Nasdaq về cổ phiếu và ETF Mỹ hoặc Kraken / Osmosis về token. Mỗi bên hiển thị tối đa năm mức giá. Osmosis niêm yết bằng allUSDC hoặc USDC.n. Dịch vụ thấy IP và mã hoặc ID nhóm thanh khoản.'],
  th:['สมุดคำสั่ง','จำนวนซื้อ','ซื้อ','ขาย','จำนวนขาย','ส่วนต่าง','ไม่มีคำสั่ง','ไม่มีสมุดคำสั่ง','ในหน้ารายละเอียด Luma จะสอบถาม Cboe BZX / Nasdaq สำหรับหุ้นและ ETF สหรัฐฯ หรือ Kraken / Osmosis สำหรับโทเคนทุกประมาณ 5 วินาที แสดงสูงสุดฝั่งละ 5 ระดับ Osmosis แสดงราคาเป็น allUSDC หรือ USDC.n ผู้ให้บริการเห็น IP และสัญลักษณ์หรือรหัสพูล'],
  ar:['دفتر الأوامر','كمية الشراء','الشراء','البيع','كمية البيع','الفارق','لا توجد أوامر','الدفتر غير متاح','أثناء عرض التفاصيل يستعلم التطبيق كل 5 ثوانٍ تقريبًا من Cboe BZX / Nasdaq للأسهم والصناديق الأمريكية أو Kraken / Osmosis للرموز. يظهر حتى خمسة مستويات لكل جانب. أسعار Osmosis بوحدة allUSDC أو USDC.n. ترى الخدمة عنوان IP والرمز أو معرّف المجمع.'],
  sw:['Daftari la oda','Kiasi nunua','Nunua','Uza','Kiasi uza','Tofauti','Hakuna oda','Daftari halipatikani','Unapotazama maelezo, Luma huuliza Cboe BZX / Nasdaq kuhusu hisa na ETF za Marekani au Kraken / Osmosis kuhusu tokeni kila sekunde 5 hivi. Hadi viwango vitano huonyeshwa kila upande. Osmosis hutumia allUSDC au USDC.n. Huduma huona IP na alama au kitambulisho cha bwawa.'],
  af:['Orderboek','Koopvolume','Bod','Aanbod','Verkoopvolume','Verskil','Geen orders','Geen orderboek','By besonderhede vra Luma elke 5 s vir Amerikaanse aandele en ETF’s by Cboe BZX / Nasdaq of vir tokens by Kraken / Osmosis. Tot vyf vlakke per kant word gewys. Osmosis gebruik allUSDC of USDC.n. Die diens sien jou IP en die simbool of poel-ID.'],
  yo:['Ìwé àṣẹ','Iye rírà','Rà','Tà','Iye títà','Ìyàtọ̀','Kò sí àṣẹ','Ìwé àṣẹ kò sí','Ní ojú ìsọfúnni, Luma ń béèrè lọ́wọ́ Cboe BZX / Nasdaq fún ọjà àti ETF Amẹ́ríkà tàbí Kraken / Osmosis fún tókẹ̀nì ní gbogbo ìṣẹ́jú àáyá márùn-ún. Ó fi ìpele márùn-ún hàn ní ẹ̀gbẹ́ kọ̀ọ̀kan ní ó pọ̀ jù. Osmosis ń lo allUSDC tàbí USDC.n. Iṣẹ́ náà rí IP àti àmì tàbí ID adágún.']
}
export function bookText(){
  const [title,bidSize,bid,ask,askSize,spread,empty,unsupported,consent]=bookLabels[locale==='es-419'?'es':locale]||bookLabels.en
  return {title,bidSize,bid,ask,askSize,spread,empty,unsupported,consent}
}
const stockLabels={
  'zh-TW':['錯誤詳情','報價已超過 # 天','報價時間晚於裝置時間','休市或延遲時會標示最近成交時間，缺少有效股價或匯率才暫用代幣均價。'],
  'zh-CN':['错误详情','报价已超过 # 天','报价时间晚于设备时间','休市或延迟时会标明最近成交时间，缺少有效股价或汇率才暂用代币均价。'],
  en:['Error details','Quote older than # days','Quote time is ahead of the device clock','The last trade time is shown for closed markets or delayed quotes. Token averages apply if the stock price or exchange rate is unavailable.'],
  es:['Detalles del error','Cotización de hace más de # días','La hora de la cotización supera la del dispositivo','Si el mercado está cerrado o hay retraso, se muestra la hora de la última operación. Si falta el precio o el tipo de cambio, se usa la media de los tokens.'],
  'es-419':['Detalles del error','Cotización de hace más de # días','La hora de la cotización supera la del dispositivo','Si el mercado está cerrado o hay demora, se muestra la hora de la última operación. Si falta el precio o el tipo de cambio, se usa el promedio de los tokens.'],
  fr:['Détails de l’erreur','Cours de plus de # jours','Heure du cours en avance sur l’appareil','En cas de fermeture ou de retard, l’heure du dernier échange s’affiche. Sans cours ou taux de change valide, la moyenne des tokens est utilisée.'],
  de:['Fehlerdetails','Kurs älter als # Tage','Kurszeit liegt vor der Gerätezeit','Bei Börsenschluss oder Verzögerung wird die letzte Handelszeit angezeigt. Fehlt ein gültiger Aktien- oder Wechselkurs, gilt der Token-Durchschnitt.'],
  it:['Dettagli errore','Quotazione di oltre # giorni fa','Ora della quotazione successiva a quella del dispositivo','A mercato chiuso o in caso di ritardi si mostra l’ora dell’ultimo scambio. Se manca il prezzo o il cambio si usa la media dei token.'],
  pt:['Detalhes do erro','Cotação com mais de # dias','A hora da cotação está à frente da hora do dispositivo','Com o mercado fechado ou em atraso, é exibida a hora da última negociação. Sem cotação ou câmbio válido, usa-se a média dos tokens.'],
  nl:['Foutdetails','Koers ouder dan # dagen','Koerstijd ligt voor op de apparaatklok','Bij sluiting of vertraging zie je het tijdstip van de laatste transactie. Bij een ontbrekende koers of wisselkoers geldt het tokengemiddelde.'],
  pl:['Szczegóły błędu','Kurs sprzed ponad # dni','Czas notowania wyprzedza zegar urządzenia','Po zamknięciu giełdy lub przy opóźnieniu widać czas ostatniej transakcji. Gdy brak ceny lub kursu waluty, używana jest średnia tokenów.'],
  ru:['Сведения об ошибке','Котировка старше # дней','Время котировки опережает часы устройства','При закрытой бирже или задержке показано время последней сделки. Если нет цены или курса валюты, используется средняя цена токенов.'],
  tr:['Hata ayrıntıları','Fiyat # günden eski','Fiyat zamanı cihaz saatinden ileride','Piyasa kapalıysa veya veri gecikirse son işlem saati gösterilir. Fiyat ya da kur yoksa token ortalaması kullanılır.'],
  ja:['エラーの詳細','# 日を超えた価格データ','価格の時刻が端末の時刻より先です','休場中や遅延時は最終約定時刻を表示し、有効な株価や為替レートがない場合はトークン平均価格を使います。'],
  ko:['오류 세부 정보','#일이 지난 시세','시세 시간이 기기 시간보다 앞섭니다','휴장 또는 지연 시 마지막 체결 시간을 표시하며 유효한 주가나 환율이 없을 때 토큰 평균가를 사용합니다.'],
  hi:['त्रुटि विवरण','# दिन से पुराना भाव','भाव का समय डिवाइस के समय से आगे है','बाज़ार बंद होने या देरी पर आखिरी सौदे का समय दिखता है। भाव या विनिमय दर न मिलने पर टोकन का औसत इस्तेमाल होता है।'],
  id:['Detail kesalahan','Harga lebih dari # hari lalu','Waktu harga mendahului jam perangkat','Saat pasar tutup atau data terlambat, waktu transaksi terakhir ditampilkan. Jika harga atau kurs tidak tersedia, rata-rata token digunakan.'],
  vi:['Chi tiết lỗi','Báo giá cũ hơn # ngày','Thời gian báo giá đi trước đồng hồ thiết bị','Khi đóng cửa hoặc có độ trễ, giờ giao dịch cuối sẽ hiện ra. Nếu thiếu giá hoặc tỷ giá, ứng dụng dùng giá token trung bình.'],
  th:['รายละเอียดข้อผิดพลาด','ราคาเก่ากว่า # วัน','เวลาราคาอยู่หลังเวลาปัจจุบันของอุปกรณ์','เมื่อตลาดปิดหรือข้อมูลล่าช้าจะแสดงเวลาซื้อขายล่าสุด หากไม่มีราคาหุ้นหรืออัตราแลกเปลี่ยนจะใช้ราคาเฉลี่ยของโทเคน'],
  ar:['تفاصيل الخطأ','السعر أقدم من # أيام','وقت السعر يسبق ساعة الجهاز','يظهر وقت آخر صفقة عند الإغلاق أو التأخير. يُستخدم متوسط الرموز عند غياب سعر السهم أو سعر الصرف.'],
  sw:['Maelezo ya hitilafu','Bei ya zaidi ya siku # zilizopita','Muda wa bei uko mbele ya saa ya kifaa','Soko likifungwa au bei ikichelewa, muda wa muamala wa mwisho huonyeshwa. Bila bei au kiwango cha ubadilishaji, wastani wa tokeni hutumika.'],
  af:['Foutbesonderhede','Prys ouer as # dae','Pryskwotasie is voor die toestel se tyd','By sluiting of vertraging word die laaste handelstyd gewys. As die prys of wisselkoers ontbreek, word die gemiddelde tokenprys gebruik.'],
  yo:['Àlàyé àṣìṣe','Iye ti pé ju ọjọ́ # lọ','Àkókò iye ṣáájú aago ẹ̀rọ','Nígbà ìdádúró tàbí tí ọjà bá ti pa, àkókò ìṣòwò tó kẹ́yìn máa hàn. Bí iye tàbí òṣùwọ̀n pàṣípààrọ̀ bá ṣòro láti rí, a máa lo ìpíndọ́gba iye tókẹ̀nì.']
}
export function stockText(days){
  const [details,expired,future,consent]=stockLabels[locale]||stockLabels.en
  return {details,expired:expired.replace('#',days),future,consent:streamNotice()+' '+consent}
}

// Stock tickers were outside the original chain news consent. Keep this
// prompt available even when the installed language pack predates it.
const stockNewsLabels={
  'zh-TW':['股票新聞','開啟股票新聞','關閉股票新聞','查看個股或股票代幣詳情時，Google 新聞會收到你的 IP 位址和該檔股票的代號。'],
  'zh-CN':['股票新闻','开启股票新闻','关闭股票新闻','查看个股或股票代币详情时，Google 新闻会收到你的 IP 地址和该股票的代码。'],
  en:['Stock news','Enable stock news','Disable stock news','When you view a stock or tokenized share, Google News receives your IP address and the stock ticker.'],
  es:['Noticias bursátiles','Activar noticias bursátiles','Desactivar noticias bursátiles','Al consultar una acción o una acción tokenizada, Google Noticias recibe tu dirección IP y el símbolo bursátil.'],
  'es-419':['Noticias de acciones','Activar noticias de acciones','Desactivar noticias de acciones','Cuando ves una acción o una acción tokenizada, Google Noticias recibe tu dirección IP y el símbolo bursátil.'],
  fr:['Actualités boursières','Activer les actualités boursières','Désactiver les actualités boursières','Lorsque vous consultez une action ou une action tokenisée, Google Actualités reçoit votre adresse IP et le symbole boursier.'],
  de:['Aktiennachrichten','Aktiennachrichten aktivieren','Aktiennachrichten deaktivieren','Beim Aufrufen einer Aktie oder einer tokenisierten Aktie erhält Google News deine IP-Adresse und das Börsenkürzel.'],
  it:['Notizie sui titoli','Attiva notizie sui titoli','Disattiva notizie sui titoli','Quando visualizzi un’azione o un’azione tokenizzata, Google News riceve il tuo indirizzo IP e il simbolo del titolo.'],
  pt:['Notícias de ações','Ativar notícias de ações','Desativar notícias de ações','Ao consultar uma ação ou ação tokenizada, o Google Notícias recebe seu endereço IP e o código da ação.'],
  nl:['Aandelennieuws','Aandelennieuws inschakelen','Aandelennieuws uitschakelen','Wanneer je een aandeel of aandelentoken bekijkt, ontvangt Google Nieuws je IP-adres en het beurssymbool.'],
  pl:['Wiadomości giełdowe','Włącz wiadomości giełdowe','Wyłącz wiadomości giełdowe','Gdy przeglądasz akcję lub jej token, Wiadomości Google otrzymują Twój adres IP i symbol giełdowy akcji.'],
  ru:['Новости акций','Включить новости акций','Отключить новости акций','При просмотре акции или её токена Google Новости получают ваш IP-адрес и тикер акции.'],
  tr:['Hisse haberleri','Hisse haberlerini aç','Hisse haberlerini kapat','Bir hisseyi veya hisse tokenini görüntülediğinizde Google Haberler IP adresinizi ve hisse kodunu alır.'],
  ja:['株式ニュース','株式ニュースを有効にする','株式ニュースを無効にする','株式や株式トークンの詳細を表示すると、IP アドレスと銘柄コードが Google ニュースに送信されます。'],
  ko:['주식 뉴스','주식 뉴스 켜기','주식 뉴스 끄기','주식 또는 주식 토큰의 상세 정보를 볼 때 IP 주소와 주식 종목 코드가 Google 뉴스에 전송됩니다.'],
  hi:['शेयर समाचार','शेयर समाचार चालू करें','शेयर समाचार बंद करें','शेयर या उसका टोकन देखते समय Google News को आपका आईपी पता और शेयर का टिकर मिलता है।'],
  id:['Berita saham','Aktifkan berita saham','Nonaktifkan berita saham','Saat Anda melihat saham atau token saham, Google Berita menerima alamat IP Anda dan kode saham.'],
  vi:['Tin cổ phiếu','Bật tin cổ phiếu','Tắt tin cổ phiếu','Khi bạn xem cổ phiếu hoặc token cổ phiếu, Google Tin tức nhận địa chỉ IP của bạn và mã cổ phiếu.'],
  th:['ข่าวหุ้น','เปิดข่าวหุ้น','ปิดข่าวหุ้น','เมื่อคุณดูหุ้นหรือโทเคนหุ้น Google ข่าวสารจะได้รับที่อยู่ IP ของคุณและชื่อย่อหุ้น'],
  ar:['أخبار الأسهم','تفعيل أخبار الأسهم','إيقاف أخبار الأسهم','عند عرض تفاصيل سهم أو رمز يمثّله، تتلقى أخبار Google عنوان IP الخاص بك ورمز السهم.'],
  sw:['Habari za hisa','Washa habari za hisa','Zima habari za hisa','Unapotazama hisa au tokeni ya hisa, Google News hupokea anwani yako ya IP na msimbo wa hisa.'],
  af:['Aandelenuus','Skakel aandelenuus aan','Skakel aandelenuus af','Wanneer jy ’n aandeel of aandeelbewys op die blokketting bekyk, ontvang Google Nuus jou IP-adres en die aandeel se beurskode.'],
  yo:['Ìròyìn ọjà ìpín','Tan ìròyìn ọjà ìpín','Pa ìròyìn ọjà ìpín','Tí o bá wo ìpín ilé iṣẹ́ tàbí tókẹ̀nì rẹ̀, Google News yóò gba àdírẹ́sì IP rẹ àti àmì ìpín náà.']
}
export function stockNewsText(){
  const [name,enable,disable,consent]=stockNewsLabels[locale]||stockNewsLabels.en
  return {name,enable,disable,consent}
}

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

export const cancelQuoteLabel=()=>({'zh-TW':'取消更新','zh-CN':'取消更新',es:'Cancelar','es-419':'Cancelar',fr:'Annuler',
    de:'Abbrechen',it:'Annulla',pt:'Cancelar',nl:'Annuleren',pl:'Anuluj',ru:'Отменить',tr:'İptal',
    ja:'キャンセル',ko:'취소',hi:'रद्द करें',id:'Batal',vi:'Hủy',th:'ยกเลิก',ar:'إلغاء',
    sw:'Ghairi',af:'Kanselleer',yo:'Fagilé'})[locale]||'Cancel update'

// Available immediately, including with previously downloaded language packs.
const watchLabels={
  'zh-TW':['自選清單','加入','移除','上移','下移','尚未加入任何標的','已加入','較前收','搜尋公司、美股或 ETF 代號','編輯自選清單不影響持倉和交易紀錄。'],
  'zh-CN':['自选列表','添加','移除','上移','下移','还没有添加标的','已添加','较前收','搜索公司、美股或 ETF 代码','编辑自选列表不影响持仓和交易记录。'],
  en:['Watchlist','Add','Remove','Move up','Move down','Your watchlist is empty','Added','vs. close','Company, US stock or ETF ticker','Editing your watchlist keeps your holdings and trades intact.'],
  ja:['ウォッチリスト','追加','削除','上へ','下へ','リストは空です','追加済み','前日比','米国株・ETFのティッカー','保有資産や取引履歴には影響しません。'],
  ko:['관심 목록','추가','삭제','위로','아래로','관심 목록이 비어 있습니다','추가됨','전일 대비','미국 주식 또는 ETF 티커','관심 목록만 변경됩니다. 보유 자산과 거래 내역은 유지됩니다.'],
  es:['Favoritos','Añadir','Quitar','Subir','Bajar','Tu lista está vacía','Añadido','vs. cierre','Símbolo de acción o ETF de EE. UU.','Los cambios solo afectan a la lista. Se conservan tus posiciones y operaciones.'],
  fr:['Favoris','Ajouter','Retirer','Monter','Descendre','Votre liste est vide','Ajouté','vs clôture','Symbole boursier américain ou ETF','Seule la liste change. Vos actifs et transactions sont conservés.'],
  de:['Watchlist','Hinzufügen','Entfernen','Nach oben','Nach unten','Deine Watchlist ist leer','Hinzugefügt','zum Schlusskurs','US-Aktien- oder ETF-Kürzel','Nur die Liste ändert sich. Positionen und Transaktionen bleiben erhalten.'],
  it:['Preferiti','Aggiungi','Rimuovi','Sposta su','Sposta giù','La lista è vuota','Aggiunto','vs chiusura','Simbolo azione USA o ETF','Le modifiche riguardano solo la lista. Posizioni e operazioni restano invariate.'],
  pt:['Favoritos','Adicionar','Remover','Subir','Descer','A lista está vazia','Adicionado','vs. fecho','Símbolo de ação ou ETF dos EUA','Apenas a lista é alterada. As posições e transações são mantidas.'],
  nl:['Volglijst','Toevoegen','Verwijderen','Omhoog','Omlaag','Je volglijst is leeg','Toegevoegd','t.o.v. slotkoers','Amerikaans aandeel of ETF-symbool','Alleen de volglijst verandert. Bezittingen en transacties blijven behouden.'],
  pl:['Obserwowane','Dodaj','Usuń','W górę','W dół','Lista jest pusta','Dodano','od zamknięcia','Symbol akcji USA lub ETF','Zmiany dotyczą tylko listy. Pozycje i transakcje pozostają bez zmian.'],
  ru:['Избранное','Добавить','Убрать','Вверх','Вниз','Список пуст','Добавлено','к закрытию','Тикер акции США или ETF','Меняется только список. Активы и сделки сохраняются.'],
  tr:['İzleme listesi','Ekle','Kaldır','Yukarı','Aşağı','Liste boş','Eklendi','kapanışa göre','ABD hissesi veya ETF kodu','Yalnızca liste değişir. Varlıklar ve işlemler korunur.'],
  hi:['वॉचलिस्ट','जोड़ें','हटाएँ','ऊपर ले जाएँ','नीचे ले जाएँ','वॉचलिस्ट खाली है','जोड़ा गया','पिछले बंद भाव से','अमेरिकी शेयर या ETF टिकर','केवल सूची बदलेगी। होल्डिंग और लेनदेन सुरक्षित रहेंगे।'],
  id:['Pantauan','Tambah','Hapus','Naik','Turun','Daftar pantauan kosong','Ditambahkan','vs penutupan','Kode saham AS atau ETF','Hanya daftar yang berubah. Aset dan transaksi tetap tersimpan.'],
  vi:['Theo dõi','Thêm','Xóa','Lên','Xuống','Danh sách trống','Đã thêm','so với đóng cửa','Mã cổ phiếu Mỹ hoặc ETF','Chỉ danh sách thay đổi. Tài sản và giao dịch được giữ nguyên.'],
  th:['รายการติดตาม','เพิ่ม','นำออก','เลื่อนขึ้น','เลื่อนลง','รายการว่าง','เพิ่มแล้ว','เทียบราคาปิด','สัญลักษณ์หุ้นสหรัฐฯ หรือ ETF','เปลี่ยนเฉพาะรายการติดตาม สินทรัพย์และธุรกรรมยังคงเดิม'],
  ar:['قائمة المتابعة','إضافة','إزالة','رفع','خفض','القائمة فارغة','تمت الإضافة','مقابل الإغلاق','رمز سهم أمريكي أو صندوق متداول','تتغير القائمة فقط وتبقى الحيازات والمعاملات كما هي.'],
  sw:['Orodha','Ongeza','Ondoa','Sogeza juu','Sogeza chini','Orodha ni tupu','Imeongezwa','dhidi ya bei ya kufunga','Alama ya hisa ya Marekani au ETF','Orodha pekee itabadilika. Mali na miamala itabaki vilevile.'],
  af:['Dophoulys','Voeg by','Verwyder','Skuif op','Skuif af','Die lys is leeg','Bygevoeg','teenoor sluiting','VSA-aandeel of ETF-simbool','Net die lys verander. Bates en transaksies bly behoue.'],
  yo:['Àtòjọ àkíyèsí','Fi kún','Yọ kúrò','Gbé sókè','Gbé sísàlẹ̀','Àtòjọ ṣófo','A ti fi kún','sí iye ìparí','Àmì ọjà US tàbí ETF','Àtòjọ nìkan ló yí padà. Ohun ìní àti ìdúnàádúrà wà bí wọ́n ti rí.']
}
const listLabels={
  'zh-TW':['管理清單','新增清單','重新命名','刪除清單','已有同名清單，請換個名稱。'],
  'zh-CN':['管理列表','新建列表','重命名','删除列表','已有同名列表，请更换名称。'],
  en:['Manage watchlists','New watchlist','Rename','Delete watchlist','A watchlist with that name already exists.'],
  ja:['リストの管理','リストを追加','名前を変更','リストを削除','同じ名前のリストがすでにあります。'],
  ko:['관심 목록 관리','새 목록','이름 변경','목록 삭제','같은 이름의 목록이 이미 있습니다.'],
  es:['Gestionar listas','Nueva lista','Cambiar nombre','Eliminar lista','Ya existe una lista con ese nombre.'],
  fr:['Gérer les listes','Nouvelle liste','Renommer','Supprimer la liste','Une liste porte déjà ce nom.'],
  de:['Listen verwalten','Neue Liste','Umbenennen','Liste löschen','Eine Liste mit diesem Namen ist bereits vorhanden.'],
  it:['Gestisci elenchi','Nuovo elenco','Rinomina','Elimina elenco','Esiste già un elenco con questo nome.'],
  pt:['Gerir listas','Nova lista','Renomear','Eliminar lista','Já existe uma lista com este nome.'],
  nl:['Lijsten beheren','Nieuwe lijst','Naam wijzigen','Lijst verwijderen','Er bestaat al een lijst met deze naam.'],
  pl:['Zarządzaj listami','Nowa lista','Zmień nazwę','Usuń listę','Lista o tej nazwie już istnieje.'],
  ru:['Управление списками','Новый список','Переименовать','Удалить список','Список с таким названием уже существует.'],
  tr:['Listeleri yönet','Yeni liste','Yeniden adlandır','Listeyi sil','Bu adda bir liste zaten var.'],
  hi:['सूचियाँ प्रबंधित करें','नई सूची','नाम बदलें','सूची हटाएँ','इस नाम की सूची पहले से मौजूद है।'],
  id:['Kelola daftar','Daftar baru','Ubah nama','Hapus daftar','Daftar dengan nama ini sudah ada.'],
  vi:['Quản lý danh sách','Danh sách mới','Đổi tên','Xóa danh sách','Đã có danh sách trùng tên.'],
  th:['จัดการรายการ','สร้างรายการ','เปลี่ยนชื่อ','ลบรายการ','มีรายการชื่อนี้อยู่แล้ว'],
  ar:['إدارة القوائم','قائمة جديدة','إعادة التسمية','حذف القائمة','توجد قائمة بهذا الاسم بالفعل.'],
  sw:['Dhibiti orodha','Orodha mpya','Badilisha jina','Futa orodha','Orodha yenye jina hili tayari ipo.'],
  af:['Bestuur lyste','Nuwe lys','Hernoem','Skrap lys','Daar is reeds ’n lys met hierdie naam.'],
  yo:['Ṣàkóso àwọn àkójọ','Àkójọ tuntun','Yí orúkọ padà','Pa àkójọ rẹ́','Àkójọ kan ti ní orúkọ yìí.']
}
const watchActions={
  'zh-TW':['加入自選清單','多選','長按標的可拖曳排序或移除。'],
  'zh-CN':['添加到自选列表','多选','长按标的可拖动排序或移除。'],
  en:['Add to watchlists','Select multiple','Press and hold an item to reorder or remove it.'],
  ja:['リストに追加','複数選択','銘柄を長押しして並べ替えや削除ができます。'],
  ko:['관심 목록에 추가','여러 개 선택','종목을 길게 눌러 순서를 바꾸거나 삭제하세요.'],
  es:['Añadir a listas','Selección múltiple','Mantén pulsado un elemento para reordenarlo o quitarlo.'],
  fr:['Ajouter aux listes','Sélection multiple','Appuyez longuement sur un élément pour le déplacer ou le retirer.'],
  de:['Zu Watchlists hinzufügen','Mehrfachauswahl','Eintrag gedrückt halten, um ihn zu verschieben oder zu entfernen.'],
  it:['Aggiungi alle liste','Selezione multipla','Tieni premuto un elemento per spostarlo o rimuoverlo.'],
  pt:['Adicionar às listas','Seleção múltipla','Mantenha um item pressionado para o mover ou remover.'],
  nl:['Toevoegen aan volglijsten','Meerdere selecteren','Houd een item ingedrukt om het te verplaatsen of te verwijderen.'],
  pl:['Dodaj do list','Wybierz wiele','Przytrzymaj pozycję, aby ją przesunąć lub usunąć.'],
  ru:['Добавить в списки','Выбрать несколько','Нажмите и удерживайте элемент, чтобы переместить или удалить его.'],
  tr:['Listelere ekle','Çoklu seçim','Taşımak veya kaldırmak için öğeye basılı tutun.'],
  hi:['वॉचलिस्ट में जोड़ें','एक से ज़्यादा चुनें','क्रम बदलने या हटाने के लिए आइटम को दबाकर रखें।'],
  id:['Tambahkan ke daftar','Pilih beberapa','Tekan lama item untuk memindahkan atau menghapusnya.'],
  vi:['Thêm vào danh sách','Chọn nhiều','Nhấn giữ một mục để đổi vị trí hoặc xóa.'],
  th:['เพิ่มในรายการติดตาม','เลือกหลายรายการ','แตะค้างเพื่อย้ายหรือนำออก'],
  ar:['إضافة إلى قوائم المتابعة','تحديد متعدد','اضغط مطولاً على عنصر لنقله أو إزالته.'],
  sw:['Ongeza kwenye orodha','Chagua kadhaa','Bonyeza na ushikilie kipengee ili kukihamisha au kukiondoa.'],
  af:['Voeg by dophoulyste','Kies verskeie','Druk en hou ’n item in om dit te skuif of te verwyder.'],
  yo:['Fi kún àwọn àtòjọ','Yan púpọ̀','Tẹ ohun kan mọ́lẹ̀ láti yí ipò rẹ̀ padà tàbí láti yọ ọ́.']
}
export function watchText(){
  const code=locale==='es-419'?'es':locale
  const [title,add,remove,up,down,empty,added,close,ticker,hint]=watchLabels[code]||watchLabels.en
  const [manage,create,rename,deleteList,duplicate]=listLabels[code]||listLabels.en
  const [addTo,multi,hold]=watchActions[code]||watchActions.en
  return {title,add,remove,up,down,empty,added,close,ticker,hint,manage,create,rename,deleteList,duplicate,addTo,multi,hold}
}
