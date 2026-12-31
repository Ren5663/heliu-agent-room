import {language,type Language} from './language.ts'
import {tr} from './i18n.ts'
import type {Journal} from './journal.ts'
import {decisions,incomplete,priority} from './journal.ts'
import {forecast} from './progress.ts'

export const roomVersion='2.3.0'
export type Provider = 'codex' | 'antigravity' | 'claude'
export const providerIds=['codex','antigravity','claude'] as const
export const binaries={codex:'codex',antigravity:'agy',claude:'claude'} as const
export type Engine = 'live' | 'demo'
export type Role = 'draft' | 'discuss' | 'plan' | 'work' | 'review' | 'check' | 'audit' | 'answer' | 'triage' | 'mediate' | 'report'
export type Phase = 'draft' | 'discuss' | 'plan' | 'work' | 'check' | 'audit' | 'done'
export type Status = 'running' | 'paused' | 'waiting' | 'cancelled' | 'finished'
export type CheckMode = 'auto' | 'node' | 'python' | 'static'
export type GateType = 'plan' | 'decision' | 'budget' | 'error' | 'repair' | 'recovery'
export type MessageKind = 'goal' | 'discussion' | 'plan' | 'submit' | 'approve' | 'revise' | 'question' | 'answer' | 'handoff' | 'note' | 'system' | 'start' | 'error' | 'check' | 'finish' | 'decision' | 'conflict'
export const skillNames={get core(){return tr('复杂开发')},get architecture(){return tr('架构规划')},get ui(){return tr('界面交互')},get test(){return tr('测试验证')},get docs(){return tr('文档内容')},get analysis(){return tr('调研分析')},get other(){return tr('通用工作')}}
export type Skill=keyof typeof skillNames
export const effortNames={
  get none(){return tr('关闭')},get minimal(){return tr('极低')},get low(){return tr('低')},get medium(){return tr('中')},get high(){return tr('高')},get xhigh(){return tr('很高')},get max(){return tr('最高')},get ultra(){return tr('超高')},get persistent(){return tr('持续')}
} as const
export type Effort=keyof typeof effortNames
export type Thinking=Effort|'auto'|''
export interface ModelChoice {
  id:string
  label:string
  levels:Effort[]
  defaultEffort?:Effort
}
export interface ModelRequest {
  provider:Provider
  model:string
  effort?:Effort
  backupFor?:Provider
  adaptive?:boolean
  reason?:string
}
export interface Member {
  id: string
  name: string
  provider: Provider
  role: string
  model: string
  effort?:Thinking
  strengths?: Skill[]
  avoid?: Skill[]
}
export interface Options {
  dispatch?:'auto'|'single'|'team'
  discussionRounds:number
  sessions: 'thread' | 'isolated'
  check: CheckMode
  askPlan: boolean
  maxTurns: number
  maxRepairs: number
  parallel: number
  timeoutSec: number
}
export interface Setup {
  title: string
  goal: string
  engine: Engine
  team: Member[]
  leader?: string
  options: Options
  source: string
}
export type TeamSetup=Pick<Setup,'team'|'leader'|'options'>
export interface TeamPreset extends TeamSetup {
  id:string
  name:string
  rev:number
  updatedAt:number
  preferred:boolean
}
export interface InputFile { path: string; content: string }
export interface CreateInput extends Partial<Omit<Setup, 'options'>> {
  goal: string
  files?: InputFile[]
  options?: Partial<Options>
  fork?: string
}
export type Manifest = Record<string, string>
export interface Change { path: string; before: string | null; after: string | null }
export interface PlanItem {
  id: string
  title: string
  owner: string
  brief: string
  acceptance: string
  paths: string[]
  deps: string[]
  category?: Skill
  reason?: string
  serialized?: string[]
  criteria?:string[]
}
export interface Card extends PlanItem {
  state: 'todo' | 'review' | 'done'
  reviewer: string
  attempts: number
  rounds: number
  exchanges: number
  previousOwner?:string
  escalation?:string
  guidance?:{at:number;by:string;owner:string;reason:string;action:'continue'|'assign'|'block';message:string}
  context: string[]
  feedback: string
  submission: string
  verdict: string
  changes: Change[]
  completedAt?: number
}
export interface Question {
  id: string
  from: string
  to: string
  body: string
  task?: string
  answer?: string
}
export interface Supplement {
  id:string
  at:number
  cycle:number
  kind:'update'|'question'|'suggestion'
  body:string
  target?:string
  to?:string
  files:Manifest
  state:'queued'|'applied'|'answered'|'replanned'|'waiting'
  response?:string
  handledBy?:string
  clarification?:string
}
export interface Run {
  id: string
  key: string
  kind: Role
  actor: string
  task?: string
  question?: string
  supplement?: string
  startedAt: number
  pid?: number
  request?:ModelRequest
}
export type Job = Omit<Run, 'id' | 'startedAt' | 'pid' | 'request'>
export interface Failure { reason: string; count: number; retryAt: number }
export interface Gate {
  recommendation?:string
  readAt?:number
  snoozeUntil?:number
  version?:number
  at?:number
  id: string
  type: GateType
  reason: string
  task?: string
  actor?: string
  runKey?: string
  supplement?: string
}
export interface Usage {
  turns: number
  samples?: number
  received: number
  input: number
  output: number
  ms: number
}
export interface CheckResult {
  mode: CheckMode
  name: string
  at: number
  duration: number
  passed: boolean
  tests: number
  /** Only real, successful named cases reported by the isolated runner. */
  examples?:{id:string;path:string;count:number}[]
  exit: number | null
  log: string
  revision: number
}
/** A missing suite and a failed run require different next steps. Older hosts
 * can include unsuccessful Python cases in the total of a failed check. */
