import type {Scope,WorkspaceGrant} from '../shared/studio.ts'
import type {Store} from './store.ts'
import type {Engine} from './engine.ts'
import type {Room,Summary} from '../shared/types.ts'
import {obj,insist,num,oneOf,str} from './validate.ts'

export function readScope(s:Store,raw:unknown,now=Date.now()):Scope|undefined{
  if(raw===undefined)return
  const data=obj(raw)
  insist(Array.isArray(data.spaces)&&data.spaces.length>0&&data.spaces.length<=32,'受限设备须指定 1–32 个工作空间')
  const known=new Set(s.list().flatMap(r=>r.space?[r.space.id]:[]))
  const spaces=[...new Set(data.spaces.map(id=>str(id,'工作空间编号',36,36)))]
  insist(spaces.every(id=>known.has(id)),'所选工作空间不存在',409)
  insist(Array.isArray(data.rights)&&data.rights.length<=5,'设备权限列表无效')
  const rights:WorkspaceGrant[]=['view']
  for(const row of data.rights){
    const right=oneOf(row,['view','comment','download','delegate','approve'] as const,'设备权限')
    if(!rights.includes(right))rights.push(right)
  }
  return {rights,spaces,until:now+num(data.hours,1,720,'有效小时数')*3600000}
}
export function accessible(scope:Scope|undefined,r:Pick<Summary,'space'>,right:WorkspaceGrant='view'){
  return !scope||!!(r.space&&scope.spaces.includes(r.space.id)&&scope.rights.includes(right)&&scope.until>Date.now())
}
export function canAccess(s:Store,scope:Scope|undefined,id:string,right:WorkspaceGrant='view'){
  if(!scope)return true
  const rec=s.db.prepare('SELECT summary FROM rooms WHERE id=?').get(id)
  return !!rec&&accessible(scope,JSON.parse(String(rec.summary)),right)
}
export function visibleRoom(room:Room,scope?:Scope) {
  if(!scope)return room
  if(!scope.rights.includes('download')){
    room.files={}
    room.original={}
    delete room.lookups
    for(const v of room.requirements??[])if(v.confirmation)v.confirmation.files={}
    for(const m of room.inbox??[])m.files={}
    for(const c of room.cards){c.changes=[];c.context=[]}
    for(const check of room.checks){check.log='';delete check.examples}
  }
  // A restricted copy cannot refer to a different room or native directories.
  room.source='项目授权'
  delete room.handoffs
  room.sessions={}
  delete room.queue
  if(room.assistant){
    delete room.assistant.origin
    delete room.assistant.program
    delete room.assistant.planner
    delete room.assistant.usage
    delete room.assistant.requirements
    room.assistant.request=''
    if(room.assistant.report)delete room.assistant.report.directory
  }
  return room
}
export function scopedAction(s:Store,e:Engine,scope:Scope,id:string,data:Record<string,unknown>){
  insist(canAccess(s,scope,id),'未找到协作室',404)
  const r=s.get(id)
  insist(data.cycle===r.cycle,'任务已变化，请刷新',409)
  if(data.op==='comment'){
    insist(scope.rights.includes('comment')&&!r.archived,'没有评论权限',403)
    const body=str(data.body,'评论',2000)
    return s.update(id,tx=>tx.note({actor:'system',kind:'note',body:'项目评论（无操作授权） · '+body}))
  }
  if(data.op==='resolve'){
    insist(scope.rights.includes('approve'),'没有审批权限',403)
    const gate=r.holds?.find(d=>d.id===data.gate)??r.gate
    insist(gate&&gate.id===data.gate&&['decision','plan'].includes(gate.type),'只能答复当前问题或确认分工',403)
    if(gate.type==='plan')insist(r.rev===data.rev,'分工已变化，请重新核对',409)
    return e.control(id,{op:'resolve',gate:data.gate,body:data.body,cycle:r.cycle})
  }
  insist(scope.rights.includes('delegate')&&data.op==='assign','没有调整分工权限',403)
  insist(r.rev===data.rev,'分工已变更，请先刷新',409)
  return e.control(id,{op:'assign',task:data.task,to:data.to,cycle:r.cycle})
}
