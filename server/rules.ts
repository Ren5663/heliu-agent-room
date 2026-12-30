import {tr} from './i18n.ts'
import type {Store} from './store.ts'
import type {Rule} from '../shared/studio.ts'
import type {Room} from '../shared/types.ts'
import {library} from './library.ts'
import {insist,oneOf,str,num,reusable} from './validate.ts'

export function memories(s:Store,r?:Pick<Room,'assistant'|'id'|'cycle'>,space?:string){
  const rules=library<Rule>(s,'rule').list()
  const workspace=space??r?.assistant?.space.id
  return rules.filter(v=>!v.suggested&&(!v.until||v.until>Date.now())&&
    (v.scope==='personal'||v.scope==='project'&&v.space===workspace||v.scope==='cycle'&&v.room===r?.id&&v.cycle===r?.cycle))
    .toSorted((a,b)=>['cycle','project','personal'].indexOf(a.scope)-['cycle','project','personal'].indexOf(b.scope)||b.at-a.at)
    .map(({scope,body})=>({scope,body}))
}
function safeRule(input:unknown) {
  const body=str(input,tr('约定'),600)
  insist(!/(?:密码|验证码|密钥|访问令牌|登录码|password|token|api[_ -]?key|secret)\s*[:=：是为]\s*\S|https?:\/\/\S+[@?]\S+/i.test(body),tr('长期约定里不能存放凭据或带参数的链接'))
  return reusable(body)
}
export function proposeRule(s:Store,r:Room,text:string,actor='user'){
  if(!r.assistant||r.engine!=='live'||typeof text!=='string'||!text.trim()||text.length>600)return
  text=text.trim()
  if(actor!=='user'&&(!r.team.some(a=>a.id===actor)||text.length<6||/授权|自动批准|豁免|无需确认|免审|免验|跳过|密钥|凭据|approve|grant|skip|permission/i.test(text)))return
  if(actor==='user'&&!/(以后(?:都|请|一律)|今后(?:都|请|一律)|请记住|每次都|长期约定|from now on|always remember)/i.test(text))return
  const lib=library<Rule>(s,'rule')
  const existing=lib.list()
  if(existing.length>=48||existing.some(d=>d.body===text&&(d.scope==='personal'||d.space===r.assistant!.space.id)))return
  if(actor!=='user'&&existing.filter(v=>v.suggested&&v.origin===r.id&&v.proposedBy!=='用户'&&v.proposedBy!=='User').length>=3)return
  try{safeRule(text)}catch{return}
  const row=s.db.prepare("SELECT seq FROM events WHERE room=? AND json_extract(data,'$.actor')=? AND json_extract(data,'$.cycle')=? ORDER BY seq DESC LIMIT 1").get(r.id,actor,r.cycle)
  const seq=row?Number(row.seq):undefined
  lib.save({body:text,scope:'project',space:r.assistant.space.id,suggested:true,origin:r.id,seq,proposedBy:actor==='user'?tr('用户'):r.team.find(v=>v.id===actor)?.name+' · '+actor})
}
export function changeRule(s:Store,data:Record<string,unknown>){
  const rules=library<Rule>(s,'rule')
  if(data.action==='remove')return rules.remove(data)
  const prev=data.id?rules.current(data):undefined
  const scope=oneOf(data.scope,['personal','project','cycle'] as const,tr('记忆范围'))
  const body=safeRule(data.body)
  const room=data.room?s.get(str(data.room,tr('协作空间'),36,36)):undefined
  const space=scope==='project'?str(data.space,tr('项目'),36,36):undefined
  if(space)insist(s.list().some(r=>r.space?.id===space),tr('项目不存在'),404)
  if(scope==='cycle')insist(room&&room.cycle===data.cycle&&!room.archived,tr('任务有变化，请刷新后重试'),409)
  const until=data.until?num(data.until,Date.now()+60000,Date.now()+3660*86400000,tr('有效期')):undefined
  const origin=prev?.origin??(data.origin?s.get(str(data.origin,tr('来源'),36,36)).id:undefined)
  const seq=prev?.seq??(origin&&!prev&&data.seq?num(data.seq,1,Number.MAX_SAFE_INTEGER,tr('来源位置')):undefined)
  if(seq)insist(origin&&s.db.prepare('SELECT 1 FROM events WHERE room=? AND seq=?').get(origin,seq),tr('约定的来源已变化'),409)
  const all=rules.list().filter(x=>x.id!==prev?.id&&!x.suggested)
  insist(all.reduce((n,r)=>n+r.body.length,0)+body.length<=10000,tr('约定超过 10,000 字，请精简或清理旧记录'))
  return rules.save({body,scope,space,room:scope==='cycle'?room?.id:undefined,cycle:scope==='cycle'?room?.cycle:undefined,until,origin,seq,proposedBy:prev?.proposedBy},prev,64)
}
