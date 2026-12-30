import {locale} from '../shared/language.ts'
import {tr} from './i18n.ts'
import { useEffect, useRef, useState } from 'react'
import { AlertCircle, ArrowUpRight, Crown, Check, Minus, Ban, ChevronDown, ChevronRight, CirclePlus, FolderOpen, Paperclip, Plus, Settings2, Trash2, X } from 'lucide-react'
import { availableTeam, teamDefault, defaults, providers, checkNames, roles, skillNames, leaderOf, membersByRole } from '../shared/types.ts'
import type { Member, Info, Room, Options, CreateInput, InputFile, Provider, Skill } from '../shared/types.ts'
import { Avatar, Modal, IconBtn, waitText } from './ui.tsx'
import type { Action } from './ui.tsx'
import { offline } from './api.ts'
import { native } from './native.ts'
import { ModelFields,RefreshModels } from './models.tsx'
import type { ModelProps } from './models.tsx'
import { effortLabel,requestLabel,selectionError } from '../shared/models.ts'
import {Projection} from './projection.tsx'
import {TeamShelf} from './teams.tsx'
import type {SaveTeam} from './teams.tsx'
import type {TeamSetup} from '../shared/types.ts'

const presets=()=>[
  [tr('开发工具'),tr('完成一个零依赖的 Node.js 命令行工具，读取一段文本并输出词频最高的前五个单词。请考虑大小写、空输入和并列，交付可运行示例、测试和中文说明。')],
  [tr('审查代码'),tr('请审查附带的源代码，按风险和影响排序，修复能明确复现的问题。尽量保持现有接口兼容，并补充防回归测试与变更说明。')],
  [tr('撰写方案'),tr('请共同为小型远程团队设计一套每周项目复盘流程。交付实施手册、参与人分工、可填写的模板和一份填好的例子，使用中文 Markdown。')]
]
function makeMember(team:Member[],info:Info):Member {
  let i=team.length+1
  while(team.some(a=>a.name===tr('智能体{0}',i)))i++
  const preferred:Provider=info.cli.claude?.signedIn&&team.length>=2&&!team.some(m=>m.provider==='claude')?'claude':team.length%2?'antigravity':'codex'
  return {id:'a'+(team.length+1),name:tr('智能体{0}',i),role:tr('专项开发与复核'),provider:info.cli[preferred].signedIn?preferred:availableTeam(info.cli)[0].provider,model:''}
}
function Skills({value,edit}:{value:Member;edit:(v:Member)=>void}){
  const strengths=value.strengths??[],avoid=value.avoid??[]
  return <div className="skills">
    <strong>{tr('工作偏好')}</strong><small>{tr('点按可切换“常规”“擅长”和“不接手”。')}</small>
    <div>{(Object.keys(skillNames) as Skill[]).map(key=>{
      const prefer=strengths.includes(key),excluded=avoid.includes(key)
      const Icon=prefer?Check:excluded?Ban:Minus
      const status=prefer?tr('擅长'):excluded?tr('不接手'):tr('常规')
      return <button type="button" key={key} title={status} aria-label={skillNames[key]+' · '+status}
        className={prefer?'prefer':excluded?'avoid':''}
        onClick={()=>edit({...value,strengths:prefer||excluded?strengths.filter(k=>k!==key):[...strengths,key],avoid:prefer?[...avoid,key]:avoid.filter(k=>k!==key)})}>
        <Icon size={13}/>{skillNames[key]}
      </button>
    })}</div>
  </div>
}
function ProfileLine({m}:{m:Member}){
  return <div className="skill-list">{m.strengths?.map(k=><span key={k}>{skillNames[k]}</span>)}{m.avoid?.map(k=><span className="avoid" key={k}>{tr('不接手 · {0}',skillNames[k])}</span>)}</div>
}
function AgentInputs({value,edit,info,onlyModel=false}:{value:Member;edit:(a:Member)=>void;onlyModel?:boolean;info:Info}) {
  return <div className="agentform">
    {!onlyModel&&<label>{tr('显示名称')}<input value={value.name} onChange={e=>edit({...value,name:e.target.value})} maxLength={26} required/></label>}
    <label>{tr('智能体 CLI')}<select value={value.provider} onChange={e=>edit({...value,provider:e.target.value as Provider,model:'',effort:''})}>
      <option value="codex">Codex CLI</option><option value="antigravity">Antigravity CLI</option>
      {info.cli.claude&&<option value="claude">Claude Code CLI</option>}
    </select></label>
    {!onlyModel&&<label>{tr('主要职责')}<input value={value.role} maxLength={260} onChange={e=>edit({...value,role:e.target.value})} required/></label>}
    {!onlyModel&&<Skills value={value} edit={edit}/>}
  </div>
}
function reusable(r:TeamSetup&{initialLimits?:Room['initialLimits']}){
  return {...defaults,...r.options,maxTurns:Math.min(240,r.initialLimits?.maxTurns??r.options.maxTurns),maxRepairs:Math.min(16,r.initialLimits?.maxRepairs??r.options.maxRepairs)}
}
export function Compose({info,initialDraft,custom,setup,refreshModels,saveTeam,submit,locked,onCancel,from,template}:ModelProps&{custom?:TeamSetup&{name?:string};initialDraft?:Pick<import('./drafts.ts').ChatDraft,'body'|'files'>;saveTeam:SaveTeam;submit:(d:CreateInput)=>Promise<boolean>;locked:boolean;setup?:()=>void;onCancel?:()=>void;from?:Room;template?:Room}) {
  const [title,setTitle]=useState('')
  const [goal,setGoal]=useState(initialDraft?.body??'')
  const initial=from??custom??info.presets?.find(t=>t.preferred)
  const [source,chooseSource]=useState(custom?custom.name:!from?info.presets?.find(t=>t.preferred)?.name:undefined)
  const [team,assignTeam]=useState(()=>offline&&initial?
    initial.team.map(a=>({...a,role:teamDefault.find(d=>d.provider===a.provider)?.role??a.role})):
    initial?.team||availableTeam(info.cli))
  const untouched=useRef(!initial)
  const initialTeam=useRef(team)
  const setTeam=(v:Member[])=>{untouched.current=false;assignTeam(v)}
  const signed=Object.keys(info.cli).filter(k=>info.cli[k as Provider]?.signedIn).join(',')
  const known=useRef(signed)
  useEffect(()=>{
    if(!untouched.current||!signed||known.current===signed)return
    known.current=signed
    assignTeam(availableTeam(info.cli))
  },[signed,info.cli])
  const [leader,setLeader]=useState(initial?initial.team.findIndex(a=>a.id===leaderOf(initial).id):0)
  const [open,setOpen]=useState(-1)
  const joining=useRef(false)
  const editRow=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if(joining.current)editRow.current?.scrollIntoView({block:'nearest'})
    joining.current=false
  },[team.length,open])
  const forHost=(value:Options):Options=>info.sandbox?value:{...value,check:'static'}
  const [options,setOptions]=useState<Options>(forHost(initial?reusable(initial):{...defaults}))
  const [files,setFiles]=useState<InputFile[]>(initialDraft?.files??[])
  const [problem,setProblem]=useState('')
  const [loading,setLoading]=useState(false)
  const [reused,reuse]=useState(false)
  const [revision,loaded]=useState(0)
  const loadTeam=(r:TeamSetup&{name?:string})=>{
    setTeam(r.team)
    loaded(n=>n+1)
    setLeader(r.team.findIndex(a=>a.id===leaderOf(r).id))
    setOpen(-1)
    setOptions(forHost(reusable(r)))
    chooseSource(r.name)
    reuse(!r.name)
  }
  const target=useRef<HTMLInputElement>(null)
  const text=useRef<HTMLTextAreaElement>(null)
  const folder=useRef<HTMLInputElement>(null)
  async function addFiles(list:FileList|null) {
    if(!list?.length)return
    setProblem('')
    setLoading(true)
    try {
      const all=[...files]
      let size=all.reduce((n,f)=>n+new Blob([f.content]).size,0)
      let skip=0
      const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true})
      for(const f of Array.from(list)){
        const path=f.webkitRelativePath?f.webkitRelativePath.split('/').slice(1).join('/'):f.name
        if(f.size>384*1024 || /(?:^|\/)(?:\.git|\.config|\.ssh|\.claude|\.codex|\.gemini|\.env|node_modules|__pycache__|\.npmrc|\.github|\.agents|\.aws)/i.test(path)||/\.(?:jpe?g|png|gif|avif|ico|webp|key|pem|p12|bin|woff2?|ttf|zip|pdf|exe|apk)$/i.test(path)){skip++;continue}
        if(size+f.size>12*1024*1024||all.length>=1800)throw new Error(tr('请选择较小的目录。最多 1,800 个文件，合计不超过 12 MiB。'))
        let content
        try{content=decoder.decode(await f.arrayBuffer())}catch{skip++;continue}
        if(content.includes('\u0000')){skip++;continue}
        if(all.some(a=>a.path===path))throw new Error(tr('文件重名 · {0}',path))
        all.push({path,content});size+=f.size
      }
      setFiles(all)
      if(skip)setProblem(tr('已跳过 {0} 个二进制文件、含敏感路径的文件或超过 384 KiB 的文件。请核对列表。',skip))
    }catch(e){setProblem((e as Error).message)}
    finally{setLoading(false);if(target.current)target.current.value='';if(folder.current)folder.current.value=''}
  }
  const unavailable=[...new Set(team.filter(m=>!info.cli[m.provider]?.signedIn).map(m=>m.provider))]
  const invalid=team.some(a=>selectionError(a,info.cli[a.provider]))
  const field=(key:'parallel'|'timeoutSec'|'maxTurns'|'maxRepairs',label:string,min:number,max:number)=><label>{label}<input type="number" value={Number.isNaN(options[key])?'':options[key]} min={min} max={max} onChange={e=>setOptions({...options,[key]:e.target.valueAsNumber})} required/></label>
  const initialOptions=useRef({leader,options})
  const dirty=!offline&&!!(goal.trim()||title.trim()||files.length||loading||revision||
    !untouched.current&&team!==initialTeam.current||options!==initialOptions.current.options||leader!==initialOptions.current.leader)
  return <form className="compose" data-unsaved={dirty} onSubmit={async e=>{
    e.preventDefault()
    if(offline||!goal.trim()||locked||loading||invalid||unavailable.length)return
    const ok=await submit({title,goal,team,leader:"a"+(leader+1),options,files,fork:from?.id,engine:'live'})
    if(ok)setGoal('')
  }}>
    {offline?<p className="trial-caption">{tr('这里用示例模型演示组队。你可以切换智能体、模型和思考强度，预览分工。关闭后不保存，也不会调用模型。')}</p>:<>
    {!signed&&setup&&<div className="cli-onboarding"><div className="grow"><b>{tr('先连接一个智能体')}</b><p>{tr('已经安装官方桌面应用？还需要安装对应的 CLI 并登录。')}</p></div><button type="button" className="primary" onClick={setup}><Settings2 size={15}/>{tr('安装 CLI 并登录')}</button></div>}
    <label className="label">{tr('任务目标')}<textarea ref={text} data-focus value={goal} minLength={1} maxLength={12000} rows={4} onChange={e=>setGoal(e.target.value)} placeholder={tr('希望团队完成什么？说说目标、限制和验收标准…')} required/></label>
    {!from&&<div className="choices">{presets().map(([label,value])=><button key={label} type="button" onClick={()=>{setGoal(value);text.current?.focus()}}>{label}<ArrowUpRight size={12}/></button>)}</div>}
    {from&&<p className="hint">{tr('沿用“{0}”的 {1} 份文件，为智能体开启独立会话。',from.title,Object.keys(from.files).length)}</p>}
    <label>{tr('协作空间名称 ')}<span className="optional">{tr('选填')}</span><input value={title} onChange={e=>setTitle(e.target.value)} maxLength={72} placeholder={tr('留空时按任务目标命名')}/></label>
    </>}
    <div className="flex between wrap"><h3>{tr('智能体 ')}<span className="count">{team.length}</span></h3><div className="flex team-tools">{!offline&&<RefreshModels refresh={refreshModels}/>}<button type="button" className="textbtn" disabled={team.length>=6} onClick={()=>{joining.current=true;setTeam([...team,makeMember(team,info)]);setOpen(team.length)}}><CirclePlus size={15}/>{tr('添加会话')}</button></div></div>
    <p className="teamhelp hint"><Crown size={14}/>{tr('负责人先分工，小任务只交给一个智能体执行。展开智能体可设置专长。')}</p>
    {!offline&&<TeamShelf info={info} save={saveTeam} source={source} use={loadTeam} draft={{team,leader:'a'+(leader+1),options}}/>}
    {info.presets===undefined&&<p className="hint">{tr('请先更新主机上的合流服务端，再设置智能体、选择模型和思考强度。')}</p>}
    {template?.engine==='live'&&!from&&<div className="reuse flex between">
      <span className="cut">{reused?tr('已复制分工和设置 · '):''}{template.title}</span>
      {reused?<small>{tr('新会话，未带入文件')}</small>:<button type="button" className="textbtn" onClick={()=>loadTeam(template)}>{tr('沿用这个空间的分工和设置')}</button>}
    </div>}
    <div className="teamlist">{team.map((a,i)=><div key={a.id+'-'+i} ref={open===i?editRow:undefined} className="member-row">
      <div className="flex">
        <button type="button" className="member-line" onClick={()=>setOpen(open===i?-1:i)} aria-expanded={open===i}>
          <Avatar a={a} size={31}/><strong>{a.name}</strong>{i===leader&&<span className="lead"><Crown size={12}/>{tr('负责人')}</span>}
          <span className="muted cut">{a.role}</span>
          <span className="cli-chip">{providers[a.provider]}</span><ChevronDown size={15}/>
        </button>
        {team.length>2&&<IconBtn title={tr('移除 {0}',a.name)} onClick={()=>{setTeam(team.filter((_,k)=>i!==k));setLeader(i===leader?0:i<leader?leader-1:leader);setOpen(-1)}}><X size={15}/></IconBtn>}
      </div>
      <ModelFields info={info} key={a.provider+revision} member={a} edit={value=>setTeam(team.map((m,j)=>j===i?value:m))}/>
      {open===i&&<>{leader!==i&&<button className="textbtn makelead" type="button" onClick={()=>{untouched.current=false;setLeader(i)}}><Crown size={14}/>{tr('设为负责人')}</button>}<AgentInputs info={info} value={a} edit={value=>setTeam(team.map((m,j)=>j===i?value:m))}/></>}
    </div>)}</div>
    <Projection expanded={offline} setup={{team,leader:'a'+(leader+1),options}} info={info}/>
    {!info.sandbox&&<p className="hint host-static">{tr('这台主机只支持静态检查和智能体复核，不会运行交付的程序或测试。')}</p>}
    {unavailable.length>0&&(signed||!setup)&&<div className="warning"><AlertCircle size={17}/><div>{tr('请在执行任务的主机上登录 ')}{unavailable.map(p=>providers[p]).join(tr('、'))}{tr(' ，再重新检测。')}{setup&&<button className="textbtn" type="button" onClick={setup}>{tr('安装 CLI 并登录')}</button>}</div></div>}
    {!offline&&!from&&<div className="inputfiles">
      <input ref={target} type="file" multiple hidden onChange={e=>void addFiles(e.target.files)}/>
      <input ref={n=>{folder.current=n;if(n)n.setAttribute('webkitdirectory','')}} type="file" multiple hidden onChange={e=>void addFiles(e.target.files)}/>
      <div className="flex wrap"><button type="button" className="outline" onClick={()=>target.current?.click()}><Paperclip size={15}/>{tr('添加资料')}</button>{native!=='Android'&&<button type="button" className="outline" onClick={()=>folder.current?.click()}><FolderOpen size={15}/>{tr('导入目录')}</button>}
      <span className="hint">{loading?tr('正在检查…'):files.length?tr('{0} 份资料',files.length):tr('只支持文本，合计不超过 12 MiB')}</span></div>
      {problem&&<div className="hint amber">{problem}</div>}
      {!!files.length&&<div className="filepick">{files.map(f=><div key={f.path} className="flex between"><span>{f.path}</span><IconBtn title={tr('移除 {0}',f.path)} onClick={()=>setFiles(files.filter(x=>x!==f))}><Trash2 size={14}/></IconBtn></div>)}</div>}
    </div>}
    <details className="options" onToggle={e=>{const el=e.currentTarget;if(el.open)setTimeout(()=>el.scrollIntoView({block:'nearest'}),1)}}>
      <summary><Settings2 size={16}/>{tr('验收与运行设置')}<span className="muted grow">{tr('{0} · {1} 个回合',checkNames[options.check],options.maxTurns)}</span><ChevronRight size={16}/></summary>
      <div className="agentform">
        <label>{tr('验收方式')}<select value={options.check} onChange={e=>setOptions({...options,check:e.target.value as Options['check']})}>{Object.entries(checkNames).map(([k,v])=><option key={k} value={k} disabled={!info.sandbox&&k!=='static'}>{v}</option>)}</select></label>
        <label>{tr('会话方式')}<select value={options.sessions} onChange={e=>setOptions({...options,sessions:e.target.value as Options['sessions']})}><option value="thread">{tr('复用当前协作空间的 CLI 会话')}</option><option value="isolated">{tr('每回合使用独立会话，只传递共享内容')}</option></select></label>
        {field('maxTurns',tr('总回合上限'),6,240)}{field('maxRepairs',tr('修改次数上限'),0,16)}
        {field('parallel',tr('同时工作的智能体上限'),1,6)}{field('timeoutSec',tr('单个回合超时（秒）'),20,1800)}
        <label>{tr('分工方式')}<select value={options.dispatch??'auto'} onChange={e=>setOptions({...options,dispatch:e.target.value as Options['dispatch']})}>
          <option value="auto">{tr('由负责人决定')}</option><option value="single">{tr('一个智能体执行，另一个独立复核')}</option><option value="team">{tr('先由团队讨论')}</option>
        </select></label>
        <label>{tr('讨论轮数')}<select disabled={options.dispatch==='single'} value={options.discussionRounds} onChange={e=>setOptions({...options,discussionRounds:Number(e.target.value)})}>
          <option value="1">{tr('1 轮 · 提案和反馈')}</option><option value="2">{tr('2 轮 · 根据异议修订')}</option><option value="3">{tr('3 轮 · 重点检查风险')}</option>
        </select></label>
      </div>
      <label className="check"><input type="checkbox" role="switch" checked={options.askPlan} onChange={e=>setOptions({...options,askPlan:e.target.checked})}/>{tr('执行前等我确认计划')}</label>
      {options.dispatch==='single'?<p className="hint">{tr('每轮只分配一项执行任务。其他智能体可以答疑和独立复核。验收未通过时，会依次修改。')}</p>:
      options.discussionRounds>1&&<p className="hint">{tr('多轮讨论只用于团队分工。每增加一轮，预计增加 {0} 个模型回合。',team.length)}</p>}
      <p className="hint">{tr('自动识别 Node.js 内置测试和 Python unittest。没有测试文件时只做静态检查和交叉复核。如需强制运行测试，请指定语言。')}</p>
    </details>
    {offline?<footer><p>{tr('可用的模型和思考强度由所选主机上的 CLI 决定。')}</p><button type="button" className="primary" onClick={onCancel}>{tr('查看协作记录')}</button></footer>:<footer><p>{tr('所选 CLI 会收到目标和相关资料，并消耗账号额度。请勿上传密钥。')}</p><div className="flex">{onCancel&&<button className="outline" type="button" onClick={onCancel}>{tr('取消')}</button>}<button className="primary" type="submit" disabled={!goal.trim()||loading||locked||!!unavailable.length||invalid}>{locked?tr('正在创建…'):tr('开始协作')}<ArrowUpRight size={16}/></button></div></footer>}
  </form>
}

