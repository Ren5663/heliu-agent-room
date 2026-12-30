import {copy,tr} from './i18n.ts'
import type {Card,Gate,Room,Role} from './types.ts'

export type ProofMode='review'|'test'|'manual'|'boundary'
export interface Requirement {
  id:string; body:string; method:ProofMode; revision:number; source:'bot'|'user'|'plan'
  tasks:string[]
  confirmation?:{text:string;at:number;files:Record<string,string|null>;revision:number;cycle:number}
}
export type ProofState='open'|'reviewed'|'tested'|'verify'|'stale'|'confirmed'
export const proofs:Record<ProofState,string>={get open(){return tr('待完成')},get reviewed(){return tr('已复核')},get tested(){return tr('关联用例通过')},get verify(){return tr('待验证')},get stale(){return tr('需要重新验证')},get confirmed(){return tr('你已验收')}}
const labels={review:'独立复核',test:'程序测试',manual:'人工实测',boundary:'范围约束'} as const
export const methods:Record<ProofMode,string>={
  get review(){return tr(labels.review)},get test(){return tr(labels.test)},
  get manual(){return tr(labels.manual)},get boundary(){return tr(labels.boundary)}
}
// A draft can be edited in either language even after changing the device language.
export function parseCriterion(input:string):{method:ProofMode;body:string}{
  const separator=input.indexOf('|')
  if(separator>=0){
    const name=input.slice(0,separator).trim().toLowerCase()
    for(const [method,key] of Object.entries(labels) as [ProofMode,typeof labels[ProofMode]][]){
      if(name===key||name===copy[key].toLowerCase())return {method,body:input.slice(separator+1).trim()}
    }
  }
  return {method:/自动测试|单元测试|用例|\b(?:unit tests?|automated tests?|test cases?)\b/i.test(input)?'test':'review',body:input}
}
export type ReceiptStatus='queued'|'started'|'submitted'|'accepted'|'returned'|'blocked'|'failed'|'cancelled'|'reported'
export interface Receipt {
  id:string; task?:string; actor:string; at:number; stage:Role; status:ReceiptStatus
  revision:number; ended?:number; attempt:number; sequence?:number; result?:string
}
export const receiptLabels:Record<ReceiptStatus,string>={get queued(){return tr('已分配')},get started(){return tr('已接手')},get submitted(){return tr('已提交')},get accepted(){return tr('已确认收到')},get returned(){return tr('已退回')},get blocked(){return tr('需处理')},get failed(){return tr('调用失败')},get cancelled(){return tr('已撤回')},get reported(){return tr('已汇报')}}
export interface Decision extends Gate {
  blocked:string[]; recommendation?:string; snoozeUntil?:number; readAt?:number; version?:number
}
export interface Handoff {
  id:string;at:number;actor:string;from:string;to:string;revision:number
  reason:string;summary:string;cycle:number;task?:string;fromActor?:string;fromName?:string;toName?:string
  files?:Record<string,string>;sources?:{label:string;seq:number}[]
}
export interface Journal {
  requirements?:Requirement[]
  holds?:Decision[]
  receipts?:Receipt[]
  handoffs?:Handoff[]
  specVersion?:number
  limits?:string[]
  constraintVersion?:number
  answers?:{task:string;body:string;gate:string;at:number}[]
}
export function impact(r:Pick<Room,'cards'>,task?:string){
  const pending=r.cards.filter(c=>c.state!=='done')
  if(!task)return pending.map(c=>c.id)
  const blocked=new Set([task])
  // Input order need not be a topological order.
  for(let n=0;n<r.cards.length;n++){
    const size=blocked.size
    for(const c of pending)if(c.deps.some(d=>blocked.has(d)))blocked.add(c.id)
    if(blocked.size===size)break
  }
  return [...blocked]
}
export function decisions(r:Room):Decision[]{
  if(r.status==='cancelled'||r.status==='finished')return []
  const local=r.holds??[]
  return r.status==='waiting'&&r.gate&&!local.some(d=>d.id===r.gate!.id)?[{...r.gate,blocked:impact(r)},...local]:local
}
export function localWaiting(r:Room,id?:string){return !!id&&r.holds?.some(h=>h.blocked.includes(id))}
export function isGate(r:Room,id?:string){
  return !!id&&(r.gate?.id===id||r.holds?.some(h=>h.id===id))
}
export function requirementFiles(r:Room,cards:Card[]){
  const selection:Record<string,string|null>={}
  if(!cards.length)return {...r.files}
  for(const c of cards)for(const change of c.changes)selection[change.path]=r.files[change.path]??null
  return selection
}
export function evidence(r:Room,req:Requirement){
  const cards=r.cards.filter(c=>req.tasks.includes(c.id))
  const selected=cards.length?cards:r.cards
  const files=requirementFiles(r,cards)
  const last=r.checks.at(-1)
  const run=last?.passed&&last.revision===r.fileRevision&&last.tests>0?last:undefined
  const linked=run?.examples?.filter(hit=>hit.id===req.id&&hit.count>0&&
    !!r.files[hit.path]&&Object.hasOwn(files,hit.path)&&cards.some(c=>c.changes.some(d=>d.path===hit.path&&d.after===r.files[d.path])))??[]
  const proof=req.confirmation
  let state:ProofState='open'
  if(!selected.length||!selected.every(c=>c.state==='done')||cards.length!==req.tasks.length)state='open'
  else if(proof&&proof.cycle===r.cycle&&Object.keys(files).length===Object.keys(proof.files).length&&
    Object.entries(files).every(([path,sha])=>proof.files[path]===sha))state='confirmed'
  else if(proof)state='stale'
  else if(cards.some(c=>c.changes.some(d=>files[d.path]!==d.after)))state='stale'
  else if(req.method==='boundary'||req.method==='manual'||!cards.length)state='verify'
  else if(req.method==='test')state=linked.length?'tested':'verify'
  else state='reviewed'
  return {cards,files,state,run,linked}
}
export function incomplete(r:Room) {
  return (r.requirements??[]).filter(req=>['open','verify','stale'].includes(evidence(r,req).state)).length
}
export function fallbackCriteria(cards:Card[]){
  return cards.map((card):Requirement=>({id:'K'+card.id,body:card.acceptance,method:'review',source:'plan',tasks:[card.id],revision:1}))
}
export function priority(g:Pick<Decision,'type'|'blocked'|'reason'>){
  const high=g.type==='recovery'||/权限|风险|敏感|授权|不可逆|删除|凭据|安全|泄露|\b(?:permissions?|risk|sensitive|authori[sz]\w*|irreversible|delet\w*|credentials?|security|leak\w*)\b/i.test(g.reason)
  return (high?10000:0)+g.blocked.length*10+({error:6,decision:5,budget:4,repair:3,plan:2,recovery:1})[g.type]
}
