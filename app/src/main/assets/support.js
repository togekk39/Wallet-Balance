// Use the same preference as the native window before the first paint.
document.documentElement.dataset.theme = window.Luma && window.Luma.appearance
  ? window.Luma.appearance() : 'light'

// This small classic script also runs on old Android System WebView versions
// that cannot load a module or parse BigInt quantities.
setTimeout(function () {
  var label = document.querySelector('.boot small')
  if (label) label.textContent = '載入時間較長。若畫面持續停在此處，請更新 Android System WebView 並重新啟動 App。'
}, 15000)
