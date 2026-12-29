import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import type {ReactNode} from 'react'
import type {LucideIcon} from 'lucide-react'
import {ArrowLeft,Bell,BookOpenCheck,Boxes,ChartNoAxesColumn,ChevronRight,CircleUserRound,ClipboardCheck,ClipboardList,CloudCog,Files,FolderGit2,GanttChart,Inbox,KeyRound,MessagesSquare,NotebookPen,NotepadText,PanelsTopLeft,Repeat2,Search,ShieldCheck,Split} from 'lucide-react'
import {decisions,incomplete} from '../shared/journal.ts'
import {gateTitles,nameOf} from '../shared/types.ts'
import type {Room} from '../shared/types.ts'
import type {Scope,WorkspaceGrant} from '../shared/studio.ts'
import {stamp} from './format.ts'
import {desk,save,dashError} from './api.ts'
import {Content,Modal} from './ui.tsx'
import type {Panel,PanelName} from './panel.tsx'
import {titles,usePanel,Portal,Confirm} from './panel.tsx'
import {Choices,Highlights,SearchPage,Original} from './review.tsx'
import {Evidence,Receipts,Bounds,Aside} from './journal.tsx'
import {Preferences,Rules,Routes,Accounts} from './preferences.tsx'
import {Notes} from './notes.tsx'
import {WorkflowList,WorkflowSettings} from './workflows.tsx'
import {ProgramList,ProgramPage,Outline} from './programs.tsx'
import {Peer,Publications,AccessHelp} from './connections.tsx'

