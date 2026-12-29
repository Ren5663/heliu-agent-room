import {useCallback,useEffect,useRef,useState} from 'react'
import type {ReactNode} from 'react'
import {ArchiveRestore,DatabaseBackup,AlertCircle,ArrowLeft,ArrowUpRight,Check,ChevronRight,ChevronsUpDown,Cloud,Copy,Ellipsis,Eye,Fingerprint,KeyRound,Laptop,LockKeyhole,Monitor,Network,Plus,Power,Radio,Server,ShieldCheck,Smartphone,Trash2,UsersRound,Wifi,WifiOff} from 'lucide-react'
import qrcode from 'qrcode-generator'
import {activeLabel} from '../shared/hosts.ts'
import type {HostDirectory,HostEntry,LocalState,PendingInvite} from '../shared/hosts.ts'
import {roomVersion} from '../shared/types.ts'
import type {Info} from '../shared/types.ts'
import {bindHosts,operation,readHosts,handheld} from './native.ts'
import {login} from './api.ts'
import {SetupButtons,downloading} from './setup.tsx'
import type {Run} from './setup.tsx'
import {Access,Environment} from './status.tsx'
import {Brand,IconBtn,Loader,Modal} from './ui.tsx'
import './hosts.css'
import {Updates,UpdateButton,UpdateDot} from './updates.tsx'

type Tab='list'|'environment'|'share'|'pair'
import {date as stamp} from './format.ts'
const explain=(error:unknown)=>error instanceof Error?error.message:'连接失败，请重试。'
const say=(text:string)=>text&&<div className="warning" role="alert"><AlertCircle size={16}/>{text}</div>
const reopen=()=>location.reload()

export function NativeShell({children}:{children:(d:HostDirectory)=>ReactNode}){
  const [directory,assign]=useState<HostDirectory>()
  const [error,report]=useState('')
  useEffect(()=>{
    void readHosts().then(d=>{bindHosts(d);assign(d)}).catch(e=>report(explain(e)))
    try{document.documentElement.dataset.theme=localStorage.getItem('heliu.theme')==='dark'?'dark':'light'}catch{}
  },[])
  if(!directory)return <main className="connecting"><Brand/>{error?<>{say(error)}<button className="outline" onClick={reopen}>重试</button></>:<Loader text="正在打开合流…"/>}</main>
  return <Updates directory={directory}>{directory.active?children(directory):<HostView directory={directory}/>}</Updates>
}
export function HostLabel({d,open}:{d:HostDirectory;open:()=>void}){
  const Icon=d.active==='local'?Laptop:Cloud
  return <button className="host-label" title="主机与设备" aria-label={'主机与设备 · '+activeLabel(d)} onClick={open}>
    <Icon size={15}/><b>{activeLabel(d)}</b><UpdateDot/><ChevronsUpDown size={13}/>
  </button>
}

