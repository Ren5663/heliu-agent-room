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

const stageNames=['讨论','计划','实施','验收','交付']
function StageLine({r}:{r:Room}) {
  const current=r.gate?.type==='plan'?1:({draft:0,discuss:0,plan:1,work:2,check:3,audit:3,done:4})[r.phase]
  return <div className="stages" aria-label="协作阶段">{stageNames.map((v,i)=>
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
    <div className="headline">{pending?<span className="pill waiting">待验证 {pending} 项</span>:<Pill status={r.status}/>} {r.engine==='demo'&&<span className="demo-tag">模拟演示</span>}<h1 onClick={goal} title={r.title}>{r.title}</h1></div>
    <button className="goal-line" onClick={goal}><span>{short(r.goal,108)}</span><ChevronRight size={15}/></button>
    <section className="progressbox">
      <div className="prog-top">
        <div className="progress-number"><span className="progressval">{est.percent}<small>%</small></span>
        <div className="proghint"><strong>{pending?'实施已完成':r.gate?.type==='plan'?'待确认分工':r.status==='cancelled'?'已取消':r.assistant?.audit&&r.phase==='audit'?'Leader 汇报':phases[r.phase]}</strong><span>{est.done} / {est.total||'—'} 项完成</span></div></div>
        <button type="button" className="estimate" title={est.basis} onClick={goal}>
          <span>{delivered?<Clock3 size={14}/>:<Timer size={14}/>}{delivered?'总耗时':est.seconds!==undefined?'预计剩余':'当前状态'}<InfoIcon size={12}/></span>
          <b>{delivered?elapsed:est.left}</b>
        </button>
      </div>
      <div className="bar" role="progressbar" aria-label={pending?'实施进度':'总体进度'} aria-valuenow={est.percent} aria-valuetext={est.percent+'%'} aria-valuemin={0} aria-valuemax={100}><i style={{width:est.percent+'%'}}/></div>
      <StageLine r={r}/>
    </section>
    {r.engine==='live'&&remaining>budget&&r.gate?.type!=='budget'&&<p className="budget-alert"><TriangleAlert size={15}/>当前计划至少还需 {remaining} 个新回合，剩余 {Math.max(0,budget)} 轮。用尽时会暂停等你确认。</p>}
    {r.status==='running'&&<div className="working" aria-label="当前工作">
      {r.active.map(j=><div className="active-turn" key={j.id}><div className="now-working">
        <LoaderCircle size={14} className="spin green"/><Person r={r} id={j.actor} size={19}/>
        <span className="cut">{j.kind==='triage'&&r.phase==='done'?'回复追问':roles[j.kind]} {j.task}</span>
        <small>{waitText((now-j.startedAt)/1000)}</small>
      </div>{j.request&&(j.request.effort||j.request.model)&&<span className="active-model" title={requestLabel(j.request)}>
        请求 {j.request.model||'CLI 默认模型'} · {effortLabel(j.request.effort)}{j.request.adaptive&&' · 自动'+(j.request.reason?'（'+j.request.reason+'）':'')}
      </span>}</div>)}
      {pausedForQuota&&<div className="now-working amber"><Clock3 size={14}/><span>{pausedForQuota}</span></div>}
      {retry&&!pausedForQuota&&<div className="now-working amber"><RefreshCcw size={14}/>下次重试还需 {waitText((retry.retryAt-now)/1000)}</div>}
      {!r.active.length&&!retry&&!pausedForQuota&&<div className="now-working"><Clock3 size={14}/>等待分派下一回合</div>}
      {notes>0&&!r.active.some(j=>j.kind==='triage')&&<span className="hint">有 {notes} 条新消息，当前回合结束后由 Leader 先处理</span>}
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
const names={held:'待决定',done:'已完成',doing:'执行中',mediate:'Leader 协调',review:'复核中',question:'待答复',blocked:'等前置',redo:'待返工',todo:'待开始'}
function CardStatus({r,c}:{r:Room;c:Card}) {
  const status=cardPhase(r,c)
  const Icon={held:TriangleAlert,done:CircleCheck,review:Eye,doing:LoaderCircle,mediate:MessageSquareText,blocked:CircleDashed,redo:RefreshCcw,question:MessageSquareText,todo:Circle}[status]
  return <span className={'card-status '+status}><Icon size={15} className={status==='doing'?'spin':''}/>{names[status]}</span>
}
function Task({r,c,open,compact=false}:{r:Room;c:Card;open:()=>void;compact?:boolean}){
  return <button onClick={open} data-phase={cardPhase(r,c)} className={'task '+(compact?'compact':'')} title={'打开 '+c.id+' '+c.title}>
    <div className="row-top"><span className="card-id">{c.id}</span><strong>{c.title}</strong><div className="grow"/><CardStatus r={r} c={c}/>{!compact&&<ChevronRight size={15} className="arrow"/>}</div>
    {!compact&&<div className="taskbody">{short(c.brief,85)}</div>}
    <div className="task-meta"><span className="owner-label">执行</span><Person r={r} id={c.owner}/><ArrowRight size={13}/><Person r={r} id={c.reviewer}/>{!nameOf(r,c.reviewer).endsWith('复核')&&<span className="review-label">复核</span>}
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
  const columns=[{name:'待开始',is:['todo','blocked','redo']},{name:'进行中',is:['doing','held','question','mediate']},{name:'复核中',is:['review']},{name:'已完成',is:['done']}]
  const layers:Card[][]=[]
  const known=new Set<string>()
  while(known.size<r.cards.length) {
    const row=r.cards.filter(c=>!known.has(c.id)&&c.deps.every(i=>known.has(i)))
    if(!row.length)break
    row.forEach(t=>known.add(t.id))
    layers.push(row)
  }
  if(!r.cards.length)return <section className="planning">
    <div className="flex between"><h3>协商计划{r.options.discussionRounds>1?' · 第 '+((r.previousProposals?.length??0)+1)+' 轮':''}</h3><span className="muted">{r.draft?Object.keys(r.advice).length+1:0} / {r.team.length} 人已发言</span></div>
    {membersByRole(r).map((a,i)=><div className="planrow" key={a.id}>
      <div className="flex between"><Person r={r} id={a.id} size={26}/><span>{i?'补充建议':'Leader 先回应'}</span></div>
      <Content text={(i?r.advice[a.id]:r.draft)||(r.active.some(j=>j.actor===a.id)?'正在整理意见…':'等待讨论')} max={200} small/>
    </div>)}
    <p className="hint">成员讨论后将自动生成任务卡和依赖关系。</p>
  </section>
  return <div className="board">
    <div className="tools flex between">
      <button className="textbtn" onClick={goal}>分工计划 <span className="count">{r.cards.length}</span><ChevronRight size={13}/></button>
      <div className="segment">
        <IconBtn title="列表视图" active={kind==='list'} onClick={()=>change('list')}><List size={15}/></IconBtn>
        <IconBtn title="分栏看板" active={kind==='columns'} onClick={()=>change('columns')}><Columns3 size={15}/></IconBtn>
        <IconBtn title="任务依赖图" active={kind==='graph'} onClick={()=>change('graph')}><GitBranch size={15}/></IconBtn>
      </div>
    </div>
    {kind==='list'&&<div className="tasks">{r.cards.map(c=><Task key={c.id} r={r} c={c} open={()=>open(c.id)}/>)}</div>}
    {kind==='columns'&&<div className="kanban">{columns.map(l=>{
      const cs=r.cards.filter(t=>l.is.includes(cardPhase(r,t)))
      return <section key={l.name}><header>{l.name}<b>{cs.length}</b></header>{cs.map(c=><Task key={c.id} r={r} c={c} open={()=>open(c.id)} compact/>)}
        {!cs.length&&<p className="none">暂无任务</p>}</section>
    })}</div>}
    {kind==='graph'&&<div className="graph">{layers.map((layer,i)=><div key={i} className="layer">
      <span className="tier">第 {i+1} 层</span><div>{layer.map(c=><button key={c.id} onClick={()=>open(c.id)}>
        <span className="card-id">{c.id}</span><b>{c.title}</b>
        <CardStatus r={r} c={c}/><small>{c.deps.length?'依赖 '+c.deps.join('、'):'可独立执行'}</small></button>)}</div>
    </div>)}</div>}
    {check&&<button className={'checkstrip '+(!check.passed?'fail':'')} onClick={files}>
      {check.passed?<ShieldCheck size={22}/>:<TriangleAlert size={20}/>}<div><b>{check.name} {check.passed?'已通过':'未通过'}</b>
      <small>文件版本 {check.revision} · {testEvidence(check)}</small></div>
      <div className="grow"/><span>{r.status==='finished'?'查看交付物':'验收日志'}</span><ArrowUpRight size={16}/>
    </button>}
  </div>
}
export function CardDetail({r,c,close,action,preview,readonly}:{r:Room;c:Card;close:()=>void;action:Action;preview:Preview;readonly:boolean}){
  const [owner,pick]=useState(c.owner)
  return <Modal close={close} title={c.id+' · '+c.title} drawer><div className="padded details">
    <div className="flex between"><CardStatus r={r} c={c}/><span className="muted">{c.attempts} 次提交 · {c.rounds} 次返工</span></div>
    <div className="assignment"><div><small>负责人</small><Person r={r} id={c.owner} size={25}/></div><ArrowRight size={18}/><div><small>独立复核</small><Person r={r} id={c.reviewer} size={25}/></div></div>
    {!readonly&&c.state==='todo'&&['waiting','paused'].includes(r.status)&&!waitingForPeer(r,c)&&<div className="flex"><select value={owner} aria-label="新负责人" onChange={e=>pick(e.target.value)}>{r.team.map(m=><option key={m.id} value={m.id} disabled={m.avoid?.includes(c.category??'other')}>{m.name}{m.avoid?.includes(c.category??'other')?' · 不接手':''}</option>)}</select><button className="outline" disabled={owner===c.owner} onClick={()=>void action({op:'assign',task:c.id,to:owner})}>转交任务</button></div>}
    {c.reason&&<div className="owner-reason"><small>{skillNames[c.category??'other']} · 分派依据</small><Content text={c.reason} small/>
      {!!c.serialized?.length&&<p>文件范围有交集，排在 {c.serialized.join('、')} 之后执行。</p>}</div>}
    {c.escalation&&<p className="amber">{c.escalation} 等待 Leader 协调。</p>}
    {c.guidance&&<div className="owner-reason"><small>Leader 协调 · {nameOf(r,c.guidance.by)} → {c.guidance.action==='block'?'我':nameOf(r,c.guidance.owner)}</small>
      <p>{c.guidance.reason}</p><Content text={c.guidance.message} small/></div>}
    <h3>任务说明</h3><Content text={c.brief}/>
    <h3>验收标准</h3><Content text={c.acceptance}/>
    <div className="detail-grid"><b>前置任务</b><span>{c.deps.join('、')||'无'}</span><b>可写范围</b><span>{c.paths.join('、')}</span></div>
    {!!c.changes.length&&<><h3>{c.state==='done'?'已合入的文件':'候选变更'}</h3>{c.changes.map(p=><button key={p.path} className="fileline" onClick={()=>preview(p)}>{p.path}<ChevronRight size={16}/></button>)}</>}
    {c.submission&&<><h3>提交说明</h3><Content text={c.submission}/></>}
    {c.feedback&&<><h3>曾经退回</h3><Content text={c.feedback}/></>}
    {c.verdict&&<div className="verdict"><h3><BadgeCheck size={16}/>{nameOf(r,c.reviewer)} 的复核结论</h3><Content text={c.verdict}/></div>}
    {r.questions.filter(q=>q.task===c.id).map(q=><div key={q.id}><h3>{nameOf(r,q.from)} 提问</h3><Content text={q.body}/><h3>{nameOf(r,q.to)} 答复</h3><Content text={q.answer||'等待回答'}/></div>)}
  </div></Modal>
}
export function GoalDetail({r,close}:{r:Room;close:()=>void}){
  const est=forecast(r,Date.now())
  return <Modal close={close} title="目标与计划" wide><div className="padded details">
    <h3>任务目标</h3><Content text={r.goal}/>
    {r.assistant&&<>
      <div className="detail-grid"><b>工作空间</b><span>{r.assistant.space.name}</span>
        <b>工作目录</b><span><code>{workPath(r.assistant.space,r.id)}</code><small>相对于主机的合流数据目录</small></span>
        {r.assistant.report?.directory&&<><b>交付子目录</b><span><code>{r.assistant.report.directory}</code>
          <small>此副本可在主机上查看。修改副本不会改变群里的文件。</small></span></>}</div>
      {r.assistant.reason&&<Content text={r.assistant.reason} small/>}
      {r.assistant.report&&<><h3>Leader 汇报</h3><Content text={r.assistant.report.message}/></>}
    </>}
    {r.notices.map((t,i)=><Content key={i} text={'补充 · '+t}/>)}
    {r.plan&&<><h3>分工与取舍</h3><Content text={r.plan}/></>}
    {r.previousProposals?.map((p,i)=><details key={i}><summary>第 {i+1} 轮协商</summary><Content text={p.draft} small/>
      {Object.entries(p.advice).map(([a,text])=><Content key={a} text={nameOf(r,a)+' · '+text} small/>)}</details>)}
    <div className="detail-grid"><b>Leader</b><span>{leaderOf(r).name}</span><b>协作方式</b><span>{r.routing==='single'||r.options.dispatch==='single'?'一人实施，另一人独立复核':r.routing==='team'||r.options.dispatch==='team'||r.cards.length?'集体讨论，分卡执行':'等待 Leader 判断'}</span></div>
    <h3>进度估计</h3><Content text={est.basis}/>
    <div className="detail-grid"><b>验收方式</b><span>{checkNames[r.options.check]}</span><b>回合预算</b><span>{r.turns} / {r.options.maxTurns}</span>
    <b>返工限制</b><span>每卡及总体验收各 {r.options.maxRepairs} 次</span><b>单轮超时</b><span>{r.options.timeoutSec} 秒</span>
    <b>并发上限</b><span>{r.options.parallel}</span><b>输入资料</b><span>{r.source}</span>
    <b>创建时间</b><span>{stamp(r.createdAt)}</span>
    <b>当前回合</b><span>{r.active.map(a=>roles[a.kind]+' · '+nameOf(r,a.actor)).join(' / ')||'—'}</span></div>
  </div></Modal>
}
export function GateBox({r,action,readonly,locked,members}:{r:Room;action:Action;readonly:boolean;locked:boolean;members:()=>void}) {
  const [answer,setAnswer]=useState('')
  const g=r.gate
  const [more,increase]=useState(g?.type==='repair'?2:16)
  if(!g)return null
  const title=gateTitles[g.type]
  const btn={plan:'通过计划',error:'重试',decision:'答复并继续',recovery:'确认已停止，继续',budget:'追加 '+more+' 轮',repair:'追加 '+more+' 次返工'}[g.type]
  return <div className="gate" tabIndex={-1} role="region" aria-label={title}><h3><TriangleAlert size={16}/>{title}{g.type==='error'&&g.actor&&g.actor!=='system'&&' · '+nameOf(r,g.actor)}</h3><Content text={g.reason} max={250} small/>
    {!readonly&&<form onSubmit={async e=>{e.preventDefault();if(await action({op:'resolve',gate:g.id,body:answer,more:g.type==='budget'||g.type==='repair'?more:undefined}))setAnswer('')}}>
      <textarea value={answer} placeholder={g.type==='decision'?'请输入答复':'附加说明（选填）'} aria-label="决策答复" onChange={e=>setAnswer(e.target.value)} maxLength={4000} rows={2}/>
      <div className="flex end wrap">
        {g.type==='error'&&r.engine==='live'&&<button type="button" className="textbtn" disabled={locked} onClick={members}>检查成员与模型</button>}
        {(g.type==='budget'||g.type==='repair')&&<label className="gate-increase">
          {g.type==='budget'?'追加回合':'追加返工'}
          <select value={more} onChange={e=>increase(Number(e.target.value))}>
            {(g.type==='budget'?[1,2,4,8,16,32,64,120]:[1,2,3,4,6,10]).map(n=><option key={n} value={n}>{n}</option>)}
          </select></label>}
        <button className="primary" disabled={locked||(!answer.trim()&&g.type==='decision')}>{btn}<ArrowRight size={15}/></button></div>
    </form>}
  </div>
}
