import {tr} from './i18n.ts'
import {incomplete} from '../shared/journal.ts'
import {changedFiles,leaderOf,summaryState} from '../shared/types.ts'
import type {Room,Note,Summary} from '../shared/types.ts'
import type {AssistantMessage,AssistantFeed,PendingRequest} from '../shared/assistant.ts'
import type {Store} from './store.ts'
import {insist} from './validate.ts'

type Entry=Omit<AssistantMessage,'seq'|'at'>
export function post(store:Store,entry:Entry) {
  return store.atomic(()=>{
    const seq=Number(store.db.prepare('INSERT INTO conversation(body) VALUES(?)').run(JSON.stringify({...entry,at:Date.now()})).lastInsertRowid)
    if(!entry.room)store.notifyAssistant()
    return seq
  })
}

export function thread(store:Store,seq:number) {
  const row=store.db.prepare('SELECT body FROM conversation WHERE seq=?').get(seq)
  insist(row,tr('未找到这条对话'),404)
  return {...JSON.parse(String(row.body)),seq} as AssistantMessage
}

export function feed(store:Store,cursor=0,size=60):AssistantFeed {
  const forward=cursor>0
  const query=forward?'seq>? ORDER BY seq':'seq<? ORDER BY seq DESC'
  const rows=store.db.prepare('SELECT seq,body FROM conversation WHERE '+query+' LIMIT ?')
    .all(Math.abs(cursor)||Number.MAX_SAFE_INTEGER,size+1)
  const messages=rows.slice(0,size).map(row=>({...JSON.parse(String(row.body)),seq:Number(row.seq)} as AssistantMessage))
  if(!forward)messages.reverse()
  // Never reparse unsubmitted attachments for each live update.
  const pending=store.db.prepare('SELECT id,state,summary FROM intake ORDER BY rowid').all().map(row=>{
    const {at,seq,title,planner,reason}=JSON.parse(String(row.summary))
    return {id:row.id,state:row.state,at,seq,title,planner,reason:reason||undefined} as PendingRequest
  })
  return {messages,pending,earlier:rows.length>size}
}

export function statusLine(r:Summary){
  const p=r.progress
  const phase=summaryState(r)
  return tr('“{0}” · {1}{2}{3}{4}{5}',r.title,phase,(p?' · '+p.percent+'%':''),(r.count?tr(' · {0}/{1} 项',r.done,r.count):''),(r.status==='running'&&p?.estimate?tr(' · 还需{0}',p.left):''),(r.attention?'\n'+r.attention.reason:p?.active.length?'\n'+p.active.join(tr('，')):''))
}

export function roomPost(store:Store,r:Room,entry:Entry) {
  return post(store,{room:r.id,title:r.title,cycle:r.cycle,space:r.assistant?.space,
    leader:leaderOf(r).name,request:r.assistant?.request,...entry})
}

// Only user-visible milestones enter the personal conversation. This runs
// inside the same SQLite transaction as the group event, before auto-advance.
export function observe(store:Store,r:Room,m:Note) {
  const a=r.assistant
  if(!a)return
  const lead=leaderOf(r)
  const say=(kind:Entry['kind'],body:string,extra?:Partial<Entry>)=>roomPost(store,r,{actor:'assistant',kind,body,...extra})
  if(m.actor==='user'){
    if(m.kind==='goal'){
      if(r.cycle!==1||!a.origin)roomPost(store,r,{actor:'user',kind:'request',body:r.engine==='demo'?tr('体验离线协作演示'):m.body,files:r.cycle===1?Object.keys(r.original).slice(0,12):undefined})
      say('dispatch',r.engine==='demo'?tr('温度换算演示已就绪。演示由模拟的 {0} 负责。{1}',lead.name,a.reason):r.cycle===1?tr('我已在“{0}”项目下建好协作空间。{1} 担任负责人，已分配 {2} 个独立会话。{3}',a.space.name,lead.name,r.team.length,(a.reason?'\n'+a.reason:'')):
        tr('已请 {0} 接手第 {1} 轮，沿用已通过的文件。',lead.name,r.cycle),{model:r.cycle===1?a.planner:undefined,parent:r.cycle===1?a.origin:undefined,usage:r.cycle===1?a.usage:undefined})
    }else if(['decision','note','question'].includes(m.kind)){
      const files=m.link?r.inbox?.find(v=>v.id===m.link)?.files:undefined
      roomPost(store,r,{actor:'user',kind:'followup',body:m.body,files:files?Object.keys(files):undefined})
    }
    return
  }
  const gate=(m.link?r.holds?.find(h=>h.id===m.link):undefined)??r.gate
  if(m.kind==='decision'&&m.actor==='system'&&gate){
    say('decision',gate.reason+(gate.recommendation?tr('\n建议 · ')+gate.recommendation:''),{gate:{id:gate.id,type:gate.type,at:gate.at}})
  }else if(m.kind==='answer'&&m.to==='user'){
    say('reply',(r.team.find(t=>t.id===m.actor)?.name||lead.name)+tr(' 回复\n')+m.body)
  }else if(m.kind==='plan'&&m.actor===lead.id&&!r.options.askPlan){
    say('plan',lead.name+tr(' 已安排分工。\n')+m.body)
  }else if(m.kind==='finish'&&m.to==='assistant'&&m.actor===lead.id&&a.report){
    const check=r.checks.at(-1)!
    const count=Object.keys(r.files).length,changes=changedFiles(r.original,r.files).length
    const summary=check.tests?tr('{0} · {1} 项测试通过',check.name,check.tests):tr('{0}通过，未运行程序测试',check.name)
    // The receipt is permanent. The status next to it tracks later sign-off and reopening.
    const pending=incomplete(r)
    say('delivery',tr('第 {0} 轮已交付，{1} 个文件有变更。{2}。{3}',r.cycle,changes,summary,(pending?tr('交付时还有 {0} 项要求待验证。',pending):''))+'\n'+a.report.message+(a.report.directory?'':tr('\n本机未生成副本，请从交付物中下载。')),
      {delivery:{count,changes,check:check.name,tests:check.tests,revision:r.fileRevision,actor:lead.name,report:a.report.message}})
  }
}
