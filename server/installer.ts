import {tr} from './i18n.ts'
import {createHash} from 'node:crypto'
import {createReadStream,createWriteStream,chmodSync,lstatSync,mkdirSync,existsSync,renameSync,openSync,readSync,closeSync} from 'node:fs'
import {join} from 'node:path'
import {get} from 'node:https'
import type {IncomingMessage} from 'node:http'
import {Readable,Transform} from 'node:stream'
import type {Writable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {createGunzip} from 'node:zlib'
import {extract} from 'tar-stream'
import {insist,ClientError} from './validate.ts'
import {tools,locate,managedPaths,managedEnvironment,toolReport} from './paths.ts'
import type {Tool} from './paths.ts'
import {tempDir} from './process.ts'
import {releases} from './releases.ts'

export interface Release {version:string;url:string;format:'tgz'|'raw';sha:string;size?:number}
export interface Progress {phase:'download'|'check'|'unpack';bytes:number;total?:number}
type Update=(p:Progress)=>void
const maxBytes=512*1024*1024
const maxInflated=1400*1024*1024
export function release(tool:Tool,os=process.platform,arch=process.arch):Release {
  const entry=releases[(os+'-'+arch) as keyof typeof releases]
  insist(entry&&tools.includes(tool),tr('此平台暂不支持一键安装，可手动选择已安装的 CLI。'))
  return entry[tool]
}
export function installChoices(){
  return Object.fromEntries(tools.map(tool=>{
    const s=release(tool)
    return [tool,{version:s.version,site:new URL(s.url).hostname,size:s.size}]
  }))
}
export function allowedDownload(target:URL,tool:Tool,redirect=false){
  if(target.protocol!=='https:'||target.username||target.password||target.port||target.hash)return false
  if(tool==='codex')return redirect?target.hostname==='release-assets.githubusercontent.com':
    target.hostname==='github.com'&&target.pathname.startsWith('/openai/codex/releases/download/')
  if(tool==='agy')return target.hostname==='storage.googleapis.com'&&target.pathname.startsWith('/antigravity-public/antigravity-cli/')
  return tool==='claude'&&target.hostname==='downloads.claude.ai'&&target.pathname.startsWith('/claude-code-releases/')
}
async function fetchArtifact(link:string,tool:Tool,signal:AbortSignal,depth=0):Promise<IncomingMessage>{
  const target=new URL(link)
  insist(depth<=3&&allowedDownload(target,tool,depth>0),tr('已阻止非官方的下载地址。'))
  const res=await new Promise<IncomingMessage>((resolve,reject)=>{
    const req=get(target,{agent:false,rejectUnauthorized:true,minVersion:'TLSv1.2',signal,
      headers:{'User-Agent':'Heliu-CLI-Setup','Accept-Encoding':'identity','Accept':'application/octet-stream',Connection:'close'}},resolve)
    req.setTimeout(45000,()=>req.destroy(new Error('Download timed out')))
    req.once('error',reject)
  })
  if([301,302,303,307,308].includes(res.statusCode??0)&&res.headers.location){
    res.destroy()
    return fetchArtifact(new URL(res.headers.location,target).toString(),tool,signal,depth+1)
  }
  if(res.statusCode!==200){res.destroy();throw new ClientError(tr('官方下载不可用，请稍后重试或检查新版合流。'))}
  return res
}
function folder(path:string){
  if(!existsSync(path))mkdirSync(path,{mode:0o700})
  const st=lstatSync(path)
  insist(st.isDirectory()&&!st.isSymbolicLink()&&(process.platform==='win32'||(!(st.mode&0o077)&&st.uid===process.getuid?.())),tr('CLI 存储目录必须为当前用户独有。'))
}
function limit(max:number,onChunk?:(chunk:Buffer,n:number)=>void){
  let size=0
  return new Transform({transform(chunk:Buffer,_encoding,cb){
    size+=chunk.length
    if(size>max){cb(new ClientError(tr('安装包超过大小限制。')));return}
    onChunk?.(chunk,size)
    cb(null,chunk)
  }})
}
function verifyNative(file:string){
  const head=Buffer.alloc(128)
  const fd=openSync(file,'r')
  const arm=process.arch==='arm64'
  let valid=false
  try{
    if(readSync(fd,head,0,head.length,0)===head.length){
      const magic=head.readUInt32LE(0)
      if(process.platform==='win32'&&head.readUInt16LE(0)===0x5a4d){
        const at=head.readUInt32LE(60)
        const header=Buffer.alloc(6)
        valid=at>=64&&at<=1024*1024&&readSync(fd,header,0,6,at)===6&&
          header.readUInt32LE(0)===0x4550&&header.readUInt16LE(4)===(arm?0xaa64:0x8664)
      }else if(process.platform==='darwin'){
        // Published macOS downloads are architecture-specific. Accept a universal
        // binary only if its slice table actually contains this CPU.
        const cpu=arm?0x100000c:0x1000007
        if(magic===0xfeedfacf)valid=head.readUInt32LE(4)===cpu
        if(magic===0xbebafeca||magic===0xbfbafeca){
          const step=magic===0xbebafeca?20:32
          const n=head.readUInt32BE(4)
          for(let i=0;i<n&&n<=32;i++){
            const word=Buffer.alloc(4)
            if(readSync(fd,word,0,4,8+step*i)===4&&word.readUInt32BE()===cpu)valid=true
          }
        }
      }else if(process.platform==='linux'){
        valid=magic===0x464c457f&&head.readUInt16LE(18)===(arm?183:62)
      }
    }
  }finally{closeSync(fd)}
  insist(valid,tr('安装包没有包含当前系统的可执行程序。'))
}
async function extractPackage(file:string,program:string,tool:Tool,signal:AbortSignal){
  const unpack=extract()
  const decompress=pipeline(createReadStream(file),createGunzip(),limit(maxInflated),unpack as unknown as Writable,{signal})
  // An async iterator explicitly streams approved regular files to new paths. Tar ownership,
  // modes, links, device entries and path components are never applied to the host.
  const processFiles=async()=>{
    let count=0
    const names=new Set<string>()
    for await(const stream of unpack){
      const h=stream.header
      const name=h.name.replace(/^(\.\/)+/,'')
      insist(++count<256,tr('安装包内容异常'))
      if(h.type==='directory'){stream.resume();continue}
      if(tool==='agy'&&name!=='antigravity'){stream.resume();continue}
      insist(h.type==='file'&&!h.linkname&&h.size>0&&h.size<maxInflated,tr('安装包包含受限类型的文件'))
      const out=tool==='agy'?'bin/agy':name
      insist(/^(?:(?:bin|codex-path|codex-resources(?:\/voice(?:\/(?:bin|lib(?:\/gstreamer-1\.0)?|plugins|licenses))?)?)\/)?[a-zA-Z0-9][a-zA-Z0-9_.-]{0,120}$/.test(out)&&
        !out.endsWith('.')&&!/(^|\/)(con|nul|prn|aux|com[0-9]|lpt[0-9])(\.|$)/i.test(out)&&!names.has(out.toLowerCase()),tr('安装包文件名异常'))
      names.add(out.toLowerCase())
      const target=join(program,out)
      let parent=program
      for(const part of out.split('/').slice(0,-1)){parent=join(parent,part);folder(parent)}
      await pipeline(Readable.from(stream as AsyncIterable<Buffer>),createWriteStream(target,{flags:'wx',mode:0o600}),{signal})
      if(out.includes('/')&&process.platform!=='win32')chmodSync(target,0o700)
    }
  }
  try{await Promise.all([decompress,processFiles()])}
  catch(e){unpack.destroy();await decompress.catch(()=>{});throw e}
}

// The program directory is published only once the full artifact passed validation.
// A test can substitute a byte stream, but no renderer or API can select a release URL.
export async function stage(tool:Tool,spec:Release,source:Readable,signal:AbortSignal,update:Update=()=>{},length?:number){
  const to=managedPaths(tool)
  folder(to.root)
  folder(to.dir)
  insist(!existsSync(to.program),tr('当前已有合流托管版，不会覆盖。'))
  const tmp=tempDir(to.dir)
  try{
    const archive=join(tmp.dir,'download')
    const program=join(tmp.dir,'program')
    folder(program)
    folder(join(program,'bin'))
    const binary=join(program,'bin',tool+(process.platform==='win32'?'.exe':''))
    const total=spec.size??(Number.isSafeInteger(length)&&length!>0?length:undefined)
    insist(!total||total<=maxBytes,tr('下载文件过大。'))
    const hash=createHash(spec.sha.length===128?'sha512':'sha256')
    let bytes=0,last=0
    await pipeline(source,limit(maxBytes,(chunk,n)=>{
      hash.update(chunk);bytes=n
      if(Date.now()-last>=200){last=Date.now();update({phase:'download',bytes,total})}
    }),createWriteStream(archive,{flags:'wx',mode:0o600}),{signal})
    update({phase:'check',bytes,total})
    insist((!total||bytes===total)&&hash.digest('hex')===spec.sha,tr('安装包校验失败，已丢弃文件，请确认合流版本与网络来源。'))
    signal.throwIfAborted()
    update({phase:'unpack',bytes,total:bytes})
    if(spec.format==='raw'){
      renameSync(archive,binary)
      if(process.platform!=='win32')chmodSync(binary,0o700)
    }else await extractPackage(archive,program,tool,signal)
    verifyNative(binary)
    signal.throwIfAborted()
    insist(!existsSync(to.program)&&!locate(tool)&&!toolReport()[tool].custom,tr('检测到已有 CLI，不会覆盖或替换。'))
    folder(to.home)
    // Codex requires an explicit CODEX_HOME to exist even on the very first
    // login. Prepare only the managed profile, before making the CLI visible.
    const {CODEX_HOME,CLAUDE_CONFIG_DIR}=managedEnvironment(tool,to.binary)
    for(const profile of [CODEX_HOME,CLAUDE_CONFIG_DIR])if(profile)folder(profile)
    if(process.platform==='win32'){
      folder(join(to.home,'AppData'));folder(join(to.home,'AppData','Local'));folder(join(to.home,'AppData','Roaming'))
    }
    renameSync(program,to.program)
  }finally{tmp.clean()}
  return to.binary
}
export async function installTool(tool:Tool,abort:AbortSignal,update:Update=()=>{}){
  const spec=release(tool)
  const paths=managedPaths(tool)
  insist(!locate(tool)&&!toolReport()[tool].custom&&!existsSync(paths.program),tr('已检测到 CLI 或手动路径，不会覆盖现有安装。'))
  const signal=AbortSignal.any([abort,AbortSignal.timeout(25*60_000)])
  let source:IncomingMessage|undefined
  try{
    source=await fetchArtifact(spec.url,tool,signal)
    return await stage(tool,spec,source,signal,update,Number(source.headers['content-length']))
  }catch(e){
    if(abort.aborted)throw new ClientError(tr('已取消安装。'))
    if(e instanceof ClientError)throw e
    throw new ClientError(tr('无法完成下载或解包，请检查官方站点连通性、系统时间和磁盘空间。'))
  }finally{source?.destroy()}
}
