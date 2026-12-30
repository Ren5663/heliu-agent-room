/** UI language is device-local. A server/desktop process installs an
 * async-context reader once, never a "current user" global. */
export type Language='zh'|'en'
export type LanguageChoice=Language|'auto'
export const tag=(lang:Language)=>lang==='zh'?'zh-CN':'en-US'

export function languageOf(value:unknown):Language|undefined {
  if(typeof value!=='string')return
  const m=/^(zh|en)(?:[-_][a-z\d]{1,8})*(?:[.@][\w-]+)?$/i.exec(value.trim())
  if(m)return m[1].toLowerCase() as Language
}
export function preferred(languages:readonly string[],fallback:Language='zh'):Language {
  for(const item of languages){
    const match=languageOf(item)
    if(match)return match
  }
  return fallback
}
let read:()=>Language=()=> 'zh'
export function useLanguageSource(source:()=>Language){read=source}
export const language=():Language=>read()
export const locale=()=>tag(read())

type Value=string|number|boolean|null|undefined
const placeholder=/\{(\d+)(?::([^{}|]*)\|([^{}|]*))?\}/g
/** Only catalog text is interpreted. In particular, a replacement containing
 * dollar signs, braces, HTML or Unicode is never evaluated a second time. */
export function formatMessage(template:string,values:readonly Value[]):string{
  if(!values.length)return template
  return template.replace(placeholder,(token,index:string,one?:string,many?:string)=>{
    if(+index>=values.length)return token
    const value=values[+index]
    if(one!==undefined&&many!==undefined)return Number(value)===1?one:many
    return value==null||typeof value==='boolean'?'':String(value)
  })
}
export function translator<const D extends Record<string,string>>(en:D){
  return function tr(key:keyof D & string,...values:Value[]):string{
    const template=language()==='en'&&Object.hasOwn(en,key)?en[key]:key
    return formatMessage(template,values)
  }
}
