import {DisplayButton} from './appearance.tsx'
import {Sidebar,useFloatingSidebar} from './sidebar.tsx'
import {initDisplay,setDisplay,useDisplay} from './display.ts'
import {tr} from './i18n.ts'
import {localVault} from './locker.ts'
import {Portal,SameWork} from './panel.tsx'
import type {Panel,Studio} from './panel.tsx'
import {Workspace,RoomLinks,NoticeCenter,ScopedTools} from './studio.tsx'
import {Assistant,AssistantTour} from './assistant.tsx'
import {spaceOptions} from './brief.tsx'
import {Drafts} from './drafts.ts'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { PanelsTopLeft, Activity, Archive, ArchiveRestore, ArrowLeft, ArrowUpRight, Bot, CalendarClock, Check, ChevronDown, ChevronRight, CircleStop, CircleX, Ellipsis, Files, FolderKanban, History as HistoryIcon, Inbox, Kanban, Menu, MessageCircleMore, MonitorCog, Moon, PanelLeft, Pause, Play, Plus, Search, Server, Settings2, SquareTerminal, Sun, UsersRound, X, Zap } from 'lucide-react'
import { needsDecision, summaryState, summarize } from '../shared/types.ts'
import { newer, previous } from '../shared/feed.ts'
import type { Summary, Info, View, Room, Change, CreateInput } from '../shared/types.ts'
import * as api from './api.ts'
import { offline } from './api.ts'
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
import './appearance.css'
import './glass.css'
import './motion.css'


