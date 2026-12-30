import {tr} from './i18n.ts'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join, delimiter, dirname } from 'node:path'
import { locate,toolFolders,managedEnvironment } from './paths.ts'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'

export class RunError extends Error {
  retry: boolean
  fault?:'login'|'quota'|'restricted'
  constructor(message:string,retry=true,fault?:RunError['fault']) { super(message); this.retry=retry; this.fault=fault }
}
export interface Execution {
  signal:AbortSignal
  timeout:number
  onPid?:(pid:number)=>void
}
export function tempDir(parent?:string) {
  const root=parent??tmpdir()
  mkdirSync(root,{recursive:true,mode:0o700})
  const dir=mkdtempSync(join(root,'heliu-'))
  return {dir, clean(){rmSync(dir,{recursive:true,force:true,maxRetries:2})}}
}
export function agentEnv() {
  const env:NodeJS.ProcessEnv={LANG:'C.UTF-8',LC_ALL:'C.UTF-8',NO_COLOR:'1',TERM:'dumb'}
  // Never pass the service access token, parent chat IDs or host-specific launch metadata.
  for(const key of ['HOME','USER','LOGNAME','LANG','TZ','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NO_PROXY','http_proxy','https_proxy','no_proxy','SSL_CERT_FILE','NODE_EXTRA_CA_CERTS']) {
    if(process.env[key])env[key]=process.env[key]
  }
  if(process.platform==='win32'){
    for(const key of ['USERPROFILE','USERNAME','LOCALAPPDATA','APPDATA','SystemRoot','WINDIR','ProgramFiles','ProgramData','HOMEDRIVE','HOMEPATH','TEMP','TMP','COMSPEC','PATHEXT']){
      if(process.env[key])env[key]=process.env[key]
    }
    env.HOME=env.USERPROFILE
  }
  if(process.platform==='darwin'&&process.env.TMPDIR)env.TMPDIR=process.env.TMPDIR
  env.PATH=toolFolders().join(delimiter)
  return env
}
interface Proc extends Execution {
  file:string
  args:string[]
  cwd:string
  input?:string
  env?:NodeJS.ProcessEnv
  maxOutput?:number
}
export function alive(pid:number) {
  if(!Number.isSafeInteger(pid)||pid<=1)return false
  try { process.kill(process.platform==='win32'?pid:-pid,0);return true }
  catch(err){return (err as NodeJS.ErrnoException).code==='EPERM'}
}
export async function execute(p:Proc):Promise<{out:string;err:string;code:number|null}> {
  p.signal.throwIfAborted()
  const env={...(p.env??agentEnv())}
  let file=p.file
  if(file==='codex'||file==='agy'||file==='claude'){
    const path=locate(file,(env.PATH??'').split(delimiter).filter(Boolean))
    if(!path)throw new RunError(tr('未找到所需命令 {0}',file),false)
    Object.assign(env,managedEnvironment(file,path))
    if(file==='claude')Object.assign(env,{DISABLE_AUTOUPDATER:'1',CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1'})
    file=path
    env.PATH=[...new Set([dirname(file),...(env.PATH??'').split(delimiter).filter(Boolean)])].join(delimiter)
  }
  const child=spawn(file,p.args,{
    cwd:p.cwd,env,shell:false,stdio:['pipe','pipe','pipe'],
    detached:process.platform!=='win32',windowsHide:true
  })
  let failed:Error|undefined
  let termAt=0
  const kill=(sig:NodeJS.Signals)=>{
    if(!child.pid)return
    try{
      if(process.platform==='win32'){
        if(child.exitCode!==null||child.signalCode!==null||child.killed)return
        // Only the child we launched, never a process name or a persisted PID.
        const result=spawnSync(join(process.env.SystemRoot??'C:\\Windows','System32','taskkill.exe'),
          ['/PID',String(child.pid),'/T','/F'],{timeout:2500,windowsHide:true,stdio:'ignore',shell:false})
        if(result.status!==0)child.kill(sig)
      }else process.kill(-child.pid,sig)
    }catch{ /* already exited */ }
  }
  let force:NodeJS.Timeout|undefined
  const stop=(reason:Error)=>{
    if(termAt)return
    failed=reason
    termAt=Date.now()
    kill('SIGTERM')
    force=setTimeout(()=>kill('SIGKILL'),1200)
  }
  const timeout=setTimeout(()=>stop(new RunError(tr('本回合超过 {0} 秒，已请求停止进程',Math.ceil(p.timeout/1000)))),p.timeout)
  const abort=()=>stop(new RunError(tr('收到停止指令'),false))
  p.signal.addEventListener('abort',abort,{once:true})
  const stdout:Buffer[]=[],stderr:Buffer[]=[]
  let bytes=0
  const collect=(a:Buffer[])=>(data:Buffer)=>{
    bytes+=data.length
    if(bytes>(p.maxOutput??6*1024*1024)) {stop(new RunError(tr('本回合输出超出上限，请拆分任务')));return}
    a.push(data)
  }
  child.stdout.on('data',collect(stdout))
  child.stderr.on('data',collect(stderr))
  child.stdin.on('error',()=>{}) // CLI can refuse a request before reading stdin.
  const closed=new Promise<number|null>((resolve)=>{
    child.once('error',error=>{
      failed=new RunError((error as NodeJS.ErrnoException).code==='ENOENT'?tr('未找到所需命令 {0}',p.file):tr('无法启动 {0}',p.file),false)
    })
    child.once('close',code=>resolve(code))
  })
  if(child.pid && p.onPid){
    try {p.onPid(child.pid)} catch {stop(new RunError(tr('无法保存回合进程标识'),false))}
  }
  child.stdin.end(p.input??'')
  try {
    const code=await closed
    if(process.platform!=='win32' && child.pid && alive(child.pid)){
      kill('SIGKILL')
      for(let i=0;i<10 && alive(child.pid);i++)await delay(40)
      if(alive(child.pid)) throw new RunError(tr('工作进程组退出状态不明确，请检查后再继续'),false)
    }
    if(failed) throw failed
    return {out:Buffer.concat(stdout).toString('utf8'),err:Buffer.concat(stderr).toString('utf8'),code}
  } finally {
    clearTimeout(timeout);clearTimeout(force)
    p.signal.removeEventListener('abort',abort)
  }
}
export {hideCredentials as redact} from '../shared/secrets.ts'
