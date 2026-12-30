import {tr} from './i18n.ts'
import {useEffect,useRef,useState} from 'react'
import {Check,Copy,Download,FolderOpen,KeyRound,RefreshCw,RotateCcw,ShieldCheck,Terminal} from 'lucide-react'
import {info as readInfo,setupCli} from './api.ts'
import type {HostDirectory,LocalPath,ToolName,SetupAccess,SetupProgress} from '../shared/hosts.ts'
import type {Info,Provider} from '../shared/types.ts'
import {IconBtn} from './ui.tsx'

export type Run=(path:LocalPath,body:Record<string,unknown>,reload?:boolean)=>Promise<Record<string,unknown>|undefined>
const names:Record<Provider,ToolName>={codex:'codex',antigravity:'agy',claude:'claude'}
const mib=(bytes:number)=>Math.max(0,bytes/1024/1024).toFixed(1)
function transferred(job:SetupProgress){
  const unit=(n:number)=>n>0&&n<104858?'< 0.1':mib(n)
  const progress=job.total?Math.min(100,Math.floor(100*job.bytes/job.total))+'%  ·  ':''
  return progress+unit(job.bytes)+(job.total?' / '+mib(job.total):'')+' MiB'
}
const downloadPhase={get download(){return tr('从官网下载')},get check(){return tr('校验文件摘要')},get unpack(){return tr('正在安装')}}
export const downloading=(d:{installing?:SetupProgress})=>!!d.installing&&d.installing.phase in downloadPhase
export function SetupHelp({info,provider}:{info:Info;provider:Provider}){
  const [copied,show]=useState('')
  const code=useRef<HTMLElement>(null)
  const tool=names[provider]
  const c=info.cli[provider]
  if(c.signedIn||c.issue==='binary')return null
  if(info.hostKind==='macOS'||info.hostKind==='Windows'){
    return <p className="hint">{tr('在运行协作的 {0} 电脑上打开合流，选择“这台电脑”，再到“主机与设备 → 运行环境”安装并登录。',info.hostKind)}</p>
  }
  if(!info.cliSetup)return <p className="hint">{tr('请在主机上{0}执行 ',c.installed?'':tr('安装对应 CLI 后'))}<code>{c.help}</code>{tr('。升级合流服务端后可以使用引导安装。')}</p>
  const command='./room '+(c.installed?'login':'setup')+' '+tool
  const authorized=!info.viewer&&info.setup?.software[tool]
  async function copy(){
    try{await navigator.clipboard.writeText(command);show(tr('已复制'))}
    catch{
      const range=document.createRange()
      if(!code.current)return
      range.selectNodeContents(code.current)
      const selection=getSelection()
      selection?.removeAllRanges();selection?.addRange(range)
      show(document.execCommand('copy')?tr('已复制'):tr('请手动复制'))
    }
  }
  return <div className="cli-help">
    {!c.installed&&authorized&&<RemoteInstall info={info} tool={tool}/>}
    <p>{!c.installed&&authorized?tr('也可在终端运行下方命令，完成安装和登录。'):tr('请用运行合流的用户在 Linux 主机安装目录执行，{0}后再回到这里检测。',(c.installed?tr('按提示登录'):tr('安装并登录')))}</p>
    <div className="cmdline"><code ref={code}>{command}</code><button className="textbtn" onClick={()=>void copy()}><Copy size={13}/>{copied||tr('复制')}</button></div>
  </div>
}
type Props={d:HostDirectory;info:Info;provider:Provider;busy:boolean;act:Run;refresh:()=>Promise<void>}
export function SetupButtons({d,info,provider,busy,act,refresh}:Props){
  const [logging,waiting]=useState(false)
  const [checking,spin]=useState(false)
  const tool=names[provider]
  const paths=d.local!.tools[tool]
  const c=info.cli[provider]
  const spec=d.software?.[tool]
  const job=d.installing?.tool===tool?d.installing:undefined
  const progress=job&&job.phase!=='done'&&job.phase!=='failed'?job:undefined
  const locked=busy||checking||downloading(d)
  const blocked=locked||!!d.local?.running
  const refreshRef=useRef(refresh)
  refreshRef.current=refresh
  const check=async()=>{
    spin(true)
    try{await refreshRef.current()}finally{spin(false)}
  }
  // Probe once after returning from the operator's terminal. No login tokens cross the bridge.
  useEffect(()=>{
    if(c.signedIn){waiting(false);return}
    if(!logging)return
    let timer=0
    const focus=()=>{timer=window.setTimeout(()=>void check(),650)}
    window.addEventListener('focus',focus,{once:true})
    return()=>{window.removeEventListener('focus',focus);clearTimeout(timer)}
  },[logging,c.signedIn])
  const choose=async(reset:boolean)=>{
    const r=await act('local/cli',{tool,reset})
    if(r&&!r.cancelled)await check()
  }
  const login=async()=>{
    if(await act('local/login',{tool}))waiting(true)
  }
  const missing=!paths.path&&!paths.custom&&!c.installed
  const status=paths.managed?tr('合流独立安装'):paths.custom?tr('手动指定'):tr('自动检测')
  return <div className="cli-setup">
    {progress?<div className="cli-download" role="status">
      <div className="flex between"><b>{downloadPhase[progress.phase as keyof typeof downloadPhase]}</b><button className="textbtn danger" disabled={busy} onClick={()=>void act('local/cancel-install',{id:progress.id})}>{tr('取消安装')}</button></div>
      <progress aria-label={tr('CLI 下载进度')} value={progress.total?Math.min(progress.bytes,progress.total):undefined} max={progress.total||1}/>
      <small>{transferred(progress)}</small>
    </div>:<>
      {job?.phase==='failed'&&missing&&<p role="alert" className="amber">{job.error}</p>}
      {missing&&spec&&<div className="cli-action">
        <div className="grow"><b>{tr('官方发行版 {0}{1}',spec.version,spec.size?' · '+mib(spec.size)+' MiB':'')}</b><small><ShieldCheck size={13}/>{tr('校验下载 · {0}',spec.site)}</small></div>
        <button className="primary" disabled={locked} onClick={()=>void act('local/install',{tool})}><Download size={14}/>{tr('一键安装')}</button>
      </div>}
      {!paths.path&&paths.custom&&<p className="amber">{tr('原来选择的文件已不可用。请重新选择程序，或恢复自动检测。')}</p>}
      {paths.path&&!c.signedIn&&c.issue!=='binary'&&<div className="cli-action">
        <div className="grow"><b>{paths.managed?tr('已安装到合流 · 需要单独登录'):tr('在官方终端或浏览器中授权')}</b>
          <small>{blocked&&d.local?.running?tr('请先暂停本机任务再登录。'):logging?tr('完成后请返回合流。切勿分享验证码。'):tr('请勿把密码或验证码发到群聊。')}</small></div>
        <button className={logging?'outline':'primary'} disabled={blocked} onClick={()=>void login()}><KeyRound size={14}/>{logging?tr('再次打开'):tr('引导登录')}</button>
      </div>}
      {logging&&!c.signedIn&&<div className="cli-guide">
        <div><Terminal size={16}/><div>{tr('按终端提示登录 {0}。如果浏览器没有自动打开，请使用终端显示的官方链接授权。',provider==='claude'?'Anthropic Console':provider==='antigravity'?'Google':'OpenAI')}</div></div>
        <button className="textbtn" disabled={busy||checking} onClick={()=>void check()}><RefreshCw size={14} className={checking?'spin':''}/>{tr('已登录，重新检测')}</button>
      </div>}
    </>}
    <details className="cli-path">
      <summary><span>{paths.managed&&<Check size={13}/>}{status}{paths.path?tr(' · 查看路径'):tr(' · 已有 CLI？手动选择')}</span></summary>
      <p>{paths.path||tr('请选择可信的 {0}{1} 主程序。',tool,(d.platform==='Windows'?'.exe':''))}</p>
      <div className="flex wrap">
        <button className="outline" disabled={blocked} onClick={()=>void choose(false)}><FolderOpen size={14}/>{tr('选择程序')}</button>
        {paths.custom&&<IconBtn title={tr('恢复自动检测 {0}',tool)} disabled={blocked} onClick={()=>void choose(true)}><RotateCcw size={15}/>{tr('恢复自动检测')}</IconBtn>}
        {paths.path&&c.signedIn&&<button className="textbtn" disabled={blocked} onClick={()=>void login()}>{tr('重新登录')}</button>}
      </div>
      <p>{tr('路径设置只影响合流。登录已有 CLI 可能更改它在这台电脑上使用的账号。')}</p>
    </details>
  </div>
}

