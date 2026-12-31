import {useSyncExternalStore} from 'react'
import {firstFrame,priorInstall,setBarIcons} from './window-frame.ts'
import {preferred,tag,useLanguageSource} from '../shared/language.ts'
import type {Language,LanguageChoice} from '../shared/language.ts'

export const styles=['glass','pixel','hills','bau','space','flora','deco'] as const
export type Art=typeof styles[number]
type Mode='light'|'dark'
interface Choices {art:Art;theme:Mode;language:LanguageChoice}
interface Display extends Choices {current:Language;saved:boolean}
export function resolveDisplay(values:Partial<Record<keyof Choices,string|null>>,languages:readonly string[],prior=false):Display{
  const {art,theme,language}=values
  const choice=language==='zh'||language==='en'?language:'auto'
  return {
    art:styles.find(a=>art===a)??(prior||art||theme||language?'pixel':'glass'),
    theme:theme==='dark'?'dark':'light',
    language:choice,current:choice==='auto'?preferred(languages,'en'):choice,saved:true
  }
}

const listeners=new Set<()=>void>()
const subscribe=(fn:()=>void)=>{listeners.add(fn);return()=>{listeners.delete(fn)}}
let state:Display=resolveDisplay({},[])
const languages=()=>navigator.languages?.length?navigator.languages:[navigator.language]
const onDevice=new Set(['heliu.language','heliu.art','heliu.theme'])
// Version 2.2 did not write the default. Look only at the names of Heliu
// keys, never their contents. Remember the choice before the first host opens.
function priorStorage(){
  for(const store of [localStorage,sessionStorage]){
    for(let n=0;n<store.length;n++)if(store.key(n)?.startsWith('heliu.'))return true
  }
  return false
}
function load(first?:boolean){
  try{
    const art=localStorage.getItem('heliu.art')
    const resolved=resolveDisplay({
      art,
      theme:localStorage.getItem('heliu.theme'),
      language:localStorage.getItem('heliu.language')
    },languages(),first===true||(!art&&priorStorage()))
    if(!art&&first!==undefined){
      try{localStorage.setItem('heliu.art',resolved.art)}catch{resolved.saved=false}
    }
    return resolved
  }catch{return {...resolveDisplay({},languages(),first),saved:false}}
}
let restoreHover=0
function swapColors(root:HTMLElement){
  // Midway between light-on-dark and dark-on-light, both colors can be
  // almost identical. Swap them in one paint, including on a second tab.
  // Movement, direct manipulation and press feedback stay independent.
  cancelAnimationFrame(restoreHover)
  root.style.setProperty('--ink-time','0ms')
  restoreHover=requestAnimationFrame(()=>{
    restoreHover=requestAnimationFrame(()=>{
      root.style.removeProperty('--ink-time')
      restoreHover=0
    })
  })
}
function apply(next:Display){
  const root=document.documentElement
  if(state.theme!==next.theme||state.art!==next.art)swapColors(root)
  state=next
  root.lang=tag(state.current)
  root.dataset.art=state.art
  root.dataset.theme=state.theme
  setBarIcons(state.theme==='dark')
  const meta=document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if(meta)meta.content=getComputedStyle(root).getPropertyValue('--surface').trim()||'#fbf9ff'
  for(const fn of listeners)fn()
}
// The iOS shell intentionally discards WebKit storage on exit. Its separate
// display port accepts only the three fixed, public preferences, never a URL.
interface DisplayPort {postMessage:(request:'read'|Choices)=>Promise<unknown>}
let port:DisplayPort|undefined
export async function initDisplay(){
  useLanguageSource(()=>state.current)
  const ios=location.protocol==='heliu-ios:'&&location.hostname==='app'
  const prior=ios?false:await priorInstall()
  let initial=ios?resolveDisplay({},languages()):load(prior)
  if(ios){
    const native=window as Window&{webkit?:{messageHandlers?:{heliuDisplay?:DisplayPort}}}
    port=native.webkit?.messageHandlers?.heliuDisplay
    if(port)try{
      const stored=await port.postMessage('read')
      if(stored&&typeof stored==='object')initial=resolveDisplay(stored,languages())
    }catch{initial.saved=false}
  }
  apply(initial)
  // The Android port can arrive after the loading screen. Do not write a
  // default until the shell tells us whether this is an upgrade.
  if(prior===undefined)void firstFrame.then(upgraded=>apply(load(upgraded)))
  if(!port)window.addEventListener('storage',e=>{
    if(e.key===null||onDevice.has(e.key))apply(load())
  })
  window.addEventListener('languagechange',()=>{
    if(state.language==='auto')apply({...state,current:preferred(languages(),'en')})
  })
}
export function setDisplay<K extends keyof Choices>(key:K,value:Choices[K]){
  const next=resolveDisplay({...state,[key]:value},languages())
  if(port){
    apply(next)
    const {art,theme,language}=next
    void port.postMessage({art,theme,language}).catch(()=>false).then(ok=>{
      if(ok!==true&&state===next)apply({...next,saved:false})
    })
  }else{
    try{localStorage.setItem('heliu.'+key,next[key])}catch{next.saved=false}
    apply(next)
  }
}
export function useDisplay(){return useSyncExternalStore(subscribe,()=>state)}
