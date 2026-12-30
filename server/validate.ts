import {tr} from './i18n.ts'
import {containsCredential,unsafeToRemember} from '../shared/secrets.ts'
import { randomUUID, createHash } from 'node:crypto'
import { defaults, demoGoal, teamDefault, skillNames } from '../shared/types.ts'
import { allowedModel, levels } from '../shared/models.ts'
import type { Member, Room, PlanItem, InputFile, CheckMode, Manifest, Skill } from '../shared/types.ts'

export const limits = { total: 12*1024*1024, single: 384*1024, count: 1800, plan: 32, writes: 24, body: 20*1024*1024 }
export class ClientError extends Error {
  status: number
  constructor(message:string, status=400) {super(message); this.status=status}
}
export function insist(cond:unknown, message:string, status=400): asserts cond {
  if (!cond) throw new ClientError(message,status)
}
export const uid=()=>randomUUID()
export const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
export function obj(x:unknown):Record<string,unknown> {
  insist(x!==null && typeof x==='object' && !Array.isArray(x),tr('需要 JSON 对象'))
  return x as Record<string,unknown>
}
export function str(x:unknown, name:string, max=3000, min=1) {
  insist(typeof x==='string' && x.trim().length>=min && x.length<=max && !x.includes('\0'),tr('{0} 需要 {1}–{2} 个字符',name,min,max))
  insist(!containsCredential(x),tr('检测到疑似登录链接、配对码或密钥，请移除凭据后重试'))
  return x.trim()
}
// Extra checks for long-lived text and data forwarded to another machine.
// General source-code files have different rules and keep the normal validator.
export function reusable(text:string){
  insist(!unsafeToRemember(text),tr('检测到疑似凭据或带授权的链接，请移除后重试'))
  return text
}
export function num(x:unknown, min:number, max:number, name:string) {
  insist(typeof x==='number' && Number.isInteger(x) && x>=min && x<=max,tr('{0} 必须在 {1}–{2} 之间',name,min,max))
  return x
}
export function oneOf<T extends string>(x:unknown, values:readonly T[], name:string):T {
  insist(typeof x==='string' && values.includes(x as T),tr('未知的{0}。可选值为 {1}',name,values.join(' / ')))
  return x as T
}
export function safePath(input: unknown, scope=false):string {
  const p=str(input,tr('文件路径'),220)
  const clean=scope && p.endsWith('/') ? p.slice(0,-1) : p
  insist(p===input && p===p.normalize('NFC') && !/[\x00-\x1f\x7f\\:*?"<>|\u202a-\u202e\u2066-\u2069]/u.test(clean),tr('不支持该路径中的特殊字符'))
  for (const part of clean.split('/')) {
    insist(part!=='' && !Object.hasOwn(Object.prototype,part) && part!=='.' && part!=='..' && !/[. ]$/.test(part) && !part.startsWith(' ') && Buffer.byteLength(part)<=220,tr('路径无效 · {0}',p))
    insist(!/^(?:\.git|\.hg|\.svn|\.ssh|\.codex|\.claude|\.gemini|\.agents|\.config|\.npmrc|\.pypirc|\.github|\.env.*|\.netrc|\.aws|\.kube|node_modules|__pycache__|id_rsa|id_ed25519|credentials?\.json|auth\.json|.*\.(?:key|p12|pfx|pem|kdbx)|(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?)$/i.test(part),tr('这个目录或敏感文件不参与协作 · {0}',p))
  }
  return p
}
export function safeContent(content:unknown):string {
  insist(typeof content==='string' && !content.includes('\0') && Buffer.byteLength(content)<=limits.single,tr('仅支持不超过 384 KiB 的 UTF-8 文本文件'))
  insist(!containsCredential(content),tr('文件疑似包含凭据，请清理后重试'))
  return content
}
export function manifestGuard(files:Manifest, size:(sha:string)=>number) {
  const paths=Object.keys(files)
  insist(paths.length<=limits.count,tr('每个协作空间最多容纳 {0} 个文件',limits.count))
  let bytes=0
  const seen=new Set<string>()
  for(const p of paths) {
    safePath(p)
    bytes+=size(files[p])
    const key=p.toLowerCase()
    insist(!seen.has(key),tr('文件路径仅大小写不同，请统一命名'))
    seen.add(key)
  }
  insist(bytes<=limits.total,tr('文件总量超过 12 MiB，请仅提供相关模块'))
  for(const p of seen) {
    let next=p.indexOf('/')
    while(next!==-1) {
      insist(!seen.has(p.slice(0,next)),tr('文件名与目录名冲突'))
      next=p.indexOf('/',next+1)
    }
  }
}
export function inputs(x:unknown):InputFile[] {
  insist(Array.isArray(x) && x.length<=limits.count,tr('请提供文件列表'))
  const used=new Set<string>()
  let total=0
  return x.map(item=>{
    const f=obj(item)
    const path=safePath(f.path)
    const content=safeContent(f.content)
    total+=Buffer.byteLength(content)
    insist(total<=limits.total,tr('资料总量超过 12 MiB'))
    insist(!used.has(path),tr('输入文件重名'))
    used.add(path)
    return {path,content}
  })
}
export function member(x:unknown, i:number):Member {
  const a=obj(x)
  const name=str(a.name,tr('智能体名称'),26)
  insist(/^[\p{L}\p{N}_-]+$/u.test(name) && !/^(?:all|everyone|system|我|全员|user|assistant|主bot|合流|heliu|me|你的助理|助理)$/i.test(name),tr('智能体名称请使用中英文、数字、下划线或短横线，并避开系统保留名'))
  const model=str(a.model??'',tr('模型'),96,0)
  insist(!model || allowedModel.test(model),tr('模型标识格式无效。'))
  const effort=oneOf(a.effort??'',['','auto',...levels] as const,tr('思考强度'))
  insist(!effort||model,tr('请先选择模型，再设置思考强度。'))
  const tags=(v:unknown)=>{
    if(v===undefined)return []
    insist(Array.isArray(v)&&v.length<=Object.keys(skillNames).length,tr('工作偏好无效'))
    return [...new Set(v.map(k=>oneOf(k,Object.keys(skillNames) as Skill[],tr('工作类型'))))]
  }
  const strengths=tags(a.strengths),avoid=tags(a.avoid)
  insist(!strengths.some(k=>avoid.includes(k)),tr('擅长与不接手的类型不能重复'))
  return {id:'a'+(i+1), name, provider:oneOf(a.provider,['codex','antigravity','claude'] as const,tr('智能体 CLI')),role:str(a.role,tr('分工描述'),260),model,...(effort?{effort}:{}),strengths,avoid}
}
export function setup(value:unknown) {
  const x=obj(value)
  const engine=oneOf(x.engine??'live',['live','demo'] as const,tr('运行模式'))
  const demo=engine==='demo'
  const goal=demo?demoGoal():str(x.goal,tr('任务目标'),12000)
  const title=demo?tr('温度换算工具 · 演示'):str(x.title||goal.split('\n')[0].slice(0,32),tr('标题'),72)
  const members=demo ? teamDefault : x.team??teamDefault
  insist(Array.isArray(members) && members.length>=2 && members.length<=6,tr('请选择 2–6 个智能体'))
  const team=members.map(member)
  insist(new Set(team.map(a=>a.name.toLowerCase())).size===team.length,tr('智能体名称不能重复'))
  const leader=demo?'a1':oneOf(x.leader??team.find(a=>a.provider==='codex')?.id??team[0].id,team.map(a=>a.id),tr('负责人'))
  const opt={...defaults,...obj(x.options??{})}
  insist(typeof opt.askPlan==='boolean',tr('计划确认开关无效'))
  const options={
    dispatch:demo?'auto' as const:oneOf(opt.dispatch,['auto','single','team'] as const,tr('分工方式')),
    discussionRounds:demo?1:num(opt.discussionRounds,1,3,tr('方案讨论轮数')),
    sessions:demo?'isolated' as const:oneOf(opt.sessions,['thread','isolated'] as const,tr('会话模式')),
    askPlan:opt.askPlan,
    check:demo?'auto' as CheckMode:oneOf<CheckMode>(opt.check,['auto','node','python','static'],tr('验收方式')),
    maxTurns:num(opt.maxTurns,6,240,tr('回合上限')),
    maxRepairs:num(opt.maxRepairs,0,16,tr('修改次数上限')),
    parallel:Math.min(team.length,num(opt.parallel,1,6,tr('并发数'))),
    timeoutSec:num(opt.timeoutSec,20,1800,tr('单个回合超时'))
  }
  const files=demo?[]:inputs(x.files??[])
  const fork=!demo && x.fork ? str(x.fork,tr('来源'),64) : ''
  insist(!fork||!files.length,tr('沿用历史成果时，请勿同时添加文件'))
  return {engine,goal,title,team,leader,options,files,fork}
}
export function overlap(a:PlanItem,b:PlanItem) {
  return a.paths.some(p=>b.paths.some(q=>{
    const x=p.toLowerCase(),y=q.toLowerCase()
    return x===y||x.endsWith('/')&&y.startsWith(x)||y.endsWith('/')&&x.startsWith(y)
  }))
}
export function validatePlan(x:unknown, room:Room):PlanItem[] {
  insist(Array.isArray(x) && x.length>0 && x.length<=limits.plan,tr('计划需要 1–{0} 张任务卡',limits.plan))
  const ids=room.team.map(a=>a.id)
  const items:PlanItem[]=x.map(raw=>{
    const t=obj(raw)
    const id=str(t.id,tr('任务 ID'),8)
    insist(/^T[1-9]\d{0,2}$/.test(id),tr('任务 ID 格式为 T1、T2 等'))
    insist(Array.isArray(t.paths) && t.paths.length>=1 && t.paths.length<=18,tr('每张任务卡需要 1–18 个路径或目录范围'))
    insist(Array.isArray(t.deps) && t.deps.length<x.length,tr('请为每个任务提供有效依赖数组'))
    const category=oneOf(t.category??'other',Object.keys(skillNames) as Skill[],tr('工作类型'))
    const owner=oneOf(t.owner,ids,tr('智能体'))
    const actor=room.team.find(a=>a.id===owner)!
    insist(!actor.avoid?.includes(category),tr('{0} 设置为不接手{1}，请调整分工',actor.name,skillNames[category]))
    const reason=str(t.reason??(tr('符合 {0} 的职责 · {1}',actor.name,actor.role)),tr('分工依据'),400)
    const criteria=Array.isArray(t.criteria)?[...new Set(t.criteria.map(k=>str(k,tr('验收项'),12)))].slice(0,32):undefined
    return {id,...(criteria?.length?{criteria}:{}),title:str(t.title,tr('任务名'),100),brief:str(t.brief,tr('任务说明'),2400),owner,category,reason,acceptance:str(t.acceptance,tr('验收标准'),1600),paths:[...new Set(t.paths.map(p=>safePath(p,true)))],deps:[...new Set(t.deps.map(d=>str(d,tr('依赖'),8)))]}
  })
  const keys=new Set(items.map(t=>t.id))
  insist(keys.size===items.length,tr('计划中任务号重复'))
  for(const item of items) insist(item.deps.every(k=>k!==item.id && keys.has(k)),tr('{0} 存在无效依赖',item.id))
  const pending=[...items], done=new Set<string>(),ordered:PlanItem[]=[]
  while(pending.length) {
    const i=pending.findIndex(t=>t.deps.every(k=>done.has(k)))
    insist(i!==-1,tr('任务之间出现循环依赖'))
    const item=pending.splice(i,1)[0]
    const ancestors=new Set<string>()
    const visit=(id:string)=>{if(!ancestors.has(id)){ancestors.add(id);items.find(c=>c.id===id)?.deps.forEach(visit)}}
    item.deps.forEach(visit)
    for(const other of ordered){
      if(!overlap(other,item))continue
      insist(other.title.trim().toLowerCase()!==item.title.trim().toLowerCase()&&other.brief!==item.brief,tr('工作内容和可修改范围重复，请合并为一个任务'))
      if(!ancestors.has(other.id)){
        item.deps.push(other.id)
        item.serialized??=[]
        item.serialized.push(other.id)
      }
    }
    done.add(item.id)
    ordered.push(item)
  }
  return items
}
