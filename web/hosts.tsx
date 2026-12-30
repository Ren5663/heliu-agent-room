import {DisplayButton,Landscape} from './appearance.tsx'
import {tr} from './i18n.ts'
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
const explain=(error:unknown)=>error instanceof Error?error.message:tr('连接失败，请重试。')
const say=(text:string)=>text&&<div className="warning" role="alert"><AlertCircle size={16}/>{text}</div>
const reopen=()=>location.reload()

export function NativeShell({children}:{children:(d:HostDirectory)=>ReactNode}){
  const [directory,assign]=useState<HostDirectory>()
  const [error,report]=useState('')
  useEffect(()=>{
    void readHosts().then(d=>{bindHosts(d);assign(d)}).catch(e=>report(explain(e)))
  },[])
  if(!directory)return <main className="connecting"><Brand/>{error?<>{say(error)}<button className="outline" onClick={reopen}>{tr('重试')}</button></>:<Loader text={tr('正在打开合流…')}/>}</main>
  return <Updates directory={directory}>{directory.active?children(directory):<HostView directory={directory}/>}</Updates>
}
export function HostLabel({d,open}:{d:HostDirectory;open:()=>void}){
  const Icon=d.active==='local'?Laptop:Cloud
  return <button className="host-label" title={tr('主机与设备')} aria-label={tr('主机与设备 · {0}',activeLabel(d))} onClick={open}>
    <Icon size={15}/><b>{activeLabel(d)}</b><UpdateDot/><ChevronsUpDown size={13}/>
  </button>
}

