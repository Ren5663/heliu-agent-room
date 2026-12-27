import {readFile,readdir} from 'node:fs/promises'

// esbuild lists only the modules included in a target. Never bundle build tool
// directories or sweep unrelated files from a developer's machine.
export async function notices(...builds) {
  const modules=new Set()
  for(const build of builds)for(const path of Object.keys(build.metafile.inputs)){
    if(!path.startsWith('node_modules/'))continue
    const key=path.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1]
    if(key)modules.add(key)
  }
  const result=new Map()
  for(const dir of [...modules].sort()){
    const {name,version}=JSON.parse(await readFile(dir+'/package.json','utf8'))
    const key=name+' '+version
    let text
    if(name==='qrcode-generator'){
      text=(await readFile('node_modules/react/LICENSE','utf8')).replace(/^Copyright.*$/m,'Copyright (c) 2009 Kazuhiko Arase')
    }else{
      const file=(await readdir(dir)).sort().find(f=>/^licen[cs]e((\.|-)[^/]+)?$/i.test(f))
      if(!file)throw new Error('Missing third-party license: '+name)
      text=await readFile(dir+'/'+file,'utf8')
    }
    result.set(key,key+'\n\n'+text.trim()+'\n')
  }
  return [...result.values()].join('\n---------------\n\n')
}
