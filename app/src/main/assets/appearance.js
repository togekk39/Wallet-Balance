import {esc,icon} from './icons.js'
import {uiText} from './language.js'

export const themes={light:'淺色',dark:'深色',oled:'OLED 純黑'}

export function themeChoices(current,choices=themes){
  return Object.entries(choices).map(([id,name])=>
    `<button type="button" class="themeChoice" data-action="theme" data-id="${id}" aria-pressed="${id===current}">
      <span class="swatch ${id}"></span>${esc(uiText(name))}<span class="stretch"></span>${id===current?icon('check'):''}
    </button>`).join('')
}
