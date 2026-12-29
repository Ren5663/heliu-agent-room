import { useEffect, useRef, useState } from 'react'
import { AlertCircle, ArrowUpRight, Crown, Check, Minus, Ban, ChevronDown, ChevronRight, CirclePlus, FolderOpen, Paperclip, Plus, Settings2, Trash2, X } from 'lucide-react'
import { availableTeam, defaults, providers, checkNames, roles, skillNames, leaderOf, membersByRole } from '../shared/types.ts'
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

const presets=[
  ['开发工具','完成一个零依赖的 Node.js 命令行工具，读取一段文本并输出词频最高的前五个单词。请考虑大小写、空输入和并列，交付可运行示例、测试和中文说明。'],
  ['审查代码','请审查附带的源代码，按风险和影响排序，修复能明确复现的问题。尽量保持现有接口兼容，并补充防回归测试与变更说明。'],
  ['撰写方案','请共同为小型远程团队设计一套每周项目复盘流程。交付实施手册、参与人分工、可填写的模板和一份填好的例子，使用中文 Markdown。']
]
function makeMember(team:Member[],info:Info):Member {
  let i=team.length+1
  while(team.some(a=>a.name==='成员'+i))i++
  const preferred:Provider=info.cli.claude?.signedIn&&team.length>=2&&!team.some(m=>m.provider==='claude')?'claude':team.length%2?'antigravity':'codex'
  return {id:'a'+(team.length+1),name:'成员'+i,role:'专项开发与复核',provider:info.cli[preferred].signedIn?preferred:availableTeam(info.cli)[0].provider,model:''}
}
function Skills({value,edit}:{value:Member;edit:(v:Member)=>void}){
  const strengths=value.strengths??[],avoid=value.avoid??[]
  return <div className="skills">
    <strong>工作偏好</strong><small>点击轮换「常规 / 擅长 / 不接手」</small>
    <div>{(Object.keys(skillNames) as Skill[]).map(key=>{
      const prefer=strengths.includes(key),excluded=avoid.includes(key)
      const Icon=prefer?Check:excluded?Ban:Minus
      const status=prefer?'擅长':excluded?'不接手':'常规'
      return <button type="button" key={key} title={status} aria-label={skillNames[key]+' · '+status}
        className={prefer?'prefer':excluded?'avoid':''}
        onClick={()=>edit({...value,strengths:prefer||excluded?strengths.filter(k=>k!==key):[...strengths,key],avoid:prefer?[...avoid,key]:avoid.filter(k=>k!==key)})}>
        <Icon size={13}/>{skillNames[key]}
      </button>
    })}</div>
  </div>
}
function ProfileLine({m}:{m:Member}){
  return <div className="skill-list">{m.strengths?.map(k=><span key={k}>{skillNames[k]}</span>)}{m.avoid?.map(k=><span className="avoid" key={k}>不接手 · {skillNames[k]}</span>)}</div>
}
function AgentInputs({value,edit,info,onlyModel=false}:{value:Member;edit:(a:Member)=>void;onlyModel?:boolean;info:Info}) {
  return <div className="agentform">
    {!onlyModel&&<label>群内名称<input value={value.name} onChange={e=>edit({...value,name:e.target.value})} maxLength={26} required/></label>}
    <label>会话引擎<select value={value.provider} onChange={e=>edit({...value,provider:e.target.value as Provider,model:'',effort:''})}>
      <option value="codex">Codex CLI</option><option value="antigravity">Antigravity CLI</option>
      {info.cli.claude&&<option value="claude">Claude Code CLI</option>}
    </select></label>
    {!onlyModel&&<label>主要分工<input value={value.role} maxLength={260} onChange={e=>edit({...value,role:e.target.value})} required/></label>}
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
  const [team,assignTeam]=useState(initial?.team||availableTeam(info.cli))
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
        if(size+f.size>12*1024*1024||all.length>=1800)throw new Error('资料上限为 12 MiB、1,800 个文件，请选择更小的目录。')
        let content
        try{content=decoder.decode(await f.arrayBuffer())}catch{skip++;continue}
        if(content.includes('\u0000')){skip++;continue}
        if(all.some(a=>a.path===path))throw new Error('文件重名 · '+path)
        all.push({path,content});size+=f.size
      }
      setFiles(all)
      if(skip)setProblem('已跳过 '+skip+' 个二进制、敏感路径或超过 384 KiB 的文件。请核对列表。')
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
    {offline?<p className="trial-caption">这是本地试配，使用示例型号。可以更换成员、模型和思考强度，查看不同类型的分工。关闭后不保存，也不请求模型。</p>:<>
    {!signed&&setup&&<div className="cli-onboarding"><div className="grow"><b>先接入一个 Agent</b><p>已装桌面应用？还需要对应的 CLI 和登录授权。</p></div><button type="button" className="primary" onClick={setup}><Settings2 size={15}/>CLI 安装与登录</button></div>}
    <label className="label">任务目标<textarea ref={text} data-focus value={goal} minLength={1} maxLength={12000} rows={4} onChange={e=>setGoal(e.target.value)} placeholder="希望团队一起完成什么？写下目标、约束和验收标准…" required/></label>
    {!from&&<div className="choices">{presets.map(([label,value])=><button key={label} type="button" onClick={()=>{setGoal(value);text.current?.focus()}}>{label}<ArrowUpRight size={12}/></button>)}</div>}
    {from&&<p className="hint">沿用「{from.title}」的 {Object.keys(from.files).length} 份文件，开启独立的成员会话。</p>}
    <label>协作室名称 <span className="optional">选填</span><input value={title} onChange={e=>setTitle(e.target.value)} maxLength={72} placeholder="留空时根据任务目标命名"/></label>
    </>}
    <div className="flex between wrap"><h3>群成员 <span className="count">{team.length}</span></h3><div className="flex team-tools">{!offline&&<RefreshModels refresh={refreshModels}/>}<button type="button" className="textbtn" disabled={team.length>=6} onClick={()=>{joining.current=true;setTeam([...team,makeMember(team,info)]);setOpen(team.length)}}><CirclePlus size={15}/>添加会话</button></div></div>
    <p className="teamhelp hint"><Crown size={14}/>Leader 先分派，小任务只交给一人执行。展开成员可设置专长。</p>
    {!offline&&<TeamShelf info={info} save={saveTeam} source={source} use={loadTeam} draft={{team,leader:'a'+(leader+1),options}}/>}
    {info.presets===undefined&&<p className="hint">服务端未提供新版成员设置。请先在主机更新合流服务端以使用模型目录和思考强度。</p>}
    {template?.engine==='live'&&!from&&<div className="reuse flex between">
      <span className="cut">{reused?'已复制分工和设置 · ':''}{template.title}</span>
      {reused?<small>新会话，未带入文件</small>:<button type="button" className="textbtn" onClick={()=>loadTeam(template)}>沿用本群分工和设置</button>}
    </div>}
    <div className="teamlist">{team.map((a,i)=><div key={a.id+'-'+i} ref={open===i?editRow:undefined} className="member-row">
      <div className="flex">
        <button type="button" className="member-line" onClick={()=>setOpen(open===i?-1:i)} aria-expanded={open===i}>
          <Avatar a={a} size={31}/><strong>{a.name}</strong>{i===leader&&<span className="lead"><Crown size={12}/>Leader</span>}
          <span className="muted cut">{a.role}</span>
          <span className="cli-chip">{providers[a.provider]}</span><ChevronDown size={15}/>
        </button>
        {team.length>2&&<IconBtn title={'移除 '+a.name} onClick={()=>{setTeam(team.filter((_,k)=>i!==k));setLeader(i===leader?0:i<leader?leader-1:leader);setOpen(-1)}}><X size={15}/></IconBtn>}
      </div>
      <ModelFields info={info} key={a.provider+revision} member={a} edit={value=>setTeam(team.map((m,j)=>j===i?value:m))}/>
      {open===i&&<>{leader!==i&&<button className="textbtn makelead" type="button" onClick={()=>{untouched.current=false;setLeader(i)}}><Crown size={14}/>设为 Leader</button>}<AgentInputs info={info} value={a} edit={value=>setTeam(team.map((m,j)=>j===i?value:m))}/></>}
    </div>)}</div>
    <Projection expanded={offline} setup={{team,leader:'a'+(leader+1),options}} info={info}/>
    {!info.sandbox&&<p className="hint host-static">这台主机仅做文件静态检查和成员复核，不执行交付的程序或测试。</p>}
    {unavailable.length>0&&(signed||!setup)&&<div className="warning"><AlertCircle size={17}/><div>请在运行任务的主机登录 {unavailable.map(p=>providers[p]).join('、')} 并重新检测。{setup&&<button className="textbtn" type="button" onClick={setup}>CLI 安装与登录</button>}</div></div>}
    {!offline&&!from&&<div className="inputfiles">
      <input ref={target} type="file" multiple hidden onChange={e=>void addFiles(e.target.files)}/>
      <input ref={n=>{folder.current=n;if(n)n.setAttribute('webkitdirectory','')}} type="file" multiple hidden onChange={e=>void addFiles(e.target.files)}/>
      <div className="flex wrap"><button type="button" className="outline" onClick={()=>target.current?.click()}><Paperclip size={15}/>添加资料</button>{native!=='Android'&&<button type="button" className="outline" onClick={()=>folder.current?.click()}><FolderOpen size={15}/>导入目录</button>}
      <span className="hint">{loading?'正在检查…':files.length?files.length+' 份资料':'仅限文本，合计 12 MiB 以内'}</span></div>
      {problem&&<div className="hint amber">{problem}</div>}
      {!!files.length&&<div className="filepick">{files.map(f=><div key={f.path} className="flex between"><span>{f.path}</span><IconBtn title={'移除 '+f.path} onClick={()=>setFiles(files.filter(x=>x!==f))}><Trash2 size={14}/></IconBtn></div>)}</div>}
    </div>}
    <details className="options" onToggle={e=>{const el=e.currentTarget;if(el.open)setTimeout(()=>el.scrollIntoView({block:'nearest'}),1)}}>
      <summary><Settings2 size={16}/>验收与运行设置<span className="muted grow">{checkNames[options.check]} · {options.maxTurns} 轮</span><ChevronRight size={16}/></summary>
      <div className="agentform">
        <label>验收方式<select value={options.check} onChange={e=>setOptions({...options,check:e.target.value as Options['check']})}>{Object.entries(checkNames).map(([k,v])=><option key={k} value={k} disabled={!info.sandbox&&k!=='static'}>{v}</option>)}</select></label>
        <label>会话策略<select value={options.sessions} onChange={e=>setOptions({...options,sessions:e.target.value as Options['sessions']})}><option value="thread">复用本群 CLI 会话</option><option value="isolated">每轮独立，仅传群上下文</option></select></label>
        {field('maxTurns','总回合上限',6,240)}{field('maxRepairs','返工上限',0,16)}
        {field('parallel','并发成员上限',1,6)}{field('timeoutSec','单轮超时（秒）',20,1800)}
        <label>派工方式<select value={options.dispatch??'auto'} onChange={e=>setOptions({...options,dispatch:e.target.value as Options['dispatch']})}>
          <option value="auto">Leader 自动判断</option><option value="single">单人实施 · 独立复核</option><option value="team">先由团队协商</option>
        </select></label>
        <label>团队协商轮数<select disabled={options.dispatch==='single'} value={options.discussionRounds} onChange={e=>setOptions({...options,discussionRounds:Number(e.target.value)})}>
          <option value="1">1 轮 · 提案和反馈</option><option value="2">2 轮 · 根据异议修订</option><option value="3">3 轮 · 重点审视风险</option>
        </select></label>
      </div>
      <label className="check"><input type="checkbox" role="switch" checked={options.askPlan} onChange={e=>setOptions({...options,askPlan:e.target.checked})}/>执行前由我确认计划</label>
      {options.dispatch==='single'?<p className="hint">本群每期只派一张实施卡。其他成员可以答疑、独立复核。未通过验收时仍会依次返工。</p>:
      options.discussionRounds>1&&<p className="hint">多轮协商只用于团队分工。每增加一轮，预计增加 {team.length} 个模型回合。</p>}
      <p className="hint">自动识别 Node.js 内置测试和 Python unittest。无测试文件时只做静态检查与交叉复核。需要强制运行测试时请选择具体语言。</p>
    </details>
    {offline?<footer><p>实际可用型号和强度由所选主机上的 CLI 提供。</p><button type="button" className="primary" onClick={onCancel}>查看协作记录</button></footer>:<footer><p>所选 CLI 将收到目标和相关材料并消耗账号额度。请勿上传密钥。</p><div className="flex">{onCancel&&<button className="outline" type="button" onClick={onCancel}>取消</button>}<button className="primary" type="submit" disabled={!goal.trim()||loading||locked||!!unavailable.length||invalid}>{locked?'正在创建…':'开始协作'}<ArrowUpRight size={16}/></button></div></footer>}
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
  return <Modal title="群成员与会话" close={close}><div className="padded">
    <p className="muted">{r.engine==='demo'?'固定脚本 · 无模型用量':r.options.sessions==='isolated'?'逐轮隔离 · 通过群聊和文件接力':'每位成员仅恢复自己在这个群里的 CLI 会话。'}</p>
    {info&&r.engine==='live'&&!readonly&&<TeamShelf info={info} save={saveTeam} draft={{team:r.team,leader:r.leader,options:reusable(r)}}/>}
    {membersByRole(r).map(m=>{
      const u=r.usage[m.id]
      const run=r.active.find(j=>j.actor===m.id)
      return <section key={m.id} className="member-card">
        <div className="flex"><Avatar a={m} size={38}/><div className="grow"><b>{m.name}</b> <span className="muted">{m.id===leaderOf(r).id?'Leader · ':''}{providers[m.provider]}</span><p>{m.role}</p></div>
        </div>
        <ProfileLine m={m}/>
        {ready&&<div className="flex wrap member-actions">
          {leaderOf(r).id!==m.id&&<button className="textbtn" onClick={()=>void mutate({op:'leader',actor:m.id,teamRev:version})}><Crown size={14}/>设为 Leader</button>}
          <button className="textbtn" onClick={()=>begin('profile',m)}>工作偏好</button>
          <button className="textbtn" onClick={()=>begin('engine',m)}>模型与思考强度</button>
        </div>}
        <div className="mini-grid">
          <span>当前状态<b>{run?roles[run.kind]:'空闲'}</b></span><span>回合<b>{u?.turns||0}</b></span>
          <span>调用耗时<b>{waitText((u?.ms||0)/1000)}</b></span><span>已上报 Token<b>{u?.received?(u.input+u.output).toLocaleString('zh-CN'):'—'}</b></span>
        </div>
        {r.engine==='live'&&<p className="muted">模型 {m.model||'跟随 CLI'} · 思考强度 {effortLabel(m.effort)}{r.options.sessions==='thread'&&r.sessions?.[m.id]?.id?' · 群内会话 '+r.sessions[m.id].id.slice(0,8):''}</p>}
        {r.latest?.[m.id]&&<p className="latest-call">最近请求 · {roles[r.latest[m.id].kind]} · {requestLabel(r.latest[m.id])}</p>}
      </section>
    })}
    {!edit&&ready&&r.team.length<6&&<button className="outline" onClick={()=>begin('add',makeMember(r.team,info))}><Plus size={15}/>添加会话</button>}
    {edit&&ready&&<div ref={panel} className="edit-area" data-unsaved={!!draft}>
      <div className="flex between wrap"><h3>{add?'新成员':edit.name+(profile?' · 工作偏好':' · 会话设置')}</h3>{!profile&&<RefreshModels refresh={refreshModels}/>}</div>
      {profile?<><label>分工<input value={edit.role} onChange={e=>setEdit({...edit,role:e.target.value})} maxLength={260}/></label><Skills value={edit} edit={setEdit}/></>:
        <><AgentInputs info={info} value={edit} edit={setEdit} onlyModel={!add}/>
        <ModelFields member={edit} info={info} edit={setEdit} key={edit.id+edit.provider}/>
        {!info.cli[edit.provider].signedIn?<p className="warning">请先登录该 CLI 并刷新模型。</p>:!add&&<p className="hint">{keep?'仅调整思考强度，从下轮开始，保留现有会话。':'下一轮开启独立会话，保留群内历史、文件和已分配任务。'}</p>}</>}
      {stale&&<div className="edit-conflict" role="alert">
        <p>群成员或任务已更新，本次编辑尚未提交。{add?(r.team.length>=6?'群成员已满。':'核对新名单后可保留填写的设置。'):'重新读取会替换当前编辑内容。'}</p>
        {(add?r.team.length<6:!!current)&&<button className="outline" onClick={refreshDraft}>{add?'按最新名单继续添加':'重新读取此成员'}</button>}
      </div>}
      <div className="flex end"><button className="outline" onClick={()=>setDraft(undefined)}>取消</button>
        <button className="primary" disabled={stale||!profile&&(!info.cli[edit.provider].signedIn||!!selectionError(edit,info.cli[edit.provider]))} onClick={()=>void saveMember()}>{profile?'保存分工':add?'加入群聊':keep?'保留会话并调整':'使用新会话'}</button>
      </div></div>}
    {r.status==='running'&&!readonly&&r.engine==='live'&&<button className="outline" onClick={()=>void mutate({op:'pause'})}>暂停并调整成员</button>}
    {r.status==='running'&&!readonly&&<p className="hint">暂停协作后，可添加成员、调整任务归属或切换引擎。</p>}
    <p className="hint">只统计 CLI 回传的输入和输出 Token，总数可能不完整。并行回合的调用耗时按成员分别计算。</p>
  </div></Modal>
}