function Illustration(){
  return <div className="host-art" aria-hidden>
    <svg viewBox="0 0 320 210" fill="none">
      <path d="M82 50 H145 Q161 50 161 66 V116 M238 62 H177 Q161 62 161 78 M162 145 V166 Q162 182 178 182 H254" stroke="var(--accent)" strokeWidth="1.7" strokeDasharray="4 5" strokeLinecap="round"/>
    </svg>
    <span className="host-node n-cloud"><Server size={24}/></span>
    <span className="host-node n-screen"><Laptop size={28}/></span>
    <span className="host-node n-phone"><Smartphone size={24}/></span>
    <span className="host-node n-center"><Brand/></span>
  </div>
}
function Saved({h,active,busy,pick,manage}:{h:HostEntry;active:boolean;busy:boolean;pick:()=>void;manage:()=>void}){
  const expired=h.expires&&h.expires<Date.now()
  return <div className={'host-row'+(active?' active':'')}>
    <button disabled={busy||!!expired} onClick={pick}>
      <span className="host-glyph"><Server size={19}/></span>
      <div className="grow"><b>{h.name}</b><span>{expired?'授权已过期':h.name===h.address?'Tailscale':h.address}{' · '}{h.viewer?'只读':'可控制'}</span></div>
      {active?<Check size={17} className="green"/>:<ChevronRight size={16}/>}
    </button>
    <IconBtn title={'管理 '+h.name} onClick={manage} disabled={busy}><Ellipsis size={18}/></IconBtn>
  </div>
}
function HostList({d,busy,act,guard,pair,canReturn}:{d:HostDirectory;busy:boolean;act:Run;guard:(action:()=>void)=>void;pair:()=>void;canReturn?:()=>void}){
  const [settings,configure]=useState<HostEntry>()
  const [name,edit]=useState('')
  const [remove,confirm]=useState(false)
  const [recovered,showRecovered]=useState<number>()
  const local=d.local
  const pick=(id:string)=>d.active===id&&canReturn?canReturn():guard(()=>void act('local/select',{id},true))
  if(settings)return <div className="host-config">
    <button className="textbtn" disabled={busy} onClick={()=>{configure(undefined);confirm(false)}}><ArrowLeft size={15}/>全部主机</button>
    <label>主机别名<div className="flex"><input value={name} maxLength={32} onChange={e=>edit(e.target.value)}/><button className="outline" disabled={busy||!name.trim()} onClick={async()=>{
      if(await act('local/rename',{id:settings.id,name:name.trim()}))configure(undefined)
    }}>保存</button></div></label>
    <div className="peer"><strong><Fingerprint size={16}/>{settings.address}</strong><code>{settings.pin}</code>
      <small>{settings.viewer?'只读观察':'查看与控制'}{settings.expires?' · 授权到 '+stamp(settings.expires):''}</small></div>
    {!remove?<button className="textbtn danger" onClick={()=>confirm(true)}><Trash2 size={15}/>移除这台主机</button>:<>
      <p className="hint">注销会一并撤销这台设备的授权，主机上的群聊与任务会保留。若主机离线，可仅移除本地凭据，之后在主机手动撤销。</p>
      <div className="flex wrap">{[true,false].map(revoke=><button key={String(revoke)} disabled={busy} className="outline danger" onClick={()=>{
        const run=async()=>{if(await act('local/forget',{id:settings.id,revoke},d.active===settings.id)){configure(undefined);confirm(false)}}
        if(d.active===settings.id)guard(()=>void run());else void run()
      }}>{revoke?'注销并移除':'仅移除本地凭据'}</button>)}<button className="textbtn" onClick={()=>confirm(false)}>取消</button></div>
    </>}
  </div>
  return <div className="host-list">
    {!handheld&&<div className={'host-row local'+(d.active==='local'?' active':'')}>
      <button disabled={busy} onClick={()=>pick('local')}>
        <span className="host-glyph"><Monitor size={21}/></span>
        <div className="grow"><b>{local?'这台电脑':'在这台电脑上运行'}<small>{d.platform}</small></b>
          <span>{local?local.running+' 个任务运行中 · '+local.waiting+' 个待处理'+(local.share?' · 共享中':''):'自动检测本机的 Agent CLI'}</span></div>
        {d.active==='local'?<Check size={18}/>:<ArrowUpRight size={19}/>}
      </button>
    </div>}
    {d.canRestore&&!handheld&&<button className="textbtn restore-host" disabled={busy} onClick={async()=>{
      const result=await act('local/restore',{})
      if(typeof result?.count==='number')showRecovered(result.count)
    }}><ArchiveRestore size={14}/>首次使用？从合流备份恢复到本机</button>}
    {recovered!==undefined&&<p role="status" className="green">已恢复 {recovered} 个协作室。选择「在这台电脑上运行」查看。</p>}
    {d.hosts.length>0&&<div className="remote-list">
      <div className="host-caption">已配对的主机 <small>{d.hosts.length} / 12</small></div>
      {d.hosts.map(h=><Saved key={h.id} h={h} active={h.id===d.active} busy={busy} pick={()=>pick(h.id)} manage={()=>{edit(h.name);configure(h)}}/>)}
    </div>}
    <div className="host-row"><button disabled={busy} onClick={pair}>
      <span className="host-glyph">{d.hosts.length?<Plus size={20}/>:<Cloud size={22}/>}</span>
      <div className="grow"><b>{d.hosts.length?'添加远程主机':'连接已有主机'}</b><span>通过 Tailscale 连接 VPS 或其他电脑</span></div>
      <ChevronRight size={18}/>
    </button></div>
    {d.active&&<p className="hint">群聊、文件和 CLI 会话分别保存在各自主机。切换后，原主机的任务继续运行。</p>}
    {say(d.warning??'')}
  </div>
}
function InviteQR({code}:{code:string}){
  const qr=qrcode(0,'M')
  qr.addData(code,'Byte');qr.make()
  const size=qr.getModuleCount()
  let path=''
  for(let r=0;r<size;r++)for(let c=0;c<size;c++)if(qr.isDark(r,c))path+='M'+c+' '+r+'h1v1h-1z'
  return <svg className="invite-qr" role="img" aria-label="一次性配对二维码" viewBox={'-4 -4 '+(size+8)+' '+(size+8)} shapeRendering="crispEdges"><path fill="#fff" d={'M-4 -4h'+(size+8)+'v'+(size+8)+'h-'+(size+8)+'z'}/><path fill="#071914" d={path}/></svg>
}
import {useStudio} from './panel.tsx'
import {ScopeFields,grants} from './scope.tsx'
function Share({local,busy,act,enabled}:{local:LocalState;busy:boolean;act:Run;enabled:boolean}){
  const [port,changePort]=useState('47831')
  const [ip,address]=useState('')
  const [viewer,setViewer]=useState(true)
  const studio=useStudio()
  const [project,restrict]=useState(false)
  const [grant,setGrant]=useState<import('./scope.tsx').Grant>({spaces:[],rights:['view'],hours:24})
  const [invite,show]=useState<PendingInvite>()
  const [now,tick]=useState(Date.now)
  const [copy,copied]=useState('')
  const [drop,select]=useState('')
  const [closing,ask]=useState(false)
  const area=useRef<HTMLTextAreaElement>(null)
  useEffect(()=>{if(!invite)return;const t=setInterval(()=>tick(Date.now()),1000);return()=>clearInterval(t)},[invite])
  const active=local.share
  const valid=!!invite&&invite.expires===local.ticket&&invite.expires>now
  const issue=async()=>{
    const result=await act('local/offer',{ip:ip.trim(),viewer:project||viewer,scope:project?grant:undefined})
    if(result){tick(Date.now());copied('');show(result as unknown as PendingInvite)}
  }
  const copyCode=async()=>{
    if(!invite)return
    try{await navigator.clipboard.writeText(invite.code);copied('已复制')}
    catch{
      area.current?.focus();area.current?.select()
      copied(document.execCommand('copy')?'已复制':'请按复制快捷键')
    }
  }
  return <div className="host-pane">
    <div className="share-state">
      <span className="host-glyph">{active?<Wifi size={21}/>:<WifiOff size={21}/>}</span>
      <div className="grow"><h3>{active?'正在通过 Tailscale 共享':'仅限本机使用'}</h3><small>{active?active.host+':'+active.port:'打开后，已配对的手机和电脑可连接本机'}</small></div>
      {active&&<button className="outline" disabled={busy} onClick={()=>ask(true)}>关闭共享</button>}
    </div>
    {closing&&active&&<div className="host-confirm"><p>关闭后立即断开远程连接，并取消未使用的配对码。本机任务会继续，已配对的设备可在下次共享时重连。</p>
      <div className="flex end"><button className="outline" onClick={()=>ask(false)}>取消</button>
        <button className="primary" disabled={busy} onClick={async()=>{if(await act('local/unshare',{})){ask(false);show(undefined)}}}>确认关闭</button></div></div>}
    {!active?<div className="share-start">
      <h3><Network size={17}/>把这台电脑连到手机</h3>
      <ol><li>电脑和手机都登录同一个 Tailscale 私网。</li><li>在这里开启共享，选择权限，生成一次性配对码。</li><li>在手机端连接主机，扫码或粘贴配对码。保持电脑开机并运行合流。</li></ol>
      <div className="flex wrap"><label>私网端口<input type="number" min={1024} max={65535} value={port} onChange={e=>changePort(e.target.value)}/></label>
        <button className="primary" disabled={busy||!enabled} onClick={()=>void act('local/share',{port:Number(port)})}><Radio size={15}/>开启共享</button>
      </div>
      <p className="hint">仅绑定本机的 Tailscale 地址，退出合流后自动关闭。不会修改 Tailscale 或防火墙设置。</p>
    </div>:<>
      {valid?<div className="invite">
        <InviteQR code={invite.code}/>
        <div className="grow">
          <b>{invite.restricted?'指定项目':invite.viewer?'只读观察':'查看与控制'} · {Math.max(0,Math.ceil((invite.expires-now)/1000))} 秒后失效</b>
          <p className="hint">{invite.ip?'只允许 '+invite.ip+' 配对。':''}仅限自己的设备使用，请勿发到群聊。</p>
          <textarea rows={4} readOnly spellCheck="false" aria-label="一次性配对码" ref={area} value={invite.code} onFocus={e=>e.currentTarget.select()}/>
          <div className="flex wrap"><button className="textbtn" onClick={()=>void copyCode()}><Copy size={14}/>{copy||'复制配对码'}</button>
            <button className="textbtn danger" onClick={async()=>{if(await act('local/cancel',{}))show(undefined)}}>作废</button></div>
        </div>
      </div>:<div className="offer">
        <h3><KeyRound size={16}/>配对新设备</h3>
        {invite&&!local.ticket&&<p className="hint">上一份配对码已使用或失效。</p>}
        {!!studio?.info.hostOwner&&<label className="st-consent"><input type="checkbox" role="switch" checked={project} onChange={e=>restrict(e.target.checked)}/>限定工作空间、权限和有效期</label>}
        {project&&studio?<ScopeFields rooms={studio.rooms} value={grant} change={setGrant}/>:<div className="share-perms">{[true,false].map(v=><button key={String(v)} aria-pressed={viewer===v} onClick={()=>setViewer(v)}>
          {v?<Eye size={17}/>:<UsersRound size={17}/>}<div><b>{v?'只读观察':'查看与控制'}</b><small>{v?'查看群聊、进度与文件':'允许派发任务、调用 CLI'}</small></div>
        </button>)}</div>}
        <label>限制接收设备的 Tailscale IPv4 <small>可选</small><input autoComplete="off" maxLength={15} placeholder="例如 100.88.20.5" value={ip} onChange={e=>address(e.target.value)}/></label>
        <div className="flex wrap">
          <button className="primary" disabled={busy||project&&(!grant.spaces.length||grant.hours<1||grant.hours>720)} onClick={()=>void issue()}>{local.ticket?'作废旧码并重新生成':'生成配对码'}</button>
          {local.ticket?<button className="outline" disabled={busy} onClick={()=>void act('local/cancel',{})}>作废现有码</button>:<small>10 分钟内有效 · 仅可使用一次</small>}
        </div>
      </div>}
      <details className="cert-info"><summary>核对本机证书指纹</summary><code>{active.fingerprint}</code><small>有效期至 {stamp(Date.parse(active.until))}</small></details>
    </>}
    <div className="paired"><h3><Smartphone size={16}/>已授权的设备 <small>{local.devices.length}</small></h3>
      {!local.devices.length&&<p className="hint">还没有设备获得访问权限。</p>}
      {local.devices.map(d=><div key={d.id}>
        <div className="flex between"><div className="grow"><b>{d.name} · {d.scope?'指定项目 · '+d.scope.rights.map(x=>grants[x]).join('、'):d.viewer?'只读':'可控制'}</b><p className="hint">{d.peer} · {stamp(d.created)} 配对 · {stamp(d.expires)} 到期</p></div>
          <button className="textbtn danger" onClick={()=>select(drop===d.id?'':d.id)}>{drop===d.id?'取消':'撤销'}</button></div>
        {drop===d.id&&<div className="flex between"><small>设备需重新配对才能连接。已保存的副本无法远程收回。</small><button disabled={busy} className="outline danger" onClick={()=>void act('local/revoke',{id:d.id})}>确认撤销</button></div>}
      </div>)}
    </div>
  </div>
}