function RemoteInstall({info,tool}:{info:Info;tool:ToolName}){
  const [state,set]=useState<SetupAccess|undefined>(info.setup)
  const [ask,confirm]=useState(false)
  const [busy,lock]=useState(false)
  const [error,fail]=useState('')
  const [now,tick]=useState(Date.now)
  const [clock]=useState(()=>info.now-Date.now())
  useEffect(()=>{set(info.setup)},[info.setup])
  const job=state?.installing?.tool===tool?state.installing:undefined
  const active=state&&downloading(state)
  const pending=active?job:undefined
  const usable=state&&state.until>now+clock
  useEffect(()=>{
    const timer=setInterval(()=>tick(Date.now()),1000)
    return()=>clearInterval(timer)
  },[])
  useEffect(()=>{
    if(!pending)return
    let gone=false,id=0
    async function read(){
      if(document.hidden){id=window.setTimeout(read,1200);return}
      try{
        const result=await readInfo()
        if(!gone){set(result.setup);fail('')}
      }catch{
        if(!gone)fail(tr('暂时无法查看安装进度，正在等待重新连接。'))
      }
      if(!gone)id=window.setTimeout(read,1200)
    }
    id=window.setTimeout(read,950)
    return()=>{gone=true;clearTimeout(id)}
  },[pending?.id])
  async function trigger(request:unknown){
    if(busy)return
    fail('');lock(true)
    try{set(await setupCli(request));confirm(false)}
    catch(e){fail(e instanceof Error?e.message:tr('操作未完成'))}
    finally{lock(false)}
  }
  const spec=state?.software[tool]
  if(!spec||(!usable&&!pending))return <p className="amber">{tr('临时安装授权已过期。')}</p>
  return <>
    {pending?<div className="cli-download" role="status">
      <div className="flex between"><b>{downloadPhase[pending.phase as keyof typeof downloadPhase]}</b><button className="textbtn danger" disabled={busy} onClick={()=>void trigger({op:'cancel',id:pending.id})}>{tr('取消安装')}</button></div>
      <progress aria-label={tr('主机下载进度')} value={pending.total?Math.min(pending.bytes,pending.total):undefined} max={pending.total||1}/>
      <small>{transferred(pending)}</small>
    </div>:job?.phase==='done'?<p role="status">{tr('已安装，正在等待检测。登录请执行 ')}<code>./room login {tool}</code></p>:ask?
    <div className="host-confirm">
      <b>{tr('在当前 Linux 主机安装 {0} {1}？',tool,spec.version)}</b>
      <p>{tr('从 {0} 下载并校验，保存到合流的独立目录，保留已有程序。请预留 2 GB 空间，安装后在主机登录。',spec.site)}</p>
      <div className="flex end"><button className="outline" disabled={busy} onClick={()=>confirm(false)}>{tr('取消')}</button>
        <button className="primary" disabled={busy||active||state?.occupied} onClick={()=>void trigger({op:'install',tool,version:spec.version})}>{tr('确认安装')}</button></div>
    </div>:<div className="cli-action">
      <div className="grow"><b>{tr('官方发行版 {0}{1}',spec.version,spec.size?' · '+mib(spec.size)+' MiB':'')}</b><small>{state?.occupied||active?tr('主机正在安装其他程序'):tr('在 Linux 主机下载并校验')}</small></div>
      <button className="primary" disabled={busy||active||state?.occupied} onClick={()=>confirm(true)}><Download size={14}/>{tr('一键安装')}</button>
    </div>}
    {(error||job?.error)&&<p className="amber" role="alert">{error||job?.error}</p>}
  </>
}
