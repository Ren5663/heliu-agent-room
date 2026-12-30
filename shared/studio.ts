import type {Language} from './language.ts'
import {tr} from './i18n.ts'
import type {Provider,Room,Summary,TeamSetup,MessageKind,Member} from './types.ts'
import type {Decision} from './journal.ts'

export interface Entry {id:string;rev:number;at:number}
export interface Rule extends Entry {
  body:string
  scope:'personal'|'project'|'cycle'
  space?:string
  room?:string
  cycle?:number
  until?:number
  suggested?:boolean
  proposedBy?:string
  origin?:string
  seq?:number
}
export interface Duplicate {
  delivered?:boolean
  previous?:string
  changes?:string[]
  id:string
  room?:string
  cycle?:number
  title:string
  reason:string
  updated:number
  state:string
}
export interface Focus {
  id:string;title:string;cycle:number;rev:number;status:Room['status'];decision:Decision;local:boolean
}
export interface SearchHit {
  type:'message'|'assistant'|'file'|'criterion'|'room'|'task'
  validity?:'current'|'superseded'|'history'
  ref?:string
  title:string;body:string;at:number;room?:string;cycle?:number;seq?:number;path?:string;hash?:string;kind?:MessageKind
}
export interface BriefLine {
  at:number;room:string;title:string;cycle:number;body:string;seq?:number;kind:'delivery'|'activity'|'risk'|'pause'
}
export interface Brief {
  since:number;through:number;cursor:number;items:BriefLine[];more:boolean
}
export interface Alerts {
  language?:Language
  enabled:boolean;quiet:boolean;from:string;to:string;daily:boolean;start:string;zone:string;rev:number
}
export const defaultAlerts:Alerts={enabled:true,quiet:true,from:'22:00',to:'08:00',daily:false,start:'08:00',zone:'UTC',rev:0}
export interface RoutePlan {
  group:string; backup?:Pick<Member,'model'|'provider'|'effort'>
  limit:number
}
export type Routes=Record<Provider,RoutePlan>
export interface Routing {
  rev:number;routes:Routes;cooldown:number;reserve:number
}
export interface Availability {
  group:string;until:number;reason:'quota'|'login';provider:Provider
  // A denial needs a separate acknowledgment, even if the CLI still has a login.
  review?:string
}
export interface Workflow extends Entry,TeamSetup {
  language?:Language
  name:string;goal:string;steps?:string;checklist:string;variables:string[]
  schedule?:{every:'daily'|'weekly'|'once';at:string;zone:string;weekday:number;date:string;active:boolean;values:Record<string,string>}
  lastSlot?:string;last?:string;lastRoom?:string;missed?:number;failures?:number
  runs?:{at:number;detail:string;room?:string}[]
}
export type WorkspaceGrant='view'|'download'|'comment'|'approve'|'delegate'
export interface Scope {spaces:string[];rights:WorkspaceGrant[];until:number}
export interface DeviceListItem {id:string;name:string;created:number;expires:number;viewer:number;scope?:Scope;current:boolean}
export interface Mark {
  kind:'text'|'image'|'pdf';path:string;hash:string;text:string
  line?:number;end?:number;page?:number;quote?:string
  area?:{x:number;y:number;w:number;h:number}
  done?:boolean
}
export interface Annotation extends Entry {
  room:string;cycle:number;targetCycle:number;supplement?:string;marks:Mark[]
}
export interface Aside extends Entry {
  language?:Language
  room:string;cycle:number;actor:string;revision:number;replyTo?:number;question:string
  state:'queued'|'busy'|'answered'|'failed'
  response?:string
}
export interface Dashboard {
  focus:Focus[];brief:Brief;alerts:Alerts
  rules:Rule[];routes:Routing;unavailable:Availability[];workflows:Workflow[]
}
export interface CompositeRoom {
  room:string;title:string;cycle:number;revision:number;summary:Summary
}
export function timeAt(now:number,zone:string){
  const values=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hourCycle:'h23',hour:'2-digit',minute:'2-digit'}).formatToParts(now).map(x=>[x.type,x.value]))
  return {date:values.year+'-'+values.month+'-'+values.day,time:values.hour+':'+values.minute}
}
export function quiet(a:Alerts,now:number){
  const time=timeAt(now,a.zone).time
  return a.quiet&&(a.from===a.to||(a.from<a.to?time>=a.from&&time<a.to:time>=a.from||time<a.to))
}

