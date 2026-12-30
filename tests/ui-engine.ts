import {chromium,webkit} from 'playwright-core'
import {mkdirSync} from 'node:fs'
import type {Page} from 'playwright-core'
import AxeBuilder from '@axe-core/playwright'

export async function auditUI(page:Page){
  const {violations}=await new AxeBuilder({page})
    .withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze()
  return violations.filter(v=>v.impact==='serious'||v.impact==='critical'||v.id==='target-size')
}

export const useWebKit=process.argv.includes('--webkit')
export const shots=useWebKit?'.tmp/webkit-screens':'.tmp/screens'
export const touch=useWebKit?{isMobile:true,hasTouch:true}:{}
export function launchUI(){
  mkdirSync(shots,{recursive:true})
  if(useWebKit)return webkit.launch({executablePath:process.env.HELIU_WEBKIT||undefined})
  return chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',
    args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--no-first-run','--disable-background-networking']})
}

// Capture the same screen in both languages, including dialogs that remain
// open during a change in another tab. Only synthetic fixtures reach this path.
export async function alternateView(p:Page,name:string){
  const root=p.locator('html')
  const original=await root.getAttribute('lang')
  const next=original==='zh-CN'?'en':'zh'
  const before=await p.evaluate(()=>localStorage.getItem('heliu.language'))
  const dialogs=await p.locator('dialog[open]').count()
  const change=async(value:string|null,expected:string)=>{
    await p.evaluate(choice=>{
      const key='heliu.language'
      const oldValue=localStorage.getItem(key)
      if(choice===null)localStorage.removeItem(key)
      else localStorage.setItem(key,choice)
      window.dispatchEvent(new StorageEvent('storage',{key,oldValue,newValue:choice}))
    },value)
    await p.locator('html[lang="'+expected+'"]').waitFor({state:'attached'})
    await p.evaluate(async()=>{
      await document.fonts.ready
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
    })
    if(await p.locator('dialog[open]').count()!==dialogs)throw Error('Language change closed a dialog on '+name)
    const overflow=await p.evaluate(()=>Array.from(document.querySelectorAll('html,body,dialog[open],.modalcontent,.work,.barhead,.st-tiles,.personal'))
      .filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+2).map(el=>el.className||el.tagName))
    if(overflow.length)throw Error('Language change caused overflow on '+name+' in '+overflow.join(', '))
  }
  try{
    await change(next,next==='zh'?'zh-CN':'en-US')
    await p.screenshot({path:shots+'/'+(next==='en'?'en-':'zh-')+name+'.png',animations:'disabled'})
  }finally{
    await change(before,original!)
  }
}
