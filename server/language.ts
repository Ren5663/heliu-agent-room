import {AsyncLocalStorage} from 'node:async_hooks'
import {languageOf,preferred,useLanguageSource} from '../shared/language.ts'
import type {Language} from '../shared/language.ts'

// A request, scheduled turn or desktop command owns its own locale. Two
// devices may use the same Node process in different languages concurrently.
const scope=new AsyncLocalStorage<Language>()
let fallback:Language='zh'
/** For native UI events outside of a desktop request, in a single-window shell. */
export function setDesktopLanguage(value:Language){fallback=value}
useLanguageSource(()=>scope.getStore()??fallback)
export function inLanguage<T>(choice:unknown,run:()=>T):T {
  return scope.run(choice==='en'?'en':'zh',run)
}

export function terminalLanguage(env:NodeJS.ProcessEnv):Language{
  return preferred([env.HELIU_LANG??'',env.LC_ALL||env.LC_MESSAGES||env.LANG||''])
}
export function requestLanguage(header?:string):Language{
  if(!header||header.length>512)return 'zh'
  let choice:Language='zh',weight=0
  for(const entry of header.split(',')){
    const parts=/^\s*([a-z]{2}(?:-[a-z\d]{1,8})*)\s*(?:;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/i.exec(entry)
    if(!parts)continue
    const lang=languageOf(parts[1]),q=Number(parts[2]??1)
    if(lang&&q>weight){choice=lang;weight=q}
  }
  return choice
}
