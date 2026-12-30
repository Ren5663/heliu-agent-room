import {tr} from './i18n.ts'
import {randomUUID} from 'node:crypto'
import type {RunError} from './process.ts'
import {providerIds,providers} from '../shared/types.ts'
import type {Provider,Info,Job,Room} from '../shared/types.ts'
import {selectionError} from '../shared/models.ts'
import type {Routing,Availability,Routes,RoutePlan} from '../shared/studio.ts'
import {getLocal,setLocal} from './library.ts'
import type {Store} from './store.ts'
import {member,num,obj,str,insist} from './validate.ts'

export function routeRules(s:Store):Routing{
  return getLocal(s,'routes',{rev:0,cooldown:15,reserve:0,routes:Object.fromEntries(providerIds.map(p=>[p,{group:p,limit:6}])) as Routes})
}
export function saveRoutes(s:Store,data:Record<string,unknown>,cli:Info['cli']){
  const previous=routeRules(s)
  insist(previous.rev===data.rev,tr('调度设置已修改，请重新查看'),409)
  const routes={} as Routes
  for(const p of providerIds){
    const value=obj(obj(data.routes)[p])
    const group=str(value.group,tr('共享额度组'),32)
    insist(/^[\p{L}\d_-]+$/u.test(group),tr('额度组使用汉字、字母、数字、下划线或短横线'))
    const rule:RoutePlan={group,limit:num(value.limit,1,6,tr('共享并发数'))}
    if(value.backup){
      const {provider,model,effort}=member({...obj(value.backup),name:tr('备用'),role:tr('临时接手')},0)
      insist(provider!==p,tr('额度耗尽时请使用其他已授权的 CLI'))
      insist(cli[provider].signedIn,tr('备用 CLI 需要先登录'))
      const problem=selectionError({model,provider,effort},cli[provider])
      insist(!problem,problem)
      rule.backup={provider,model,effort}
    }
    routes[p]=rule
  }
  for(const rule of Object.values(routes)){
    if(rule.backup)insist(routes[rule.backup.provider].group!==rule.group,tr('备用模型不能与主模型共用已经耗尽的额度组'))
    rule.limit=Math.min(...Object.values(routes).filter(p=>p.group===rule.group).map(p=>p.limit))
  }
  const changed=providerIds.some(p=>routes[p].backup&&JSON.stringify(routes[p].backup)!==JSON.stringify(previous.routes[p].backup))
  insist(!changed||data.authorize===true,tr('启用备用模型前请明确允许资料发送到选定的备用 CLI'))
  const current:Routing={routes,reserve:num(data.reserve,0,8,tr('复核预留')),cooldown:num(data.cooldown,1,1440,tr('等待分钟数')),rev:previous.rev+1}
  setLocal(s,'routes',current)
  return current
}
export function unavailable(s:Store,now=Date.now()){
  return getLocal<Availability[]>(s,'unavailable',[]).filter(v=>v.reason==='login'||v.until>now)
}
export function markUnavailable(s:Store,p:Provider,fault:NonNullable<RunError['fault']>){
  const rules=routeRules(s),group=rules.routes[p].group
  const reason=fault==='quota'?'quota':'login'
  const until=reason==='login'?0:Date.now()+rules.cooldown*60000
  const before=unavailable(s)
  // A later expired login from another in-flight session must not clear a denial.
  if(fault==='login'&&before.some(v=>v.provider===p&&v.review))return
  const rows=before.filter(v=>!(v.provider===p&&v.reason===reason))
  setLocal(s,'unavailable',[...rows,{group,until,reason,provider:p,review:fault==='restricted'?randomUUID():undefined}])
}
export function accountReviewed(s:Store,data:Record<string,unknown>,cli:Info['cli']){
  insist(data.confirmed===true,tr('请先核实服务商通知和账号授权'))
  const rows=unavailable(s)
  const current=rows.find(v=>v.provider===data.provider&&v.reason==='login'&&v.review&&v.review===data.review)
  insist(current,tr('暂停状态已变化，请重新查看'),409)
  insist(cli[current.provider].signedIn,tr('仍未检测到有效授权，请先完成官方登录'),409)
  setLocal(s,'unavailable',rows.filter(v=>v!==current))
  return {id:current.provider}
}
export function refreshLogins(s:Store,cli:Info['cli']){
  const old=unavailable(s),fresh=old.filter(v=>v.reason!=='login'||v.review||!cli[v.provider].signedIn)
  if(fresh.length!==old.length)s.atomic(()=>setLocal(s,'unavailable',fresh))
}
export function capacityFor(s:Store,running:(Provider|undefined)[],cli?:Info['cli']){
  const rules=routeRules(s),down=unavailable(s)
  const busy=(p:Provider)=>running.filter(x=>x&&rules.routes[x].group===rules.routes[p].group).length>=rules.routes[p].limit
  const route=(p:Provider,allowBackup=true)=>{
    const current=rules.routes[p]
    const login=down.find(row=>row.provider===p&&row.reason==='login')
    const until=Math.max(0,...down.filter(v=>v.reason==='quota'&&rules.routes[v.provider].group===current.group).map(v=>v.until))
    const b=allowBackup&&current.backup
    if(login?.review)return {problem:tr('{0} 因服务商拒绝访问而暂停。请在工作台的“登录与会话”中核实。',providers[p])}
    if(login)return {problem:tr('{0} 的授权已失效。请由主机所有者登录并重新检测。',providers[p])}
    if(until&&b&&cli?.[b.provider].signedIn&&!selectionError(b,cli[b.provider])){
      const other=rules.routes[b.provider].group
      if(!down.some(v=>v.provider===b.provider||v.reason==='quota'&&rules.routes[v.provider].group===other)){
        if(busy(b.provider))return {until:Math.min(until,Date.now()+30000)}
        return {backup:b}
      }
    }
    if(until)return {until,cooling:true}
    if(busy(p))return {until:Date.now()+30000}
    return {}
  }
  // Collect only real quota deadlines. Short probes for a parallel slot
  // are not evidence of throttling or a provider reset time.
  const cooldowns=new Set<number>()
  const wait=(r:Room,job:Job)=>{
    if(job.actor==='system'||r.engine!=='live')return 0
    const result=route(r.team.find(m=>m.id===job.actor)!.provider)
    if(result.until&&result.cooling)cooldowns.add(result.until)
    return result.until??0
  }
  return {route,wait,cooldowns,reserve:rules.reserve}
}