export function testEvidence(check:Pick<CheckResult,'passed'|'tests'|'exit'>) {
  if(check.passed&&check.tests>0)return tr('{0} 项测试通过',check.tests)
  if(check.exit==null)return tr('未运行程序测试')
  if(check.exit===0)return check.tests?tr('部分测试组没有用例通过'):tr('没有用例通过')
  return tr('用例失败或运行出错')
}
export interface Room extends Setup, Journal {
  /** Language for scheduled turns. Rooms from earlier versions used Chinese. */
  language?:Language
  assistant?:import('./assistant.ts').Assignment
  id: string
  createdAt: number
  cycleStartedAt?: number
  finishedAt?: number
  updatedAt: number
  rev: number
  teamRev?: number
  posts?: number
  lookups?: Record<string,{requests:string[];count:number}>
  cycle: number
  status: Status
  phase: Phase
  gate?: Gate
  archived: boolean
  draft: string
  previousProposals?:{draft:string;advice:Record<string,string>}[]
  advice: Record<string, string>
  plan: string
  cards: Card[]
  questions: Question[]
  inbox?: Supplement[]
  queue?: {id:string;body:string;at:number;auto:boolean}[]
  initialLimits?: Pick<Options,'maxTurns'|'maxRepairs'>
  routing?: 'single'|'team'
  notices: string[]
  active: Run[]
  failures: Record<string, Failure>
  quotaUntil?: number
  checks: CheckResult[]
  repairs: number
  turns: number
  usage: Record<string, Usage>
  latest?:Record<string,ModelRequest & {kind:Role;at:number}>
  sessions: Record<string, {id:string; provider:Provider; external?:string; started:number}>
  original: Manifest
  files: Manifest
  fileRevision: number
  conclusion: string
}
export interface Message {
  seq: number
  room: string
  at: number
  kind: MessageKind
  actor: string
  body: string
  task?: string
  to?: string
  replyTo?:number
  link?: string
  run?: string
  request?:ModelRequest
  cycle: number
}
export type Note = Pick<Message,'kind'|'actor'|'body'> & Partial<Pick<Message,'task'|'to'|'link'|'run'|'request'|'replyTo'>>
export interface Summary extends Pick<Room,'id'|'title'|'rev'|'cycle'|'status'|'phase'|'engine'|'updatedAt'|'archived'> {
  posts?: number
  decisions?:{count:number;blocked:number;rank:number}
  proof?:{count:number;pending:number}
  reporting?:boolean
  space?:import('./assistant.ts').Space
  leader?:string
  count: number
  done: number
  busy: number
  progress?:{language?:Language;percent:number;left:string;turns:number;limit:number;active:string[];queued:number;estimate?:boolean;rateLimited?:boolean}
  attention?:{type:GateType;at:number;reason:string;task?:string;actor?:string}
}
export interface View {
  room: Room
  messages: Message[]
  earlier?:boolean
}
export interface Capability {
  installed: boolean
  issue?: 'binary'|'status'|'subscription'
  signedIn: boolean
  version: string
  help: string
  models?:ModelChoice[]
  catalogAt?:number
  catalogNote?:string
}
export interface Info {
  studio?:number
  scope?:import('./studio.ts').Scope
  hostOwner?:boolean
  draftScope?:string
  assistant?:boolean
  assistantProfile?:import('./assistant.ts').AssistantProfile
  cliSetup?:boolean
  setup?:import('./hosts.ts').SetupAccess
  hostKind?:'Windows'|'macOS'|'Linux'
  presets?:TeamPreset[]
  viewer?: boolean
  tailscale?: boolean
  endpoint?: string
  certificate?: string
  deviceExpires?: number
  cli: Record<Provider, Capability>
  sandbox: boolean
  version: string
  concurrency: number
  now: number
}
export const gateTitles:Record<GateType,string>={get plan(){return tr('请确认分工')},get error(){return tr('需要处理运行错误')},get decision(){return tr('智能体需要你答复')},get recovery(){return tr('需要确认恢复')},get budget(){return tr('回合已用完')},get repair(){return tr('已达到修改次数上限')}}
export const teamDefault: Member[] = [
  { id: 'a1', name: 'Codex', provider: 'codex', get role(){return tr('统筹计划、核心实现与严谨复核')}, model: '', strengths:['core','architecture','analysis'] },
  { id: 'a2', name: 'Antigravity', provider: 'antigravity', get role(){return tr('界面实现、边界测试与独立复核')}, model: '', strengths:['ui','test','docs'] }
]
export const agentChoices:Member[]=[...teamDefault,
  {id:'a3', name:'Claude',provider:'claude',get role(){return tr('审查边界、梳理方案与补齐文档')},model:'',strengths:['test','analysis','docs']}]