const tabs=[{id:'board',get label(){return tr('任务看板')},Icon:Kanban},{id:'files',get label(){return tr('交付物')},Icon:Files},{id:'history',get label(){return tr('活动记录')},Icon:HistoryIcon}] as const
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
  const {theme,current:lang}=useDisplay()
  const samples=useMemo(()=>api.samples(),[lang])
  const tour=samples.find(a=>a.view.preview?.length)?.view
  const [home,showHome]=useState(!!tour&&(fragment==='#assistant'||(lang==='en'&&!fragment)))
  const [space,filterSpace]=useState('')
  const [botUnread,botBadge]=useState(0)
  const start=useRef(true)
  const [drafts,replaceDrafts]=useState(()=>new Drafts())
  const unsent=useSyncExternalStore(drafts.subscribe,drafts.marked)
  const composing=useRef(false)
  const [liveRooms,list]=useState<Summary[]>([])
  const rooms=useMemo(()=>offline?samples.map(a=>summarize(a.view.room)):liveRooms,[samples,liveRooms])
  const [selected,setView]=useState<View|undefined>(samples[0]?.view)
  const view=offline&&tour&&selected?.room.id===tour.room.id?tour:selected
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
  const floating=useFloatingSidebar()
  const [compact,minimize]=useState(storage('compact')==='yes')
  const [query,search]=useState('')
  const [find,finding]=useState(false)
  const [archived,archive]=useState(false)
  const [toast,tell]=useState('')
  const night=theme==='dark'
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
  const replay=tour&&rooms.find(s=>s.id===tour?.room.id)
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
  function errorText(e:unknown){return e instanceof TypeError?tr('连接中断，请检查网络后重试。'):e instanceof Error?e.message:tr('请求失败，请重试。')}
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
    if(readonly)throw new Error(tr('这台设备只能查看'))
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
    try{await syncInfo(true);notify(tr('已重新检查可用的 CLI 和模型'))}catch(e){fail(e)}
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
  useEffect(()=>{
    // Keep the composer, scroll position and stream alive across a language change.
    if(!offline&&!auth&&ready)void Promise.all([syncInfo(),refresh()]).catch(fail)
  },[lang])
  useEffect(()=>{document.title=(!auth&&unreadAll?'('+unreadAll+') ':'')+(!auth&&r?r.title+' · ':'')+tr('合流')},[r?.title,auth,unreadAll,lang])
  useEffect(()=>{
    const handler=(e:KeyboardEvent)=>{
      if(e.isComposing||e.keyCode===229||e.defaultPrevented)return
      if(e.key==='Escape'&&!document.querySelector('dialog[open]')){menu(false);showDrawer(false)}
      if(e.key==='n'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!readonly&&!(e.target as HTMLElement)?.matches('input,textarea,select')&&!document.querySelector('dialog[open]')){
        e.preventDefault();showDrawer(false);pop('new')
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
      if(live&&total)notify(tr('已确认送达 {0} 条消息',total))
    }
    void drafts.attach(localVault(info.draftScope)).then(check).catch(()=>{})
    document.addEventListener('visibilitychange',lost)
    window.addEventListener('pagehide',lost)
    return()=>{live=false;document.removeEventListener('visibilitychange',lost);window.removeEventListener('pagehide',lost)}
  },[drafts,enhanced,info?.draftScope])
  useEffect(()=>{
    if(online&&enhanced)void drafts.reconcile(api.received).then(n=>{if(n)notify(tr('已确认送达 {0} 条消息',n))}).catch(()=>{})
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
      const value=offline?api.recording(id)?.view:await api.view(id)
      if(token!==selection.current)return false
      if(!value||value.room.id!==id)throw new Error(tr('无法打开这个协作空间，请刷新后重试。'))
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
  const modalError=toast&&<div className="toast" role="status">{toast}<IconBtn title={tr('关闭提示')} onClick={()=>tell('')}><X size={15}/></IconBtn></div>
  if(auth)return <Access error={loginMsg} enter={enter} busy={locked}/>
  if(!ready||(!info&&!offline))return <main className="connecting"><Brand/><Loader text={error||(hosts?tr('正在连接 {0}…',activeLabel(hosts)):tr('正在连接协作空间…'))}/>
    {hosts&&<button className="outline" onClick={()=>pop('machine')}>{tr('选择其他主机')}</button>}
    {hosts&&popup==='machine'&&<HostView directory={hosts} close={noPopup} update={updateHosts} offline/>}
    {error&&<>
    <button className="outline" onClick={()=>reload(n=>n+1)}>{tr('重试')}</button>
    {native&&!hosts&&<><button className="textbtn" onClick={()=>confirmDisconnect(true)}>{tr('更换服务器')}</button>
    {disconnect&&<div className="peer">{tr('这会清除此设备的登录凭据。请在原 VPS 上运行 ./room revoke，撤销这台设备的访问权限。')}<button className="outline danger" onClick={async()=>{await api.forgetPeer();resetIdentity();loginError('')}}>{tr('清除凭据并重新配对')}</button></div>}</>}
  </>}</main>
  const action=(value:Record<string,unknown>)=>mutate({...value,cycle:r?.cycle})
  const focus=r?.cards.find(t=>t.id===card)
  const closeDesk=()=>setStack([])
  const openPanel=(p:Panel,replace=false)=>{
    showDrawer(false);menu(false);noPopup();inspect(undefined);detail('');tell('')
    if(!replace&&stack.length>=12){notify(tr('请先返回上一页。'));return}
    setStack(old=>[...(replace?old.slice(0,-1):old),p])
  }
  const context:Studio|undefined=enhanced||searchOnly?{info:info!,rooms,drafts,room:r,online,open:openPanel,close:closeDesk,back:()=>setStack(old=>old.slice(0,-1)),
    go:(id,dest)=>{closeDesk();filterSpace('');void select(id,dest)},bot:()=>{closeDesk();toAssistant()},sync:()=>syncInfo(true),
    refresh,notify,setup:()=>{closeDesk();openSetup(true)},machine:()=>{closeDesk();pop('machine')}}:undefined
  const pendingCount=rooms.reduce((sum,row)=>sum+(row.archived?0:row.decisions?.count??0),0)
  return <Portal.Provider value={context}><div className={'workspace'+(assistantNav?' with-bot':'')+(home?' bot-home':'')+(compact?' slim':'')+(mobileChat?' chat-active':'')+(offline?' offline':'')}>
    <Sidebar floating={floating} open={drawer} compact={compact} setOpen={showDrawer}>
      <div className="brand-wrap"><Brand/><IconBtn title={tr('关闭侧栏')} extra="closeSide" onClick={()=>showDrawer(false)}><X size={18}/></IconBtn></div>
      {personal&&<button className="assistant-link" aria-current={home?'page':undefined} onClick={toAssistant}>
        <Bot size={18}/>{tr('你的助理')}<span className="grow"/>{unsent.has('assistant')&&<small>{tr('草稿')}</small>}{!!botUnread&&<span className="unread">{botUnread}</span>}
      </button>}
      {searchOnly&&<button className="st-side" onClick={()=>openPanel({page:'search'})}><Search size={17}/>{tr('搜索所有协作空间')}</button>}
      {enhanced&&<button className="st-side" aria-label={tr('打开工作台')} onClick={()=>openPanel({page:'home'})}><PanelsTopLeft size={17}/>{tr('工作台')}</button>}
      {!readonly&&!personal&&<button className="primary new" onClick={()=>{showDrawer(false);pop('new')}}><Plus size={17}/>{tr('新建协作空间')}<kbd>N</kbd></button>}
      {replay&&<button className="assistant-link" aria-current={home?'page':undefined} onClick={toAssistant}><Bot size={18}/>{tr('你的助理 · 演示')}</button>}
      {offline&&window.HELIU_EXAMPLE_SETUP&&<button className="outline new" onClick={()=>{showDrawer(false);pop('trial')}}><UsersRound size={16}/>{tr('试试组队')}</button>}
      {offline&&<div className="offlineNotice"><CircleMessage/>{tr('离线协作记录')}</div>}
      {rooms.length>0&&!archived&&<button className={'need-help'+(waiting?'':' normal')} aria-pressed={focusWaiting} onClick={()=>{if(focusWaiting)filterWaiting(false);else{showDrawer(false);pop('attention')}}}>
        {waiting?<ClockBadge/>:<Activity size={15}/>}{focusWaiting?tr('查看全部协作空间'):waiting?tr('待你处理'):tr('协作概览')}<span>{waiting||<ChevronRight size={15}/>}</span></button>}
      <div className="section-label"><button onClick={()=>archive(!archived)} title={archived?tr('已归档'):tr('协作空间')}>
          {archived?tr('已归档'):lang==='en'?tr('空间'):tr('协作空间')} <span>{shown.length}</span><ChevronDown size={13}/>
        </button>
        <span className="grow"/>
        {personal&&<IconBtn title={tr('新建协作空间')} onClick={()=>{showDrawer(false);pop('new')}}><Plus size={16}/></IconBtn>}
        <IconBtn title={tr('查找协作空间')} onClick={()=>{finding(!find);search('')}}><Search size={15}/></IconBtn></div>
      {personal&&(find||space)&&spaces.length>0&&<select className="filter-space" aria-label={tr('按项目筛选')} value={space} onChange={e=>filterSpace(e.target.value)}>
        <option value="">{tr('全部项目')}</option>{spaces.map(s=><option key={s.id} value={s.id}>{s.name} · {s.id.slice(0,6)}</option>)}
      </select>}
      {find&&<div className="search roomsearch"><Search size={14}/><input autoFocus aria-label={tr('查找协作空间')} placeholder={tr('输入名称')} value={query} onChange={e=>search(e.target.value)}/></div>}
      <div className="room-list">
        {shown.map(s=><button key={s.id} aria-current={!home&&s.id===r?.id?'page':undefined} onClick={()=>void select(s.id)} className="room-item" data-decision={needsDecision(s)||undefined}>
          {s.status==='finished'?<Check size={16} className="room-done"/>:<i className={'dot '+s.status}/> }<div className="grow"><b>{unsent.has(s.id)&&<span className="draft-label" title={drafts.state().enabled?tr('草稿已保存在此设备'):tr('退出或刷新后清除')}>{tr('草稿')}</span>}{s.title}</b><div><span>{summaryState(s)}</span>{s.count>0&&<span>{tr('{0}/{1} 项',s.done,s.count)}</span>}<span className="grow"/>{unread(s)>0?<span className="unread">{unread(s)>99?'99+':unread(s)}</span>:<span className="last-date">{date(s.updatedAt)}</span>}</div></div>
        </button>)}
        {!shown.length&&<div className="sideempty">{archived?tr('还没有归档的协作空间'):!rooms.length&&personal?tr('发出任务后，在这里看进度。'):tr('没有找到匹配的协作空间')}</div>}
      </div>
      <div className="footnav">
        {!offline&&<button onClick={()=>archive(!archived)}>{archived?<Inbox size={16}/>:<Archive size={16}/>}{archived?tr('返回协作空间'):tr('已归档')}<span className="grow"/><span>{rooms.filter(a=>a.archived).length}</span></button>}
        {!readonly&&<button disabled={locked} onClick={()=>void demo()}><Play size={16}/>{tr('体验离线演示')}</button>}
        <div className="display-row">
          <DisplayButton onOpen={()=>{
            if(drawer){
              document.querySelector<HTMLButtonElement>('.barhead .hamburger')?.focus()
              showDrawer(false)
            }
          }}/>
          <IconBtn title={night?tr('浅色模式'):tr('深色模式')} onClick={()=>setDisplay('theme',night?'light':'dark')}>{night?<Sun size={16}/>:<Moon size={16}/>}</IconBtn>
        </div>
      </div>
      {offline?<footer>{tr('合流 · 只读回放')}</footer>:<button className="machine" onClick={()=>{showDrawer(false);pop('machine')}}>
        <span className="machine-icon"><Server size={18}/></span><div className="grow"><b>{hosts?tr('主机与设备'):tr('运行环境')}</b><span><i className={'dot '+(online?'online':'paused')}/>{!online?tr('等待重新连接'):hosts?hosts.active==='local'?(info?.tailscale?tr('本机 · 正在共享'):tr('仅限本机')):tr('已连接远程主机'):tr('已连接服务')}</span></div><Settings2 size={16}/></button>}
    </Sidebar>
    <div className="desk" inert={floating&&drawer}>
      {enhanced&&<NoticeCenter visibleGate={!home&&!mobileChat&&r?.gate?r.id:undefined}/>}
      <header className="barhead">
        <button type="button" aria-expanded={!compact} aria-controls="room-sidebar" className="icon sidebtn" title={tr('管理侧栏')} aria-label={tr('管理侧栏')} onClick={()=>{minimize(!compact);storage('compact',compact?'no':'yes')}}><PanelLeft size={17}/></button>
        <button type="button" aria-expanded={drawer} aria-controls="room-sidebar" className="icon hamburger" aria-label={tr('打开协作空间列表')} title={tr('打开协作空间列表')} onClick={()=>showDrawer(true)}><Menu size={20}/></button>
        {assistantNav&&!home&&<button className="back-bot" onClick={toAssistant} aria-label={tr('返回你的助理')}><ArrowLeft size={18}/><span>{tr('返回你的助理')}</span>{!!botUnread&&<b className="unread" aria-hidden data-badge={botUnread}/> }</button>}
        {assistantNav&&home&&<strong className="bot-title">{offline?tr('你的助理 · 演示'):tr('你的助理')}</strong>}
        {hosts?<HostLabel d={hosts} open={()=>pop('machine')}/>:!assistantNav&&<span className="crumb">{tr('协作空间')}</span>}{r&&<><ChevronRight size={14} className="crumb-icon"/><span className="crumb-room">{r.title}</span></>}
        <div className="grow"/>
        {enhanced&&home&&<IconBtn title={pendingCount?tr('打开工作台，{0} 项等你决定',pendingCount):tr('打开工作台')} extra="st-entry" onClick={()=>openPanel({page:'home'})}><PanelsTopLeft size={18}/><span>{tr('工作台')}</span>{pendingCount>0&&<b>{pendingCount}</b>}</IconBtn>}
        {rooms.length>0&&!(enhanced&&home)&&<button className={'overview-trigger'+(waiting?' pending':'')} data-caption={tr('待办')} title={tr('查看协作概览')} aria-label={tr('查看协作概览{0}',(waiting?tr(' · {0} 项待处理',waiting):''))} onClick={()=>pop('attention')}>
          {waiting?<><ClockBadge/>{waiting}</>:<Activity size={16}/>}</button>}
        {(!personal||!online)&&<Connection online={online}/>}
        {personal&&home&&!hosts&&<IconBtn title={tr('运行环境')} onClick={()=>pop('machine')}><Settings2 size={18}/></IconBtn>}
        {r&&<button className="roster" aria-label={tr('查看智能体')} title={tr('查看智能体')} onClick={()=>pop('members')}>{r.team.slice(0,4).map(a=><Avatar key={a.id} a={a} size={26}/>)}{r.team.length>4&&<span className="roster-more">+{r.team.length-4}</span>}<span className="roster-total" aria-hidden data-total={r.team.length}><UsersRound size={16}/></span></button>}
        {!readonly&&r&&<>
          {r.status==='running'&&<button className="outline act" disabled={locked} onClick={()=>void action({op:'pause'})}><Pause size={14}/>{tr('暂停')}</button>}
          {r.status==='paused'&&<button className="primary act" disabled={locked} onClick={()=>void action({op:'resume'})}><Play size={14}/>{tr('继续')}</button>}
          {ended&&<button className="outline act" onClick={()=>pop(r.engine==='live'&&r.status==='finished'&&!r.archived?'queue':'new')}><Plus size={14}/>{tr('新任务')}</button>}
          <div className="moremenu"><IconBtn title={tr('更多操作')} active={more} onClick={()=>menu(!more)}><Ellipsis size={20}/></IconBtn>
            {more&&<><button className="dimmer" aria-label={tr('关闭菜单')} onClick={()=>menu(false)}/><div className="popover" onClick={()=>menu(false)}>
              {enhanced&&<button onClick={()=>openPanel({page:'home',room:r.id})}><PanelsTopLeft size={16}/>{tr('工作台')}</button>}
              <button onClick={()=>pop('goal')}><FolderKanban size={16}/>{tr('目标与计划')}</button>
              <button onClick={()=>pop('members')}><UsersRound size={16}/>{tr('管理智能体')}</button>
              {r.engine==='live'&&r.status!=='cancelled'&&!r.archived&&<button onClick={()=>pop('queue')}><CalendarClock size={16}/>{tr('后续任务')}</button>}
              {r.engine==='live'&&Object.keys(r.files).length>0&&<button onClick={()=>pop('fork')}><ArrowUpRight size={16}/>{tr('沿用文件新建协作空间')}</button>}
              {ended?<button onClick={()=>void action({op:'archive',value:!r.archived})}>{r.archived?<ArchiveRestore size={16}/>:<Archive size={16}/>}{r.archived?tr('恢复到侧栏'):tr('归档协作空间')}</button>:<button className="danger" onClick={()=>pop('cancel')}><CircleStop size={16}/>{tr('取消任务')}</button>}
            </div></>}
          </div>
        </>}
        {offline&&<DisplayButton icon/>}
      </header>
      {replay&&<AssistantTour visible={home} messages={tour!.preview!} room={replay}
        open={(id,dest)=>void select(id,dest)} trial={()=>pop('trial')}/>}
      {personal&&<Assistant visible={home} rooms={rooms} info={info!} drafts={drafts} open={(id,dest)=>{filterSpace('');void select(id,dest)}}
        refresh={refresh} refreshModels={refreshModels} error={fail} demo={()=>void demo()} setup={()=>openSetup(true)}
        saveProfile={async(rev,model)=>{await api.save('assistant',{op:'profile',rev,model:model??null});await syncInfo()}}
        manual={config=>{planTeam(config);pop('custom')}} unread={botBadge} busy={locked}/>}
      {home?null:r&&view?<div className="split" key={offline?r.id+lang:r.id}>
        <main className="work" ref={body}>
          <div className="work-inner">
            <Overview r={r} goal={()=>pop('goal')} clockSkew={skew}/>
            {enhanced&&r.engine==='live'&&<RoomLinks r={r}/>}
            {info?.scope&&<ScopedTools r={r} scope={info.scope} refresh={refresh} notify={notify}/>}
            <GateBox key={r.gate?.id} r={r} members={()=>pop('members')} action={action} readonly={readonly} locked={locked}/>
            <nav className="tabs" aria-label={tr('任务视图')}>{tabs.map(t=>
              <button key={t.id} onClick={()=>switchPage(t.id)} aria-current={tab===t.id?'page':undefined}><t.Icon size={16}/>{t.label}{t.id==='files'&&!!Object.keys(r.files).length&&<span className="count">{Object.keys(r.files).length}</span>}</button>)}
            </nav>
            {tab==='history'&&view.earlier&&<button className="textbtn more-events" disabled={loadingEarlier} onClick={()=>void earlier()}>{tr('加载更早的记录')}</button>}
            {tab==='board'?<Board r={r} open={detail} files={()=>switchPage('files')} goal={()=>pop('goal')}/>:tab==='files'?<Results r={r} preview={inspect} notify={notify}/>:<History view={view} preview={inspect} notify={notify}/>}
            {tab==='board'&&<QueueLink r={r} open={()=>pop('queue')} readonly={readonly}/>}
          </div>
        </main>
        <Chat drafts={drafts} view={view} preview={inspect} readOnly={readonly} action={action} members={()=>pop('members')} openCard={detail} openFull={()=>switchPage('history')} locked={locked} earlier={earlier} loadingEarlier={loadingEarlier}/>
        <nav className="mobile-nav" aria-label={tr('移动端导航')} data-page={mobileChat?'chat':tab}>
          <button aria-pressed={!mobileChat&&tab==='board'} onClick={()=>switchPage('board')}><Kanban size={19}/>{tr('看板')}</button>
          <button aria-label={tr('群聊')} aria-description={unread(r)?tr('未读消息 {0} 条',unread(r)):undefined} aria-pressed={mobileChat} onClick={()=>showChat(true)}><MessageCircleMore size={19}/>{tr('群聊')}{unread(r)>0&&<span className="unread" aria-hidden data-badge={unread(r)>99?'99+':unread(r)}/>}</button>
          <button aria-pressed={!mobileChat&&tab==='files'} onClick={()=>switchPage('files')}><Files size={19}/>{tr('交付物')}</button>
          <button aria-pressed={!mobileChat&&tab==='history'} onClick={()=>switchPage('history')}><HistoryIcon size={19}/>{tr('记录')}</button>
        </nav>
      </div>:<main className="welcome" onChangeCapture={()=>{composing.current=true;markDirty(true)}} onClickCapture={()=>{composing.current=true}}>
        {readonly?<Empty><Inbox size={26}/>{tr('还没有协作记录')}</Empty>:<div>
          <span className="welcome-kicker"><Zap size={15}/>{tr('新建协作空间')}</span>
          <h1>{tr('把任务交给团队')}</h1>
          <p>{tr('智能体会一起制定计划、分工执行，再互相检查成果。')}</p>
          <Compose setup={()=>openSetup(true)} info={info!} refreshModels={refreshModels} saveTeam={saveTeam} submit={submit} locked={locked}/>
          <button className="demo-entry" disabled={locked} onClick={()=>void demo()}><Play size={15}/>{tr('先看看协作演示')}<span>{tr('演示不会调用 CLI')}</span><ArrowUpRight size={16}/></button>
        </div>}
      </main>}
    </div>
    {(popup==='new'||popup==='fork'||popup==='custom')&&info&&!readonly&&<Modal title={popup==='fork'?tr('沿用文件新建协作空间'):tr('新建协作空间')} close={noPopup} wide><Compose custom={popup==='custom'?custom:undefined} initialDraft={original} setup={()=>openSetup(true)} info={info} refreshModels={refreshModels} saveTeam={saveTeam} submit={submit} locked={locked} onCancel={noPopup} from={popup==='fork'?r:undefined} template={r}/></Modal>}
    {popup==='trial'&&offline&&window.HELIU_EXAMPLE_SETUP&&<Modal title={tr('试试组队')} close={noPopup} wide>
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
    {popup==='cancel'&&r&&<Modal title={tr('取消这个任务？')} close={noPopup}>
      <div className="padded"><p>{tr('取消后会停止当前回合，保留已通过的文件和历史记录。已取消的任务无法直接恢复。想稍后继续，可以选择暂停。')}</p>
      <div className="flex end"><button className="outline" onClick={noPopup}>{tr('返回')}</button><button className="primary destructive" onClick={async()=>{if(await action({op:'cancel'}))noPopup()}}>{tr('确认取消')}</button></div></div>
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
// React reconciles the same component tree on a language change. In-progress
// forms, stream connections, pending approvals and draft IDs stay mounted.
function Client(){
  const display=useDisplay()
  useEffect(()=>{if(managed&&!document.querySelector('.workspace'))document.title=tr('合流')},[display.current])
  return managed?<NativeShell>{d=><App initial={d}/>}</NativeShell>:<App/>
}
void initDisplay().then(()=>createRoot(document.getElementById('root')!).render(<Client/>))
