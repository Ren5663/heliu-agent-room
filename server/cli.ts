import {tr} from './i18n.ts'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import type { Execution } from './process.ts'
import { execute, RunError, tempDir } from './process.ts'
import type { Capability, Member, Provider, Role } from '../shared/types.ts'
import {skillNames} from '../shared/types.ts'
import {binaries as binary} from '../shared/types.ts'
import {allowedModel,isEffort} from '../shared/models.ts'
import {discover} from './catalog.ts'
import {locate} from './paths.ts'

const string={type:'string'}
const strings={type:'array',items:string}
function form(properties:Record<string,object>){
  return {type:'object',properties,required:Object.keys(properties),additionalProperties:false}
}
const choice=(...values:string[])=>({type:'string',enum:values})
const card=form({id:string,title:string,brief:string,owner:string,category:choice(...Object.keys(skillNames)),reason:string,acceptance:string,criteria:strings,paths:strings,deps:strings})
const edit=form({path:string,op:choice('write','replace','delete'),find:string,content:string})
export function schema(role:Role|'intake'|'outline'):object {
  const base={message:string}
  const proposal={memorySuggestion:string}
  const decision={scope:choice('task','room'),recommendation:string}
  switch(role) {
    case 'outline':{
      const checklist={type:'array',items:form({body:string,method:choice('manual','test','review','boundary')})}
      return form({title:string,checklist,nodes:{type:'array',items:form({title:string,goal:string,checklist,shared:strings,
        inputs:{type:'array',items:form({from:string,paths:strings})}})}})
    }
    case 'intake':return form({...base,action:choice('reply','clarify','dispatch','progress'),seats:choice('2','3','4','fixed'),title:string,space:string,
      category:choice(...Object.keys(skillNames)),leader:string,criteria:{type:'array',items:form({body:string,method:choice('manual','test','review','boundary')})}})
    case 'draft':return form({...base,route:choice('single','team','inspect'),read:strings,tasks:{type:'array',items:card}})
    case 'discuss':case 'report':return form({...base,...proposal})
    case 'triage':return form({...base,...proposal,action:choice('respond','apply','replan','block')})
    case 'mediate':return form({...base,...decision,action:choice('continue','assign','block'),to:string})
    case 'plan': return form({...base,tasks:{type:'array',items:card}})
    case 'work': return form({...base,...decision,action:choice('submit','inspect','ask','handoff','block'),to:string,read:strings,edits:{type:'array',items:edit}})
    case 'review': case 'audit':return form({...base,...proposal,...decision,decision:choice('pass','revise','block','inspect'),read:strings})
    default:return form(base)
  }
}
export interface Output {
  data:unknown
  thread?:string
  usage?:{input:number;output:number}
}
export interface Invocation extends Execution {
  agent:Member
  prompt:string
  kind:Role|'intake'|'outline'
  session?:{dir:string;thread?:string}
  workspace?:string
}
function diagnosis(reason:string, code:number|null) {
  // Match against the private reason. Only fixed messages leave this function.
  const txt=reason
  // A refusal is never a reason to retry or reroute this person's account.
  if(/account.{0,35}(?:disabled|deactivated|suspended|banned|restricted)|suspended.{0,30}access|(?:access|service).{0,35}suspended|terms of service|violat(?:es|ion of).{0,24}policy|(?:http(?:\/[\d.]+)?|status(?:_?code)?|code|error|denied)["']?\s*[:=]?\s*["']?403\b|\bforbidden\b|permission_denied|\b403\b.*(?:access|denied)/i.test(txt)){
    return new RunError(tr('服务商拒绝访问，已暂停这个智能体。请本人核实官方通知和授权，再前往工作台的“登录与会话”。'),false,'restricted')
  }
  if(/\beffort\b|reasoning[_ -]level|reasoning[_ -]effort/i.test(txt)&&/invalid|unknown|support|conflict|--effort|available|adjustable/i.test(txt))return new RunError(tr('模型或思考强度不兼容。请刷新列表，调整智能体设置后重试'),false)
  if(/invalid model selection|not a valid model|invalid value.*--model/i.test(txt))return new RunError(tr('模型标识不可用，请刷新列表后重新选择'),false)
  if(/not logged|sign[ -]?in|authentication|unauthoriz|login required|invalid_grant|401\b/i.test(txt)) return new RunError(tr('CLI 登录或授权已失效，请用运行服务的账号重新登录'),false,'login')
  // A deleted CLI session cannot be restored by retrying the same id. Leave
  // every other session (including the same account) and the accepted files alone.
  if(/\b(?:conversation|session|thread)(?:\s+(?:with\s+)?id)?\s+[\\"' :=]*[a-f0-9-]{8,48}[\\"']*\s+(?:was\s+)?not found\b|\bno (?:conversation|session|thread|rollout) found (?:with|for)\b/i.test(txt)){
    return new RunError(tr('找不到原 CLI 会话。点“检查智能体和模型”，在对应智能体的“模型与思考强度”中选择“使用新会话”，再重试。会保留已通过的文件和群聊记录。'),false)
  }
  if(/quota|usage limit|resource.exhausted|rate.limit|429\b/i.test(txt))return new RunError(tr('CLI 额度不足或请求受限，请等待恢复，或切换智能体使用的 CLI'),false,'quota')
  if(/unknown option|unexpected argument|unknown flag|flag provided but not defined/i.test(txt)) return new RunError(tr('当前 CLI 不支持所需的命令行参数，请检查版本'),false)
  if(/permission denied|access denied|untrusted workspace|not trusted/i.test(txt))return new RunError(tr('CLI 拒绝访问，请核对登录和工作区权限'),false)
  if(/model (?:not found|is not supported|is not available)|unsupported.model|invalid.model/i.test(txt))return new RunError(tr('所选模型不可用，请修改智能体的模型标识'),false)
  if(/ECONN|network|timed out|connection|unavailable|stream disconnected|503\b/i.test(txt)) return new RunError(tr('CLI 与模型服务连接失败，请检查网络或稍后重试'))
  return new RunError(tr('CLI 本回合未成功（退出码 {0}）。请在主机检查版本和授权',code??tr('未知')))
}
function parsed(s:unknown) {
  if(typeof s!=='string')return s
  try{return JSON.parse(s.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''))}
  catch {throw new RunError(tr('CLI 输出不符合 JSON 协议，下个回合请只输出指定字段'))}
}
export function decode(provider:Provider,out:string,err:string,code:number|null):Output {
  let thread:string|undefined
  let result:unknown, final=false, usage:Output['usage']
  // A generic closing event must not erase a prior refusal in the stream.
  const errors:string[]=[]
  function count(u:{input_tokens?:number;output_tokens?:number}|undefined) {
    if(!u||!Number.isSafeInteger(u.input_tokens)||!Number.isSafeInteger(u.output_tokens))return
    usage={input:Math.max(0,u.input_tokens!),output:Math.max(0,u.output_tokens!)}
  }
  // Claude JSON is one document. The other clients stream newline-separated events.
  const failure=(value:unknown)=>typeof value==='string'?value:JSON.stringify(value??'')
  const lines=provider==='claude'?[out.trim()]:out.split('\n')
  for(const line of lines){
    if(!line.trim().startsWith('{')) continue
    let v
    try{v=JSON.parse(line)}catch{continue}
    if(provider==='codex'){
      if(v.type==='thread.started')thread=v.thread_id
      if(v.type==='item.completed' && v.item?.type==='agent_message') result=v.item.text
      if(v.type==='turn.completed'){final=true;count(v.usage)}
      if(v.type==='error'||v.type==='turn.failed')errors.push(failure(v))
    } else if(provider==='claude'){
      if(v.type!=='result')continue
      if(v.is_error||v.subtype!=='success'){errors.push(failure({result:v.result,error:v.error,subtype:v.subtype,status:v.status}));continue}
      result=v.structured_output??v.result
      thread=v.session_id
      final=true
      count(v.usage)
    } else {
      const res=v.event==='result'?v.result:v.status?v:null
      if(!res) continue
      if(res.status==='SUCCESS'){
        thread=res.conversation_id
        final=true
        result=res.structured_output??res.response
        count(res.usage)
      }else errors.push(failure({status:res.status,error:res.error,code:res.code,message:res.message}))
    }
  }
  if(code!==0||!final||result==null)throw diagnosis([...errors,err].join('\n'),code)
  if(typeof thread!=='string'||!/^[0-9a-f-]{32,48}$/i.test(thread))thread=undefined
  return {data:parsed(result),usage,thread}
}
export const claudeRestrictions=['--safe-mode','--disable-slash-commands','--permission-mode','dontAsk',
  '--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--tools','']
// The official CLIs retain their agent runtime. They receive one role and a
// bounded task. Only the host validates and applies proposed edits.
export const codexRestrictions=['shell_tool','unified_exec','shell_snapshot','apps','hooks','plugins','view_image','image_generation'].flatMap(name=>['--disable',name])
export const agyRestrictions={
  allowNonWorkspaceAccess:false,toolPermission:'strict',
  permissions:{deny:['read_file(*)','write_file(*)','read_url(*)','execute_url(*)','command(*)','mcp(*)']}
}
export function selectionFlags(agent:Pick<Member,'model'|'effort'>){
  if(agent.model&&!allowedModel.test(agent.model))throw new RunError(tr('模型标识格式无效。'),false)
  if(agent.effort&&(!agent.model||!isEffort(agent.effort)))throw new RunError(tr('请明确本回合的模型和思考强度'),false)
  return [...(agent.model?['--model',agent.model]:[]),...(agent.effort?['--effort',agent.effort]:[])]
}
// Read only the auth method from the official CLI's status response. Personal
// subscription credentials cannot back the third-party workflow. Never forward
// the status JSON (it can contain account and organization identifiers).
function claudeAuthIssue(text:string):Capability['issue']{
  try{
    const status=JSON.parse(text)
    if(status?.loggedIn!==true)return 'status'
    switch(status?.authMethod){
      case 'api_key':case 'api_key_helper':case 'third_party':return
      case 'claude.ai':case 'oauth_token':return 'subscription'
    }
  }catch{/* Unsupported or unrecognized CLI output. */}
  return 'status'
}
// Keep the offline publisher compatibility checks and production command in sync.
// No prompt, credentials or private state are read here.
export function invocationArgs({agent,kind,session:sticky}:Pick<Invocation,'agent'|'kind'|'session'>,schemaPath:string){
  const model=selectionFlags(agent)
  const isCodex=agent.provider==='codex'
  const isClaude=agent.provider==='claude'
  return isClaude?[
    '-p',...claudeRestrictions,'--input-format','text','--output-format','json',
    '--json-schema',JSON.stringify(schema(kind)),...model,
    ...(!sticky?['--no-session-persistence']:sticky.thread?['--resume',sticky.thread]:[])
  ]:isCodex?[
    'exec','--sandbox','read-only',...codexRestrictions,...(sticky?.thread?[]:['--no-read-memories','--no-subagents']),
    ...(sticky?.thread?['resume']:[]),'--json',...(!sticky?['--ephemeral']:[]),
    '--skip-git-repo-check','--ignore-user-config','--web-search','disabled','--output-schema',schemaPath,
    ...model,...(sticky?.thread?[sticky.thread]:[]),'-'
  ]:[
    '--no-server','--sandbox','--disable-slash-commands','--mode','plan',
    '--settings',JSON.stringify(agyRestrictions),
    '--input-format','stream-json','--output-format','stream-json','--json-schema',schemaPath,...model,
    ...(sticky?.thread?['--conversation',sticky.thread]:[])
  ]
}
export async function invoke(input:Invocation):Promise<Output> {
  const {agent,prompt,kind}=input
  const sticky=input.session
  const dir=sticky?{dir:sticky.dir,clean:()=>{}}:tempDir(input.workspace)
  if(sticky)mkdirSync(dir.dir,{recursive:true,mode:0o700})
  const schemaPath=join(dir.dir,'response.json')
  try{
    writeFileSync(schemaPath,JSON.stringify(schema(kind)),{mode:0o600})
    const args=invocationArgs(input,schemaPath)
    const isCodex=agent.provider==='codex'
    const isClaude=agent.provider==='claude'
    if(isClaude){
      // Recheck because the desktop may have switched accounts since discovery.
      const status=await execute({file:'claude',cwd:dir.dir,args:['auth','status'],signal:input.signal,
        timeout:Math.min(input.timeout,6500),maxOutput:512*1024})
      if(status.code!==0||claudeAuthIssue(status.out)){
        throw new RunError(tr('未确认 Claude API 或受支持的云服务授权，已停止本回合。请本人检查运行环境。'),false,'login')
      }
    }
    const stdin=isCodex||isClaude?prompt:JSON.stringify({event:'user',message:{content:prompt}})+'\n'
    const {out,err,code}=await execute({...input,file:binary[agent.provider],args,cwd:dir.dir,input:stdin})
    const result=decode(agent.provider,out,err,code)
    if(sticky&&!result.thread)throw new RunError(tr('CLI 未返回有效会话编号，请改用每回合独立会话'),false)
    if(sticky?.thread&&sticky.thread!==result.thread)throw new RunError(tr('CLI 返回的会话不匹配，已阻止跨会话接收'),false)
    return result
  } finally {dir.clean()}
}
export async function probe(provider:Provider,withCatalog=false):Promise<Capability> {
  const dir=tempDir()
  const file=binary[provider]
  const run=(args:string[])=>execute({file,args,cwd:dir.dir,timeout:args[0]==='--version'?4500:6500,signal:new AbortController().signal,maxOutput:512*1024})
  const help=provider==='codex'?'codex login':provider==='claude'?'claude auth login --console':'agy login'
  let version=''
  let issue:Capability['issue']='binary'
  try {
    if(!locate(file))return {version,installed:false,signedIn:false,help}
    const v=await run(['--version'])
    if(v.code!==0)throw new Error('Version')
    version=(v.out+v.err).match(/\d+\.\d+\.\d+[\w.-]*/)?.[0]??''
    issue='status'
    const status=await run(provider==='claude'?['auth','status']:['login',provider==='codex'?'status':'--status'])
    if(status.code!==0&&status.code!==1)return {version,installed:true,signedIn:false,help,issue}
    if(provider==='claude'&&status.code===0){
      const reason=claudeAuthIssue(status.out)
      if(reason)return {version,installed:true,signedIn:false,issue:reason,help}
    }
    return {version,installed:true,signedIn:status.code===0,help,...(withCatalog&&status.code===0?await discover(provider):{})}
  }catch{return {version,installed:true,signedIn:false,help,issue}}
  finally{dir.clean()}
}
