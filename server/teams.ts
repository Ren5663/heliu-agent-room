import {tr} from './i18n.ts'
import type {Store} from './store.ts'
import type {Info,TeamPreset} from '../shared/types.ts'
import {selectionError} from '../shared/models.ts'
import {insist,str,setup,uid,oneOf} from './validate.ts'

export function listTeams(s:Store):TeamPreset[]{
  return s.db.prepare('SELECT data FROM teams').all().map(row=>JSON.parse(String(row.data)) as TeamPreset)
    .sort((a,b)=>Number(b.preferred)-Number(a.preferred)||b.updatedAt-a.updatedAt)
}
const key=(v:string)=>v.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim()
export function changeTeam(s:Store,cmd:Record<string,unknown>,cli:Info['cli']){
  return s.atomic(()=>{
    const op=oneOf(cmd.op,['save','default','remove'] as const,tr('常用团队操作'))
    const all=listTeams(s)
    const id=cmd.id===undefined?undefined:str(cmd.id,tr('团队编号'),40)
    const old=all.find(p=>p.id===id)
    if(op!=='save'||id!==undefined)insist(old&&cmd.rev===old.rev,tr('此团队已更改或移除，请重新选择'),409)
    if(op==='remove'){
      s.db.prepare('DELETE FROM teams WHERE id=?').run(old!.id)
      return {id:old!.id,rev:old!.rev+1}
    }
    let next:TeamPreset
    const now=Date.now()
    if(op==='save'){
      insist(old||all.length<24,tr('最多保存 24 支常用团队'))
      const name=str(cmd.name,tr('团队名称'),42)
      insist(!all.some(p=>p.id!==id&&key(name)===key(p.name)),tr('已有同名团队，请更换名称或更新原有团队'),409)
      // Whitelist configuration only. Never copy goals, room IDs, files,
      // messages, active provider sessions or per-cycle budget extensions.
      insist(Array.isArray(cmd.team),tr('请提供智能体和分工'))
      const {team,leader,options}=setup({goal:tr('常用团队'),team:cmd.team,leader:cmd.leader,options:cmd.options})
      for(const m of team){
        const problem=selectionError(m,cli[m.provider])
        insist(!problem,m.name+' · '+problem,409)
      }
      next={id:id??uid(),rev:(old?.rev??0)+1,name,team,leader,options,preferred:old?.preferred??false,updatedAt:now}
    }else{
      insist(typeof cmd.value==='boolean',tr('请选择是否默认使用'))
      next={...old!,rev:old!.rev+1,preferred:cmd.value,updatedAt:now}
    }
    const persist=(p:TeamPreset)=>s.db.prepare('INSERT INTO teams(id,data) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(p.id,JSON.stringify(p))
    if(next.preferred)for(const t of all){
      if(t.preferred&&t.id!==next.id)persist({...t,preferred:false,rev:t.rev+1})
    }
    persist(next)
    return {id:next.id,rev:next.rev}
  })
}