type Tile=[PanelName,LucideIcon,string]
function Tiles({items,room}:{items:Tile[];room?:string}){
  const ctx=usePanel()
  return <div className="st-tiles">{items.map(([page,Icon,subtitle])=><button type="button" key={page} onClick={()=>ctx.open({page,room})}>
      <Icon size={19}/><span><b>{titles[page]}</b>{subtitle&&<small>{subtitle}</small>}</span><ChevronRight size={15}/>
    </button>)}</div>
}
function Home(){
  const {room:r,rooms}=usePanel()
  const count=rooms.reduce((n,v)=>n+(v.archived?0:v.decisions?.count??0),0)
  const live=r?.engine==='live'?r:undefined
  return <>
    <Tiles items={[['focus',Inbox,count?count+' 项等你决定':'没有未决问题'],['brief',ChartNoAxesColumn,'离开后的进展'],['search',Search,'发言、决定和文件']]}/>
    {live&&<><h3>{live.title} · 第 {live.cycle} 期</h3>
      <Tiles room={live.id} items={[['evidence',ClipboardCheck,'逐条核对要求'],['receipts',ClipboardList,'派单和交接记录'],['notes',NotebookPen,'汇总返工意见'],['aside',MessagesSquare,'不改变计划'],['bounds',ShieldCheck,'限制后续改动']]}/></>}
    <h3>协作</h3>
    <Tiles room={live?.id} items={[['programs',Split,'拆成多组或比较路线'],['workflows',Repeat2,'复用团队和步骤'],
      ['rules',BookOpenCheck,'确认长期约定'],['inspections',CloudCog,'只读复核选定文件'],['watch',FolderGit2,'跟进公开 PR']]}/>
    <h3>主机与个人设置</h3><Tiles items={[['accounts',CircleUserRound,'引擎状态'],['routes',GanttChart,'共享额度和切换条件'],['preferences',Bell,'提醒和本地恢复'],['devices',KeyRound,'按项目配对']]}/>
  </>
}
function page(p:Panel):ReactNode{
  switch(p.page){
    case 'home':return <Home/>
    case 'focus':return <Choices panel={p}/>
    case 'brief':return <Highlights/>
    case 'search':return <SearchPage panel={p}/>
    case 'context':return <Original panel={p}/>
    case 'evidence':return <Evidence panel={p}/>
    case 'receipts':return <Receipts panel={p}/>
    case 'aside':return <Aside panel={p}/>
    case 'bounds':return <Bounds panel={p}/>
    case 'notes':return <Notes panel={p}/>
    case 'preferences':return <Preferences/>
    case 'rules':return <Rules panel={p}/>
    case 'routes':return <Routes/>
    case 'accounts':return <Accounts/>
    case 'workflows':return <WorkflowList panel={p}/>
    case 'workflow':return <WorkflowSettings panel={p}/>
    case 'programs':return <ProgramList panel={p}/>
    case 'program':return <ProgramPage panel={p}/>
    case 'outline':return <Outline panel={p}/>
    case 'inspections':return <Peer panel={p}/>
    case 'watch':return <Publications panel={p}/>
    case 'devices':return <AccessHelp/>
  }
}
function PanelView({panel:p,nested,visible}:{panel:Panel;nested:boolean;visible:boolean}){
  const ctx=usePanel()
  const el=useRef<HTMLDivElement>(null)
  const scroll=useRef(0)
  const [discard,ask]=useState<(()=>void)>()
  useLayoutEffect(()=>{
    if(!visible||!el.current)return
    const box=el.current.closest<HTMLElement>('.modalcontent')!
    const focus=el.current.querySelector<HTMLElement>('[data-focus]')
    if(focus&&innerWidth>700)focus.focus({preventScroll:true})
    else if(nested)el.current.focus({preventScroll:true})
    box.scrollTop=scroll.current
    return ()=>{scroll.current=box.scrollTop}
  },[visible])
  const navigate=(act:()=>void,all=false)=>{
    const target=all?el.current?.closest('.modalcontent'):el.current
    if(target?.querySelector('[data-unsaved="true"]'))ask(()=>act)
    else act()
  }
  const leave=()=>navigate(()=>nested?ctx.back():ctx.open({page:'home'},true))
  return <Portal.Provider value={{...ctx,hidden:!visible,go:(id,tab)=>navigate(()=>ctx.go(id,tab),true),
    bot:()=>navigate(ctx.bot,true),machine:()=>navigate(ctx.machine,true),setup:()=>navigate(ctx.setup,true)}}>
    <div ref={el} hidden={!visible} tabIndex={-1} className={'studio st-'+p.page}>
      {p.page!=='home'&&(!ctx.info.viewer||nested)&&<div className="st-nav"><button type="button" className="textbtn" onClick={leave}>
        {nested?<ArrowLeft size={16}/>:<PanelsTopLeft size={16}/>}{nested?'返回':'工作台'}</button>
        <span className="grow"/>{!ctx.online&&<span>等待重连</span>}
      </div>}
      {page(p)}
      {discard&&<Confirm title="放弃未保存的修改？" label="放弃并离开" cancel={()=>ask(undefined)}
        accept={()=>{ask(undefined);discard()}}><p>你还有未提交的内容。离开后会丢失这次编辑。</p></Confirm>}
    </div>
  </Portal.Provider>
}
export function Workspace({stack}:{stack:Panel[]}){
  const ctx=usePanel()
  const p=stack.at(-1)!
  return <Modal wide={['home','evidence','rules','notes','program','outline','workflow','context','watch','inspections'].includes(p.page)}
    title={titles[p.page]} close={ctx.close}>
    {stack.map((v,i)=><PanelView key={i+'-'+JSON.stringify(v)} panel={v} nested={i>0} visible={i===stack.length-1}/>)}
  </Modal>
}
export function RoomLinks({r}:{r:Room}){
  const {open}=usePanel()
  const left=incomplete(r),total=r.requirements?.length??0
  const held=r.holds?.length??0
  const button=(page:PanelName,Icon:LucideIcon,title:string)=><button type="button" onClick={()=>open({page,room:r.id})}><Icon size={16}/>{title}</button>
  return <div className="st-links">
    {held>0&&button('focus',Inbox,held+' 待决定')}
    {button('evidence',ClipboardCheck,total?'验收 '+(total-left)+'/'+total:'验收要求')}
    {button('receipts',NotepadText,'派工记录')}
    {r.status==='finished'?button('notes',NotebookPen,'批注'):!r.archived&&r.status!=='cancelled'&&button('bounds',ShieldCheck,'保护范围')}
    <span className="grow"/>{button('home',Boxes,'工作台')}
  </div>
}
export function NoticeCenter(){
  const {rooms,online,notify}=usePanel()
  const signal=useRef(notify)
  signal.current=notify
  const changed=rooms.filter(v=>v.decisions?.count).map(v=>v.id+v.rev).join(',')
  useEffect(()=>{
    if(!changed||!online)return
    let live=true
    const check=()=>{
      if(document.visibilityState!=='visible'||document.querySelector('dialog[open] .st-focus:not([hidden])'))return
      void desk<{count:number}>({op:'claim'}).then(v=>{
        if(live&&v.count&&!document.querySelector('dialog[open] .st-focus:not([hidden])'))signal.current('工作台有 '+v.count+' 项待决定')
      }).catch(()=>{})
    }
    const start=setTimeout(check,360),again=setInterval(check,30000)
    document.addEventListener('visibilitychange',check)
    return()=>{live=false;clearTimeout(start);clearInterval(again);document.removeEventListener('visibilitychange',check)}
  },[online,changed])
  return null
}
const labels:Record<WorkspaceGrant,string>={view:'查看',download:'下载',comment:'评论',approve:'答复与审批',delegate:'调整负责人'}
export function ScopedTools({r,scope,refresh,notify}:{r:Room;scope:Scope;refresh:()=>Promise<void>;notify:(v:string)=>void}){
  const [note,text]=useState(''),[task,pick]=useState(''),[person,assign]=useState(''),[answer,reply]=useState(''),[busy,set]=useState(false)
  const actions=decisions(r).filter(d=>['plan','decision'].includes(d.type))
  const [choice,select]=useState('')
  const gate=actions.find(x=>x.id===choice)
  const can=(r:WorkspaceGrant)=>scope.rights.includes(r)
  const apply=async(data:Record<string,unknown>)=>{
    if(busy)return
    set(true)
    try{
      await save('rooms/'+r.id+'/actions',{...data,rev:r.rev,cycle:r.cycle})
      text('');reply('');select('');pick('');assign('')
      await refresh()
      notify('操作已送达')
    }catch(e){notify(dashError(e))}finally{set(false)}
  }
  return <details className="st-scope"><summary><KeyRound size={16}/>项目权限 · {scope.rights.map(x=>labels[x]).join('、')}</summary>
    <div className="studio"><p className="st-hint">授权到 {stamp(scope.until)}。撤销后，本地已保存的副本无法远程收回。</p>
      {can('comment')&&!r.archived&&<form onSubmit={e=>{e.preventDefault();void apply({op:'comment',body:note})}}>
        <label>项目评论<textarea maxLength={2000} placeholder="只记录意见，不触发执行" value={note} onChange={e=>text(e.target.value)}/></label>
        <button className="outline" disabled={!note.trim()||busy}>发送评论</button></form>}
      {can('approve')&&actions.length>0&&<form onSubmit={e=>{e.preventDefault();if(gate)void apply({op:'resolve',body:answer,gate:gate.id})}}>
        <label>核对要处理的问题<select onChange={e=>{select(e.target.value);reply('')}} value={choice}><option value="">选择当前决定</option>
        {actions.map(d=><option key={d.id} value={d.id}>{gateTitles[d.type]} · {d.task??'全组'}</option>)}</select></label>
        {gate&&<><Content text={gate.reason}/>{gate.type==='decision'?<label>你的答复<textarea maxLength={4000} value={answer} onChange={e=>reply(e.target.value)}/></label>:<Content text={r.plan}/>}
          <button className="primary" disabled={busy||gate.type==='decision'&&!answer.trim()}>{gate.type==='plan'?'确认分工并执行':'发送答复'}</button></>}
      </form>}
      {can('delegate')&&['paused','waiting'].includes(r.status)&&<form onSubmit={e=>{e.preventDefault();void apply({op:'assign',task,to:person})}}>
        <label>调整分工<select value={task} onChange={e=>pick(e.target.value)}><option value="">选择未提交任务</option>
          {r.cards.filter(c=>c.state==='todo').map(c=><option key={c.id} value={c.id}>{c.id} · {c.title}</option>)}</select></label>
        <label>接手人<select value={person} onChange={e=>assign(e.target.value)}><option value="">选择会话</option>
          {r.team.map(m=><option key={m.id} value={m.id}>{nameOf(r,m.id)} · {m.id}</option>)}</select></label>
        <button className="outline" disabled={busy||!task||!person}>调整负责人</button></form>}
    </div>
  </details>
}
