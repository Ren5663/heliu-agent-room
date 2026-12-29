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
