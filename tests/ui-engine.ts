import {chromium,webkit} from 'playwright-core'
import {mkdirSync} from 'node:fs'

export const useWebKit=process.argv.includes('--webkit')
export const shots=useWebKit?'.tmp/webkit-screens':'.tmp/screens'
export const touch=useWebKit?{isMobile:true,hasTouch:true}:{}
export function launchUI(){
  mkdirSync(shots,{recursive:true})
  if(useWebKit)return webkit.launch({executablePath:process.env.HELIU_WEBKIT||undefined})
  return chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',
    args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--no-first-run','--disable-background-networking']})
}
