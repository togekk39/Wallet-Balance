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
