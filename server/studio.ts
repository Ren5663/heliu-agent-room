import {tr} from './i18n.ts'
import type {Engine} from './engine.ts'
import type {Store} from './store.ts'
import type {Annotation,Aside,Dashboard,Rule} from '../shared/studio.ts'
import {leaderOf} from '../shared/types.ts'
import {alerts,brief,inbox,readBrief,updateAlerts} from './focus.ts'
import {find,around} from './find.ts'
import {library} from './library.ts'
import {changeRule} from './rules.ts'
import {accountReviewed,routeRules,unavailable,saveRoutes} from './routing.ts'
import {askAside} from './asides.ts'
import {annotations} from './annotations.ts'
import {workflows,changeWorkflow,tickWorkflows,dailyBrief} from './workflows.ts'
import {advancePrograms,changeProgram,listPrograms,readProgram} from './programs.ts'
import {changeWatch,watchList} from './publications.ts'
import {observe} from './conversation.ts'
import {insist,str} from './validate.ts'

export function dashboard(s:Store):Dashboard{
  return {focus:inbox(s),brief:brief(s),alerts:alerts(s),rules:library<Rule>(s,'rule').list(),
    workflows:workflows(s),routes:routeRules(s),unavailable:unavailable(s)}
}
export function study(s:Store,data:Record<string,unknown>){
  if(data.op==='workflows')return workflows(s)
  if(data.op==='watches')return watchList(s)
  if(data.op==='programs')return listPrograms(s)
  if(data.op==='program')return readProgram(s,data)
  if(data.op==='context')return around(s,data)
  if(data.op==='search')return find(s,data)
  if(data.op==='detail'){
    const r=s.get(str(data.room,tr('协作空间'),36))
    return {notes:library<Annotation>(s,'note').list().filter(v=>v.room===r.id),
      asides:library<Aside>(s,'aside').list().filter(v=>v.room===r.id)}
  }
  if(data.op==='focus')return inbox(s)
  if(data.op==='brief')return brief(s)
  if(data.op==='today')return brief(s,Date.now(),true)
}
function acknowledge(s:Store,data:Record<string,unknown>){
  const current=s.get(str(data.room,tr('协作空间'),36,36))
  const r=current.cycle===data.cycle?current:s.past(current.id,Number(data.cycle))
  insist(r.status==='finished'&&r.assistant?.report&&r.cycle===data.cycle&&r.fileRevision===data.revision,tr('没有找到此版本的已交付结果'),409)
  const row=s.db.prepare("SELECT seq FROM conversation WHERE (body->>'$.room')=? AND (body->>'$.cycle')=? AND (body->>'$.kind')='delivery'").get(r.id,r.cycle)
  if(row)return {id:r.id,rev:Number(row.seq),existing:true}
  observe(s,r,{kind:'finish',actor:leaderOf(r).id,to:'assistant',body:r.assistant.report.message})
  s.notifyAssistant()
  return {id:r.id,rev:r.rev,existing:false}
}
export function studio(e:Engine,data:Record<string,unknown>){
  const s=e.store
  switch(data.op){
    case 'watch':return changeWatch(e,data)
    case 'plan':return changeProgram(e,data)
    case 'acknowledge':return acknowledge(s,data)
    case 'readBrief':return readBrief(s,data)
    case 'alerts':return updateAlerts(s,data)
    case 'rule':return changeRule(s,data)
    case 'workflow':return changeWorkflow(e,data)
    case 'aside':return askAside(s,data)
    case 'annotate':return annotations(e,data)
    case 'accountReviewed':return accountReviewed(s,data,e.config.capabilities!())
    case 'routes':return saveRoutes(s,data,e.config.capabilities!())
    default:insist(false,tr('未找到协作操作'),404)
  }
}
export function tick(e:Engine){
  if(e.closed)return
  advancePrograms(e)
  tickWorkflows(e)
  dailyBrief(e.store)
}
