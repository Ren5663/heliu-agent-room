import {language} from '../shared/language.ts'
import {inLanguage} from './language.ts'
import {tr} from './i18n.ts'
import type {Store} from './store.ts'
import type {Engine} from './engine.ts'
import type {Workflow} from '../shared/studio.ts'
import {quiet,timeAt} from '../shared/studio.ts'
import {getLocal,library,setLocal} from './library.ts'
import {insist,num,obj,oneOf,str,setup,reusable} from './validate.ts'
import {alerts,briefText,timeName,zoneName} from './focus.ts'
import {readSpec} from './journal.ts'
import {post} from './conversation.ts'
import {redact} from './process.ts'

const field=/\{\{\s*([\p{L}\d_-]{1,30})\s*\}\}/gu
type Schedule=NonNullable<Workflow['schedule']>
type Auto={schedule:Schedule;since:number}
const key=(id:string)=>'workflow:'+id

// Schedules and parameter values are grants of model budget on this host only.
// Backup exports the templates but never the grants or previous input values.
export function workflows(s:Store){
  return library<Workflow>(s,'workflow').list().map(w=>({...w,schedule:getLocal<Auto|null>(s,key(w.id),null)?.schedule}))
}
function values(w:Workflow,data:unknown){
  const supplied=obj(data??{})
  return Object.fromEntries(w.variables.map(name=>[name,reusable(str(Object.hasOwn(supplied,name)?supplied[name]:undefined,name,1200))]))
}
function record(w:Workflow,detail:string,now:number,room?:string){
  const log={at:now,detail,room}
  return {...w,last:detail,lastRoom:room??w.lastRoom,runs:[log,...(w.runs??[])].slice(0,12)}
}
function execute(e:Engine,w:Workflow,input:unknown,when:number,slot?:string){
  const s=e.store
  const params=values(w,input)
  const fill=(text:string)=>text.replace(field,(_,name:string)=>params[name])
  const goal=fill(w.goal)+(w.steps?tr('\n参考步骤\n')+fill(w.steps):'')+(w.checklist?tr('\n验收要求\n')+fill(w.checklist):'')
  insist(goal.length<=12000,tr('代入变量后目标过长'))
  if(slot&&w.lastRoom){
    const r=s.get(w.lastRoom)
    insist(['finished','cancelled'].includes(r.status),tr('上次任务尚未结束，没有重复分配'))
  }
  const result=e.assistant({op:'create',title:w.name,goal,team:w.team,options:w.options,leader:w.leader,guard:!!slot,spaceName:w.name})
  if(w.checklist){
    const checks=fill(w.checklist).split('\n').map(body=>body.trim()).filter(Boolean)
    const criteria=checks.map(body=>({body,method:/测试|test\b/i.test(body)?'test':'review'}))
    s.update(result.id,tx=>{tx.room.requirements=readSpec(criteria)})
  }
  const updated=record(w,slot?tr('定时执行'):tr('手动执行'),when,result.id)
  library<Workflow>(s,'workflow').save({...updated,lastSlot:slot??w.lastSlot,failures:0},w)
  return result
}
export function changeWorkflow(e:Engine,data:Record<string,unknown>,now=Date.now()){
  const s=e.store,lib=library<Workflow>(s,'workflow')
  if(data.action==='save'){
    const prev=data.id?lib.current(data):undefined
    const from=prev??s.get(str(data.room,tr('协作空间'),36,36))
    const name=reusable(str(data.name,tr('流程名称'),48))
    const goal=str(data.goal,tr('任务模板'),9200)
    const steps=str(data.steps??'',tr('参考步骤'),3000,0)
    const checklist=str(data.checklist??'',tr('验收清单'),2400,0)
    insist(checklist.split('\n').filter(v=>v.trim()).length<=32&&checklist.split('\n').every(x=>x.length<=600),tr('最多 32 条验收要求，每条最多 600 字'))
    insist(!/(?:密码|验证码|密钥|访问令牌|password|token|api[_ -]?key|secret)\s*[:=：]\s*\S/i.test([goal,steps,checklist].join('\n')),tr('模板中不能保存凭据'))
    reusable([goal,steps,checklist].join('\n'))
    const variables=Array.from(new Set(Array.from((goal+'\n'+steps+'\n'+checklist).matchAll(field),m=>m[1])))
    insist(variables.length<=12&&!variables.some(x=>Object.hasOwn(Object.prototype,x)||/密码|令牌|密钥|验证码|口令|pass(?:phrase|word)|api[_-]?key|secret|token/i.test(x)),tr('变量名称无效或超过 12 项'))
    const {team,leader,options}=setup({team:from.team,leader:from.leader,options:from.options,goal})
    if(prev)setLocal(s,key(prev.id),undefined)
    return lib.save({language:language(),name,goal,steps,checklist,variables,team,leader,options,runs:prev?.runs},prev,32)
  }
  const w=lib.current(data)
  if(data.action==='remove'){
    setLocal(s,key(w.id),undefined)
    return lib.remove(data)
  }
  if(data.action==='start')return execute(e,w,data.values,now)
  if(data.action==='pause'){
    setLocal(s,key(w.id),undefined)
    return lib.save({...w,last:tr('已关闭定时任务')},w)
  }
  insist(data.action==='schedule'&&data.confirm===true,tr('请先核对定时运行的主机、时区和额度'))
  const every=oneOf(data.every,['daily','weekly','once'] as const,tr('周期'))
  const zone=zoneName(data.zone),at=timeName(data.time)
  const weekday=every==='weekly'?num(data.weekday,0,6,tr('星期')):0
  const date=every==='once'?str(data.date,tr('日期'),10,10):''
  const current=timeAt(now,zone)
  if(every==='once'){
    const iso=new Date(date+'T00:00:00Z')
    insist(/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(iso.getTime())&&iso.toISOString().slice(0,10)===date&&date+' '+at>current.date+' '+current.time,tr('请选择将来的有效日期和时间'))
  }
  const schedule:Schedule={every,at,zone,weekday,date,active:true,values:values(w,data.values)}
  setLocal(s,key(w.id),{since:now,schedule})
  return lib.save({...w,language:language(),last:tr('已启用定时任务'),lastSlot:undefined,failures:0},w)
}
function due(auto:Auto,now:number){
  const rule=auto.schedule,current=timeAt(now,rule.zone)
  let date=rule.date
  if(rule.every!=='once'){
    const dt=new Date(current.date+'T00:00:00Z')
    if(current.time<rule.at)dt.setUTCDate(dt.getUTCDate()-1)
    if(rule.every==='weekly')dt.setUTCDate(dt.getUTCDate()-(dt.getUTCDay()-rule.weekday+7)%7)
    date=dt.toISOString().slice(0,10)
  }
  const slot=date+' '+rule.at
  const since=timeAt(auto.since,rule.zone)
  if(slot<=since.date+' '+since.time||slot>current.date+' '+current.time)return
  return {slot,missed:slot!==current.date+' '+current.time}
}
export function tickWorkflows(e:Engine,now=Date.now()){
  const s=e.store,lib=library<Workflow>(s,'workflow')
  for(const w of lib.list()){
    const auto=getLocal<Auto|null>(s,key(w.id),null)
    if(!auto||!auto.schedule.active)continue
    const d=due(auto,now)
    if(!d||d.slot<=(w.lastSlot??''))continue
    inLanguage(w.language,()=>{
      const off=()=>{if(auto.schedule.every==='once')setLocal(s,key(w.id),undefined)}
      try{
        s.atomic(()=>{
          if(d.missed){
            const entry=record(w,tr('已错过 {0}，不再补跑',d.slot),now)
            lib.save({...entry,lastSlot:d.slot,missed:(w.missed??0)+1},w)
            post(s,{actor:'assistant',kind:'status',body:tr('“{0}” · {1}',w.name,entry.last)})
          }else execute(e,w,auto.schedule.values,now,d.slot)
          off()
        })
      }catch(error){
        s.atomic(()=>{
          const failures=(w.failures??0)+1,reason=redact(error instanceof Error?error.message:tr('定时任务执行失败')).slice(0,180)
          const detail=reason+(failures>=3?tr('。连续失败，已关闭定时任务。'):'')
          lib.save({...record(w,detail,now),lastSlot:d.slot,failures},w)
          if(failures>=3)setLocal(s,key(w.id),undefined)
          off()
          post(s,{actor:'assistant',kind:'status',body:tr('“{0}”未启动 · {1}',w.name,detail)})
        })
      }
    })
  }
}
export function dailyBrief(s:Store,now=Date.now()){
  const a=alerts(s)
  if(!a.enabled||!a.daily||quiet(a,now))return
  const current=timeAt(now,a.zone)
  if(current.time<a.start||getLocal(s,'daily','')>=current.date)return
  inLanguage(a.language,()=>s.atomic(()=>{
    setLocal(s,'daily',current.date,true)
    if(s.db.prepare("SELECT 1 FROM events WHERE (data->>'$.at')>=? AND json_extract(data,'$.kind')!='start' LIMIT 1").get(now-86400000)){
      post(s,{actor:'assistant',kind:'status',body:tr('过去 24 小时 · {0}',current.date)+'\n'+briefText(s,now,true)})
    }
  }))
}
