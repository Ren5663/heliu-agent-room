import {tr} from './i18n.ts'
import type {Gate,Member,Room,Run} from '../shared/types.ts'
import type {Decision,ProofMode,Receipt,ReceiptStatus,Requirement} from '../shared/journal.ts'
import {evidence,fallbackCriteria,impact,localWaiting} from '../shared/journal.ts'
import type {Tx} from './store.ts'
import {insist,num,obj,oneOf,str,uid} from './validate.ts'

const globalRisk=/全部|全局|所有任务|整[个组]|权限|越权|机密|凭据|安全|泄露|密码|隐私|授权|风险|不可逆|删除|销毁|发布|预算|配额|支付|购买|付费|转账|deploy|publish|credential|password|security|permission|budget|delete|destructive|irreversible/i
const methods=['review','test','manual','boundary'] as const
export function verificationMode(body:string,fallback:ProofMode){
  if(/真机|实机|实体手机|实体设备|真实设备|本人确认|手工验收|人工验收|人工复测|手动验收|设备实测|实测设备|在.{0,16}(?:手机|设备).{0,12}实测|(?:real|physical)[ -](?:hardware|devices?|phones?)|on-device (?:qa|test|verification)|manual (?:qa|test|verification|acceptance)/i.test(body))return 'manual'
  if(/严禁|不允许|不得|禁止|不要(?:动|改|修改)|不准|不能(?:动|改|修改)|(?:never|do not|must not|don't)\s+(?:change|update|touch|modify|delete|access)/i.test(body))return 'boundary'
  return fallback
}
export function readSpec(value:unknown):Requirement[]|undefined{
  if(value===undefined)return
  insist(Array.isArray(value)&&value.length<=32,tr('你的助理最多列出 32 条验收要求'))
  return value.map((x,i)=>{
    const raw=obj(x),body=str(raw.body,tr('验收项'),600)
    return {id:'K'+(i+1),source:'bot',revision:1,tasks:[],body,method:verificationMode(body,oneOf(raw.method,methods,tr('验证方法')))}
  })
}
export function installCriteria(r:Room){
  const specs=r.requirements?.filter(a=>a.source!=='plan')??[]
  for(const req of specs)req.tasks=r.cards.filter(c=>c.criteria?.includes(req.id)).map(c=>c.id)
  // Unmapped requirements remain visible and never silently turn green.
  const rest=fallbackCriteria(r.cards.filter(c=>!specs.some(s=>s.tasks.includes(c.id))))
  for(const req of rest)req.method=verificationMode(req.body,'review')
  r.requirements=[...specs,...rest]
  r.specVersion=(r.specVersion??0)+1
  for(const t of r.cards)queueReceipt(r,t.id,t.owner)
}
export function reviseSpec(tx:Tx,cmd:Record<string,unknown>){
  const r=tx.room
  insist(r.status!=='cancelled'&&!r.archived&&r.cycle===cmd.cycle&&r.fileRevision===cmd.revision&&cmd.version===(r.specVersion??0),tr('验收要求有更新，请重新核对'),409)
  const entries=r.requirements??=fallbackCriteria(r.cards)
  const current=entries.find(it=>it.id===cmd.id)
  if(cmd.action==='confirm'||cmd.action==='reopen'){
    insist(current,tr('未找到验收项'),404)
    if(cmd.action==='confirm'){
      const ev=evidence(r,current)
      insist(ev.state!=='open'&&!r.active.length&&r.status==='finished',tr('交付后才能登记人工验收'),409)
      const text=str(cmd.text,tr('实测证据'),1200)
      current.confirmation={at:Date.now(),files:ev.files,revision:r.fileRevision,cycle:r.cycle,text}
      tx.note({actor:'user',kind:'approve',body:tr('{0} 人工验收 · {1}',current.id,text),task:current.tasks[0]})
    }else{
      insist(current.confirmation,tr('该项没有人工验收记录'),409)
      delete current.confirmation
      tx.note({actor:'user',kind:'revise',body:tr('{0} 撤回了人工验收，等待复核。',current.id),task:current.tasks[0]})
    }
  }else{
    insist(cmd.action==='save',tr('未知验收操作'))
    insist(!cmd.id||current,tr('找不到要修改的验收项'),409)
    insist(current||entries.length<80,tr('当前验收项过多'))
    insist(!r.active.length&&r.status!=='running'&&r.gate?.type!=='recovery',tr('请先暂停工作，或等交付后再编辑验收标准'),409)
    const body=str(cmd.body,tr('验收内容'),600)
    const method=verificationMode(body,oneOf(cmd.method,methods,tr('验收方式')))
    insist(Array.isArray(cmd.tasks)&&cmd.tasks.length<=r.cards.length,tr('请选择相关任务'))
    const tasks=[...new Set(cmd.tasks.map(t=>oneOf(t,r.cards.map(c=>c.id),tr('任务'))))]
    const req:Requirement={id:current?.id??'U'+(entries.length+1),revision:(current?.revision??0)+1,method,body,tasks,source:'user'}
    if(current)entries[entries.indexOf(current)]=req
    else entries.push(req)
    // A user may record an additional check after delivery, but past reviews
    // cannot prove a new assertion. Changes during execution need a new review.
    if(r.status==='finished'||r.cards.some(c=>c.state!=='todo'&&(!tasks.length||tasks.includes(c.id))))req.method='manual'
    if(r.gate?.type==='plan')r.gate.id=uid()
    tx.note({kind:'note',actor:'user',body:tr('{0} 验收标准 v{1} · {2}',req.id,req.revision,body)})
  }
  r.specVersion=(r.specVersion??0)+1
}
export function queueReceipt(r:Room,task:string,actor:string){
  const rows=r.receipts??=[]
  rows.push({id:uid(),task,actor,at:Date.now(),stage:'work',status:'queued',revision:r.fileRevision,attempt:0})
}
export function beginReceipt(r:Room,run:Run){
  const rows=r.receipts??=[]
  const previous=rows.filter(it=>it.task===run.task&&it.stage===run.kind)
  const queued=previous.findLast(x=>x.status==='queued')
  const rec:Receipt={id:run.id,task:run.task,actor:run.actor,at:run.startedAt,stage:run.kind,status:'started',attempt:1+previous.filter(x=>!!x.ended).length,revision:r.fileRevision}
  if(queued)Object.assign(queued,rec)
  else rows.push(rec)
}
export function finishReceipt(r:Room,run:Run,status?:ReceiptStatus,reason?:string){
  const rec=r.receipts?.find(t=>t.id===run.id)
  if(!rec||rec.ended)return
  const card=r.cards.find(t=>t.id===run.task)
  rec.ended=Date.now()
  rec.revision=r.fileRevision
  rec.result=reason?.slice(0,260)
  rec.status=status??(r.status==='waiting'||localWaiting(r,run.task)?'blocked':
    run.kind==='report'?'reported':run.kind==='work'&&card?.state==='review'?'submitted':
    (run.kind==='review'&&card?.state==='todo')||(run.kind==='check'&&!r.checks.at(-1)?.passed)?'returned':'accepted')
}
export function stopReceipts(r:Room,all=false){
  for(const rec of r.receipts??[])if(!rec.ended&&(all||rec.status==='started'&&!r.active.some(a=>a.id===rec.id))){
    rec.ended=Date.now()
    rec.status='cancelled'
  }
}
export function hold(tx:Tx,g:Omit<Gate,'id'>,scope:unknown){
  const r=tx.room
  if(scope!=='task'||r.phase!=='work'||!g.task||!r.cards.some(c=>c.id===g.task&&c.state!=='done')||
    !['decision','error'].includes(g.type)||globalRisk.test(g.reason+(g.recommendation??''))&&g.type!=='error')return false
  if(localWaiting(r,g.task))return false
  const d:Decision={...g,id:uid(),at:Date.now(),blocked:impact(r,g.task),version:1}
  // If dependencies are uncertain or a conflicting operation is still running, fail closed.
  if(r.active.some(j=>j.task&&d.blocked.includes(j.task)))return false
  ;(r.holds??=[]).push(d)
  tx.note({kind:'decision',body:d.reason,actor:'system',task:d.task,link:d.id})
  return true
}
export function localAnswer(tx:Tx,cmd:Record<string,unknown>){
  const r=tx.room
  const hold=r.holds?.find(d=>d.id===cmd.gate)
  if(!hold)return false
  insist(!r.limits?.includes('*'),tr('请先解除全部路径保护'),409)
  insist((r.status==='running'||r.status==='waiting'&&r.holds!.some(d=>d.id===r.gate?.id))&&hold.task,tr('请先处理整个协作空间的暂停原因'),409)
  const answer=str(cmd.body??'',tr('答复'),4000,hold.type==='decision'?1:0)
  if(answer)(r.answers??=[]).push({task:hold.task,body:answer,gate:hold.id,at:Date.now()})
  if(hold.runKey)delete r.failures[hold.runKey]
  r.holds=r.holds!.filter(d=>d.id!==hold.id)
  r.status='running'
  delete r.gate
  tx.note({actor:'user',kind:'decision',body:answer||tr('重试本项工作'),task:hold.task,link:hold.id})
  return true
}
export function markGate(tx:Tx,cmd:Record<string,unknown>){
  const r=tx.room,d=r.holds?.find(h=>h.id===cmd.gate)??r.gate
  insist(d&&cmd.gate===d.id&&(d.version??0)===cmd.version&&cmd.cycle===r.cycle,tr('决定已更改，请刷新'),409)
  d.readAt=Date.now()
  if(cmd.minutes!==undefined){
    const mins=num(cmd.minutes,0,60*24*7,tr('稍后提醒'))
    d.snoozeUntil=mins?d.readAt+mins*60000:undefined
  }
  d.version=(d.version??0)+1
  if(r.gate?.id===d.id)Object.assign(r.gate,d)
}
export function resetJournal(r:Room,replan=false){
  delete r.quotaUntil
  r.holds=[]
  r.answers=[]
  r.receipts=[]
  r.requirements=replan?r.requirements?.filter(c=>c.source!=='plan').map(q=>({...q,tasks:[],confirmation:undefined})):undefined
  r.specVersion=(r.specVersion??0)+1
  if(!replan){delete r.limits;delete r.handoffs}
}
export function handoff(r:Room,m:Member,target:string,reason:string,receive?:Member,task?:string){
  const active=r.cards.filter(c=>c.state!=='done')
  const questions=r.questions.filter(q=>!q.answer).map(q=>q.body)
  const pending=[...(r.gate?[r.gate]:[]),...(r.holds??[]).filter(d=>d.id!==r.gate?.id)].map(d=>d.reason)
  const failed=[...Object.values(r.failures).map(f=>f.reason),...(r.receipts??[]).filter(v=>['failed','returned'].includes(v.status)).slice(-3).map(v=>v.result??tr('上次尝试未通过'))]
  const latest=r.inbox?.filter(v=>v.state!=='answered').map(v=>v.body)??[]
  const sources=(r.receipts??[]).filter(v=>v.sequence&&(!task||v.task===task||!v.task)).slice(-6)
    .map(v=>({label:[v.task,v.stage].filter(Boolean).join(' · '),seq:v.sequence!}))
  const files=Object.entries(r.files).toSorted(([a],[b])=>a.localeCompare(b))
  const lines=[tr('原目标 · {0}',r.goal.slice(0,520)),tr('已复核的任务 · {0}',(r.cards.filter(c=>c.state==='done').map(c=>c.id).join(tr('、'))||tr('无')))]
  let more=Number(r.goal.length>520)
  function block(label:string,items:string[],max:number,width:number){
    more+=Math.max(0,items.length-max)
    for(const value of items.slice(-max)){
      if(value.length>width)more++
      lines.push(label+' · '+value.slice(0,width)+(value.length>width?'…':''))
    }
  }
  block(tr('验收要求'),(r.requirements??[]).map(q=>q.id+' '+q.body),8,180)
  block(tr('待办'),active.map(c=>tr('{0} {1}（{2}）{3}',c.id,c.title,c.owner,(c.feedback?tr('，{0}',c.feedback):''))),6,200)
  block(tr('用户补充'),[...new Set([...r.notices,...latest])],5,320)
  block(tr('当前禁止修改的范围'),r.limits??[],6,180)
  block(tr('待答'),[...questions,...pending],6,250)
  block(tr('失败或退回'),[...new Set(failed)],3,180)
  lines.push(tr('下一步 · {0}',(pending.length?tr('先核对等你决定的事项，遵守保护范围'):task?tr('核对 {0} 的范围、最近版本与待办',task):active.length?tr('继续处理 {0}',active.slice(0,3).map(c=>c.id).join(tr('、'))):tr('按当前阶段核对计划与交付'))))
  lines.push(tr('文件 v{0} · 共 {1} 份{2}',r.fileRevision,files.length,(files.length>12?tr('，仅列出其中 12 份'):'')))
  lines.push(tr('交接摘要不能替代原文和验收依据。{0}',(more?tr('有 {0} 处截断或省略，请先核对。',more):'')))
  r.handoffs=[...(r.handoffs??[]),{id:uid(),actor:(receive??m).id,fromActor:m.id,fromName:m.name,toName:(receive??m).name,task,from:m.provider+' / '+(m.model||tr('默认')),
    to:target,reason,at:Date.now(),summary:lines.join('\n'),revision:r.fileRevision,cycle:r.cycle,
    files:Object.fromEntries(files.slice(0,12)),sources}].slice(-12)
}
