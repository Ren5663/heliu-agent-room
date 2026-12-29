import {localVault} from './locker.ts'
import {Portal,SameWork} from './panel.tsx'
import type {Panel,Studio} from './panel.tsx'
import {Workspace,RoomLinks,NoticeCenter,ScopedTools} from './studio.tsx'
import {Assistant,AssistantTour} from './assistant.tsx'
import {spaceOptions} from './brief.tsx'
import {Drafts} from './drafts.ts'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { PanelsTopLeft, Activity, Archive, ArchiveRestore, ArrowLeft, ArrowUpRight, Bot, CalendarClock, Check, ChevronDown, ChevronRight, CircleStop, CircleX, Ellipsis, Files, FolderKanban, History as HistoryIcon, Inbox, Kanban, Menu, MessageCircleMore, MonitorCog, Moon, PanelLeft, Pause, Play, Plus, Search, Server, Settings2, SquareTerminal, Sun, UsersRound, X, Zap } from 'lucide-react'
import { needsDecision, summaryState, summarize } from '../shared/types.ts'
import { newer, previous } from '../shared/feed.ts'
import type { Summary, Info, View, Room, Change, CreateInput } from '../shared/types.ts'
import * as api from './api.ts'
import { offline, sample } from './api.ts'
import { native,managed,storageScope } from './native.ts'
import { NativeShell,HostView,HostLabel } from './hosts.tsx'
import type {HostDirectory} from '../shared/hosts.ts'
import {activeLabel} from '../shared/hosts.ts'
import { Brand, Avatar, IconBtn, Loader, Connection, Modal, Empty, date } from './ui.tsx'
import { Members, Compose } from './compose.tsx'
import { Board, Overview, GoalDetail, CardDetail, GateBox } from './board.tsx'
import { Chat } from './chat.tsx'
import { Results, History, FilePreview } from './results.tsx'
import { Access, Machine } from './status.tsx'
import { Queue, QueueLink } from './queue.tsx'
import {Attention} from './attention.tsx'
import './style.css'
import './simple.css'
import './studio.css'

