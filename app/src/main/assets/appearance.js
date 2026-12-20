import {esc,icon} from './icons.js'
import {uiText} from './language.js'

export const themes={light:'淺色',dark:'深色',oled:'OLED 純黑'}
export const isTheme=id=>typeof id==='string'&&Object.hasOwn(themes,id)
export function appTheme(){
  const id=document.documentElement.dataset.theme
  return isTheme(id)?id:undefined
}

export function themeChoices(current,choices=themes,app){
  return Object.entries(choices).map(([id,name])=>
    `<button type="button" class="themeChoice" data-action="theme" data-id="${id}" aria-pressed="${id===current}">
      <span class="swatch ${id==='app'&&isTheme(app)?app:id}"></span>${esc(uiText(name))}<span class="stretch"></span>${id===current?icon('check'):''}
    </button>`).join('')
}
