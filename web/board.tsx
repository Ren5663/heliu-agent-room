import {Landscape} from './appearance.tsx'
import {tr} from './i18n.ts'
import {workPath} from '../shared/assistant.ts'
import {stamp} from './format.ts'
import { useState } from 'react'
import { ArrowRight, ArrowUpRight, BadgeCheck, Check, ChevronRight, Circle, CircleCheck, CircleDashed, Clock3, Columns3, Eye, GitBranch, Info as InfoIcon, List, LoaderCircle, MessageSquareText, Paperclip, RefreshCcw, ShieldCheck, Timer, TriangleAlert } from 'lucide-react'
import { gateTitles, checkNames, testEvidence, leaderOf, membersByRole, skillNames, isTerminal, nameOf, phases, roles, unresolved, waitingForPeer } from '../shared/types.ts'
import type { Room, Card, Change } from '../shared/types.ts'
import {incomplete,localWaiting} from '../shared/journal.ts'
import { cooldown, forecast } from '../shared/progress.ts'
import {requestLabel,effortLabel} from '../shared/models.ts'
import { remainingTurns } from '../shared/routing.ts'
import { Content, IconBtn, Modal, Person, Pill, short, useTime, waitText } from './ui.tsx'
import type { Action } from './ui.tsx'
export type Preview=(c:Change)=>void

