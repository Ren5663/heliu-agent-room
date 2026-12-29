import {protectedPath,protect,stopConflicts,userConstraints} from './boundaries.ts'
import {proposeRule} from './rules.ts'
import {finishReceipt,beginReceipt,hold,installCriteria,localAnswer,markGate,queueReceipt,resetJournal,reviseSpec,stopReceipts,handoff} from './journal.ts'
import {localWaiting} from '../shared/journal.ts'
import { plainMessage, unresolved, waitingForPeer, nameOf, isTerminal, roles, leaderOf, membersByRole } from '../shared/types.ts'
import type { Card, Room, Job, Gate, Question, PlanItem, Run, Manifest, CheckResult } from '../shared/types.ts'
import type {Assignment} from '../shared/assistant.ts'
import {materialize,prepareDirectory} from './workspace.ts'
import {roomPost} from './conversation.ts'
import type { Store, Tx } from './store.ts'
import { uid, validatePlan, obj, str, oneOf, insist, manifestGuard, safeContent, safePath, limits, setup, member, num, inputs } from './validate.ts'
import { redact } from './process.ts'
import { afterDelivery, following, manageQueue } from './queue.ts'
import { rememberReads } from './material.ts'
import { effortLabel } from '../shared/models.ts'
import { reviewer } from '../shared/routing.ts'

