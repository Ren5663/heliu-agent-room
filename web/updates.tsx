import {releaseNotes} from '../shared/updates.ts'
import {tr} from './i18n.ts'
import {stamp,fileSize as size} from './format.ts'
import {createContext,useContext,useEffect,useRef,useState} from 'react'
import type {ReactNode} from 'react'
import {ArrowDownToLine,ArrowUpRight,Check,ChevronRight,Clock3,FolderOpen,LoaderCircle,RefreshCw,ShieldCheck,X} from 'lucide-react'
import type {HostDirectory} from '../shared/hosts.ts'
import {roomVersion} from '../shared/types.ts'
import {canNotify,checkEvery,newer,preferences,retryAfter,shouldCheck} from '../shared/updates.ts'
import type {DownloadState,Offer,Preferences} from '../shared/updates.ts'
import {operation} from './native.ts'
import {Modal} from './ui.tsx'
import './updates.css'

type Snapshot={offer?:Offer;progress:DownloadState}
const context=createContext<{show:(server?:string)=>void;version?:string;busy:boolean}|undefined>(undefined)
const store='heliu.updates.1'
const request=<T,>(action:string,other:object={})=>operation<T>('local/update',{action,...other})
const message=(e:unknown)=>e instanceof Error?e.message:tr('操作失败，请稍后重试。')
const empty:DownloadState={state:'idle',received:0}

export function UpdateDot(){
  const update=useContext(context)
  return update?.version?<i title={tr('合流 v{0} 已可用',update.version)} className="update-dot"/>:null
}

export function UpdateButton({server}:{server?:string}){
  const link=useContext(context)
  if(!link)return null
  return <button type="button" onClick={()=>link.show(server)} className="update-link" aria-label={tr('版本与更新')}>
    <RefreshCw size={15} className={link.busy?'spin':''}/>{tr('版本与更新 ')}<span className="grow"/>
    {link.version?<strong>{tr('新版本 v{0}',link.version)}</strong>:<span>v{roomVersion}</span>}<ChevronRight size={15}/>
  </button>
}

export function Updates({directory:d,children}:{directory:HostDirectory;children:ReactNode}){
  if(!d.updates)return children
  return <UpdateCenter directory={d}>{children}</UpdateCenter>
}

