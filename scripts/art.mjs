// The source archive includes the rendered application icon so that Windows
// and macOS owners can build the desktop app without a separate Chromium.
import {mkdirSync,copyFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
export function artwork(){
  const icons='.tmp/icons'
  mkdirSync(icons,{recursive:true})
  if(process.env.HELIU_NEW_ICONS==='1')execFileSync(process.execPath,['scripts/icon.mjs',icons+'/heliu.ico',icons],{stdio:'inherit'})
  else for(const f of [16,24,32,48,64,128,256,512,1024,'ios'].map(n=>n+'.png').concat('heliu.ico')){
    copyFileSync('clients/art/'+f,icons+'/'+f)
  }
  return icons
}