const tabs=[{id:'board',label:'任务看板',Icon:Kanban},{id:'files',label:'交付物',Icon:Files},{id:'history',label:'运行记录',Icon:HistoryIcon}] as const
type Tab=typeof tabs[number]['id']
type Popup=''|'new'|'custom'|'fork'|'goal'|'members'|'cancel'|'machine'|'queue'|'attention'|'trial'
const assistantId='@assistant'
const fragment=location.hash
if(fragment.startsWith('#ticket='))history.replaceState(null,'',location.pathname)
function storage(key:string,value?:string){
  if(key==='last'||key==='seen')key=storageScope()+key
  try{if(value!==undefined)localStorage.setItem('heliu.'+key,value);return localStorage.getItem('heliu.'+key)}catch{return null}
}
function App({initial}:{initial?:HostDirectory}){
  const [hosts,updateHosts]=useState(initial)
  const [dirty,markDirty]=useState(false)
  const [info,setInfo]=useState<Info>()
  const [home,showHome]=useState(!!api.tour&&fragment==='#assistant')
  const [space,filterSpace]=useState('')
  const [botUnread,botBadge]=useState(0)
  const start=useRef(true)
  const [drafts,replaceDrafts]=useState(()=>new Drafts())
  const unsent=useSyncExternalStore(drafts.subscribe,drafts.marked)
  const composing=useRef(false)
  const [rooms,list]=useState<Summary[]>(api.samples.map(a=>summarize(a.view.room)))
  const [view,setView]=useState<View|undefined>(sample?.view)
  const snapshot=useRef<View|undefined>(view)
  snapshot.current=view
  const [seen,read]=useState<Record<string,number>>(()=>{
    try{return JSON.parse(storage('seen')||'{}')??{}}catch{return {}}
  })
  const [loadingEarlier,loading]=useState(false)
  const [focusWaiting,filterWaiting]=useState(false)
  const [ready,setReady]=useState(offline)
  const [online,setOnline]=useState(offline)
  const [auth,requireAuth]=useState(false)
  const [disconnect,confirmDisconnect]=useState(false)
  const [loginMsg,loginError]=useState('')
  const [locked,lock]=useState(false)
  const [version,reload]=useState(0)
  const [setup,openSetup]=useState(false)
  const [custom,planTeam]=useState<import('./brief.tsx').ManualSetup>()
  const [stack,setStack]=useState<Panel[]>([])
  const [similar,showSimilar]=useState<{data:CreateInput;matches:import('../shared/studio.ts').Duplicate[]}>()
  const [popup,pop]=useState<Popup>(offline&&fragment==='#team'?'trial':'')
  // Only the explicit hand-off from assistant settings shares a draft with
  // the manual team editor. A separate room must not consume a pending reply.
  const original=useMemo(()=>{
    if(!home||popup!=='custom')return
    const draft=drafts.current('assistant')
    if(!draft.pending&&!draft.restored&&!draft.missing&&!draft.route?.target)return draft
  },[popup,home,drafts])
  const [more,menu]=useState(false)
  const [card,detail]=useState('')
  const [preview,inspect]=useState<Change>()
  const [tab,page]=useState<Tab>('board')
  const [mobileChat,showChat]=useState(false)
  const [drawer,showDrawer]=useState(false)
  const [compact,minimize]=useState(storage('compact')==='yes')
  const [query,search]=useState('')
  const [find,finding]=useState(false)
  const [archived,archive]=useState(false)
  const [toast,tell]=useState('')
  const [night,theme]=useState(storage('theme')==='dark')
  const [skew,setSkew]=useState(0)
  const current=useRef(view?.room.id||storage('last')||'')
  const active=useRef(false)
  const body=useRef<HTMLDivElement>(null)
  const clear=useRef<number>(0)
  const request=useRef(0)
  const settingsRead=useRef(0)
  const selection=useRef(0)
  const [error,problem]=useState('')
  const r=home?undefined:view?.room
  const unread=(item:Summary|Room)=>offline||!(item.id in seen)?0:Math.max(0,(item.posts||0)-seen[item.id])
  const unreadAll=botUnread+rooms.reduce((s,item)=>s+(item.archived?0:unread(item)),0)
  const waiting=rooms.filter(needsDecision).length
  useEffect(()=>{
    if(offline||!rooms.length)return
    const track=()=>{
      const isReading=document.visibilityState==='visible'&&(innerWidth>830||mobileChat)
      read(old=>{
        const fresh:Record<string,number>={}
        let changed=false
        for(const item of rooms){
          const n=item.posts??0
          const active=isReading&&item.id===r?.id
          const last=active?r?.posts??0:old[item.id]??n
          fresh[item.id]=Math.min(last,n)
          if(fresh[item.id]!==old[item.id])changed=true
        }
        if(!changed)return old
        storage('seen',JSON.stringify(fresh))
        return fresh
      })
    }
    track()
    document.addEventListener('visibilitychange',track)
    window.addEventListener('resize',track)
    return()=>{document.removeEventListener('visibilitychange',track);window.removeEventListener('resize',track)}
  },[rooms,r?.id,r?.posts,mobileChat])
  useEffect(()=>{if(!waiting)filterWaiting(false)},[waiting])
  const readonly=offline||!!info?.viewer
  const personal=!!info?.assistant&&!readonly
  const enhanced=personal&&!!info?.studio
  const searchOnly=!offline&&!!info?.studio&&!!info.viewer
  const replay=api.tour&&rooms.find(s=>s.id===api.tour?.room.id)
  const assistantNav=personal||!!replay&&(home||r?.id===replay.id)
  const ended=r?.status==='finished'||r?.status==='cancelled'
  const noPopup=()=>pop('')
  const resetIdentity=()=>{
    setStack([]);showSimilar(undefined)
    if(hosts){drafts.close();location.reload();return}
    ++request.current;++selection.current;++settingsRead.current
    composing.current=false;drafts.close();replaceDrafts(new Drafts())
    current.current='';storage('last','');start.current=true;showHome(false);filterSpace('');botBadge(0)
    setInfo(undefined);list([]);setView(undefined);setOnline(false)
    noPopup();planTeam(undefined);detail('');inspect(undefined);menu(false);showDrawer(false);showChat(false);page('board')
    search('');finding(false);archive(false);filterWaiting(false);confirmDisconnect(false);problem('')
    requireAuth(true)
  }
  function notify(text:string){
    tell(text);clearTimeout(clear.current)
    clear.current=window.setTimeout(()=>tell(''),5300)
  }
  function errorText(e:unknown){return e instanceof TypeError?'连接中断，请检查网络。':e instanceof Error?e.message:'请求失败'}
  function fail(e:unknown) {
    if(e instanceof api.LoginError){
      resetIdentity();loginError(e.message)
    } else notify(errorText(e))
  }
  async function refresh(){
    if(offline)return
    const stamp=++request.current
    const data=await api.rooms()
    if(stamp!==request.current)return
    list(data)
    const id=current.current===assistantId||composing.current&&!snapshot.current?'':data.some(d=>d.id===current.current)?current.current:data.find(d=>!d.archived)?.id||''
    if(id){
      current.current=id
      const old=snapshot.current
      const currentRoom=old?.room.id===id?old:undefined
      if(!currentRoom||data.find(d=>d.id===id)?.rev!==currentRoom.room.rev){
        const after=currentRoom?.messages.at(-1)?.seq??0
        const snap=await api.view(id,undefined,after)
        if(current.current===id&&stamp===request.current)setView(old=>newer(old,snap,after))
      }
    }
    if(stamp===request.current)setReady(true)
  }
  async function earlier(){
    const before=view?.messages[0]?.seq
    if(!r||!before||loadingEarlier||offline)return
    loading(true)
    try{
      const snap=await api.view(r.id,undefined,-before)
      setView(old=>previous(old,snap,before))
    }catch(e){fail(e)}finally{loading(false)}
  }
  async function syncInfo(check=false){
    const n=++settingsRead.current
    const latest=await api.info(check)
    if(n!==settingsRead.current)return
    if(start.current){
      start.current=false
      if(latest.assistant&&!latest.viewer){
        current.current=assistantId
        showHome(true)
      }
    }
    if(!latest.assistant&&current.current===assistantId){
      current.current='';showHome(false);botBadge(0)
    }
    setInfo(old=>check?{...old,...latest}:latest);setSkew(latest.now-Date.now())
  }
  async function saveTeam(action:Record<string,unknown>){
    if(readonly)throw new Error('本机仅可查看')
    try{
      const {id}=await api.save('teams',action)
      await syncInfo()
      return id
    }catch(e){
      if(e instanceof api.LoginError)fail(e)
      throw e
    }
  }
  async function refreshModels(){
    try{await syncInfo(true);notify('已重新检测 CLI 和模型目录')}catch(e){fail(e)}
  }
  async function enter(ticket:string) {
    lock(true)
    try{
      await api.login(ticket)
      loginError('');requireAuth(false);setReady(false);reload(n=>n+1)
    }catch(e){requireAuth(true);loginError(errorText(e))}
    finally{lock(false)}
  }
  async function connect(signal:AbortSignal){
    let delay=550
    while(!signal.aborted) {
      try{
        await syncInfo()
        if(signal.aborted)return
        await refresh()
        if(signal.aborted)return
        setOnline(true);problem('')
        await api.stream(signal,id=>{
          if(signal.aborted)return
          delay=550
          setOnline(true)
          if(!id&&!native||id==='preferences')void syncInfo().catch(fail)
          void refresh().catch(fail)
        })
      }catch(e){
        if(signal.aborted)return
        if(e instanceof api.LoginError){resetIdentity();setReady(true);return}
        problem(errorText(e))
      }
      if(signal.aborted)return
      setOnline(false)
      await new Promise(resolve=>setTimeout(resolve,delay))
      delay=Math.min(9000,Math.ceil(delay*1.7))
    }
  }
  useEffect(()=>{
    if(offline||auth)return
    if(!version&&fragment.startsWith('#ticket=')&&!native){void enter(fragment);return}
    const ctrl=new AbortController()
    void connect(ctrl.signal)
    const visible=()=>{if(document.visibilityState==='visible')void refresh().catch(fail)}
    document.addEventListener('visibilitychange',visible)
    return()=>{ctrl.abort();document.removeEventListener('visibilitychange',visible)}
  },[version,auth])
  useLayoutEffect(()=>{
    document.documentElement.dataset.theme=night?'dark':'light'
    storage('theme',night?'dark':'light')
  },[night])
  useEffect(()=>{document.title=(!auth&&unreadAll?'('+unreadAll+') ':'')+(!auth&&r?r.title+' · ':'')+'合流'},[r?.title,auth,unreadAll])
  useEffect(()=>{
    const handler=(e:KeyboardEvent)=>{
      if(e.isComposing||e.keyCode===229||e.defaultPrevented)return
      if(e.key==='Escape'){menu(false);showDrawer(false)}
      if(e.key==='n'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!readonly&&!(e.target as HTMLElement)?.matches('input,textarea,select')&&!document.querySelector('dialog[open]')){
        e.preventDefault();pop('new')
      }
    }
    window.addEventListener('keydown',handler)
    return()=>window.removeEventListener('keydown',handler)
  },[readonly])
  useEffect(()=>{
    if(!enhanced||!info?.draftScope)return
    let live=true
    const lost=()=>{if(document.visibilityState!=='visible')void drafts.flush()}
    const check=async()=>{
      const total=await drafts.reconcile(api.received)
      if(live&&total)notify('已核实 '+total+' 条消息送达')
    }
    void drafts.attach(localVault(info.draftScope)).then(check).catch(()=>{})
    document.addEventListener('visibilitychange',lost)
    window.addEventListener('pagehide',lost)
    return()=>{live=false;document.removeEventListener('visibilitychange',lost);window.removeEventListener('pagehide',lost)}
  },[drafts,enhanced,info?.draftScope])
  useEffect(()=>{
    if(online&&enhanced)void drafts.reconcile(api.received).then(n=>{if(n)notify('已核实 '+n+' 条消息送达')}).catch(()=>{})
  },[online,enhanced,drafts])
  function toAssistant(){
    ++selection.current
    current.current=assistantId
    composing.current=false
    showHome(true);setView(undefined)
    showDrawer(false);showChat(false);menu(false);page('board');noPopup()
    detail('');inspect(undefined);archive(false);filterWaiting(false);search('')
  }
  const select=async(id:string,destination:'board'|'chat'|'files'='board')=>{
    const token=++selection.current
    try{
      const value=offline?api.samples.find(a=>a.view.room.id===id)?.view:await api.view(id)
      if(token!==selection.current)return false
      if(!value||value.room.id!==id)throw new Error('未能打开对应协作室，请刷新后重试。')
      // Keep the previous room, actions and draft together until the new snapshot is ready.
      current.current=id
      composing.current=false
      if(!offline)storage('last',id)
      setView(old=>old?.room.id===id&&old.room.rev>value.room.rev?old:value)
      body.current?.scrollTo(0,0)
      showDrawer(false);menu(false);search('');showHome(false)
      showChat(destination==='chat');page(destination==='files'?'files':'board')
      return true
    }catch(e){
      if(token===selection.current)fail(e)
      return false
    }
  }
  function openOverviewRoom(item:Summary){
    noPopup();archive(false);filterWaiting(false);finding(false)
    void select(item.id).then(ok=>{
      if(!ok||current.current!==item.id||!needsDecision(item))return
      if(item.status!=='waiting'){
        if(enhanced)openPanel({page:'focus',room:item.id})
        return
      }
      requestAnimationFrame(()=>{
        if(current.current!==item.id)return
        const box=body.current?.querySelector<HTMLElement>('.gate')
        box?.scrollIntoView({block:'center'})
        box?.focus({preventScroll:true})
      })
    })
  }
  function switchPage(id:Tab){
    page(id);showChat(false)
    body.current?.scrollTo(0,0)
  }
  async function mutate(value:Record<string,unknown>|CreateInput,create=false,separate=false) {
    if(active.current||readonly||(!create&&!r))return false
    active.current=true
    lock(true)
    try {
      const sendToBot=create&&personal
      const output=sendToBot?await api.save('assistant',{...value,guard:enhanced&&!separate,op:value.engine==='demo'?'demo':'create'}):await api.save(create?'rooms':'rooms/'+r!.id+'/actions',value)
      if(create) {
        noPopup();detail('');archive(false);filterWaiting(false);finding(false)
        if(sendToBot&&original&&value.engine!=='demo')drafts.clear('assistant',original)
        filterSpace('');await select(output.id)
      }
      await refresh()
      return true
    }catch(e){
      if(create&&e instanceof api.DuplicateError)showSimilar({data:value as CreateInput,matches:e.matches})
      else fail(e)
      return false
    }finally{lock(false);active.current=false}
  }
  const submit=(x:CreateInput)=>mutate(popup==='custom'&&custom?{...x,space:custom.space,spaceName:custom.spaceName}:x,true)
  const demo=()=>submit({engine:'demo',goal:''})
  const logout=async()=>{
    try{if(drafts.state().enabled)await drafts.enable(false);await api.logout()}catch{}
    resetIdentity();loginError('')
  }
  const spaces=spaceOptions(rooms)
  const shown=rooms.filter(a=>(!space||space===a.space?.id)&&a.archived===archived&&(archived||!focusWaiting||needsDecision(a))&&a.title.toLowerCase().includes(query.toLowerCase()))
  const modalError=toast&&<div className="toast" role="status">{toast}<IconBtn title="隐藏提示" onClick={()=>tell('')}><X size={15}/></IconBtn></div>
  if(auth)return <Access error={loginMsg} enter={enter} busy={locked}/>
  if(!ready||(!info&&!offline))return <main className="connecting"><Brand/><Loader text={error||(hosts?'正在连接 '+activeLabel(hosts)+'…':'正在连接协作室…')}/>
    {hosts&&<button className="outline" onClick={()=>pop('machine')}>选择其他主机</button>}
    {hosts&&popup==='machine'&&<HostView directory={hosts} close={noPopup} update={updateHosts} offline/>}
    {error&&<>
    <button className="outline" onClick={()=>reload(n=>n+1)}>重试</button>
    {native&&!hosts&&<><button className="textbtn" onClick={()=>confirmDisconnect(true)}>更换服务器</button>
    {disconnect&&<div className="peer">这会清除当前设备的本地凭据。请在旧 VPS 使用 ./room revoke 撤销服务器上的授权。
      <button className="outline danger" onClick={async()=>{await api.forgetPeer();resetIdentity();loginError('')}}>清除本机凭据并重新配对</button></div>}</>}
  </>}</main>
  const action=(value:Record<string,unknown>)=>mutate({...value,cycle:r?.cycle})
  const focus=r?.cards.find(t=>t.id===card)
  const drawerOpen=drawer?' expanded':''
  const closeDesk=()=>setStack([])
  const openPanel=(p:Panel,replace=false)=>{
    showDrawer(false);menu(false);noPopup();inspect(undefined);detail('');tell('')
    if(!replace&&stack.length>=12){notify('请先返回上一级');return}
    setStack(old=>[...(replace?old.slice(0,-1):old),p])
  }
  const context:Studio|undefined=enhanced||searchOnly?{info:info!,rooms,drafts,room:r,online,open:openPanel,close:closeDesk,back:()=>setStack(old=>old.slice(0,-1)),
    go:(id,dest)=>{closeDesk();filterSpace('');void select(id,dest)},bot:()=>{closeDesk();toAssistant()},sync:()=>syncInfo(true),
    refresh,notify,setup:()=>{closeDesk();openSetup(true)},machine:()=>{closeDesk();pop('machine')}}:undefined
  const pendingCount=rooms.reduce((sum,row)=>sum+(row.archived?0:row.decisions?.count??0),0)
  return <Portal.Provider value={context}><div className={'workspace'+(assistantNav?' with-bot':'')+(home?' bot-home':'')+(compact?' slim':'')+(mobileChat?' chat-active':'')+(offline?' offline':'')}>
    {drawer&&<button className="scrim" aria-label="收起侧栏" onClick={()=>showDrawer(false)}/>}
    <aside className={'sidebar'+drawerOpen}>
      <div className="brand-wrap"><Brand/><IconBtn title="关闭侧栏" extra="closeSide" onClick={()=>showDrawer(false)}><X size={18}/></IconBtn></div>
      {personal&&<button className="assistant-link" aria-current={home?'page':undefined} onClick={toAssistant}>
        <Bot size={18}/>主 Bot<span className="grow"/>{unsent.has('assistant')&&<small>草稿</small>}{!!botUnread&&<span className="unread">{botUnread}</span>}
      </button>}
      {searchOnly&&<button className="st-side" onClick={()=>openPanel({page:'search'})}><Search size={17}/>跨群搜索</button>}
      {enhanced&&<button className="st-side" aria-label="打开工作台" onClick={()=>openPanel({page:'home'})}><PanelsTopLeft size={17}/>工作台</button>}
      {!readonly&&!personal&&<button className="primary new" onClick={()=>{showDrawer(false);pop('new')}}><Plus size={17}/>新建协作室<kbd>N</kbd></button>}
      {replay&&<button className="assistant-link" aria-current={home?'page':undefined} onClick={toAssistant}><Bot size={18}/>主 Bot 演示</button>}
      {offline&&window.HELIU_EXAMPLE_SETUP&&<button className="outline new" onClick={()=>{showDrawer(false);pop('trial')}}><UsersRound size={16}/>试配团队</button>}
      {offline&&<div className="offlineNotice"><CircleMessage/>离线协作记录</div>}
      {rooms.length>0&&!archived&&<button className={'need-help'+(waiting?'':' normal')} aria-pressed={focusWaiting} onClick={()=>{if(focusWaiting)filterWaiting(false);else{showDrawer(false);pop('attention')}}}>
        {waiting?<ClockBadge/>:<Activity size={15}/>}{focusWaiting?'返回全部协作室':waiting?'等我处理':'协作总览'}<span>{waiting||<ChevronRight size={15}/>}</span></button>}
      <div className="section-label"><button onClick={()=>archive(!archived)}>{archived?'已归档':'协作室'} <span>{shown.length}</span><ChevronDown size={13}/></button>
        <span className="grow"/>
        {personal&&<IconBtn title="新建协作室" onClick={()=>{showDrawer(false);pop('new')}}><Plus size={16}/></IconBtn>}
        <IconBtn title="查找协作室" onClick={()=>{finding(!find);search('')}}><Search size={15}/></IconBtn></div>
      {personal&&(find||space)&&spaces.length>0&&<select className="filter-space" aria-label="按工作空间筛选" value={space} onChange={e=>filterSpace(e.target.value)}>
        <option value="">全部工作空间</option>{spaces.map(s=><option key={s.id} value={s.id}>{s.name} · {s.id.slice(0,6)}</option>)}
      </select>}
      {find&&<div className="search roomsearch"><Search size={14}/><input autoFocus aria-label="查找协作室" placeholder="输入名称" value={query} onChange={e=>search(e.target.value)}/></div>}
      <div className="room-list">
        {shown.map(s=><button key={s.id} aria-current={!home&&s.id===r?.id?'page':undefined} onClick={()=>void select(s.id)} className="room-item" data-decision={needsDecision(s)||undefined}>
          {s.status==='finished'?<Check size={16} className="room-done"/>:<i className={'dot '+s.status}/> }<div className="grow"><b>{unsent.has(s.id)&&<span className="draft-label" title={drafts.state().enabled?'草稿保存在本机':'退出或刷新时清除'}>草稿</span>}{s.title}</b><div><span>{summaryState(s)}</span>{s.count>0&&<span>{s.done}/{s.count} 项</span>}<span className="grow"/>{unread(s)>0?<span className="unread">{unread(s)>99?'99+':unread(s)}</span>:<span>{date(s.updatedAt)}</span>}</div></div>
        </button>)}
        {!shown.length&&<div className="sideempty">{archived?'暂无归档':!rooms.length&&personal?'派工后在这里查看进度':'没有匹配的协作室'}</div>}
      </div>
      <div className="footnav">
        {!offline&&<button onClick={()=>archive(!archived)}>{archived?<Inbox size={16}/>:<Archive size={16}/>}{archived?'返回协作室':'已归档'}<span className="grow"/><span>{rooms.filter(a=>a.archived).length}</span></button>}
        {!readonly&&<button disabled={locked} onClick={()=>void demo()}><Play size={16}/>体验离线演示</button>}
        <button onClick={()=>theme(!night)}>{night?<Sun size={16}/>:<Moon size={16}/>}{night?'浅色主题':'深色主题'}</button>
      </div>
      {offline?<footer>合流 · 只读回放</footer>:<button className="machine" onClick={()=>{showDrawer(false);pop('machine')}}>
        <span className="machine-icon"><Server size={18}/></span><div className="grow"><b>{hosts?'主机与设备':'运行环境'}</b><span><i className={'dot '+(online?'online':'paused')}/>{!online?'等待重连':hosts?hosts.active==='local'?(info?.tailscale?'本机 · 共享中':'本机 · 仅本机'):'远程已连接':'已连接服务'}</span></div><Settings2 size={16}/></button>}
    </aside>
    <div className="desk">
      {enhanced&&<NoticeCenter visibleGate={!home&&!mobileChat&&r?.gate?r.id:undefined}/>}
      <header className="barhead">
        <IconBtn title="管理侧栏" extra="sidebtn" onClick={()=>{minimize(!compact);storage('compact',compact?'no':'yes')}}><PanelLeft size={17}/></IconBtn>
        <IconBtn title="打开协作室列表" extra="hamburger" onClick={()=>showDrawer(true)}><Menu size={20}/></IconBtn>
        {assistantNav&&!home&&<button className="back-bot" onClick={toAssistant} aria-label="返回主 Bot"><ArrowLeft size={18}/><span>返回主 Bot</span>{!!botUnread&&<b className="unread" aria-hidden data-badge={botUnread}/> }</button>}
        {assistantNav&&home&&<strong className="bot-title">{offline?'主 Bot 演示':'主 Bot'}</strong>}
        {hosts?<HostLabel d={hosts} open={()=>pop('machine')}/>:!assistantNav&&<span className="crumb">协作室</span>}{r&&<><ChevronRight size={14} className="crumb-icon"/><span className="crumb-room">{r.title}</span></>}
        <div className="grow"/>
        {enhanced&&home&&<IconBtn title={pendingCount?`打开工作台，${pendingCount} 项待决定`:'打开工作台'} extra="st-entry" onClick={()=>openPanel({page:'home'})}><PanelsTopLeft size={18}/><span>工作台</span>{pendingCount>0&&<b>{pendingCount}</b>}</IconBtn>}
        {rooms.length>0&&!(enhanced&&home)&&<button className={'overview-trigger'+(waiting?' pending':'')} title="查看协作总览" aria-label={'查看协作总览'+(waiting?' · '+waiting+' 项待处理':'')} onClick={()=>pop('attention')}>
          {waiting?<><ClockBadge/>{waiting}</>:<Activity size={16}/>}</button>}
        {(!personal||!online)&&<Connection online={online}/>}
        {personal&&home&&!hosts&&<IconBtn title="运行环境" onClick={()=>pop('machine')}><Settings2 size={18}/></IconBtn>}
        {r&&<button className="roster" aria-label="查看群成员" title="查看群成员" onClick={()=>pop('members')}>{r.team.slice(0,4).map(a=><Avatar key={a.id} a={a} size={26}/>)}{r.team.length>4&&<span className="roster-more">+{r.team.length-4}</span>}<span className="roster-total" aria-hidden data-total={r.team.length}><UsersRound size={16}/></span></button>}
        {!readonly&&r&&<>
          {r.status==='running'&&<button className="outline act" disabled={locked} onClick={()=>void action({op:'pause'})}><Pause size={14}/>暂停</button>}
          {r.status==='paused'&&<button className="primary act" disabled={locked} onClick={()=>void action({op:'resume'})}><Play size={14}/>继续</button>}
          {ended&&<button className="outline act" onClick={()=>pop(r.engine==='live'&&r.status==='finished'&&!r.archived?'queue':'new')}><Plus size={14}/>新任务</button>}
          <div className="moremenu"><IconBtn title="更多操作" active={more} onClick={()=>menu(!more)}><Ellipsis size={20}/></IconBtn>
            {more&&<><button className="dimmer" aria-label="关闭菜单" onClick={()=>menu(false)}/><div className="popover" onClick={()=>menu(false)}>
              {enhanced&&<button onClick={()=>openPanel({page:'home',room:r.id})}><PanelsTopLeft size={16}/>工作台</button>}
              <button onClick={()=>pop('goal')}><FolderKanban size={16}/>目标与计划</button>
              <button onClick={()=>pop('members')}><UsersRound size={16}/>管理成员</button>
              {r.engine==='live'&&r.status!=='cancelled'&&!r.archived&&<button onClick={()=>pop('queue')}><CalendarClock size={16}/>后续任务</button>}
              {r.engine==='live'&&Object.keys(r.files).length>0&&<button onClick={()=>pop('fork')}><ArrowUpRight size={16}/>沿用文件另开一群</button>}
              {ended?<button onClick={()=>void action({op:'archive',value:!r.archived})}>{r.archived?<ArchiveRestore size={16}/>:<Archive size={16}/>}{r.archived?'恢复到侧栏':'归档协作室'}</button>:<button className="danger" onClick={()=>pop('cancel')}><CircleStop size={16}/>取消任务</button>}
            </div></>}
          </div>
        </>}
        {offline&&<IconBtn title="切换主题" onClick={()=>theme(!night)}>{night?<Sun size={17}/>:<Moon size={17}/>}</IconBtn>}
      </header>
      {replay&&<AssistantTour visible={home} messages={api.tour!.preview!} room={replay}
        open={(id,dest)=>void select(id,dest)} trial={()=>pop('trial')}/>}
      {personal&&<Assistant visible={home} rooms={rooms} info={info!} drafts={drafts} open={(id,dest)=>{filterSpace('');void select(id,dest)}}
        refresh={refresh} refreshModels={refreshModels} error={fail} demo={()=>void demo()} setup={()=>openSetup(true)}
        saveProfile={async(rev,model)=>{await api.save('assistant',{op:'profile',rev,model:model??null});await syncInfo()}}
        manual={config=>{planTeam(config);pop('custom')}} unread={botBadge} busy={locked}/>}
      {home?null:r&&view?<div className="split" key={r.id}>
        <main className="work" ref={body}>
          <div className="work-inner">
            <Overview r={r} goal={()=>pop('goal')} clockSkew={skew}/>
            {enhanced&&r.engine==='live'&&<RoomLinks r={r}/>}
            {info?.scope&&<ScopedTools r={r} scope={info.scope} refresh={refresh} notify={notify}/>}
            <GateBox key={r.gate?.id} r={r} members={()=>pop('members')} action={action} readonly={readonly} locked={locked}/>
            <nav className="tabs" aria-label="任务视图">{tabs.map(t=>
              <button key={t.id} onClick={()=>switchPage(t.id)} aria-current={tab===t.id?'page':undefined}><t.Icon size={16}/>{t.label}{t.id==='files'&&!!Object.keys(r.files).length&&<span className="count">{Object.keys(r.files).length}</span>}</button>)}
            </nav>
            {tab==='history'&&view.earlier&&<button className="textbtn more-events" disabled={loadingEarlier} onClick={()=>void earlier()}>加载更早的记录</button>}
            {tab==='board'?<Board r={r} open={detail} files={()=>switchPage('files')} goal={()=>pop('goal')}/>:tab==='files'?<Results r={r} preview={inspect} notify={notify}/>:<History view={view} preview={inspect} notify={notify}/>}
            {tab==='board'&&<QueueLink r={r} open={()=>pop('queue')} readonly={readonly}/>}
          </div>
        </main>
        <Chat drafts={drafts} view={view} preview={inspect} readOnly={readonly} action={action} members={()=>pop('members')} openCard={detail} openFull={()=>switchPage('history')} locked={locked} earlier={earlier} loadingEarlier={loadingEarlier}/>
        <nav className="mobile-nav" aria-label="移动端导航">
          <button aria-pressed={!mobileChat&&tab==='board'} onClick={()=>switchPage('board')}><Kanban size={19}/>看板</button>
          <button aria-label="群聊" aria-description={unread(r)?'未读 '+unread(r)+' 条':undefined} aria-pressed={mobileChat} onClick={()=>showChat(true)}><MessageCircleMore size={19}/>群聊{unread(r)>0&&<span className="unread" aria-hidden data-badge={unread(r)>99?'99+':unread(r)}/>}</button>
          <button aria-pressed={!mobileChat&&tab==='files'} onClick={()=>switchPage('files')}><Files size={19}/>交付物</button>
          <button aria-pressed={!mobileChat&&tab==='history'} onClick={()=>switchPage('history')}><HistoryIcon size={19}/>记录</button>
        </nav>
      </div>:<main className="welcome" onChangeCapture={()=>{composing.current=true;markDirty(true)}} onClickCapture={()=>{composing.current=true}}>
        {readonly?<Empty><Inbox size={26}/>尚无协作记录</Empty>:<div>
          <span className="welcome-kicker"><Zap size={15}/>新建协作室</span>
          <h1>把任务交给团队</h1>
          <p>成员会一起制定计划、分头执行，再交叉复核成果。</p>
          <Compose setup={()=>openSetup(true)} info={info!} refreshModels={refreshModels} saveTeam={saveTeam} submit={submit} locked={locked}/>
          <button className="demo-entry" disabled={locked} onClick={()=>void demo()}><Play size={15}/>先看一次协作演示<span>不调用 CLI</span><ArrowUpRight size={16}/></button>
        </div>}
      </main>}
    </div>
    {(popup==='new'||popup==='fork'||popup==='custom')&&info&&!readonly&&<Modal title={popup==='fork'?'沿用文件另开一群':'新建协作室'} close={noPopup} wide><Compose custom={popup==='custom'?custom:undefined} initialDraft={original} setup={()=>openSetup(true)} info={info} refreshModels={refreshModels} saveTeam={saveTeam} submit={submit} locked={locked} onCancel={noPopup} from={popup==='fork'?r:undefined} template={r}/></Modal>}
    {popup==='trial'&&offline&&window.HELIU_EXAMPLE_SETUP&&<Modal title="试配团队" close={noPopup} wide>
      <Compose info={window.HELIU_EXAMPLE_SETUP} refreshModels={async()=>{}} saveTeam={async()=>''} submit={async()=>false} locked={false} onCancel={noPopup}/>
    </Modal>}
    {popup==='attention'&&<Attention rooms={rooms} close={noPopup} open={openOverviewRoom} readonly={readonly} skew={skew}
      filter={()=>{noPopup();filterWaiting(true);archive(false);filterSpace('');search('');finding(false);if(innerWidth<=830)showDrawer(true);else{minimize(false);storage('compact','no')}}}/>}
    {(popup==='machine'||setup)&&info&&(hosts?<HostView directory={hosts} info={info} setup={setup} close={setup?()=>openSetup(false):noPopup} update={updateHosts}
      unsent={unsent.size>0||dirty&&!r} refresh={async()=>{try{await syncInfo(true)}catch(e){fail(e)}}}/>:
      <Machine info={info} close={setup?()=>openSetup(false):noPopup} refresh={async()=>{try{await syncInfo(true)}catch(e){fail(e)}}} logout={()=>void logout()}/>)}
    {popup==='goal'&&r&&<GoalDetail r={r} close={noPopup}/>}
    {popup==='queue'&&r&&<Queue r={r} close={noPopup} readonly={readonly} locked={locked} action={action}/>}
    {popup==='members'&&r&&<Members key={r.id} r={r} info={info} refreshModels={refreshModels} saveTeam={saveTeam} close={noPopup} mutate={action} readonly={readonly}/>}
    {popup==='cancel'&&r&&<Modal title="取消这次任务？" close={noPopup}>
      <div className="padded"><p>将停止本群当前回合并保留已通过的文件和历史。取消后不能直接恢复，需要暂时离开时可以选择暂停。</p>
      <div className="flex end"><button className="outline" onClick={noPopup}>返回</button><button className="primary destructive" onClick={async()=>{if(await action({op:'cancel'}))noPopup()}}>确认取消</button></div></div>
    </Modal>}
    {r&&focus&&<CardDetail r={r} c={focus} preview={inspect} action={action} readonly={readonly} close={()=>detail('')}/>}
    {r&&preview&&<FilePreview r={r} c={preview} close={()=>inspect(undefined)}/>}
    {context&&stack.length>0&&<Workspace stack={stack}/>}
    {similar&&<SameWork matches={similar.matches} busy={locked} close={()=>showSimilar(undefined)}
      separate={()=>{const data=similar.data;showSimilar(undefined);void mutate(data,true,true)}}
      open={id=>{showSimilar(undefined);noPopup();void select(id)}}/>}
    {modalError&&createPortal(modalError,Array.from(document.querySelectorAll('dialog[open]')).at(-1)??document.body)}
  </div></Portal.Provider>
}
function CircleMessage(){return <SquareTerminal size={15}/>}
function ClockBadge(){return <CalendarClock size={15}/>}
createRoot(document.getElementById('root')!).render(managed?<NativeShell>{d=><App initial={d}/>}</NativeShell>:<App/>)