function UpdateCenter({directory:d,children}:{directory:HostDirectory;children:ReactNode}){
  const ios=d.platform==='iOS',android=d.platform==='Android'
  const [open,setOpen]=useState(false)
  const [checking,setChecking]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,report]=useState('')
  const [notice,say]=useState('')
  const [offer,display]=useState<Offer>()
  const [progress,showProgress]=useState<DownloadState>(empty)
  const [server,host]=useState('')
  const [banner,announce]=useState(false)
  const [settings,configure]=useState<Preferences>()
  const latest=useRef<Preferences|undefined>(undefined)
  const lock=useRef(false)
  const known=useRef<Offer|undefined>(undefined)
  const state=useRef<DownloadState>(empty)
  const visible=useRef(false)
  const seenNotice=useRef('')
  const active=useRef(false)
  const available=offer&&newer(offer.version,roomVersion)?offer:undefined
  const downloading=progress.state==='downloading'
  const ready=progress.state==='ready'&&progress.version===available?.version
  const selected=available?.portable&&available.portable.file===progress.file?available.portable:available
  const change=(next:Partial<Preferences>)=>{
    const p=latest.current=preferences({...latest.current,...next})
    configure(p)
    const failed=()=>report(tr('无法在这台设备保存更新偏好。'))
    try{
      if(ios)void request('save',{prefs:p}).catch(failed)
      else localStorage.setItem(store,JSON.stringify(p))
    }catch{failed()}
  }
  function updateProgress(next:DownloadState){
    if(!active.current)return
    state.current=next
    showProgress(next)
    if(next.state==='failed')report(next.error||tr('下载失败，请重试。'))
  }
  function show(version?:string){
    host(version??'')
    visible.current=true
    setOpen(true)
    seenNotice.current=known.current?.version??''
    announce(false)
  }
  function hide(){
    visible.current=false
    setOpen(false)
  }
  function later(){
    if(available)change({later:available.version,until:Date.now()+2*checkEvery})
    announce(false)
    hide()
  }
  async function check(manual=false){
    if(lock.current||state.current.state==='downloading'||!latest.current)return
    lock.current=true
    setChecking(true)
    report('');say('')
    try{
      const {progress:validated,...found}=await request<Offer&{progress?:DownloadState}>('check')
      if(!active.current)return
      known.current=found
      display(found)
      if(android&&validated)updateProgress(validated)
      else if(state.current.version!==found.version)updateProgress(empty)
      change({last:Date.now(),retry:0,seen:found.version})
      const showNew=newer(found.version,roomVersion)&&latest.current.auto&&canNotify(latest.current,found.version)
      announce(!visible.current&&!manual&&showNew)
    }catch(e){
      if(!active.current)return
      if(state.current.state!=='ready'){
        known.current=undefined
        display(undefined)
        announce(false)
      }
      change({retry:Date.now()+retryAfter})
      report(message(e))
    }finally{lock.current=false;setChecking(false)}
  }
  useEffect(()=>{
    active.current=true
    let dead=false
    const wake=()=>{
      const p=latest.current
      if(!p||!p.auto||document.visibilityState==='hidden'||lock.current||visible.current||state.current.state==='downloading')return
      if(!p.last||Date.now()-p.last>=checkEvery||!known.current){
        if(shouldCheck(p,roomVersion))void check()
      }else if(known.current&&newer(known.current.version,roomVersion)&&canNotify(p,known.current.version)&&state.current.state!=='ready'&&seenNotice.current!==known.current.version){
        announce(true)
      }
    }
    const load=async()=>{
      let p=preferences({})
      try{p=preferences(ios?await request('prefs'):JSON.parse(localStorage.getItem(store)||'{}'))}
      catch{p.auto=false;report(tr('无法读取更新偏好，已暂停自动检查。'))}
      if(dead)return
      latest.current=p;configure(p)
      if(!ios)try{
        const snapshot=await request<Snapshot>('status')
        if(dead)return
        if(snapshot.offer){known.current=snapshot.offer;display(snapshot.offer)}
        updateProgress(snapshot.progress)
      }catch{}
      if(!dead)wake()
    }
    void load()
    document.addEventListener('visibilitychange',wake)
    window.addEventListener('online',wake)
    window.addEventListener('focus',wake)
    const timer=setInterval(wake,60000)
    return ()=>{
      active.current=false
      dead=true
      clearInterval(timer)
      document.removeEventListener('visibilitychange',wake)
      window.removeEventListener('online',wake)
      window.removeEventListener('focus',wake)
    }
  },[])
  useEffect(()=>{
    if(!banner||!available)return
    const expire=window.setTimeout(()=>{
      if(document.activeElement?.closest('.release-alert'))return
      seenNotice.current=available.version
      announce(false)
    },16000)
    return ()=>clearTimeout(expire)
  },[banner,available])
  useEffect(()=>{
    if(!downloading)return
    let stop=false,timer:number
    const poll=async()=>{
      try{
        const next=await request<Snapshot>('status')
        if(stop)return
        updateProgress(next.progress)
        if(next.progress.state!=='downloading'){
          if(!visible.current&&next.progress.state==='ready')announce(true)
          return
        }
      }catch{if(stop)return}
      timer=window.setTimeout(poll,750)
    }
    void poll()
    return ()=>{stop=true;clearTimeout(timer)}
  },[downloading])
  async function act(action:string,portable=false){
    if(busy||lock.current)return
    setBusy(true);report('');say('')
    try{
      const data=await request<{progress?:DownloadState;permission?:boolean;cancelled?:boolean}>(action,
        {version:offer?.version,...(portable?{portable:true}:{})})
      if(data.progress)updateProgress(data.progress)
      if(data.permission)say(tr('请只为合流开启“允许安装此来源的应用”。返回后再点一次“打开系统安装器”。安装后可撤销权限。'))
      if(data.cancelled)say(tr('已取消选择，没有保存文件。'))
    }catch(e){
      report(message(e))
      if(android&&action==='install'){
        try{updateProgress((await request<Snapshot>('status')).progress)}catch{}
      }
    }finally{setBusy(false)}
  }
  const disabled=busy||checking||downloading
  const remote=server&&d.active!=='local'
  return <context.Provider value={{show,version:available&&settings?.skip!==available.version?available.version:undefined,busy:checking||downloading}}>
    {children}
    {banner&&!open&&available&&<div className="release-alert" role="status">
      <button type="button" onClick={()=>show()}><span><ArrowDownToLine size={20}/></span>
        <span><b>{ready?tr('更新已就绪'):tr('发现新版本')} · v{available.version}</b><small>{ready?tr('查看安装步骤'):tr('查看更新内容')}</small></span><ChevronRight size={17}/></button>
      <button type="button" onClick={later} aria-label={tr('明天再提醒')} title={tr('明天再提醒')}><X size={18}/></button>
    </div>}
    {open&&<Modal title={tr('版本与更新')} close={()=>{if(available&&!downloading&&!ready&&settings?.skip!==available.version)later();else hide()}}>
      <div className="padded releases">
        <section className="release-card">
          <div className="release-heading"><span className="release-mark"><ArrowDownToLine size={20}/></span>
            <div><small>{tr('合流 · {0} · 当前 v{1}',d.platform,roomVersion)}</small>
              <h3>{checking?tr('正在检查更新…'):available?tr('新版本 v{0}',available.version):offer&&!error?tr('已是最新版本'):error?tr('暂时无法检查更新'):tr('检查新版本')}</h3></div>
          </div>
          {available&&<>
            <ul>{releaseNotes(available).map((note,i)=><li key={i}>{note}</li>)}</ul>
            <div className="verified"><ShieldCheck size={15}/>{tr('已验证更新清单签名')}</div>
            <div className="package-name">{(ready||downloading?selected:available)?.file} · {size((ready||downloading?selected:available)!.size)}</div>
            {!available.trustedOS&&d.platform==='Windows'&&<p className="release-warn">{tr('安装包没有 Windows 发布者签名，系统可能提示发布者未知。')}</p>}
            {!available.trustedOS&&d.platform==='macOS'&&<p className="release-warn">{tr('这个版本只有临时签名，未经 Apple 公证，macOS 可能阻止打开。')}</p>}
            {ios?<p>{tr('这个版本以 Xcode 工程提供。请在 Mac 上用原开发团队和原应用标识签名，再安装到这台设备。')}</p>:
              downloading&&selected?<div className="transfer" role="status">
                <div className="flex between"><span>{tr('正在下载 · {0}%',Math.min(100,Math.floor(progress.received*100/selected.size)))}</span>
                  <button disabled={busy} className="textbtn" onClick={()=>void act('cancel')}>{tr('取消下载')}</button></div>
                <progress value={progress.received} max={selected.size} aria-label={tr('更新下载进度')}/>
                <small>{tr('{0} / {1} · 可关闭此窗口继续使用',size(progress.received),size(selected.size))}</small>
              </div>:ready?<div className="release-done">
                <strong><Check size={16}/>{tr('已校验文件大小和 SHA-256{0}',android?tr('、应用身份和签名'):'')}</strong>
                <p>{android?tr('请在 Android 系统中确认安装，原配对会保留。'):tr('请等本机任务结束，退出合流后再安装。更新不会自动重启服务。')}</p>
                <button className="primary" disabled={busy} onClick={()=>void act(android?'install':'reveal')}>{android?<><ArrowDownToLine size={16}/>{tr('打开系统安装器')}</>:<><FolderOpen size={16}/>{tr('显示已下载的文件')}</>}</button>
              </div>:<div className="flex wrap release-actions">
                <button className="primary" disabled={disabled} onClick={()=>void act('download')}><ArrowDownToLine size={16}/>{android?tr('下载更新'):tr('下载安装包')}</button>
                {available.portable&&<button className="outline" disabled={disabled} onClick={()=>void act('download',true)}>{tr('免安装版 · {0}',size(available.portable.size))}</button>}
              </div>}
            <details><summary>{tr('文件校验值')}</summary><code>{(ready||downloading?selected:available)?.sha256}</code></details>
          </>}
          {error&&<p className="warning" role="alert">{error}</p>}
          {notice&&<p role="status">{notice}</p>}
          <div className="release-controls">
            <button className="outline" disabled={disabled||!settings} onClick={()=>void check(true)}>
              {checking?<LoaderCircle size={15} className="spin"/>:<RefreshCw size={15}/>}{tr('检查更新')}</button>
            <button className="textbtn" disabled={busy||checking} onClick={()=>void act('page')}>{tr('GitHub 发布页')}<ArrowUpRight size={15}/></button>
          </div>
        </section>
        {available&&!downloading&&!ready&&<div className="release-controls">
          <button className="textbtn" onClick={later}><Clock3 size={15}/>{tr('明天再提醒')}</button>
          {settings?.skip===available.version?<button className="textbtn" onClick={()=>change({skip:'',later:'',until:0})}>{tr('恢复此版本提醒')}</button>:
            <button className="textbtn" onClick={()=>{change({skip:available.version});hide()}}>{tr('跳过此版本')}</button>}
        </div>}
        <div className="release-prefs">
          <label><span>{tr('自动检查更新')}</span><input role="switch" type="checkbox" disabled={!settings} checked={settings?.auto??false} onChange={e=>{
            change({auto:e.target.checked})
            if(e.target.checked)void check(true)
            else announce(false)
          }}/></label>
          <p>{tr('每 12 小时检查一次 GitHub 公开清单。下载和安装都由你确认。')}</p>
          {!!settings?.last&&<small>{tr('上次成功检查 · {0}',stamp(settings.last))}</small>}
        </div>
        {remote&&<div className="release-prefs"><b>{tr('所连主机 · v{0}',server)}</b><p>{offer&&newer(offer.version,server)?tr('主机可升级至 v{0}。',offer.version):''}{tr('这次更新只影响当前设备，主机由管理员单独升级。')}</p></div>}
      </div>
    </Modal>}
  </context.Provider>
}