export function create(store:Store,raw:unknown,assistant?:Assignment):Room {
  const {files,fork,...data}=setup(raw)
  const now=Date.now()
  const room:Room={...data,...(assistant?{assistant}:{}),id:uid(),source:'空白项目',createdAt:now,cycleStartedAt:now,updatedAt:now,rev:0,cycle:1,
    status:'running',phase:'draft',archived:false,draft:'',advice:{},plan:'',cards:[],questions:[],
    notices:[],active:[],failures:{},checks:[],repairs:0,turns:0,usage:{},
    sessions:{},original:{},files:{},inbox:[],fileRevision:0,conclusion:'',queue:[],
    initialLimits:{maxTurns:data.options.maxTurns,maxRepairs:data.options.maxRepairs}}
  if(assistant?.requirements){room.requirements=assistant.requirements;delete assistant.requirements}
  return store.update(room.id,tx=>{
    if(fork) {
      const prev=store.get(fork)
      insist(prev.engine===room.engine,'不能把模拟房间作为实际工作的基线')
      room.source='沿用 · '+prev.title
      for(const [p,v] of Object.entries(prev.files))room.files[p]=store.put(room.id,store.read(prev.id,v))
    } else if(files.length) {
      room.source=files.length+' 份输入文件'
      for(const file of files)room.files[file.path]=store.put(room.id,file.content)
    }
    manifestGuard(room.files,h=>store.size(h))
    room.original={...room.files}
    if(assistant)prepareDirectory(store,room)
    tx.note({actor:'user',kind:'goal',body:room.goal})
    userConstraints(tx,room.goal,false)
    if(assistant)proposeRule(store,room,room.goal)
    if(assistant)tx.note({actor:'assistant',kind:'handoff',to:leaderOf(room).id,body:'工作空间「'+assistant.space.name+'」已就绪，请先评估任务并负责分工，验收后向我汇报。'})
    tx.system(room.engine==='demo'?'此房间采用固定演示脚本，未调用模型。':'成员已加入。由 Leader '+leaderOf(room).name+' 先判断范围，再分配工作。')
  },room)
}
export function chooseReviewer(r:Room,owner:string,category?:PlanItem['category']) {
  return reviewer(r.team,owner,category,r.cards).id
}
export function buildCard(r:Room,t:PlanItem):Card {
  return {...t,reviewer:chooseReviewer(r,t.owner,t.category),state:'todo',rounds:0,attempts:0,exchanges:0,context:[],feedback:'',submission:'',verdict:'',changes:[]}
}
export function gate(tx:Tx,details:Omit<Gate,'id'>) {
  const r=tx.room
  r.gate={id:uid(),at:Date.now(),...details}
  r.status='waiting'
  r.active=[]
  tx.note({kind:'decision',body:details.reason,actor:'system',task:details.task,link:r.gate.id})
}
function jobs(r:Room):Job[] {
  const list:Job[]=[]
  const lead=leaderOf(r).id
  const inbox=r.inbox?.find(m=>m.state==='queued')
  if(inbox)return r.active.length?[]:[{kind:'triage',actor:lead,key:'triage:'+inbox.id,supplement:inbox.id}]
  // A replan may retain unanswered user questions. Even these wait until the
  // leader has spoken about the new scope. This also fences inspection/retries.
  if(r.phase==='draft')return [{key:'draft',kind:'draft',actor:lead}]
  // Never change ownership while work from the old assignment is in flight.
  const stalled=r.phase==='work'&&r.cards.find(t=>t.escalation&&t.state==='todo'&&!localWaiting(r,t.id))
  if(stalled)return r.active.length?[]:[{kind:'mediate',key:'mediate:'+stalled.id,actor:lead,task:stalled.id}]
  for(const q of r.questions) if(!q.answer)list.push({kind:'answer',actor:q.to,key:'answer:'+q.id,task:q.task,question:q.id})
  switch(r.phase) {
    case 'plan':
      list.push({key:r.phase,kind:r.phase,actor:lead});break
    case 'discuss':
      for(const a of membersByRole(r).slice(1)) if(!r.advice[a.id])list.push({key:'discuss:'+a.id,kind:'discuss',actor:a.id})
      break
    case 'work':
      for(const t of r.cards) if(t.state==='review')list.push({key:'review:'+t.id,kind:'review',actor:t.reviewer,task:t.id})
      for(const t of r.cards) if(t.state==='todo'&&!unresolved(r,t).length&&!waitingForPeer(r,t)) {
        list.push({key:'work:'+t.id,kind:'work',actor:t.owner,task:t.id})
      }
      break
    case 'check':list.push({key:'check',kind:'check',actor:'system'});break
    case 'audit':
      if(!list.length&&!r.active.some(j=>j.kind==='answer')){
        if(r.assistant?.audit){
          list.push({key:'report',kind:'report',actor:lead})
          break
        }
        const last=r.cards.toSorted((a,b)=>(b.completedAt||0)-(a.completedAt||0))[0]
        list.push({key:'audit',kind:'audit',actor:chooseReviewer(r,last?.owner??lead,last?.category)})
      }
      break
  }
  return list
}
export function next(r:Room,at=Date.now(),wait?:(r:Room,j:Job)=>number,reserve=0) {
  if(r.status!=='running'||r.active.length>=r.options.parallel)return {}
  const pending=jobs(r).filter(j=>!localWaiting(r,j.task)&&!r.active.some(run=>run.key===j.key||run.actor===j.actor))
  let wakeAt=Infinity
  let short=false
  for(const j of pending) {
    const extra=r.engine==='live'&&['work','draft','plan','discuss','triage','mediate'].includes(j.kind)?reserve:0
    if(j.kind!=='check'&&r.turns+extra>=r.options.maxTurns){short=true;continue}
    const retry=Math.max(r.failures[j.key]?.retryAt??0,wait?.(r,j)??0)
    if(retry>at){wakeAt=Math.min(wakeAt,retry);continue}
    return {job:j}
  }
  if(wakeAt!==Infinity)return {wakeAt}
  if(!r.active.length){
    if(r.holds?.length&&!pending.length)return {waiting:r.holds[0]}
    if(short||r.turns>=r.options.maxTurns)return {block:'budget' as const,reserved:r.turns<r.options.maxTurns}
    return {block:'error' as const}
  }
  return {}
}
export function start(tx:Tx,job:Job,request?:Run['request']) {
  const r=tx.room
  const queued=job.kind==='work'?r.receipts?.find(t=>t.status==='queued'&&t.task===job.task):undefined
  const run:Run={...job,id:queued?.id??uid(),startedAt:Date.now(),request}
  delete r.quotaUntil
  r.active.push(run)
  beginReceipt(r,run)
  if(job.actor!=='system') {
    const assigned=r.team.find(m=>m.id===job.actor)!
    const prior=r.sessions[job.actor]
    if(request&&(prior&&request.provider!==prior.provider||request.backupFor&&!prior)){
      const previous=r.latest?.[job.actor]??assigned
      handoff(r,{...assigned,...previous},request.provider+' / '+(request.model||'默认'),request.backupFor?'共享额度冷却，使用预授权备用模型':'主模型恢复')
      tx.system(assigned.name+' · '+r.handoffs!.at(-1)!.reason+'，本轮使用 '+request.provider+'。',run.task)
      delete r.sessions[job.actor]
    }
    r.sessions[job.actor]??={id:uid(),provider:request?.provider??assigned.provider,started:Date.now()}
    r.turns++
    const u=r.usage[job.actor]??={turns:0,input:0,output:0,received:0,ms:0}
    u.turns++
    if(request)(r.latest??={})[run.actor]={...request,kind:run.kind,at:run.startedAt}
  }
  tx.note({actor:run.actor,kind:'start',task:run.task,body:roles[run.kind],run:run.id,request})
  return run
}
export function projected(r:Room,t:Card) {
  const files={...r.files}
  for(const c of t.changes) {
    if(c.after===null) delete files[c.path]
    else files[c.path]=c.after
  }
  return files
}
function conflicts(t:Card,files:Manifest) {
  return t.changes.find(c=>(files[c.path]??null)!==c.before)
}
function resetExchange(t:Card){
  t.exchanges=0
  delete t.previousOwner
}
function coordinate(tx:Tx,t:Card,why:string){
  const r=tx.room
  resetExchange(t)
  if(t.guidance){
    gate(tx,{type:'decision',task:t.id,actor:t.owner,reason:t.id+' 经 Leader 协调后仍出现停滞。'+why+' 请明确下一步或调整分工。'})
    return
  }
  t.escalation=why
  tx.system(t.id+' · '+why+' 将由 Leader '+leaderOf(r).name+' 协调。',t.id)
}
const comparable=(body:string)=>body.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu,'')
function rework(tx:Tx,t:Card,reason:string,conflict=false) {
  const r=tx.room
  t.state='todo'
  t.rounds++
  t.feedback=reason
  if(conflict){
    t.changes=[]
    t.submission=''
    tx.note({actor:'system',kind:'conflict',body:reason,task:t.id})
  }
  if(t.rounds>r.options.maxRepairs)gate(tx,{type:'repair',task:t.id,reason:`${t.id} 已达返工上限。${reason}`})
  else if(r.engine==='live'&&t.rounds===2&&!t.guidance)coordinate(tx,t,'连续两次返工，需要澄清验收条件和修正方法。')
}
function inScope(card:Card,path:string) {
  return card.paths.some(k=>k.endsWith('/')?path.startsWith(k):k===path)
}
function submit(store:Store,r:Room,t:Card,base:Manifest,edits:unknown) {
  insist(Array.isArray(edits)&&edits.length>0&&edits.length<=limits.writes,'提交必须包含 1–24 项编辑')
  const changes=new Map(t.changes.map(c=>[c.path,c]))
  const files=projected({...r,files:base},t)
  for(const item of edits) {
    const v=obj(item)
    const path=safePath(v.path)
    insist(!protectedPath(r,path),'此路径已被用户保护，请修改任务范围')
    insist(inScope(t,path),`${path} 超出当前卡的可写范围。请按 paths 改正或请求调整计划`)
    const before=base[path]??null
    const op=oneOf(v.op,['write','replace','delete'],'编辑动作')
    let after:string|null=null
    if(op==='delete'){
      insist(files[path],'只能删除已存在的文件')
      delete files[path]
    } else {
      let content=safeContent(v.content)
      if(op==='write'&&files[path])insist(store.read(r.id,files[path]).length<=36000,'已有文件较大，请先按行查阅，用 replace 局部更新，避免覆盖未读内容')
      if(op==='replace'){
        insist(files[path] && typeof v.find==='string' && v.find.length>0,'替换需要已存在的文件和非空 find')
        const source=store.read(r.id,files[path])
        const pos=source.indexOf(v.find)
        insist(pos!==-1 && source.lastIndexOf(v.find)===pos,'替换 text 必须在文件中唯一匹配，请提供更多上下文')
        content=safeContent(source.slice(0,pos)+content+source.slice(pos+v.find.length))
      }
      insist(content.trim(),'交付文件不能为空')
      after=store.put(r.id,content)
      files[path]=after
    }
    if(after===before)changes.delete(path)
    else changes.set(path,{path,before,after})
  }
  insist(changes.size>0,'候选与原有内容完全相同，请实际完成任务')
  manifestGuard(files,h=>store.size(h))
  t.changes=[...changes.values()]
}
function addRepair(tx:Tx,reason:string) {
  const r=tx.room
  const source=r.cards.toSorted((a,b)=>(b.completedAt??0)-(a.completedAt??0))[0]
  const category=r.checks.at(-1)?.name!=='静态检查'?'core':source?.category??'other'
  const members=membersByRole(r).filter(m=>!m.avoid?.includes(category))
  const specialist=members.find(m=>m.strengths?.includes(category))??members.find(m=>m.id===source?.owner)??members[0]
  if(!specialist){
    gate(tx,{type:'decision',reason:'没有成员愿意接手此类修复。请先调整成员的工作偏好，或重拟计划。'})
    return
  }
  const owner=specialist.id
  const feedback=reason.slice(-5000)
  const item=buildCard(r,{id:'R'+(++r.repairs),owner,category,reason:'根据问题类型和成员工作偏好安排 '+specialist.name+' 负责修复。',title:'修复验收问题 · '+r.repairs,brief:feedback,acceptance:'解决本次验收发现的问题，保持已有功能和测试覆盖。',deps:source?[source.id]:[],paths:[...new Set(r.cards.flatMap(t=>t.paths))]})
  r.cards.push(item)
  queueReceipt(r,item.id,owner)
  r.phase='work'
  tx.system('已将验收反馈交给 '+nameOf(r,owner)+'，修复后将重新审查和验收。',item.id)
  if(r.repairs>r.options.maxRepairs)gate(tx,{type:'repair',task:item.id,reason:'已达整体验收返工上限。'+feedback.slice(0,520)})
}
function assign(r:Room,t:Card,to:string) {
  insist(r.team.some(a=>a.id===to)&&to!==t.owner,'交接对象需要是另一位组员')
  insist(!t.category||!r.team.find(a=>a.id===to)?.avoid?.includes(t.category),'接手人设置为不负责该工作类型')
  const from=r.team.find(m=>m.id===t.owner)!,recipient=r.team.find(m=>m.id===to)!
  t.reason='由 '+nameOf(r,t.owner)+' 移交给 '+nameOf(r,to)
  t.owner=to
  for(const row of r.receipts??[])if(row.task===t.id&&row.status==='queued'){row.status='cancelled';row.ended=Date.now()}
  queueReceipt(r,t.id,to)
  t.reviewer=chooseReviewer(r,to,t.category)
  handoff(r,from,recipient.provider+' / '+(recipient.model||'默认'),t.id+' · '+t.reason,recipient,t.id)
}
function question(r:Room,from:string,to:string,body:string,task?:string) {
  insist(r.team.some(a=>a.id===to)&&to!==from,'请指定其他成员的 ID')
  const q:Question={id:uid(),from,to,body,task}
  r.questions.push(q)
  return q
}