function LocalTools({d,busy,act,stop}:{d:HostDirectory;busy:boolean;act:Run;stop:()=>void}){
  const [ask,confirm]=useState(false)
  const [count,result]=useState<number>()
  return <>
    <h3><DatabaseBackup size={16}/>本机数据</h3>
    <p className="hint">导出所有协作室、常用团队和文件。备份含明文，请加密保管。可在新电脑首次启用本机服务前恢复，也可迁到 Linux 主机。</p>
    <button className="outline" disabled={busy} onClick={async()=>{
      result(undefined)
      const value=await act('local/backup',{})
      if(typeof value?.count==='number')result(value.count)
    }}>备份本机协作室</button>
    {count!==undefined&&<p role="status" className="green">已导出 {count} 个协作室。未包含配对授权和 CLI 会话。</p>}
    <h3><Power size={16}/>后台运行</h3>
    <label className="check"><input type="checkbox" role="switch" disabled={busy} checked={!!d.resumeLocal} onChange={e=>void act('local/preferences',{resumeLocal:e.target.checked})}/>打开合流时，即使上次在看远程主机也启动本机服务</label>
    <label className="check"><input type="checkbox" role="switch" disabled={busy} checked={!!d.keepAwake} onChange={e=>void act('local/preferences',{keepAwake:e.target.checked})}/>本机运行任务或共享时，防止系统因闲置自动休眠</label>
    <p className="hint">关闭窗口会保留本机服务。退出应用会停止服务，重新打开后需要手动开启共享。主动休眠、合盖或断网仍可能中断连接。</p>
    {!ask?<button className="outline danger" onClick={()=>confirm(true)}>停止本机服务</button>:
      <div className="host-confirm"><p>将断开远程设备并保留本机记录。正在执行的任务请先暂停。</p>
        <div className="flex end"><button className="outline" onClick={()=>confirm(false)}>取消</button><button className="primary destructive" disabled={busy} onClick={stop}>确认停止</button></div>
      </div>}
  </>
}