type MemberEdit={kind:'profile'|'engine'|'add';teamRev:number;cycle:number;value:Member;initialName:string}
export function Members({r,close,mutate,readonly,info,refreshModels,saveTeam}:{r:Room;close:()=>void;mutate:Action;readonly:boolean;info?:Info;refreshModels:ModelProps['refreshModels'];saveTeam:SaveTeam}) {
  // A concurrent insertion can take the placeholder id. The user's intent
  // belongs to the open form, never to the current occupants of the room.
  const [draft,setDraft]=useState<MemberEdit>()
  const version=r.teamRev??0
  const begin=(kind:MemberEdit['kind'],value:Member,initialName=value.name)=>setDraft({kind,value,initialName,teamRev:version,cycle:r.cycle})
  const setEdit=(value:Member)=>setDraft(prev=>prev&&{...prev,value})
  const edit=draft?.value
  const add=draft?.kind==='add',profile=draft?.kind==='profile'
  const stale=!!draft&&(draft.teamRev!==version||draft.cycle!==r.cycle)
  const panel=useRef<HTMLDivElement>(null)
  useEffect(()=>{if(edit?.id)panel.current?.scrollIntoView({block:'nearest'})},[edit?.id,profile,stale])
  const ready=['paused','waiting'].includes(r.status)&&r.engine==='live'&&!readonly&&!offline&&!!info
  const current=edit&&!add?r.team.find(a=>a.id===edit.id):undefined
  const keep=!!(current&&edit&&r.options.sessions==='thread'&&r.sessions?.[edit.id]&&current.model===edit.model&&current.provider===edit.provider&&edit.effort&&edit.effort!==current.effort)
  function refreshDraft(){
    if(!draft||!info)return
    if(draft.kind==='add'&&r.team.length<6){
      const next=makeMember(r.team,info)
      const name=draft.value.name===draft.initialName?next.name:draft.value.name
      begin('add',{...draft.value,id:next.id,name},next.name)
    }else if(current)begin(draft.kind,current)
  }
  async function saveMember(){
    if(!draft||stale||!ready)return
    const {value,teamRev,kind:op}=draft
    const common={op,teamRev,actor:value.id}
    const ok=await mutate(op==='add'?{op,teamRev,member:value}:op==='profile'
      ?{...common,role:value.role,strengths:value.strengths,avoid:value.avoid}
      :{...common,provider:value.provider,model:value.model,effort:value.effort,keep})
    if(ok)setDraft(last=>last===draft?undefined:last)
  }
  return <Modal title={tr('智能体与会话')} close={close}><div className="padded">
    <p className="muted">{r.engine==='demo'?tr('固定演示 · 不消耗模型额度'):r.options.sessions==='isolated'?tr('每回合独立运行，通过群聊和文件衔接'):tr('每个智能体只恢复自己在这个空间里的 CLI 会话。')}</p>
    {info&&r.engine==='live'&&!readonly&&<TeamShelf info={info} save={saveTeam} draft={{team:r.team,leader:r.leader,options:reusable(r)}}/>}
    {membersByRole(r).map(m=>{
      const u=r.usage[m.id]
      const run=r.active.find(j=>j.actor===m.id)
      return <section key={m.id} className="member-card">
        <div className="flex"><Avatar a={m} size={38}/><div className="grow"><b>{m.name}</b> <span className="muted">{m.id===leaderOf(r).id?tr('负责人 · '):''}{providers[m.provider]}</span><p>{m.role}</p></div>
        </div>
        <ProfileLine m={m}/>
        {ready&&<div className="flex wrap member-actions">
          {leaderOf(r).id!==m.id&&<button className="textbtn" onClick={()=>void mutate({op:'leader',actor:m.id,teamRev:version})}><Crown size={14}/>{tr('设为负责人')}</button>}
          <button className="textbtn" onClick={()=>begin('profile',m)}>{tr('工作偏好')}</button>
          <button className="textbtn" onClick={()=>begin('engine',m)}>{tr('模型与思考强度')}</button>
        </div>}
        <div className="mini-grid">
          <span>{tr('当前状态')}<b>{run?roles[run.kind]:tr('空闲')}</b></span><span>{tr('回合')}<b>{u?.turns||0}</b></span>
          <span>{tr('调用耗时')}<b>{waitText((u?.ms||0)/1000)}</b></span><span>{tr('已上报词元数')}<b>{u?.received?(u.input+u.output).toLocaleString(locale()):'—'}</b></span>
        </div>
        {r.engine==='live'&&<p className="muted">{tr('模型 {0} · 思考强度 {1}',m.model||tr('跟随 CLI'),effortLabel(m.effort))}{r.options.sessions==='thread'&&r.sessions?.[m.id]?.id?tr(' · 空间内会话 {0}',r.sessions[m.id].id.slice(0,8)):''}</p>}
        {r.latest?.[m.id]&&<p className="latest-call">{tr('最近请求 · {0} · {1}',roles[r.latest[m.id].kind],requestLabel(r.latest[m.id]))}</p>}
      </section>
    })}
    {!edit&&ready&&r.team.length<6&&<button className="outline" onClick={()=>begin('add',makeMember(r.team,info))}><Plus size={15}/>{tr('添加会话')}</button>}
    {edit&&ready&&<div ref={panel} className="edit-area" data-unsaved={!!draft}>
      <div className="flex between wrap"><h3>{add?tr('新智能体'):edit.name+(profile?tr(' · 工作偏好'):tr(' · 会话设置'))}</h3>{!profile&&<RefreshModels refresh={refreshModels}/>}</div>
      {profile?<><label>{tr('分工')}<input value={edit.role} onChange={e=>setEdit({...edit,role:e.target.value})} maxLength={260}/></label><Skills value={edit} edit={setEdit}/></>:
        <><AgentInputs info={info} value={edit} edit={setEdit} onlyModel={!add}/>
        <ModelFields member={edit} info={info} edit={setEdit} key={edit.id+edit.provider}/>
        {!info.cli[edit.provider].signedIn?<p className="warning">{tr('请先登录这个 CLI，再刷新模型列表。')}</p>:!add&&<p className="hint">{keep?tr('只调整思考强度，下个回合生效，现有会话会保留。'):tr('下个回合开启独立会话，保留聊天记录、文件和已分配的任务。')}</p>}</>}
      {stale&&<div className="edit-conflict" role="alert">
        <p>{tr('智能体或任务有变化，这次编辑还没提交。{0}',add?(r.team.length>=6?tr('智能体数量已达上限。'):tr('核对新名单后，可以保留已填写的设置。')):tr('重新加载会替换当前编辑的内容。'))}</p>
        {(add?r.team.length<6:!!current)&&<button className="outline" onClick={refreshDraft}>{add?tr('用最新名单继续添加'):tr('重新加载智能体')}</button>}
      </div>}
      <div className="flex end"><button className="outline" onClick={()=>setDraft(undefined)}>{tr('取消')}</button>
        <button className="primary" disabled={stale||!profile&&(!info.cli[edit.provider].signedIn||!!selectionError(edit,info.cli[edit.provider]))} onClick={()=>void saveMember()}>{profile?tr('保存分工'):add?tr('加入群聊'):keep?tr('保留会话并调整'):tr('使用新会话')}</button>
      </div></div>}
    {r.status==='running'&&!readonly&&r.engine==='live'&&<button className="outline" onClick={()=>void mutate({op:'pause'})}>{tr('暂停并调整智能体')}</button>}
    {r.status==='running'&&!readonly&&<p className="hint">{tr('暂停协作后，你可以添加智能体、转交任务或切换 CLI。')}</p>}
    <p className="hint">{tr('只统计 CLI 上报的输入和输出词元，总数可能不完整。并行执行时，分别统计每个智能体的耗时。')}</p>
  </div></Modal>
}