function Saved({h,active,busy,pick,manage}:{h:HostEntry;active:boolean;busy:boolean;pick:()=>void;manage:()=>void}){
  const expired=h.expires&&h.expires<Date.now()
  return <div className={'host-row'+(active?' active':'')}>
    <button disabled={busy||!!expired} onClick={pick}>
      <span className="host-glyph"><Server size={19}/></span>
      <div className="grow"><b>{h.name}</b><span>{expired?tr('授权已过期'):h.name===h.address?'Tailscale':h.address}{' · '}{h.viewer?tr('只读'):tr('可控制')}</span></div>
      {active?<Check size={17} className="green"/>:<ChevronRight size={16}/>}
    </button>
    <IconBtn title={tr('管理 {0}',h.name)} onClick={manage} disabled={busy}><Ellipsis size={18}/></IconBtn>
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
    <button className="textbtn" disabled={busy} onClick={()=>{configure(undefined);confirm(false)}}><ArrowLeft size={15}/>{tr('全部主机')}</button>
    <label>{tr('主机别名')}<div className="flex"><input value={name} maxLength={32} onChange={e=>edit(e.target.value)}/><button className="outline" disabled={busy||!name.trim()} onClick={async()=>{
      if(await act('local/rename',{id:settings.id,name:name.trim()}))configure(undefined)
    }}>{tr('保存')}</button></div></label>
    <div className="peer"><strong><Fingerprint size={16}/>{settings.address}</strong><code>{settings.pin}</code>
      <small>{settings.viewer?tr('只读查看'):tr('查看与控制')}{settings.expires?tr(' · 授权至 {0}',stamp(settings.expires)):''}</small></div>
    {!remove?<button className="textbtn danger" onClick={()=>confirm(true)}><Trash2 size={15}/>{tr('移除这台主机')}</button>:<>
      <p className="hint">{tr('退出登录会撤销此设备的授权。主机上的群聊和任务会保留。主机离线时，可先清除本机凭据，之后再到主机上撤销授权。')}</p>
      <div className="flex wrap">{[true,false].map(revoke=><button key={String(revoke)} disabled={busy} className="outline danger" onClick={()=>{
        const run=async()=>{if(await act('local/forget',{id:settings.id,revoke},d.active===settings.id)){configure(undefined);confirm(false)}}
        if(d.active===settings.id)guard(()=>void run());else void run()
      }}>{revoke?tr('退出并移除'):tr('只清除本机凭据')}</button>)}<button className="textbtn" onClick={()=>confirm(false)}>{tr('取消')}</button></div>
    </>}
  </div>
  return <div className="host-list">
    {!handheld&&<div className={'host-row local'+(d.active==='local'?' active':'')}>
      <button disabled={busy} onClick={()=>pick('local')}>
        <span className="host-glyph"><Monitor size={21}/></span>
        <div className="grow"><b>{local?tr('这台电脑'):tr('在这台电脑上运行')}<small>{d.platform}</small></b>
          <span>{local?tr('{0} 个任务进行中 · {1} 个待处理{2}',local.running,local.waiting,(local.share?tr(' · 共享中'):'')):tr('自动检测本机的智能体 CLI')}</span></div>
        {d.active==='local'?<Check size={18}/>:<ArrowUpRight size={19}/>}
      </button>
    </div>}
    {d.canRestore&&!handheld&&<button className="textbtn restore-host" disabled={busy} onClick={async()=>{
      const result=await act('local/restore',{})
      if(typeof result?.count==='number')showRecovered(result.count)
    }}><ArchiveRestore size={14}/>{tr('首次使用？从合流备份恢复到本机')}</button>}
    {recovered!==undefined&&<p role="status" className="green">{tr('已恢复 {0} 个协作空间。选择“在这台电脑上运行”即可查看。',recovered)}</p>}
    {d.hosts.length>0&&<div className="remote-list">
      <div className="host-caption">{tr('已配对的主机 ')}<small>{d.hosts.length} / 12</small></div>
      {d.hosts.map(h=><Saved key={h.id} h={h} active={h.id===d.active} busy={busy} pick={()=>pick(h.id)} manage={()=>{edit(h.name);configure(h)}}/>)}
    </div>}
    <div className="host-row"><button disabled={busy} onClick={pair}>
      <span className="host-glyph">{d.hosts.length?<Plus size={20}/>:<Cloud size={22}/>}</span>
      <div className="grow"><b>{d.hosts.length?tr('添加远程主机'):tr('连接已有主机')}</b><span>{tr('通过 Tailscale 连接 VPS 或其他电脑')}</span></div>
      <ChevronRight size={18}/>
    </button></div>
    {d.active&&<p className="hint">{tr('群聊、文件和 CLI 会话保存在各自主机上。切换后，原主机上的任务会继续运行。')}</p>}
    {say(d.warning??'')}
  </div>
}
function InviteQR({code}:{code:string}){
  const qr=qrcode(0,'M')
  qr.addData(code,'Byte');qr.make()
  const size=qr.getModuleCount()
  let path=''
  for(let r=0;r<size;r++)for(let c=0;c<size;c++)if(qr.isDark(r,c))path+='M'+c+' '+r+'h1v1h-1z'
  return <svg className="invite-qr" role="img" aria-label={tr('一次性配对二维码')} viewBox={'-4 -4 '+(size+8)+' '+(size+8)} shapeRendering="crispEdges"><path fill="#fff" d={'M-4 -4h'+(size+8)+'v'+(size+8)+'h-'+(size+8)+'z'}/><path fill="#071914" d={path}/></svg>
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
    try{await navigator.clipboard.writeText(invite.code);copied(tr('已复制'))}
    catch{
      area.current?.focus();area.current?.select()
      copied(document.execCommand('copy')?tr('已复制'):tr('请按复制快捷键。'))
    }
  }
  return <div className="host-pane">
    <div className="share-state">
      <span className="host-glyph">{active?<Wifi size={21}/>:<WifiOff size={21}/>}</span>
      <div className="grow"><h3>{active?tr('正在通过 Tailscale 共享'):tr('仅限本机')}</h3><small>{active?active.host+':'+active.port:tr('开启后，已配对的手机和电脑可以连接本机。')}</small></div>
      {active&&<button className="outline" disabled={busy} onClick={()=>ask(true)}>{tr('关闭共享')}</button>}
    </div>
    {closing&&active&&<div className="host-confirm"><p>{tr('关闭后会立即断开远程连接，并作废未使用的配对码。本机任务继续运行，已配对设备可在下次共享时重新连接。')}</p>
      <div className="flex end"><button className="outline" onClick={()=>ask(false)}>{tr('取消')}</button>
        <button className="primary" disabled={busy} onClick={async()=>{if(await act('local/unshare',{})){ask(false);show(undefined)}}}>{tr('确认关闭')}</button></div></div>}
    {!active?<div className="share-start">
      <h3><Network size={17}/>{tr('让手机连接这台电脑')}</h3>
      <ol><li>{tr('让电脑和手机加入同一个 Tailscale 私网。')}</li><li>{tr('开启共享，选择权限，再生成一次性配对码。')}</li><li>{tr('在手机上选择连接主机，扫码或粘贴配对码。请保持电脑开机并运行合流。')}</li></ol>
      <div className="flex wrap"><label>{tr('私网端口')}<input type="number" min={1024} max={65535} value={port} onChange={e=>changePort(e.target.value)}/></label>
        <button className="primary" disabled={busy||!enabled} onClick={()=>void act('local/share',{port:Number(port)})}><Radio size={15}/>{tr('开启共享')}</button>
      </div>
      <p className="hint">{tr('只在本机 Tailscale 地址上共享。退出合流后自动关闭，不会修改 Tailscale 或防火墙设置。')}</p>
    </div>:<>
      {valid?<div className="invite">
        <InviteQR code={invite.code}/>
        <div className="grow">
          <b>{tr('{0} · {1} 秒后失效',invite.restricted?tr('指定项目'):invite.viewer?tr('只读查看'):tr('查看与控制'),Math.max(0,Math.ceil((invite.expires-now)/1000)))}</b>
          <p className="hint">{tr('{0}只用于你自己的设备，请勿发到群聊。',invite.ip?tr('只允许 {0} 配对。',invite.ip):'')}</p>
          <textarea rows={4} readOnly spellCheck="false" aria-label={tr('一次性配对码')} ref={area} value={invite.code} onFocus={e=>e.currentTarget.select()}/>
          <div className="flex wrap"><button className="textbtn" onClick={()=>void copyCode()}><Copy size={14}/>{copy||tr('复制配对码')}</button>
            <button className="textbtn danger" onClick={async()=>{if(await act('local/cancel',{}))show(undefined)}}>{tr('作废')}</button></div>
        </div>
      </div>:<div className="offer">
        <h3><KeyRound size={16}/>{tr('配对新设备')}</h3>
        {invite&&!local.ticket&&<p className="hint">{tr('上一个配对码已使用或已失效。')}</p>}
        {!!studio?.info.hostOwner&&<label className="st-consent"><input type="checkbox" role="switch" checked={project} onChange={e=>restrict(e.target.checked)}/>{tr('限定项目、权限和有效期')}</label>}
        {project&&studio?<ScopeFields rooms={studio.rooms} value={grant} change={setGrant}/>:<div className="share-perms">{[true,false].map(v=><button key={String(v)} aria-pressed={viewer===v} onClick={()=>setViewer(v)}>
          {v?<Eye size={17}/>:<UsersRound size={17}/>}<div><b>{v?tr('只读查看'):tr('查看与控制')}</b><small>{v?tr('查看群聊、进度与文件'):tr('允许分配任务和调用 CLI')}</small></div>
        </button>)}</div>}
        <label>{tr('限制接收设备的 Tailscale IPv4 地址 ')}<small>{tr('可选')}</small><input autoComplete="off" maxLength={15} placeholder={tr('例如 100.88.20.5')} value={ip} onChange={e=>address(e.target.value)}/></label>
        <div className="flex wrap">
          <button className="primary" disabled={busy||project&&(!grant.spaces.length||grant.hours<1||grant.hours>720)} onClick={()=>void issue()}>{local.ticket?tr('作废旧码并重新生成'):tr('生成配对码')}</button>
          {local.ticket?<button className="outline" disabled={busy} onClick={()=>void act('local/cancel',{})}>{tr('作废当前配对码')}</button>:<small>{tr('10 分钟内有效 · 只能使用一次')}</small>}
        </div>
      </div>}
      <details className="cert-info"><summary>{tr('核对本机证书指纹')}</summary><code>{active.fingerprint}</code><small>{tr('有效期至 {0}',stamp(Date.parse(active.until)))}</small></details>
    </>}
    <div className="paired"><h3><Smartphone size={16}/>{tr('已授权的设备 ')}<small>{local.devices.length}</small></h3>
      {!local.devices.length&&<p className="hint">{tr('还没有设备获得访问权限。')}</p>}
      {local.devices.map(d=><div key={d.id}>
        <div className="flex between"><div className="grow"><b>{d.name} · {d.scope?tr('指定项目 · {0}',d.scope.rights.map(x=>grants[x]).join(tr('、'))):d.viewer?tr('只读'):tr('可控制')}</b><p className="hint">{tr('{0} · {1} 配对 · {2} 到期',d.peer,stamp(d.created),stamp(d.expires))}</p></div>
          <button className="textbtn danger" onClick={()=>select(drop===d.id?'':d.id)}>{drop===d.id?tr('取消'):tr('撤销')}</button></div>
        {drop===d.id&&<div className="flex between"><small>{tr('撤销后，这台设备需要重新配对。已保存的副本无法远程收回。')}</small><button disabled={busy} className="outline danger" onClick={()=>void act('local/revoke',{id:d.id})}>{tr('确认撤销')}</button></div>}
      </div>)}
    </div>
  </div>
}

