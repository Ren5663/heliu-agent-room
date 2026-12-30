import {tr} from './i18n.ts'
import type {InputFile} from '../shared/types.ts'

export async function attachText(files:InputFile[],chosen:FileList,more=true){
  const all=[...files]
  let bytes=all.reduce((n,f)=>n+new Blob([f.content]).size,0)
  for(const file of chosen){
    if(file.size>384*1024||bytes+file.size>(more?1:12)*1024*1024||all.length>=(more?12:1800)){
      throw new Error(more?tr('最多添加 12 份文本，每份不超过 384 KiB，合计不超过 1 MiB。'):tr('最多添加 1,800 份文本，每份不超过 384 KiB，合计不超过 12 MiB。'))
    }
    if(all.some(f=>f.path===file.name))throw new Error(tr('你已经添加了 {0}。',file.name))
    if(/^(?:\.env.*|\.netrc|\.npmrc|id_rsa|id_ed25519|credentials?\.json|auth\.json|.*\.(?:key|p12|pfx|pem|kdbx))$/i.test(file.name))throw new Error(tr('请移除密钥或登录配置文件。'))
    const content=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer())
    if(content.includes('\0'))throw new Error(tr('附件只支持 UTF-8 文本。'))
    all.push({path:file.name,content});bytes+=file.size
  }
  return all
}