export function leaderOf(r:Pick<Setup,'team'|'leader'>) {return r.team.find(a=>a.id===r.leader)??r.team[0]}
export function availableTeam(cli:Info['cli']):Member[]{
  const signed=agentChoices.filter(a=>cli[a.provider]?.signedIn)
  if(!signed.length)return teamDefault
  // A newly detected third provider should not consume quota without explicit selection.
  if(signed.length>=2)return signed.slice(0,2).map((a,i)=>({...a,id:'a'+(i+1)}))
  const m=signed[0]
  return teamDefault.map((a,i)=>({...a,name:m.name+(i?tr('-复核'):''),provider:m.provider}))
}
export function membersByRole(r:Pick<Setup,'team'|'leader'>) {
  const lead=leaderOf(r)
  return [lead,...r.team.filter(m=>m.id!==lead.id)]
}
export const defaults: Options = {dispatch:'auto',discussionRounds:1,sessions:'thread',check: 'auto', askPlan: false, maxTurns: 48, maxRepairs: 4, parallel: 2, timeoutSec: 300}
export const roles: Record<Role,string> = {get draft(){return tr('评估任务范围')}, get discuss(){return tr('讨论分工')}, get plan(){return tr('整理计划')}, get work(){return tr('执行任务')}, get review(){return tr('独立复核')}, get check(){return tr('运行验收')}, get audit(){return tr('最终复核')}, get answer(){return tr('回答问题')},get triage(){return tr('处理新需求')},get mediate(){return tr('负责人协调分歧')},get report(){return tr('负责人汇报交付')}}
export const phases: Record<Phase,string> = {get draft(){return tr('提出方案')}, get discuss(){return tr('讨论分工')}, get plan(){return tr('确定计划')}, get work(){return tr('协作执行')}, get check(){return tr('自动验收')}, get audit(){return tr('最终复核')}, get done(){return tr('已交付')}}
export const states: Record<Status,string> = {get running(){return tr('进行中')}, get waiting(){return tr('待你处理')}, get paused(){return tr('已暂停')}, get finished(){return tr('已完成')}, get cancelled(){return tr('已取消')}}
export const checkNames: Record<CheckMode,string> = {get auto(){return tr('自动识别')}, get static(){return tr('静态检查与互审')}, get node(){return tr('Node.js 测试')}, get python(){return tr('Python 单元测试')}}
export const providers: Record<Provider,string> = {codex:'Codex CLI', antigravity:'Antigravity CLI',claude:'Claude Code CLI'}
export const demoGoal = ()=>tr('开发一个温度换算模块，支持摄氏、华氏双向转换。拒绝无效输入，交付边界测试和使用文档。')
export function nameOf(r: Pick<Room,'team'>, id: string) {
  return id === 'user' ? tr('我') : id === 'system' ? tr('合流') : id === 'assistant' ? tr('你的助理') : r.team.find(a=>a.id===id)?.name ?? id
}
export function isTerminal(r: Pick<Room,'status'>) { return ['finished','cancelled'].includes(r.status) }
export function needsDecision(r:Summary){
  return !r.archived&&!isTerminal(r)&&(r.status==='waiting'||!!r.decisions?.count)
}
export function summaryState(r:Summary){
  if(r.status!=='waiting'&&needsDecision(r))return tr('{0} · 等你决定',states[r.status])
  if(r.status==='finished'&&r.proof?.pending)return tr('已交付 · {0} 项待验证',r.proof.pending)
  if(r.status!=='running')return states[r.status]
  if(r.phase==='done')return tr('回复追问')
  if(r.progress?.rateLimited||r.progress?.left==='额度冷却')return tr('等待额度')
  return r.reporting?tr('负责人汇报'):phases[r.phase]
}
export function summarize(r: Room): Summary {
  const {id,title,rev,cycle,status,phase,engine,updatedAt,archived} = r
  const {percent,left,done,seconds,rateLimited}=forecast(r,updatedAt)
  const progress={language:language(),percent,left,...(seconds?{estimate:true}:{}),...(rateLimited?{rateLimited}:{}),turns:r.turns,limit:r.options.maxTurns,queued:r.queue?.length??0,
    active:r.active.map(j=>nameOf(r,j.actor)+' · '+roles[j.kind]+(j.task?' '+j.task:''))}
  const requests=decisions(r).sort((a,b)=>priority(b)-priority(a)||(a.at??0)-(b.at??0))
  const g=status==='waiting'&&r.gate?r.gate:requests[0]
  const attention=g?{type:g.type,at:g.at??updatedAt,reason:g.reason.length>160?g.reason.slice(0,159)+'…':g.reason,
    task:g.task,actor:g.actor?nameOf(r,g.actor):undefined}:undefined
  return {id,title,rev,cycle,status,phase,engine,updatedAt,archived,...(r.assistant?{space:r.assistant.space,leader:leaderOf(r).name,reporting:!!r.assistant.audit&&r.phase==='audit'}:{}),posts:r.posts??0,count:r.cards.length,done,busy:r.active.length,progress,attention,
    ...(requests.length?{decisions:{count:requests.length,blocked:requests[0].blocked.length,rank:priority(requests[0])}}:{}),
    ...(r.requirements?.length?{proof:{count:r.requirements.length,pending:incomplete(r)}}:{})}
}
export function unresolved(r: Room, c: Card) {
  return c.deps.filter(k => !r.cards.some(d=>d.id===k && d.state==='done'))
}
export function waitingForPeer(r: Room, c: Card) {return r.questions.find(q => q.task===c.id && !q.answer)}
export function changedFiles(original: Manifest, files: Manifest): Change[] {
  return [...new Set([...Object.keys(original), ...Object.keys(files)])].sort()
    .filter(p=>original[p]!==files[p])
    .map(path=>({path,before:original[path]||null,after:files[path]||null}))
}

// Some CLI schema adapters encode a single-field response inside message.
export function plainMessage(text:string) {
  if(!text.trim().startsWith('{'))return text
  try {
    const v=JSON.parse(text)
    if(typeof v.message==='string'&&v.message.trim()&&Object.keys(v).length===1)return v.message
  }catch { /* ordinary message containing braces */ }
  return text
}