type HubProps={directory:HostDirectory;info?:Info;refresh?:()=>Promise<void>;close?:()=>void;update?:(d:HostDirectory)=>void;unsent?:boolean;offline?:boolean;setup?:boolean}
export function HostView({directory,info,refresh,close,update,unsent,offline,setup}:HubProps){
  const [d,set]=useState(directory)
  const owner=d.active==='local'&&!!d.local
  const [tab,open]=useState<Tab>(setup?'environment':handheld&&!d.hosts.length&&!d.active?'pair':'list')
  const [busy,lock]=useState(false)
  const [error,report]=useState('')
  const [pending,queue]=useState<()=>void>()
  const [label,wait]=useState('')
  const generation=useRef(0)
  const installing=downloading(d)
  const checked=useRef('')
  const reload=useCallback(async()=>{
    const n=++generation.current
    const next=await readHosts()
    if(n!==generation.current)return
    if(next.scope!==d.scope){reopen();return}
    set(next);update?.(next)
  },[d.scope,update])
  useEffect(()=>{
    if(!d.active)return
    const pull=()=>{if(!document.hidden)void reload().catch(e=>report(explain(e)))}
    pull()
    const timer=setInterval(pull,installing?700:tab==='share'?2500:8000)
    return()=>{clearInterval(timer);++generation.current}
  },[tab,reload,!!d.active,installing])
  useEffect(()=>{
    if(owner&&d.installing?.phase==='done'&&refresh&&checked.current!==d.installing.id){
      checked.current=d.installing.id
      void refresh()
    }
  },[owner,d.installing,refresh])
  const select=(next:Tab)=>{report('');open(next)}
  function guard(callback:()=>void){
    if(unsent)queue(()=>callback)
    else callback()
  }
  const act:Run=async(path,body,reset=false)=>{
    if(busy)return
    wait(path==='local/select'&&body.id==='local'?'正在检测本机 CLI、登录状态和可用模型…':path==='local/share'?'正在核对 Tailscale 并准备本机证书…':'正在处理…')
    lock(true);report('')
    try{
      const result=await operation<Record<string,unknown>>(path,body)
      if(reset)reopen()
      else{await reload();lock(false)}
      return result
    }catch(e){report(explain(e));lock(false)}
    finally{wait('')}
  }
  async function pair(code:string,name:string){
    lock(true);report('')
    try{await login(code,name);reopen()}
    catch(e){report(explain(e));lock(false)}
  }
  const confirm=pending&&<div className="host-confirm"><p>还有未发送的草稿或正在编辑的需求。切换主机会清除当前窗口的草稿，已发送的消息和正在执行的任务会保留。</p>
    <div className="flex end"><button className="outline" onClick={()=>queue(undefined)}>返回编辑</button><button className="primary" onClick={()=>{queue(undefined);pending()}}>继续切换</button></div>
  </div>
  const list=<HostList d={d} busy={busy} act={act} guard={guard} pair={()=>guard(()=>select('pair'))} canReturn={offline?undefined:close}/>
  const content=tab==='pair'?<Access error={error} busy={busy} enter={pair} back={handheld&&!d.hosts.length?undefined:()=>select('list')}/>:<>
    {confirm}
    {!pending&&<>
      {tab==='list'&&list}
      {tab==='list'&&info&&<button className="outline cli-shortcut" onClick={()=>select('environment')}><KeyRound size={15}/>{installing?'查看 CLI 安装进度':'CLI 安装与登录'}<ChevronRight size={15}/></button>}
      {tab==='list'&&<UpdateButton server={info?.version}/>}
      {tab==='share'&&owner&&<>
        {say(d.warning??'')}
        <Share local={d.local!} enabled={d.vault} busy={busy} act={act}/>
      </>}
      {tab==='environment'&&info&&refresh&&<>
        <Environment info={info} refresh={async()=>{await refresh();await reload()}} local={owner} actions={owner?provider=><SetupButtons {...{d,busy,act,info,provider,refresh}}/>:undefined}/>
        <UpdateButton server={info.version}/>
        {owner&&<LocalTools d={d} busy={busy} act={act} stop={()=>guard(()=>void act('local/stop',{},true))}/>}
      </>}
    </>}
    {busy&&label&&<div className="host-action"><Loader text={label}/></div>}
    {say(error)}
  </>
  if(close)return <Modal close={()=>{if(!busy)close()}} title="主机与设备">
    {tab!=='pair'&&<div className="host-tabs">
      <button aria-pressed={tab==='list'} onClick={()=>select('list')}><Server size={16}/>主机列表</button>
      {owner&&<button aria-pressed={tab==='share'} onClick={()=>select('share')}><Smartphone size={16}/>手机共享{d.local?.share&&<i className="dot online"/>}</button>}
      {info&&<button aria-pressed={tab==='environment'} onClick={()=>select('environment')}><Laptop size={16}/>运行环境</button>}
    </div>}
    <div className={tab==='pair'?'in-modal':'padded host-settings'}>
      {tab==='list'&&d.active&&<div className="current-host"><div className="grow"><small>{offline?'连接中断':'当前运行主机'}</small><h3>{activeLabel(d)}</h3></div>
        {owner&&<button className="textbtn" onClick={()=>select('share')}><Radio size={14}/>{d.local?.share?'管理共享':'配对手机'}</button>}</div>}
      {content}
    </div>
  </Modal>
  if(tab==='pair')return content
  return <main className="host-home">
    <section className="host-window">
      <div className="host-story"><Brand/><Illustration/><div className="host-line">
        <h2>把任务交给主 Bot</h2>
        <p>组建团队、跟进分工、收取成果。<br/>电脑和手机同步查看同一次协作。</p>
      </div></div>
      <div className="host-select">
        <div className="host-mobile-brand"><Brand/></div>
        <div className="host-title"><span><ShieldCheck size={15}/>私人工作空间</span>
          <h1>选择运行主机</h1>
          <p>{handheld?'查看已配对的主机，或添加一台电脑或 VPS。':'群聊、任务与文件会保存在你选择的主机上。'}</p>
        </div>
        {content}
        <div className="host-bottom"><LockKeyhole size={13}/>{handheld?'配对时会核对服务器身份':'本机默认不对其他设备开放'}{!d.updates&&<><span className="grow"/>v{roomVersion}</>}</div>
      </div>
    </section>
  </main>
}
