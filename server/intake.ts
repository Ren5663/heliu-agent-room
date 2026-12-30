import {language,type Language} from '../shared/language.ts'
import {inLanguage} from './language.ts'
import {tr} from './i18n.ts'
import type {Store} from './store.ts'
import type {Invocation,Output} from './cli.ts'
import type {PendingRequest,Space} from '../shared/assistant.ts'
import {categoryLabels} from '../shared/assistant.ts'
import {skillNames,leaderOf} from '../shared/types.ts'
import type {Room,Skill} from '../shared/types.ts'
import {draft,outlinePrompt} from './programs.ts'
import {briefText} from './focus.ts'
import {memories} from './rules.ts'
import {duplicates,DuplicateRequest} from './duplicates.ts'
import {readSpec} from './journal.ts'
import {isGate} from '../shared/journal.ts'
import {create} from './flow.ts'
import {post,thread,roomPost,statusLine} from './conversation.ts'
import {botMember,chooseLeader,intakePrompt,saveProfile,selectTeam,spaceFor,validateSelection} from './dispatch.ts'
import type {Host} from './dispatch.ts'
import {insist,obj,num,oneOf,setup,str,uid} from './validate.ts'
import {redact} from './process.ts'

interface Waiting extends Omit<PendingRequest,'state'> {
  language?:Language
  input:ReturnType<typeof setup>
  space?:Space
  locked?:string
  context:string[]
  auto:boolean
  structure?:'project'|'compare'
}
type State=PendingRequest['state']

const pending=(store:Store,id:string)=>{
  const row=store.db.prepare('SELECT state,data FROM intake WHERE id=?').get(id)
  insist(row,tr('该请求已处理，请查看最新消息'),409)
  return {state:String(row.state) as State,item:JSON.parse(String(row.data)) as Waiting}
}
function save(store:Store,item:Waiting,state:State){
  store.db.prepare('INSERT INTO intake(id,state,data) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,data=excluded.data')
    .run(item.id,state,JSON.stringify(item))
  store.notifyAssistant()
}
function clear(store:Store,id:string){
  store.db.prepare('DELETE FROM intake WHERE id=?').run(id)
  store.notifyAssistant()
}
function capacity(store:Store) {
  insist(store.list().filter(s=>s.status==='running').length<20,tr('已同时运行 20 个协作空间，请稍后重试'),429)
}
function prior(store:Store,seq:unknown){
  const context:string[]=[]
  let parent=seq===undefined?0:num(seq,1,Number.MAX_SAFE_INTEGER,tr('对话编号'))
  let goal=''
  for(let i=0;parent&&i<8;i++){
    const m=thread(store,parent)
    insist(!m.room&&m.parent!==parent&&(i%2===0?m.kind==='reply'&&m.actor==='assistant':m.kind==='request'&&m.actor==='user'),tr('请从助理直接回复你的消息继续追问'))
    if(m.actor==='user')goal=m.body+'\n'+goal
    context.unshift((m.actor==='user'?tr('用户'):tr('你的助理'))+' · '+m.body.slice(0,2400))
    parent=m.parent??0
  }
  return {context,goal}
}
const progress=/^(?:(?:帮我|请|查一下|看一下|看看|查看|查询|汇报|当前|所有|全部|我的|各个|现在|任务|协作空间|协作室|项目|的|一下|目前|工作|怎么样|到哪|进展|执行|实时|\/)*进度(?:如何|怎么样了?|怎样了?|呢|到哪了?|是多少|情况|有多少|还有多久|要多久|了)?|完成了多少|进展如何|还要多久|还需多久|现在到哪一步了|\/?(?:status|progress)|(?:(?:show|give)(?:me)?|check|what(?:is|['’]s))?(?:my|the|our)?(?:current|overall|task|project|team|collaboration(?:space)?)?(?:status|progress)(?:update)?|how(?:muchlonger|long(?:is)?left|(?:is|['’]s)itgoing|faralongarewe))[？?！!。.]*$/i