function installPlan(tx:Tx,tasks:unknown,message:string,single=false){
  const r=tx.room
  const plan=validatePlan(tasks,r)
  if(single)insist(plan.length===1,'小任务只能有一张卡和一位执行者')
  r.cards=[]
  for(const t of plan)r.cards.push(buildCard(r,t))
  installCriteria(r)
  r.plan=message
  r.phase='work'
  stopConflicts(tx)
  for(const t of r.cards)if(t.serialized?.length)tx.system(t.id+' 和 '+t.serialized.join('、')+' 的文件范围有交集，已顺序执行。',t.id)
  if(r.options.askPlan)gate(tx,{type:'plan',reason:'计划已经整理好。请确认分工与验收标准，或补充要求后重新规划。'})
}

function postDiscussion(tx:Tx){
  const r=tx.room
  if(r.phase==='done'&&!r.questions.some(q=>!q.answer)&&!r.inbox?.some(m=>m.state==='queued')&&!r.active.length){
    r.status='finished'
    tx.system('追问已处理，交付物保持不变。')
  }
}
export function applyTurn(store:Store,tx:Tx,run:Run,base:Manifest,input:unknown) {
  const r=tx.room
  const {kind,actor,task}=run
  if(kind==='check') {
    const result=input as CheckResult
    insist(result.revision===r.fileRevision,'验收期间文件版本发生变化')
    r.checks.push(result)
    const summary=result.name+(result.passed?'通过':'未通过')+(result.tests?'，'+result.tests+' 项通过':'，无已通过的程序用例')
    tx.note({kind:'check',actor:'system',run:run.id,body:summary})
    if(result.passed) r.phase='audit'
    else addRepair(tx,summary+'\n'+result.log)
    return
  }
  const out=obj(input)
  const message=redact(plainMessage(str(out.message,'公开发言',5500)))
  const note=(type:Parameters<Tx['note']>[0]['kind'],to?:string,link?:string)=>{
    tx.note({actor,kind:type,body:message,task,to,link,run:run.id})
    if(['triage','discuss','review','audit','report'].includes(kind)&&typeof out.memorySuggestion==='string')proposeRule(store,r,out.memorySuggestion,actor)
  }
  const card=task?r.cards.find(t=>t.id===task):undefined
  const block=()=>{
    const recommendation=out.recommendation?str(out.recommendation,'处理建议',900):undefined
    const d={type:'decision' as const,reason:message,task,actor,recommendation}
    if(!hold(tx,d,out.scope))gate(tx,d)
  }
  const consult=kind==='draft'?out.route:kind==='work'?out.action:kind==='review'||kind==='audit'?out.decision:null
  if(consult==='inspect'){
    const files=card?projected(r,card):r.files
    if(!rememberReads(r,run,out.read,files)){
      gate(tx,{type:'decision',reason:'本阶段已连续查阅资料五次，请补充范围或指明关键文件后继续。',actor,task})
      return
    }
    note('discussion')
    tx.system(nameOf(r,actor)+' 查阅群内资料 · '+r.lookups![run.key].requests.join('、'),task)
    return
  }
  if(r.lookups)delete r.lookups[run.key]
  switch(kind) {
    case 'draft':
      insist(actor===leaderOf(r).id,'请由 Leader 首先回应需求')
      r.draft=message
      r.routing=oneOf(out.route??'team',['single','team'] as const,'分工方式')
      if(r.options.dispatch==='single')insist(r.routing==='single','已指定单人实施，请以 route=single 给出一张卡和一位负责人')
      if(r.options.dispatch==='team')insist(r.routing==='team','已指定团队协商，请以 route=team 提出方案，暂不派工')
      if(r.routing==='single'){
        note('plan')
        installPlan(tx,out.tasks,message,true)
        tx.system('单卡任务只派给 '+nameOf(r,r.cards[0].owner)+'，'+nameOf(r,r.cards[0].reviewer)+' 仅在提交后独立复核。')
        break
      }
      note('discussion')
      r.phase='discuss'
      break
    case 'discuss':
      r.advice[actor]=message
      note('discussion',leaderOf(r).id)
      if(membersByRole(r).slice(1).every(m=>r.advice[m.id])){
        r.previousProposals??=[]
        if(r.previousProposals.length+1<(r.options.discussionRounds??1)){
          r.previousProposals.push({draft:r.draft,advice:r.advice})
          r.advice={}
          r.draft=''
          r.phase='draft'
          tx.system('开始第 '+(r.previousProposals.length+1)+' 轮方案协商，Leader 汇总异议后修订提案。')
        }else r.phase='plan'
      }
      break
    case 'plan': {
      insist(actor===leaderOf(r).id,'请由 Leader 分配任务')
      note('plan')
      installPlan(tx,out.tasks,message)
      break
    }
    case 'triage': {
      const m=r.inbox?.find(v=>v.id===run.supplement&&v.state==='queued')
      insist(m&&actor===leaderOf(r).id,'新要求应由本群 Leader 先处理')
      m.response=message
      m.handledBy=actor
      if(m.kind==='question'){
        m.state='answered'
        note('answer','user',m.id)
        const targets=m.to==='all'?r.team.map(a=>a.id):[m.to||actor]
        for(const id of targets){
          const q=question(r,'user',id,m.body,m.target)
          q.id=m.id+'-'+id
          if(id===actor)q.answer=message
        }
        postDiscussion(tx)
        break
      }
      const action=oneOf(out.action,['respond','apply','replan','block'],'处理方式')
      insist(m.kind!=='update'||action!=='respond','补充需求应当采纳、重拟计划或请求用户确认')
      note(action==='block'?'question':'answer','user',m.id)
      const target=m.target&&r.cards.find(c=>c.id===m.target)
      const needsNewTasks=action==='apply'&&m.kind==='update'&&(
        r.phase==='check'||r.phase==='audit'||(target&&target.state!=='todo')||
        (r.phase==='work'&&!r.cards.some(t=>t.state==='todo')))
      if(action==='replan'||needsNewTasks){
        m.state='replanned'
        store.snapshot(r)
        if(needsNewTasks)tx.system('新要求涉及已提交的工作，保留成果并重新分配增量修改。')
        control(tx,{op:'replan',body:m.body})
      } else if(action==='block'){
        m.state='waiting'
        gate(tx,{type:'decision',reason:message,actor,task:m.target,supplement:m.id})
      } else {
        m.state=action==='apply'?'applied':'answered'
        if(action==='apply')r.notices=[...r.notices,m.body].slice(-20)
      }
      break
    }
    case 'answer': {
      const q=r.questions.find(q=>q.id===run.question)
      insist(q&&!q.answer&&q.to===actor,'该问题已经处理')
      q.answer=message
      note('answer',q.from,q.id)
      postDiscussion(tx)
      break
    }
    case 'mediate': {
      insist(actor===leaderOf(r).id&&card?.escalation&&card.state==='todo'&&!card.guidance,'只由 Leader 协调停滞中的任务')
      const action=oneOf(out.action,['continue','assign','block'] as const,'协调决定')
      if(action==='assign')assign(r,card,str(out.to,'接手人',12))
      card.guidance={at:Date.now(),by:actor,owner:card.owner,reason:card.escalation,action,message}
      delete card.escalation
      resetExchange(card)
      if(action==='block'){
        note('question','user')
        block()
      }else note(action==='assign'?'handoff':'decision',card.owner)
      break
    }
    case 'work': {
      insist(card?.state==='todo'&&card.owner===actor&&!card.escalation,'任务已转移或正在协调')
      const action=oneOf(out.action,['submit','ask','handoff','block'],'执行动作')
      if(action==='block'){
        note('question','user')
        block()
        break
      }
      if(action!=='submit'){
        const to=str(out.to,'收件人',12)
        insist(r.team.some(m=>m.id===to)&&actor!==to,'请指定其他成员的 ID')
        const repeat=action==='ask'&&card.exchanges>0&&r.questions.some(q=>q.task===card.id&&q.answer&&q.from===actor&&q.to===to&&comparable(q.body)===comparable(message))
        const bounce=action==='handoff'&&card.previousOwner===to
        if(r.engine==='live'&&(repeat||bounce||card.exchanges>=3)){
          note('discussion',leaderOf(r).id)
          coordinate(tx,card,bounce?'成员尝试将任务转回上一位负责人。':repeat?'已答复的问题被再次提出。':'连续交流三次仍无候选提交。')
          break
        }
        card.exchanges++
        if(action==='handoff') {
          card.previousOwner=actor
          assign(r,card,to)
          note('handoff',to)
        } else {
          const q=question(r,actor,to,message,task)
          note('question',to,q.id)
        }
        break
      }
      submit(store,r,card,base,out.edits)
      card.attempts++
      resetExchange(card)
      card.submission=message
      card.state='review'
      note('submit',card.reviewer)
      const conflict=conflicts(card,r.files)
      if(conflict)rework(tx,card,'文件 '+conflict.path+' 已被其他成员更新，请基于最新版本整合后重新提交。',true)
      break
    }
    case 'report': {
      const last=r.checks.at(-1)
      const a=r.assistant
      insist(a?.audit&&actor===leaderOf(r).id&&r.phase==='audit','须由本期 Leader 向主 Bot 汇报')
      insist(a.audit.revision===r.fileRevision&&last?.passed&&last.revision===r.fileRevision&&r.cards.length&&r.cards.every(t=>t.state==='done'),'交付缺少对应版本的验收记录')
      if(r.questions.some(q=>!q.answer)||r.inbox?.some(m=>m.state==='queued')){
        delete a.audit
        tx.system('收到新的消息。处理后再复核和汇报。')
        break
      }
      a.report={message,actor,at:Date.now()}
      try{a.report.directory=materialize(store,r)}
      catch{tx.system('本机未生成文件副本。已验收的文件仍可在「交付物」中查看和下载。')}
      r.status='finished'
      r.phase='done'
      r.finishedAt=a.report.at
      r.conclusion=message
      finishReceipt(r,run)
      note('finish','assistant')
      afterDelivery(tx,store)
      break
    }
    case 'review':
    case 'audit': {
      const decision=oneOf(out.decision,['pass','revise','block'],'复核结果')
      if(decision==='block') {
        note('question','user')
        block()
        break
      }
      if(kind==='review') {
        insist(card?.state==='review' && card.owner!==actor && card.reviewer===actor,'任务需要其他成员独立审查')
        note(decision==='pass'?'approve':'revise',card.owner)
        const conflict=conflicts(card,r.files)
        if(conflict) {
          rework(tx,card,'复核期间 '+conflict.path+' 的版本发生变化，需要先整合新版本。',true)
          break
        }
        if(decision==='revise'){rework(tx,card,message);break}
        insist(!card.changes.some(c=>protectedPath(r,c.path)),'候选包含受保护文件，拒绝合入')
        const files=projected(r,card)
        manifestGuard(files,h=>store.size(h))
        r.files=files
        r.fileRevision++
        card.verdict=message
        card.completedAt=Date.now()
        card.state='done'
        if(r.cards.every(t=>t.state==='done'))r.phase='check'
      } else if(decision==='revise'){
        note('revise',leaderOf(r).id)
        addRepair(tx,message)
      } else {
        const last=r.checks.at(-1)
        insist(last?.passed&&last.revision===r.fileRevision&&r.cards.every(t=>t.state==='done'),'验收证据不完整')
        if(r.questions.some(q=>!q.answer)||r.inbox?.some(m=>m.state==='queued')){
          tx.system('有新问题尚未答复，等回复后重新完成总验收。')
          break
        }
        if(r.assistant){
          r.assistant.audit={message,actor,revision:r.fileRevision}
          note('approve',actor===leaderOf(r).id?undefined:leaderOf(r).id)
          break
        }
        r.status='finished'
        r.finishedAt=Date.now()
        r.phase='done'
        r.conclusion=message
        finishReceipt(r,run)
        note('finish')
        afterDelivery(tx,store)
      }
      break
    }
  }
}

