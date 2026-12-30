import {tr} from './i18n.ts'
// This channel is separate from the host/session HTTP client. GitHub never
// receives a bearer token, local path, version, device ID or room information.
import {createHash,createPublicKey,randomUUID,verify} from 'node:crypto'
import {open,link,unlink,writeFile} from 'node:fs/promises'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {join} from 'node:path'
import {releaseProject,releaseRoot,updateKey,manifestName,packages,stableVersion,newer,versionPattern} from '../shared/updates.ts'
import type {Release} from '../shared/updates.ts'
import {roomVersion} from '../shared/types.ts'
import {ClientError,insist,obj} from './validate.ts'

const invalid=()=>tr('更新清单签名或内容无效，已停止更新。')
const offline=()=>tr('无法从 GitHub 获取更新，请检查网络后重试。')
const mismatch=()=>tr('安装包大小或 SHA-256 校验失败，已丢弃下载。')
const cap=32768
const publicKey=createPublicKey({key:Buffer.from(updateKey,'base64'),type:'spki',format:'der'})
const safeVersion=new RegExp('^v'+versionPattern+'$')
function base64(value:unknown){
  insist(typeof value==='string'&&value.length>0&&value.length<=cap,invalid())
  const bytes=Buffer.from(value,'base64')
  insist(bytes.toString('base64')===value,invalid())
  return bytes
}
export function parseManifest(bytes:Buffer,key=publicKey):Release{
  try{
    insist(bytes.length<=cap,invalid())
    const outer=obj(JSON.parse(bytes.toString('utf8')))
    const data=base64(outer.payload)
    insist(verify('sha256',data,key,base64(outer.signature)),invalid())
    const r=obj(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data)))
    insist(r.project===releaseProject&&r.schema===1&&stableVersion(r.version),invalid())
    insist(typeof r.windowsSigned==='boolean'&&typeof r.macNotarized==='boolean',invalid())
    for(const notes of r.notesEn===undefined?[r.notes]:[r.notes,r.notesEn]){
      insist(Array.isArray(notes)&&notes.length>=1&&notes.length<=8&&notes.every(n=>
        typeof n==='string'&&n.length>0&&n.length<=200&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(n)),invalid())
    }
    const f=obj(r.files)
    insist(Object.keys(f).length===packages.length,invalid())
    for(const name of packages){
      const entry=obj(f[name])
      insist(Object.keys(entry).length===2&&typeof entry.size==='number'&&Number.isSafeInteger(entry.size)&&entry.size>0&&
        entry.size<=512*1024*1024&&typeof entry.sha256==='string'&&/^[a-f0-9]{64}$/.test(entry.sha256),invalid())
    }
    return r as unknown as Release
  }catch{throw new ClientError(invalid())}
}
// At most a release-tag redirect followed by a GitHub asset redirect.
// Never echo a CDN's signed URL in errors or logs.
export function redirect(url:URL,file:string,step:number){
  if(url.protocol!=='https:'||url.port||url.username||url.password||url.hash)return false
  if(url.hostname==='github.com'){
    const prefix='/'+releaseProject+'/releases/download/'
    const [tag,name,...extra]=url.pathname.slice(prefix.length).split('/')
    return step===0&&file===manifestName&&url.pathname.startsWith(prefix)&&safeVersion.test(tag)&&name===file&&!extra.length&&!url.search
  }
  return ['release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(url.hostname)&&
    step<2&&/^\/github-production-release-asset(?:-|\/)/.test(url.pathname)
}
async function read(file:string,version:string|undefined,signal:AbortSignal,limit:number,write:(chunk:Uint8Array)=>Promise<void>,transport=fetch){
  let url=new URL(releaseRoot+(version?'/download/v'+version:'/latest/download')+'/'+file)
  let received=0,tag=''
  for(let step=0;step<=2;step++){
    const response=await transport(url,{redirect:'manual',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal,
      headers:{'User-Agent':'Heliu-Updater','Accept':'application/octet-stream','Accept-Encoding':'identity'}})
    if([301,302,303,307,308].includes(response.status)){
      await response.body?.cancel()
      const next=new URL(response.headers.get('location')??'',url)
      insist(url.hostname==='github.com'&&redirect(next,file,step),offline())
      if(next.hostname==='github.com')tag=next.pathname.split('/').at(-2)!.slice(1)
      url=next
      continue
    }
    const body=response.body
    if(!body||response.status!==200||Number(response.headers.get('content-length')??0)>limit){
      await body?.cancel()
      throw new ClientError(response.status===200?mismatch():offline())
    }
    const reader=body.getReader()
    try{
      while(true){
        const {done,value}=await reader.read()
        if(done)break
        received+=value.length
        insist(received<=limit,mismatch())
        await write(value)
      }
    }finally{await reader.cancel().catch(()=>{})}
    return {received,tag}
  }
  throw new ClientError(offline())
}
export async function checkRelease(transport=fetch){
  try{
    const chunks:Uint8Array[]=[]
    const {tag}=await read(manifestName,undefined,AbortSignal.timeout(18000),cap,async b=>{chunks.push(b)},transport)
    const release=parseManifest(Buffer.concat(chunks))
    insist(!tag||tag===release.version,invalid())
    return release
  }catch(e){throw e instanceof ClientError?e:new ClientError(offline())}
}
// Preserve OS download-origin checks. A failed mark aborts the save rather
// than leaving an executable that the OS would treat as locally authored.
async function markInternetFile(path:string,file:string,version:string){
  if(process.platform==='win32'){
    const origin=releaseRoot+'/download/v'+version+'/'+file
    await writeFile(path+':Zone.Identifier','[ZoneTransfer]\r\nZoneId=3\r\nHostUrl='+origin+'\r\n')
  }else if(process.platform==='darwin'){
    const value=['0083',Math.floor(Date.now()/1000).toString(16),'Heliu',randomUUID()].join(';')
    const options={env:{PATH:'/usr/bin:/bin'},timeout:8000,maxBuffer:4096}
    const run=promisify(execFile)
    await run('/usr/bin/xattr',['-w','com.apple.quarantine',value,path],options)
    const {stdout}=await run('/usr/bin/xattr',['-p','com.apple.quarantine',path],options)
    insist(stdout.trim()===value,tr('无法保留 macOS 下载来源标记，请使用本地下载目录。'))
  }
}
export async function downloadRelease(release:Release,file:string,folder:string,
    options:{signal?:AbortSignal;progress?:(n:number)=>void;transport?:typeof fetch}={}){
  insist(newer(release.version,roomVersion)&&packages.includes(file),tr('此版本或平台不支持更新。'))
  const entry=release.files[file]
  const target=join(folder,file.replace(/^Heliu-/,'Heliu-'+release.version+'-'))
  const scratch=join(folder,'.heliu-'+randomUUID()+'.part')
  const signal=AbortSignal.any([AbortSignal.timeout(15*60*1000),...(options.signal?[options.signal]:[])])
  const digest=createHash('sha256')
  let made=false,received=0
  try{
    const handle=await open(scratch,'wx',0o600)
    made=true
    try{
      await read(file,release.version,signal,entry.size,async b=>{
        await handle.writeFile(b)
        digest.update(b)
        received+=b.byteLength
        options.progress?.(received)
      },options.transport)
      insist(received===entry.size&&digest.digest('hex')===entry.sha256,mismatch())
      await handle.sync()
    }finally{await handle.close()}
    signal.throwIfAborted()
    await markInternetFile(scratch,file,release.version)
    signal.throwIfAborted()
    // Link after verification. This cannot replace an existing file or symlink.
    await link(scratch,target)
    return target
  }catch(e){
    if(e instanceof ClientError)throw e
    if((e as NodeJS.ErrnoException).code==='EEXIST')throw new ClientError(tr('该版本的文件已存在，请换一个空目录。'))
    if(['EXDEV','ENOTSUP','EPERM','EINVAL'].includes((e as NodeJS.ErrnoException).code||''))
      throw new ClientError(tr('此目录不支持安全保存，请改用本机的下载目录。'))
    if(signal.aborted)throw new ClientError(options.signal?.aborted?tr('已取消下载。'):tr('下载超时，请重试。'))
    throw new ClientError(tr('下载失败。请检查网络、可用空间和目标目录的写入权限。'))
  }finally{if(made)await unlink(scratch).catch(()=>{})}
}
