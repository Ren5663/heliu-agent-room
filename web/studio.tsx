import {DisplaySettings} from './appearance.tsx'
import {tr} from './i18n.ts'
import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import type {ReactNode} from 'react'
import type {LucideIcon} from 'lucide-react'
import {ArrowLeft,Palette,Bell,BookOpenCheck,Boxes,ChartNoAxesColumn,ChevronRight,CircleUserRound,ClipboardCheck,ClipboardList,CloudCog,Files,FolderGit2,GanttChart,Inbox,KeyRound,MessagesSquare,NotebookPen,NotepadText,PanelsTopLeft,Repeat2,Search,ShieldCheck,Split,X} from 'lucide-react'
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

type Tile=[PanelName,LucideIcon,string,string]
type Section={quick?:boolean;name:string;room?:string;items:Tile[]}
function Home(){
  const {room:r,rooms,open}=usePanel()
  const [query,search]=useState('')
  const input=useRef<HTMLInputElement>(null)
  const count=rooms.reduce((n,v)=>n+(v.archived?0:v.decisions?.count??0),0)
  const live=r?.engine==='live'?r:undefined
  const groups:Section[]=[{quick:true,name:tr('常用'),items:[
    ['focus',Inbox,count?tr('{0} 项等你决定',count):tr('暂无待办'),tr('审批 等我处理 问题 答复 确认 同意 待办 决策 阻塞')],
    ['brief',ChartNoAxesColumn,tr('离开后的进展'),tr('进度 报告 总结 汇报 摘要 状态 最新')],
    ['search',Search,tr('查消息和文件'),tr('群聊 搜索 查找 发言 决定 记录 原文 交付物')]
  ]}]
  if(live)groups.push({name:tr('{0} · 第 {1} 轮',live.title,live.cycle),room:live.id,items:[
    ['evidence',ClipboardCheck,tr('逐条核对要求'),tr('验证 测试 质量 结果 检查 交付')],
    ['receipts',ClipboardList,tr('查看每次分工'),tr('指派 记录 回执 任务 负责人 历史 过程 复核')],
    ['notes',NotebookPen,tr('汇总修改意见'),tr('修改 评论 建议 文件 图片 标注')],
    ['aside',MessagesSquare,tr('提问不改变计划'),tr('追问 咨询 会话 智能体')],
    ['bounds',ShieldCheck,tr('限制后续改动'),tr('文件 约束 只读 锁定 禁止 目录')]
  ]})
  groups.push({name:tr('协作'),room:live?.id,items:[
    ['programs',Split,tr('分组或对比方案'),tr('项目 拆分 并行 协作空间 编排 方案 比较')],
    ['workflows',Repeat2,tr('复用团队和步骤'),tr('模板 步骤 预设 工作流 团队 复用')],
    ['rules',BookOpenCheck,tr('设定长期约定'),tr('规则 偏好 习惯 记忆')],
    ['inspections',CloudCog,tr('只读复核文件'),tr('远程 设备 审查 检验')],
    ['watch',FolderGit2,tr('关注公开 PR'),tr('GitHub 发布 更新 订阅 拉取请求 合并')]
  ]},{name:tr('主机与个人设置'),items:[
    ['accounts',CircleUserRound,tr('连接和登录状态'),tr('CLI 智能体 配置 安装 设置 账号 登录 账户 Codex Antigravity Claude 核实授权 拒绝访问 403 服务商 恢复分工')],
    ['routes',GanttChart,tr('共享额度和切换条件'),tr('费用 路由 自动切换 消耗 预算 限制 模型 备用')],
    ['appearance',Palette,tr('主题、深色模式和语言'),tr('设置 配色 语言 外观 显示 浅色 深色 中文 英文 简体 English 像素 山水 包豪斯 复古 未来 艺术 装饰')],
    ['preferences',Bell,tr('提醒和本地恢复'),tr('通知设置 草稿箱 保存 恢复 免打扰 加密 消息')],
    ['devices',KeyRound,tr('按项目配对'),tr('邀请 只读 智能体 权限 配对 设备 共享 协作 授权 访问')]
  ]})
  const words=query.trim().toLowerCase().split(/\s+/)
  const matches=groups.map(g=>({...g,items:g.items.filter(([page,,description,keys])=>{
    const terms=[titles[page],description,keys,g.name].join(' ').toLowerCase()
    return words.every(w=>terms.includes(w))
  })})).filter(g=>g.items.length)
  const reset=()=>{search('');input.current?.focus()}
  return <>
    <div className="search st-find">
      <Search size={16}/><input type="search" ref={input} aria-label={tr('查找工作台功能')} placeholder={tr('搜索草稿、登录、对比方案等')} value={query}
        onChange={e=>search(e.target.value)} onKeyDown={e=>{
          if(e.nativeEvent.isComposing||e.keyCode===229)return
          if(e.key==='Escape'&&query){e.preventDefault();e.stopPropagation();reset()}
          if(e.key==='Enter'&&query.trim()&&matches.length===1&&matches[0].items.length===1){
            e.preventDefault();open({page:matches[0].items[0][0],room:matches[0].room})
          }
        }}/>
      {query&&<button type="button" aria-label={tr('清除功能筛选')} onClick={reset}><X size={16}/></button>}
    </div>
    {matches.length===0&&<div className="st-nothing" role="status">
      <p>{tr('没有匹配的功能')}</p>
      <p>{live?tr('试试更短的关键词。'):tr('请在对应协作空间打开工作台，查看验收、分工和批注。')}</p>
      <button type="button" className="textbtn" onClick={reset}>{tr('显示全部功能')}</button>
    </div>}
    {matches.map(g=>{
      const quick=g.quick&&!query.trim()
      return <section key={g.name} aria-label={g.name} className={quick?'st-quick':''}>
        {!quick&&<h3>{g.name}</h3>}
        <div className="st-tiles">{g.items.map(([page,Icon,subtitle])=>
          <button type="button" key={page} onClick={()=>open({page,room:g.room})} data-page={page} data-attention={page==='focus'&&count>0||undefined}>
            <Icon size={18}/><span><b>{titles[page]}</b><small>{subtitle}</small></span>{!quick&&<ChevronRight size={15}/>}
          </button>)}</div>
      </section>
    })}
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
    case 'appearance':return <DisplaySettings/>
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
        {nested?<ArrowLeft size={16}/>:<PanelsTopLeft size={16}/>}{nested?tr('返回'):tr('工作台')}</button>
        <span className="grow"/>{!ctx.online&&<span>{tr('等待重新连接')}</span>}
      </div>}
      {page(p)}
      {discard&&<Confirm title={tr('放弃未保存的修改？')} label={tr('放弃并离开')} cancel={()=>ask(undefined)}
        accept={()=>{ask(undefined);discard()}}><p>{tr('还有内容未提交。离开后会失去这次编辑的修改。')}</p></Confirm>}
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
  const button=(page:PanelName,Icon:LucideIcon,title:string)=><button type="button" data-page={page} onClick={()=>open({page,room:r.id})}><Icon size={16}/>{title}</button>
  return <div className="st-links">
    {held>0&&button('focus',Inbox,tr('{0} 项等你决定',held))}
    {button('evidence',ClipboardCheck,total?tr('验收 {0}/{1}',(total-left),total):tr('验收要求'))}
    {button('receipts',NotepadText,tr('分工记录'))}
    {r.status==='finished'?button('notes',NotebookPen,tr('批注')):!r.archived&&r.status!=='cancelled'&&button('bounds',ShieldCheck,tr('保护范围'))}
    <span className="grow"/>{button('home',Boxes,tr('工作台'))}
  </div>
}
export function NoticeCenter({visibleGate}:{visibleGate?:string}){
  const {rooms,online,open}=usePanel()
  const [alert,show]=useState<{for:string;count:number}>()
  const pending=rooms.filter(v=>!v.archived&&v.decisions?.count)
  const changed=pending.map(v=>[v.id,v.cycle,v.decisions?.count,v.attention?.at].join('/')).sort().join(',')
  useEffect(()=>{
    show(undefined)
    if(!changed||!online)return
    let live=true,checking=false,hide:number|undefined
    const check=async()=>{
      if(checking||document.visibilityState!=='visible'||document.querySelector('dialog[open]'))return
      checking=true
      try{
        const {count}=await desk<{count:number}>({op:'claim'})
        if(live&&count&&!document.querySelector('dialog[open]')){
          show({for:changed,count})
          clearTimeout(hide)
          hide=window.setTimeout(()=>show(undefined),6000)
        }
      }catch{/* A failed reminder must not interrupt the active conversation. */}
      finally{checking=false}
    }
    const start=setTimeout(check,500),again=setInterval(check,30000)
    document.addEventListener('visibilitychange',check)
    return()=>{live=false;clearTimeout(start);clearInterval(again);clearTimeout(hide);document.removeEventListener('visibilitychange',check)}
  },[online,changed])
  if(!alert||!online||alert.for!==changed)return null
  // When the board already presents the only decision, don't cover its goal
  // with the very same reminder. Other rooms and partial holds still notify.
  if(pending.length===1&&pending[0].id===visibleGate&&pending[0].decisions?.count===1)return null
  return <div role="status" className="st-prompt">
    <button type="button" onClick={()=>{show(undefined);open({page:'focus'})}}><Inbox size={16}/>{tr('{0} 项等你决定',alert.count)}<ChevronRight size={16}/></button>
    <button type="button" aria-label={tr('隐藏待办提醒')} onClick={()=>show(undefined)}><X size={16}/></button>
  </div>
}
const labels:Record<WorkspaceGrant,string>={get view(){return tr('查看')},get download(){return tr('下载')},get comment(){return tr('评论')},get approve(){return tr('答复与审批')},get delegate(){return tr('调整执行人')}}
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
      if(data.op==='comment')text(value=>value===data.body?'':value)
      if(data.op==='resolve'){reply('');select('')}
      if(data.op==='assign'){pick('');assign('')}
      try{await refresh();notify(tr('操作已送达'))}
      catch{notify(tr('操作已送达，状态同步失败。请刷新查看结果。'))}
    }catch(e){notify(dashError(e))}finally{set(false)}
  }
  return <details className="st-scope"><summary><KeyRound size={16}/>{tr('项目权限 · ')}{scope.rights.map(x=>labels[x]).join(tr('、'))}</summary>
    <div className="studio"><p className="st-hint">{tr('授权至 {0}。撤销后，本机已保存的副本无法远程收回。',stamp(scope.until))}</p>
      {can('comment')&&!r.archived&&<form onSubmit={e=>{e.preventDefault();void apply({op:'comment',body:note})}}>
        <label>{tr('项目评论')}<textarea maxLength={2000} placeholder={tr('只记录意见，不启动任务')} value={note} onChange={e=>text(e.target.value)}/></label>
        <button className="outline" disabled={!note.trim()||busy}>{tr('发送评论')}</button></form>}
      {can('approve')&&actions.length>0&&<form onSubmit={e=>{e.preventDefault();if(gate)void apply({op:'resolve',body:answer,gate:gate.id})}}>
        <label>{tr('核对要处理的问题')}<select disabled={busy} onChange={e=>{select(e.target.value);reply('')}} value={choice}><option value="">{tr('选择待决定事项')}</option>
        {actions.map(d=><option key={d.id} value={d.id}>{gateTitles[d.type]} · {d.task??tr('全组')}</option>)}</select></label>
        {gate&&<><Content text={gate.reason}/>{gate.type==='decision'?<label>{tr('你的答复')}<textarea maxLength={4000} value={answer} readOnly={busy} onChange={e=>reply(e.target.value)}/></label>:<Content text={r.plan}/>}
          <button className="primary" disabled={busy||gate.type==='decision'&&!answer.trim()}>{gate.type==='plan'?tr('确认分工并开始'):tr('发送答复')}</button></>}
      </form>}
      {can('delegate')&&['paused','waiting'].includes(r.status)&&<form onSubmit={e=>{e.preventDefault();void apply({op:'assign',task,to:person})}}>
        <label>{tr('调整分工')}<select disabled={busy} value={task} onChange={e=>pick(e.target.value)}><option value="">{tr('选择未提交的任务')}</option>
          {r.cards.filter(c=>c.state==='todo').map(c=><option key={c.id} value={c.id}>{c.id} · {c.title}</option>)}</select></label>
        <label>{tr('接手人')}<select disabled={busy} value={person} onChange={e=>assign(e.target.value)}><option value="">{tr('选择会话')}</option>
          {r.team.map(m=><option key={m.id} value={m.id}>{nameOf(r,m.id)} · {m.id}</option>)}</select></label>
        <button className="outline" disabled={busy||!task||!person}>{tr('调整执行人')}</button></form>}
    </div>
  </details>
}