function query(store:Store,body:string,room?:Room,prior?:Waiting){
  const active=room?[store.list().find(v=>v.id===room.id)!]:store.list().filter(r=>!r.archived)
  const sorted=active.toSorted((a,b)=>Number(['finished','cancelled'].includes(a.status))-Number(['finished','cancelled'].includes(b.status)))
  const lines=sorted.slice(0,12).map(statusLine)
  if(!lines.length)lines.push(tr('还没有协作空间。告诉我你想完成什么，我来组建团队并跟进交付。'))
  if(sorted.length>12)lines.push(tr('另有 {0} 个协作空间，可在协作概览查看。',(sorted.length-12)))
  const apply=room?roomPost.bind(null,store,room):post.bind(null,store)
  if(!prior)apply({actor:'user',kind:'request',body})
  const seq=apply({actor:'assistant',kind:'status',body:lines.join('\n\n'),parent:prior?.seq,request:prior?.id,model:prior?.planner})
  store.notifyAssistant()
  return {id:room?.id??'',rev:seq}
}

export function receive(store:Store,host:Host,data:Record<string,unknown>,control:(id:string,data:unknown)=>Room){
  return store.atomic(()=>{
    const op=oneOf(data.op,['send','create','demo','profile','progress','follow','approve','retry','cancel'] as const,tr('助理操作'))
    if(op==='profile')return saveProfile(store,host,data)
    if(op==='retry'||op==='cancel'){
      const id=str(data.id,tr('请求标识'),36,36)
      const {state,item}=pending(store,id)
      if(op==='cancel'){
        clear(store,id)
        post(store,{actor:'assistant',kind:'cancel',body:tr('已撤回“{0}”，没有创建协作空间。',item.title),request:id,parent:item.seq})
      }else{
        insist(state==='failed',tr('请求正在处理'),409)
        const clean=setup(item.input)
        if(!host.sandbox&&clean.options.check==='auto')clean.options.check='static'
        validateSelection(host,[botMember(item.planner),...clean.team],clean.options.check)
        delete item.reason
        item.input=clean
        save(store,item,'queued')
      }
      return {id,rev:item.seq}
    }
    if(op==='demo'){
      capacity(store)
      const created=create(store,{engine:'demo'},{space:{id:uid(),name:tr('协作演示')},request:uid(),
        category:'core',reason:tr('使用固定演示脚本，不调用模型。')})
      return {id:created.id,rev:created.rev}
    }
    if(op==='approve'){
      const room=store.get(str(data.room,tr('协作空间'),36,36))
      insist(room.assistant&&room.status==='waiting'&&room.gate?.type==='plan'&&room.gate.id===data.gate&&
        room.cycle===data.cycle&&room.rev===data.rev,tr('分工有变化，请重新查看'),409)
      const result=control(room.id,{op:'resolve',cycle:room.cycle,gate:room.gate.id})
      roomPost(store,result,{actor:'assistant',kind:'followup',body:tr('已确认分工，团队开始执行。')})
      return {id:result.id,rev:result.rev}
    }
    const body=op==='progress'?tr('查看进度'):str(op==='create'?data.goal:data.body,tr('给助理的消息'),12000)
    const hasFiles=data.files!==undefined&&(!Array.isArray(data.files)||data.files.length>0)
    if(op==='send'&&!hasFiles&&/^(今日简报|工作简报|离开后进展|昨天的进展|日报|早报|晚报|\/brief|(?:today(?:['’]s)?|daily|morning|evening) brief(?:ing)?|since my last visit|what did i miss\??)$/i.test(body)){
      const parent=post(store,{actor:'user',kind:'request',body})
      const seq=post(store,{actor:'assistant',kind:'status',parent,body:briefText(store,Date.now(),!/^(?:离开后进展|\/brief|since my last visit|what did i miss\??)$/i.test(body))})
      return {id:'',rev:seq}
    }
    if(op==='progress'||!hasFiles&&!data.fork&&(op==='send'||op==='follow'&&data.kind==='question')&&progress.test(body.replace(/\s+/gu,''))){
      const r=data.room?store.get(str(data.room,tr('协作空间'),36,36)):undefined
      return query(store,body,r)
    }
    if(op==='follow'){
      const r=store.get(str(data.room,tr('协作空间'),36,36))
      insist(r.assistant&&r.engine==='live'&&!r.archived,tr('请在原协作空间处理这项任务'),409)
      insist(data.cycle===r.cycle,tr('任务已切换，请重新选择要跟进的任务'),409)
      const kind=oneOf(data.kind,['update','suggestion','question','next','resolve'] as const,tr('跟进方式'))
      if(kind==='next'||kind==='resolve')insist(!hasFiles,tr('此操作不能附加资料'))
      if(kind==='resolve')insist(typeof data.gate==='string'&&isGate(r,data.gate)&&(r.holds?.find(d=>d.id===data.gate)??r.gate)?.type==='decision',tr('请回到看板确认最新操作'),409)
      if(kind==='next')capacity(store)
      const changed=control(r.id,{op:kind==='next'||kind==='resolve'?kind:'message',kind,cycle:r.cycle,gate:data.gate,body,files:data.files})
      const blocked=changed.limits?.filter(p=>!r.limits?.includes(p))
      if(kind!=='next')roomPost(store,changed,{actor:'assistant',kind:'followup',body:blocked?.length?
        (blocked.includes('*')?tr('已停止全部后续写入。请在看板核对保护范围，确认后再恢复。'):
          tr('已保护 {0}{1}。已提交的修改仍保留，可在看板核对。',blocked.slice(0,4).join(tr('、')),(blocked.length>4?tr(' 等 {0} 处',blocked.length):''))):
        kind==='resolve'?tr('已转交你的答复，团队会继续工作。'):
        tr('已转交给负责人 {0}。{1}',leaderOf(changed).name,(changed.status==='running'?tr('收到答复后我会告诉你。'):tr('协作恢复后处理。')))})
      return {id:r.id,rev:changed.rev}
    }
    const parent=data.parent===undefined?undefined:num(data.parent,1,Number.MAX_SAFE_INTEGER,tr('对话编号'))
    const {context,goal}=prior(store,parent)
    const {input,locked,planner,auto}=selectTeam(store,host,data,goal+body)
    const space=spaceFor(store,data.space,data.spaceName)
    if(data.guard===true&&!input.fork&&!parent){
      const matches=duplicates(store,input.goal,input.files,space?.id)
      if(matches.length)throw new DuplicateRequest(matches)
    }
    const id=uid()
    if(op==='create'){
      capacity(store)
      const created=create(store,input,{space:space??{id:uid(),name:input.title.slice(0,60)},request:id,
        reason:tr('沿用你指定的会话和分工设置。'),category:'other'})
      return {id:created.id,rev:created.rev}
    }
    insist(!data.fork,tr('要沿用交付文件，请在创建协作空间时指定团队'))
    insist(Number(store.db.prepare('SELECT count(*) AS n FROM intake').get()!.n)<16,tr('你的助理有较多待处理需求。请先处理或撤回旧请求。'),429)
    const seq=post(store,{actor:'user',kind:'request',request:id,parent,body,files:input.files.slice(0,12).map(f=>f.path)})
    const structure=data.structure?oneOf(data.structure,['project','compare'] as const,tr('任务结构')):undefined
    save(store,{id,seq,language:language(),title:input.title,at:Date.now(),planner,context,space,locked,input,auto,structure},'queued')
    return {id,rev:seq}
  })
}

export function recover(store:Store) {
  store.atomic(()=>{
    for(const row of store.db.prepare("SELECT id FROM intake WHERE state='planning'").all()){
      const {item}=pending(store,String(row.id))
      item.reason=inLanguage(item.language,()=>tr('上次接收需求时服务中断，尚未创建协作空间。请核对后重试或撤回。'))
      save(store,item,'failed')
    }
  })
}
export const ready=(store:Store)=>store.db.prepare("SELECT id FROM intake WHERE state='queued' ORDER BY rowid LIMIT 1").get()?.id as string|undefined
export const outstanding=(store:Store,id:string)=>!!store.db.prepare("SELECT 1 FROM intake WHERE id=? AND state='planning'").get(id)

export async function plan(store:Store,id:string,host:()=>Host,invoke:(input:Invocation)=>Promise<Output>,signal:AbortSignal){
  const {item}=pending(store,id)
  store.atomic(()=>save(store,item,'planning'))
  const owns=()=>!signal.aborted&&outstanding(store,id)
  try{
    const {input,planner,locked,context}=item
    const agent=botMember(planner)
    const clean=setup(input)
    validateSelection(host(),[agent,...clean.team],clean.options.check)
    const out=await invoke({kind:item.structure?'outline':'intake',agent,prompt:item.structure?outlinePrompt(item.structure,clean.goal,clean.files.map(f=>f.path),memories(store,undefined,item.space?.id)):intakePrompt(clean.goal,clean.team,item.auto,locked,clean.files.map(f=>f.path),context,memories(store,undefined,item.space?.id)),
      timeout:Math.min(180,clean.options.timeoutSec)*1000,signal})
    if(!owns())return
    store.atomic(()=>{
      const result=obj(out.data)
      if(item.structure){
        if(item.auto)clean.team=clean.team.slice(0,2)
        const p=draft(store,result,item.structure,clean,clean.goal,clean.files,item.space)
        post(store,{actor:'assistant',kind:'reply',request:id,program:p.id,body:tr('我把“{0}”整理成 {1}{2}。请核对工作范围、资料和回合上限后再开始。',p.title,p.nodes.length,(p.mode==='compare'?tr(' 个独立方案'):tr(' 个关联协作空间'))),parent:item.seq,model:planner,usage:out.usage})
        clear(store,id)
        return
      }
      const action=oneOf(result.action,['reply','clarify','dispatch','progress'] as const,tr('处理需求的方式'))
      if(action==='progress'){
        insist(!clean.files.length,tr('带附件的需求应交给协作空间处理，请重试'))
        query(store,clean.goal,undefined,item)
        clear(store,id)
        return
      }
      const message=redact(str(result.message,tr('助理回复'),4000))
      if(action==='reply'||action==='clarify'){
        insist(!clean.files.length,tr('带附件的请求请交给协作空间处理，再重试'))
        post(store,{actor:'assistant',kind:'reply',clarification:action==='clarify',request:id,body:message,parent:item.seq,model:planner,usage:out.usage})
      }else{
        capacity(store)
        if(item.auto){
          const seats=oneOf(result.seats??'2',['2','3','4','fixed'] as const,tr('会话数量'))
          clean.team=clean.team.slice(0,seats==='fixed'?2:Number(seats))
        }
        validateSelection(host(),clean.team,clean.options.check)
        const skill=oneOf(result.category,Object.keys(skillNames) as Skill[],tr('工作类型'))
        const title=str(result.title||clean.title,tr('协作空间名称'),72)
        const space=item.space??{id:uid(),name:str(result.space||categoryLabels[skill]+' · '+title.slice(0,40),tr('项目名称'),60)}
        const lead=chooseLeader(clean.team,skill,str(result.leader??'',tr('建议的负责人'),16,0),locked)
        create(store,{...clean,title,leader:lead},{space,request:id,origin:item.seq,requirements:readSpec(result.criteria),category:skill,reason:message,planner,usage:out.usage})
      }
      clear(store,id)
    })
  }catch(e){
    if(!owns())return
    item.reason=redact(e instanceof Error?e.message:tr('你的助理未完成这次请求')).slice(0,480)
    store.atomic(()=>save(store,item,'failed'))
  }
}
