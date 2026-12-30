import {useSyncExternalStore} from 'react'
import {preferred,tag,useLanguageSource} from '../shared/language.ts'
import type {Language,LanguageChoice} from '../shared/language.ts'

export const styles=['pixel','hills','bau','space','flora','deco'] as const
export type Art=typeof styles[number]
type Mode='light'|'dark'
interface Choices {art:Art;theme:Mode;language:LanguageChoice}
interface Display extends Choices {current:Language;saved:boolean}
export function resolveDisplay(values:Partial<Record<keyof Choices,string|null>>,languages:readonly string[]):Display{
  const {art,theme,language}=values
  const choice=language==='zh'||language==='en'?language:'auto'
  return {
    art:styles.find(a=>art===a)??'pixel',
    theme:theme==='dark'?'dark':'light',
    language:choice,current:choice==='auto'?preferred(languages,'en'):choice,saved:true
  }
}

const listeners=new Set<()=>void>()
const subscribe=(fn:()=>void)=>{listeners.add(fn);return()=>{listeners.delete(fn)}}
let state:Display=resolveDisplay({},[])
const languages=()=>navigator.languages?.length?navigator.languages:[navigator.language]
const onDevice=new Set(['heliu.language','heliu.art','heliu.theme'])
function load(){
  try{
    return resolveDisplay({
      art:localStorage.getItem('heliu.art'),
      theme:localStorage.getItem('heliu.theme'),
      language:localStorage.getItem('heliu.language')
    },languages())
  }catch{return resolveDisplay({},languages())}
}
function apply(next:Display){
  state=next
  const root=document.documentElement
  root.lang=tag(state.current)
  root.dataset.art=state.art
  root.dataset.theme=state.theme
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
  let initial=load()
  if(location.protocol==='heliu-ios:'&&location.hostname==='app'){
    const native=window as Window&{webkit?:{messageHandlers?:{heliuDisplay?:DisplayPort}}}
    port=native.webkit?.messageHandlers?.heliuDisplay
    if(port)try{
      const stored=await port.postMessage('read')
      if(stored&&typeof stored==='object')initial=resolveDisplay(stored,languages())
    }catch{initial.saved=false}
  }
  apply(initial)
  window.addEventListener('storage',e=>{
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