export type Structure='project'|'compare'
export type Checkpoint=Pick<import('./journal.ts').Requirement,'body'|'method'>
export interface Stage {
  id:string;title:string;goal:string;shared:string[];checklist:Checkpoint[]
  inputs:{from:string;paths:string[]}[]
  sources?:{from:string;room:string;cycle:number;revision:number;files:Record<string,string>}[]
  room?:string;stale?:string;history?:string[];candidateCycle?:number
}
export interface Program extends Entry,TeamSetup {
  language?:Language
  mode:Structure;title:string;goal:string;nodes:Stage[];checklist:Checkpoint[]
  space:import('./assistant.ts').Space
  files:Record<string,string>
  source?:{room:string;cycle:number;revision:number}
  status:'draft'|'active'|'paused'|'error'|'complete'|'chosen';issue?:string
  winner?:{room:string;cycle:number;revision:number;next:string}
}
export interface StageReport {
  node:string;room?:string;cycle?:number;revision?:number;rev?:number
  turns:number;budget?:number;historical?:boolean;status?:Room['status'];pending:number;done:number;changes:number
  tests?:number;verified?:boolean;check?:string
  criteria:{body:string;method:Checkpoint['method'];state:import('./journal.ts').ProofState}[]
  waiting?:string;files?:string[]
}
export interface ProgramView {
  program:Program;results:StageReport[];permitted:boolean;done:number;total:number
}
export type ProgramItem=Pick<Program,'id'|'title'|'status'|'mode'|'rev'|'at'|'issue'>&{done:number;total:number;permitted:boolean}

export interface Inspector {
  platform:'Windows'|'macOS'|'Linux'; arch:string; agent:Pick<Member,'provider'|'model'|'effort'>
}
export type InspectionState='sending'|'waiting'|'absent'|'busy'|'done'|'failed'|'revoked'
export interface Inspection extends Entry,Inspector {
  direction:'in'|'out';job:string;state:InspectionState
  room?:string;cycle?:number;revision?:number;files:Record<string,string>;question:string
  report?:string;created:number;identity:string;digest:string
}
export interface Offer extends Inspector {
  id:string;expires:number;identity:string;previous?:string
}
export interface InspectionList {
  records:(Inspection&{connected:boolean})[]
  offers:{id:string;expires:number;received?:string;provider:Provider}[]
}
export const inspectionStatus:Record<InspectionState,string>={get sending(){return tr('核对送达状态')},get waiting(){return tr('等待设备')},get absent(){return tr('对方未接收')},get busy(){return tr('只读检查中')},get done(){return tr('已收到意见')},get failed(){return tr('未完成')},get revoked(){return tr('已撤销')}}

export type CheckStatus='unknown'|'pending'|'success'|'failure'
export const checkState:Record<CheckStatus,string>={get unknown(){return tr('未核实')},get pending(){return tr('进行中')},get success(){return tr('成功')},get failure(){return tr('失败')}}
export interface Repository {
  repo:string;pr:number;tag?:string;workflow?:string
}
export interface CheckGroup {
  sha:string;status:CheckStatus;count:number;failed:number;incomplete:boolean
}
export interface Publication {
  id:number;tag:string;sha:string;verified:boolean;pre:boolean;published:number
  assets:{id:number;name:string;size:number;digest?:string}[]
  key:string
}
export interface Snapshot {
  head:CheckGroup;merge?:CheckGroup;closed:boolean;merged:boolean
  build:{sha:string;status:CheckStatus;run?:number}
  conflict?:boolean
  review?:{approved:number;changes:number;comments:number;previous:number}
  release?:Publication;at:number
}
export function followProblem(v:Snapshot){
  if(v.build.status==='failure')return v.build.sha
  if(v.merge?.status==='failure')return v.merge.sha
  if(!v.closed&&!v.merged&&(v.head.status==='failure'||v.conflict||v.review?.changes))return v.head.sha
}
export interface Watch extends Entry,Repository {
  room:string;cycle:number;revision:number;title:string
  last?:Snapshot;issue?:string;attempt?:number
  sign?:{key:string;notes:string;at:number}
  alerted?:string[];corrections?:{sha:string;cycle:number;at:number}[]
}
export interface WatchView extends Watch {automatic:boolean;refreshAfter:number}
