import {tr} from './i18n.ts'
import type {GateType,Member,ModelRequest,Provider,Skill} from './types.ts'

/** IDs are minted by the host. Names are presentation only and never form paths. */
export interface Space { id:string; name:string }
export interface Assignment {
  space:Space
  request:string
  origin?:number
  program?:{id:string;node:string;checklist?:import('./studio.ts').Checkpoint[]}
  requirements?:import('./journal.ts').Requirement[]
  usage?:{input:number;output:number}
  reason:string
  category:Skill
  planner?:ModelRequest
  audit?:{message:string;actor:string;revision:number}
  report?:{message:string;actor:string;at:number;directory?:string}
}
export type AssistantKind='request'|'reply'|'dispatch'|'plan'|'followup'|'decision'|'status'|'delivery'|'cancel'
export interface AssistantMessage {
  seq:number
  at:number
  actor:'user'|'assistant'
  kind:AssistantKind
  body:string
  room?:string
  title?:string
  cycle?:number
  request?:string
  parent?:number
  program?:string
  clarification?:boolean
  space?:Space
  leader?:string
  gate?:{id:string;type:GateType;at?:number}
  delivery?:{count:number;changes:number;check:string;tests:number;revision:number;actor:string;report:string}
  files?:string[]
  model?:ModelRequest
  usage?:{input:number;output:number}
}
export interface PendingRequest {
  id:string
  at:number
  seq:number
  state:'queued'|'planning'|'failed'
  title:string
  planner:ModelRequest
  reason?:string
}
export interface AssistantFeed {
  messages:AssistantMessage[]
  pending:PendingRequest[]
  earlier:boolean
}
export interface AssistantProfile {rev:number;model?:AssistantModel}
export type AssistantModel=Pick<Member,'provider'|'model'|'effort'>
export const categoryLabels:Record<Skill,string>={
  get core(){return tr('开发')},get architecture(){return tr('架构')},get ui(){return tr('设计')},get test(){return tr('测试')},get analysis(){return tr('调研')},get docs(){return tr('文档')},get other(){return tr('项目')}
}
export const sessionLabels:Record<Provider,string>={codex:'Codex',antigravity:'Antigravity',claude:'Claude'}
export function workPath(space:Space,room:string){return 'workspaces/'+space.id+'/'+room}
export function mergeFeed(old:AssistantFeed|undefined,fresh:AssistantFeed,cursor:number):AssistantFeed{
  if(!old||!cursor)return fresh
  const entries=new Map(old.messages.map(m=>[m.seq,m]))
  for(const m of fresh.messages)entries.set(m.seq,m)
  // A history request can finish after new messages have arrived.
  return {messages:[...entries.values()].sort((a,b)=>a.seq-b.seq),
    pending:cursor<0?old.pending:fresh.pending,earlier:cursor<0?fresh.earlier:old.earlier}
}

const duties:{name:string;role:string;strengths:Skill[]}[]=[
  {get name(){return tr('统筹')},get role(){return tr('统筹计划、负责复杂实现、协调分歧')},strengths:['architecture','core','analysis']},
  {get name(){return tr('复核')},get role(){return tr('独立复核、验证边界、整理文档')},strengths:['test','docs','analysis']},
  {get name(){return tr('开发')},get role(){return tr('实现核心功能，关注接口和集成')},strengths:['core','architecture']},
  {get name(){return tr('交互')},get role(){return tr('界面、交互和易用性')},strengths:['ui','test']},
  {get name(){return tr('调研')},get role(){return tr('需求调研、方案比较和风险分析')},strengths:['analysis','architecture']},
  {get name(){return tr('文档')},get role(){return tr('使用指南、示例和验收说明')},strengths:['docs','test']}
]
export function sessions(ids:Provider[]):Member[]{
  return ids.map((provider,i)=>{
    const {name,role,strengths}=duties[i]
    return {id:'a'+(i+1),name:sessionLabels[provider]+'-'+name,role,strengths,provider,model:''}
  })
}
