import {index} from './vendor/marks.js'
import {packs} from './language.js'
import {call} from './bridge.js'

const pending=new Map(),cooldown=new Map(),loaded=new Map()
async function load(key){
  const name='marks-'+index[key]
  if(loaded.has(name))return loaded.get(name)[key]
  if(!packs.logos&&!packs.cached.includes(name)||Date.now()<cooldown.get(name))return
  if(!pending.has(name)){
    pending.set(name,call('logos',name).then(raw=>{
      const entries=JSON.parse(raw)
      if(loaded.size>=8)loaded.delete(loaded.keys().next().value)
      loaded.set(name,entries)
      if(!packs.cached.includes(name))packs.cached.push(name)
      return entries
    }).catch(()=>{cooldown.set(name,Date.now()+30000)}).finally(()=>pending.delete(name)))
  }
  const entries=await pending.get(name)
  return entries?.[key]
}
async function paint(el){
  const key=el.dataset.logo
  if(!el.isConnected||!index[key])return
  const src=await load(key)
  if(!el.isConnected||!/^data:image\/(?:png|svg\+xml);base64,[a-z0-9+/]+=*$/i.test(src))return
  const img=new Image()
  img.alt=''
  img.onload=()=>{
    if(!el.isConnected||el.dataset.logo!==key)return
    el.firstElementChild.replaceWith(img)
    el.classList.add('hasLogo')
    delete el.dataset.logo
  }
  img.src=src
}
export function observeLogos(){
  const observer=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries)if(isIntersecting)paint(target)
  },{rootMargin:'120px'})
  function visit(node,added){
    if(node.nodeType!==1)return
    const register=el=>added?observer.observe(el):observer.unobserve(el)
    if(node.matches('.mark'))register(node)
    node.querySelectorAll(added?'[data-logo]':'.mark').forEach(register)
  }
  new MutationObserver(changes=>{
    for(const change of changes){
      change.removedNodes.forEach(node=>visit(node,false))
      change.addedNodes.forEach(node=>visit(node,true))
    }
  }).observe(document.body,{childList:true,subtree:true})
  visit(document.body,true)
}