export function control(tx:Tx,data:unknown,store?:Store) {
  const r=tx.room
  const cmd=obj(data)
  const op=str(cmd.op,'操作',20)
  if(cmd.cycle!==undefined)insist(cmd.cycle===r.cycle,'当前任务已变化，请重新核对',409)
  // Unlike the room revision, this never invalidates edits on ordinary messages.
  // Older clients and local commands may omit teamRev.
  const roster=['add','profile','engine','leader'].includes(op)
  if(roster&&cmd.teamRev!==undefined)insist(cmd.teamRev===(r.teamRev??0),'群成员设置已更新，请重新核对后再保存',409)
  if(op==='readDecision')return markGate(tx,cmd)
  if(op==='criterion')return reviseSpec(tx,cmd)
  if(op==='resolve'&&localAnswer(tx,cmd)){
    if(typeof cmd.body==='string')userConstraints(tx,cmd.body)
    return
  }
  if(op==='queue')return manageQueue(tx,cmd,store)
  if(op==='next'){
    insist(!r.queue?.length,'请先处理本群已排队的后续任务',409)
    return following(tx,cmd.body)
  }
  if(op==='archive') {
    insist(isTerminal(r),'请先完成或取消协作',409)
    r.archived=cmd.value===true
    return
  }
  if((op==='mention'||op==='message'&&cmd.kind==='question')&&r.status==='finished'&&r.engine==='live'&&!r.archived)r.status='running'
  insist(!isTerminal(r),'该房间已结束，请从交付物开始新任务',409)
  const requireStatus=(...states:Room['status'][])=>insist(states.includes(r.status),'房间状态已变化，请刷新',409)
  const remember=(s:string)=>{r.notices=[...r.notices,s].slice(-20)}
  switch(op) {
    case 'protect':return protect(tx,cmd)
    case 'mention': {
      insist(store&&r.cycle===cmd.cycle&&r.engine==='live'&&r.phase!=='draft','请先等 Leader 完成初步判断')
      insist(r.questions.filter(q=>!q.answer).length<24,'请等待其他成员答复')
      const to=oneOf(cmd.to,r.team.map(m=>m.id),'收件人')
      const target=cmd.target?oneOf(cmd.target,r.cards.map(t=>t.id),'目标任务'):undefined
      const replyTo=cmd.replyTo?num(cmd.replyTo,1,Number.MAX_SAFE_INTEGER,'引用序号'):undefined
      let quoted=''
      if(replyTo){
        const row=store.db.prepare('SELECT data FROM events WHERE room=? AND seq=?').get(r.id,replyTo)
        insist(row,'引用的原文不存在',404)
        const msg=JSON.parse(String(row.data))
        quoted='引用 '+nameOf(r,msg.actor)+' · '+String(msg.body).slice(0,600)+'\n'
      }
      const body=quoted+str(cmd.body,'提问',3200)
      const q=question(r,'user',to,body,target)
      tx.note({kind:'question',actor:'user',to,body,task:target,link:q.id,replyTo})
      break
    }
    case 'pause':
      requireStatus('running')
      r.active=[]
      r.status='paused'
      tx.system('已暂停派工，正在停止本房间未完成的调用。')
      break
    case 'resume':
      requireStatus('paused')
      insist(!r.limits?.includes('*'),'请先解除全部路径保护',409)
      r.status='running'
      tx.system('恢复自动协作。')
      break
    case 'cancel':
      r.active=[]
      r.status='cancelled'
      r.holds=[]
      stopReceipts(r,true)
      r.finishedAt=Date.now()
      delete r.gate
      tx.system('已取消协作，保留历史与已接纳的成果。')
      if(r.assistant&&store)roomPost(store,r,{actor:'assistant',kind:'cancel',body:'已取消本期协作，保留历史和已接纳的文件。'})
      break
    case 'resolve': {
      requireStatus('waiting')
      const g=r.gate
      insist(g&&cmd.gate===g.id,'该决策已过期',409)
      if(g.type==='plan'&&cmd.rev!==undefined)insist(cmd.rev===r.rev,'分工已变化，请重新核对',409)
      insist(!r.limits?.includes('*'),'请先解除全部路径保护',409)
      const answer=str(cmd.body??'','答复',4000,g.type==='decision'?1:0)
      if(g.type==='budget') {
        r.options.maxTurns+=num(cmd.more??16,1,120,'追加回合')
        tx.system('回合上限调整为 '+r.options.maxTurns+'。')
      }
      if(g.type==='repair'){
        r.options.maxRepairs+=num(cmd.more??2,1,10,'追加返工')
        tx.system('返工上限调整为 '+r.options.maxRepairs+'。')
      }
      if(g.runKey)delete r.failures[g.runKey]
      if(answer)remember(answer)
      const pending=g.supplement&&r.inbox?.find(m=>m.id===g.supplement&&m.state==='waiting')
      if(pending){
        pending.clarification=answer
        pending.state='queued'
      }
      tx.note({actor:'user',kind:'decision',body:answer||({plan:'批准计划，开始执行。',error:'重新尝试。',recovery:'已核实，恢复协作。',budget:'追加回合并继续。',repair:'追加返工并继续。',decision:'继续。'})[g.type],task:g.task,link:g.id})
      r.status='running'
      delete r.gate
      if(answer)userConstraints(tx,answer)
      break
    }
    case 'replan': {
      insist(!r.limits?.includes('*'),'请先解除全部路径保护',409)
      insist(r.engine==='live','演示房间使用固定分工')
      insist(r.phase!=='done','已交付的项目请通过下一项任务继续修改')
      insist(r.gate?.type!=='recovery','请先确认上次中断的工作进程已经停止',409)
      const body=str(cmd.body,'新要求',4000)
      insist(r.cycle<100,'请以本房间成果为起点创建新任务')
      for(const m of r.inbox??[])if(m.state==='waiting'){
        m.state='replanned'
        m.clarification=body
      }
      r.cycle++
      resetJournal(r,true)
      if(r.assistant){delete r.assistant.audit;delete r.assistant.report}
      r.phase='draft'
      r.status='running'
      delete r.gate
      r.active=[]
      r.cards=[]
      r.questions=r.questions.filter(q=>q.from==='user'&&!q.answer).map(q=>({...q,task:undefined}))
      delete r.routing
      r.failures={}
      r.lookups={}
      r.draft=r.plan=''
      r.advice={}
      r.previousProposals=[]
      r.repairs=0
      remember(body)
      // Updates from the inbox were handled at ingress. A model may
      // request a replan, but cannot create a new protection instruction.
      if(store)userConstraints(tx,body)
      tx.note({actor:'user',kind:'goal',body})
      tx.system('根据新要求重新规划，保留已通过的文件。')
      break
    }
    case 'assign': {
      requireStatus('paused','waiting')
      const c=r.cards.find(t=>t.id===cmd.task)
      insist(c?.state==='todo' && !waitingForPeer(r,c),'只能调整未提交且没有未决问题的任务')
      assign(r,c,str(cmd.to,'接手人',16))
      resetExchange(c)
      delete c.escalation
      delete r.failures['mediate:'+c.id]
      delete r.failures['work:'+c.id]
      tx.note({kind:'handoff',actor:'user',to:c.owner,task:c.id,body:'调整负责人，请接手 '+c.title})
      break
    }
    case 'engine': {
      requireStatus('paused','waiting')
      insist(r.engine==='live','演示模式不能切换模型')
      const index=r.team.findIndex(a=>a.id===cmd.actor)
      insist(index>=0,'成员不存在')
      const m=r.team[index]
      const updated=member({...m,provider:cmd.provider,model:cmd.model??'',effort:cmd.effort??''},index)
      const keep=cmd.keep===true&&updated.provider===m.provider&&updated.model===m.model&&!!updated.effort
      insist(cmd.keep!==true||keep,'只有同一引擎和模型下改为指定强度或自动调整才能保留会话')
      r.team[index]=updated
      if(!keep){
        handoff(r,m,updated.provider+' / '+(updated.model||'默认'),'用户切换模型')
        delete r.sessions[m.id]
      }
      if(r.latest)delete r.latest[m.id]
      tx.system(m.name+' 后续使用 '+updated.provider+' / '+(updated.model||'默认模型')+' · 思考强度 '+effortLabel(updated.effort)+'。'+(keep?'沿用本群会话。':'下一轮开启新会话。'))
      break
    }
    case 'leader': {
      requireStatus('paused','waiting')
      insist(r.engine==='live','演示模式固定组长')
      const id=oneOf(cmd.actor,r.team.map(a=>a.id),'组长')
      insist(id!==leaderOf(r).id,'该成员已经是 Leader')
      const recipient=r.team.find(m=>m.id===id)!
      handoff(r,leaderOf(r),recipient.provider+' / '+(recipient.model||'默认'),'Leader 交接',recipient)
      r.leader=id
      if(r.phase==='discuss'||r.phase==='plan'){
        r.draft='';r.advice={};r.previousProposals=[];r.phase='draft'
      }
      tx.system(nameOf(r,id)+' 接任 Leader。已分配任务保留原负责人。')
      break
    }
    case 'profile': {
      requireStatus('paused','waiting')
      insist(r.engine==='live','演示房间不支持修改分工偏好')
      const i=r.team.findIndex(m=>m.id===cmd.actor)
      insist(i>=0,'成员不存在')
      const updated=member({...r.team[i],role:cmd.role,strengths:cmd.strengths,avoid:cmd.avoid},i)
      insist(!r.cards.some(c=>c.owner===updated.id&&c.state!=='done'&&updated.avoid?.includes(c.category??'other')),'成员仍持有此类型任务，请先转交或重新规划')
      r.team[i]=updated
      tx.system(updated.name+' 的职责与工作偏好已更新。')
      break
    }
    case 'add': {
      requireStatus('paused','waiting')
      insist(r.engine==='live'&&r.team.length<6,'每个真实协作室最多六位成员')
      const m=member(cmd.member,r.team.length)
      insist(!r.team.some(a=>a.name.toLowerCase()===m.name.toLowerCase()),'成员名称不能重复')
      r.team.push(m)
      tx.system(m.name+' 已加入。可将未提交的任务转给新成员，或重新规划。')
      break
    }
    case 'message': {
      const body=str(cmd.body,'消息',4000)
      const waiting=r.inbox?.filter(v=>v.state==='queued').length??0
      insist(r.questions.filter(q=>!q.answer).length+waiting<24,'待处理问题过多，请等待成员回复')
      if(r.engine==='live'){
        const kind=oneOf(cmd.kind??(cmd.to?'question':'update'),['question','update','suggestion'] as const,'消息类型')
        insist(r.phase!=='done'||kind==='question','修改成果需要新建任务')
        const to=cmd.to?oneOf(cmd.to,['all',...r.team.map(a=>a.id)],'收件人'):undefined
        const target=cmd.target?oneOf(cmd.target,r.cards.map(t=>t.id),'目标任务'):undefined
        const files:Manifest={}
        const material=inputs(cmd.files??[])
        insist(material.length<=12&&material.reduce((n,f)=>n+Buffer.byteLength(f.content),0)<=1024*1024,'一次补充最多 12 个文件、1 MiB')
        for(const f of material){insist(store,'当前接口不支持附件');files[f.path]=store.put(r.id,f.content)}
        const id=uid()
        r.inbox??=[]
        if(r.assistant&&r.phase==='audit'&&!r.active.some(v=>v.kind==='report'))delete r.assistant.audit
        r.inbox.push({id,cycle:r.cycle,at:Date.now(),body,kind,target,to,files,state:'queued'})
        tx.note({kind:kind==='question'?'question':'note',actor:'user',to:to||leaderOf(r).id,body,task:target,link:id})
        if(kind==='update'){
          userConstraints(tx,body,true,target)
          if(store)proposeRule(store,r,body)
        }
        break
      }
      if(!cmd.to){
        remember(body)
        tx.note({actor:'user',kind:'note',body})
        break
      }
      const to=str(cmd.to,'收件人',16)
      const recipients=to==='all'?r.team.map(m=>m.id):[to]
      const batch=uid()
      for(const recipient of recipients){
        const q=question(r,'user',recipient,body)
        q.id=batch+'-'+recipient
      }
      tx.note({actor:'user',kind:'question',to,body,link:batch})
      break
    }
    default:insist(false,'未知操作')
  }
  if(roster)r.teamRev=(r.teamRev??0)+1
}