const stageNames=()=>[tr('讨论'),tr('计划'),tr('实施'),tr('验收'),tr('交付')]
function StageLine({r}:{r:Room}) {
  const current=r.gate?.type==='plan'?1:({draft:0,discuss:0,plan:1,work:2,check:3,audit:3,done:4})[r.phase]
  return <div className="stages" aria-label={tr('协作阶段')}>{stageNames().map((v,i)=>
    <div key={v} aria-current={i===current?'step':undefined} className={i<current||r.phase==='done'?'passed':i===current?'now':''}>
      <span>{i<current||r.phase==='done'?<Check size={11} strokeWidth={3}/>:i+1}</span>{v}
    </div>)}</div>
}
export function Overview({r,goal,clockSkew=0}:{r:Room;goal:()=>void;clockSkew?:number}){
  const now=useTime(3500)+clockSkew
  const est=forecast(r,now)
  const pending=r.status==='finished'&&incomplete(r)
  const delivered=r.phase==='done'||isTerminal(r)
  const elapsed=waitText(((delivered?r.finishedAt??r.updatedAt:now)-(r.cycleStartedAt??r.createdAt))/1000)
  const pausedForQuota=cooldown(r,now)
  const retry=Object.values(r.failures).filter(f=>f.retryAt>now).sort((a,b)=>a.retryAt-b.retryAt)[0]
  const notes=r.inbox?.filter(n=>n.state==='queued').length??0
  const remaining=remainingTurns(r),budget=r.options.maxTurns-r.turns
  return <section className="overview">
    <div className="overview-intro">
    <Landscape place="overview"/>
    <div className="overview-goal"><div className="headline">{pending?<span className="pill waiting">{tr('待验证 {0} 项',pending)}</span>:<Pill status={r.status}/>} {r.engine==='demo'&&<span className="demo-tag">{tr('模拟演示')}</span>}<h1 onClick={goal} title={r.title}>{r.title}</h1></div>
    <button className="goal-line" onClick={goal}><span>{short(r.goal,108)}</span><ChevronRight size={15}/></button>
    </div></div>
    <section className="progressbox">
      <div className="prog-top">
        <div className="progress-number"><span className="progressval">{est.percent}<small>%</small></span>
        <div className="proghint"><strong>{pending?tr('执行完成'):r.gate?.type==='plan'?tr('分工等你确认'):r.status==='cancelled'?tr('已取消'):r.assistant?.audit&&r.phase==='audit'?tr('负责人汇报'):phases[r.phase]}</strong><span>{tr('{0} / {1} 项完成',est.done,est.total||'—')}</span></div></div>
        <button type="button" className="estimate" title={est.basis} onClick={goal}>
          <span>{delivered?<Clock3 size={14}/>:<Timer size={14}/>}{delivered?tr('总耗时'):est.seconds!==undefined?tr('预计剩余'):tr('当前状态')}<InfoIcon size={12}/></span>
          <b>{delivered?elapsed:est.left}</b>
        </button>
      </div>
      <div className="bar" role="progressbar" aria-label={pending?tr('执行进度'):tr('总体进度')} aria-valuenow={est.percent} aria-valuetext={est.percent+'%'} aria-valuemin={0} aria-valuemax={100}><i style={{transform:'scaleX('+est.percent/100+')'}}/><span className="bar-grid" aria-hidden="true">{Array.from({length:9},(_,i)=><span key={i}/>)}</span></div>
      <StageLine r={r}/>
    </section>
    {r.engine==='live'&&remaining>budget&&r.gate?.type!=='budget'&&<p className="budget-alert"><TriangleAlert size={15}/>{tr('按当前计划，至少还需 {0} 个回合，剩余 {1} 个。用完后会暂停，等你确认是否继续。',remaining,Math.max(0,budget))}</p>}
    {r.status==='running'&&<div className="working" aria-label={tr('当前工作')}>
      {r.active.map(j=><div className="active-turn" key={j.id}><div className="now-working">
        <LoaderCircle size={14} className="spin green"/><Person r={r} id={j.actor} size={19}/>
        <span className="cut">{j.kind==='triage'&&r.phase==='done'?tr('回复追问'):roles[j.kind]} {j.task}</span>
        <small>{waitText((now-j.startedAt)/1000)}</small>
      </div>{j.request&&(j.request.effort||j.request.model)&&<span className="active-model" title={requestLabel(j.request)}>{tr('请求使用 {0} · {1}',j.request.model||tr('CLI 默认模型'),effortLabel(j.request.effort))}{j.request.adaptive&&tr(' · 自动{0}',(j.request.reason?tr('（{0}）',j.request.reason):''))}
      </span>}</div>)}
      {pausedForQuota&&<div className="now-working amber"><Clock3 size={14}/><span>{pausedForQuota}</span></div>}
      {retry&&!pausedForQuota&&<div className="now-working amber"><RefreshCcw size={14}/>{tr('{0} 后重试',waitText((retry.retryAt-now)/1000))}</div>}
      {!r.active.length&&!retry&&!pausedForQuota&&<div className="now-working"><Clock3 size={14}/>{tr('等待分配下个回合')}</div>}
      {notes>0&&!r.active.some(j=>j.kind==='triage')&&<span className="hint">{tr('有 {0} 条新消息。当前回合结束后，负责人会先处理。',notes)}</span>}
    </div>}
  </section>
}
function cardPhase(r:Room,c:Card){
  if(c.state==='done')return 'done'
  if(!isTerminal(r)){
    if(r.holds?.some(h=>h.task===c.id)||r.status==='waiting'&&r.gate?.task===c.id)return 'held'
    if(localWaiting(r,c.id))return 'blocked'
  }
  if(c.state==='review')return 'review'
  if(c.escalation)return 'mediate'
  if(waitingForPeer(r,c))return 'question'
  if(r.active.some(a=>a.task===c.id))return 'doing'
  if(unresolved(r,c).length>0)return 'blocked'
  if(c.rounds>0)return 'redo'
  return 'todo'
}
const names={get held(){return tr('等你决定')},get done(){return tr('已完成')},get doing(){return tr('执行中')},get mediate(){return tr('负责人协调中')},get review(){return tr('复核中')},get question(){return tr('待答复')},get blocked(){return tr('等待前置任务')},get redo(){return tr('待修改')},get todo(){return tr('待开始')}}
function CardStatus({r,c}:{r:Room;c:Card}) {
  const status=cardPhase(r,c)
  const Icon={held:TriangleAlert,done:CircleCheck,review:Eye,doing:LoaderCircle,mediate:MessageSquareText,blocked:CircleDashed,redo:RefreshCcw,question:MessageSquareText,todo:Circle}[status]
  return <span className={'card-status '+status}><Icon size={15} className={status==='doing'?'spin':''}/>{names[status]}</span>
}
function Task({r,c,open,compact=false}:{r:Room;c:Card;open:()=>void;compact?:boolean}){
  return <button onClick={open} data-phase={cardPhase(r,c)} className={'task '+(compact?'compact':'')} title={tr('打开 {0} {1}',c.id,c.title)}>
    <div className="row-top"><span className="card-id">{c.id}</span><strong>{c.title}</strong><div className="grow"/><CardStatus r={r} c={c}/>{!compact&&<ChevronRight size={15} className="arrow"/>}</div>
    {!compact&&<div className="taskbody">{short(c.brief,85)}</div>}
    <div className="task-meta"><span className="owner-label">{tr('执行')}</span><Person r={r} id={c.owner}/><ArrowRight size={13}/><Person r={r} id={c.reviewer}/>{!nameOf(r,c.reviewer).endsWith(tr('复核'))&&<span className="review-label">{tr('复核')}</span>}
      <div className="grow"/>
      {!!c.rounds&&<span className="with-icon amber"><RefreshCcw size={13}/>{c.rounds}</span>}
      {!compact&&c.deps.length>0&&<span className="with-icon"><GitBranch size={13}/>{c.deps.join(' · ')}</span>}
      {!compact&&c.changes.length>0&&<span className="with-icon"><Paperclip size={13}/>{c.changes.length}</span>}
    </div>
  </button>
}
export function Board({r,open,files,goal}:{r:Room;open:(id:string)=>void;files:()=>void;goal:()=>void}){
  const [kind,change]=useState<'list'|'columns'|'graph'>('list')
  const check=r.checks.at(-1)
  const columns=[{name:tr('待开始'),is:['todo','blocked','redo']},{name:tr('进行中'),is:['doing','held','question','mediate']},{name:tr('复核中'),is:['review']},{name:tr('已完成'),is:['done']}]
  const layers:Card[][]=[]
  const known=new Set<string>()
  while(known.size<r.cards.length) {
    const row=r.cards.filter(c=>!known.has(c.id)&&c.deps.every(i=>known.has(i)))
    if(!row.length)break
    row.forEach(t=>known.add(t.id))
    layers.push(row)
  }
  if(!r.cards.length)return <section className="planning">
    <div className="flex between"><h3>{tr('讨论计划{0}',r.options.discussionRounds>1?tr(' · 第 {0} 轮',((r.previousProposals?.length??0)+1)):'')}</h3><span className="muted">{tr('{0} / {1} 个智能体已发言',r.draft?Object.keys(r.advice).length+1:0,r.team.length)}</span></div>
    {membersByRole(r).map((a,i)=><div className="planrow" key={a.id}>
      <div className="flex between"><Person r={r} id={a.id} size={26}/><span>{i?tr('补充建议'):tr('负责人先回应')}</span></div>
      <Content text={(i?r.advice[a.id]:r.draft)||(r.active.some(j=>j.actor===a.id)?tr('正在整理意见…'):tr('等待讨论'))} max={200} small/>
    </div>)}
    <p className="hint">{tr('智能体讨论后，这里会自动列出任务和先后顺序。')}</p>
  </section>
  return <div className="board">
    <div className="tools flex between">
      <button className="textbtn" onClick={goal}>{tr('分工计划 ')}<span className="count">{r.cards.length}</span><ChevronRight size={13}/></button>
      <div className="segment">
        <IconBtn title={tr('列表视图')} active={kind==='list'} onClick={()=>change('list')}><List size={15}/></IconBtn>
        <IconBtn title={tr('分栏看板')} active={kind==='columns'} onClick={()=>change('columns')}><Columns3 size={15}/></IconBtn>
        <IconBtn title={tr('任务依赖图')} active={kind==='graph'} onClick={()=>change('graph')}><GitBranch size={15}/></IconBtn>
      </div>
    </div>
    {kind==='list'&&<div className="tasks">{r.cards.map(c=><Task key={c.id} r={r} c={c} open={()=>open(c.id)}/>)}</div>}
    {kind==='columns'&&<div className="kanban">{columns.map(l=>{
      const cs=r.cards.filter(t=>l.is.includes(cardPhase(r,t)))
      return <section key={l.name}><header>{l.name}<b>{cs.length}</b></header>{cs.map(c=><Task key={c.id} r={r} c={c} open={()=>open(c.id)} compact/>)}
        {!cs.length&&<p className="none">{tr('暂无任务')}</p>}</section>
    })}</div>}
    {kind==='graph'&&<div className="graph">{layers.map((layer,i)=><div key={i} className="layer">
      <span className="tier">{tr('第 {0} 层',i+1)}</span><div>{layer.map(c=><button key={c.id} onClick={()=>open(c.id)}>
        <span className="card-id">{c.id}</span><b>{c.title}</b>
        <CardStatus r={r} c={c}/><small>{c.deps.length?tr('依赖 {0}',c.deps.join(tr('、'))):tr('可独立执行')}</small></button>)}</div>
    </div>)}</div>}
    {check&&<button className={'checkstrip '+(!check.passed?'fail':'')} onClick={files}>
      {check.passed?<ShieldCheck size={22}/>:<TriangleAlert size={20}/>}<div><b>{check.name} {check.passed?tr('已通过'):tr('未通过')}</b>
      <small>{tr('文件版本 {0} · {1}',check.revision,testEvidence(check))}</small></div>
      <div className="grow"/><span>{r.status==='finished'?tr('查看交付物'):tr('验收日志')}</span><ArrowUpRight size={16}/>
    </button>}
  </div>
}
export function CardDetail({r,c,close,action,preview,readonly}:{r:Room;c:Card;close:()=>void;action:Action;preview:Preview;readonly:boolean}){
  const [owner,pick]=useState(c.owner)
  return <Modal close={close} title={c.id+' · '+c.title} drawer><div className="padded details">
    <div className="flex between"><CardStatus r={r} c={c}/><span className="muted">{tr('{0} 次提交 · {1} 次修改',c.attempts,c.rounds)}</span></div>
    <div className="assignment"><div><small>{tr('执行人')}</small><Person r={r} id={c.owner} size={25}/></div><ArrowRight size={18}/><div><small>{tr('独立复核')}</small><Person r={r} id={c.reviewer} size={25}/></div></div>
    {!readonly&&c.state==='todo'&&['waiting','paused'].includes(r.status)&&!waitingForPeer(r,c)&&<div className="flex"><select value={owner} aria-label={tr('新执行人')} onChange={e=>pick(e.target.value)}>{r.team.map(m=><option key={m.id} value={m.id} disabled={m.avoid?.includes(c.category??'other')}>{m.name}{m.avoid?.includes(c.category??'other')?tr(' · 不接手'):''}</option>)}</select><button className="outline" disabled={owner===c.owner} onClick={()=>void action({op:'assign',task:c.id,to:owner})}>{tr('转交任务')}</button></div>}
    {c.reason&&<div className="owner-reason"><small>{tr('{0} · 分工理由',skillNames[c.category??'other'])}</small><Content text={c.reason} small/>
      {!!c.serialized?.length&&<p>{tr('涉及相同文件，将在 {0} 之后执行。',c.serialized.join(tr('、')))}</p>}</div>}
    {c.escalation&&<p className="amber">{tr('{0} 正等负责人协调。',c.escalation)}</p>}
    {c.guidance&&<div className="owner-reason"><small>{tr('负责人协调 · {0} → {1}',nameOf(r,c.guidance.by),c.guidance.action==='block'?tr('我'):nameOf(r,c.guidance.owner))}</small>
      <p>{c.guidance.reason}</p><Content text={c.guidance.message} small/></div>}
    <h3>{tr('任务说明')}</h3><Content text={c.brief}/>
    <h3>{tr('验收标准')}</h3><Content text={c.acceptance}/>
    <div className="detail-grid"><b>{tr('前置任务')}</b><span>{c.deps.join(tr('、'))||tr('无')}</span><b>{tr('允许修改的文件')}</b><span>{c.paths.join(tr('、'))}</span></div>
    {!!c.changes.length&&<><h3>{c.state==='done'?tr('已合入的文件'):tr('待确认的变更')}</h3>{c.changes.map(p=><button key={p.path} className="fileline" onClick={()=>preview(p)}>{p.path}<ChevronRight size={16}/></button>)}</>}
    {c.submission&&<><h3>{tr('提交说明')}</h3><Content text={c.submission}/></>}
    {c.feedback&&<><h3>{tr('退回记录')}</h3><Content text={c.feedback}/></>}
    {c.verdict&&<div className="verdict"><h3><BadgeCheck size={16}/>{tr('{0} 的复核结论',nameOf(r,c.reviewer))}</h3><Content text={c.verdict}/></div>}
    {r.questions.filter(q=>q.task===c.id).map(q=><div key={q.id}><h3>{tr('{0} 提问',nameOf(r,q.from))}</h3><Content text={q.body}/><h3>{tr('{0} 答复',nameOf(r,q.to))}</h3><Content text={q.answer||tr('等待答复')}/></div>)}
  </div></Modal>
}
export function GoalDetail({r,close}:{r:Room;close:()=>void}){
  const est=forecast(r,Date.now())
  return <Modal close={close} title={tr('目标与计划')} wide><div className="padded details">
    <h3>{tr('任务目标')}</h3><Content text={r.goal}/>
    {r.assistant&&<>
      <div className="detail-grid"><b>{tr('项目')}</b><span>{r.assistant.space.name}</span>
        <b>{tr('工作目录')}</b><span><code>{workPath(r.assistant.space,r.id)}</code><small>{tr('相对于主机上的合流数据目录')}</small></span>
        {r.assistant.report?.directory&&<><b>{tr('交付目录')}</b><span><code>{r.assistant.report.directory}</code>
          <small>{tr('可以在主机上查看这份副本。修改副本不会影响协作空间里的文件。')}</small></span></>}</div>
      {r.assistant.reason&&<Content text={r.assistant.reason} small/>}
      {r.assistant.report&&<><h3>{tr('负责人汇报')}</h3><Content text={r.assistant.report.message}/></>}
    </>}
    {r.notices.map((t,i)=><Content key={i} text={tr('补充 · {0}',t)}/>)}
    {r.plan&&<><h3>{tr('分工与考虑')}</h3><Content text={r.plan}/></>}
    {r.previousProposals?.map((p,i)=><details key={i}><summary>{tr('第 {0} 轮讨论',i+1)}</summary><Content text={p.draft} small/>
      {Object.entries(p.advice).map(([a,text])=><Content key={a} text={nameOf(r,a)+' · '+text} small/>)}</details>)}
    <div className="detail-grid"><b>{tr('负责人')}</b><span>{leaderOf(r).name}</span><b>{tr('协作方式')}</b><span>{r.routing==='single'||r.options.dispatch==='single'?tr('一个智能体执行，另一个独立复核'):r.routing==='team'||r.options.dispatch==='team'||r.cards.length?tr('先一起讨论，再分工执行'):tr('等负责人评估')}</span></div>
    <h3>{tr('进度估算')}</h3><Content text={est.basis}/>
    <div className="detail-grid"><b>{tr('验收方式')}</b><span>{checkNames[r.options.check]}</span><b>{tr('回合上限')}</b><span>{r.turns} / {r.options.maxTurns}</span>
    <b>{tr('修改次数上限')}</b><span>{tr('单项任务和整体验收各允许修改 {0} 次',r.options.maxRepairs)}</span><b>{tr('单个回合超时')}</b><span>{tr('{0} 秒',r.options.timeoutSec)}</span>
    <b>{tr('同时执行的任务上限')}</b><span>{r.options.parallel}</span><b>{tr('输入资料')}</b><span>{r.source}</span>
    <b>{tr('创建时间')}</b><span>{stamp(r.createdAt)}</span>
    <b>{tr('当前回合')}</b><span>{r.active.map(a=>roles[a.kind]+' · '+nameOf(r,a.actor)).join(' / ')||'—'}</span></div>
  </div></Modal>
}
export function GateBox({r,action,readonly,locked,members}:{r:Room;action:Action;readonly:boolean;locked:boolean;members:()=>void}) {
  const [answer,setAnswer]=useState('')
  const g=r.gate
  const [more,increase]=useState(g?.type==='repair'?2:16)
  if(!g)return null
  const title=gateTitles[g.type]
  const btn={plan:tr('确认计划'),error:tr('重试'),decision:tr('答复并继续'),recovery:tr('确认已停止，继续'),budget:tr('追加 {0} 个回合',more),repair:tr('再允许修改 {0} 次',more)}[g.type]
  return <div className="gate" tabIndex={-1} role="region" aria-label={title}><h3><TriangleAlert size={16}/>{title}{g.type==='error'&&g.actor&&g.actor!=='system'&&' · '+nameOf(r,g.actor)}</h3><Content text={g.reason} max={250} small/>
    {!readonly&&<form onSubmit={async e=>{e.preventDefault();if(await action({op:'resolve',gate:g.id,body:answer,more:g.type==='budget'||g.type==='repair'?more:undefined}))setAnswer('')}}>
      <textarea value={answer} placeholder={g.type==='decision'?tr('请输入答复'):tr('附加说明（选填）')} aria-label={g.type==='decision'?tr('你的答复'):tr('附加说明（选填）')} onChange={e=>setAnswer(e.target.value)} maxLength={4000} rows={2}/>
      <div className="flex end wrap">
        {g.type==='error'&&r.engine==='live'&&<button type="button" className="textbtn" disabled={locked} onClick={members}>{tr('检查智能体和模型')}</button>}
        {(g.type==='budget'||g.type==='repair')&&<label className="gate-increase">
          {g.type==='budget'?tr('追加回合'):tr('增加修改次数')}
          <select value={more} onChange={e=>increase(Number(e.target.value))}>
            {(g.type==='budget'?[1,2,4,8,16,32,64,120]:[1,2,3,4,6,10]).map(n=><option key={n} value={n}>{n}</option>)}
          </select></label>}
        <button className="primary" disabled={locked||(!answer.trim()&&g.type==='decision')}>{btn}<ArrowRight size={15}/></button></div>
    </form>}
  </div>
}