function LocalTools({d,busy,act,stop}:{d:HostDirectory;busy:boolean;act:Run;stop:()=>void}){
  const [ask,confirm]=useState(false)
  const [count,result]=useState<number>()
  return <>
    <h3><DatabaseBackup size={16}/>{tr('本机数据')}</h3>
    <p className="hint">{tr('导出所有协作空间、常用团队和文件。备份含明文，请加密保管。可在新电脑第一次启动本机服务前恢复，也可迁移到 Linux 主机。')}</p>
    <button className="outline" disabled={busy} onClick={async()=>{
      result(undefined)
      const value=await act('local/backup',{})
      if(typeof value?.count==='number')result(value.count)
    }}>{tr('备份本机协作空间')}</button>
    {count!==undefined&&<p role="status" className="green">{tr('已导出 {0} 个协作空间。备份不包含配对授权和 CLI 会话。',count)}</p>}
    <h3><Power size={16}/>{tr('后台运行')}</h3>
    <label className="check"><input type="checkbox" role="switch" disabled={busy} checked={!!d.resumeLocal} onChange={e=>void act('local/preferences',{resumeLocal:e.target.checked})}/>{tr('打开合流时启动本机服务，即使上次使用的是远程主机')}</label>
    <label className="check"><input type="checkbox" role="switch" disabled={busy} checked={!!d.keepAwake} onChange={e=>void act('local/preferences',{keepAwake:e.target.checked})}/>{tr('本机运行任务或共享时，防止系统因闲置进入睡眠')}</label>
    <p className="hint">{tr('关闭窗口后本机服务继续运行。退出应用会停止服务，重新打开后需手动开启共享。休眠、合盖或断网仍可能中断连接。')}</p>
    {!ask?<button className="outline danger" onClick={()=>confirm(true)}>{tr('停止本机服务')}</button>:
      <div className="host-confirm"><p>{tr('请先暂停正在执行的任务。停止后会断开远程设备，保留本机记录。')}</p>
        <div className="flex end"><button className="outline" onClick={()=>confirm(false)}>{tr('取消')}</button><button className="primary destructive" disabled={busy} onClick={stop}>{tr('确认停止')}</button></div>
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
    wait(path==='local/select'&&body.id==='local'?tr('正在检测本机 CLI、登录状态和可用模型…'):path==='local/share'?tr('正在核对 Tailscale 并准备本机证书…'):tr('正在处理…'))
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
  const confirm=pending&&<div className="host-confirm"><p>{tr('还有未发送的草稿或正在编辑的需求。切换主机会清除当前窗口的草稿，保留已发送的消息和正在执行的任务。')}</p>
    <div className="flex end"><button className="outline" onClick={()=>queue(undefined)}>{tr('返回编辑')}</button><button className="primary" onClick={()=>{queue(undefined);pending()}}>{tr('继续切换')}</button></div>
  </div>
  const list=<HostList d={d} busy={busy} act={act} guard={guard} pair={()=>guard(()=>select('pair'))} canReturn={offline?undefined:close}/>
  const content=tab==='pair'?<Access error={error} busy={busy} enter={pair} back={handheld&&!d.hosts.length?undefined:()=>select('list')}/>:<>
    {confirm}
    {!pending&&<>
      {tab==='list'&&list}
      {tab==='list'&&info&&<button className="outline cli-shortcut" onClick={()=>select('environment')}><KeyRound size={15}/>{installing?tr('查看 CLI 安装进度'):tr('安装 CLI 并登录')}<ChevronRight size={15}/></button>}
      {tab==='list'&&close&&<DisplayButton/>}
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
  if(close)return <Modal close={()=>{if(!busy)close()}} title={tr('主机与设备')}>
    {tab!=='pair'&&<div className="host-tabs">
      <button aria-pressed={tab==='list'} onClick={()=>select('list')}><Server size={16}/>{tr('主机列表')}</button>
      {owner&&<button aria-pressed={tab==='share'} onClick={()=>select('share')}><Smartphone size={16}/>{tr('共享给手机')}{d.local?.share&&<i className="dot online"/>}</button>}
      {info&&<button aria-pressed={tab==='environment'} onClick={()=>select('environment')}><Laptop size={16}/>{tr('运行环境')}</button>}
    </div>}
    <div className={tab==='pair'?'in-modal':'padded host-settings'}>
      {tab==='list'&&d.active&&<div className="current-host"><div className="grow"><small>{offline?tr('连接中断'):tr('当前主机')}</small><h3>{activeLabel(d)}</h3></div>
        {owner&&<button className="textbtn" onClick={()=>select('share')}><Radio size={14}/>{d.local?.share?tr('管理共享'):tr('配对手机')}</button>}</div>}
      {content}
    </div>
  </Modal>
  if(tab==='pair')return content
  return <main className="host-home">
    <section className="host-window">
      <div className="host-story"><div className="identity-row"><Brand/><DisplayButton icon/></div><Landscape place="host"/><div className="host-line">
        <h2>{tr('把任务交给你的助理')}</h2>
        <p>{tr('组建团队、跟进进度、查看成果。')}<br/>{tr('在电脑和手机上同步查看任务进展。')}</p>
      </div></div>
      <div className="host-select">
        <div className="host-mobile-brand"><div className="identity-row"><Brand/><DisplayButton icon/></div><Landscape place="compact"/></div>
        <div className="host-title"><span><ShieldCheck size={15}/>{tr('个人工作台')}</span>
          <h1>{tr('选择运行主机')}</h1>
          <p>{handheld?tr('查看已配对的主机，或添加电脑或 VPS。'):tr('群聊、任务和文件保存在你选择的主机上。')}</p>
        </div>
        {content}
        <div className="host-bottom"><LockKeyhole size={13}/>{handheld?tr('配对时会核对服务器身份'):tr('本机默认只允许本地访问')}{!d.updates&&<><span className="grow"/>v{roomVersion}</>}</div>
      </div>
    </section>
  </main>
}
